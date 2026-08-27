import { relations } from 'drizzle-orm'
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core'

import type { Encrypted } from '@/lib/crypto'

/**
 * The erasable half of the two-table design (§8 Module D).
 *
 * Everything in this file is patient data and every row here is destroyed by an
 * erasure request. The counterpart is `consent.ts`, which holds the proof that
 * consent was given and contains nothing personal so that it can survive.
 *
 * ── How PHI columns are protected ────────────────────────────────────────────
 * Every column holding patient-typed text, a transcript, or an identifier is
 * declared `.$type<Encrypted>()`. `Encrypted` is a branded type from
 * `@/lib/crypto` that ONLY `encrypt()` can produce, so assigning a plain string to
 * one of these columns is a COMPILE ERROR. That is the whole mechanism: §10 says
 * PHI is encrypted at rest, and this makes forgetting it impossible rather than
 * merely discouraged.
 *
 * The import is `import type`, so it is erased at build time and `drizzle-kit
 * generate` never loads `@/lib/crypto` (and therefore never has to satisfy
 * `env.ts`). See drizzle.config.ts's header for why that matters.
 *
 * ── What is deliberately NOT encrypted ───────────────────────────────────────
 * Ids, timestamps, status, language, and the interview's own question keys. None
 * of them identify a person, and encrypting them would make the database
 * unqueryable — a WHERE on a GCM ciphertext matches nothing, because the IV is
 * fresh every write. Encrypting an index column is a common way to build a system
 * that is both slow and no more private.
 *
 * Age band and sex ARE stored in the clear, and that is a considered decision
 * rather than an oversight: they are needed for the red-flag rules (§8) and for
 * OPD load reporting, they are stored as a band rather than a birth date, and
 * neither is re-identifying on its own within a hospital's own database. The
 * patient's NAME, phone and ABHA address — the actual identifiers — are encrypted.
 */

// ── The spine ──────────────────────────────────────────────────────────────

/**
 * Lifecycle of one waiting-room session. Text rather than a pg enum: adding a
 * state to a state machine is routine, and `ALTER TYPE` in a migration against a
 * live clinical database is not something to invite.
 */
export const INTAKE_STATUS = {
  /** Created at the panel; language chosen, nothing collected. */
  started: 'started',
  /** Consent screens presented and answered (either way). */
  consented: 'consented',
  /** The interview is running. */
  interviewing: 'interviewing',
  /** Patient finished; worker is drafting the summary. */
  drafting: 'drafting',
  /** Draft ready, waiting in the doctor's queue. */
  ready: 'ready',
  /** The doctor accepted (possibly after editing). Read-only from here. */
  accepted: 'accepted',
  /** Patient walked away or the kiosk timed out. Retained briefly, then purged. */
  abandoned: 'abandoned',
  /** Erasure executed. The row is a tombstone: ids and timestamps, no content. */
  erased: 'erased',
} as const

export type IntakeStatus = (typeof INTAKE_STATUS)[keyof typeof INTAKE_STATUS]

export const intakes = pgTable(
  'mk_intakes',
  {
    id: uuid('id').defaultRandom().primaryKey(),

    /**
     * The short code the front desk reads out and the doctor types. Six characters
     * from an unambiguous alphabet (no O/0, no I/1/l) — a patient in a noisy OPD
     * has to hear it and staff have to key it, so the alphabet matters more than
     * the entropy. Unique, and NOT sequential: a sequential code would let anyone
     * enumerate the day's patients.
     */
    accessCode: varchar('access_code', { length: 8 }).notNull().unique(),

    status: varchar('status', { length: 20 }).notNull().default(INTAKE_STATUS.started),

    /** The language the patient chose. Always one of SHIPPED_LANGUAGES. */
    locale: varchar('locale', { length: 8 }).notNull(),

    /** Which physical panel. An asset tag, not a patient attribute. */
    kioskId: varchar('kiosk_id', { length: 64 }),

    /** Set when a doctor opens the intake; scopes the console's queue. */
    assignedStaffId: uuid('assigned_staff_id'),

    /**
     * When the doctor accepted the summary. Non-null means the intake is locked
     * and every write path must refuse with INTAKE_LOCKED. A timestamp rather than
     * a boolean because "when" is an audit question and "whether" is derivable.
     */
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),

    /**
     * When erasure ran. The row survives as a tombstone so the consent receipts
     * still have something to point at and the audit log stays coherent, but every
     * PHI child row is gone by then.
     */
    erasedAt: timestamp('erased_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // The doctor console's queue: everything ready, oldest first.
    index('mk_intakes_status_created_idx').on(table.status, table.createdAt),
    index('mk_intakes_staff_idx').on(table.assignedStaffId),
  ],
)

