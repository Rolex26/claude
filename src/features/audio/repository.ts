/**
 * Recorded audio: the bytes, the row, and the transcript.
 *
 * ── Why the clip is stored at all ────────────────────────────────────────────
 * A transcript is a claim about what somebody said. Keeping the audio the transcript
 * came from is what makes the claim checkable — a doctor who reads "no chest pain" and
 * doubts it can play three seconds of the patient's own voice. That is the provenance
 * chain §1 is built on, and it is why `answers.audioClipId` exists.
 *
 * It is also the most sensitive thing in the system: a voice is a biometric, it carries
 * accent, age, distress and often a name spoken aloud. So it is opt-in twice —
 * `voice_input` to record at all, `audio_retention` to keep the bytes after the
 * transcript is confirmed — and `discardAudio` is a real operation, not a flag.
 *
 * ── A discarded clip is not a missing clip ───────────────────────────────────
 * Withdrawing retention consent nulls `objectKey`, deletes the object, and sets
 * `asrStatus` to `audio_discarded`. The row survives so the transcript keeps its
 * provenance marker and the doctor's UI can say "the patient asked us to delete the
 * recording" instead of showing a play button that 404s.
 */

import { and, asc, eq, isNotNull } from 'drizzle-orm'

import { db } from '@/db'
import {
  ASR_STATUS,
  audioClips,
  type AsrStatus,
  type AudioClip,
} from '@/db/schema'
import { encrypt, safeDecrypt } from '@/lib/crypto'
import { notFound } from '@/lib/errors'
import { deleteObject, objectKey, OBJECT_KIND, putObject } from '@/lib/storage'
import { requireWritableIntake } from '@/features/intake/repository'

export type ClipView = {
  readonly id: string
  readonly questionKey: string | null
  readonly durationMs: number
  readonly mimeType: string
  readonly asrStatus: AsrStatus
  readonly transcript: string | null
  readonly asrAdapter: string | null
  readonly asrModelId: string | null
  readonly asrLocale: string | null
  readonly asrConfidence: number | null
  readonly hasAudio: boolean
  readonly createdAt: Date
}

const toView = (row: AudioClip): ClipView => ({
  id: row.id,
  questionKey: row.questionKey,
  durationMs: row.durationMs,
  mimeType: row.mimeType,
  asrStatus: row.asrStatus as AsrStatus,
  transcript: row.transcript === null ? null : safeDecrypt(row.transcript),
  asrAdapter: row.asrAdapter,
  asrModelId: row.asrModelId,
  asrLocale: row.asrLocale,
  asrConfidence: row.asrConfidence,
  hasAudio: row.objectKey !== null,
  createdAt: row.createdAt,
})

export type CreateClipInput = {
  readonly intakeId: string
  readonly bytes: Uint8Array
  readonly mimeType: string
  readonly extension: string
  readonly durationMs: number
  readonly questionKey?: string | null
  readonly locale: string
}

/**
 * Reserve a row, store the bytes, then point the row at them.
 *
 * The preference this order serves: an object with no row is garbage the erasure
 * prefix-sweep will collect, while a row with no object is a play button that fails and a
 * transcript job that cannot find its input. So the row must not be *usable* until the
 * bytes are there — and it is `objectKey` staying null that enforces that, not the order
 * of the writes. The row genuinely does exist first, because the key is derived from the
 * id the database assigns.
 *
 * The failed write still has to be cleaned up. See the comment at the catch below.
 */
export const createClip = async (input: CreateClipInput): Promise<ClipView> => {
  await requireWritableIntake(input.intakeId)

  const [reserved] = await db
    .insert(audioClips)
    .values({
      intakeId: input.intakeId,
      durationMs: input.durationMs,
      mimeType: input.mimeType,
      asrLocale: input.locale,
      ...(input.questionKey === undefined || input.questionKey === null
        ? {}
        : { questionKey: input.questionKey }),
    })
    .returning()

  if (reserved === undefined) {
    throw notFound({ message: 'the recording could not be saved' })
  }

  const key = objectKey(OBJECT_KIND.audio, input.intakeId, reserved.id, input.extension)
  /**
   * A failed write takes the reservation with it.
   *
   * The row would otherwise sit there with a null `objectKey` forever: no bytes, no
   * transcript, and nothing that ever revisits it. `voice.ts` treats a missing transcript
   * as a failed recognition and offers the keyboard, so the patient is not stuck — but the
   * doctor's chart gains a recording that cannot be played, which is worse than a chart
   * that never claimed to have one.
   *
   * Best-effort, and the storage error is what propagates: see `createDocument`, which
   * carries the same guard for the same reason.
   */
  try {
    await putObject({
      key,
      body: input.bytes,
      contentType: input.mimeType,
      metadata: { kind: 'audio', durationMs: String(input.durationMs) },
    })
  } catch (error) {
    await db.delete(audioClips).where(eq(audioClips.id, reserved.id)).catch(() => undefined)
    throw error
  }

  const [row] = await db
    .update(audioClips)
    .set({ objectKey: key })
    .where(eq(audioClips.id, reserved.id))
    .returning()

  return toView(row ?? reserved)
}

/**
 * A clip, scoped to its intake.
 *
 * Every caller has a session that names an intake, and every lookup goes through this
 * function, so a clip id from another patient's record resolves to null rather than to
 * their audio. An id-only `findFirst` would make a leaked uuid sufficient.
 */
