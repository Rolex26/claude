/**
 * `POST /api/admin/staff/[id]/disable` — take away an account's access.
 *
 * Never a delete. `disableStaff` explains why in the repository: `acceptedByStaffId` on an
 * old summary has to keep resolving to a name, and a signed clinical note whose signer
 * cannot be identified is worse than no note at all.
 *
 * ── An admin cannot disable the last active admin ────────────────────────────
 * Checked here rather than in the repository, because the repository is also what a seed
 * script and a future IdP sync call, and a deployment legitimately passes through a state
 * with no admin while being set up. On this route it is a mistake with no way back: nobody
 * left can create an account, and the fix is a database console at a hospital that may not
 * have one.
 *
 * Disabling YOUR OWN account is allowed as long as another admin remains. It is a normal
 * thing to want on your last day.
 */

import { ok, route } from '@/lib/api'
import { AUDIT_ACTION, recordStaff } from '@/lib/audit'
import { conflict, notFound } from '@/lib/errors'
import { requireStaff } from '@/lib/session'

import { STAFF_ROLE, STAFF_STATUS } from '@/db/schema'
import { disableStaff, findStaff, listStaff } from '@/features/staff/repository'

export const dynamic = 'force-dynamic'

type StaffParams = { readonly params: Promise<{ readonly id: string }> }

export const POST = route<StaffParams, Response>(async (request, { params }, { requestId }) => {
  const { session } = await requireStaff(request, [STAFF_ROLE.admin])
  const { id } = await params

  const target = await findStaff(id)
  if (target === null) {
    throw notFound({ message: 'we could not find that account', expose: true })
  }
  if (target.status === STAFF_STATUS.disabled) {
    return ok({ staff: target, alreadyDisabled: true }, requestId)
  }

  if (target.role === STAFF_ROLE.admin) {
    const others = (await listStaff()).filter(
      (account) =>
        account.id !== target.id &&
        account.role === STAFF_ROLE.admin &&
        account.status === STAFF_STATUS.active,
    )
    if (others.length === 0) {
      throw conflict({
        message: 'this is the only admin account left — create another one first',
        expose: true,
      })
    }
  }

  const account = await disableStaff(id)

  await recordStaff(AUDIT_ACTION.staffDisabled, session.staffId, requestId, {
    subjectRef: account.id,
    details: { role: account.role, self: account.id === session.staffId },
  })

  return ok({ staff: account, alreadyDisabled: false }, requestId)
})
