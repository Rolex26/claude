'use client'

/**
 * When a scene is allowed to spend a frame.
 *
 * ── The problem this solves is thermal, not visual ───────────────────────────
 * A waiting-room panel is switched on Monday morning and not touched again until the
 * clinic closes on Saturday. Every other consumer of `@react-three/fiber` runs in a tab
 * somebody closes. We run for a hundred and twenty hours, and a canvas that renders 60
 * frames a second for that long on a fanless wall-mounted panel is not a performance
 * question — it is a device that throttles by Wednesday, and a device that throttles is
 * a device where the "next" button takes 400ms to respond to a 62-year-old's finger.
 *
 * So the default is not "render continuously". The default is "render when there is a
 * reason", and this module owns the list of reasons.
 *
 * ── The three gates ─────────────────────────────────────────────────────────
 * `document.visibilityState` — the panel's browser is backgrounded, or the screen
 * blanked. Nobody is looking. This one is not an optimisation: browsers already throttle
 * `requestAnimationFrame` in a hidden tab, but they do not stop it, and fiber's default
 * loop keeps submitting draw calls that composite to nothing.
 *
 * Idle — nobody has touched the panel for a while. The kiosk already tracks this to clear
 * a patient's session (`store/idle.ts`), and the same signal means the scene can stop:
 * an empty waiting room does not need an animated background, and a still frame is what
 * the next patient walks up to anyway.
 *
 * Reduced motion — handled upstream by `SceneGuard`, which renders the fallback instead of
 * a canvas. It is named here only to say where it lives, because the obvious place to
 * look for it is this file.
 *
 * ── Why `frameloop` rather than a flag the scenes check ─────────────────────
 * Fiber takes `frameloop="always" | "demand" | "never"` on the `<Canvas>`. Setting it to
 * `'never'` stops the loop at the source: no `useFrame` callback runs, no draw call is
 * submitted, and the last rendered frame stays on screen. A boolean that each scene
 * checked inside its own `useFrame` would still pay the loop, the callback dispatch and
 * the render — it would freeze the animation and keep the power draw, which is the one
 * combination with no upside.
 *
 * `'demand'` is the interesting third value and it is what this returns when the scene is
 * paused but present: fiber renders exactly once per `invalidate()`, so a resize or a
 * theme change still repaints a paused scene rather than leaving a stale frame at the
 * wrong aspect ratio.
 */

import { useEffect, useState, useSyncExternalStore } from 'react'

export type FrameLoop = 'always' | 'demand' | 'never'

/**
 * How long without a touch before a scene stops animating.
 *
 * Shorter than `IDLE_WARNING_SECONDS` (20s) on purpose, and the two are not related. The
 * idle warning is about a patient's data — it fires late because clearing somebody's
 * answers early is worse than holding them. This is about a fan, so it fires early: the
 * cost of being wrong is that a scene resumes animating a quarter-second after a finger
 * lands, which nobody perceives, and the saving is most of a working day of frames.
 */
export const SCENE_IDLE_MS = 8_000

const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel'] as const

/**
 * `document.visibilityState`, as an external store.
 *
 * Module scope so the three functions are referentially stable — see the same note in
 * `lib/a11y/motion.ts`. Recreating them per render would add and remove a listener on
 * every frame of a scene that is animating, which is the shape of a leak.
 */
const subscribeVisibility = (onChange: () => void): (() => void) => {
  if (typeof document === 'undefined') return () => {}
  document.addEventListener('visibilitychange', onChange)
  return () => {
    document.removeEventListener('visibilitychange', onChange)
  }
}

const visibleSnapshot = (): boolean =>
  typeof document === 'undefined' ? false : document.visibilityState === 'visible'

const visibleOnServer = (): boolean => false

export const usePageVisible = (): boolean =>
  useSyncExternalStore(subscribeVisibility, visibleSnapshot, visibleOnServer)

/**
 * True while somebody has touched the panel recently.
 *
 * ── Why this is an effect and a `useState`, when the rest of the file is not ─
 * The other signals in this module are external stores because they are *reads* of
 * browser state that changes on its own. This one is a timer we own: the value is a
 * function of when the last event arrived, and there is no object to subscribe to. An
 * external store would have to keep the timestamp in a module-scope variable shared by
 * every mounted scene, which is worse, not better — two canvases on one page would race
 * on the same timeout handle.
 *
 * The listeners are `passive` and on `window` with `capture`, so they see the event even
 * when a child calls `stopPropagation` — the kiosk's option lists do exactly that, and a
 * scene that stopped animating because the patient was successfully answering questions
 * would be a memorable bug.
 *
 * `pointermove` is in the list and is the reason for the `active` guard: on a laptop it
 * fires continuously, and resetting a timeout thousands of times a second is measurably
 * worse than the frames it saves. Once active, movement is ignored until the timer has
 * actually lapsed.
 */
export const useRecentActivity = (idleMs: number = SCENE_IDLE_MS): boolean => {
  const [active, setActive] = useState(true)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined

    const sleep = () => {
      setActive(false)
    }

    const wake = () => {
      setActive(true)
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(sleep, idleMs)
    }

    wake()

    const onActivity = () => {
      /**
       * Re-arm only when the panel had gone quiet, or on a discrete event. A stream of
       * `pointermove` while already awake is dropped: the timer is already running and
       * restarting it per pixel of mouse travel buys nothing.
       */
      if (!active) wake()
    }

    for (const name of ACTIVITY_EVENTS) {
      window.addEventListener(name, onActivity, { passive: true, capture: true })
    }

    return () => {
      if (timer !== undefined) clearTimeout(timer)
      for (const name of ACTIVITY_EVENTS) {
        window.removeEventListener(name, onActivity, { capture: true })
      }
    }
  }, [active, idleMs])

  return active
}

/**
 * The value to hand `<Canvas frameloop={…}>`.
 *
 * `'never'` when the page is hidden, because a frame nobody can see is pure cost.
 * `'demand'` when the panel is merely idle, so the scene holds its last frame but still
 * repaints on a resize. `'always'` only while somebody is actually there.
 *
 * `paused` lets a caller force the still state for a reason of its own — the interview
 * screen passes `true` while a recording is in flight, because a GPU competing with the
 * audio thread on a low-end panel drops samples, and a dropped sample is a word the
 * patient has to say twice.
 */
export const useFrameLoop = (paused = false): FrameLoop => {
  const visible = usePageVisible()
  const recent = useRecentActivity()

  if (!visible) return 'never'
  if (paused || !recent) return 'demand'
  return 'always'
}
