'use client'

/**
 * `prefers-reduced-motion` and `prefers-contrast`, as values React can branch on.
 *
 * ── Why a hook when globals.css already handles it ───────────────────────────
 * The CSS block in `globals.css` neutralises every CSS animation and transition
 * globally, which covers the DOM. It does nothing for the two things that are not
 * CSS: a `useFrame` loop inside a Three.js scene, and an `<audio>` autoplay. Those
 * have to ask, and this is where they ask.
 *
 * So the division is: CSS motion is handled by the media query and needs no code;
 * JavaScript motion is handled here. A component that animates in both ways only
 * needs this hook for the second half.
 *
 * ── `useSyncExternalStore`, not `useState` + `useEffect` ─────────────────────
 * A media query is an external store, which is exactly what this hook is for. The
 * effect-and-setState version renders once with a guess and then again with the
 * truth, and React 19's linter is right to reject it: on a kiosk the guess would be
 * a frame of motion in front of the one person who asked for none.
 *
 * The server snapshot is `true` — reduced. The server cannot read a media query, so
 * it has to assume, and this is the only direction of the assumption that cannot
 * hurt somebody. Everybody else pays a single still frame during hydration.
 *
 * ── It keeps listening ──────────────────────────────────────────────────────
 * Android and iOS both let the setting change while an app is open, and a kiosk
 * process runs for days. A one-shot read at mount would strand the panel in
 * whatever state the last patient left the OS in.
 */

import { useSyncExternalStore } from 'react'

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'
const CONTRAST_QUERIES = ['(prefers-contrast: more)', '(forced-colors: active)'] as const

const hasMatchMedia = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'

/**
 * Read the preference outside React — for a one-off decision at a call site that
 * is not a component, such as deciding whether to call `.play()` on an element.
 *
 * Returns `true` on the server and anywhere `matchMedia` is missing, matching the
 * pessimistic server snapshot below.
 */
export const prefersReducedMotion = (): boolean =>
  hasMatchMedia() ? window.matchMedia(REDUCED_MOTION_QUERY).matches : true

/**
 * Build the `useSyncExternalStore` triple for a set of media queries.
 *
 * Called at module scope, once per store, so the three functions are referentially
 * stable. Creating them inside the hook would resubscribe on every render, which
 * with a `MediaQueryList` means adding and removing a listener sixty times a second
 * while a scene is animating.
 */
const mediaStore = (queries: readonly string[], serverValue: boolean) => {
  const subscribe = (onChange: () => void): (() => void) => {
    if (!hasMatchMedia()) return () => {}
    const lists = queries.map((query) => window.matchMedia(query))
    for (const list of lists) list.addEventListener('change', onChange)
    return () => {
      for (const list of lists) list.removeEventListener('change', onChange)
    }
  }

  const getSnapshot = (): boolean =>
    hasMatchMedia() ? queries.some((query) => window.matchMedia(query).matches) : serverValue

  const getServerSnapshot = (): boolean => serverValue

  return { subscribe, getSnapshot, getServerSnapshot }
}

const reducedMotionStore = mediaStore([REDUCED_MOTION_QUERY], true)

/**
 * `prefers-contrast: more` and Windows/Android forced colours, read together.
 *
 * They mean the same thing for our purposes — the panel is being driven by somebody
 * who needs boundaries rather than tints — and a component that handled one and not
 * the other would be half-accessible in a way nobody notices until it is on a wall.
 *
 * The server assumption here is `false`, the opposite of reduced motion, and for the
 * same reason: guessing "high contrast" would render a heavier, borderer-everywhere
 * layout for every patient until hydration, which is a visible change for everybody
 * to protect a preference that changes nothing about safety.
 */
const highContrastStore = mediaStore(CONTRAST_QUERIES, false)

export const useReducedMotion = (): boolean =>
  useSyncExternalStore(
    reducedMotionStore.subscribe,
    reducedMotionStore.getSnapshot,
    reducedMotionStore.getServerSnapshot,
  )

export const useHighContrast = (): boolean =>
  useSyncExternalStore(
    highContrastStore.subscribe,
    highContrastStore.getSnapshot,
    highContrastStore.getServerSnapshot,
  )
