'use client'

/**
 * Can this panel run a scene at all, and should it?
 *
 * Two separate questions, and conflating them is the bug this module exists to prevent.
 * "Can" is about the hardware: a browser with WebGL disabled by policy, a VM with no GPU,
 * a kiosk locked down by an IT department that switched off hardware acceleration. "Should"
 * is about the person: somebody who set `prefers-reduced-motion` has told us not to, on
 * hardware that would cope fine.
 *
 * Both answers land in the same place — render the still fallback — but they must be asked
 * independently, because the first is a capability we probe once per page and the second is
 * a preference that can change while the panel is running.
 *
 * ── The probe creates exactly one context, once ──────────────────────────────
 * A WebGL context is a scarce resource: browsers cap the number alive per page (16 in
 * Chrome) and evict the oldest, which on a kiosk that has rendered eight scenes means the
 * welcome screen's context is quietly killed to make room for the review screen's. So the
 * probe caches its answer at module scope and releases the context it opened immediately
 * via `WEBGL_lose_context`. Calling `probeWebgl()` a hundred times costs one context, once.
 *
 * `loseContext()` rather than just dropping the reference: garbage collection is not
 * prompt, and a context waiting to be collected still counts against the cap.
 *
 * ── Why not `@react-three/fiber`'s own detection ─────────────────────────────
 * Fiber will throw from inside the `<Canvas>` when it cannot get a context, which is a
 * perfectly good signal — `SceneGuard` catches it. But it arrives *after* React has
 * committed a canvas element and started a render loop, which on the machines that fail
 * this probe is several hundred milliseconds of blank rectangle where the fallback should
 * be. Probing first means the failure case never renders a canvas at all, and the boundary
 * is there for the failures a probe cannot predict: a driver crash mid-session, an OOM on
 * the ninth scene.
 */

import { useSyncExternalStore } from 'react'

export type WebglSupport = 'unknown' | 'supported' | 'unsupported'

/**
 * Cached across every call and every component. `unknown` until something asks.
 */
let cached: WebglSupport = 'unknown'

/**
 * Ask the browser for a context, then hand it straight back.
 *
 * Returns `'unsupported'` on the server, where there is no document — the same answer as
 * a machine with no GPU, and the correct one: the server renders the fallback, and if the
 * client turns out to be capable it upgrades after hydration. The reverse default would
 * stream a canvas to a browser that cannot draw in it.
 */
export const probeWebgl = (): WebglSupport => {
  if (cached !== 'unknown') return cached
  if (typeof document === 'undefined') return 'unsupported'

  try {
    const canvas = document.createElement('canvas')
    /**
     * `failIfMajorPerformanceCaveat` is deliberately NOT set. It makes the browser refuse
     * a software-rendered context, and a hospital VM with llvmpipe is exactly the machine
     * this project has to run on. Software rendering is slow, not broken — that is
     * `AdaptiveQuality`'s problem to solve, by dropping resolution until it holds frame,
     * and it cannot solve it if the probe refused the context outright.
     */
    const context =
      canvas.getContext('webgl2') ??
      canvas.getContext('webgl') ??
      canvas.getContext('experimental-webgl')

    if (context === null) {
      cached = 'unsupported'
      return cached
    }

    if ('getExtension' in context) {
      const lose = context.getExtension('WEBGL_lose_context')
      lose?.loseContext()
    }

    cached = 'supported'
    return cached
  } catch {
    /**
     * `getContext` throws rather than returning null on some locked-down builds and in
     * jsdom. A throw is an answer, and the answer is no.
     */
    cached = 'unsupported'
    return cached
  }
}

/**
 * The probe as a hook, so a component can branch on it without an effect.
 *
 * `subscribe` returns a no-op teardown and never calls `onChange`: hardware capability
 * does not change while the page is open, so there is nothing to subscribe to. The
 * external-store shape is still the right one — it is what lets the server and the client
 * disagree about the answer without React treating the difference as a hydration error.
 */
const subscribeNever = (): (() => void) => () => {}

const getSnapshot = (): WebglSupport => probeWebgl()

const getServerSnapshot = (): WebglSupport => 'unsupported'

export const useWebglSupport = (): WebglSupport =>
  useSyncExternalStore(subscribeNever, getSnapshot, getServerSnapshot)

/**
 * Reset the cache. Exists for the test suite, which needs to probe a stubbed
 * `document.createElement` more than once, and is harmless in production because nothing
 * calls it.
 */
export const resetWebglProbe = (): void => {
  cached = 'unknown'
}
