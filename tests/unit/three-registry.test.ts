import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { SCENES } from '@/components/three/registry'
import { SCENE_BUDGET } from '@/components/three/scenes'
import {
  SCENE_KEYS,
  SCREEN_SCENES,
  STILLS,
  sceneForScreen,
  type SceneKey,
} from '@/components/three/stills'

/**
 * The scene registry, gated on the three things that would fail silently.
 *
 * ── Failure one: a scene with no still ──────────────────────────────────────
 * A background whose fallback was forgotten renders an empty rectangle on exactly the
 * hardware nobody develops on — a hospital VM with no GPU, or the machine of somebody who set
 * `prefers-reduced-motion`. Because it is a *background*, the text is all still there and the
 * screen still works, so it survives review. The type system makes the pair required; this
 * asserts at runtime that both halves are really functions rather than an `undefined` that
 * React renders as nothing.
 *
 * ── Failure two: a screen whose background silently vanished ────────────────
 * `sceneForScreen` returns `null` for an unknown key by design, so a screen renamed from
 * `review` to `review-answers` loses its scene with no error anywhere. This walks the flow
 * directory, extracts every `screenKey` the kiosk actually renders, and asserts each one is
 * either mapped or deliberately absent.
 *
 * ── Failure three: the renderer creeping back into the first paint ──────────
 * three.js is 382KB gzipped and `Stage` runs on first paint on every kiosk screen, so the
 * renderer is behind `next/dynamic` and the still comes from a module with no path to it. That
 * separation is one static import away from collapsing at any time, and the collapse is
 * invisible: reaching a still through `SCENES` instead of `STILLS` works perfectly, ships a
 * megabyte of WebGL to a panel that has not yet decided whether it can draw, and looks
 * identical in review. So the import graph is asserted rather than trusted.
 *
 * ── §5: the naming rule ─────────────────────────────────────────────────────
 * No screen or scene is named after Nadi Pariksha or any Ayurvedic diagnostic procedure —
 * MediKiosk records history, it does not diagnose. Scene keys are not user visible, which is
 * precisely why they need a test: nobody would catch it in a design review.
 */

const flowDir = join(import.meta.dirname, '..', '..', 'src', 'components', 'kiosk', 'flow')
const threeDir = join(import.meta.dirname, '..', '..', 'src', 'components', 'three')

/**
 * Source with comments removed.
 *
 * Every claim below is about code, so every scan must be about code. `scenes.tsx` explains at
 * length why it does NOT use `useGLTF`, and `stage.tsx` explains at length why it must not
 * import `@react-three/fiber` — a naive substring search matches those explanations, and the
 * first version of this file failed on the very prose promising the property it was checking.
 */
const codeOnly = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '')

const threeCode = (file: string): string => codeOnly(readFileSync(join(threeDir, file), 'utf8'))

/**
 * Whether a file reaches a module through a *static* import.
 *
 * Keyed on `from '…'`, which only ever appears in a static `import`/`export` statement — a
 * dynamic `import('./canvas-host')` has no `from`, which is the whole distinction being
 * tested. Matching the specifier exactly (rather than extracting every import and comparing
 * sets) keeps the regex from scanning past the import block in a file written without
 * semicolons.
 */
const importsStatically = (source: string, specifier: string): boolean => {
  const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  return new RegExp(`from\\s+'${escaped}'`, 'u').test(source)
}

/** Every module that pulls the renderer in, directly or one hop away. */
const REACHES_THREE = [
  'three',
  '@react-three/fiber',
  '@react-three/drei',
  '@react-three/postprocessing',
  './scenes',
  './registry',
  './adaptive-quality',
  './canvas-host',
]

/**
 * Every `screenKey` literal the flow actually passes to `KioskScreen`.
 *
 * Read out of the source rather than imported, because importing a `'use client'` zustand
 * component into a node test to learn a string literal is neither necessary nor clean — the
 * same reasoning as `tests/unit/access-code-alphabet.test.ts`.
 */
const screenKeysInFlow = (): readonly string[] => {
  const found = new Set<string>()
  for (const file of readdirSync(flowDir)) {
    if (!file.endsWith('.tsx')) continue
    const source = readFileSync(join(flowDir, file), 'utf8')
    for (const match of source.matchAll(/screenKey="([a-z0-9-]+)"/gu)) {
      const key = match[1]
      if (key !== undefined) found.add(key)
    }
  }
  return [...found].sort()
}

