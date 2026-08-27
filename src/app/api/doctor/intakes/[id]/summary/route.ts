/**
 * `POST /api/doctor/intakes/[id]/summary` — the doctor accepts, edits or rejects the draft.
 *
 * ── This route IS the governing principle ────────────────────────────────────
 * "The machine collects, the doctor decides" is a slogan until something enforces it. This
 * is the enforcement: no other code path can move a summary to `accepted`, the accepted
 * text is written to a different column from the draft so what the model proposed stays
 * answerable forever, and a rejection is recorded as a first-class outcome rather than
 * swallowed.
 *
 * ── Accepting requires sending the text back ─────────────────────────────────
 * `acceptSummarySchema` refuses `accepted: true` without `finalText`. The console sends the
 * contents of the editor, unchanged or not, so what gets signed is what was on the screen.
 * An accept endpoint that took no text would be signing whatever the database happened to
 * hold, which is not the same thing the moment a draft can be regenerated.
 *
 * ── Rejection keeps the draft ────────────────────────────────────────────────
 * `decide` sets the status and leaves `draftText` intact, and the intake is NOT locked. A
 * doctor who rejects the draft still has to write a note somewhere, and the structured
 * answers are the thing they will write it from. Locking on rejection would take the record
 * away at exactly the wrong moment.
 *
 * ── The lock happens after the signature, in that order ──────────────────────
 * `lockIntake` runs only on acceptance and only after `decide` has returned. The reverse
 * order would let a failed summary write leave an intake locked with nothing signed in it.
 */

import { ok, parseJsonBody, route } from '@/lib/api'
import { AUDIT_ACTION, recordStaff } from '@/lib/audit'
import { gone, notFound } from '@/lib/errors'
import { requireStaff } from '@/lib/session'
import { acceptSummarySchema } from '@/lib/validation/schemas'

import { findIntake, lockIntake } from '@/features/intake/repository'
import { decide, wasEdited } from '@/features/summary/repository'

export const dynamic = 'force-dynamic'

type IntakeParams = { readonly params: Promise<{ readonly id: string }> }

export const POST = route<IntakeParams, Response>(async (request, { params }, { requestId }) => {
  const { session } = await requireStaff(request)
  const { id } = await params
  const body = await parseJsonBody(request, acceptSummarySchema)

  const intake = await findIntake(id)
  if (intake === null) throw notFound({ message: 'we could not find that intake', expose: true })
  if (intake.erasedAt !== null) {
    throw gone({ message: 'this record was erased at the patient’s request', expose: true })
  }

  const summary = await decide(id, {
    staffId: session.staffId,
    ...(body.accepted ? { editedText: body.finalText ?? null } : { reject: true }),
  })

  const edited = wasEdited(summary)

  if (body.accepted) {
    await lockIntake(id, session.staffId)
    await recordStaff(AUDIT_ACTION.summaryAccepted, session.staffId, requestId, {
      intakeRef: id,
      /**
       * Whether it was edited, and by how much in characters — never the text. "Accepted
       * unchanged" and "accepted after rewriting half of it" are different clinical facts
       * about how much the model was trusted, and the length difference is the only
       * measure of that which does not put a patient's history in the audit table.
       */
      details: {
        edited,
        adapter: summary.llmAdapter ?? 'unknown',
        leftPremises: summary.leftPremises,
        draftChars: summary.draftText?.length ?? 0,
        finalChars: summary.finalText?.length ?? 0,
      },
    })
  } else {
    await recordStaff(AUDIT_ACTION.summaryRejected, session.staffId, requestId, {
      intakeRef: id,
      /**
       * The note's LENGTH, not the note. A doctor typing "draft says chronic, patient said
       * three days" would otherwise put a patient's history in the audit table, and the
       * audit table is the one place §2 keeps forever.
       */
      details: {
        adapter: summary.llmAdapter ?? 'unknown',
        noteChars: body.note?.length ?? 0,
      },
    })
  }

  return ok(
    {
      intakeId: id,
      status: summary.status,
      edited,
      acceptedAtIso: summary.acceptedAt?.toISOString() ?? null,
      acceptedByStaffId: summary.acceptedByStaffId,
      /** True once the intake is locked — the console stops offering an editor. */
      locked: body.accepted,
    },
    requestId,
  )
})
