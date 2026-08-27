/**
 * `POST /api/abha/verify` — finish the ABHA verification and store the address.
 *
 * ── The only writer of `abhaAddress` ─────────────────────────────────────────
 * `savePatient` will write the column for anybody who passes it, and exactly one route
 * does: this one, after an adapter has verified an OTP. `/api/intake/patient` deliberately
 * does not accept the field. That is the difference between "the patient typed an address"
 * and "the address is verified", and a record that could not tell them apart would be
 * claiming a verification that never happened.
 *
 * ── The address comes from the adapter, not from the request ──────────────────
 * `AbhaVerified.abhaAddress` is what gets stored, not anything the client sent. The client
 * sends a transaction id and a code; if it also sent the address, a caller could verify one
 * address and store another.
 *
 * ── The OTP is not stored, not logged, not audited ───────────────────────────
 * It exists in memory for the duration of one adapter call. §2 names OTPs in the storage
 * ban, and `redact.ts` keeps the field out of a log line if one is ever accidentally
 * constructed with it.
 */

import { abha } from '@/adapters/registry'
import { ok, parseJsonBody, route } from '@/lib/api'
import { consentRequired } from '@/lib/errors'
import { clientIdentity, enforceRateLimit, RATE_BUCKET } from '@/lib/rate-limit'
import { requireKiosk } from '@/lib/session'
import { abhaVerifyOtpSchema } from '@/lib/validation/schemas'

import { CONSENT_SCOPE } from '@/db/schema'
import { hasConsent } from '@/features/consent/receipts'
import { savePatient } from '@/features/intake/repository'

export const dynamic = 'force-dynamic'

export const POST = route<unknown, Response>(async (request, _params, { requestId }) => {
  const { session } = await requireKiosk(request)
  await enforceRateLimit({
    bucket: RATE_BUCKET.abhaOtp,
    identity: `${clientIdentity(request)}:${session.intakeId}`,
  })

  const body = await parseJsonBody(request, abhaVerifyOtpSchema)

  /**
   * Re-checked here and not only in the OTP route. A patient can withdraw `abha_linkage`
   * between requesting a code and entering it, and the withdrawal has to mean the address
   * is not written — checking only at the start would store it anyway.
   */
  if (!(await hasConsent(session.intakeId, CONSENT_SCOPE.abhaLinkage))) {
    throw consentRequired({
      message: 'consent to link an ABHA address has not been granted',
      expose: true,
      details: { scope: CONSENT_SCOPE.abhaLinkage },
    })
  }

  const port = await abha()
  const verified = await port.verifyOtp(body.txnId, body.otp)

  const patient = await savePatient(session.intakeId, { abhaAddress: verified.abhaAddress })

  return ok(
    {
      abhaAddress: patient.abhaAddress,
      verified: true,
      adapter: port.name,
      leftPremises: port.leftPremises,
    },
    requestId,
  )
})