// ── Patient identity ───────────────────────────────────────────────────────

/**
 * One row per intake. Split from `mk_intakes` rather than merged into it for a
 * single reason that justifies the join: erasure is then a DELETE of this row,
 * which leaves the intake's ids, timings and consent trail intact and provably
 * content-free. Merging the two would make erasure an UPDATE that nulls fifteen
 * columns, and a partially-nulled row is a much weaker claim than an absent one.
 */
export const patientData = pgTable(
  'mk_patient_data',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    intakeId: uuid('intake_id')
      .notNull()
      .unique()
      .references(() => intakes.id, { onDelete: 'cascade' }),

    /** Encrypted. The name as the patient gave it, in their own script. */
    fullName: text('full_name').$type<Encrypted>(),

    /** Encrypted. Digits only after validation; still an identifier. */
    phone: text('phone').$type<Encrypted>(),

    /**
     * Encrypted. The ABHA *address* (e.g. `someone@abdm`) and only that.
     *
     * §10, absolute: an Aadhaar number is NEVER written to this database. The ABDM
     * flow takes an Aadhaar/mobile at the gateway and returns an address; the
     * number does not come back to us and there is no column for it here. If you
     * are adding one, stop.
     */
    abhaAddress: text('abha_address').$type<Encrypted>(),

    /**
     * Age in years, in the clear. Needed by the red-flag rules — several
     * paediatric and geriatric thresholds are age-gated — and by OPD reporting.
     * A `smallint` rather than a birth date: a date of birth is a much stronger
     * identifier and the clinical rules never need the extra precision.
     */
    ageYears: smallint('age_years'),

    /**
     * `female` | `male` | `other` | `undisclosed`, in the clear. Clinically
     * load-bearing (several red flags are sex-specific) and `undisclosed` is a real
     * option rather than a null, because a patient declining to say is different
     * information from nobody having asked.
     */
    sex: varchar('sex', { length: 16 }),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('mk_patient_data_intake_idx').on(table.intakeId)],
)

export const SEX = {
  female: 'female',
  male: 'male',
  other: 'other',
  undisclosed: 'undisclosed',
} as const

export type Sex = (typeof SEX)[keyof typeof SEX]

// ── The interview ──────────────────────────────────────────────────────────

/**
 * One answer to one question.
 *
 * `questionKey` is a stable identifier from `features/interview/ontology` — not
 * the question text, which changes with translation and rewording. An answer whose
 * meaning depends on a string that was edited last month is an answer nobody can
 * trust; the key is the contract and the text is presentation.
 */
