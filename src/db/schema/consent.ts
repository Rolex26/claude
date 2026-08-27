import { index, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'

/**
 * `mk_consent_receipts` — the append-only half of the two-table erasure design
 * (§8 Module D).
 *
 * This is the table that MUST survive a patient's erasure, and it survives by
 * containing NOTHING PERSONAL to begin with. A receipt records that *a* consent
 * decision was made, under which notice version, at what time — never *whose*.
 * When a patient exercises the right to be forgotten, `mk_patient_data` is
 * deleted; these rows stay, because they are the proof the clinic obtained
 * consent, and that proof cannot depend on the data it authorised collecting.
 *
 * The link to a patient is deliberately WEAK and one-directional: `intakeRef` is
 * the same UUID as the intake, so while the intake exists the two can be joined,
 * and once the intake is erased the receipt points at nothing. There is no foreign
 * key — a foreign key with `ON DELETE CASCADE` would erase the receipt (defeating
 * the point) and one with `ON DELETE RESTRICT` would block the erasure (defeating
 * the other point). The absence of the constraint is the design.
 *
 * ── Append-only in practice ──────────────────────────────────────────────────
 * There is no `updatedAt` and no revoked-in-place column. A withdrawal of consent
 * is a NEW row with `decision = 'withdrawn'`, not a mutation of the grant. The
 * history is the audit trail; rewriting it would make the trail worthless. The
 * application never issues UPDATE or DELETE against this table, and a Phase 2 DB
 * grant will enforce that at the role level.
 */
export const consentReceipts = pgTable(
  'mk_consent_receipts',
  {
    id: uuid('id').defaultRandom().primaryKey(),

    /**
     * The intake this decision was made during. NOT a foreign key (see header).
     * Indexed because "show me the consent history for this intake" is the one
     * query the doctor console runs against this table.
     */
    intakeRef: uuid('intake_ref').notNull(),

    /**
     * Which consent this is. A patient makes several independent decisions — to
     * be recorded, to have audio kept, to link ABHA — and each is its own receipt
     * so each can be withdrawn on its own. A closed vocabulary enforced in the
     * app layer, stored as text so a new scope does not need a migration and an
     * old receipt never fails to parse.
     */
    scope: varchar('scope', { length: 64 }).notNull(),

    /** `granted` or `withdrawn`. A withdrawal is a new row, never an update. */
    decision: varchar('decision', { length: 16 }).notNull(),

    /**
     * The notice the patient actually saw, pinned two ways: its version string
     * (`CONSENT_NOTICE_VERSION`) and a SHA-256 of the rendered notice text. The
     * hash is what makes the receipt honest — a version number can be reused after
     * an edit, but the hash proves the exact words. Neither is personal data.
     */
    noticeVersion: varchar('notice_version', { length: 32 }).notNull(),
    noticeSha256: varchar('notice_sha256', { length: 64 }).notNull(),

    /**
     * The language the notice was presented in, so the clinic can prove a patient
     * consented in a language they read. A BCP-47-ish code, not a name.
     */
    locale: varchar('locale', { length: 8 }).notNull(),

    /**
     * A coarse channel label — `kiosk` or `console` — for the rare audit question
     * "was this granted at the panel or by staff". Not an IP, not a device id;
     * either of those would make this row personal and it must not be.
     */
    channel: varchar('channel', { length: 16 }).notNull(),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('mk_consent_receipts_intake_idx').on(table.intakeRef),
    // The withdrawal-supersedes-grant query orders by time within an intake+scope.
    index('mk_consent_receipts_lookup_idx').on(table.intakeRef, table.scope, table.createdAt),
  ],
)

export type ConsentReceipt = typeof consentReceipts.$inferSelect
export type NewConsentReceipt = typeof consentReceipts.$inferInsert

/**
 * `mk_consent_scopes` is not a table — it is the vocabulary the app validates
 * `scope` against, kept here beside the column it governs. A const object rather
 * than a pg enum (§3, and because a pg enum needs a migration to extend while a
 * consent scope is exactly the thing a new feature adds).
 */
export const CONSENT_SCOPE = {
  /** Speak answers aloud; run ASR on them. The base consent for a voice intake. */
  voiceInput: 'voice_input',
  /** Keep the recorded audio after transcription, rather than discarding it. */
  audioRetention: 'audio_retention',
  /** Upload and store photographed documents. */
  documentUpload: 'document_upload',
  /** Link an ABHA address to this intake. Aadhaar is never stored regardless. */
  abhaLinkage: 'abha_linkage',
  /** Let the on-prem LLM draft a summary from the answers. */
  aiSummary: 'ai_summary',
} as const

export type ConsentScope = (typeof CONSENT_SCOPE)[keyof typeof CONSENT_SCOPE]

export const CONSENT_DECISION = {
  granted: 'granted',
  withdrawn: 'withdrawn',
} as const

export type ConsentDecision = (typeof CONSENT_DECISION)[keyof typeof CONSENT_DECISION]
