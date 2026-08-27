/**
 * `POST /api/intake/resume` — the patient comes back with their slip.
 *
 * A kiosk clears itself after `KIOSK_IDLE_TIMEOUT_SECONDS`, and a patient who was called
 * away mid-interview must be able to continue rather than start over. They type the six
 * characters from the slip and get a fresh session for the same intake.
 *
 * ── This is the one endpoint where guessing is the threat ─────────────────────
 * The access code is 29.7 bits (see `features/intake/access-code.ts`), which is a
 * throttle-defended secret rather than a strong one. So this route, unlike every other:
 *
 *   - uses a dedicated bucket with a tighter limit than the general `api` one, so a
 *     guessing loop is cut off long before it covers a meaningful share of the space;
 *   - passes `onError: 'deny'`. Every other bucket fails open, because a Redis outage
 *     should not close the clinic. Here it must fail closed: an unreachable throttle
 *     turns a 29.7-bit code into an unguarded one, and the honest answer to "we cannot
 *     count your attempts" is to refuse the attempt.
 *   - answers a wrong code and an expired-but-real code identically. `NOT_FOUND` for
 *     both, with no hint about which. Telling a guesser "that code exists but the
 *     intake is closed" is a free oracle for enumerating the day's patients.
 *
 * An erased intake is the one exception and it is deliberate: `findOpenByAccessCode`
 * cannot match it (the status filter excludes it), so it falls into the same 404. A
 * patient who asked for erasure and then returns with their old slip is told by the desk,
 * not by this endpoint, because the endpoint cannot distinguish them from a guesser.
 */

import { ok, parseJsonBody, route } from '@/lib/api'
import { AUDIT_ACTION, recordPatient } from '@/lib/audit'
import { notFound } from '@/lib/errors'
import { resolveLanguage } from '@/lib/i18n/languages'
import { RATE_BUCKET, clientIdentity, enforceRateLimit } from '@/lib/rate-limit'
import { SESSION_KIND, createSession } from '@/lib/session'
import { resumeIntakeSchema } from '@/lib/validation'
import { currentGrants } from '@/features/consent'
import { findOpenByAccessCode } from '@/features/intake/repository'

export const dynamic = 'force-dynamic'

/** Tighter than the general API bucket, because this one guards a short secret. */
const RESUME_ATTEMPT_LIMIT = 8
const RESUME_WINDOW_SECONDS = 300

export const POST = route<unknown, Response>(async (request, _params, { requestId }) => {
  await enforceRateLimit({
    bucket: RATE_BUCKET.api,
    identity: `resume:${clientIdentity(request)}`,
    limit: RESUME_ATTEMPT_LIMIT,
    windowSeconds: RESUME_WINDOW_SECONDS,
    onError: 'deny',
  })

  const body = await parseJsonBody(request, resumeIntakeSchema)
  const intake = await findOpenByAccessCode(body.accessCode)

  if (intake === null) {
    throw notFound({
      message: 'we could not find an open intake for that code',
      expose: true,
    })
  }

  const locale = resolveLanguage(intake.locale)
  const session = await createSession({
    kind: SESSION_KIND.kiosk,
    intakeId: intake.id,
    locale,
    createdAt: Date.now(),
  })

  await recordPatient(AUDIT_ACTION.intakeResumed, intake.id, requestId, {
    status: intake.status,
  })

  const response = ok(
    {
      locale,
      status: intake.status,
      consent: await currentGrants(intake.id),
      expiresInSeconds: session.expiresInSeconds,
    },
    requestId,
  )
  response.headers.append('set-cookie', session.cookie)
  return response
})
