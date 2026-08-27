import { relations } from 'drizzle-orm'
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core'

import type { Encrypted } from '@/lib/crypto'
import { intakes } from './intake'

/**
 * Documents and audio — the two things a patient brings that are bytes rather than
 * answers. Both are erasable PHI and both cascade from the intake.
 *
 * The bytes themselves live in MinIO (see `src/lib/storage.ts`); these tables hold
 * the object key plus whatever we derived from the bytes. That derived text — OCR
 * output, a transcript — is PHI as much as the original, and is encrypted here for
 * the same reason and by the same branded-type mechanism as `intake.ts`.
 *
 * ── Deleting a row is only half of an erasure ─────────────────────────────────
 * A cascade delete here removes the metadata and leaves the object in the bucket.
 * The erasure job (§8 Module D) therefore reads these rows FIRST, deletes the
 * objects by key, and only then deletes the rows. `storage.intakePrefixes()` exists
 * as the belt to that braces: it can sweep an intake's whole prefix even if a row
 * was already gone.
 */

// ── Scanned and photographed documents ─────────────────────────────────────

export const DOCUMENT_KIND = {
  prescription: 'prescription',
  labReport: 'lab_report',
  dischargeSummary: 'discharge_summary',
  /** Anything the classifier could not place. Shown to the doctor as unclassified. */
  other: 'other',
} as const

export type DocumentKind = (typeof DOCUMENT_KIND)[keyof typeof DOCUMENT_KIND]

export const OCR_STATUS = {
  pending: 'pending',
  running: 'running',
  done: 'done',
  /** OCR ran and produced nothing usable. The image is still shown to the doctor. */
  empty: 'empty',
  failed: 'failed',
} as const

export type OcrStatus = (typeof OCR_STATUS)[keyof typeof OCR_STATUS]

export const documents = pgTable(
  'mk_documents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    intakeId: uuid('intake_id')
      .notNull()
      .references(() => intakes.id, { onDelete: 'cascade' }),

    /**
     * The storage key, built by `storage.objectKey()`. Opaque by construction — no
     * patient name and not the filename the phone produced, because a key ends up
     * in bucket listings and logs.
     */
    objectKey: text('object_key').notNull().unique(),

    /**
     * The original filename, ENCRYPTED.
     *
     * It is kept because a doctor asking "which of these four is the cardiology
     * one" is helped by it, and it is encrypted because a filename is one of the
     * most reliably identifying strings a patient will ever hand a system —
     * `Ramesh_ECG_Jan.jpg` is a name, a test and a date in one field.
     */
    originalFilename: text('original_filename').$type<Encrypted>(),

    /** From our own magic-bytes allowlist, not from the client's Content-Type. */
    mimeType: varchar('mime_type', { length: 64 }).notNull(),
    byteSize: integer('byte_size').notNull(),

    /**
     * SHA-256 of the bytes, hex. Two jobs: de-duplicating the same prescription
     * photographed twice, and proving the stored object is the one that was
     * uploaded. A hash of a document is not a document, so it is not encrypted.
     */
    sha256: varchar('sha256', { length: 64 }).notNull(),

    kind: varchar('kind', { length: 32 }).notNull().default(DOCUMENT_KIND.other),
    ocrStatus: varchar('ocr_status', { length: 16 }).notNull().default(OCR_STATUS.pending),

    /** Encrypted. Everything the OCR adapter read off the page. */
    ocrText: text('ocr_text').$type<Encrypted>(),

    /**
     * Which adapter produced `ocrText` and how sure it was. Provenance, in the
     * clear: `tesseract` vs `bhashini` is exactly what a doctor needs to know when
     * a drug name looks wrong, and it is also the audit answer to "did this leave
     * the premises".
     */
    ocrAdapter: varchar('ocr_adapter', { length: 32 }),
    ocrConfidence: real('ocr_confidence'),
    ocrCompletedAt: timestamp('ocr_completed_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('mk_documents_intake_idx').on(table.intakeId),
    index('mk_documents_ocr_status_idx').on(table.ocrStatus),
    index('mk_documents_sha_idx').on(table.intakeId, table.sha256),
  ],
)

// ── Recorded audio ─────────────────────────────────────────────────────────

export const ASR_STATUS = {
  pending: 'pending',
  running: 'running',
  done: 'done',
  failed: 'failed',
  /**
   * Consent for audio retention was withdrawn, so the object was deleted while the
   * transcript was kept. A distinct state because "no audio" and "audio the patient
   * asked us to destroy" must not look the same to a doctor.
   */
  audioDiscarded: 'audio_discarded',
} as const

export type AsrStatus = (typeof ASR_STATUS)[keyof typeof ASR_STATUS]

