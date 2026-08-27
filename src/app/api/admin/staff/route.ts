/**
 * `GET  /api/admin/staff` — the account list.
 * `POST /api/admin/staff` — create an account.
 *
 * ── Admin only, and that is the whole of the authorisation ────────────────────
 * `requireStaff(request, [STAFF_ROLE.admin])` throws FORBIDDEN for a doctor session. There
 * is no second check inside, because a second check that can disagree with the first is
 * worse than one that cannot.
 *
 * ── This creates a password, which is the fallback path ──────────────────────
 * `features/staff/passwords.ts` says at length why passwords exist here at all: the
 * intended deployment maps an existing IdP identity to a role and leaves `passwordHash`
 * null. This route is for the demo and for a clinic with no IdP. The 12-character minimum
 * lives on this route's schema and not on the login schema, because a minimum on the login
 * path only tells an attacker the policy.
 *
 * ── The password is never echoed, logged or audited ──────────────────────────
 * `StaffView` has no hash field so the response cannot leak it by spreading a row, and the
 * audit row records the new account's id and role. The plaintext exists for the duration of
 * one scrypt call.
 */

import { created, ok, parseJsonBody, route } from '@/lib/api'
import { AUDIT_ACTION, recordStaff } from '@/lib/audit'
import { clientIdentity, enforceRateLimit, RATE_BUCKET } from '@/lib/rate-limit'
import { requireStaff } from '@/lib/session'
import { createStaffSchema } from '@/lib/validation/schemas'

import { STAFF_ROLE } from '@/db/schema'
import { createStaff, listStaff } from '@/features/staff/repository'

export const dynamic = 'force-dynamic'

export const GET = route<unknown, Response>(async (request, _params, { requestId }) => {
  await requireStaff(request, [STAFF_ROLE.admin])
  const accounts = await listStaff()
  return ok({ staff: accounts }, requestId)
})

export const POST = route<unknown, Response>(async (request, _params, { requestId }) => {
  const { session } = await requireStaff(request, [STAFF_ROLE.admin])
  /**
   * Rate limited on the staff-login bucket. Creating an account runs a deliberately
   * expensive KDF, so an authenticated admin session with a scripted loop is a
   * denial-of-service on the process that also serves patients.
   */
  await enforceRateLimit({
    bucket: RATE_BUCKET.staffLogin,
    identity: `create:${clientIdentity(request)}`,
  })

  const body = await parseJsonBody(request, createStaffSchema)
  const account = await createStaff({
    username: body.username,
    displayName: body.displayName,
    role: body.role,
    password: body.password,
  })

  /**
   * `subjectRef` is the new account, `actorStaffId` the admin who made it. Both, because
   * "who created this account" is the first question asked after an account is misused.
   */
  await recordStaff(AUDIT_ACTION.staffCreated, session.staffId, requestId, {
    subjectRef: account.id,
    details: { role: account.role },
  })

  return created({ staff: account }, requestId)
})
