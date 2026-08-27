/**
 * Red flag persistence.
 *
 * The rules in `red-flags.ts` are pure functions of the answer set. This file is what
 * makes their output durable so the doctor's queue can order by urgency, and it is the
 * only writer to `mk_red_flags`.
 *
 * ── Re-evaluation, and why a flag can disappear ──────────────────────────────
 * The whole rule set is re-evaluated after every saved answer, so `sync` has to answer
 * what happens when a rule that fired stops firing — a patient who ticked "chest pain
 * right now" and then corrected it to "last month". Two different answers, split by
 * whether a clinician has already seen it:
 *
 *   - Not yet acknowledged → the row is deleted. Leaving it would show the doctor a
 *     warning the record no longer supports, and a queue full of warnings nobody can
 *     trace back to an answer is a queue people learn to ignore.
 *   - Acknowledged → the row stays, and `resolvedByCorrection` marks it. A clinician
 *     saw it and acted on it; erasing that would rewrite what happened. The console
 *     shows it as "no longer indicated" rather than hiding it.
 *
 * `resolvedByCorrection` is not a column. There is no such field on `mk_red_flags` and
 * adding one is Phase 3 work; today an acknowledged flag simply persists, which is the
 * conservative direction. This paragraph is here rather than in a commit message
 * because the behaviour is a deliberate gap, not an oversight. [CHECK] before demo:
 * decide whether the console needs to distinguish these two cases visually.
 *
 * ── The unique index does the deduplication ──────────────────────────────────
 * `(intakeId, ruleId)` is unique, so a concurrent double-save cannot produce two rows
 * for one rule. Without it, `sync` running on two requests at once would each see an
 * empty existing set and both insert.
 */

import { and, eq, inArray, isNull, notInArray } from 'drizzle-orm'

import { db } from '@/db'
import { redFlags, type RedFlag, type RedFlagSeverity } from '@/db/schema'
import { evaluate, type Firing } from './red-flags'
import type { InterviewContext } from './engine'

export type SyncResult = {
  readonly firings: readonly Firing[]
  readonly inserted: number
  readonly cleared: number
}

/**
 * Bring `mk_red_flags` into line with what the rules say about the current answers.
 *
 * Returns the firings so a caller can decide what to show without a second read. The
 * kiosk uses only the highest severity and the patient notice; the rule ids are for the
 * console.
 */
export const sync = async (
  intakeId: string,
  context: InterviewContext,
): Promise<SyncResult> => {
  const firings = evaluate(context)
  const ruleIds = firings.map((firing) => firing.ruleId)

  const cleared =
    ruleIds.length === 0
      ? await db
          .delete(redFlags)
          .where(and(eq(redFlags.intakeId, intakeId), isNull(redFlags.acknowledgedAt)))
          .returning({ id: redFlags.id })
      : await db
          .delete(redFlags)
          .where(
            and(
              eq(redFlags.intakeId, intakeId),
              isNull(redFlags.acknowledgedAt),
              notInArray(redFlags.ruleId, ruleIds),
            ),
          )
          .returning({ id: redFlags.id })

  let inserted = 0
  for (const firing of firings) {
    const rows = await db
      .insert(redFlags)
      .values({
        intakeId,
        ruleId: firing.ruleId,
        severity: firing.severity,
        triggeredBy: [...firing.triggeredBy],
      })
      .onConflictDoUpdate({
        target: [redFlags.intakeId, redFlags.ruleId],
        set: { severity: firing.severity, triggeredBy: [...firing.triggeredBy] },
      })
      .returning({ id: redFlags.id, createdAt: redFlags.createdAt })
    if (rows.length > 0) inserted += 1
  }

  return { firings, inserted, cleared: cleared.length }
}

export type RedFlagView = {
  readonly id: string
  readonly ruleId: string
  readonly severity: RedFlagSeverity
  readonly triggeredBy: readonly string[]
  readonly acknowledgedAt: Date | null
  readonly acknowledgedByStaffId: string | null
  readonly createdAt: Date
}

const toView = (row: RedFlag): RedFlagView => ({
  id: row.id,
  ruleId: row.ruleId,
  severity: row.severity as RedFlagSeverity,
  triggeredBy: row.triggeredBy,
  acknowledgedAt: row.acknowledgedAt,
  acknowledgedByStaffId: row.acknowledgedByStaffId,
  createdAt: row.createdAt,
})

export const listForIntake = async (intakeId: string): Promise<readonly RedFlagView[]> => {
  const rows = await db.select().from(redFlags).where(eq(redFlags.intakeId, intakeId))
  return rows.map(toView)
}

/**
 * Mark a flag seen. Never auto-cleared, and never un-acknowledged.
 *
 * Scoped by intake as well as by id so a staff member cannot acknowledge a flag on a
 * record they did not open — the console always knows which intake it is on, and an
 * id-only update would make a mistyped id a silent write to somebody else's chart.
 */
export const acknowledge = async (
  intakeId: string,
  redFlagId: string,
  staffId: string,
): Promise<RedFlagView | null> => {
  const [row] = await db
    .update(redFlags)
    .set({ acknowledgedByStaffId: staffId, acknowledgedAt: new Date() })
    .where(
      and(
        eq(redFlags.id, redFlagId),
        eq(redFlags.intakeId, intakeId),
        isNull(redFlags.acknowledgedAt),
      ),
    )
    .returning()
  return row === undefined ? null : toView(row)
}

/** Severities present on an intake, for the queue's sort. */
export const severitiesFor = async (
  intakeIds: readonly string[],
): Promise<ReadonlyMap<string, readonly RedFlagSeverity[]>> => {
  if (intakeIds.length === 0) return new Map()
  const rows = await db
    .select({ intakeId: redFlags.intakeId, severity: redFlags.severity })
    .from(redFlags)
    .where(inArray(redFlags.intakeId, [...intakeIds]))

  const out = new Map<string, RedFlagSeverity[]>()
  for (const row of rows) {
    const list = out.get(row.intakeId) ?? []
    list.push(row.severity as RedFlagSeverity)
    out.set(row.intakeId, list)
  }
  return out
}
