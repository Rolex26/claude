/**
 * Staff accounts — reading, creating, and the password fallback login.
 *
 * ── `username` is `externalId` ───────────────────────────────────────────────
 * There is no separate username column, and that is deliberate rather than an omission.
 * `mk_staff.externalId` is "the stable identity from the hospital IdP" — a subject claim
 * or an employee id — and in a password-fallback deployment the thing a doctor types IS
 * that identity. A second column would mean a row can be reached two ways, and the day
 * the clinic adopts an IdP one of the two silently stops being authoritative.
 *
 * ── Login failures are indistinguishable from each other ─────────────────────
 * Unknown username, disabled account, IdP-only account with no password, wrong password:
 * all four return null, and all four take about the same time, because the password
 * comparison runs against a dummy hash when there is no real one. Without that, response
 * timing tells an attacker which usernames exist — and in a hospital the usernames are
 * doctors' names.
 *
 * ── A password is never logged, never audited, never returned ────────────────
 * `StaffView` has no `passwordHash` field, so a route cannot leak it by spreading a row.
 * The audit log records `staff.signed_in` with the staff id and nothing else.
 */

import { and, asc, eq } from 'drizzle-orm'

import { db } from '@/db'
import {
  STAFF_ROLE,
  STAFF_STATUS,
  staff,
  type Staff,
  type StaffRole,
  type StaffStatus,
} from '@/db/schema'
import { conflict, notFound } from '@/lib/errors'
import { logger } from '@/lib/logger'

import { hashPassword, needsRehash, verifyPassword } from './passwords'

const log = logger.child({ module: 'staff' })

export type StaffView = {
  readonly id: string
  readonly username: string | null
  readonly displayName: string
  readonly role: StaffRole
  readonly status: StaffStatus
  readonly hasPassword: boolean
  readonly lastSeenAt: Date | null
  readonly createdAt: Date
}

const toView = (row: Staff): StaffView => ({
  id: row.id,
  username: row.externalId,
  displayName: row.displayName,
  role: row.role as StaffRole,
  status: row.status as StaffStatus,
  hasPassword: row.passwordHash !== null,
  lastSeenAt: row.lastSeenAt,
  createdAt: row.createdAt,
})

/**
 * A hash of a random string, computed once per process.
 *
 * Compared against when a username does not exist or has no password, so that path costs
 * the same ~100ms as a real verification. Built lazily and cached: computing it at import
 * time would add scrypt's cost to every process start including the web tier's, which
 * mostly never logs anybody in.
 */
let decoyHash: Promise<string> | null = null
const decoy = (): Promise<string> => {
  decoyHash ??= hashPassword(`decoy:${crypto.randomUUID()}`)
  return decoyHash
}

export const findStaff = async (staffId: string): Promise<StaffView | null> => {
  const [row] = await db.select().from(staff).where(eq(staff.id, staffId)).limit(1)
  return row === undefined ? null : toView(row)
}

export const listStaff = async (): Promise<readonly StaffView[]> => {
  const rows = await db.select().from(staff).orderBy(asc(staff.displayName))
  return rows.map(toView)
}

/**
 * Verify a username and password, or return null.
 *
 * Rehashes transparently when the stored parameters are behind the current ones — the one
 * moment the plaintext is available is the only moment an upgrade is possible.
 */
export const authenticate = async (
  username: string,
  password: string,
): Promise<StaffView | null> => {
  const [row] = await db
    .select()
    .from(staff)
    .where(and(eq(staff.externalId, username), eq(staff.status, STAFF_STATUS.active)))
    .limit(1)

  const hash = row?.passwordHash ?? null
  const matched = await verifyPassword(password, hash ?? (await decoy()))

  if (row === undefined || hash === null || !matched) {
    /**
     * One log line for all four failure modes, and it names the username. That is a
     * deliberate exception to "nothing identifying in a log": a staff username is not
     * patient data, and a failed-login log that does not say whose account was targeted
     * cannot be used to spot an attack.
     */
    log.warn('staff sign-in failed', { username })
    return null
  }

  if (needsRehash(hash)) {
    await db
      .update(staff)
      .set({ passwordHash: await hashPassword(password), updatedAt: new Date() })
      .where(eq(staff.id, row.id))
    log.info('password hash upgraded', { staffId: row.id })
  }

  await db.update(staff).set({ lastSeenAt: new Date() }).where(eq(staff.id, row.id))
  return toView(row)
}

export type CreateStaffInput = {
  readonly username: string
  readonly displayName: string
  readonly role: StaffRole
  readonly password: string
}

export const createStaff = async (input: CreateStaffInput): Promise<StaffView> => {
  const [existing] = await db
    .select({ id: staff.id })
    .from(staff)
    .where(eq(staff.externalId, input.username))
    .limit(1)

  if (existing !== undefined) {
    throw conflict({
      message: 'that username is already taken',
      expose: true,
      details: { field: 'username' },
    })
  }

  const [row] = await db
    .insert(staff)
    .values({
      externalId: input.username,
      displayName: input.displayName,
      role: input.role,
      status: STAFF_STATUS.active,
      passwordHash: await hashPassword(input.password),
    })
    .returning()

  if (row === undefined) throw notFound({ message: 'the account could not be created' })
  log.info('staff account created', { staffId: row.id, role: input.role })
  return toView(row)
}

/**
 * Disable an account. Never a hard delete.
 *
 * `acceptedByStaffId` on an old summary has to keep resolving to a name — a signed
 * clinical note whose signer cannot be identified is worse than no note at all. So the row
 * stays and `status` changes, which is also what makes `authenticate`'s `active` filter
 * the whole of the access decision.
 */
export const disableStaff = async (staffId: string): Promise<StaffView> => {
  const [row] = await db
    .update(staff)
    .set({ status: STAFF_STATUS.disabled, updatedAt: new Date() })
    .where(eq(staff.id, staffId))
    .returning()

  if (row === undefined) {
    throw notFound({ message: 'we could not find that account', expose: true })
  }
  log.info('staff account disabled', { staffId })
  return toView(row)
}

/**
 * Is there at least one active admin?
 *
 * Used by the seed and by `/api/health` in development. A deployment with no admin has no
 * way to create one through the UI, which is a state worth being able to detect before a
 * demo rather than during it.
 *
 * Says nothing about whether that admin can sign in with a password — in an IdP-backed
 * deployment they correctly have none. "Active admin exists" is the question this answers,
 * and conflating it with "somebody can log in" would make it wrong in the recommended
 * configuration.
 */
export const hasActiveAdmin = async (): Promise<boolean> => {
  const rows = await db
    .select({ id: staff.id })
    .from(staff)
    .where(and(eq(staff.role, STAFF_ROLE.admin), eq(staff.status, STAFF_STATUS.active)))
    .limit(1)
  return rows.length > 0
}
