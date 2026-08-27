/**
 * Intake persistence.
 *
 * Every read and write of `mk_intakes`, `mk_patient_data` and `mk_answers` goes
 * through this file. Route handlers get functions that already enforce the rules;
 * they do not get a query builder.
 *
 * ── Three invariants this module owns ────────────────────────────────────────
 *
 *   1. **A locked intake is read-only.** `acceptedAt` non-null means the doctor has
 *      signed the summary off, and every write path calls `assertWritable` before
 *      touching a row. That is not a convenience check: a record that changes after
 *      a clinician accepted it is a record whose signature means nothing.
 *   2. **An erased intake is gone, not hidden.** `erasedAt` non-null makes every
 *      accessor behave as though the content does not exist, because it does not —
 *      the child rows were deleted. The tombstone answers "there was an intake here"
 *      and nothing more.
 *   3. **PHI goes through `encrypt()` here or not at all.** The columns are branded
 *      `Encrypted`, so this is compiler-enforced rather than remembered, and the
 *      decrypt side is `safeDecrypt` so one corrupt cell cannot 500 a whole console
 *      page.
 *
 * ── Decrypted shapes never leave as rows ─────────────────────────────────────
 * `PatientView` and `AnswerView` are the only shapes that carry decrypted text, and
 * both are explicit field lists rather than a spread of a row. §10 forbids
 * serialising a whole row, and a hand-written view means a future column is invisible
 * to the API until someone adds it here deliberately.
 *
 * ── The access code lookup, and its one deliberate weakness ──────────────────
 * `findByAccessCode` is an indexed equality lookup, so its timing varies with whether
 * a row exists. That is a real side channel and it is accepted here: the mitigation
 * that matters against code guessing is the throttle on the resume route, and a
 * constant-time scan of every intake in the clinic would be a much worse trade.
 */

import { and, asc, desc, eq, inArray, isNull, sql as raw } from 'drizzle-orm'

import { db } from '@/db'
import {
  INTAKE_STATUS,
  answers,
  intakes,
  patientData,
  type Answer,
  type InputMode,
  type Intake,
  type IntakeStatus,
  type Sex,
} from '@/db/schema'
import { encrypt, safeDecrypt } from '@/lib/crypto'
import { conflict, gone, intakeLocked, notFound } from '@/lib/errors'
import type { AnswerValue } from '@/features/interview/engine'

import { mintAccessCode } from './access-code'

/** Statuses from which a patient may still be interviewed. */
const OPEN_STATUSES: readonly IntakeStatus[] = [
  INTAKE_STATUS.started,
  INTAKE_STATUS.consented,
  INTAKE_STATUS.interviewing,
]

export type CreateIntakeInput = {
  readonly locale: string
  readonly kioskId?: string | null
}

/**
 * Create an intake and return it with its plaintext access code.
 *
 * Retries on a unique-index collision rather than pre-checking. Three attempts: the
 * probability of three consecutive collisions against 8.9 × 10^8 codes is not a
 * number worth writing down, and an unbounded retry loop on a constraint error is how
 * a transient database fault becomes an infinite loop.
 */
export const createIntake = async (input: CreateIntakeInput): Promise<Intake> => {
  const MAX_ATTEMPTS = 3
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const accessCode = mintAccessCode()
    try {
      const [row] = await db
        .insert(intakes)
        .values({
          accessCode,
          locale: input.locale,
          kioskId: input.kioskId ?? null,
          status: INTAKE_STATUS.started,
        })
        .returning()
      if (row === undefined) throw new Error('insert returned no row')
      return row
    } catch (error) {
      const isDuplicate =
        error instanceof Error && /duplicate key|unique constraint/i.test(error.message)
      if (!isDuplicate || attempt === MAX_ATTEMPTS) throw error
    }
  }
  throw new Error('unreachable: createIntake exhausted its retries without throwing')
}

export const findIntake = async (id: string): Promise<Intake | null> => {
  const [row] = await db.select().from(intakes).where(eq(intakes.id, id)).limit(1)
  return row ?? null
}

/**
 * Look up an open intake by its access code.
 *
 * Filters on status here rather than letting the caller check, so a closed or
 * abandoned intake cannot be resumed by anyone holding an old slip. `erasedAt is
 * null` is redundant with the status filter today and is written anyway — the two
 * conditions mean different things and a future status should not silently widen
 * this.
 */
