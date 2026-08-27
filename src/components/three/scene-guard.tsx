'use client'

/**
 * The promise that a background can never break the foreground.
 *
 * ── What this is defending against ──────────────────────────────────────────
 * A patient is on question six of nine. The GPU driver on the panel resets — which happens,
 * on the hardware this runs on, without anybody doing anything wrong. Without a boundary,
 * the throw from inside the render loop propagates up through the React tree and unmounts
 * the kiosk flow, and the patient loses six answers to a decorative sphere.
 *
 * That is the whole reason this component exists, and it is why the boundary is here rather
 * than at the app root. A root-level boundary would catch the same throw and still have
 * replaced the interview with an error screen. The boundary has to be *inside* the scene and
 * *outside* nothing else, so that the only thing it can take down is the thing that was
 * decorative to begin with.
 *
 * ── Why a class component, in a codebase with none ──────────────────────────
 * `componentDidCatch` has no hook equivalent. React 19 still has no `useErrorBoundary`, and
 * `react-error-boundary` is a dependency that would be carried for one class. This is the
 * documented exception and the only class in `src/`.
 *
 * ── Recovery is deliberately not attempted ──────────────────────────────────
 * Once a scene has thrown, this stops rendering it and never tries again for the life of the
 * mount. A retry is the tempting thing to write and it is wrong here: the failures that reach
 * this boundary are context loss and out-of-memory, both of which recur, and a scene that
 * re-mounts into the same failure every few seconds turns one invisible problem into a
 * flickering panel in front of a patient. Failing once and staying failed is the behaviour
 * that respects the person standing there.
 *
 * ── Why it renders nothing rather than the still ─────────────────────────────
 * The obvious design is for the boundary to swap in the fallback image itself, and it was
 * written that way first. The problem is that `Stage` also shows the still — while the
 * renderer's chunk is loading, when WebGL is absent, when the motion preference says no — so
 * two components would each believe they owned it, and the arrangement where both render puts
 * two translucent stills on top of each other and doubles the drape's opacity. Since one of
 * them has to own it, it should be the one that already tracks all three of the other reasons.
 *
 * So this reports the failure through `onFailure` and renders nothing. `Stage` moves to
 * `given-up`, unmounts the canvas — which releases the WebGL context rather than leaving a
 * dead one attached — and shows the single still it was already responsible for.
 *
 * ── Three ways to reach the still, and they are all the same code path ──────
 * No WebGL (`capability.ts`), reduced motion (`lib/a11y/motion.ts`), or a scene that threw.
 * All three converge on one branch in `Stage`. Keeping them on one path is what makes the still
 * testable: it is not an error state, it is the normal state of this component on most of the
 * hardware and for some of the people who will meet it.
 */

import { Component, type ErrorInfo, type ReactNode } from 'react'

export type SceneGuardProps = {
  /** The canvas. Rendered until it throws, then never again. */
  readonly children: ReactNode
  /** Which scene this is, for the log line. Never patient data. */
  readonly sceneKey: string
  /**
   * Told that the canvas is finished. `Stage` uses this to unmount it and show the still.
   *
   * Called from `componentDidCatch` rather than `getDerivedStateFromError`, because the latter
   * runs during render and must stay pure — a parent `setState` from there is the kind of thing
   * that works until React changes how it batches.
   */
  readonly onFailure: () => void
}

type SceneGuardState = {
  readonly failed: boolean
}

export class SceneGuard extends Component<SceneGuardProps, SceneGuardState> {
  override state: SceneGuardState = { failed: false }

  static getDerivedStateFromError(): SceneGuardState {
    return { failed: true }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    /**
     * `console.warn`, and NOT `@/lib/logger`.
     *
     * This is a client component and the app logger is server-only: it imports
     * `lib/redact`, which imports `lib/env`, which reads `process.env` and throws on
     * purpose the moment it is evaluated in a browser. Importing it here shipped that
     * throw into the kiosk bundle, where it ran at module-evaluation time — before this
     * boundary or any other could catch it — and turned every screen into the error page
     * in `app/kiosk/error.tsx`. `tests/unit/client-boundary.test.ts` walks the import
     * graph of every `'use client'` module so that cannot come back.
     *
     * There is no browser log pipeline to send this to instead, and inventing one for a
     * decorative failure would be a worse trade: a `POST` per GPU reset, on a panel whose
     * GPU is resetting. The console is where a technician standing at the kiosk with
     * devtools open will look, and this line is written for them.
     *
     * `warn`, not `error`. Nothing clinical has failed and nobody needs to be paged: the
     * patient is still answering questions and the still is on screen. Logging this at
     * error level would train whoever watches the logs to ignore the level that means a
     * real problem.
     *
     * §8: no PHI in any log line. A scene has no access to patient data, so there is none
     * to leak here — but the fields are still named explicitly rather than spreading the
     * error object, because `componentStack` is the only part of `info` that is safe and
     * useful and a future React could add more to it. Nothing redacts a browser console,
     * so being deliberate about the fields matters more here than it does on the server.
     */
    console.warn('a decorative scene failed and was replaced by its still image', {
      module: 'three',
      sceneKey: this.props.sceneKey,
      reason: error.message,
      componentStack: info.componentStack ?? undefined,
      consequence: 'the background is a static image; the kiosk flow is unaffected',
    })

    this.props.onFailure()
  }

  override render(): ReactNode {
    /**
     * The local stop. `onFailure` should already have caused the parent to unmount this
     * subtree, but the boundary must not depend on the parent having acted — if it did, a
     * caller that mishandled the callback would keep re-rendering the component that threw.
     */
    if (this.state.failed) return null
    return this.props.children
  }
}
