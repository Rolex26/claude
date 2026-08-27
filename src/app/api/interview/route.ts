/**
 * `GET /api/interview` — where the patient is, and what to ask next.
 *
 * The kiosk calls this on mount and after a resume. It is a read: no status change, no
 * red-flag write, no audit row. A patient looking at their own screen is not an access
 * event, and recording one per poll would bury the reads that matter — a clinician
 * opening the record — under thousands of rows.
 *
 * Red flags are re-evaluated in memory so the notice is accurate on a resumed session,
 * but they are NOT synced to the database here. `sync` belongs to the write path, where
 * an answer changed something; running it on a read would let a page refresh mutate the
 * doctor's queue.
 */

import { ok, route } from '@/lib/api'
import { requireKiosk } from '@/lib/session'
import { resolveLanguage } from '@/lib/i18n/languages'

import { currentQuestion, load, stateFor } from '@/features/interview/state'
import { evaluate } from '@/features/interview/red-flags'

export const dynamic = 'force-dynamic'

export const GET = route<unknown, Response>(async (request, _params, { requestId }) => {
  const { session } = await requireKiosk(request)
  const loaded = await load(session.intakeId, resolveLanguage(session.locale))
  const firings = evaluate(loaded.context)
  return ok(stateFor(loaded, currentQuestion(loaded), firings), requestId)
})
