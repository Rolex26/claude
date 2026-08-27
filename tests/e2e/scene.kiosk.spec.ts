/**
 * The decorative background, and the four attributes that keep it harmless.
 *
 * `Stage` is the only thing in this app that renders full-bleed over the whole screen, and it is
 * the only thing with nothing to say. That combination is where the worst bug a kiosk can have
 * lives: a transparent element that swallows taps is indistinguishable from a frozen panel to
 * the person tapping it, and it looks perfectly fine in a screenshot. `tests/unit` can assert
 * the className string; only a browser can answer "what does the patient's finger actually hit".
 *
 * ── WebGL is probed, not assumed ─────────────────────────────────────────────
 * Headless Chromium usually has WebGL through SwiftShader, but "usually" is how a suite becomes
 * flaky on somebody else's machine. So the first test asks the page what it can do and asserts
 * the branch that answer implies. Both branches are real deployments: `still` is what a panel
 * with a blacklisted driver gets, and it must be a complete, usable kiosk.
 *
 * ── `loading` is a state, not a step ────────────────────────────────────────
 * `mode` is `canvas` only once `onFirstFrame` has fired from inside the render loop — not when
 * the chunk loaded. So a scene that imports, mounts, and then throws never reports `canvas`, and
 * the still stays. That is why the assertion below waits for `canvas` rather than checking once.
 */

import { expect, test, type Page } from '@playwright/test'

import {
  EN,
  advanceQuestion,
  answerQuestion,
  beginIntake,
  driver,
  fillIdentity,
  grantConsent,
  interviewReady,
  openKiosk,
} from './support/kiosk'

test.describe.configure({ timeout: 180_000 })

const stage = (page: Page) => page.locator('[data-scene-mode]')

/**
 * The capability probe, run the way `capability.ts` runs it.
 *
 * Same three context ids in the same order, because that IS the probe — a test that asked for
 * `webgl2` alone would predict `still` on a panel where the app draws happily through `webgl`.
 */
const webglAvailable = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const canvas = document.createElement('canvas')
    const context =
      canvas.getContext('webgl2') ??
      canvas.getContext('webgl') ??
      canvas.getContext('experimental-webgl')
    if (context === null) return false
    const lose = 'getExtension' in context ? context.getExtension('WEBGL_lose_context') : null
    if (lose !== null && typeof lose === 'object' && 'loseContext' in lose) {
      ;(lose as { loseContext: () => void }).loseContext()
    }
    return true
  })

test('the welcome screen names its scene and reaches the canvas, or honestly stays a still', async ({
  page,
}) => {
  await openKiosk(page)

  const drape = stage(page)
  await expect(drape).toHaveCount(1)
  await expect(drape).toHaveAttribute('data-scene', 'welcome')
  await expect(drape).toHaveAttribute('aria-hidden', 'true')

  if (await webglAvailable(page)) {
    /**
     * `loading` is permitted to have passed already — a fast machine can draw the first frame
     * before this line runs, and asserting the intermediate state would be a race. What matters
     * is the terminal one.
     */
    await expect(drape).toHaveAttribute('data-scene-mode', 'canvas', { timeout: 30_000 })
  } else {
    await expect(drape).toHaveAttribute('data-scene-mode', 'still')
  }
})

test('a patient who asked for less motion gets a still, on every screen', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const d = driver(page, 'tap')

  await openKiosk(page)
  await expect(stage(page)).toHaveAttribute('data-scene-mode', 'still')

  /**
   * Held across a navigation, because `Stage` remounts per screen and the preference is read
   * per instance. A screen that re-decided this for itself would drift, and the patient who set
   * the preference is the one least likely to report it.
   */
  await beginIntake(page, d)
  await expect(stage(page)).toHaveAttribute('data-scene', 'consent')
  await expect(stage(page)).toHaveAttribute('data-scene-mode', 'still')
})

