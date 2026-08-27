/**
 * `POST /api/interview/advance` — the patient tapped next or back.
 *
 * Navigation is a server call rather than client state because the question order is not
 * a static list: follow-ups appear and disappear as answers change, and a client walking
 * its own cached array would show a question whose parent no longer justifies it. The
 * engine holds one definition of "what comes next" and this route is how the panel asks.
 *
 * It writes nothing. `fromQuestionKey` is the client's belief about where it is, treated
 * as a hint — an unknown or no-longer-visible key resolves to the first unanswered
 * question instead of an error, because a stale tab in a waiting room is ordinary and a
 * 400 would leave the patient with no way forward.
 *
 * Red flags are evaluated in memory for the notice and not synced, for the same reason
 * as `GET /api/interview`: tapping "back" must not touch the doctor's queue.
 */

import { ok, parseJsonBody, route } from '@/lib/api'
import { resolveLanguage } from '@/lib/i18n/languages'
import { requireKiosk } from '@/lib/session'
import { advanceInterviewSchema } from '@/lib/validation/schemas'

import { load, navigate, stateFor } from '@/features/interview/state'
import { evaluate } from '@/features/interview/red-flags'

export const dynamic = 'force-dynamic'

export const POST = route<unknown, Response>(async (request, _params, { requestId }) => {
  const { session } = await requireKiosk(request)
  const body = await parseJsonBody(request, advanceInterviewSchema)
  const loaded = await load(session.intakeId, resolveLanguage(session.locale))
  const question = navigate(loaded, body.direction, body.fromQuestionKey)
  return ok(stateFor(loaded, question, evaluate(loaded.context)), requestId)
})
