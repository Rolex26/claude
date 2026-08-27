/**
 * `POST /api/doctor/intakes/[id]/codes/decide` — accept or reject one suggested code.
 *
 * ── Rejections are audited exactly as loudly as acceptances ───────────────────
 * `code.rejected` carries the system and the code, same as `code.accepted`. A deployment
 * that could only report its acceptance rate would be reporting a number with no
 * denominator, and §9's honest claim about the seed file's quality depends on the
 * denominator existing.
 *
 * ── The dual-coded row is reported, not hidden ────────────────────────────────
 * Accepting a NAMASTE code writes its ICD-11 pair as a second accepted row when the seed
 * has one. The response returns that row, or null, and the console says which happened —
 * "coded in both systems" and "coded in one, no mapping available" are different facts about
 * this patient's record and the doctor is the person who needs to know which they have.
 *
 * ── Scoped by intake as well as by suggestion id ──────────────────────────────
 * `decide` filters on both, so a suggestion id belonging to another patient's record is a
 * 404 rather than a write. The intake comes from the path, because a staff session is not
 * bound to one.
 */

import { ok, parseJsonBody, route } from '@/lib/api'
import { AUDIT_ACTION, recordStaff } from '@/lib/audit'
import { gone, notFound } from '@/lib/errors'
import { requireStaff } from '@/lib/session'
import { codeDecisionSchema } from '@/lib/validation/schemas'

import { CODE_DECISION, CODE_SYSTEM } from '@/db/schema'
import { decide } from '@/features/codes'
import { findIntake } from '@/features/intake/repository'

export const dynamic = 'force-dynamic'

type IntakeParams = { readonly params: Promise<{ readonly id: string }> }

export const POST = route<IntakeParams, Response>(async (request, { params }, { requestId }) => {
  const { session } = await requireStaff(request)
  const { id } = await params
  const body = await parseJsonBody(request, codeDecisionSchema)

  const intake = await findIntake(id)
  if (intake === null) throw notFound({ message: 'we could not find that intake', expose: true })
  if (intake.erasedAt !== null) {
    throw gone({ message: 'this record was erased at the patient’s request', expose: true })
  }

  const result = await decide(id, {
    suggestionId: body.suggestionId,
    decision: body.decision,
    staffId: session.staffId,
  })

  const action =
    body.decision === CODE_DECISION.accepted
      ? AUDIT_ACTION.codeAccepted
      : AUDIT_ACTION.codeRejected

  await recordStaff(action, session.staffId, requestId, {
    intakeRef: id,
    subjectRef: result.suggestion.id,
    details: {
      system: result.suggestion.system,
      code: result.suggestion.code,
      manual: false,
      /**
       * The matcher's confidence, kept on the audit row. It is the only way to answer "was
       * the rejected code a long shot or a confident wrong answer", which is the question
       * that decides whether the seed file or the matcher needs fixing.
       */
      confidence: result.suggestion.confidence ?? -1,
      dualCoded: result.dualCoded !== null,
    },
  })

  return ok(
    {
      intakeId: id,
      suggestion: result.suggestion,
      dualCoded: result.dualCoded,
      /**
       * Stated separately from `dualCoded: null` so the console does not have to infer it.
       * Only meaningful for an accepted NAMASTE code; false everywhere else.
       */
      mappingMissing:
        body.decision === CODE_DECISION.accepted &&
        result.suggestion.system === CODE_SYSTEM.namaste &&
        result.dualCoded === null,
    },
    requestId,
  )
})
