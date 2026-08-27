'use client'

/**
 * Photographed prescriptions and old reports.
 *
 * ── The size limit is not duplicated here ───────────────────────────────────
 * `UPLOAD_MAX_BYTES` is a deployment's own configuration and there is deliberately no
 * `NEXT_PUBLIC_*` key in the env schema (§8), so the browser genuinely does not know it.
 * A hardcoded number here would be a second limit that disagrees with the hospital's the
 * first time somebody raises theirs, and the disagreement would show up as a file the
 * kiosk refuses and the server would have accepted.
 *
 * So the upload is attempted and `PAYLOAD_TOO_LARGE` is mapped to the translated
 * "that photograph is too big" copy. One authority, one message.
 *
 * ── A duplicate is not an error ─────────────────────────────────────────────
 * `POST /api/documents` answers 200 with `duplicate: true` when the content hash already
 * exists on this intake, and 201 when it is new. Waiting-room photography produces
 * duplicates constantly — the patient is unsure the first one worked and takes another —
 * so this hook reports it as a normal outcome for the screen to acknowledge, not a failure.
 *
 * ── OCR status is shown, its output is not ──────────────────────────────────
 * The list carries `ocrStatus` so the screen can say a photograph is still being read.
 * The extracted text is never returned to the kiosk: a patient has no use for Tesseract's
 * reading of their own prescription, and putting clinical text on a waiting-room screen
 * shows it to whoever is standing behind them.
 */

import { useCallback, useState } from 'react'

import type { DocumentKind, OcrStatus } from '@/db/schema/clinical'
import { ERROR_CODE } from '@/lib/errors'

import { api, isAborted, isApiError } from './client'

export type KioskDocument = {
  readonly documentId: string
  readonly kind: DocumentKind
  readonly mimeType: string
  readonly byteSize: number
  readonly ocrStatus: OcrStatus
  readonly createdAt: string
}

type ListResponse = { readonly documents: readonly KioskDocument[] }

type UploadResponse = {
  readonly documentId: string
  readonly kind: DocumentKind
  readonly mimeType: string
  readonly byteSize: number
  readonly ocrStatus: OcrStatus
  readonly duplicate: boolean
}

export type UploadOutcome = 'added' | 'duplicate' | 'too-big' | 'wrong-type' | 'failed'

/**
 * Which sentence the screen shows when an upload does not land.
 *
 * ── `UNSUPPORTED_MEDIA_TYPE` is the file-type refusal, and it was missing ────
 * Every "we cannot take this file" in `lib/validation/uploads.ts` throws
 * `unsupportedMediaType` — an unsniffable file, an empty one, a document where a recording
 * was expected, a declared type that disagrees with the bytes. That is a 415.
 * `VALIDATION_FAILED` was mapped to `wrong-type` here and 415 was not mapped at all, so a
 * refused file fell through to `failed` and the kiosk said "That did not save. Please try
 * again." — which invites the patient to photograph the same unreadable thing a second time
 * and tells them nothing. `documents.kiosk.spec.ts`'s "the screen says why" caught it.
 *
 * `VALIDATION_FAILED` now maps to `failed` instead, and that is the honest reading rather
 * than a swap for its own sake: on this route a 422 means the FORM was wrong — a `kind`
 * outside the enum, a missing file part — which is a client that is out of date, not a file
 * the patient chose badly. Telling them "we can only take photographs and PDF files" for a
 * malformed request would be a confident, wrong sentence about their own file.
 */
const outcomeFor = (error: unknown): UploadOutcome => {
  if (!isApiError(error)) return 'failed'

  switch (error.code) {
    case ERROR_CODE.PAYLOAD_TOO_LARGE:
      return 'too-big'
    case ERROR_CODE.UNSUPPORTED_MEDIA_TYPE:
      return 'wrong-type'
    default:
      return 'failed'
  }
}

export type Documents = {
  readonly items: readonly KioskDocument[]
  readonly busy: boolean
  /** The result of the most recent upload, for the screen to acknowledge. */
  readonly lastOutcome: UploadOutcome | null
  readonly load: () => Promise<void>
  readonly upload: (file: File, kind: DocumentKind) => Promise<UploadOutcome>
  readonly remove: (documentId: string) => Promise<void>
}

export const useDocuments = (): Documents => {
  const [items, setItems] = useState<readonly KioskDocument[]>([])
  const [busy, setBusy] = useState(false)
  const [lastOutcome, setLastOutcome] = useState<UploadOutcome | null>(null)

  const load = useCallback(async (): Promise<void> => {
    try {
      const response = await api<ListResponse>('/api/documents')
      setItems(response.documents)
    } catch (error: unknown) {
      if (!isAborted(error)) setItems([])
    }
  }, [])

  const upload = useCallback(
    async (file: File, kind: DocumentKind): Promise<UploadOutcome> => {
      setBusy(true)
      setLastOutcome(null)
      try {
        const form = new FormData()
        form.append('file', file, file.name)
        form.append('kind', kind)
        form.append('originalFilename', file.name)

        const response = await api<UploadResponse>('/api/documents', {
          method: 'POST',
          body: form,
        })

        const outcome: UploadOutcome = response.duplicate ? 'duplicate' : 'added'
        setLastOutcome(outcome)
        await load()
        return outcome
      } catch (error: unknown) {
        const outcome = outcomeFor(error)
        setLastOutcome(outcome)
        return outcome
      } finally {
        setBusy(false)
      }
    },
    [load],
  )

  const remove = useCallback(
    async (documentId: string): Promise<void> => {
      setBusy(true)
      try {
        await api(`/api/documents/${encodeURIComponent(documentId)}`, { method: 'DELETE' })
        await load()
      } catch {
        /**
         * Left silent. The list is reloaded on the next action anyway, and a patient who
         * pressed remove and saw the photograph stay has learned more from the list than
         * from an error code.
         */
      } finally {
        setBusy(false)
      }
    },
    [load],
  )

  return { items, busy, lastOutcome, load, upload, remove }
}
