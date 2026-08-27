import { index, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'

/**
 * Staff accounts — doctors and administrators who use the console.
 *
 * This is the ONE table in the system that is neither patient PHI nor an
 * append-only receipt, so it lives in its own file rather than being forced into
 * one of the two erasure categories it does not belong to. A doctor's account is
 * not erased when a patient is; it is deactivated when the doctor leaves.
 *
 * ── No password column here, and no password anywhere by default ─────────────
 * `passwordHash` is nullable and is expected to STAY null in a real deployment.
 * The intended path is the hospital's own identity provider (§8 assumes existing
 * infrastructure), with this row holding only the mapping from that identity to a
 * MediKiosk staff id and role. The column exists for the demo and small clinics
 * that have no IdP; when used it holds an Argon2id/scrypt hash and NEVER a
 * reversible or fast-hashed value. It is not `Encrypted`-branded because a
 * password hash is not decryptable data — encrypting it would be a category error.
 */

export const STAFF_ROLE = {
  /** Sees the queue, opens intakes, accepts summaries. The common case. */
  doctor: 'doctor',
  /** Doctor rights plus device and account management. */
  admin: 'admin',
} as const

export type StaffRole = (typeof STAFF_ROLE)[keyof typeof STAFF_ROLE]

export const STAFF_STATUS = {
  active: 'active',
  /** Account exists for audit history but cannot sign in. Never hard-deleted, so
   *  an `acceptedByStaffId` on an old summary still resolves to a name. */
  disabled: 'disabled',
} as const

export type StaffStatus = (typeof STAFF_STATUS)[keyof typeof STAFF_STATUS]

export const staff = pgTable(
  'mk_staff',
  {
    id: uuid('id').defaultRandom().primaryKey(),

    /**
     * The stable identity from the hospital IdP, when there is one — a subject
     * claim, an employee id. Unique so a second sign-in maps to the same row. Not
     * an email: an email is a moving target and a weak identifier.
     */
    externalId: varchar('external_id', { length: 190 }).unique(),

    /** Display name for the console header and the audit trail. Staff, not patient. */
    displayName: varchar('display_name', { length: 190 }).notNull(),

    role: varchar('role', { length: 16 }).notNull().default(STAFF_ROLE.doctor),
    status: varchar('status', { length: 16 }).notNull().default(STAFF_STATUS.active),

    /** See header. Null in any IdP-backed deployment. Argon2id/scrypt when set. */
    passwordHash: varchar('password_hash', { length: 255 }),

    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('mk_staff_status_idx').on(table.status)],
)

export type Staff = typeof staff.$inferSelect
export type NewStaff = typeof staff.$inferInsert
