/**
 * `POST /api/staff/logout` — end a staff session.
 *
 * POST rather than GET, because a GET logout can be triggered by an `<img>` tag on any
 * page a doctor visits, and a clinician thrown out of the console mid-consultation is a
 * denial of service on a patient's appointment.
 *
 * Two things happen and both matter: the session is deleted from Redis, and the cookie is
 * cleared in the browser. Clearing only the cookie would leave a live session id that a
 * copied cookie still authenticates with; deleting only the server side would leave the
 * browser sending a dead cookie and getting 401s it cannot explain.
 *
 * Succeeds when there is no session. A logout that 401s is a logout that leaves a
 * confused user clicking it again.
 */

import { noContent, route } from '@/lib/api'
import { AUDIT_ACTION, recordStaff } from '@/lib/audit'
import { COOKIE_NAME, SESSION_KIND, clearCookie, destroySession, getSession } from '@/lib/session'

export const dynamic = 'force-dynamic'

export const POST = route<unknown, Response>(async (request, _params, { requestId }) => {
  const active = await getSession(request, SESSION_KIND.staff)

  if (active !== null && active.session.kind === SESSION_KIND.staff) {
    await destroySession(active.id)
    await recordStaff(AUDIT_ACTION.staffSignedOut, active.session.staffId, requestId)
  }

  const response = noContent(requestId)
  response.headers.append('set-cookie', clearCookie(COOKIE_NAME[SESSION_KIND.staff]))
  return response
})