export const answers = pgTable(
  'mk_answers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    intakeId: uuid('intake_id')
      .notNull()
      .references(() => intakes.id, { onDelete: 'cascade' }),

    /** Ontology key, e.g. `pain.site` or `dashavidha.prakriti`. Never PHI. */
    questionKey: varchar('question_key', { length: 128 }).notNull(),

    /**
     * Encrypted free text, when the patient typed or spoke a sentence. Null for a
     * pure choice answer — the choice lives in `selectedCodes`, which needs to be
     * queryable and contains no free expression.
     */
    valueText: text('value_text').$type<Encrypted>(),

    /**
     * Chosen option ids, in the clear. These are our own ontology tokens
     * (`site.epigastric`, `duration.gt_2_weeks`), not the patient's words, so they
     * carry no expression and every clinical rule and chart needs to read them.
     */
    selectedCodes: jsonb('selected_codes').$type<string[]>().notNull().default([]),

    /**
     * A numeric answer where the ontology defines one — a 0–10 pain score, a
     * count of days. Kept separate from `valueText` so a threshold rule is a SQL
     * comparison rather than a decrypt-and-parse over every row.
     */
    valueNumber: integer('value_number'),

    /**
     * How this answer arrived: `tap`, `type`, `voice`, or `staff`. Provenance is
     * §8's whole point — the doctor needs to know a symptom came from a
     * transcription rather than a tap, because the failure modes differ.
     */
    inputMode: varchar('input_mode', { length: 16 }).notNull(),

    /**
     * The audio clip this answer was transcribed from, when `inputMode = voice`.
     *
     * THIS COLUMN IS THE NOVEL PART OF THE SYSTEM and the reason the pitch does
     * not claim audio-linked transcripts are new: they are not. What is new here is
     * that the provenance is bound to a STRUCTURED CLINICAL FIELD — a doctor
     * looking at `pain.onset` can play the four seconds of audio that produced it,
     * rather than scrubbing a recording of the whole consultation.
     */
    audioClipId: uuid('audio_clip_id'),

    /** Character offsets into the clip's transcript, so playback can seek. */
    transcriptStart: integer('transcript_start'),
    transcriptEnd: integer('transcript_end'),

    /**
     * Whether a human confirmed the machine's reading back to them. An unconfirmed
     * voice answer is shown to the doctor differently — see §8. Default false, and
     * it is set only by an explicit patient action, never inferred.
     */
    confirmedByPatient: boolean('confirmed_by_patient').notNull().default(false),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // One answer per question per intake; a re-answer is an UPDATE, so the
    // interview cannot silently accumulate two contradictory values.
    unique('mk_answers_intake_question_key').on(table.intakeId, table.questionKey),
    index('mk_answers_intake_idx').on(table.intakeId),
    index('mk_answers_clip_idx').on(table.audioClipId),
  ],
)

export const INPUT_MODE = {
  tap: 'tap',
  type: 'type',
  voice: 'voice',
  /** Entered by a staff member on the patient's behalf. Always visibly marked. */
  staff: 'staff',
} as const

export type InputMode = (typeof INPUT_MODE)[keyof typeof INPUT_MODE]

// ── Relations ──────────────────────────────────────────────────────────────

/**
 * Declared so the query builder can traverse them. Note there is deliberately no
 * relation to `consentReceipts`: that table has no foreign key by design (see
 * consent.ts), so a join is written explicitly where it is wanted, which keeps the
 * erasure boundary visible in the query rather than hidden in a relation.
 */
export const intakeRelations = relations(intakes, ({ one, many }) => ({
  patient: one(patientData, {
    fields: [intakes.id],
    references: [patientData.intakeId],
  }),
  answers: many(answers),
}))

export const patientDataRelations = relations(patientData, ({ one }) => ({
  intake: one(intakes, {
    fields: [patientData.intakeId],
    references: [intakes.id],
  }),
}))

export const answerRelations = relations(answers, ({ one }) => ({
  intake: one(intakes, {
    fields: [answers.intakeId],
    references: [intakes.id],
  }),
}))

export type Intake = typeof intakes.$inferSelect
export type NewIntake = typeof intakes.$inferInsert
export type PatientData = typeof patientData.$inferSelect
export type NewPatientData = typeof patientData.$inferInsert
export type Answer = typeof answers.$inferSelect
export type NewAnswer = typeof answers.$inferInsert
