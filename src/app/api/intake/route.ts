/**
 * `POST /api/intake` — a patient sits down and picks a language.
 *
 * The first write of a visit. It creates the intake row, mints the access code, and
 * puts a kiosk session cookie on the response. After this call the panel has a session
 * and every later request carries the intake id in that signed cookie rather than in a
 * body or a URL (§2).
 *
 * ── What comes back, and what deliberately does not ──────────────────────────
 * The response carries the access code, the locale and the session lifetime. It does
 * NOT carry the intake id. The client has no use for it — the cookie is what identifies
 * the intake on every subsequent request — and handing it over would invite a client to
 * cache it, which is exactly the class of thing §2 forbids storing.
 *
 * The access code is returned because it has to be: the patient reads it off the screen,
 * or the desk prints it on a slip, and without it the interview cannot be resumed after
 * the kiosk clears itself.
 *
 * ── Why an unshipped language is not a validation error ──────────────────────
 * `startIntakeSchema` takes any language MediKiosk knows, and the shipped check happens
 * here so it can throw `LANGUAGE_UNSUPPORTED`. A patient who tapped a language marked
 * "planned" gets copy that says it is not ready yet; `VALIDATION_FAILED` would render as
 * "something went wrong", which is both less true and less useful.
 *
 * ── Rate limiting ────────────────────────────────────────────────────────────
 * The `api` bucket on client identity, which fails OPEN. That is the right direction
 * here: this endpoint guards no secret, and a Redis outage that stopped patients from
 * starting an intake would close the clinic's waiting room over a cache.
 */

import { created, parseJsonBody, route } from '@/lib/api'
import { AUDIT_ACTION, recordPatient } from '@/lib/audit'
import { languageUnsupported } from '@/lib/errors'
import { isShippedLanguage, getLanguage } from '@/lib/i18n/languages'
import { RATE_BUCKET, clientIdentity, enforceRateLimit } from '@/lib/rate-limit'
import { SESSION_KIND, createSession } from '@/lib/session'
import { startIntakeSchema } from '@/lib/validation'
import { createIntake } from '@/features/intake/repository'
import { formatAccessCode } from '@/features/intake/access-code'

export const dynamic = 'force-dynamic'

export const POST = route<unknown, Response>(async (request, _params, { requestId }) => {
  await enforceRateLimit({ bucket: RATE_BUCKET.api, identity: clientIdentity(request) })

  const body = await parseJsonBody(request, startIntakeSchema)

  if (!isShippedLanguage(body.locale)) {
    const language = getLanguage(body.locale)
    throw languageUnsupported({
      message: `${language.englishName} is planned, not shipped`,
      expose: true,
      details: { locale: body.locale, status: language.status },
    })
  }

  const intake = await createIntake({
    locale: body.locale,
    ...(body.kioskId === undefined ? {} : { kioskId: body.kioskId }),
  })

  const session = await createSession({
    kind: SESSION_KIND.kiosk,
    intakeId: intake.id,
    locale: body.locale,
    createdAt: Date.now(),
  })

  await recordPatient(AUDIT_ACTION.intakeCreated, intake.id, requestId, {
    locale: body.locale,
    ...(intake.kioskId === null ? {} : { kioskId: intake.kioskId }),
  })

  const response = created(
    {
      accessCode: intake.accessCode,
      accessCodeDisplay: formatAccessCode(intake.accessCode),
      locale: body.locale,
      status: intake.status,
      expiresInSeconds: session.expiresInSeconds,
    },
    requestId,
  )
  response.headers.append('set-cookie', session.cookie)
  return response
})
