/**
 * Accessibility, measured by axe on the real screens.
 *
 * §7 is the reason this file exists: the patient this kiosk is hardest for is a 70-year-old with
 * cataracts in a corridor with overhead glare, and every choice in the design system — 7:1
 * contrast, 60px touch targets, no colour-only meaning — was made for them. None of it is
 * self-verifying. A `text-muted-foreground` applied to a `bg-card` instead of a `bg-background`
 * can drop a pair below 4.5:1 and look completely normal to whoever wrote it.
 *
 * ── The two passes are separate on purpose ───────────────────────────────────
 * The first runs the WCAG 2.0/2.1 A and AA tags and must be clean — that is the legal floor and
 * a violation there is a bug. The second runs `color-contrast-enhanced` alone, which is AAA
 * (7:1) and is the level this kiosk actually claims. They are separate so a AAA regression
 * cannot be confused for an AA failure, and so the AAA result can be read even when it is the
 * only thing red.
 *
 * ── Why the scene is left running ────────────────────────────────────────────
 * `Stage` renders a moving background at `opacity-55` behind text that must hold 7:1. The
 * contrast pairs were measured against the flat `--background`, and geometry drifting under a
 * paragraph changes its local luminance. axe reads the computed background of the ancestor
 * chain rather than sampling pixels, so this does not catch a moving violation — but disabling
 * the scene would mean the numbers below describe a page the kiosk never shows. The stage stays,
 * and the opacity ceiling in `stage.tsx` is the actual control.
 *
 * ── Nothing is excluded ─────────────────────────────────────────────────────
 * No `.exclude()` calls. The moment a suite starts excluding a selector it starts describing a
 * subset of the screen, and the excluded region is exactly where the next violation lands.
 */

import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

import {
  EN,
  beginIntake,
  consentSwitch,
  driver,
  fillIdentity,
  finishEarly,
  grantConsent,
  heading,
  interviewReady,
  openKiosk,
  submitToDoctor,
  type Driver,
} from './support/kiosk'

test.describe.configure({ timeout: 300_000 })

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const

/**
 * Run axe and report every violation with the node that caused it.
 *
 * axe's own summary is a count, and a count tells whoever reads the CI log nothing they can act
 * on. The message assembled here names the rule, its impact and the offending markup, so the
 * failure is a work item rather than a prompt to re-run locally.
 */
const audit = async (page: Page, label: string, tags: readonly string[]): Promise<void> => {
  const results = await new AxeBuilder({ page }).withTags([...tags]).analyze()

  const detail = results.violations
    .map((violation) => {
      const nodes = violation.nodes
        .map((node) => `      ${node.target.join(' ')}\n        ${node.failureSummary ?? ''}`)
        .join('\n')
      return `  [${violation.impact ?? 'unknown'}] ${violation.id}: ${violation.help}\n${nodes}`
    })
    .join('\n')

  expect(results.violations, `${label}\n${detail}`).toEqual([])
}

const auditRules = async (
  page: Page,
  label: string,
  rules: readonly string[],
): Promise<void> => {
  const results = await new AxeBuilder({ page }).withRules([...rules]).analyze()

  const detail = results.violations
    .flatMap((violation) =>
      violation.nodes.map(
        (node) => `  ${violation.id} at ${node.target.join(' ')}\n    ${node.failureSummary ?? ''}`,
      ),
    )
    .join('\n')

  expect(results.violations, `${label}\n${detail}`).toEqual([])
}

/** The four screens a patient cannot avoid, each set up from scratch. */
const screens = {
  welcome: async (page: Page, _d: Driver) => {
    await openKiosk(page)
  },
  consent: async (page: Page, d: Driver) => {
    await openKiosk(page)
    await beginIntake(page, d)
    /** Audited with a switch ON as well, because the `why` text only then exists. */
    await consentSwitch(page, 'voiceInput').tap()
  },
  identity: async (page: Page, d: Driver) => {
    await openKiosk(page)
    await beginIntake(page, d)
    await grantConsent(page, d, ['abhaLinkage'])
    await expect(heading(page)).toHaveText(EN.identity.title)
  },
  interview: async (page: Page, d: Driver) => {
    await openKiosk(page)
    await beginIntake(page, d)
    await grantConsent(page, d, [])
    await fillIdentity(page, d, { name: 'Axe Patient', ageYears: '71', sex: 'sexFemale' })
    await interviewReady(page)
  },
} as const

for (const [name, arrive] of Object.entries(screens)) {
  test(`${name} has no WCAG A or AA violation`, async ({ page }) => {
    const d = driver(page, 'tap')
    await arrive(page, d)
    await audit(page, `${name} screen`, WCAG)
  })
}

test('every screen holds AAA contrast, which is the level this kiosk claims', async ({ page }) => {
  const d = driver(page, 'tap')

  /**
   * One session walked through, rather than four fresh ones. The contrast rule is the slowest
   * axe check and re-running the whole intake per screen quadruples the wall clock for a rule
   * that does not depend on how the screen was reached.
   *
   * `color-contrast-enhanced` is disabled by default in axe (it is AAA), so it is named
   * explicitly with `withRules` — a `withTags(['wcag2aaa'])` would silently run nothing here.
   */
  await openKiosk(page)
  await auditRules(page, 'welcome, 7:1', ['color-contrast-enhanced'])

  await beginIntake(page, d)
  await auditRules(page, 'consent, 7:1', ['color-contrast-enhanced'])

  await grantConsent(page, d, [])
  await auditRules(page, 'identity, 7:1', ['color-contrast-enhanced'])

  await fillIdentity(page, d, { name: 'Contrast Patient', ageYears: '68', sex: 'sexMale' })
  await interviewReady(page)
  await auditRules(page, 'interview, 7:1', ['color-contrast-enhanced'])
})

test('the last screen — the one holding the access code — is clean too', async ({ page }) => {
  const d = driver(page, 'tap')

  /**
   * Audited separately because it is the screen a patient reads under the most pressure: they
   * have finished, somebody is waiting behind them, and they have to carry six characters to a
   * desk. If any screen must hold 7:1 and a sane heading order, it is this one.
   */
  await openKiosk(page)
  await beginIntake(page, d)
  await grantConsent(page, d, [])
  await fillIdentity(page, d, { name: 'Done Patient', ageYears: '34', sex: 'sexOther' })
  await finishEarly(page, d)
  await submitToDoctor(page, d)

  await audit(page, 'done screen', WCAG)
  await auditRules(page, 'done, 7:1', ['color-contrast-enhanced'])
})

test('a reduced-motion patient gets the same clean screen', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const d = driver(page, 'tap')

  /**
   * The still and the canvas are different DOM. `prefers-reduced-motion` swaps an inline SVG in
   * for a `<canvas>`, and an SVG has an accessibility tree where a canvas has none — so a
   * missing `aria-hidden` or a stray `<title>` would only ever show up on this branch.
   */
  await openKiosk(page)
  await audit(page, 'welcome screen, reduced motion', WCAG)

  await beginIntake(page, d)
  await audit(page, 'consent screen, reduced motion', WCAG)
})
