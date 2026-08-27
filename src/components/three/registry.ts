'use client'

/**
 * Which scene belongs to which screen, and which still stands in for it.
 *
 * ── One table, so a pair can never go missing ────────────────────────────────
 * The failure this file prevents is a scene with no fallback. It is the failure that would
 * hurt most and show least: everything looks right on the developer's machine, and the one
 * screen whose still was forgotten renders an empty rectangle on the hospital VM with no
 * GPU — which, being a *background*, nobody notices in review because the text is all still
 * there.
 *
 * The pairing is built by key rather than written out, which makes two mistakes
 * unrepresentable instead of merely tested. A missing half is a type error, because both
 * source records are `Record<SceneKey, …>` and `SceneKey` is derived from `SCENE_KEYS`. And a
 * *mismatched* half — the welcome scene wired to the resume still, which the hand-written
 * table allowed and which no type could catch — cannot be expressed at all, because neither
 * half is ever named at the pairing site.
 *
 * ── This module imports three; `Stage` must not import this module ───────────
 * Importing anything from here pulls `scenes.tsx`, and `scenes.tsx` pulls
 * `@react-three/fiber`. That is correct and intended for `canvas-host.tsx`, which is loaded
 * through `next/dynamic` and is where the renderer belongs. It is wrong for anything on the
 * first-paint path. The three-free half — keys, screen mapping, stills — is in `stills.ts`,
 * and the reasoning is written up there.
 */

import {
  ConsentScene,
  DocumentsScene,
  DoneScene,
  IdentityScene,
  InterviewScene,
  ResumeScene,
  ReviewScene,
  WelcomeScene,
} from './scenes'
import { SCENE_KEYS, STILLS, type SceneKey, type StillComponent } from './stills'

/** Runs in WebGL. Mounted inside `canvas-host.tsx`'s `<Canvas>`, never on its own. */
export type SceneComponent = () => React.ReactNode

export type SceneEntry = {
  readonly scene: SceneComponent
  readonly still: StillComponent
}

const SCENE_COMPONENTS: Readonly<Record<SceneKey, SceneComponent>> = {
  welcome: WelcomeScene,
  resume: ResumeScene,
  consent: ConsentScene,
  identity: IdentityScene,
  interview: InterviewScene,
  documents: DocumentsScene,
  review: ReviewScene,
  done: DoneScene,
}

const pairByKey = (): Readonly<Record<SceneKey, SceneEntry>> => {
  const paired = {} as Record<SceneKey, SceneEntry>
  for (const key of SCENE_KEYS) {
    paired[key] = { scene: SCENE_COMPONENTS[key], still: STILLS[key] }
  }
  return paired
}

export const SCENES: Readonly<Record<SceneKey, SceneEntry>> = pairByKey()

/**
 * Re-exported so a caller that already needs `SCENES` does not have to import two modules to
 * ask which scene a screen wants. The dependency only runs this way: `stills.ts` never
 * imports from here, because that would put three back on the first-paint path.
 */
export {
  SCENE_KEYS,
  SCREEN_SCENES,
  sceneForScreen,
  type SceneKey,
  type StillComponent,
} from './stills'
