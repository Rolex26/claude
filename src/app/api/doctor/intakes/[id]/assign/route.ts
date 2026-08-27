/**
 * `POST /api/doctor/intakes/[id]/assign` — a doctor claims an intake.
 *
 * ── Claiming is a courtesy, not a lock ───────────────────────────────────────
 * `assignIntake` is first-writer-wins, and a second doctor claiming an already-claimed
 * intake gets a 200 naming the doctor who holds it rather than an error. That is
 * deliberate: the purpose is to stop two clinicians unknowingly working the same patient,
 * not to stop a consultant taking over a case. Reading is never blocked by an assignment,
 * and the accept path assigns anyway (`lockIntake` sets `assignedStaffId`) so a doctor who
 * skips this step and just signs the note is not left with an unattributed record.
 *
 * The response says which of the two happened, because a console that showed "claimed" for
 * both would let a doctor believe a case is theirs when it is not.
 */

import { ok, route } from '@/lib/api'
import { AUDIT_ACTION, recordStaff } from '@/lib/audit'
import { requireStaff } from '@/lib/session'

import { assignIntake, findIntake } from '@/features/intake/repository'
import { gone, notFound } from '@/lib/errors'

export const dynamic = 'force-dynamic'

type IntakeParams = { readonly params: Promise<{ readonly id: string }> }

export const POST = route<IntakeParams, Response>(async (request, { params }, { requestId }) => {
  const { session } = await requireStaff(request)
  const { id } = await params

  /**
   * Checked before the update rather than relying on it. `assignIntake`'s WHERE clause
   * does not exclude an erased intake, and an erasure tombstone getting a doctor's name
   * attached would be a write to a record we have told a patient is gone.
   */
  const intake = await findIntake(id)
  if (intake === null) throw notFound({ message: 'we could not find that intake', expose: true })
  if (intake.erasedAt !== null) {
    throw gone({ message: 'this record was erased at the patient’s request', expose: true })
  }

  const result = await assignIntake(id, session.staffId)

  if (result.claimed) {
    await recordStaff(AUDIT_ACTION.intakeAssigned, session.staffId, requestId, { intakeRef: id })
  }

  return ok(
    {
      intakeId: id,
      assignedStaffId: result.assignedStaffId,
      claimed: result.claimed,
      mine: result.assignedStaffId === session.staffId,
    },
    requestId,
  )
})
