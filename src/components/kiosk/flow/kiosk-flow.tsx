'use client'

/**
 * One screen at a time, chosen from the store.
 *
 * ── One route, no history entries ───────────────────────────────────────────
 * The whole kiosk is `/kiosk`. The phase is a field in memory, not a path segment, and
 * that is a privacy decision rather than a routing preference: a route per phase would put
 * flow state in the URL, leave nine entries in the panel's history, and let the next
 * patient reach `/kiosk/review` with the back gesture. `reset()` has to be able to make the
 * previous visit unreachable, and it cannot un-push history.
 *
 * It also means a reload lands on the attract screen with nothing on it, which is the
 * correct behaviour for a shared panel. Recovery is the resume flow and the printed code —
 * see `store/kiosk.ts` on why there is no persistence middleware.
 *
 * ── The error banner is here so no failure can be silent ────────────────────
 * Individual screens handle the failures they can act on (a wrong ABHA address, an
 * oversized photograph). Everything else surfaces once, here, mapped from the stored code
 * into the patient's language. A store that recorded an error no component rendered would
 * be a kiosk that fails by doing nothing, which on a wall panel is indistinguishable from
 * a broken machine.
 *
 * `SESSION_EXPIRED` and `UNAUTHENTICATED` are different in kind: the intake behind the
 * screen is gone, so there is nothing to retry and no screen left to stand on. That case
 * replaces the flow with a single message and a way back to the start.
 *
 * ── The idle watcher is mounted once, here ──────────────────────────────────
 * `useIdleReset` attaches window listeners and one interval. Mounting it per screen would
 * restart the countdown on every phase change, which would mean the interview — the longest
 * phase, and the one most likely to be abandoned — is the phase least likely to clear.
 */

import { IdleWarning, KioskButton } from '@/components/kiosk'
import { copy } from '@/content/ui'
import {
  CLIENT_ERROR_CODE,
  KIOSK_PHASE,
  isSessionLost,
  stayAwake,
  useIdleReset,
  useKiosk,
} from '@/store'

import { ConsentScreen } from './consent-screen'
import { DocumentsScreen } from './documents-screen'
import { DoneScreen } from './done-screen'
import { IdentityScreen } from './identity-screen'
import { InterviewScreen } from './interview-screen'
import { ReviewScreen } from './review-screen'
import { WelcomeScreen } from './welcome-screen'

export const KioskFlow = () => {
  const phase = useKiosk((state) => state.phase)
  const locale = useKiosk((state) => state.locale)
  const error = useKiosk((state) => state.error)
  const clearError = useKiosk((state) => state.clearError)
  const reset = useKiosk((state) => state.reset)
  const secondsLeft = useIdleReset()

  const common = copy('common', locale)
  const errors = copy('errors', locale)
  const idle = copy('idle', locale)

  const idleWarning = (
    <IdleWarning
      secondsLeft={secondsLeft}
      title={idle.title}
      lead={idle.lead}
      secondsLabel={idle.secondsLeft}
      stayLabel={idle.stay}
      onStay={stayAwake}
    />
  )

  if (isSessionLost(error)) {
    return (
      <div className="flex min-h-dvh flex-col justify-center bg-background px-gutter py-gutter-lg text-foreground">
        <div className="mx-auto flex w-full max-w-3xl flex-col items-start gap-8 md:gap-10">
          <h1 className="text-kiosk-title">{errors.sessionExpired}</h1>
          <KioskButton variant="primary" size="large" onClick={reset}>
            {common.retry}
          </KioskButton>
          {idleWarning}
        </div>
      </div>
    )
  }

  const message =
    error === null
      ? null
      : error.code === CLIENT_ERROR_CODE.offline
        ? errors.offline
        : errors.generic

  const screen = () => {
    switch (phase) {
      case KIOSK_PHASE.welcome:
      /**
       * `language` has no screen of its own. The language grid lives on the attract
       * screen, because a patient who cannot read the current language cannot be asked
       * to press "change language" first. The phase is kept in the union for the same
       * reason the grid is on the welcome screen — see `welcome-screen.tsx`.
       */
      case KIOSK_PHASE.language:
        return <WelcomeScreen />
      case KIOSK_PHASE.consent:
        return <ConsentScreen />
      case KIOSK_PHASE.identity:
        return <IdentityScreen />
      case KIOSK_PHASE.interview:
        return <InterviewScreen />
      case KIOSK_PHASE.documents:
        return <DocumentsScreen />
      case KIOSK_PHASE.review:
        return <ReviewScreen />
      case KIOSK_PHASE.done:
        return <DoneScreen />
    }
  }

  return (
    <>
      {screen()}

      {message === null ? null : (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card px-gutter py-5 md:py-8">
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-4 md:gap-6">
            <p role="alert" className="flex-1 text-kiosk-body">
              {message}
            </p>
            <KioskButton variant="quiet" size="compact" onClick={clearError}>
              {common.close}
            </KioskButton>
          </div>
        </div>
      )}

      {idleWarning}
    </>
  )
}