test('a panel that cannot draw shows the still and the kiosk still works', async ({ page }) => {
  /**
   * `addInitScript` runs before any application script, which is the only window in which this
   * stub is effective: `capability.ts` caches its probe at module scope, so a stub installed
   * after hydration would be measured against an answer already taken.
   *
   * Returning null from `getContext` for every id is exactly what a driver on Chrome's
   * blocklist does. This is not a hypothetical — a hospital's five-year-old panel is the
   * expected deployment, not the edge case.
   */
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function patched(
      this: HTMLCanvasElement,
      id: string,
      ...rest: readonly unknown[]
    ) {
      if (id === 'webgl' || id === 'webgl2' || id === 'experimental-webgl') return null
      return (original as unknown as (this: HTMLCanvasElement, ...args: readonly unknown[]) => unknown).call(
        this,
        id,
        ...rest,
      )
    } as typeof HTMLCanvasElement.prototype.getContext
  })

  const d = driver(page, 'tap')
  await openKiosk(page)

  await expect(stage(page)).toHaveAttribute('data-scene-mode', 'still')

  /** And the flow is unaffected, which is the actual requirement. */
  await beginIntake(page, d)
  await grantConsent(page, d, [])
  await fillIdentity(page, d, { name: 'Still Only', ageYears: '66', sex: 'sexFemale' })
  await interviewReady(page)
})

test('the stage cannot be touched, and is behind everything', async ({ page }) => {
  await openKiosk(page)

  const drape = stage(page)
  await expect(drape).toHaveCSS('pointer-events', 'none')
  await expect(drape).toHaveCSS('z-index', '-10')
  await expect(drape).toHaveCSS('position', 'absolute')
  await expect(drape).toHaveCSS('overflow', 'hidden')

  /**
   * The assertion that matters. `pointer-events: none` in the computed style is the mechanism;
   * this is the outcome — the browser's own hit test at the centre of the button the patient is
   * about to press does not land on the drape. A future `z-index` on a wrapper, or a stacking
   * context introduced by a transform, breaks the outcome while the mechanism still reads fine.
   */
  const button = page.getByRole('button', { name: EN.welcome.begin, exact: true })
  const box = await button.boundingBox()
  expect(box).not.toBeNull()

  const hit = await page.evaluate(
    ({ x, y }) => {
      const element = document.elementFromPoint(x, y)
      return {
        onStage: element?.closest('[data-scene-mode]') !== null,
        tag: element?.tagName ?? 'none',
      }
    },
    box === null ? { x: 0, y: 0 } : { x: box.x + box.width / 2, y: box.y + box.height / 2 },
  )

  expect(hit.onStage, `a tap on the begin button landed on the stage (${hit.tag})`).toBe(false)
  expect(hit.tag).toBe('BUTTON')
})

test('the stage is not announced, and holds no focusable element', async ({ page }) => {
  await openKiosk(page)

  /**
   * `aria-hidden` on the container is only half of it — an `aria-hidden` subtree containing a
   * focusable element is a WCAG failure, because the tab order still reaches something the
   * screen reader will not describe. The canvas element three.js mounts is not focusable by
   * default, and this is what keeps a future overlay from changing that quietly.
   */
  await expect(stage(page)).toHaveAttribute('aria-hidden', 'true')
  await expect(
    stage(page).locator('a, button, input, select, textarea, [tabindex]:not([tabindex="-1"])'),
  ).toHaveCount(0)
})

test('the interview question screens deliberately have no background at all', async ({ page }) => {
  const d = driver(page, 'tap')

  await openKiosk(page)
  await beginIntake(page, d)
  await grantConsent(page, d, [])
  await fillIdentity(page, d, { name: 'No Scene', ageYears: '40', sex: 'sexMale' })
  await interviewReady(page)

  /**
   * Not an oversight — a consequence, and worth pinning so nobody "fixes" it by accident.
   * `SCREEN_SCENES` maps nine screen keys; the question screen passes `screenKey={question.key}`,
   * a clinical question id that is in no map, and `sceneForScreen` returns null for anything
   * unknown, so `Stage` returns null. `stills.ts` says that explicitly: a screen nobody composed
   * a background for should render none rather than inherit one it was not designed against.
   *
   * The interview is also the screen with the most text and the longest dwell time, so a plain
   * background is the right answer regardless of how it was arrived at. If a scene is ever
   * wanted here, the change is an entry in `SCREEN_SCENES` per question type — not a default.
   */
  await expect(stage(page)).toHaveCount(0)

  /** Still true a few questions in, rather than only on the first one. */
  await answerQuestion(page, d)
  await advanceQuestion(page, d)
  await answerQuestion(page, d)
  await expect(stage(page)).toHaveCount(0)
})