/**
 * The exact eight. A literal list rather than `Object.keys(SCENES)`, so that adding a scene
 * is a deliberate edit to this test and not something that passes on arrival.
 */
const EXPECTED_SCENES: readonly SceneKey[] = [
  'consent',
  'documents',
  'done',
  'identity',
  'interview',
  'resume',
  'review',
  'welcome',
]

/**
 * Words a scene may never be named after. §5 forbids borrowing the vocabulary of Ayurvedic
 * diagnostic procedures for anything in this product, and a decorative scene making that
 * borrow would be claiming a clinical relationship it does not have.
 */
const FORBIDDEN_NAMES = [
  'nadi',
  'pariksha',
  'prakriti',
  'vikriti',
  'dosha',
  'vata',
  'pitta',
  'kapha',
  'diagnos',
  'pulse',
]

describe('every scene has a still, and every still has a scene', () => {
  it('ships exactly the eight expected scenes', () => {
    expect([...SCENE_KEYS].sort()).toEqual([...EXPECTED_SCENES])
    expect(Object.keys(SCENES).sort()).toEqual([...EXPECTED_SCENES])
    expect(Object.keys(STILLS).sort()).toEqual([...EXPECTED_SCENES])
  })

  it('both halves of every pair are callable', () => {
    for (const [key, entry] of Object.entries(SCENES)) {
      expect(typeof entry.scene, `SCENES.${key}.scene is not a component`).toBe('function')
      expect(typeof entry.still, `SCENES.${key}.still is not a component`).toBe('function')
    }
  })

  /**
   * The pairing is built by key in `registry.ts`, so a mismatch is unrepresentable rather than
   * merely wrong. This asserts the two tables it pairs are themselves the identity — that
   * `SCENES[key].still` is `STILLS[key]` and not some other scene's still, which is what a
   * hand-written table used to allow.
   */
  it('pairs every scene with the still of the same key', () => {
    for (const key of SCENE_KEYS) {
      expect(SCENES[key].still, `SCENES.${key} is paired with the wrong still`).toBe(STILLS[key])
    }
  })

  /**
   * A scene and its still must not be the same function. They would be if somebody wired a
   * pair by copy-paste and missed one half — and the result is a fallback that is itself a
   * canvas, which fails in exactly the situation the fallback exists for.
   */
  it('no scene is its own still', () => {
    for (const [key, entry] of Object.entries(SCENES)) {
      expect(entry.scene, `SCENES.${key} pairs a component with itself`).not.toBe(entry.still)
    }
  })

  it('no two scenes share a still', () => {
    const stills = Object.values(STILLS)
    expect(new Set(stills).size, 'two scenes point at the same still').toBe(stills.length)
  })
})

describe('the renderer is code-split out of the first paint', () => {
  const stage = threeCode('stage.tsx')
  const stills = threeCode('stills.ts')
  const fallbacks = threeCode('fallbacks.tsx')
  const barrel = threeCode('index.ts')

  /**
   * The load-bearing assertion of this block. `Stage` renders on first paint on every kiosk
   * screen; anything it statically imports is in the critical path, and `./registry` is the
   * tempting shortcut because that is where a still used to live.
   */
  it('stage.tsx statically imports nothing that reaches three', () => {
    for (const specifier of REACHES_THREE) {
      expect(
        importsStatically(stage, specifier),
        `stage.tsx statically imports ${specifier}, which puts the renderer back in the first paint`,
      ).toBe(false)
    }
  })

  it('stage.tsx reaches the canvas through a dynamic import with SSR off', () => {
    expect(stage).toContain("import('./canvas-host')")
    expect(stage).toContain("from 'next/dynamic'")
    expect(stage).toContain('ssr: false')
  })

  /**
   * The still's own module, and the module it imports. If either reached three, splitting
   * `Stage` would have achieved nothing — the still is what renders while the renderer's chunk
   * is still in flight, so it has to be reachable without it.
   */
  it('the still path is free of the renderer', () => {
    for (const specifier of REACHES_THREE) {
      expect(importsStatically(stills, specifier), `stills.ts imports ${specifier}`).toBe(false)
      expect(importsStatically(fallbacks, specifier), `fallbacks.tsx imports ${specifier}`).toBe(false)
    }
  })

  /**
   * A barrel re-export is a static import. `KioskScreen` imports `Stage` from here, so naming
   * `SCENES` or `AdaptiveQuality` in this file would undo the split from one level up — and it
   * would look like tidy API surface while doing it.
   */
  it('the barrel re-exports nothing that reaches three', () => {
    for (const specifier of REACHES_THREE) {
      expect(
        importsStatically(barrel, specifier),
        `index.ts re-exports from ${specifier}; KioskScreen imports this barrel`,
      ).toBe(false)
    }
  })

  /**
   * One canvas, in one file. Not a style rule: a second `<Canvas>` is a second WebGL context,
   * browsers evict the oldest once about sixteen are live, and the eviction shows up as a
   * background that silently stops drawing on whichever screen was mounted first.
   */
  it('canvas-host.tsx is the only file that mounts a Canvas', () => {
    const mounts = readdirSync(threeDir).filter((file) => threeCode(file).includes('<Canvas'))
    expect(mounts).toEqual(['canvas-host.tsx'])
  })
})

