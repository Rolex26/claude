'use client'

/**
 * The last screen, and the one the patient walks away from.
 *
 * ── The code is the only thing they take with them ──────────────────────────
 * `accessCodeDisplay` lives in memory for the duration of the visit and nowhere else (§2 —
 * no `localStorage`, no `sessionStorage`, no URL). It is printed here in a wide monospaced
 * row because the patient is about to copy it onto paper or into their own phone, and a
 * mistranscribed code is an intake they cannot come back to.
 *
 * After a RESUME there is no code to print: `POST /api/intake/resume` does not return one,
 * on purpose. So the screen tells them to keep the slip they already have rather than
 * showing a blank box where a code should be.
 *
 * ── Three endings, and none of them is an error screen ──────────────────────
 * `summary.queued` — a draft is being written for the doctor to accept, edit or reject.
 * `summary.declined` — the patient refused the AI summary, `POST /api/summary` answered
 * `CONSENT_REQUIRED`, and the intake is ready regardless. That is a right being exercised,
 * so it is stated as a choice, not apologised for.
 * Neither — the queue was unreachable. The answers are saved; the thing that failed is a
 * drafting job the doctor does not depend on, and the screen says exactly that.
 *
 * ── The erasure right is on the screen, not only in the policy ──────────────
 * §8's two-table design — an append-only `consent_receipts` with no personal data beside an
 * erasable `patient_data` — exists so that `erasureRight` is a true sentence. Printing it
 * here is what makes it a promise to the patient rather than an internal note.
 *
 * ── Finishing wipes the store ───────────────────────────────────────────────
 * `reset()` replaces the whole data object, which is the only thing standing between one
 * patient's answers and the next patient's eyes. The idle watcher calls the same function
 * for the patient who walks away without pressing anything.
 */

import { KioskButton, KioskScreen } from '@/components/kiosk'
import { copy } from '@/content/ui'
import { useKiosk } from '@/store'

export const DoneScreen = () => {
  const locale = useKiosk((state) => state.locale)
  const accessCodeDisplay = useKiosk((state) => state.accessCodeDisplay)
  const summary = useKiosk((state) => state.summary)
  const reset = useKiosk((state) => state.reset)

  const done = copy('done', locale)

  return (
    <KioskScreen
      screenKey="done"
      title={done.title}
      lead={done.lead}
      footer={
        <KioskButton variant="primary" size="large" block onClick={reset}>
          {done.startAnother}
        </KioskButton>
      }
    >
      {accessCodeDisplay === null ? (
        <p className="text-kiosk-body">{done.keepYourSlip}</p>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-kiosk-meta text-muted-foreground">{done.codeLabel}</p>
          <p
            dir="ltr"
            className="rounded-2xl border-(length:--field-border-width) border-border bg-card px-5 py-4 md:px-8 md:py-6 font-mono text-kiosk-display tracking-[0.2em]"
          >
            {accessCodeDisplay}
          </p>
          <p className="text-kiosk-body">{done.keepCode}</p>
        </div>
      )}

      {summary.declined ? (
        <p className="text-kiosk-body text-muted-foreground">{done.summaryDeclined}</p>
      ) : summary.queued ? null : (
        <p className="text-kiosk-body text-muted-foreground">{done.summaryUnavailable}</p>
      )}

      <p className="text-kiosk-body leading-relaxed">{done.erasureRight}</p>
    </KioskScreen>
  )
}