export const findClip = async (
  intakeId: string,
  clipId: string,
): Promise<ClipView | null> => {
  const [row] = await db
    .select()
    .from(audioClips)
    .where(and(eq(audioClips.id, clipId), eq(audioClips.intakeId, intakeId)))
    .limit(1)
  return row === undefined ? null : toView(row)
}

/** The storage key, for the byte-streaming route. Null once the audio is discarded. */
export const clipObjectKey = async (
  intakeId: string,
  clipId: string,
): Promise<{ readonly key: string; readonly mimeType: string } | null> => {
  const [row] = await db
    .select({ objectKey: audioClips.objectKey, mimeType: audioClips.mimeType })
    .from(audioClips)
    .where(and(eq(audioClips.id, clipId), eq(audioClips.intakeId, intakeId)))
    .limit(1)
  if (row === undefined) return null
  if (row.objectKey === null) return null
  return { key: row.objectKey, mimeType: row.mimeType }
}

/**
 * Which intake a clip belongs to.
 *
 * For the staff side of the playback route only. A clinician may read any intake, so
 * scoping their lookup by an intake id they supplied would be theatre — the id would come
 * from the same request as the clip id. Resolving the owner from the clip instead keeps
 * the intake reference out of the URL and gives the audit row an intake it did not have
 * to be told.
 */
export const clipIntakeId = async (clipId: string): Promise<string | null> => {
  const [row] = await db
    .select({ intakeId: audioClips.intakeId })
    .from(audioClips)
    .where(eq(audioClips.id, clipId))
    .limit(1)
  return row === undefined ? null : row.intakeId
}

export const listClips = async (intakeId: string): Promise<readonly ClipView[]> => {
  const rows = await db
    .select()
    .from(audioClips)
    .where(eq(audioClips.intakeId, intakeId))
    .orderBy(asc(audioClips.createdAt))
  return rows.map(toView)
}

export const markRunning = async (clipId: string): Promise<void> => {
  await db
    .update(audioClips)
    .set({ asrStatus: ASR_STATUS.running })
    .where(eq(audioClips.id, clipId))
}

export type TranscriptInput = {
  readonly transcript: string
  readonly adapter: string
  /**
   * Null only for an adapter that genuinely has no model id — the mock. A null here
   * is stored as a null rather than as an empty string or the adapter's own name,
   * because "we do not know which model produced this" and "this model produced it"
   * must not look the same to whoever reads the column later.
   */
  readonly modelId: string | null
  readonly locale: string
  readonly confidence?: number | null
}

/**
 * Write what the adapter heard.
 *
 * `modelId` is stored exactly as the service publishes it, casing and slashes intact,
 * because §9's constraint only holds if the id is the one you can look up:
 * `ai4bharat/whisper-medium-en--gpu--t4` is English-only, and a row claiming Marathi
 * from that model is a bug this column is here to make visible.
 */
export const saveTranscript = async (
  clipId: string,
  input: TranscriptInput,
): Promise<void> => {
  await db
    .update(audioClips)
    .set({
      transcript: encrypt(input.transcript),
      asrStatus: ASR_STATUS.done,
      asrAdapter: input.adapter,
      asrModelId: input.modelId,
      asrLocale: input.locale,
      asrConfidence: input.confidence ?? null,
      asrCompletedAt: new Date(),
    })
    .where(eq(audioClips.id, clipId))
}

export const markFailed = async (clipId: string, adapter: string | null): Promise<void> => {
  await db
    .update(audioClips)
    .set({
      asrStatus: ASR_STATUS.failed,
      asrCompletedAt: new Date(),
      ...(adapter === null ? {} : { asrAdapter: adapter }),
    })
    .where(eq(audioClips.id, clipId))
}

/**
 * Delete the bytes for one clip and record that it was the patient's choice.
 *
 * Object first, then the row update. If the object delete fails the row still points at
 * it and a retry finds it again; if the order were reversed a failure would orphan bytes
 * the patient asked us to destroy, with nothing left in the database pointing at them.
 */
export const discardAudio = async (clipId: string): Promise<boolean> => {
  const [row] = await db
    .select({ objectKey: audioClips.objectKey })
    .from(audioClips)
    .where(eq(audioClips.id, clipId))
    .limit(1)
  const objectKey = row?.objectKey ?? null
  if (objectKey === null) return false

  await deleteObject(objectKey)
  await db
    .update(audioClips)
    .set({ objectKey: null, asrStatus: ASR_STATUS.audioDiscarded })
    .where(eq(audioClips.id, clipId))
  return true
}

/**
 * Discard every clip on an intake. Called when `audio_retention` is withdrawn.
 *
 * Returns how many clips lost their bytes so the caller can tell the patient something
 * true — "we deleted 4 recordings" — rather than an unqualified reassurance.
 */
export const discardAllAudio = async (intakeId: string): Promise<number> => {
  const rows = await db
    .select({ id: audioClips.id })
    .from(audioClips)
    .where(and(eq(audioClips.intakeId, intakeId), isNotNull(audioClips.objectKey)))

  let discarded = 0
  for (const row of rows) {
    if (await discardAudio(row.id)) discarded += 1
  }
  return discarded
}