describe('every screen the kiosk renders resolves to a scene', () => {
  it('maps every screenKey found in the flow directory', () => {
    const keys = screenKeysInFlow()
    expect(keys.length, 'no screenKey literals found — did the flow move?').toBeGreaterThan(0)

    for (const key of keys) {
      expect(
        sceneForScreen(key),
        `screenKey "${key}" is rendered by the flow but has no scene in SCREEN_SCENES`,
      ).not.toBeNull()
    }
  })

  it('maps nothing that is not a real scene', () => {
    for (const [screen, scene] of Object.entries(SCREEN_SCENES)) {
      expect([...SCENE_KEYS], `SCREEN_SCENES.${screen} points at "${scene}"`).toContain(scene)
    }
  })

  it('returns null rather than a default for an unknown screen', () => {
    expect(sceneForScreen('not-a-screen')).toBeNull()
    expect(sceneForScreen('')).toBeNull()
  })

  /**
   * The two interview screens are two keys for one moment. Asserted explicitly because the
   * tempting "fix" is to give them separate scenes, and swapping the background under a
   * patient who has just answered the last question draws the eye at the worst time.
   */
  it('holds one scene across both interview screens', () => {
    expect(sceneForScreen('interview-loading')).toBe('interview')
    expect(sceneForScreen('interview-complete')).toBe('interview')
  })
})

describe('§5: no scene borrows clinical vocabulary', () => {
  it('no scene key names a diagnostic procedure', () => {
    for (const key of SCENE_KEYS) {
      for (const forbidden of FORBIDDEN_NAMES) {
        expect(
          key.toLowerCase(),
          `scene "${key}" contains "${forbidden}" — §5 forbids naming anything after an Ayurvedic diagnostic procedure`,
        ).not.toContain(forbidden)
      }
    }
  })

  it('no screen key does either', () => {
    for (const key of Object.keys(SCREEN_SCENES)) {
      for (const forbidden of FORBIDDEN_NAMES) {
        expect(key.toLowerCase(), `screenKey "${key}" contains "${forbidden}"`).not.toContain(
          forbidden,
        )
      }
    }
  })
})

describe('the scene budget is stated and bounded', () => {
  /**
   * The budget is a ceiling the scenes are authored to, not a runtime check — counting
   * triangles would mean instantiating WebGL in a node test. What is asserted is that the
   * ceiling still says what the scenes were written against, so raising it is a visible edit.
   */
  it('forbids shadow maps and textures outright', () => {
    expect(SCENE_BUDGET.shadowMaps).toBe(0)
    expect(SCENE_BUDGET.textures).toBe(0)
  })

  it('keeps the triangle ceiling where the scenes were authored', () => {
    expect(SCENE_BUDGET.maxTriangles).toBe(2_000)
  })
})

describe('no scene loads an external asset', () => {
  /**
   * The scenes are procedural on purpose: a `.glb` is a network request, and a network request
   * is how a decorative background becomes a visible failure on a clinical tool. This asserts
   * that nobody has since added a loader.
   */
  const sceneCode = threeCode('scenes.tsx')

  it('strips comments before scanning, and still has code left to scan', () => {
    expect(sceneCode).toContain('sphereGeometry')
    expect(sceneCode).not.toContain('procedural on purpose')
  })

  it('uses no loader and references no model file', () => {
    for (const banned of ['useGLTF', 'useTexture', 'useLoader', 'GLTFLoader', '.glb', '.gltf']) {
      expect(sceneCode, `scenes.tsx now references ${banned}`).not.toContain(banned)
    }
  })

  it('casts no shadows', () => {
    expect(sceneCode).not.toContain('castShadow={true}')
    expect(sceneCode).not.toContain('receiveShadow')
    expect(sceneCode).not.toContain('shadow-mapSize')
  })
})
