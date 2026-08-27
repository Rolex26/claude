/**
 * `GET`/`POST /api/consent` — the consent toggles.
 *
 * POST writes one receipt per decision and advances the intake to `consented`. GET
 * returns the current state of every scope so a resumed session can restore the toggles
 * it left.
 *
 * ── Refusals are written, not skipped ────────────────────────────────────────
 * A `granted: false` decision produces a row with `decision = 'withdrawn'`. A ledger
 * that stored only grants could not demonstrate that the patient was asked and declined,
 * which is the half of the record that matters when someone asks why audio was never
 * captured.
 *
 * ── Withdrawal uses the same endpoint ────────────────────────────────────────
 * There is no `DELETE`. Sending `{ scope, granted: false }` for a previously granted
 * scope appends a withdrawal, because that is what the table models: history, never
 * mutation. The status advance is idempotent, so a patient toggling a switch back and
 * forth six times produces six honest receipts and one status change.
 *
 * ── Consent can change after the interview starts ────────────────────────────
 * `advanceStatus` is called with `consented`, and `advanceStatus` returns unchanged
 * rather than erroring when the intake has already moved past it. So a patient who is
 * mid-interview and decides to turn audio retention off is not blocked by a status
 * ladder — they withdraw, the receipt lands, and the ASR route starts refusing on the
 * next request because `requireConsent` reads the latest row.
 *
 * ── What the response does not include ───────────────────────────────────────
 * No receipt ids and no hashes. The kiosk needs to know which switches are on; the
 * proof lives in the table for the auditor, and handing a client a receipt id would
 * create a handle to a row that deliberately outlives the patient's data.
 */

import { ok, parseJsonBody, route } from '@/lib/api'
import { INTAKE_STATUS } from '@/db/schema'
import { resolveLanguage } from '@/lib/i18n/languages'
import { RATE_BUCKET, clientIdentity, enforceRateLimit } from '@/lib/rate-limit'
import { requireKiosk } from '@/lib/session'
import { consentDecisionsSchema } from '@/lib/validation'
import { CONSENT_CHANNEL, currentGrants, recordDecisions } from '@/features/consent'
import { advanceStatus, requireWritableIntake } from '@/features/intake/repository'

export const dynamic = 'force-dynamic'

export const GET = route<unknown, Response>(async (request, _params, { requestId }) => {
  const { session } = await requireKiosk(request)
  return ok({ consent: await currentGrants(session.intakeId) }, requestId)
})

export const POST = route<unknown, Response>(async (request, _params, { requestId }) => {
  await enforceRateLimit({ bucket: RATE_BUCKET.api, identity: clientIdentity(request) })

  const { session } = await requireKiosk(request)
  const body = await parseJsonBody(request, consentDecisionsSchema)

  /**
   * Checked before the receipts are written rather than after. A locked or erased
   * intake must not accumulate consent rows — the receipts would be true but useless,
   * describing decisions about a record nobody can act on.
   */
  await requireWritableIntake(session.intakeId)

  const consent = await recordDecisions({
    intakeId: session.intakeId,
    locale: resolveLanguage(session.locale),
    channel: CONSENT_CHANNEL.kiosk,
    noticeSha256: body.noticeSha256,
    decisions: body.decisions,
    requestId,
  })

  const intake = await advanceStatus(session.intakeId, INTAKE_STATUS.consented)

  return ok({ consent, status: intake.status }, requestId)
})
