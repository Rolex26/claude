'use client'

/**
 * The scene vocabulary, and the still for every member of it — with no path to WebGL.
 *
 * ── Why this is a separate module from `registry.ts` ─────────────────────────
 * This split is not organisational tidiness. It is the difference between three.js being in
 * the chunk that renders the welcome screen and three.js being in a chunk of its own.
 *
 * `Stage` needs two things before it knows whether a canvas is even possible: which scene a
 * screen wants, and the still to draw in the meantime. Both of those used to live in
 * `registry.ts` alongside the scenes — so importing `Stage` imported the registry, which
 * imported `scenes.tsx`, which imported `@react-three/fiber`, and 382KB of gzipped WebGL
 * landed in the critical path of a kiosk that had not yet decided whether it could draw.
 * Every other decision in this directory exists to keep a decorative background off that
 * path (procedural geometry so nothing is fetched, inline SVG so the fallback needs no
 * request, a pessimistic server snapshot so no canvas is streamed). Shipping the renderer
 * eagerly undid all of it one level down, at the bundler.
 *
 * So the rule this module enforces by construction: **nothing reachable from `Stage`'s
 * static imports may touch three.** The keys, the screen mapping and the stills live here;
 * the scenes and their pairing live in `registry.ts`, which only `canvas-host.tsx` imports,
 * and `canvas-host.tsx` is only ever reached through `next/dynamic`.
 *
 * ── The keys are the screens' own `screenKey` values ────────────────────────
 * Not a new vocabulary. `KioskScreen` already takes a `screenKey` to drive focus movement,
 * and reusing those exact strings means the scene for a screen is looked up with the value
 * the screen already has, rather than through a mapping that can disagree.
 *
 * §5: named for the moment in the visit, never for a clinical procedure. No scene is called
 * after Nadi Pariksha or any other Ayurvedic diagnostic method. Scene keys are not user
 * visible, which is exactly why they need a test rather than a review —
 * `tests/unit/three-registry.test.ts` asserts the key set against a literal list.
 */

import {
  ConsentStill,
  DocumentsStill,
  DoneStill,
  IdentityStill,
  InterviewStill,
  ResumeStill,
  ReviewStill,
  WelcomeStill,
  type SceneFallbackProps,
} from './fallbacks'

/**
 * The eight, as a tuple, so `SceneKey` is derived from the list rather than declared beside
 * it. One place to add a ninth, and both `STILLS` here and `SCENE_COMPONENTS` in
 * `registry.ts` become type errors until it is given both halves.
 */
export const SCENE_KEYS = [
  'welcome',
  'resume',
  'consent',
  'identity',
  'interview',
  'documents',
  'review',
  'done',
] as const

export type SceneKey = (typeof SCENE_KEYS)[number]

/** Plain SVG, no canvas, no request — see `fallbacks.tsx`. */
export type StillComponent = (props: SceneFallbackProps) => React.ReactNode

export const STILLS: Readonly<Record<SceneKey, StillComponent>> = {
  welcome: WelcomeStill,
  resume: ResumeStill,
  consent: ConsentStill,
  identity: IdentityStill,
  interview: InterviewStill,
  documents: DocumentsStill,
  review: ReviewStill,
  done: DoneStill,
}

/**
 * Every `screenKey` the kiosk flow actually renders, mapped to a scene.
 *
 * Kept separate from the scene tables rather than folded into them because the relationship
 * is many-to-one: two interview screens share one scene, and a future screen may reuse an
 * existing one. Collapsing them would mean duplicating a scene entry to express that, and
 * duplicated entries are how the two copies drift.
 *
 * `interview-loading` and `interview-complete` are two `screenKey` values because focus must
 * move between them, but they are one moment as far as the background is concerned — and
 * swapping the scene under a patient who has just finished the last question would draw the
 * eye at the exact wrong time.
 */
export const SCREEN_SCENES: Readonly<Record<string, SceneKey>> = {
  welcome: 'welcome',
  resume: 'resume',
  consent: 'consent',
  identity: 'identity',
  'interview-loading': 'interview',
  'interview-complete': 'interview',
  documents: 'documents',
  review: 'review',
  done: 'done',
}

/**
 * The scene for a screen, or `null` for "this screen has no background".
 *
 * `null` rather than a default scene. A screen that was added without being considered here
 * should render nothing — a plain background is correct and invisible, whereas silently
 * inheriting the welcome scene would put a horizon behind a screen it was not composed for.
 */
export const sceneForScreen = (screenKey: string): SceneKey | null =>
  SCREEN_SCENES[screenKey] ?? null