export const audioClips = pgTable(
  'mk_audio_clips',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    intakeId: uuid('intake_id')
      .notNull()
      .references(() => intakes.id, { onDelete: 'cascade' }),

    /**
     * Nullable, unlike a document's, because a clip outlives its object: when
     * `audio_retention` consent is withdrawn the bytes go and the key is nulled,
     * while the transcript the patient already confirmed stays part of the record.
     */
    objectKey: text('object_key').unique(),

    /** Which ontology question the patient was answering. Never PHI. */
    questionKey: varchar('question_key', { length: 128 }),

    durationMs: integer('duration_ms').notNull(),
    /** `audio/webm`, `audio/wav`. From the recorder, validated server-side. */
    mimeType: varchar('mime_type', { length: 64 }).notNull(),

    asrStatus: varchar('asr_status', { length: 24 }).notNull().default(ASR_STATUS.pending),

    /** Encrypted. What the ASR adapter heard. */
    transcript: text('transcript').$type<Encrypted>(),

    /**
     * Provenance, in the clear and non-negotiable.
     *
     * `asrAdapter` and `asrModelId` record WHICH model produced the transcript.
     * §9's hard constraint lives here: the English Whisper model
     * (`ai4bharat/whisper-medium-en--gpu--t4`) is English ONLY, and a transcript
     * claiming Marathi from an English model is a bug this column makes visible.
     * The model id is stored verbatim as the service publishes it — inconsistent
     * casing and slashes included — because a normalised id no longer matches
     * anything you can look up.
     */
    asrAdapter: varchar('asr_adapter', { length: 32 }),
    asrModelId: varchar('asr_model_id', { length: 128 }),
    /** The language the audio was DECLARED to be, i.e. the patient's choice. */
    asrLocale: varchar('asr_locale', { length: 8 }),
    asrConfidence: real('asr_confidence'),
    asrCompletedAt: timestamp('asr_completed_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('mk_audio_clips_intake_idx').on(table.intakeId),
    index('mk_audio_clips_status_idx').on(table.asrStatus),
  ],
)

// ── The drafted summary ────────────────────────────────────────────────────

export const SUMMARY_STATUS = {
  /** The worker is drafting. */
  drafting: 'drafting',
  /** A draft exists and no doctor has touched it. */
  drafted: 'drafted',
  /** A doctor changed the text before accepting. */
  edited: 'edited',
  /** A doctor accepted it, edited or not. Immutable from here. */
  accepted: 'accepted',
  /** A doctor threw the draft away and wrote their own note elsewhere. */
  rejected: 'rejected',
  failed: 'failed',
} as const

export type SummaryStatus = (typeof SUMMARY_STATUS)[keyof typeof SUMMARY_STATUS]

/**
 * The clinical summary.
 *
 * `draftText` and `finalText` are BOTH stored, always, and never overwritten by
 * one another. That is the governing principle of this system made physical: "the
 * machine collects, the doctor decides" is only auditable if you can still see what
 * the machine proposed after the doctor has decided. A schema that lets an edit
 * overwrite the draft cannot answer "what did the AI actually say", which is the
 * first question anyone reviewing an AI-assisted record will ask.
 */
export const summaries = pgTable(
  'mk_summaries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    intakeId: uuid('intake_id')
      .notNull()
      .unique()
      .references(() => intakes.id, { onDelete: 'cascade' }),

    status: varchar('status', { length: 16 }).notNull().default(SUMMARY_STATUS.drafting),

    /** Encrypted. What the LLM proposed. Never modified after it is written. */
    draftText: text('draft_text').$type<Encrypted>(),

    /** Encrypted. What the doctor signed off. Null until they accept. */
    finalText: text('final_text').$type<Encrypted>(),

    /**
     * Provenance, in the clear. `llm_adapter=ollama` is the on-prem default and
     * this column is how a hospital proves, per record, that no clinical text left
     * the building. `mock` is honest about a demo.
     */
    llmAdapter: varchar('llm_adapter', { length: 32 }),
    llmModel: varchar('llm_model', { length: 128 }),
    /** Wall-clock the draft took. Feeds the "does it fit in the gap" argument. */
    draftDurationMs: integer('draft_duration_ms'),

    /**
     * Whether any part of the draft was produced by a service outside the
     * hospital's network. Derived from the adapter at write time and stored, not
     * computed on read — the configuration can change, and this row must keep
     * telling the truth about the moment it was written.
     */
    leftPremises: boolean('left_premises').notNull().default(false),

    draftedAt: timestamp('drafted_at', { withTimezone: true }),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedByStaffId: uuid('accepted_by_staff_id'),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('mk_summaries_intake_idx').on(table.intakeId)],
)

// ── Suggested codes ────────────────────────────────────────────────────────

export const CODE_SYSTEM = {
  /**
   * NAMASTE — Ayush terminologies. There is no public bulk download and no
   * official machine-readable mapping file, so every code here came from the
   * hand-curated seed in `content/` or an operator's own CSV. Never write code
   * that assumes an official NAMASTE API exists.
   */
  namaste: 'NAMASTE',
  /** ICD-11 MMS, including the Traditional Medicine (TM2) chapter. */
  icd11: 'ICD-11',
} as const

export type CodeSystem = (typeof CODE_SYSTEM)[keyof typeof CODE_SYSTEM]

export const CODE_DECISION = {
  /** Proposed by the system; nobody has looked. */
  suggested: 'suggested',
  accepted: 'accepted',
  rejected: 'rejected',
} as const

export type CodeDecision = (typeof CODE_DECISION)[keyof typeof CODE_DECISION]

