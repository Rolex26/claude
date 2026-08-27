/**
 * The 3D layer's public surface.
 *
 * `Stage` is the only member a screen should need. Everything else is exported for the test
 * suite and for the one caller that needs to make its own decision — `KioskScreen`, which asks
 * whether a scene exists before it allocates a positioning context for one.
 *
 * ── Nothing that imports three is re-exported here ──────────────────────────
 * This barrel is what `KioskScreen` imports, and a barrel re-export is a static import: naming
 * `SCENES`, `AdaptiveQuality` or `SCENE_BUDGET` here would put `@react-three/fiber` in the
 * chunk that renders the welcome screen's text, which is exactly the regression
 * `stills.ts` was split out to prevent. `registry.ts`, `scenes.tsx`, `adaptive-quality.tsx` and
 * `canvas-host.tsx` are reached by their own paths — by `canvas-host.tsx`, which `Stage` loads
 * through `next/dynamic`, and by the tests, which import directly.
 *
 * The scenes and the stills are not re-exported either. They are reached through `SCENES`, so
 * that "which still belongs to this scene" has exactly one answer and a screen cannot import a
 * scene without the fallback that protects it.
 */

export { probeWebgl, resetWebglProbe, useWebglSupport, type WebglSupport } from './capability'
export {
  SCENE_IDLE_MS,
  useFrameLoop,
  usePageVisible,
  useRecentActivity,
  type FrameLoop,
} from './frame-budget'
export {
  FORBIDDEN_IN_SCENES,
  SCENE_FOG,
  SCENE_PALETTE,
  SCENE_PALETTE_TOKENS,
  type ScenePaletteKey,
  type SceneTheme,
} from './palette'
export { SceneGuard, type SceneGuardProps } from './scene-guard'
export { Stage, type SceneMode, type StageProps } from './stage'
export {
  SCENE_KEYS,
  SCREEN_SCENES,
  STILLS,
  sceneForScreen,
  type SceneKey,
  type StillComponent,
} from './stills'
