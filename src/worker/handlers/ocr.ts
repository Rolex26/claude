/**
 * OCR — read a photographed prescription.
 *
 * ── An empty result is not a failure ─────────────────────────────────────────
 * A photo of a hand-written prescription taken in a waiting room under a ceiling fan
 * frequently yields nothing usable, and Tesseract returning an empty string is the
 * correct answer rather than a crash. `OCR_STATUS.empty` and `OCR_STATUS.failed` are
 * separate states for that reason: the first says "we read it and there was nothing
 * legible", the second says "the reader broke". A doctor reading the image anyway
 * needs to know which.
 *
 * ── The text is never shown to the patient ───────────────────────────────────
 * It is stored encrypted and returned only to the doctor's console. The document
 * routes' headers say why: a waiting-room screen is readable by whoever is next in the
 * queue.
 *
 * ── Consent is re-checked, and a withdrawal deletes the document ─────────────
 * A queued job can outlive the consent that created it. If `document_upload` has been
 * withdrawn by the time this runs, the bytes and the row both go — unlike a recording,
 * a document has no derived artefact worth keeping, because the OCR text of a
 * withdrawn document IS the document.
 */

import { ocr } from '@/adapters/registry'
import { CONSENT_SCOPE } from '@/db/schema'
import { hasConsent } from '@/features/consent'
import {
  deleteDocument,
  documentObjectKey,
  findDocument,
  markOcrFailed,
  markOcrRunning,
  saveOcrResult,
} from '@/features/documents/repository'
import { resolveLanguage } from '@/lib/i18n/languages'
import { logger } from '@/lib/logger'
import type { OcrJob } from '@/lib/queue'
import { getObject } from '@/lib/storage'

const log = logger.child({ module: 'worker.ocr' })

export type OcrHandlerResult = {
  readonly extracted: boolean
  readonly characters?: number
  readonly reason?: string
}

export const handleOcr = async (job: OcrJob): Promise<OcrHandlerResult> => {
  const { intakeId, documentId } = job

  if (!(await hasConsent(intakeId, CONSENT_SCOPE.documentUpload))) {
    await deleteDocument(intakeId, documentId)
    log.warn('document consent withdrawn before OCR; document deleted', { documentId })
    return { extracted: false, reason: 'consent-withdrawn' }
  }

  const document = await findDocument(intakeId, documentId)
  if (document === null) {
    log.info('document no longer exists; nothing to read', { documentId })
    return { extracted: false, reason: 'document-missing' }
  }

  const located = await documentObjectKey(intakeId, documentId)
  if (located === null) {
    /**
     * A `pending:` key, which means the upload died between the row insert and the
     * object write. Marked failed rather than retried: the bytes were never stored, so
     * no number of attempts will find them, and the patient needs to be told to take
     * the photo again.
     */
    await markOcrFailed(documentId, null)
    log.warn('document row has no stored object', { documentId })
    return { extracted: false, reason: 'object-missing' }
  }

  const port = await ocr()

  try {
    await markOcrRunning(documentId)

    const bytes = await getObject(located.key)
    const output = await port.extract({
      bytes,
      mimeType: located.mimeType,
      /**
       * The patient's chosen language, passed as a hint. Tesseract needs it to pick a
       * traineddata file, and a Devanagari prescription read with the English model
       * produces confident nonsense — which is worse than an empty result, because the
       * doctor has no way to tell it apart from a real reading.
       */
      locale: resolveLanguage(job.locale),
    })

    await saveOcrResult(documentId, {
      text: output.text,
      adapter: output.provenance.adapter,
      confidence: output.confidence,
    })

    const characters = output.text.trim().length
    /**
     * The character COUNT is logged, never the text. §10: no PHI in any log line, and
     * the extracted content of a prescription is as PHI as it gets. A count is enough
     * to tell "OCR is working" from "OCR is returning nothing" in production.
     */
    log.info('document read', {
      documentId,
      adapter: output.provenance.adapter,
      characters,
      confidence: output.confidence,
    })
    return { extracted: characters > 0, characters }
  } catch (error) {
    await markOcrFailed(documentId, port.name)
    log.error('OCR failed', {
      documentId,
      adapter: port.name,
      err: error instanceof Error ? error.message : 'unknown',
    })
    throw error
  }
}
