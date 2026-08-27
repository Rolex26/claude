/**
 * `GET /api/interview/review` — the answers as the patient can read them back.
 *
 * A read, like `GET /api/interview`: no status change, no red-flag sync, no audit row. The
 * patient looking at their own screen is not an access event.
 *
 * It is a separate route rather than a field on `InterviewState` because that state is
 * returned by every answer save. Rendering forty-four questions into prose on each of
 * those would be work thrown away, since the panel shows one question at a time and only
 * reaches this list once, at the end.
 */

import { ok, route } from '@/lib/api'
import { resolveLanguage } from '@/lib/i18n/languages'
import { requireKiosk } from '@/lib/session'

import { load } from '@/features/interview/state'
import { reviewLines } from '@/features/interview/review'

export const dynamic = 'force-dynamic'

export const GET = route<unknown, Response>(async (request, _params, { requestId }) => {
  const { session } = await requireKiosk(request)
  const loaded = await load(session.intakeId, resolveLanguage(session.locale))
  return ok({ lines: reviewLines(loaded) }, requestId)
})
