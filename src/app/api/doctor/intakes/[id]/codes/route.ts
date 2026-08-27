/**
 * `GET  /api/doctor/intakes/[id]/codes` — every suggestion on this intake.
 * `POST /api/doctor/intakes/[id]/codes` — the doctor adds a code nothing suggested.
 *
 * ── A doctor-typed code is accepted the moment it is added ────────────────────
 * `recordSuggestion` is called with `decision: accepted` and the doctor's id, because there
 * is nobody left to review it — the clinician searched for it and chose it, and leaving it
 * at `suggested` would show them a code they just added waiting for their own approval.
 * A code the SYSTEM proposes never takes this path.
 *
 * ── Dual coding is not applied here ──────────────────────────────────────────
 * Accepting a suggested NAMASTE code stores its ICD-11 pair (see `features/codes`); adding
 * one by hand does not. A doctor who wants both codes enters both, because inferring the
 * second from a hand-typed code would put a code on the record that no clinician chose. The
 * search results show the mapping, so the second entry is one more click.
 *
 * ── This is where the honesty about NAMASTE lives ─────────────────────────────
 * §9: no public bulk download, no official machine-readable mapping. The seed file is small
 * and hand-curated, so the expected case is a doctor typing a code the search did not find.
 * That is why this route exists at all, and why it is not treated as an escape hatch.
 */

import { created, ok, parseJsonBody, route } from '@/lib/api'
import { AUDIT_ACTION, recordStaff } from '@/lib/audit'
import { gone, notFound } from '@/lib/errors'
import { requireStaff } from '@/lib/session'
import { codeAddSchema } from '@/lib/validation/schemas'

import { CODE_DECISION } from '@/db/schema'
import { listSuggestions, recordSuggestion } from '@/features/codes'
import { findIntake } from '@/features/intake/repository'

export const dynamic = 'force-dynamic'

type IntakeParams = { readonly params: Promise<{ readonly id: string }> }

const requireOpenIntake = async (id: string): Promise<void> => {
  const intake = await findIntake(id)
  if (intake === null) throw notFound({ message: 'we could not find that intake', expose: true })
  if (intake.erasedAt !== null) {
    throw gone({ message: 'this record was erased at the patient’s request', expose: true })
  }
}

export const GET = route<IntakeParams, Response>(async (request, { params }, { requestId }) => {
  await requireStaff(request)
  const { id } = await params
  await requireOpenIntake(id)
  return ok({ intakeId: id, suggestions: await listSuggestions(id) }, requestId)
})

export const POST = route<IntakeParams, Response>(async (request, { params }, { requestId }) => {
  const { session } = await requireStaff(request)
  const { id } = await params
  const body = await parseJsonBody(request, codeAddSchema)
  await requireOpenIntake(id)

  const suggestion = await recordSuggestion(id, {
    system: body.system,
    code: body.code,
    display: body.display,
    sourceQuestionKey: body.sourceQuestionKey ?? null,
    /**
     * Null, not 1. A confidence is a score a matcher produced, and writing a perfect one
     * for a human choice would corrupt the only number that measures how well the seed
     * file works. "A doctor chose this" is `decidedByStaffId`, not a confidence of 100%.
     */
    confidence: null,
    decision: CODE_DECISION.accepted,
    decidedByStaffId: session.staffId,
  })

  /**
   * Audited as `code.accepted`, the same action a decision on a suggestion records, with
   * `manual` telling the two apart. They are the same clinical event — a code went on the
   * record because a doctor put it there — and a separate action would split the one number
   * anybody wants out of the audit table.
   */
  await recordStaff(AUDIT_ACTION.codeAccepted, session.staffId, requestId, {
    intakeRef: id,
    subjectRef: suggestion.id,
    details: { system: suggestion.system, code: suggestion.code, manual: true },
  })

  return created({ intakeId: id, suggestion }, requestId)
})
