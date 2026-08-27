'use client'

/**
 * The decision about whether a screen gets a background, and the still it shows until it does.
 *
 * Everything protective in this directory converges here: the capability probe decides whether
 * a canvas is possible, the motion preference decides whether it is wanted, the frame budget
 * decides whether it may spend a frame right now, `AdaptiveQuality` decides how many pixels it
 * gets, `SceneGuard` catches it when it fails anyway, and the still image is what all of those
 * failures resolve to. A screen that wants a background asks for one by name and gets every
 * one of those guarantees without knowing they exist.
 *
 * ── This file must never statically import three ─────────────────────────────
 * `Stage` renders on first paint on every kiosk screen, so anything it imports is in the
 * critical path. The renderer is behind `next/dynamic`, and the still, the keys and the screen
 * mapping come from `stills.ts`, which has no path to `@react-three/fiber`. That is the whole
 * reason `stills.ts` and `registry.ts` are two modules, and
 * `tests/unit/three-registry.test.ts` scans this file's imports to keep it true — because the
 * regression is invisible: adding `import { SCENES } from './registry'` to reach a still would
 * work perfectly and quietly restore 382KB to the first paint.
 *
 * ── Three states, one still ─────────────────────────────────────────────────
 * `pending` — a canvas is wanted and mounted, and has not drawn yet. The still is on screen.
 * `drawing` — the render loop has run; the still is gone. This is the only state in which it
 * is honest to say a scene is visible, which is why the swap is driven by `onFirstFrame` from
 * inside the loop rather than by the module having loaded.
 * `given-up` — the resolution floor could not hold frame, or the scene threw. The canvas is
 * unmounted and not retried, for the same reason `SceneGuard` does not retry: the failures
 * that get here recur, and a scene re-mounting into the same failure every few seconds turns
 * one invisible problem into a flickering panel in front of a patient.
 *
 * Exactly one still element exists at a time and `Stage` owns it. `SceneGuard` reports a
 * failure upward rather than rendering its own fallback, so there is no arrangement in which
 * two stills stack and double the drape's opacity.
 *
 * ── It is behind the content, and it cannot be touched ──────────────────────
 * `absolute inset-0`, `-z-10`, `pointer-events-none`, `aria-hidden`. Four attributes, and
 * every one of them is load-bearing on a kiosk:
 *
 * `pointer-events-none` — a full-bleed element that swallows taps is indistinguishable from a
 * frozen panel to the person tapping it. This is the single worst bug a decorative background
 * can cause, and it is one attribute away at all times.
 *
 * `aria-hidden` — the canvas has no accessible content, and a screen reader announcing
 * "graphic" before the consent question puts noise in front of the only thing that matters.
 *
 * `-z-10` with the content unstacked — the scene sits behind text that must hold 7:1 contrast.
 * The stage renders at low opacity for the same reason: the palette was measured against the
 * flat background, and geometry drifting across it must not move the effective contrast of
 * what is on top.
 */

import dynamic from 'next/dynamic'
import { useCallback, useState } from 'react'

import { useReducedMotion } from '@/lib/a11y/motion'
import { cn } from '@/lib/utils'

import { useWebglSupport } from './capability'
import { useFrameLoop } from './frame-budget'
import { SceneGuard } from './scene-guard'
import { STILLS, sceneForScreen } from './stills'

/**
 * `ssr: false` because the server has no WebGL and `useWebglSupport` reports `'unsupported'`
 * there on purpose. Prerendering the canvas would stream markup for a renderer the browser may
 * decline, and the still is what belongs in the HTML.
 *
 * Declared at module scope, with a literal path, because that is the only form Turbopack can
 * match to a chunk in order to preload it — the lazy-loading guide is explicit that a template
 * string or a call inside render defeats it.
 */
const SceneCanvas = dynamic(() => import('./canvas-host'), { ssr: false })

/** What is actually on screen. Written to the DOM so the e2e suite can assert it. */
export type SceneMode = 'still' | 'loading' | 'canvas'

type StageState = 'pending' | 'drawing' | 'given-up'

export type StageProps = {
  /**
   * The screen's own `screenKey`. Looked up in the registry; an unknown value renders nothing
   * at all rather than a default scene, so a new screen has no background until somebody
   * composes one for it.
   */
  readonly screenKey: string
  /**
   * Force the still. The interview screen passes `true` while audio is recording: a GPU
   * competing with the audio thread on a low-end panel drops samples, and a dropped sample is
   * a word the patient has to say twice.
   */
  readonly paused?: boolean
  readonly className?: string
}

/**
 * How much of the scene is actually visible.
 *
 * Low, and not a design preference. The kiosk's text pairs are measured at 7:1 against a flat
 * `--background`; geometry moving behind them changes the local luminance under the text, and
 * at full opacity a drifting facet can take a 7:1 pair below 4.5:1 for a second or two as it
 * passes. At 0.55 the worst case is within the measurement's headroom. `tests/e2e` asserts
 * contrast with the scene running, not just on a flat page.
 */
const SCENE_OPACITY = 'opacity-55'

export const Stage = ({ screenKey, paused = false, className }: StageProps) => {
  const sceneKey = sceneForScreen(screenKey)
  const support = useWebglSupport()
  const reducedMotion = useReducedMotion()
  const frameloop = useFrameLoop(paused)

  const [state, setState] = useState<StageState>('pending')

  /**
   * One-way. `given-up` is reached from either the resolution floor or a thrown scene, and
   * nothing moves out of it — `onFirstFrame` advances only from `pending`, so a late frame
   * from a canvas that is already being unmounted cannot resurrect it.
   */
  const giveUp = useCallback(() => {
    setState('given-up')
  }, [])

  const onFirstFrame = useCallback(() => {
    setState((current) => (current === 'pending' ? 'drawing' : current))
  }, [])

  if (sceneKey === null) return null

  const Still = STILLS[sceneKey]

  const wanted = support === 'supported' && !reducedMotion
  const mounted = wanted && state !== 'given-up'
  const mode: SceneMode = state === 'drawing' ? 'canvas' : mounted ? 'loading' : 'still'

  return (
    <div
      aria-hidden="true"
      data-scene={sceneKey}
      data-scene-mode={mode}
      className={cn(
        'pointer-events-none absolute inset-0 -z-10 overflow-hidden',
        SCENE_OPACITY,
        className,
      )}
    >
      {mode === 'canvas' ? null : <Still />}
      {mounted ? (
        <SceneGuard sceneKey={sceneKey} onFailure={giveUp}>
          <SceneCanvas
            sceneKey={sceneKey}
            frameloop={frameloop}
            onFallback={giveUp}
            onFirstFrame={onFirstFrame}
          />
        </SceneGuard>
      ) : null}
    </div>
  )
}
