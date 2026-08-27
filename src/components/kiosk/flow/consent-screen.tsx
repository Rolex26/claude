'use client'

/**
 * The consent screen.
 *
 * ── Everything is off and nothing is pre-selected ───────────────────────────
 * §2. `NO_CONSENT` is the store's initial draft, this screen renders it, and a patient who
 * taps nothing and presses continue has refused all five — which is a complete, valid
 * intake. `noPenalty` says so in words, on screen, above the switches, because a patient
 * in a government hospital has every reason to assume that refusing anything costs them
 * their place in the queue.
 *
 * ── The notice text is shown, not linked ────────────────────────────────────
 * The hash the server checks covers the exact words in `notice`. So those words have to be
 * reachable from this screen, not from a PDF somebody could swap. They are behind one tap
 * rather than inline because the full notice is several screens of scrolling and putting
 * it above the switches would mean nobody reaches the switches; the short `why` line under
 * each switch is always visible and is the part that carries the decision.
 *
 * ── The two honesty markers on this screen are load-bearing ─────────────────
 * `translationReviewed: false` means the legal wording in this language is a machine
 * draft. `fullyOnPremise: false` means some configured adapter sends data out of the
 * hospital. Both come from the server with the notice and both are rendered. A demo
 * configured against a cloud adapter cannot quietly claim on-premise processing.
 *
 * ── What the translation marker does and does not do ────────────────────────
 * It says the wording is a machine draft. It does not put the English beside it, and the
 * gap was worth resolving rather than leaving open: `features/consent/render.ts` used to
 * claim the kiosk "offers the English text alongside", which was simply untrue, and that
 * comment has been corrected rather than the endpoint changed. `GET /api/consent/notice`
 * has no `?locale=` on purpose — the receipt stores a hash of the exact words shown, and a
 * hash that depends on a query parameter proves nothing. A patient who wants the English
 * has the language grid; what they must never have is a translation presented as final.
 */

import { useEffect, useState } from 'react'

import { ConsentSwitch, KioskButton, KioskScreen } from '@/components/kiosk'
import { CONSENT_SCOPES } from '@/content/consent-scopes'
import { copy } from '@/content/ui'
import { useKiosk } from '@/store'

export const ConsentScreen = () => {
  const locale = useKiosk((state) => state.locale)
  const busy = useKiosk((state) => state.busy)
  const notice = useKiosk((state) => state.notice)
  const draft = useKiosk((state) => state.consentDraft)
  const loadNotice = useKiosk((state) => state.loadNotice)
  const toggleConsent = useKiosk((state) => state.toggleConsent)
  const submitConsent = useKiosk((state) => state.submitConsent)

  const [showNotice, setShowNotice] = useState(false)

  useEffect(() => {
    if (notice === null) void loadNotice()
  }, [notice, loadNotice])

  const common = copy('common', locale)
  const consent = copy('consent', locale)

  return (
    <KioskScreen
      screenKey="consent"
      title={consent.title}
      lead={consent.lead}
      footer={
        <KioskButton
          variant="primary"
          size="large"
          block
          busy={busy}
          disabled={notice === null}
          onClick={() => {
            void submitConsent()
          }}
        >
          {consent.continue}
        </KioskButton>
      }
    >
      <div className="flex flex-col gap-6 md:gap-8">
        <div className="flex flex-col gap-3">
          <p className="text-kiosk-body leading-relaxed">{consent.allOff}</p>
          <p className="text-kiosk-body leading-relaxed text-muted-foreground">
            {consent.noPenalty}
          </p>
        </div>

        {CONSENT_SCOPES.map((entry) => {
          const parent =
            entry.requires === null
              ? null
              : (CONSENT_SCOPES.find((candidate) => candidate.scope === entry.requires) ?? null)
          const blocked =
            parent !== null && !draft[parent.scope]
              ? `${consent.needsFirst} ${consent[parent.label]}`
              : undefined

          return (
            <ConsentSwitch
              key={entry.scope}
              label={consent[entry.label]}
              why={consent[entry.why]}
              granted={draft[entry.scope]}
              /**
               * A blocked dependent names its parent by that parent's own label, behind a
               * fixed prefix. Not a hand-written sentence per scope: "turn on 'let me
               * answer by speaking' first" would be a seventh string per language whose
               * wording has to stay in step with the parent's label, and it would go stale
               * silently the first time the label changed.
               */
              {...(blocked === undefined ? {} : { blockedReason: blocked })}
              disabled={busy}
              onToggle={(granted) => {
                toggleConsent(entry.scope, granted)
              }}
            />
          )
        })}

        {notice === null ? null : (
          <p className="text-kiosk-body leading-relaxed">
            {notice.fullyOnPremise ? consent.staysHere : consent.leavesPremises}
          </p>
        )}

        <p className="text-kiosk-body text-muted-foreground">{consent.withdrawAnytime}</p>

        <KioskButton
          variant="quiet"
          size="compact"
          onClick={() => {
            setShowNotice((current) => !current)
          }}
          aria-expanded={showNotice}
          aria-controls="consent-notice"
        >
          {consent.readNotice}
        </KioskButton>

        {showNotice && notice !== null ? (
          <section
            id="consent-notice"
            lang={notice.locale}
            className="flex flex-col gap-6 rounded-2xl border-(length:--field-border-width) border-border bg-card p-5 md:p-8"
          >
            {notice.translationReviewed ? null : (
              <p className="text-kiosk-meta text-muted-foreground">{common.machineDrafted}</p>
            )}

            <h2 className="text-kiosk-lead">{notice.preambleTitle}</h2>
            <p className="text-kiosk-body leading-relaxed whitespace-pre-line">
              {notice.preambleBody}
            </p>

            {notice.scopes.map((scope) => (
              <div key={scope.scope} className="flex flex-col gap-2">
                <h3 className="text-kiosk-body font-medium">{scope.title}</h3>
                <p className="text-kiosk-body leading-relaxed whitespace-pre-line text-muted-foreground">
                  {scope.body}
                </p>
              </div>
            ))}

            {/**
             * The version and the first twelve characters of the hash. Not decoration: a
             * patient or an auditor can read them off the panel and match them against the
             * receipt, which is the cheapest possible proof that the text on screen is the
             * text that was agreed to. Twelve rather than sixty-four because the whole
             * digest across a 1080px panel wraps into noise nobody checks.
             */}
            <p className="font-mono text-kiosk-meta text-muted-foreground">
              {notice.version} · {notice.sha256.slice(0, 12)}
            </p>
          </section>
        ) : null}
      </div>
    </KioskScreen>
  )
}
