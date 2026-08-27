/**
 * Erasure — the DPDP Act's "right to erasure", executed.
 *
 * §8 Module D and §2's two-table split exist for this function. An erasure deletes
 * every row that holds patient content and every object in the intake's storage
 * prefixes, and it deliberately leaves three things behind:
 *
 *   1. `mk_intakes`, as a tombstone. Ids, timings, `erasedAt`, no content.
 *   2. `mk_consent_receipts`, which contain no personal data and are the proof that
 *      consent was asked for and answered.
 *   3. `mk_audit_events`, which say "staff X opened intake Y" and never what they saw.
 *
 * Deleting those three would destroy the evidence that the erasure itself was lawful
 * and asked for, which is why neither has a foreign key to the intake — a cascade
 * would take them with the patient and a restrict would block the erasure.
 *
 * ── Bytes first, rows second ─────────────────────────────────────────────────
 * The storage sweep runs BEFORE the row deletes. If the process dies in between, the
 * remaining state is rows pointing at objects that are gone — visible, reportable,
 * and safe to retry. The other order leaves objects with nothing pointing at them,
 * which is a patient's voice recording still on disk and nothing left in the database
 * to tell anyone it is there.
 *
 * The prefix sweep is also why erasure does not read a list of keys from the rows: a
 * document whose row was lost to a failed upload still has bytes, and the prefix is
 * the authoritative answer to what is still stored.
 *
 * ── Idempotent, because it will be retried ───────────────────────────────────
 * The job has `attempts: 3`. Every step here tolerates having already run: the sweep
 * on an empty prefix deletes nothing, a delete on absent rows affects nothing, and an
 * intake already at `erased` is reported as such rather than treated as an error.
 */

import { eq } from 'drizzle-orm'

import { db } from '@/db'
import {
  INTAKE_STATUS,
  answers,
  audioClips,
  codeSuggestions,
  documents,
  intakes,
  patientData,
  redFlags,
  summaries,
} from '@/db/schema'
import { AUDIT_ACTION, recordWorker } from '@/lib/audit'
import { logger } from '@/lib/logger'
import { deletePrefix, intakePrefixes } from '@/lib/storage'

const log = logger.child({ module: 'erasure' })

export type ErasureResult = {
  readonly intakeId: string
  readonly alreadyErased: boolean
  readonly objectsDeleted: number
  readonly rowsDeleted: number
}

/**
 * Every table holding patient content, in the order they are emptied.
 *
 * Explicit rather than relying on `ON DELETE CASCADE` from the intake row, because
 * the intake row is NOT deleted. The cascade exists for the case where a whole intake
 * is dropped (test fixtures, an abandoned-row purge); erasure keeps the tombstone, so
 * it has to name the children itself. A new PHI table that is not added to this list
 * is a table erasure misses — which is the reason this list is a `const` in one place
 * rather than seven inline deletes.
 */
const PHI_TABLES = [
  { name: 'answers', table: answers, column: answers.intakeId },
  { name: 'audio_clips', table: audioClips, column: audioClips.intakeId },
  { name: 'documents', table: documents, column: documents.intakeId },
  { name: 'code_suggestions', table: codeSuggestions, column: codeSuggestions.intakeId },
  { name: 'red_flags', table: redFlags, column: redFlags.intakeId },
  { name: 'summaries', table: summaries, column: summaries.intakeId },
  { name: 'patient_data', table: patientData, column: patientData.intakeId },
] as const

export const erase = async (intakeId: string): Promise<ErasureResult> => {
  const [intake] = await db
    .select({ id: intakes.id, erasedAt: intakes.erasedAt })
    .from(intakes)
    .where(eq(intakes.id, intakeId))
    .limit(1)

  if (intake === undefined) {
    /**
     * Not an error. An erasure request for an intake that no longer exists has the
     * outcome the requester wanted, and throwing would make the job retry twice
     * before giving up on something already true.
     */
    log.warn('erasure requested for an unknown intake', { intakeId })
    return { intakeId, alreadyErased: true, objectsDeleted: 0, rowsDeleted: 0 }
  }

  const alreadyErased = intake.erasedAt !== null

  let objectsDeleted = 0
  for (const prefix of intakePrefixes(intakeId)) {
    objectsDeleted += await deletePrefix(prefix)
  }

  let rowsDeleted = 0
  for (const entry of PHI_TABLES) {
    const removed = await db.delete(entry.table).where(eq(entry.column, intakeId)).returning({
      id: entry.column,
    })
    rowsDeleted += removed.length
  }

  await db
    .update(intakes)
    .set({
      status: INTAKE_STATUS.erased,
      erasedAt: intake.erasedAt ?? new Date(),
      /**
       * The access code is NOT cleared. It is unique and not null, it identifies
       * nobody, and keeping it means a patient who comes back with the printed slip
       * gets "this record was erased" instead of "no such code" — which is the
       * honest answer and the one that stops them re-entering it five times.
       */
      assignedStaffId: null,
      updatedAt: new Date(),
    })
    .where(eq(intakes.id, intakeId))

  /**
   * Audited as a worker action with counts and no content. The counts are the useful
   * part of the record: "0 objects, 0 rows" on a first run is a signal that something
   * did not work, and it is only visible if it is written down.
   */
  await recordWorker(AUDIT_ACTION.intakeErased, intakeId, {
    details: { objectsDeleted, rowsDeleted, retry: alreadyErased },
  })

  log.info('erasure complete', { intakeId, objectsDeleted, rowsDeleted, retry: alreadyErased })
  return { intakeId, alreadyErased, objectsDeleted, rowsDeleted }
}
