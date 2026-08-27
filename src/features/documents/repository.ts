/**
 * Documents: the prescription in the patient's bag.
 *
 * A patient arriving with three months of prescriptions and two lab reports is the normal
 * case, and reading them aloud to a doctor is what a five-minute consultation gets spent
 * on. Photographing them in the waiting room and having the text ready is most of what
 * this module is for.
 *
 * ── OCR output is a draft, like everything else here ─────────────────────────
 * `ocrText` is never presented as the content of the document. The image is always shown
 * beside it, because Tesseract on a phone photo of handwritten Devanagari is wrong often
 * enough that a doctor reading only the text would be reading fiction. `ocrConfidence`
 * and `ocrAdapter` travel with it so the reader knows what produced it.
 *
 * An `OCR_STATUS.empty` result is distinct from `failed`: the first means we read the page
 * and found nothing legible, the second means the attempt broke. A doctor treats those
 * differently — one is a bad photo to retake, the other is a system to complain about.
 *
 * ── De-duplication is by content hash, per intake ────────────────────────────
 * The same prescription photographed twice produces the same sha256, and the second
 * upload returns the first row instead of paying for OCR again. Scoped to the intake: two
 * patients with an identical printed handout is not a collision worth merging across
 * records, and cross-intake de-duplication would mean one patient's row being reused for
 * another's, which erasure could then delete out from under.
 */

import { and, asc, eq } from 'drizzle-orm'
import { createHash } from 'node:crypto'

import { db } from '@/db'
import {
  DOCUMENT_KIND,
  OCR_STATUS,
  documents,
  type Document,
  type DocumentKind,
  type OcrStatus,
} from '@/db/schema'
import { encrypt, safeDecrypt } from '@/lib/crypto'
import { notFound } from '@/lib/errors'
import { deleteObject, objectKey, OBJECT_KIND, putObject } from '@/lib/storage'
import { requireWritableIntake } from '@/features/intake/repository'

export type DocumentView = {
  readonly id: string
  readonly kind: DocumentKind
  readonly mimeType: string
  readonly byteSize: number
  readonly originalFilename: string | null
  readonly ocrStatus: OcrStatus
  readonly ocrText: string | null
  readonly ocrAdapter: string | null
  readonly ocrConfidence: number | null
  readonly sha256: string
  readonly createdAt: Date
}

const toView = (row: Document): DocumentView => ({
  id: row.id,
  kind: row.kind as DocumentKind,
  mimeType: row.mimeType,
  byteSize: row.byteSize,
  originalFilename: row.originalFilename === null ? null : safeDecrypt(row.originalFilename),
  ocrStatus: row.ocrStatus as OcrStatus,
  ocrText: row.ocrText === null ? null : safeDecrypt(row.ocrText),
  ocrAdapter: row.ocrAdapter,
  ocrConfidence: row.ocrConfidence,
  sha256: row.sha256,
  createdAt: row.createdAt,
})

export const sha256Hex = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex')

export type CreateDocumentInput = {
  readonly intakeId: string
  readonly bytes: Uint8Array
  readonly mimeType: string
  readonly extension: string
  readonly kind?: DocumentKind
  readonly originalFilename?: string | null
}

export type CreateDocumentResult = {
  readonly document: DocumentView
  /** True when an identical file was already on this intake and nothing was stored. */
  readonly duplicate: boolean
}

export const createDocument = async (
  input: CreateDocumentInput,
): Promise<CreateDocumentResult> => {
  await requireWritableIntake(input.intakeId)

  const sha256 = sha256Hex(input.bytes)
  const [existing] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.intakeId, input.intakeId), eq(documents.sha256, sha256)))
    .limit(1)
  if (existing !== undefined) return { document: toView(existing), duplicate: true }

  const [reserved] = await db
    .insert(documents)
    .values({
      intakeId: input.intakeId,
      objectKey: `pending:${sha256}:${input.intakeId}`,
      mimeType: input.mimeType,
      byteSize: input.bytes.byteLength,
      sha256,
      kind: input.kind ?? DOCUMENT_KIND.other,
      ...(input.originalFilename === undefined || input.originalFilename === null
        ? {}
        : { originalFilename: encrypt(input.originalFilename) }),
    })
    .returning()

  if (reserved === undefined) {
    throw notFound({ message: 'the document could not be saved' })
  }

  /**
   * `objectKey` is unique and not null, so the row cannot be inserted without one and
   * the real key needs the row's id. The placeholder above is written, then replaced —
   * ugly and deliberate, because the alternatives are worse: generating the id in
   * application code duplicates what the database does, and making the column nullable
   * would let a document exist with no bytes and no way to tell that from a bug.
   */
  const key = objectKey(OBJECT_KIND.document, input.intakeId, reserved.id, input.extension)
  /**
   * A failed write takes the reservation with it.
   *
   * Without this the row survives its own bytes, and the damage is not the orphan — it is
   * the retry. The reservation holds this intake's `(intakeId, sha256)` slot, so the
   * patient tapping "try again" on the same photograph matches `existing` above and gets
   * `duplicate: true`: the kiosk says "we already have that one" about a document that was
   * never stored, and the doctor's console lists a row whose `objectKey` is still
   * `pending:`. One failed upload would silently make that file unuploadable for the rest
   * of the visit.
   *
   * A live example of the shape: MinIO refuses `ServerSideEncryption: AES256` unless a KMS
   * is configured, so before the compose file grew `MINIO_KMS_SECRET_KEY` every upload
   * landed here.
   *
   * `delete` is best-effort on purpose. If it also fails the original storage error is
   * what the caller needs — a rethrown cleanup error would replace the real cause with a
   * consequence — and the leftover row is at least visibly `pending:` rather than looking
   * like a document with bytes behind it.
   */
  try {
    await putObject({
      key,
      body: input.bytes,
      contentType: input.mimeType,
      metadata: { kind: 'document', sha256 },
    })
  } catch (error) {
    await db.delete(documents).where(eq(documents.id, reserved.id)).catch(() => undefined)
    throw error
  }

  const [row] = await db
    .update(documents)
    .set({ objectKey: key })
    .where(eq(documents.id, reserved.id))
    .returning()

  return { document: toView(row ?? reserved), duplicate: false }
}