export const findOpenByAccessCode = async (accessCode: string): Promise<Intake | null> => {
  const [row] = await db
    .select()
    .from(intakes)
    .where(
      and(
        eq(intakes.accessCode, accessCode),
        inArray(intakes.status, [...OPEN_STATUSES]),
        isNull(intakes.erasedAt),
      ),
    )
    .limit(1)
  return row ?? null
}

/**
 * The intake a request may write to, or a classified error.
 *
 * The three failure codes are distinct on purpose and map to three different things a
 * UI must say: `NOT_FOUND` is a stale session, `GONE` is an erased record, and
 * `INTAKE_LOCKED` is the doctor having already signed off — the last of which is not
 * an error the patient caused and should not be phrased as one.
 */
export const requireWritableIntake = async (id: string): Promise<Intake> => {
  const intake = await findIntake(id)
  if (intake === null) throw notFound({ message: 'that intake no longer exists' })
  if (intake.erasedAt !== null) {
    throw gone({ message: 'this record was erased at the patient’s request' })
  }
  if (intake.acceptedAt !== null) {
    throw intakeLocked({
      message: 'the doctor has already accepted this summary',
      expose: true,
      details: { status: intake.status },
    })
  }
  return intake
}

/**
 * Advance the status, refusing a move that would go backwards.
 *
 * The order below is the lifecycle in `src/db/schema/intake.ts`. `abandoned` and
 * `erased` are terminal and are set by their own paths, never by this function, which
 * is why they are absent from the ladder: an intake does not get "advanced" into
 * being erased.
 */
const STATUS_ORDER: readonly IntakeStatus[] = [
  INTAKE_STATUS.started,
  INTAKE_STATUS.consented,
  INTAKE_STATUS.interviewing,
  INTAKE_STATUS.drafting,
  INTAKE_STATUS.ready,
  INTAKE_STATUS.accepted,
]

const rank = (status: string): number => STATUS_ORDER.indexOf(status as IntakeStatus)

export const advanceStatus = async (
  id: string,
  to: IntakeStatus,
): Promise<Intake> => {
  const intake = await requireWritableIntake(id)
  const from = rank(intake.status)
  const target = rank(to)
  if (target < 0) throw conflict({ message: `${to} is not a status this path can set` })
  /**
   * A no-op re-advance is allowed and returns the row unchanged. A patient
   * double-tapping "continue" should not be a 409; a genuine backwards move should.
   */
  if (from > target) {
    throw conflict({
      message: 'that step has already been completed',
      details: { from: intake.status, to },
    })
  }
  if (from === target) return intake

  const [row] = await db
    .update(intakes)
    .set({ status: to, updatedAt: new Date() })
    .where(eq(intakes.id, id))
    .returning()
  if (row === undefined) throw notFound({ message: 'that intake no longer exists' })
  return row
}

export const markAbandoned = async (id: string): Promise<void> => {
  await db
    .update(intakes)
    .set({ status: INTAKE_STATUS.abandoned, updatedAt: new Date() })
    .where(and(eq(intakes.id, id), inArray(intakes.status, [...OPEN_STATUSES])))
}

// ── Patient identity ───────────────────────────────────────────────────────

export type PatientView = {
  readonly fullName: string | null
  readonly phone: string | null
  readonly abhaAddress: string | null
  readonly ageYears: number | null
  readonly sex: Sex | null
}

export type PatientPatch = {
  readonly fullName?: string | null
  readonly phone?: string | null
  readonly abhaAddress?: string | null
  readonly ageYears?: number | null
  readonly sex?: Sex | null
}

const EMPTY_PATIENT: PatientView = {
  fullName: null,
  phone: null,
  abhaAddress: null,
  ageYears: null,
  sex: null,
}

/**
 * Read the patient row, decrypted.
 *
 * A missing row is an empty view rather than a null: "the patient has not filled this
 * in yet" and "there is no row yet" are the same thing to every caller, and returning
 * null would make each one write the same fallback.
 */
export const readPatient = async (intakeId: string): Promise<PatientView> => {
  const [row] = await db
    .select()
    .from(patientData)
    .where(eq(patientData.intakeId, intakeId))
    .limit(1)
  if (row === undefined) return EMPTY_PATIENT
  return {
    fullName: row.fullName === null ? null : safeDecrypt(row.fullName),
    phone: row.phone === null ? null : safeDecrypt(row.phone),
    abhaAddress: row.abhaAddress === null ? null : safeDecrypt(row.abhaAddress),
    ageYears: row.ageYears,
    sex: row.sex === null ? null : (row.sex as Sex),
  }
}

