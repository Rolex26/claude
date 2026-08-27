/**
 * `GET /api/documents/[id]` — one document's metadata and OCR state.
 * `DELETE /api/documents/[id]` — the patient removes a photo.
 *
 * The kiosk polls `GET` while OCR runs so it can show "reading your prescription" and
 * then stop. It returns the status and never the text, for the same reason the list route
 * does not: extracted clinical text on a waiting-room screen is readable by whoever is
 * behind the patient, and the patient has no use for it.
 *
 * `DELETE` is the patient changing their mind about a photo they just took — a blurry one,
 * or one they decided not to share. It deletes the bytes and the row outright rather than
 * marking it, because unlike a recording there is no derived artefact worth keeping: the
 * OCR text of a document the patient withdrew is the document.
 */

import { noContent, ok, route } from '@/lib/api'
import { notFound } from '@/lib/errors'
import { requireKiosk } from '@/lib/session'

import { deleteDocument, findDocument } from '@/features/documents/repository'

export const dynamic = 'force-dynamic'

type DocumentParams = { readonly params: Promise<{ readonly id: string }> }

export const GET = route<DocumentParams, Response>(
  async (request, { params }, { requestId }) => {
    const { session } = await requireKiosk(request)
    const { id } = await params
    const document = await findDocument(session.intakeId, id)
    if (document === null) {
      throw notFound({ message: 'we could not find that document', expose: true })
    }

    return ok(
      {
        documentId: document.id,
        kind: document.kind,
        mimeType: document.mimeType,
        byteSize: document.byteSize,
        ocrStatus: document.ocrStatus,
        /**
         * Provenance without the text. `tesseract` versus `bhashini` is the answer to
         * "did this page leave the hospital", which the patient is entitled to see on the
         * screen where they uploaded it.
         */
        ocrAdapter: document.ocrAdapter,
        createdAt: document.createdAt.toISOString(),
      },
      requestId,
    )
  },
)

export const DELETE = route<DocumentParams, Response>(
  async (request, { params }, { requestId }) => {
    const { session } = await requireKiosk(request)
    const { id } = await params
    const removed = await deleteDocument(session.intakeId, id)
    if (!removed) {
      throw notFound({ message: 'we could not find that document', expose: true })
    }
    return noContent(requestId)
  },
)
