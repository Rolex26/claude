/**
 * OCR via Bhashini.
 *
 * This sends the photograph of a patient's prescription to a government endpoint.
 * `leftPremises: true` is the whole point of the flag, and the consent copy for
 * document upload says exactly this when the adapter is selected.
 *
 * Two honesty notes that are not cosmetic:
 *
 * - Bhashini publishes two OCR models. `bhashini/iiith-bhasha-ocr` (hyphen) is
 *   printed text, 22 languages. `bhashini/iiith/ocr-hw-bhaasha` (slashes) is
 *   handwritten, and WHICH 8 LANGUAGES it covers is not published. So the
 *   handwritten model is used only for a language whose coverage we have actually
 *   confirmed — `handwrittenOcrConfirmed` in the language registry, which is
 *   `false` for all six shipped languages today. Everything else uses printed OCR.
 *
 * - [CHECK] The ULCA pipeline contract for `ocr` is less documented than asr/tts.
 *   The envelope below follows the same shape with an `image` input array. If a
 *   live account rejects it, the failure is a loud ADAPTER_CONTRACT_VIOLATION, not
 *   an empty string that silently becomes a blank document in a case sheet.
 */

import { adapterContractViolation } from '@/lib/errors'
import type { LanguageCode } from '@/lib/i18n/languages'
import { LANGUAGES, SHARED_SERVICE } from '@/lib/i18n/languages'
import type { ImageInput, OcrOutput, OcrPort, PortHealth } from '@/ports'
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

const NAME = 'bhashini-ocr'

const serviceFor = (locale: LanguageCode): string =>
  LANGUAGES[locale].bhashini.handwrittenOcrConfirmed
    ? SHARED_SERVICE.ocrHandwritten
    : SHARED_SERVICE.ocrPrinted

export const bhashiniOcr: OcrPort = {
  name: NAME,
  leftPremises: true,

  async extract(input: ImageInput, signal?: AbortSignal): Promise<OcrOutput> {
    const pipeline = await resolvePipeline(NAME, BHASHINI_TASK.ocr, input.locale, signal)
    const serviceId = serviceFor(input.locale)

    const response = await infer(
      NAME,
      pipeline,
      {
        pipelineTasks: [
          {
            taskType: BHASHINI_TASK.ocr,
            config: {
              serviceId,
              language: { sourceLanguage: bhashiniLanguage(input.locale) },
            },
          },
        ],
        inputData: {
          image: [{ imageContent: input.bytes.toString('base64') }],
        },
      },
      signal,
    )

    const text = firstText(response, BHASHINI_TASK.ocr)
    if (text === null) {
      throw adapterContractViolation({
        message: `${NAME}: response carried no OCR output`,
        details: { adapter: NAME, serviceId, locale: input.locale },
      })
    }

    return {
      text,
      confidence: null,
      provenance: { adapter: NAME, modelId: serviceId, leftPremises: true },
    }
  },

  async health(signal?: AbortSignal): Promise<PortHealth> {
    if (!hasBhashiniCredentials()) return unhealthy(NAME, 'Bhashini credentials are not set')
    const startedAt = performance.now()
    try {
      await probePipeline(NAME, BHASHINI_TASK.ocr, 'hi', signal)
      return healthy(
        NAME,
        Math.round(performance.now() - startedAt),
        'pipeline resolves; document images will leave the hospital network',
      )
    } catch (error) {
      return unhealthy(NAME, error instanceof Error ? error.message : 'pipeline did not resolve')
    }
  },
}
