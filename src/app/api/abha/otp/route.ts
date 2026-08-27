/**
 * `POST /api/abha/otp` — start an ABHA address verification.
 *
 * ── No Aadhaar number, ever ──────────────────────────────────────────────────
 * §10 is absolute and the schema enforces it: the only field this route accepts is an ABHA
 * address (`name@abdm`). There is no field for an Aadhaar number, there never will be, and
 * the ABDM flow hands back a verified address without the number reaching us. A route that
 * accepted one "for convenience" would put a national identifier in a request log the first
 * time somebody enabled verbose logging.
 *
 * ── The OTP is not ours and is not stored ────────────────────────────────────
 * The adapter returns a transaction id and a masked target. The code itself goes to the
 * patient's phone from ABDM, never through this process, and nothing here writes it
 * anywhere. §2's storage ban names OTPs explicitly.
 *
 * ── Optional by design ───────────────────────────────────────────────────────
 * `abha_linkage` consent is required, and declining it is a supported way to use MediKiosk:
 * a patient with no ABHA address, or who does not want it linked, completes the whole intake
 * without this route being called once. The kiosk shows the step as skippable, and this
 * throws CONSENT_REQUIRED rather than treating an absent grant as an error state.
 */

import { abha } from '@/adapters/registry'
import { ok, parseJsonBody, route } from '@/lib/api'
import { consentRequired } from '@/lib/errors'
import { clientIdentity, enforceRateLimit, RATE_BUCKET } from '@/lib/rate-limit'
import { requireKiosk } from '@/lib/session'
import { abhaRequestOtpSchema } from '@/lib/validation/schemas'

import { CONSENT_SCOPE } from '@/db/schema'
import { hasConsent } from '@/features/consent/receipts'
import { requireWritableIntake } from '@/features/intake/repository'

export const dynamic = 'force-dynamic'

export const POST = route<unknown, Response>(async (request, _params, { requestId }) => {
  const { session } = await requireKiosk(request)
  /**
   * Rate limited per intake, not per address. An address-keyed bucket would let one kiosk
   * walk through a list of addresses at full speed, and ABDM's OTP endpoint is somebody
   * else's infrastructure and somebody else's SMS bill.
   */
  await enforceRateLimit({
    bucket: RATE_BUCKET.abhaOtp,
    identity: `${clientIdentity(request)}:${session.intakeId}`,
  })

  await requireWritableIntake(session.intakeId)
  const body = await parseJsonBody(request, abhaRequestOtpSchema)

  if (!(await hasConsent(session.intakeId, CONSENT_SCOPE.abhaLinkage))) {
    throw consentRequired({
      message: 'consent to link an ABHA address has not been granted',
      expose: true,
      details: { scope: CONSENT_SCOPE.abhaLinkage },
    })
  }

  const port = await abha()
  const challenge = await port.requestOtp(body.abhaAddress)

  return ok(
    {
      txnId: challenge.txnId,
      /**
       * The masked target as the adapter gave it — `XXXXXX3210`. Shown so the patient can
       * tell whether the code is going to the phone they are holding. Unmasking it here
       * would be this system printing a phone number it was deliberately not given.
       */
      maskedTarget: challenge.maskedTarget,
      expiresInSeconds: challenge.expiresInSeconds,
      leftPremises: port.leftPremises,
      adapter: port.name,
    },
    requestId,
  )
})
