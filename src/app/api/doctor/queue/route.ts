/**
 * `GET /api/doctor/queue` — the console's waiting list.
 *
 * ── What a queue row is allowed to contain ───────────────────────────────────
 * A code, a language, a status, an answer count, and the urgency of the highest red flag.
 * No name, no age, no answer text. `listQueue` explains why in the repository: opening an
 * intake is an audited read of a patient's record, and a list that showed names would make
 * every page load one of those, which is the same as having no audit trail.
 *
 * The red flag severity IS on the row, and that is a considered exception. A waiting room
 * where the person reporting chest pain is indistinguishable from the person with a six
 * month cough until somebody clicks them is the failure mode this whole feature exists to
 * prevent. A severity is not identifying — it says "one of these fourteen rules fired",
 * not what the patient said.
 *
 * ── `mine=true` ─────────────────────────────────────────────────────────────
 * Scopes to intakes this doctor has claimed. Not a permission boundary: any signed-in
 * clinician may read any intake in the queue, because covering for a colleague is normal
 * and a system that made it hard would be worked around with a shared login. It is a
 * filter, and the audit log is what makes the openness accountable.
 */

import { ok, parseQuery, route } from '@/lib/api'
import { clientIdentity, enforceRateLimit, RATE_BUCKET } from '@/lib/rate-limit'
import { requireStaff } from '@/lib/session'
import { queueQuerySchema } from '@/lib/validation/schemas'

import type { RedFlagSeverity } from '@/db/schema/clinical'
import { listQueue } from '@/features/intake/repository'
import { severitiesFor } from '@/features/interview/red-flag-store'
import { SEVERITY } from '@/features/interview/red-flags'

export const dynamic = 'force-dynamic'

/**
 * The worst severity on an intake, or null.
 *
 * `severitiesFor` returns every flag's severity because the queue is not the only caller;
 * the row shows one badge, and a row that showed "expedite" while an urgent flag sat
 * behind it would be actively misleading.
 */
const worst = (severities: readonly RedFlagSeverity[] | undefined): RedFlagSeverity | null => {
  if (severities === undefined || severities.length === 0) return null
  if (severities.includes(SEVERITY.urgent)) return SEVERITY.urgent
  return SEVERITY.expedite
}

export const GET = route<unknown, Response>(async (request, _params, { requestId }) => {
  const { session } = await requireStaff(request)
  await enforceRateLimit({ bucket: RATE_BUCKET.api, identity: clientIdentity(request) })

  const query = parseQuery(request, queueQuerySchema)
  const rows = await listQueue({
    limit: query.limit,
    offset: query.offset,
    ...(query.mine ? { staffId: session.staffId } : {}),
  })

  /**
   * One batched lookup rather than one per row. A queue of forty intakes would otherwise
   * be forty round trips on a page the console polls.
   */
  const severities = await severitiesFor(rows.map((row) => row.id))

  return ok(
    {
      intakes: rows.map((row) => ({
        intakeId: row.id,
        accessCode: row.accessCode,
        status: row.status,
        locale: row.locale,
        kioskId: row.kioskId,
        assignedStaffId: row.assignedStaffId,
        mine: row.assignedStaffId === session.staffId,
        answerCount: row.answerCount,
        waitingSinceIso: row.createdAt.toISOString(),
        severity: worst(severities.get(row.id)),
        redFlagCount: severities.get(row.id)?.length ?? 0,
      })),
      limit: query.limit,
      offset: query.offset,
      mine: query.mine,
      /**
       * No total count. A `count(*)` over the whole table on every poll is a cost the
       * console does not need, and "there may be more" is answered by whether the page
       * came back full.
       */
      hasMore: rows.length === query.limit,
    },
    requestId,
  )
})
