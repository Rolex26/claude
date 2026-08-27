/**
 * The same intake, without a mouse and without touching the screen.
 *
 * `playwright.config.ts` claims a patient can complete an intake without a mouse. This is
 * where that claim is either true or false. Every control is reached by Tab from the top of
 * the document — `tabTo` blurs to the body first, so each press count is a property of the
 * screen rather than of wherever the last step left focus — and activated with Space, the
 * key WAI-ARIA specifies for a switch, a checkbox and a radio.
 *
 * ── Why this matters on a kiosk in particular ────────────────────────────────
 * A wall panel has no keyboard. But an accessible kiosk is required to accept an assistive
 * switch or an external keypad, and the same tab order is what a screen reader user walks. A
 * control that is only reachable by tapping its pixels is a control that does not exist for
 * those patients, and nothing in a unit test can find one.
 *
 * ── This spec is slow on purpose ─────────────────────────────────────────────
 * Every activation is up to sixty Tab presses with a focus check between each. That is the
 * cost of proving reachability rather than asserting it, and the walk is forty questions
 * long because the interview is.
 */

import { expect, test } from '@playwright/test'

import {
  ACCESS_CODE_PATTERN,
  EN,
  accessCodeOnScreen,
  answerQuestion,
  beginIntake,
  consentSwitch,
  driver,
  fillIdentity,
  finishInterview,
  grantConsent,
  heading,
  openKiosk,
  submitToDoctor,
  tabTo,
  walkInterview,
  walkToSingleSelect,
} from './support/kiosk'

test.describe.configure({ timeout: 420_000 })

test('the skip link is the first thing Tab reaches, on the kiosk as everywhere', async ({
  page,
}) => {
  await openKiosk(page)

  const skipLink = page.getByRole('link', { name: 'Skip to content' })
  expect(await tabTo(page, skipLink)).toBe(1)
  await expect(skipLink).toHaveAttribute('href', '#main')

  /** And it lands on a real landmark, which `app/kiosk/layout.tsx` owns. */
  await expect(page.locator('main#main')).toBeVisible()
})

test('a patient using only a keyboard can complete the whole intake', async ({ page }) => {
  const d = driver(page, 'keyboard')

  await openKiosk(page, d)
  await beginIntake(page, d)
  await grantConsent(page, d, [])
  await fillIdentity(page, d, { name: 'Keyboard Patient', ageYears: '37', sex: 'sexMale' })

  const steps = await walkInterview(page, d)
  expect(steps.length).toBeGreaterThan(20)

  await finishInterview(page, d)
  await submitToDoctor(page, d)

  expect(await accessCodeOnScreen(page)).toMatch(ACCESS_CODE_PATTERN)
})

test('Space flips a consent switch, and the switch says so', async ({ page }) => {
  const d = driver(page, 'keyboard')

  await openKiosk(page, d)
  await beginIntake(page, d)

  const voice = consentSwitch(page, 'voiceInput')
  await expect(voice).toHaveAttribute('aria-checked', 'false')

  await tabTo(page, voice)
  await page.keyboard.press(' ')
  await expect(voice).toHaveAttribute('aria-checked', 'true')

  /**
   * And Space flips it back. A switch that only turns on with a keyboard is a consent
   * control a patient cannot withdraw with a keyboard.
   */
  await page.keyboard.press(' ')
  await expect(voice).toHaveAttribute('aria-checked', 'false')
})

test('a radio group is one tab stop, and arrow keys move the choice inside it', async ({
  page,
}) => {
  const d = driver(page, 'keyboard')

  await openKiosk(page, d)
  await beginIntake(page, d)
  await grantConsent(page, d, [])
  await fillIdentity(page, d)

  /**
   * Walked to rather than named. The first single-select in the ontology is not this spec's
   * business, and pinning a question key here would make a reordered interview look like a
   * broken keyboard.
   *
   * The sex question on the identity screen is the same `OptionList`, and it used to behave
   * differently: every change fires `PATCH /api/intake/patient`, `busy` disabled the whole
   * group, and a focused button that becomes `disabled` is blurred by the browser. The
   * component marks the group `aria-disabled` now and refuses in the handler instead, so
   * arrowing through it mid-save keeps its place.
   */
  const group = await walkToSingleSelect(page, d)
  const options = group.getByRole('radio')
  expect(await options.count()).toBeGreaterThan(2)

  /**
   * Roving tabindex: exactly one option is in the tab order, so a ten-option question costs
   * one Tab to enter rather than ten to pass.
   */
  await expect(group.locator('[tabindex="0"]')).toHaveCount(1)

  const first = options.first()
  await tabTo(page, first)
  await page.keyboard.press(' ')
  await expect(first).toHaveAttribute('aria-checked', 'true')

  /**
   * ArrowDown moves the SELECTION, not merely the focus — the WAI-ARIA radio behaviour that
   * `option-list.tsx` implements deliberately. The group navigates on both axes, and this
   * one is a stacked column that declares `aria-orientation="vertical"`, so Down is forward.
   */
  await page.keyboard.press('ArrowDown')
  await expect(options.nth(1)).toHaveAttribute('aria-checked', 'true')
  await expect(first).toHaveAttribute('aria-checked', 'false')

  /** End is the reason Home and End were implemented: the last answer in one press. */
  const last = options.last()
  await page.keyboard.press('End')
  await expect(last).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Home')
  await expect(first).toHaveAttribute('aria-checked', 'true')
})

test('the heading takes focus when the question changes, so a reader starts at the question', async ({
  page,
}) => {
  const d = driver(page, 'keyboard')

  await openKiosk(page, d)
  await beginIntake(page, d)
  await grantConsent(page, d, [])
  await fillIdentity(page, d)

  const first = await heading(page).textContent()
  await answerQuestion(page, d, { text: 'A cough that will not settle.' })
  await d.activate(page.getByRole('button', { name: EN.common.next, exact: true }))
  await expect(heading(page)).not.toHaveText(first ?? '')

  /**
   * `useFocusOnChange` moves focus to the `h1` on every change of `screenKey` after the
   * first mount, and the heading carries `tabIndex={-1}` so that it can hold focus. Without
   * both halves a keyboard user's position stays on the button they just pressed and the new
   * question is never read.
   */
  await expect(heading(page)).toBeFocused()
})
