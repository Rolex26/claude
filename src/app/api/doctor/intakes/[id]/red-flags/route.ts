/**
 * `POST /api/doctor/intakes/[id]/red-flags` — a doctor marks a flag as seen.
 *
 * ── Acknowledging is a record of reading, not of resolving ────────────────────
 * Acknowledging that a patient reported chest pain does not mean the chest pain stopped.
 * The flag stays on the chart, still marigold, still counted by `urgency()`; what changes is
 * that the chart can now say WHO read it and WHEN. §5 reserves marigold for clinical
 * urgency, and a control that made the colour go away would be a control that made the
 * urgency look handled.
 *
 * ── Scoped by intake, and idempotent ─────────────────────────────────────────
 * `acknowledge` filters on both ids and only touches un-acknowledged rows, so a flag id
 * from another patient's chart is a 404 and a double click does not overwrite the first
 * doctor's name with the second's. An already-acknowledged flag returns 200 with the
 * existing acknowledgement rather than an error — a doctor clicking twice has done nothing
 * wrong.
 */

import { ok, parseJsonBody, route } from '@/lib/api'
import { gone, notFound } from '@/lib/errors'
import { requireStaff } from '@/lib/session'
import { acknowledgeRedFlagSchema } from '@/lib/validation/schemas'

import { findIntake } from '@/features/intake/repository'
import { acknowledge, listForIntake } from '@/features/interview/red-flag-store'

export const dynamic = 'force-dynamic'

type IntakeParams = { readonly params: Promise<{ readonly id: string }> }

export const POST = route<IntakeParams, Response>(async (request, { params }, { requestId }) => {
  const { session } = await requireStaff(request)
  const { id } = await params
  const body = await parseJsonBody(request, acknowledgeRedFlagSchema)

  const intake = await findIntake(id)
  if (intake === null) throw notFound({ message: 'we could not find that intake', expose: true })
  if (intake.erasedAt !== null) {
    throw gone({ message: 'this record was erased at the patient’s request', expose: true })
  }

  const updated = await acknowledge(id, body.redFlagId, session.staffId)
  if (updated !== null) {
    return ok({ intakeId: id, flag: updated, alreadyAcknowledged: false }, requestId)
  }

  /**
   * Null means the update matched nothing — either the flag belongs to another intake, or
   * somebody acknowledged it first. Those two are distinguished by looking, because
   * returning 404 for the second would tell a doctor their colleague's chart is broken.
   */
  const existing = (await listForIntake(id)).find((flag) => flag.id === body.redFlagId)
  if (existing === undefined) {
    throw notFound({ message: 'we could not find that flag', expose: true })
  }
  return ok({ intakeId: id, flag: existing, alreadyAcknowledged: true }, requestId)
})