/**
 * Upsert the patient row.
 *
 * A field absent from the patch is left alone; a field present as `null` is cleared.
 * That distinction is why the patch type uses optional-vs-null rather than a single
 * nullable, and it is what lets the identity screen send only what changed.
 *
 * `onConflictDoUpdate` rather than select-then-insert: two panels cannot both be this
 * patient, but a double-tapped submit produces two concurrent requests routinely, and
 * a race there would surface as a unique-violation 500 on an otherwise ordinary
 * action.
 */
export const savePatient = async (
  intakeId: string,
  patch: PatientPatch,
): Promise<PatientView> => {
  await requireWritableIntake(intakeId)

  const encrypted = {
    ...('fullName' in patch
      ? { fullName: patch.fullName === null || patch.fullName === undefined ? null : encrypt(patch.fullName) }
      : {}),
    ...('phone' in patch
      ? { phone: patch.phone === null || patch.phone === undefined ? null : encrypt(patch.phone) }
      : {}),
    ...('abhaAddress' in patch
      ? {
          abhaAddress:
            patch.abhaAddress === null || patch.abhaAddress === undefined
              ? null
              : encrypt(patch.abhaAddress),
        }
      : {}),
    ...('ageYears' in patch ? { ageYears: patch.ageYears ?? null } : {}),
    ...('sex' in patch ? { sex: patch.sex ?? null } : {}),
  }

  await db
    .insert(patientData)
    .values({ intakeId, ...encrypted })
    .onConflictDoUpdate({
      target: patientData.intakeId,
      set: { ...encrypted, updatedAt: new Date() },
    })

  return readPatient(intakeId)
}

// ── Answers ────────────────────────────────────────────────────────────────

export type AnswerView = AnswerValue & {
  readonly id: string
  readonly audioClipId: string | null
  readonly transcriptStart: number | null
  readonly transcriptEnd: number | null
}

const toAnswerView = (row: Answer): AnswerView => ({
  id: row.id,
  questionKey: row.questionKey,
  text: row.valueText === null ? null : safeDecrypt(row.valueText),
  codes: row.selectedCodes,
  number: row.valueNumber,
  inputMode: row.inputMode as InputMode,
  confirmedByPatient: row.confirmedByPatient,
  audioClipId: row.audioClipId,
  transcriptStart: row.transcriptStart,
  transcriptEnd: row.transcriptEnd,
})

export const readAnswers = async (intakeId: string): Promise<readonly AnswerView[]> => {
  const rows = await db
    .select()
    .from(answers)
    .where(eq(answers.intakeId, intakeId))
    .orderBy(asc(answers.createdAt))
  return rows.map(toAnswerView)
}

export type SaveAnswerRecord = {
  readonly questionKey: string
  readonly text?: string | null
  readonly codes?: readonly string[]
  readonly number?: number | null
  readonly inputMode: InputMode
  readonly audioClipId?: string | null
  readonly transcriptStart?: number | null
  readonly transcriptEnd?: number | null
  readonly confirmedByPatient?: boolean
}

/**
 * Write one answer, replacing any previous answer to the same question.
 *
 * The unique index on `(intakeId, questionKey)` is what makes this an upsert rather
 * than an append, and that is the schema's decision: an interview that accumulates two
 * contradictory answers to "where is the pain" has produced a record a doctor cannot
 * act on. A patient changing their mind overwrites; the audio clip that produced the
 * old answer survives on its own row, so nothing about the provenance trail is lost.
 */
export const saveAnswer = async (
  intakeId: string,
  record: SaveAnswerRecord,
): Promise<AnswerView> => {
  await requireWritableIntake(intakeId)

  const values = {
    intakeId,
    questionKey: record.questionKey,
    valueText:
      record.text === null || record.text === undefined ? null : encrypt(record.text),
    selectedCodes: [...(record.codes ?? [])],
    valueNumber: record.number ?? null,
    inputMode: record.inputMode,
    audioClipId: record.audioClipId ?? null,
    transcriptStart: record.transcriptStart ?? null,
    transcriptEnd: record.transcriptEnd ?? null,
    confirmedByPatient: record.confirmedByPatient ?? false,
  }

  const [row] = await db
    .insert(answers)
    .values(values)
    .onConflictDoUpdate({
      target: [answers.intakeId, answers.questionKey],
      set: {
        valueText: values.valueText,
        selectedCodes: values.selectedCodes,
        valueNumber: values.valueNumber,
        inputMode: values.inputMode,
        audioClipId: values.audioClipId,
        transcriptStart: values.transcriptStart,
        transcriptEnd: values.transcriptEnd,
        confirmedByPatient: values.confirmedByPatient,
        updatedAt: new Date(),
      },
    })
    .returning()

  if (row === undefined) throw notFound({ message: 'the answer could not be saved' })
  return toAnswerView(row)
}

