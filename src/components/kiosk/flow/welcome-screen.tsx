'use client'

/**
 * The attract screen, and the door back in.
 *
 * Two things happen here. Somebody who has never used the kiosk picks a language and
 * begins; somebody who walked away mid-interview types the code on their slip and picks
 * up where they left off. Both live on one screen because the second is easy to miss on a
 * separate one, and the patient who needs it is the patient who has already been
 * interrupted once.
 *
 * ── `notDiagnosis` is on the first screen, not buried ───────────────────────
 * "This is not a diagnosis. The doctor decides." is the governing claim of the whole
 * project and the first thing anybody reads. Putting it behind a tap would make it a
 * disclaimer; here it is a description.
 *
 * ── The code entry uses our keypad ──────────────────────────────────────────
 * A kiosk browser may have no touch keyboard configured, and this is the one field where
 * that failure costs a patient their answers. The alphabet is stated here rather than
 * imported from `lib/validation/primitives.ts`, which imports zod — see `keypad.tsx`.
 * `tests/unit/access-code-alphabet.test.ts` asserts the two are still identical.
 */

import { useState } from 'react'

import { KioskButton, KioskScreen, Keypad, LanguageGrid } from '@/components/kiosk'
import { copy } from '@/content/ui'
import { SHIPPED_LANGUAGES, type LanguageCode } from '@/lib/i18n/languages'
import { useKiosk } from '@/store'

/**
 * Must equal `ACCESS_CODE_ALPHABET`. No O, no 0, no I, no 1, no L — the pairs a patient
 * reading a printed slip under corridor lighting confuses.
 */
const CODE_KEYS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'.split('')
const CODE_LENGTH = 6

export const WelcomeScreen = () => {
  const locale = useKiosk((state) => state.locale)
  const busy = useKiosk((state) => state.busy)
  const setLocale = useKiosk((state) => state.setLocale)
  const begin = useKiosk((state) => state.begin)
  const resume = useKiosk((state) => state.resume)

  const [mode, setMode] = useState<'attract' | 'resume'>('attract')
  const [code, setCode] = useState('')

  const common = copy('common', locale)
  const welcome = copy('welcome', locale)
  const language = copy('language', locale)
  const resumeCopy = copy('resume', locale)

  if (mode === 'resume') {
    return (
      <KioskScreen
        screenKey="resume"
        title={resumeCopy.title}
        lead={resumeCopy.lead}
        footer={
          <div className="flex gap-4">
            <KioskButton
              variant="quiet"
              onClick={() => {
                setMode('attract')
                setCode('')
              }}
            >
              {common.back}
            </KioskButton>
            <KioskButton
              variant="primary"
              block
              busy={busy}
              onClick={() => {
                void resume(code)
              }}
            >
              {common.next}
            </KioskButton>
          </div>
        }
      >
        <div className="flex flex-col gap-6 md:gap-8">
          <p className="text-kiosk-body text-muted-foreground">{resumeCopy.codeLabel}</p>

          {/**
           * The code is echoed in a wide monospaced row so a patient comparing it against
           * a printed slip can check it character by character. `aria-live="polite"`
           * because a keypad press with no announced result is indistinguishable from a
           * dead key.
           */}
          <p
            aria-live="polite"
            className="rounded-2xl border-(length:--field-border-width) border-border bg-card px-5 py-4 md:px-8 md:py-6 font-mono text-kiosk-display tracking-[0.2em]"
          >
            {code === '' ? ' ' : code}
          </p>

          <Keypad
            keys={CODE_KEYS}
            columns={6}
            label={resumeCopy.codeLabel}
            backspaceLabel={common.backspace}
            disabled={busy}
            onKey={(key) => {
              setCode((current) => (current.length >= CODE_LENGTH ? current : current + key))
            }}
            onBackspace={() => {
              setCode((current) => current.slice(0, -1))
            }}
          />
        </div>
      </KioskScreen>
    )
  }

  return (
    <KioskScreen
      screenKey="welcome"
      title={welcome.title}
      lead={welcome.lead}
      footer={
        <div className="flex flex-col gap-4">
          <KioskButton
            variant="primary"
            size="large"
            block
            busy={busy}
            onClick={() => {
              void begin(locale)
            }}
          >
            {welcome.begin}
          </KioskButton>
          <div className="flex gap-4">
            <KioskButton
              variant="quiet"
              block
              onClick={() => {
                setMode('resume')
              }}
            >
              {welcome.resume}
            </KioskButton>
          </div>
          <p className="text-kiosk-meta text-muted-foreground">{welcome.orSeeTheDesk}</p>
        </div>
      }
    >
      <div className="flex flex-col gap-8 md:gap-10">
        <p className="text-kiosk-body leading-relaxed">{welcome.notDiagnosis}</p>

        <div className="flex flex-col gap-4">
          <h2 className="text-kiosk-lead">{language.title}</h2>
          <LanguageGrid
            languages={SHIPPED_LANGUAGES}
            value={locale}
            label={language.title}
            onChange={(next: LanguageCode) => {
              setLocale(next)
            }}
          />
          <p className="text-kiosk-meta text-muted-foreground">{language.othersAtDesk}</p>
        </div>
      </div>
    </KioskScreen>
  )
}