export const findDocument = async (
  intakeId: string,
  documentId: string,
): Promise<DocumentView | null> => {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.intakeId, intakeId)))
    .limit(1)
  return row === undefined ? null : toView(row)
}

export const documentObjectKey = async (
  intakeId: string,
  documentId: string,
): Promise<{ readonly key: string; readonly mimeType: string } | null> => {
  const [row] = await db
    .select({ objectKey: documents.objectKey, mimeType: documents.mimeType })
    .from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.intakeId, intakeId)))
    .limit(1)
  if (row === undefined || row.objectKey.startsWith('pending:')) return null
  return { key: row.objectKey, mimeType: row.mimeType }
}

/** Which intake owns a document. For the staff-side viewer; see `clipIntakeId`. */
export const documentIntakeId = async (documentId: string): Promise<string | null> => {
  const [row] = await db
    .select({ intakeId: documents.intakeId })
    .from(documents)
    .where(eq(documents.id, documentId))
    .limit(1)
  return row === undefined ? null : row.intakeId
}

export const listDocuments = async (intakeId: string): Promise<readonly DocumentView[]> => {
  const rows = await db
    .select()
    .from(documents)
    .where(eq(documents.intakeId, intakeId))
    .orderBy(asc(documents.createdAt))
  return rows.map(toView)
}

/** Every document's OCR text on an intake, for the summary draft. Decrypted. */
export const documentTexts = async (intakeId: string): Promise<readonly string[]> => {
  const rows = await db
    .select({ ocrText: documents.ocrText, ocrStatus: documents.ocrStatus })
    .from(documents)
    .where(eq(documents.intakeId, intakeId))
    .orderBy(asc(documents.createdAt))
  return rows.flatMap((row) => {
    if (row.ocrStatus !== OCR_STATUS.done || row.ocrText === null) return []
    /**
     * A null here is an undecryptable row — a key rotated without re-encrypting, or a
     * corrupted envelope. It is skipped rather than thrown on: one unreadable document
     * must not stop the summary being drafted from the rest of the record, and the
     * doctor sees the document's own row report the problem.
     */
    const text = safeDecrypt(row.ocrText)?.trim() ?? ''
    return text.length === 0 ? [] : [text]
  })
}

export const markOcrRunning = async (documentId: string): Promise<void> => {
  await db
    .update(documents)
    .set({ ocrStatus: OCR_STATUS.running })
    .where(eq(documents.id, documentId))
}

export type OcrResultInput = {
  readonly text: string
  readonly adapter: string
  readonly confidence?: number | null
}

export const saveOcrResult = async (
  documentId: string,
  input: OcrResultInput,
): Promise<void> => {
  const text = input.text.trim()
  await db
    .update(documents)
    .set({
      ocrStatus: text.length === 0 ? OCR_STATUS.empty : OCR_STATUS.done,
      ocrText: text.length === 0 ? null : encrypt(text),
      ocrAdapter: input.adapter,
      ocrConfidence: input.confidence ?? null,
      ocrCompletedAt: new Date(),
    })
    .where(eq(documents.id, documentId))
}

export const markOcrFailed = async (
  documentId: string,
  adapter: string | null,
): Promise<void> => {
  await db
    .update(documents)
    .set({
      ocrStatus: OCR_STATUS.failed,
      ocrCompletedAt: new Date(),
      ...(adapter === null ? {} : { ocrAdapter: adapter }),
    })
    .where(eq(documents.id, documentId))
}

export const reclassify = async (
  intakeId: string,
  documentId: string,
  kind: DocumentKind,
): Promise<DocumentView | null> => {
  const [row] = await db
    .update(documents)
    .set({ kind })
    .where(and(eq(documents.id, documentId), eq(documents.intakeId, intakeId)))
    .returning()
  return row === undefined ? null : toView(row)
}

/**
 * Delete a document: bytes first, then the row.
 *
 * Same order as `discardAudio` and for the same reason — a failed object delete leaves a
 * row still pointing at it, which a retry can finish, whereas the reverse orphans bytes
 * nothing in the database knows about.
 */
export const deleteDocument = async (
  intakeId: string,
  documentId: string,
): Promise<boolean> => {
  const located = await documentObjectKey(intakeId, documentId)
  if (located !== null) await deleteObject(located.key)
  const deleted = await db
    .delete(documents)
    .where(and(eq(documents.id, documentId), eq(documents.intakeId, intakeId)))
    .returning({ id: documents.id })
  return deleted.length > 0
}
