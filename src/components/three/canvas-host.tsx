'use client'

/**
 * The one place a `<Canvas>` is allowed to exist, and the only module that statically imports
 * the renderer.
 *
 * ── Why this is not part of `Stage` ─────────────────────────────────────────
 * It was, and that was a measured mistake. `Stage` runs on first paint on every kiosk screen,
 * and a static `import { Canvas } from '@react-three/fiber'` in it put three.js — 382KB
 * gzipped, 1.4MB parsed — into the same chunk as the welcome screen's text. On the hardware
 * this is written for, that is a second or more of parse time spent before the patient can
 * read "this is not a diagnosis", to render a background that most of those machines were
 * then going to decline anyway.
 *
 * Splitting it out means the cost is paid only by a browser that has already proved it can
 * draw: `Stage` probes WebGL, checks the motion preference, and *then* asks for this module.
 * A machine with no GPU, or a person with `prefers-reduced-motion`, never downloads a
 * renderer they will not use.
 *
 * ── `onFirstFrame`, and why the swap is on evidence rather than on load ──────
 * The obvious signal for "the canvas is up, hide the still" is the module having loaded, or
 * the component having mounted. Both are wrong in the same way: they report that the code
 * arrived, not that anything was drawn. A context that is created and then never paints — a
 * driver that accepted `getContext` and produces black, a tab that was backgrounded during
 * the load — would hide the still and leave an empty rectangle behind the text.
 *
 * So `FirstFrame` sits inside the `Suspense` boundary, after the scene, and reports the first
 * time the render loop actually runs. Until then `Stage` keeps the still on screen. If the
 * loop never runs — `frameloop="never"` on a hidden page, a scene still suspending — the
 * still simply stays, which is the correct outcome and needs no extra branch.
 *
 * ── The canvas is transparent and paints no background ───────────────────────
 * `gl={{ alpha: true }}` and no `<color attach="background">`. The page's `--background`
 * shows through, so the scene and the page can never disagree about the ground colour —
 * which they would, every time somebody re-measured a token, if the scene painted its own. It
 * also means the dark theme needs no work here at all: the ground changes, the geometry does
 * not.
 */

import { Canvas, useFrame } from '@react-three/fiber'
import { Suspense, useRef } from 'react'

import { AdaptiveQuality, DPR_CEILING } from './adaptive-quality'
import type { FrameLoop } from './frame-budget'
import { SCENES } from './registry'
import type { SceneKey } from './stills'

export type CanvasHostProps = {
  readonly sceneKey: SceneKey
  /** Decided by `frame-budget.ts`, not here. A scene never chooses its own frame rate. */
  readonly frameloop: FrameLoop
  /** The panel could not hold frame at `DPR_FLOOR`. `Stage` gives up on the canvas for good. */
  readonly onFallback: () => void
  /** The render loop has run at least once, so there is something on screen to see. */
  readonly onFirstFrame: () => void
}

/**
 * Reports the first executed frame, once, then does nothing.
 *
 * The `useRef` guard rather than local state: this runs inside the render loop, and a
 * `setState` per frame would put sixty React renders a second behind a patient's touch
 * handlers. `onFirstFrame` is the parent's `useCallback` and is idempotent on its side too,
 * so the guard is belt and braces rather than the only defence.
 */
const FirstFrame = ({ onFirstFrame }: { readonly onFirstFrame: () => void }) => {
  const reported = useRef(false)

  useFrame(() => {
    if (reported.current) return
    reported.current = true
    onFirstFrame()
  })

  return null
}

export const CanvasHost = ({
  sceneKey,
  frameloop,
  onFallback,
  onFirstFrame,
}: CanvasHostProps) => {
  const Scene = SCENES[sceneKey].scene

  return (
    <Canvas
      frameloop={frameloop}
      /**
       * `dpr` is the starting value only; `AdaptiveQuality` takes over via `setDpr` after the
       * first measurement window. Starting at the ceiling rather than at 1 so a capable panel
       * never shows a soft first frame that then sharpens.
       */
      dpr={DPR_CEILING}
      camera={{ position: [0, 0, 7], fov: 42 }}
      gl={{
        alpha: true,
        /**
         * `powerPreference: 'low-power'` asks a hybrid-graphics laptop to stay on the
         * integrated GPU. On a wall panel it changes nothing; on the reviewer's laptop it is
         * the difference between a decorative background and the discrete GPU spinning up its
         * fan for a screen of text.
         *
         * `antialias: false` because `AdaptiveQuality` owns image quality through resolution,
         * and MSAA is the one quality setting that cannot be changed after the context
         * exists — so leaving it on would hand a fixed cost to the weakest panels, which are
         * exactly the ones the adaptive path is for.
         */
        antialias: false,
        powerPreference: 'low-power',
        preserveDrawingBuffer: false,
        stencil: false,
        depth: true,
      }}
      /**
       * No tone mapping. See `Facet` in `scenes.tsx`: the palette was measured as sRGB and
       * ACES filmic would mean the colour on the panel is not the colour that was measured
       * against the text in front of it.
       */
      flat
      /** The canvas fills the stage; the stage is what positions it. */
      className="h-full w-full"
    >
      <Suspense fallback={null}>
        <AdaptiveQuality onFallback={onFallback} />
        <Scene />
        <FirstFrame onFirstFrame={onFirstFrame} />
      </Suspense>
    </Canvas>
  )
}

/**
 * Default export as well as named. `next/dynamic` can resolve a named export through a
 * `.then()`, but the default keeps the loader in `Stage` a bare `import()` — which is what
 * Turbopack matches against to preload the chunk, and the docs are explicit that the path
 * must be a literal inside the `dynamic()` call for that to work.
 */
export default CanvasHost
