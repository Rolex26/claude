/**
 * `GET`/`PATCH /api/intake/patient` — the identity screen.
 *
 * Name, phone, age and sex. Four fields, all optional, all encrypted at rest, and none
 * of them collected before the patient has been through the consent notice.
 *
 * ── The intake comes from the cookie, never from the body ─────────────────────
 * `requireKiosk` resolves the signed session to an intake id. `patientDetailsSchema` has
 * no `intakeId` field, so there is no request a panel could send that writes into
 * another patient's record — the schema is `.strict()`, so a body that tries is a 422
 * rather than a silently ignored field (§2).
 *
 * ── PATCH, not PUT, and why the distinction is load-bearing ───────────────────
 * A field absent from the body is left as it was; a field sent as `null` is cleared.
 * That is what lets the screen save one field at a time as the patient fills it in,
 * which is the difference between an intake that survives a mid-form timeout and one
 * that loses everything. `savePatient` implements the same distinction with `in`
 * checks, so the two halves cannot drift.
 *
 * ── Age and sex are here because the interview branches on them ───────────────
 * `contextFrom` reads both, and `isVisible` uses them to decide which questions apply.
 * That is the only reason they are asked at all; nothing in this app infers anything
 * else from either field.
 *
 * ── What is NOT here ─────────────────────────────────────────────────────────
 * The ABHA address. It is a column on the same row, but it is written only by the ABHA
 * verify route after an OTP round trip — never by a patient typing it into a form. A
 * self-declared ABHA address is an unverified claim, and storing one here would let an
 * intake carry someone else's health-record handle.
 */

import { ok, parseJsonBody, route } from '@/lib/api'
import { requireKiosk } from '@/lib/session'
import { patientDetailsSchema } from '@/lib/validation'
import { readPatient, savePatient, type PatientPatch } from '@/features/intake/repository'

export const dynamic = 'force-dynamic'

/**
 * The patient's own view of what they entered. Includes the plaintext they typed,
 * because they typed it — this is not a disclosure, it is the form redisplaying itself.
 * The ABHA address is returned so the screen can show "linked" without a second call.
 */
export const GET = route<unknown, Response>(async (request, _params, { requestId }) => {
  const { session } = await requireKiosk(request)
  const patient = await readPatient(session.intakeId)
  return ok(patient, requestId)
})

export const PATCH = route<unknown, Response>(async (request, _params, { requestId }) => {
  const { session } = await requireKiosk(request)
  const body = await parseJsonBody(request, patientDetailsSchema)

  /**
   * Rebuilt field by field rather than spread, so `abhaAddress` cannot arrive through
   * this route even if a future edit adds it to the schema by mistake. The `in` checks
   * preserve the absent-versus-null distinction the header describes.
   */
  const patch: PatientPatch = {
    ...('fullName' in body ? { fullName: body.fullName ?? null } : {}),
    ...('phone' in body ? { phone: body.phone ?? null } : {}),
    ...('ageYears' in body ? { ageYears: body.ageYears ?? null } : {}),
    ...('sex' in body ? { sex: body.sex ?? null } : {}),
  }

  const patient = await savePatient(session.intakeId, patch)

  /**
   * No audit row. The audit log records who READ a patient's data, and a patient
   * entering their own name is not a read by anybody — writing a row here would add a
   * per-patient event to a table retained past erasure while answering no audit
   * question. The intake's `updatedAt` is the record that something changed.
   */
  return ok(patient, requestId)
})
