/**
 * `POST /api/admin/erasure` — execute a patient's erasure request.
 *
 * ── Two identifiers, one confirmation word ───────────────────────────────────
 * The body carries the intake id AND its access code AND the literal string `ERASE`.
 * `erasureSchema` explains why: the access code is on the physical slip the patient handed
 * over, so requiring it makes the request traceable to a real person asking, and makes
 * erasing the wrong row much harder than a mistyped uuid. A replayed body cannot destroy a
 * record by accident because the confirmation word has to be there too.
 *
 * ── The work happens in the worker, and the response says so ──────────────────
 * This route enqueues. Erasure sweeps object storage and seven tables, and a request that
 * held an HTTP connection open through it would time out on a large intake and leave an
 * admin unable to tell whether it worked. The response is 202 with the job queued, and the
 * console polls `GET` on this route for the outcome.
 *
 * ── What survives, stated on the route that does the deleting ─────────────────
 * Three things: the intake row as a tombstone with `erasedAt` set, the consent receipts
 * (which contain no personal data and are the proof that consent was handled correctly),
 * and the audit events (ids and verbs only). `features/erasure` is where that decision is
 * argued; it is repeated here because this is the endpoint somebody reads when a patient
 * asks what will be left.
 *
 * ── The access code is deliberately NOT cleared ──────────────────────────────
 * A patient who comes back and types their code gets "this record was erased" rather than
 * "no such code". The second would look like a bug and send them to the desk.
 */

import { accepted, ok, parseJsonBody, parseQuery, route } from '@/lib/api'
import { forbidden, notFound } from '@/lib/errors'
import { QUEUE_NAME, enqueue } from '@/lib/queue'
import { requireStaff } from '@/lib/session'
import { erasureSchema } from '@/lib/validation/schemas'
import { safeEqual } from '@/lib/crypto'
import { z } from 'zod'

import { STAFF_ROLE } from '@/db/schema'
import { findIntake } from '@/features/intake/repository'

export const dynamic = 'force-dynamic'

export const POST = route<unknown, Response>(async (request, _params, { requestId }) => {
  const { session } = await requireStaff(request, [STAFF_ROLE.admin])
  const body = await parseJsonBody(request, erasureSchema)

  const intake = await findIntake(body.intakeId)
  if (intake === null) {
    throw notFound({ message: 'we could not find that intake', expose: true })
  }

  /**
   * Constant-time comparison, and a FORBIDDEN rather than a NOT_FOUND. The id already
   * proved the row exists, so hiding that fact now would only confuse an admin holding the
   * right slip; what must not leak is whether a guessed code was close.
   */
  if (!safeEqual(body.accessCode, intake.accessCode)) {
    throw forbidden({
      message: 'that access code does not match this intake',
      expose: true,
    })
  }

  if (intake.erasedAt !== null) {
    return ok(
      {
        intakeId: intake.id,
        erased: true,
        erasedAtIso: intake.erasedAt.toISOString(),
        queued: false,
      },
      requestId,
    )
  }

  await enqueue(QUEUE_NAME.erasure, {
    intakeId: intake.id,
    requestedByStaffId: session.staffId,
    /**
     * An empty string when the admin gave no reason. `ErasureJob.reason` is required so the
     * handler always has something to measure the length of, and "no reason recorded" and
     * "reason omitted from the payload" are the same fact here — unlike
     * `requestedByStaffId`, where null genuinely means the retention sweep rather than a
     * person.
     */
    reason: body.reason ?? '',
  })

  /**
   * No audit row here. The worker writes `intake.erased` when the deletion actually
   * happened, and an "erasure requested" row written at enqueue time would leave an audit
   * trail claiming a record was erased if the job later failed permanently. The queue is
   * the record of the request; the audit log is the record of the fact.
   */
  return accepted({ intakeId: intake.id, erased: false, queued: true }, requestId)
})

const statusQuerySchema = z.object({ intakeId: z.uuid() }).strict()

/** `GET /api/admin/erasure?intakeId=…` — did it finish? */
export const GET = route<unknown, Response>(async (request, _params, { requestId }) => {
  await requireStaff(request, [STAFF_ROLE.admin])
  const query = parseQuery(request, statusQuerySchema)

  const intake = await findIntake(query.intakeId)
  if (intake === null) {
    throw notFound({ message: 'we could not find that intake', expose: true })
  }

  return ok(
    {
      intakeId: intake.id,
      status: intake.status,
      erased: intake.erasedAt !== null,
      erasedAtIso: intake.erasedAt?.toISOString() ?? null,
    },
    requestId,
  )
})
