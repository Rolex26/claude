/**
 * `POST /api/staff/login` — the password fallback sign-in.
 *
 * ── This is the fallback, not the intended path ───────────────────────────────
 * §8 assumes a hospital's existing identity provider. `features/staff/passwords.ts`
 * explains at length why this exists anyway: a demo and a small clinic with no IdP both
 * need a way in. A deployment with an IdP leaves `passwordHash` null and every request to
 * this route fails, which is the correct behaviour rather than a gap.
 *
 * ── Rate limited hard, and per username as well as per address ────────────────
 * `RATE_BUCKET.staffLogin` is the tightest bucket in the system. The identity includes the
 * submitted username, so an attacker rotating usernames from one address and an attacker
 * rotating addresses against one username both hit a limit. Neither is possible to stop
 * with an address-only bucket, and a hospital's staff all share one NAT address.
 *
 * ── One failure message, one failure code ────────────────────────────────────
 * Unknown username, disabled account, no password set, wrong password — all
 * `UNAUTHENTICATED` with the same text. The repository makes the four take the same time;
 * this makes them say the same thing. Either alone is an enumeration oracle.
 */

import { ok, route } from '@/lib/api'
import { AUDIT_ACTION, recordStaff } from '@/lib/audit'
import { unauthenticated } from '@/lib/errors'
import { clientIdentity, enforceRateLimit, RATE_BUCKET } from '@/lib/rate-limit'
import { SESSION_KIND, createSession } from '@/lib/session'
import { parseJsonBody } from '@/lib/api'
import { staffLoginSchema } from '@/lib/validation/schemas'

import { authenticate } from '@/features/staff/repository'

export const dynamic = 'force-dynamic'

export const POST = route<unknown, Response>(async (request, _params, { requestId }) => {
  const body = await parseJsonBody(request, staffLoginSchema)

  await enforceRateLimit({
    bucket: RATE_BUCKET.staffLogin,
    /**
     * Address AND username. The username is already lowercased by the schema, so
     * `Dr.Rao` and `dr.rao` share a counter rather than doubling an attacker's budget.
     */
    identity: `${clientIdentity(request)}:${body.username}`,
  })

  const account = await authenticate(body.username, body.password)
  if (account === null) {
    throw unauthenticated({
      message: 'that username and password do not match',
      expose: true,
    })
  }

  const session = await createSession({
    kind: SESSION_KIND.staff,
    staffId: account.id,
    role: account.role,
    createdAt: Date.now(),
  })

  await recordStaff(AUDIT_ACTION.staffSignedIn, account.id, requestId, {
    details: { role: account.role },
  })

  const response = ok(
    {
      staffId: account.id,
      displayName: account.displayName,
      role: account.role,
      expiresInSeconds: session.expiresInSeconds,
    },
    requestId,
  )
  response.headers.append('set-cookie', session.cookie)
  return response
})
