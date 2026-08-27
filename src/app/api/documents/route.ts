/**
 * `POST /api/documents` — a photographed prescription or lab report.
 * `GET  /api/documents` — what has been uploaded on this intake.
 *
 * Requires `document_upload` consent. A patient may decline and still be seen; they read
 * their prescriptions to the doctor as they always have.
 *
 * ── An identical re-upload is a 200, not a 201 ────────────────────────────────
 * Waiting-room photography produces duplicates: the patient is unsure whether the first
 * one worked and takes another. The content hash catches it and the response says which
 * happened, so the kiosk can say "we already have that one" instead of showing the same
 * prescription twice and paying for OCR twice.
 *
 * ── `kind` is a hint from the patient, not a classification ───────────────────
 * The kiosk asks "is this a prescription or a lab report?" and stores the answer. Nothing
 * validates it, because a patient mislabelling a discharge summary is not an error worth
 * blocking on, and the doctor sees the image regardless. `other` is the default and is
 * shown as unclassified rather than hidden.
 */

import { created, ok, route } from '@/lib/api'
import { consentRequired, validationFailed } from '@/lib/errors'
import { resolveLanguage } from '@/lib/i18n/languages'
import { clientIdentity, enforceRateLimit, RATE_BUCKET } from '@/lib/rate-limit'
import { requireKiosk } from '@/lib/session'
import { documentMetadataSchema } from '@/lib/validation/schemas'
import { checkUpload } from '@/lib/validation/uploads'
import { QUEUE_NAME, enqueue, jobId } from '@/lib/queue'

import { CONSENT_SCOPE } from '@/db/schema'
import { hasConsent } from '@/features/consent'
import { createDocument, listDocuments } from '@/features/documents/repository'

export const dynamic = 'force-dynamic'

export const GET = route<unknown, Response>(async (request, _params, { requestId }) => {
  const { session } = await requireKiosk(request)
  const rows = await listDocuments(session.intakeId)
  return ok(
    {
      documents: rows.map((row) => ({
        documentId: row.id,
        kind: row.kind,
        mimeType: row.mimeType,
        byteSize: row.byteSize,
        ocrStatus: row.ocrStatus,
        /**
         * The extracted text is NOT returned to the kiosk. A patient has no use for
         * Tesseract's reading of their own prescription, and putting it on a screen in a
         * waiting room would display clinical text to whoever is standing behind them.
         * The doctor's console reads it from the same rows.
         */
        createdAt: row.createdAt.toISOString(),
      })),
    },
    requestId,
  )
})

export const POST = route<unknown, Response>(async (request, _params, { requestId }) => {
  await enforceRateLimit({ bucket: RATE_BUCKET.upload, identity: clientIdentity(request) })
  const { session } = await requireKiosk(request)

  if (!(await hasConsent(session.intakeId, CONSENT_SCOPE.documentUpload))) {
    throw consentRequired({
      message: 'consent for document upload has not been granted',
      expose: true,
      details: { scope: CONSENT_SCOPE.documentUpload },
    })
  }

  const form = await request.formData()
  const file = form.get('file')
  if (!(file instanceof File)) {
    throw validationFailed({
      message: 'no file was attached',
      expose: true,
      details: { field: 'file' },
    })
  }

  const metadata = documentMetadataSchema.parse({
    kind: form.get('kind') ?? undefined,
    originalFilename: form.get('originalFilename') ?? file.name ?? undefined,
  })

  const bytes = new Uint8Array(await file.arrayBuffer())
  const upload = checkUpload({
    bytes,
    declaredMimeType: file.type === '' ? null : file.type,
    expect: 'document',
  })

  const { document, duplicate } = await createDocument({
    intakeId: session.intakeId,
    bytes,
    mimeType: upload.mimeType,
    extension: upload.extension,
    kind: metadata.kind,
    ...(metadata.originalFilename === undefined || metadata.originalFilename === null
      ? {}
      : { originalFilename: metadata.originalFilename }),
  })

  const payload = {
    documentId: document.id,
    kind: document.kind,
    mimeType: document.mimeType,
    byteSize: document.byteSize,
    ocrStatus: document.ocrStatus,
    duplicate,
  }

  if (duplicate) return ok(payload, requestId)

  await enqueue(
    QUEUE_NAME.ocr,
    {
      intakeId: session.intakeId,
      documentId: document.id,
      locale: resolveLanguage(session.locale),
    },
    { jobId: jobId('ocr', document.id) },
  )

  return created(payload, requestId)
})
