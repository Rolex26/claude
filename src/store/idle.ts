'use client'

/**
 * The idle reset. The thing that stops the next patient reading the last one's answers.
 *
 * A kiosk in a waiting room is abandoned mid-interview constantly — the patient is
 * called, or gives up, or wanders off to ask the desk something. Nothing in a browser
 * notices that. So this watches for the absence of touches and, after
 * `sessionSeconds` of nothing, wipes the store back to the attract screen.
 *
 * ── The timeout is the server's number, not a constant here ──────────────────
 * `POST /api/intake` returns `expiresInSeconds`, which is
 * `KIOSK_IDLE_TIMEOUT_SECONDS` from the deployment's env. The store keeps it and this
 * hook reads it, so a hospital that sets 180 gets 180 on both sides.
 *
 * A constant in this file would eventually differ from the cookie's lifetime, and the
 * failure mode of that mismatch is the worse direction: a screen that still shows a
 * patient's symptoms after the session behind it has expired.
 *
 * ── Which events count as presence ──────────────────────────────────────────
 * `pointerdown`, `keydown`, `touchstart`, `wheel`. Deliberately NOT `pointermove` or
 * `mousemove`: a cleaner's sleeve, a passing trolley, or a jittery capacitive panel
 * generates movement without a person, and a store write per frame would also make
 * every subscriber re-render sixty times a second.
 *
 * Captured at the window, passive, so nothing here can interfere with a control's own
 * handler or delay a tap.
 *
 * ── The warning ─────────────────────────────────────────────────────────────
 * The last `IDLE_WARNING_SECONDS` are handed back as a countdown so the screen can
 * ask "are you still there?" before it clears. Wiping a half-finished interview with
 * no warning at all is how a patient who stepped aside for thirty seconds loses ten
 * minutes of answers — recoverable with the slip, but only if they know that.
 *
 * ── A known limitation, stated plainly ──────────────────────────────────────
 * [CHECK] Browsers throttle `setInterval` in a hidden tab, so a panel whose browser
 * is backgrounded could clear later than the configured timeout. On a device in kiosk
 * mode the tab is never hidden, which is the deployment we are targeting, and the
 * httpOnly session cookie still expires on the server's own clock regardless. We have
 * not measured the throttled case.
 */

import { useEffect, useState } from 'react'

import { useKiosk } from './kiosk'

/** How long the "are you still there?" panel is shown before the wipe. */
export const IDLE_WARNING_SECONDS = 20

const TICK_MS = 1000

/**
 * Presence, not motion. See the header — `pointermove` is excluded on purpose.
 */
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const

/**
 * Watch for abandonment. Mount once, in the kiosk layout.
 *
 * Returns the seconds left when inside the warning window, and `null` the rest of the
 * time — so the warning panel is rendered by the presence of a number rather than by a
 * second boolean that could disagree with it.
 *
 * The hook reads the store through `getState()` inside the interval rather than
 * subscribing to it. Subscribing to `lastActivity` would re-render this component on
 * every touch, and the point of the hook is to be invisible until it is not.
 */
export const useIdleReset = (): number | null => {
  const [warningSeconds, setWarningSeconds] = useState<number | null>(null)

  useEffect(() => {
    const store = useKiosk.getState()
    store.touch()

    const onActivity = (): void => {
      useKiosk.getState().touch()
    }

    for (const type of ACTIVITY_EVENTS) {
      window.addEventListener(type, onActivity, { passive: true, capture: true })
    }

    const tick = window.setInterval(() => {
      const state = useKiosk.getState()

      /**
       * Nothing to protect before the intake exists, and nothing to interrupt while a
       * request is in flight — a patient watching a spinner is present.
       */
      if (!state.hasSession || state.sessionSeconds === null || state.busy) {
        setWarningSeconds(null)
        return
      }

      const idleSeconds = Math.round((performance.now() - state.lastActivity) / 1000)
      const remaining = state.sessionSeconds - idleSeconds

      if (remaining <= 0) {
        setWarningSeconds(null)
        state.reset()
        return
      }

      setWarningSeconds(remaining <= IDLE_WARNING_SECONDS ? remaining : null)
    }, TICK_MS)

    return () => {
      window.clearInterval(tick)
      for (const type of ACTIVITY_EVENTS) {
        window.removeEventListener(type, onActivity, { capture: true })
      }
    }
  }, [])

  return warningSeconds
}

/**
 * Cancel the countdown from the warning panel's "I am still here" button.
 *
 * A plain `touch()` would do the same thing, and this exists so the call site reads as
 * what it means. The warning disappears on the next tick rather than immediately,
 * which is one second of a stale number on a screen that is about to be dismissed.
 */
export const stayAwake = (): void => {
  useKiosk.getState().touch()
}
