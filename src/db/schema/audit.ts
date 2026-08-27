import { index, jsonb, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'

/**
 * `mk_audit_events` — who touched which patient record, and when.
 *
 * A hospital deploying this will be asked to answer that question, and "we do not
 * know" is not an available answer. So every read of a patient's data through
 * `/api/…`, every accepted summary, and every erasure is recorded here.
 *
 * ── This table contains NO PHI, and that is what makes it keepable ────────────
 * It stores ids, an action verb, and a timestamp. It never stores a value that was
 * read, a name, a transcript, or a query string. Two consequences follow, both
 * intended:
 *
 *   1. It is retained longer than the patient data it refers to. After erasure the
 *      row remains, saying "staff X opened intake Y on this date" — which is the
 *      audit fact — while intake Y no longer resolves to a person.
 *   2. It can be read by an auditor who is NOT authorised to see patient data,
 *      because there is nothing here to see. An audit log that requires PHI access
 *      to read is an audit log nobody independent will ever read.
 *
 * §10's "no PHI appears in any log line" applies to this table exactly as it
 * applies to stdout. `details` is jsonb and is therefore the one place a careless
 * change could smuggle a value in; its documentation below is deliberately blunt
 * about that.
 *
 * ── Not a foreign key to the intake ──────────────────────────────────────────
 * Same reasoning as `consent.ts`: a cascade would erase the audit trail along with
 * the patient, and a restrict would block the erasure. The reference is by id only.
 */

export const AUDIT_ACTION = {
  intakeCreated: 'intake.created',
  /**
   * A patient re-entered their access code and picked the interview back up. Distinct
   * from `intakeViewed`, which is a clinician opening a record: the two answer
   * different audit questions and collapsing them would make "who read this" wrong.
   */
  intakeResumed: 'intake.resumed',
  intakeViewed: 'intake.viewed',
  intakeAssigned: 'intake.assigned',
  summaryDrafted: 'summary.drafted',
  summaryEdited: 'summary.edited',
  summaryAccepted: 'summary.accepted',
  summaryRejected: 'summary.rejected',
  documentUploaded: 'document.uploaded',
  documentViewed: 'document.viewed',
  audioPlayed: 'audio.played',
  codeAccepted: 'code.accepted',
  codeRejected: 'code.rejected',
  consentGranted: 'consent.granted',
  consentWithdrawn: 'consent.withdrawn',
  /** The erasure job ran to completion for an intake. */
  intakeErased: 'intake.erased',
  staffSignedIn: 'staff.signed_in',
  staffSignedOut: 'staff.signed_out',
  /**
   * An admin created or disabled an account. Separate verbs from the sign-in pair because
   * "who gave this person access" and "when did they last use it" are different questions,
   * and an action named `signed_in` that sometimes means "was created" makes both
   * unanswerable. `subjectRef` is the account acted on; `actorStaffId` is the admin.
   */
  staffCreated: 'staff.created',
  staffDisabled: 'staff.disabled',
} as const

export type AuditAction = (typeof AUDIT_ACTION)[keyof typeof AUDIT_ACTION]

export const AUDIT_ACTOR = {
  /** A signed-in staff member. `actorStaffId` is set. */
  staff: 'staff',
  /** The patient at the panel. Anonymous by design; no actor id exists. */
  patient: 'patient',
  /** The background worker. Drafting, OCR, ASR, scheduled erasure. */
  worker: 'worker',
} as const

export type AuditActor = (typeof AUDIT_ACTOR)[keyof typeof AUDIT_ACTOR]

export const auditEvents = pgTable(
  'mk_audit_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),

    action: varchar('action', { length: 48 }).notNull(),
    actorType: varchar('actor_type', { length: 16 }).notNull(),

    /** Null for `patient` and `worker`. Not a foreign key — see header. */
    actorStaffId: uuid('actor_staff_id'),

    /** The intake the action concerned, when it concerned one. */
    intakeRef: uuid('intake_ref'),

    /**
     * The specific object acted on — a document id, a clip id, a code suggestion
     * id. An id, never a value.
     */
    subjectRef: uuid('subject_ref'),

    /**
     * The request id from `src/proxy.ts`, so an audit row and the application log
     * lines for the same request can be joined. This is the whole reason the request
     * id is minted in the proxy rather than per-handler.
     */
    requestId: uuid('request_id'),

    /**
     * ⚠ IDS AND ENUMS ONLY. NEVER A PATIENT VALUE.
     *
     * Legitimate contents: `{ "fromStatus": "ready", "toStatus": "accepted" }`,
     * `{ "ruleId": "red_flag.chest_pain" }`, `{ "adapter": "ollama" }`. Anything
     * that came out of a patient's mouth or off their prescription belongs in the
     * encrypted tables and nowhere near this column. There is no automated guard on
     * a jsonb blob, so this is enforced by review — which is why it says so here.
     */
    details: jsonb('details').$type<Record<string, string | number | boolean>>(),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // "Everything that happened to this intake", the common audit query.
    index('mk_audit_events_intake_idx').on(table.intakeRef, table.createdAt),
    // "Everything this staff member did", the other one.
    index('mk_audit_events_actor_idx').on(table.actorStaffId, table.createdAt),
    index('mk_audit_events_action_idx').on(table.action, table.createdAt),
    index('mk_audit_events_request_idx').on(table.requestId),
  ],
)

export type AuditEvent = typeof auditEvents.$inferSelect
export type NewAuditEvent = typeof auditEvents.$inferInsert
