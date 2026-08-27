'use client'

/**
 * Name, age, sex, phone — and the ABHA address, if the patient agreed to link one.
 *
 * ── Everything on this screen is optional except age and sex ────────────────
 * And even those are skippable: `undisclosed` is a real value for sex, and a patient who
 * will not give an age is still seen. The screen asks; it does not gate. What the doctor
 * needs from here is enough to know who they are looking at, and a refused field is
 * information too.
 *
 * ── Saved on blur, one field per request ────────────────────────────────────
 * `PATCH` semantics mean an absent field is untouched, so leaving a box saves that box
 * and nothing else. The alternative — one save on continue — loses four fields to one
 * timeout at the exact moment the patient thought they were finished.
 *
 * ── Aadhaar is never asked for and never stored ─────────────────────────────
 * §2. This screen has a field for an ABHA *address* (`name@abdm`), which is a handle, and
 * the OTP flow verifies it against ABDM. There is no Aadhaar field here and there must
 * never be one — the number does not enter this system, and the address is the only thing
 * that is written.
 *
 * ── The ABHA calls are made here, not in the store ──────────────────────────
 * Two requests, strictly sequential, whose result is a single field on the patient row.
 * Putting a txnId in the global store would make a short-lived challenge into durable
 * client state that outlives the screen it belongs to. The store's rule is that every
 * request goes through `api()`, and it does.
 */

import { useEffect, useState } from 'react'

import { KioskButton, KioskScreen, OptionList, TextField } from '@/components/kiosk'
import { copy } from '@/content/ui'
import { useKiosk, api, isApiError } from '@/store'
import type { Sex } from '@/db/schema'

type OtpChallenge = {
  readonly txnId: string
  readonly maskedTarget: string
  readonly leftPremises: boolean
}

type VerifyResponse = { readonly abhaAddress: string | null; readonly verified: boolean }