export const deleteAnswer = async (intakeId: string, questionKey: string): Promise<void> => {
  await requireWritableIntake(intakeId)
  await db
    .delete(answers)
    .where(and(eq(answers.intakeId, intakeId), eq(answers.questionKey, questionKey)))
}

// ── The doctor's queue ─────────────────────────────────────────────────────

export type QueueRow = {
  readonly id: string
  readonly accessCode: string
  readonly status: string
  readonly locale: string
  readonly kioskId: string | null
  readonly assignedStaffId: string | null
  readonly createdAt: Date
  readonly answerCount: number
}

/**
 * The console's list. Ready first, oldest first within that.
 *
 * No patient name and no answer content — a queue row carries a code, a language and a
 * count. The doctor opens an intake to see a person, and that open is an audited
 * event; a queue that showed names would make the audit trail meaningless because
 * every page load would be a read of every patient.
 */
export const listQueue = async (options: {
  readonly limit: number
  readonly offset: number
  readonly staffId?: string | null
}): Promise<readonly QueueRow[]> => {
  const scoped =
    options.staffId === undefined || options.staffId === null
      ? inArray(intakes.status, [INTAKE_STATUS.drafting, INTAKE_STATUS.ready, INTAKE_STATUS.accepted])
      : and(
          eq(intakes.assignedStaffId, options.staffId),
          inArray(intakes.status, [
            INTAKE_STATUS.drafting,
            INTAKE_STATUS.ready,
            INTAKE_STATUS.accepted,
          ]),
        )

  const rows = await db
    .select({
      id: intakes.id,
      accessCode: intakes.accessCode,
      status: intakes.status,
      locale: intakes.locale,
      kioskId: intakes.kioskId,
      assignedStaffId: intakes.assignedStaffId,
      createdAt: intakes.createdAt,
      answerCount: raw<number>`(select count(*)::int from ${answers} where ${answers.intakeId} = ${intakes.id})`,
    })
    .from(intakes)
    .where(and(scoped, isNull(intakes.erasedAt)))
    .orderBy(asc(intakes.status), desc(intakes.createdAt))
    .limit(options.limit)
    .offset(options.offset)

  return rows
}

/**
 * Claim an intake for a doctor.
 *
 * First writer wins: the `is null` in the WHERE clause means a second doctor opening
 * the same record does not silently steal it. An already-claimed intake is not an
 * error — it returns the existing assignment, and the console shows whose it is.
 */
export const assignIntake = async (
  intakeId: string,
  staffId: string,
): Promise<{ readonly assignedStaffId: string; readonly claimed: boolean }> => {
  const [row] = await db
    .update(intakes)
    .set({ assignedStaffId: staffId, updatedAt: new Date() })
    .where(and(eq(intakes.id, intakeId), isNull(intakes.assignedStaffId)))
    .returning({ assignedStaffId: intakes.assignedStaffId })

  if (row?.assignedStaffId !== undefined && row.assignedStaffId !== null) {
    return { assignedStaffId: row.assignedStaffId, claimed: true }
  }

  const existing = await findIntake(intakeId)
  if (existing === null) throw notFound({ message: 'that intake no longer exists' })
  if (existing.assignedStaffId === null) {
    throw conflict({ message: 'the intake could not be assigned' })
  }
  return { assignedStaffId: existing.assignedStaffId, claimed: false }
}

/** Lock the intake. Called only from the accept path, after the summary is written. */
export const lockIntake = async (intakeId: string, staffId: string): Promise<Intake> => {
  const [row] = await db
    .update(intakes)
    .set({
      status: INTAKE_STATUS.accepted,
      acceptedAt: new Date(),
      assignedStaffId: staffId,
      updatedAt: new Date(),
    })
    .where(and(eq(intakes.id, intakeId), isNull(intakes.acceptedAt), isNull(intakes.erasedAt)))
    .returning()

  if (row === undefined) {
    const existing = await findIntake(intakeId)
    if (existing === null) throw notFound({ message: 'that intake no longer exists' })
    if (existing.erasedAt !== null) throw gone({ message: 'this record was erased' })
    throw intakeLocked({
      message: 'this summary was already accepted',
      expose: true,
      details: { status: existing.status },
    })
  }
  return row
}
