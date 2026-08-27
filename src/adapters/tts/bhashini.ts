/**
 * Text to speech via Bhashini.
 *
 * Opt-in, and narrower than it looks. The fixed kiosk prompts are already
 * pre-rendered to WAV at build time, so the only thing this adapter is for is
 * speaking text the build could not know in advance — which, in this system,
 * means an interview question in a language whose device voice is missing.
 *
 * It still posts that text to a remote service, so `leftPremises` is true and the
 * caller is responsible for never handing it something a patient said. Read-back
 * of a patient's own answer is spoken on the device, never here.
 */

import { adapterContractViolation, languageUnsupported } from '@/lib/errors'
import type { LanguageCode } from '@/lib/i18n/languages'
import { SHARED_SERVICE, isShippedLanguage } from '@/lib/i18n/languages'
import type { PortHealth, SpeechInput, SpeechOutput, TtsPort } from '@/ports'
import { healthy, unhealthy } from '@/ports'

import {
  BHASHINI_TASK,
  bhashiniLanguage,
  firstAudio,
  hasBhashiniCredentials,
  infer,
  probePipeline,
  resolvePipeline,
} from '../bhashini/client'

const NAME = 'bhashini-tts'

/**
 * IITM covers the six shipped languages. IISC is the fallback for the Hindi-belt
 * languages IITM lacks — none of which are shipped today, so this only ever
 * returns IITM in the current build. It is written as a function so that flipping
 * Bhojpuri to `shipped` routes correctly without anyone remembering to look here.
 */
const serviceFor = (locale: LanguageCode): string =>
  locale === 'bho' || locale === 'mai' ? SHARED_SERVICE.ttsIisc : SHARED_SERVICE.tts

export const bhashiniTts: TtsPort = {
  name: NAME,
  leftPremises: true,

  async speak(input: SpeechInput, signal?: AbortSignal): Promise<SpeechOutput> {
    if (!isShippedLanguage(input.locale)) {
      throw languageUnsupported({
        message: `${NAME}: ${input.locale} is declared but not shipped`,
        details: { adapter: NAME, locale: input.locale },
      })
    }

    const serviceId = serviceFor(input.locale)
    const pipeline = await resolvePipeline(NAME, BHASHINI_TASK.tts, input.locale, signal)

    const response = await infer(
      NAME,
      pipeline,
      {
        pipelineTasks: [
          {
            taskType: BHASHINI_TASK.tts,
            config: {
              serviceId,
              language: { sourceLanguage: bhashiniLanguage(input.locale) },
              gender: 'female',
              samplingRate: 22_050,
            },
          },
        ],
        inputData: { input: [{ source: input.text }] },
      },
      signal,
    )

    const base64 = firstAudio(response, BHASHINI_TASK.tts)
    if (base64 === null) {
      throw adapterContractViolation({
        message: `${NAME}: response carried no audio`,
        details: { adapter: NAME, serviceId, locale: input.locale },
      })
    }

    return {
      mode: 'bytes',
      bytes: Buffer.from(base64, 'base64'),
      mimeType: 'audio/wav',
      provenance: { adapter: NAME, modelId: serviceId, leftPremises: true },
    }
  },

  async health(signal?: AbortSignal): Promise<PortHealth> {
    if (!hasBhashiniCredentials()) return unhealthy(NAME, 'Bhashini credentials are not set')
    const startedAt = performance.now()
    try {
      await probePipeline(NAME, BHASHINI_TASK.tts, 'hi', signal)
      return healthy(
        NAME,
        Math.round(performance.now() - startedAt),
        'pipeline resolves; prompt text will leave the hospital network',
      )
    } catch (error) {
      return unhealthy(NAME, error instanceof Error ? error.message : 'pipeline did not resolve')
    }
  },
}