export const IdentityScreen = () => {
  const locale = useKiosk((state) => state.locale)
  const busy = useKiosk((state) => state.busy)
  const patient = useKiosk((state) => state.patient)
  const consent = useKiosk((state) => state.consentGranted)
  const loadPatient = useKiosk((state) => state.loadPatient)
  const savePatient = useKiosk((state) => state.savePatient)
  const goTo = useKiosk((state) => state.goTo)

  const [abhaAddress, setAbhaAddress] = useState('')
  const [challenge, setChallenge] = useState<OtpChallenge | null>(null)
  const [otp, setOtp] = useState('')
  const [verified, setVerified] = useState(false)
  const [abhaFailed, setAbhaFailed] = useState(false)
  const [abhaBusy, setAbhaBusy] = useState(false)

  useEffect(() => {
    if (patient === null) void loadPatient()
  }, [patient, loadPatient])

  const common = copy('common', locale)
  const identity = copy('identity', locale)

  const SEX_OPTIONS = [
    { value: 'female', label: identity.sexFemale, exclusive: false },
    { value: 'male', label: identity.sexMale, exclusive: false },
    { value: 'other', label: identity.sexOther, exclusive: false },
    { value: 'undisclosed', label: identity.sexUndisclosed, exclusive: false },
  ] as const

  const requestOtp = async (): Promise<void> => {
    setAbhaBusy(true)
    setAbhaFailed(false)
    try {
      const result = await api<OtpChallenge>('/api/abha/otp', {
        method: 'POST',
        body: { abhaAddress },
      })
      setChallenge(result)
    } catch (error: unknown) {
      /**
       * Not surfaced as a screen error. An unrecognised ABHA address, a rate limit or an
       * ABDM outage all mean the same thing to the patient — the linkage did not happen —
       * and the intake continues without it. The staff-facing audit log has the detail.
       */
      if (isApiError(error)) setChallenge(null)
      setAbhaFailed(true)
    } finally {
      setAbhaBusy(false)
    }
  }

  const verifyOtp = async (): Promise<void> => {
    if (challenge === null) return
    setAbhaBusy(true)
    setAbhaFailed(false)
    try {
      const result = await api<VerifyResponse>('/api/abha/verify', {
        method: 'POST',
        body: { txnId: challenge.txnId, otp },
      })
      setVerified(result.verified)
      if (result.verified) {
        setChallenge(null)
        setOtp('')
        await loadPatient()
      } else {
        setAbhaFailed(true)
      }
    } catch {
      setVerified(false)
      setAbhaFailed(true)
    } finally {
      setAbhaBusy(false)
    }
  }

  return (
    <KioskScreen
      screenKey="identity"
      title={identity.title}
      lead={identity.lead}
      footer={
        <KioskButton
          variant="primary"
          size="large"
          block
          busy={busy}
          onClick={() => {
            goTo('interview')
          }}
        >
          {common.next}
        </KioskButton>
      }
    >
      <div className="flex flex-col gap-8 md:gap-10">
        <TextField
          label={identity.name}
          help={common.optional}
          defaultValue={patient?.fullName ?? ''}
          autoComplete="name"
          disabled={busy}
          onCommit={(value) => {
            void savePatient({ fullName: value === '' ? null : value })
          }}
        />

        <TextField
          label={identity.ageYears}
          defaultValue={patient?.ageYears === null ? '' : String(patient?.ageYears ?? '')}
          inputMode="numeric"
          maxLength={3}
          disabled={busy}
          onCommit={(value) => {
            /**
             * An unparseable age clears the field rather than saving a zero. A patient who
             * typed "forty" has not told us they are 0 years old, and a 0 in a clinical
             * record is a fact about a newborn.
             */
            const parsed = Number.parseInt(value, 10)
            void savePatient({
              ageYears: value === '' || Number.isNaN(parsed) ? null : parsed,
            })
          }}
        />

        <div className="flex flex-col gap-3">
          <h2 className="text-kiosk-body font-medium">{identity.sex}</h2>
          <OptionList
            options={SEX_OPTIONS}
            mode="single"
            label={identity.sex}
            value={patient?.sex === null || patient?.sex === undefined ? [] : [patient.sex]}
            disabled={busy}
            onChange={(next) => {
              const [value] = next
              if (value === undefined) return
              void savePatient({ sex: value as Sex })
            }}
          />
        </div>

        <TextField
          label={identity.phone}
          help={identity.phoneWhy}
          defaultValue={patient?.phone ?? ''}
          inputMode="tel"
          maxLength={20}
          disabled={busy}
          onCommit={(value) => {
            void savePatient({ phone: value === '' ? null : value })
          }}
        />

        {/**
         * The ABHA block appears only with `abha_linkage` consent. Not disabled — absent.
         * A greyed-out field for a thing the patient declined is a reminder that they
         * declined it, on every screen, which is how a consent choice turns into pressure.
         */}
        {consent.abha_linkage ? (
          <div className="flex flex-col gap-6 rounded-2xl border-(length:--field-border-width) border-border bg-card p-5 md:p-8">
            <TextField
              label={identity.abhaAddress}
              help={common.optional}
              defaultValue={patient?.abhaAddress ?? ''}
              dir="ltr"
              disabled={abhaBusy || verified}
              onCommit={setAbhaAddress}
            />

            {/**
             * `?? null` matters: `patient?.abhaAddress !== null` is true while `patient` is
             * still loading, which would announce a linkage that has not happened.
             */}
            {verified || (patient?.abhaAddress ?? null) !== null ? (
              <p className="text-kiosk-body">{identity.abhaVerified}</p>
            ) : challenge === null ? (
              <KioskButton
                variant="quiet"
                size="compact"
                busy={abhaBusy}
                disabled={abhaAddress === ''}
                onClick={() => {
                  void requestOtp()
                }}
              >
                {identity.abhaSendOtp}
              </KioskButton>
            ) : (
              <div className="flex flex-col gap-4">
                {/**
                 * The masked target exactly as ABDM gave it. Shown so the patient can tell
                 * whether the code is going to the phone in their hand. It is never
                 * unmasked, because this system was deliberately not given the number.
                 */}
                <p className="text-kiosk-body">
                  {identity.abhaOtpSent} <span dir="ltr">{challenge.maskedTarget}</span>
                </p>
                <TextField
                  label={identity.abhaOtpLabel}
                  defaultValue=""
                  inputMode="numeric"
                  maxLength={8}
                  dir="ltr"
                  disabled={abhaBusy}
                  onCommit={setOtp}
                />
                <KioskButton
                  variant="quiet"
                  size="compact"
                  busy={abhaBusy}
                  onClick={() => {
                    void verifyOtp()
                  }}
                >
                  {identity.abhaVerifyOtp}
                </KioskButton>
              </div>
            )}

            {abhaFailed ? (
              <p role="status" className="text-kiosk-body text-muted-foreground">
                {identity.abhaFailed}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </KioskScreen>
  )
}
