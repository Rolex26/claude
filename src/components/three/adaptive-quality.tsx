'use client'

/**
 * Trade resolution for frame rate, continuously, without ever trading away the content.
 *
 * ── The machine this is written for ─────────────────────────────────────────
 * MediKiosk is deployed on whatever the hospital already owns. That means the target is
 * not a range of good GPUs — it is a distribution with a long left tail: an Intel iGPU
 * from 2014, a thin client rendering through llvmpipe in software, a panel whose driver
 * the IT department pinned three years ago. `capability.ts` deliberately accepts a
 * software context rather than refusing it, and this component is the other half of that
 * decision. Accepting the slow context is only honest if something then makes it usable.
 *
 * ── Why device-class detection is not used ──────────────────────────────────
 * The obvious approach is to read `navigator.hardwareConcurrency`, or the GPU string out
 * of `WEBGL_debug_renderer_info`, and pick a quality tier. It is the wrong approach twice
 * over. The renderer string is deliberately frozen or spoofed by most browsers now for
 * fingerprinting reasons, so the input is unreliable. And even where it is honest, it
 * predicts the wrong thing: a fast GPU shared with a video call in the next tab is slower
 * than a weak one that is idle, and a panel that has thermally throttled after four hours
 * reports the same hardware it did when it was cold.
 *
 * So nothing is predicted. The frame rate is measured, and the resolution follows it.
 * drei's `PerformanceMonitor` does the measuring — it keeps a rolling average against the
 * display's actual refresh rate rather than a hardcoded 60, which matters because a 1080p
 * panel at 50Hz is common in this market and a 60fps target on it reads as a permanent
 * failure.
 *
 * ── What is scaled, and what is untouchable ─────────────────────────────────
 * Device pixel ratio, and nothing else. DPR is the right dial because its cost is
 * quadratic and its perceptual cost is close to nil on a background: a decorative scene
 * at 0.6× resolution behind text that is still rendered by the DOM at full sharpness is
 * indistinguishable from the same scene at 1×, at the distance a patient stands from a
 * wall panel.
 *
 * The floor is not zero. `DPR_FLOOR` is 0.5, and below it the scene stops being a scene:
 * edges alias into visible stair-steps, which draws the eye to the background — the exact
 * opposite of what a background is for. A panel that cannot hold frame at 0.5× is a panel
 * that should not be running a scene at all, so `onFallback` gives up and tells the caller
 * to render the still image instead. Degrading forever is how a decorative feature ends up
 * making a clinical tool feel broken.
 *
 * Geometry, materials and lighting are NOT scaled. Every scene in `scenes/` is authored to
 * one budget, stated in its own header, so that "does this run" has a single answer per
 * scene rather than an answer per quality tier — and so that a scene cannot be reviewed at
 * high quality and shipped looking different on the hardware it will actually meet.
 */

import { PerformanceMonitor } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { useCallback, useEffect, useState } from 'react'

/**
 * The resolution band.
 *
 * The ceiling is 1.5 rather than the panel's native ratio: a 1080×1920 kiosk panel is
 * typically DPR 1, and the retina laptops that report 2 or 3 are reviewers' machines, not
 * the deployment. Rendering a decorative background at 3× on a MacBook to look identical
 * to a kiosk at 1× spends four times the fill rate for nothing.
 */
export const DPR_CEILING = 1.5
export const DPR_FLOOR = 0.5

/**
 * How far each step moves. Coarse enough that a struggling panel reaches the floor in
 * three steps rather than crawling there over a minute, fine enough that the change is
 * not visible as a jump while somebody is watching.
 */
const DPR_STEP = 0.25

const clampDpr = (value: number): number =>
  Math.min(DPR_CEILING, Math.max(DPR_FLOOR, Number(value.toFixed(3))))

export type AdaptiveQualityProps = {
  /**
   * Called when the panel could not hold frame even at `DPR_FLOOR`. The caller's job is
   * to unmount the canvas and render the still fallback — see `SceneGuard`.
   */
  readonly onFallback?: (() => void) | undefined
  /** Reports each resolution change, so a scene can log or a test can assert. */
  readonly onDpr?: ((dpr: number) => void) | undefined
}

/**
 * Writes the chosen resolution onto the renderer.
 *
 * A separate component so it re-renders on `dpr` alone; calling `setDpr` from `useThree`
 * directly inside `AdaptiveQuality` would run it on every performance callback, including
 * the ones that changed nothing.
 */
const AdaptiveDprSink = ({ dpr }: { readonly dpr: number }) => {
  const setDpr = useThree((state) => state.setDpr)

  useEffect(() => {
    setDpr(dpr)
  }, [dpr, setDpr])

  return null
}

/**
 * Sits inside a `<Canvas>` and adjusts its resolution.
 *
 * Renders nothing. It is a component rather than a hook because `PerformanceMonitor` is
 * one, and because the thing it governs — the canvas — is its parent rather than its
 * caller.
 *
 * `flipflops` is drei's count of how many times the average has crossed the threshold in
 * both directions. A panel sitting exactly at the boundary oscillates, and oscillating
 * resolution is more noticeable than either endpoint; three crossings is drei's own
 * suggested point to stop adjusting and accept the current value.
 */
export const AdaptiveQuality = ({ onFallback, onDpr }: AdaptiveQualityProps) => {
  const [dpr, setDpr] = useState(DPR_CEILING)

  const apply = useCallback(
    (next: number) => {
      const clamped = clampDpr(next)
      setDpr((current) => {
        if (current === clamped) return current
        onDpr?.(clamped)
        return clamped
      })
      return clamped
    },
    [onDpr],
  )

  const onIncline = useCallback(() => {
    apply(dpr + DPR_STEP)
  }, [apply, dpr])

  const onDecline = useCallback(() => {
    const next = apply(dpr - DPR_STEP)
    /**
     * Already at the floor and still declining. Not "try harder" — give up. The equality
     * test is against the clamped value so a request for 0.25 that clamped to 0.5 counts
     * as having hit the floor, rather than silently succeeding forever.
     */
    if (next === DPR_FLOOR && dpr === DPR_FLOOR) onFallback?.()
  }, [apply, dpr, onFallback])

  /**
   * drei types `onFallback` as required, so it is always passed and the optionality lives
   * on our side. Wrapping rather than forwarding `onFallback` directly also keeps the
   * identity stable across renders where the prop is `undefined`.
   */
  const onMonitorFallback = useCallback(() => {
    onFallback?.()
  }, [onFallback])

  return (
    <PerformanceMonitor
      /**
       * Give the panel two seconds before believing anything. The first frames of a scene
       * include shader compilation and texture upload, which on a slow driver take long
       * enough to look like a 5fps panel — and dropping to the floor during the load of a
       * scene that would have run fine at full resolution is the classic version of this
       * bug.
       */
      ms={2_000}
      iterations={5}
      /**
       * `factor` starts mid-band so the first correction is a step rather than a jump from
       * one extreme. `step` is drei's own smoothing on its internal factor and is
       * unrelated to `DPR_STEP` above.
       */
      factor={0.5}
      step={0.1}
      flipflops={3}
      onIncline={onIncline}
      onDecline={onDecline}
      onFallback={onMonitorFallback}
    >
      <AdaptiveDprSink dpr={dpr} />
    </PerformanceMonitor>
  )
}