/**
 * A code the system proposed and a doctor accepted or rejected.
 *
 * The rejections are kept. They are the more useful half of this table: a
 * suggestion a doctor throws out is the training signal for whether the mapping is
 * any good, and deleting it would leave the system permanently unable to say how
 * often it was wrong.
 */
export const codeSuggestions = pgTable(
  'mk_code_suggestions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    intakeId: uuid('intake_id')
      .notNull()
      .references(() => intakes.id, { onDelete: 'cascade' }),

    system: varchar('system', { length: 16 }).notNull(),
    /** The code as the terminology publishes it. Not PHI. */
    code: varchar('code', { length: 64 }).notNull(),
    /** The display term, in the clear — it belongs to the terminology, not to the patient. */
    display: text('display').notNull(),

    /**
     * Which structured field this code was inferred from. The provenance chain runs
     * field → answer → audio clip, so a doctor can trace a proposed diagnosis code
     * back to the sentence the patient said.
     */
    sourceQuestionKey: varchar('source_question_key', { length: 128 }),

    /** 0–1, from the mapping. Shown to the doctor; never used to auto-accept. */
    confidence: real('confidence'),

    decision: varchar('decision', { length: 16 }).notNull().default(CODE_DECISION.suggested),
    decidedByStaffId: uuid('decided_by_staff_id'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('mk_code_suggestions_intake_idx').on(table.intakeId),
    index('mk_code_suggestions_decision_idx').on(table.decision),
  ],
)

// ── Red flags ──────────────────────────────────────────────────────────────

export const RED_FLAG_SEVERITY = {
  /** See a doctor sooner than the queue would suggest. */
  expedite: 'expedite',
  /** Interrupt the queue now. */
  urgent: 'urgent',
} as const

export type RedFlagSeverity = (typeof RED_FLAG_SEVERITY)[keyof typeof RED_FLAG_SEVERITY]

/**
 * A rule that fired.
 *
 * Rule-based, deterministic, and NOT a diagnosis — MediKiosk never diagnoses. A
 * red flag says "a human should look at this sooner", which is a triage statement
 * about queue order, and the doctor remains the only one who decides what it means.
 *
 * `ruleId` points at a rule in `features/interview/red-flags`, so the reason a flag
 * fired is reproducible from the answers rather than being an opaque model output.
 */
export const redFlags = pgTable(
  'mk_red_flags',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    intakeId: uuid('intake_id')
      .notNull()
      .references(() => intakes.id, { onDelete: 'cascade' }),

    ruleId: varchar('rule_id', { length: 64 }).notNull(),
    severity: varchar('severity', { length: 16 }).notNull(),

    /**
     * The ontology keys whose answers triggered the rule, in the clear. Keys, not
     * values — the doctor UI resolves them to the (encrypted) answers itself, so
     * this column never becomes a second copy of the PHI.
     */
    triggeredBy: jsonb('triggered_by').$type<string[]>().notNull().default([]),

    /** A doctor marking a flag as seen. Never auto-cleared by the system. */
    acknowledgedByStaffId: uuid('acknowledged_by_staff_id'),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('mk_red_flags_intake_idx').on(table.intakeId),
    index('mk_red_flags_severity_idx').on(table.severity, table.createdAt),
    /**
     * One row per rule per intake. The rules are deterministic functions of the answer
     * set, so a rule is either firing or not — and the interview re-evaluates after
     * every saved answer, which without this constraint would append a duplicate flag
     * on each save and show the doctor the same warning nine times.
     */
    uniqueIndex('mk_red_flags_rule_idx').on(table.intakeId, table.ruleId),
  ],
)

// ── Relations ──────────────────────────────────────────────────────────────

export const documentRelations = relations(documents, ({ one }) => ({
  intake: one(intakes, { fields: [documents.intakeId], references: [intakes.id] }),
}))

export const audioClipRelations = relations(audioClips, ({ one }) => ({
  intake: one(intakes, { fields: [audioClips.intakeId], references: [intakes.id] }),
}))

export const summaryRelations = relations(summaries, ({ one }) => ({
  intake: one(intakes, { fields: [summaries.intakeId], references: [intakes.id] }),
}))

export const codeSuggestionRelations = relations(codeSuggestions, ({ one }) => ({
  intake: one(intakes, { fields: [codeSuggestions.intakeId], references: [intakes.id] }),
}))

export const redFlagRelations = relations(redFlags, ({ one }) => ({
  intake: one(intakes, { fields: [redFlags.intakeId], references: [intakes.id] }),
}))

export type Document = typeof documents.$inferSelect
export type NewDocument = typeof documents.$inferInsert
export type AudioClip = typeof audioClips.$inferSelect
export type NewAudioClip = typeof audioClips.$inferInsert
export type Summary = typeof summaries.$inferSelect
export type NewSummary = typeof summaries.$inferInsert
export type CodeSuggestion = typeof codeSuggestions.$inferSelect
export type NewCodeSuggestion = typeof codeSuggestions.$inferInsert
export type RedFlag = typeof redFlags.$inferSelect
export type NewRedFlag = typeof redFlags.$inferInsert
