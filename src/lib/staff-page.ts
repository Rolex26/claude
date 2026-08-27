/**
 * The staff session, read from inside a Server Component.
 *
 * ── Why this exists next to `requireStaff` instead of inside it ──────────────
 * `requireStaff` takes a `Request` and throws an `ApiError` the route wrapper turns into a
 * JSON envelope. Neither half of that fits a page: a Server Component has no `Request`
 * object (it has `cookies()` from `next/headers`), and a doctor whose session expired
 * while a chart was open should get the login screen, not a page of JSON. So the same
 * three checks are spelled out here with a `redirect` as the failure mode.
 *
 * Keeping it out of `session.ts` also keeps `next/headers` out of `session.ts`, which the
 * worker process imports — `cookies()` throws outside a request scope, and a module-level
 * import that only breaks when a particular function is called is the kind of coupling
 * that surfaces at 2am rather than at build time.
 *
 * ── The proxy does not make this redundant ───────────────────────────────────
 * `src/proxy.ts` redirects `/doctor` and `/admin` when the cookie is ABSENT. It cannot do
 * more than that: verifying the signature needs `SESSION_SECRET` and loading the session
 * needs Redis, and middleware has neither. So a forged, expired, or kiosk-kind cookie
 * sails past the proxy and lands here. This is the check that actually authenticates.
 */

/**
 * No `import 'server-only'` marker: that package is not a dependency here, and the
 * `next/headers` import below already makes this module unusable from a Client Component —
 * the build fails rather than shipping session code to a browser. A marker would restate a
 * constraint that is already enforced.
 */

import type { Route } from 'next'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'

import type { StaffRole } from '@/db/schema/staff'
import {
  COOKIE_NAME,
  SESSION_KIND,
  loadSession,
  verifySignedSessionId,
  type StaffSession,
} from '@/lib/session'

export type StaffPageSession = {
  readonly id: string
  readonly session: StaffSession
}

/**
 * Where to send someone who is not signed in.
 *
 * The path travels as `?next=`, pathname only — never a query string. `src/proxy.ts`
 * makes the same choice for the same two reasons: §10 forbids anything sensitive from
 * appearing in a URL, so forwarding a query string would launder a violation through a
 * redirect; and the login page has to revalidate whatever it is handed before navigating
 * to it, which is far easier to do correctly for a bare path.
 *
 * Typed as `Route` rather than `string` because `typedRoutes` is on and `redirect` will not
 * accept a bare string. The annotation is load-bearing rather than decorative: it is what
 * makes the compiler check that `/login` is a route that exists, so deleting the login page
 * breaks the build here instead of producing a redirect loop at runtime.
 */
const loginFor = (attempted: string | undefined): Route =>
  attempted === undefined || attempted.length === 0
    ? '/login'
    : `/login?next=${encodeURIComponent(attempted)}`

/**
 * The signed-in staff member, or a redirect to login.
 *
 * `attempted` is the path to come back to after signing in. Pass it from the page so the
 * doctor who deep-linked a chart lands on that chart rather than the queue.
 *
 * A wrong ROLE is a redirect to `/doctor` rather than to login, because signing in again
 * will not help: the account is real and simply does not have admin. Sending them back to
 * the login form would be an invitation to try a colleague's password.
 */
export const requireStaffPage = async (options?: {
  readonly attempted?: string
  readonly roles?: readonly StaffRole[]
}): Promise<StaffPageSession> => {
  const jar = await cookies()
  const raw = jar.get(COOKIE_NAME[SESSION_KIND.staff])?.value
  if (raw === undefined || raw.length === 0) redirect(loginFor(options?.attempted))

  const id = verifySignedSessionId(raw)
  if (id === null) redirect(loginFor(options?.attempted))

  const active = await loadSession(id)
  /**
   * The kind check is not paranoia. Both cookies are signed with the same secret, so a
   * patient's `mk_kiosk` value pasted into `mk_staff` verifies — and without this, would
   * open the console.
   *
   * The optional chain covers the missing-session case in the same expression: a null
   * `active` yields `undefined`, which is not `'staff'`, so the redirect fires.
   */
  if (active?.session.kind !== SESSION_KIND.staff) {
    redirect(loginFor(options?.attempted))
  }

  const session = active.session
  if (options?.roles !== undefined && !options.roles.includes(session.role)) {
    redirect('/doctor')
  }

  return { id: active.id, session }
}

/**
 * The staff session if there is one, without redirecting.
 *
 * Used by `/login` to bounce an already-signed-in doctor straight through, so that
 * following a stale bookmark to the login form does not require signing in twice.
 */
export const staffPageSession = async (): Promise<StaffPageSession | null> => {
  const jar = await cookies()
  const raw = jar.get(COOKIE_NAME[SESSION_KIND.staff])?.value
  if (raw === undefined || raw.length === 0) return null

  const id = verifySignedSessionId(raw)
  if (id === null) return null

  const active = await loadSession(id)
  if (active?.session.kind !== SESSION_KIND.staff) return null
  return { id: active.id, session: active.session }
}
