/**
 * Speech recognition via Bhashini.
 *
 * This is the adapter that sends a recording of a patient's voice to a government
 * endpoint. `ASR_ADAPTER` defaults to `mock` precisely so that turning this on is
 * a deliberate act by the deploying institution, recorded in the consent copy and
 * stamped into `audio_clips.asr_adapter` on every clip.
 *
 * The routing table is in the language registry and the model ids are copied
 * verbatim from Bhashini's published list. Two guards below are load-bearing:
 *
 * 1. `ai4bharat/whisper-medium-en--gpu--t4` is ENGLISH ONLY. Sending Hindi audio
 *    to it returns confident nonsense — transliterated English words — which is
 *    worse than an error, because it reaches a doctor looking like a transcript.
 *    So a non-English locale routed to that model throws.
 * 2. A language the kiosk does not ship must not reach an ASR call at all, since
 *    nothing downstream has strings to render the result in.
 */

import { adapterContractViolation, languageUnsupported, misconfigured } from '@/lib/errors'
import type { LanguageCode } from '@/lib/i18n/languages'
import { ASR_SERVICE, LANGUAGES, isShippedLanguage } from '@/lib/i18n/languages'
import type { AsrOutput, AsrPort, AudioInput, PortHealth } from '@/ports'
import { healthy, unhealthy } from '@/ports'

import {
  BHASHINI_TASK,
  bhashiniLanguage,
  firstText,
  hasBhashiniCredentials,
  infer,
  probePipeline,
  resolvePipeline,
} from '../bhashini/client'

const NAME = 'bhashini-asr'

const AUDIO_FORMAT: Readonly<Record<string, string>> = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/flac': 'flac',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/ogg': 'ogg',
  'audio/webm': 'webm',
  'audio/mp4': 'mp4',
}

const serviceFor = (locale: LanguageCode): string => {
  const service = LANGUAGES[locale].bhashini.asr
  if (service === ASR_SERVICE.englishWhisper && locale !== 'en') {
    throw misconfigured({
      message: `${NAME}: the Whisper deployment is English only and must never be routed for ${locale}`,
      details: { adapter: NAME, locale, service },
    })
  }
  return service
}

const formatFor = (mimeType: string): string => {
  const base = mimeType.split(';')[0]?.trim().toLowerCase() ?? ''
  const format = AUDIO_FORMAT[base]
  if (!format) {
    throw adapterContractViolation({
      message: `${NAME}: no Bhashini audio format for ${base || 'an empty mime type'}`,
      details: { adapter: NAME, mimeType: base },
    })
  }
  return format
}

export const bhashiniAsr: AsrPort = {
  name: NAME,
  leftPremises: true,

  async transcribe(input: AudioInput, signal?: AbortSignal): Promise<AsrOutput> {
    if (!isShippedLanguage(input.locale)) {
      throw languageUnsupported({
        message: `${NAME}: ${input.locale} is declared but not shipped`,
        details: { adapter: NAME, locale: input.locale },
      })
    }

    const serviceId = serviceFor(input.locale)
    const audioFormat = formatFor(input.mimeType)
    const pipeline = await resolvePipeline(NAME, BHASHINI_TASK.asr, input.locale, signal)

    const response = await infer(
      NAME,
      pipeline,
      {
        pipelineTasks: [
          {
            taskType: BHASHINI_TASK.asr,
            config: {
              serviceId,
              language: { sourceLanguage: bhashiniLanguage(input.locale) },
              audioFormat,
              samplingRate: 16_000,
              preProcessors: ['vad'],
              postProcessors: ['itn', 'punctuation'],
            },
          },
        ],
        inputData: {
          audio: [{ audioContent: input.bytes.toString('base64') }],
        },
      },
      signal,
    )

    const transcript = firstText(response, BHASHINI_TASK.asr)
    if (transcript === null) {
      throw adapterContractViolation({
        message: `${NAME}: response carried no transcript`,
        details: { adapter: NAME, serviceId, locale: input.locale, durationMs: input.durationMs },
      })
    }

    return {
      transcript,
      confidence: null,
      locale: input.locale,
      provenance: { adapter: NAME, modelId: serviceId, leftPremises: true },
    }
  },

  async health(signal?: AbortSignal): Promise<PortHealth> {
    if (!hasBhashiniCredentials()) return unhealthy(NAME, 'Bhashini credentials are not set')
    const startedAt = performance.now()
    try {
      const { serviceId } = await probePipeline(NAME, BHASHINI_TASK.asr, 'hi', signal)
      return healthy(
        NAME,
        Math.round(performance.now() - startedAt),
        `pipeline resolves (${serviceId ?? 'no serviceId returned'}); patient audio will leave the hospital network`,
      )
    } catch (error) {
      return unhealthy(NAME, error instanceof Error ? error.message : 'pipeline did not resolve')
    }
  },
}
