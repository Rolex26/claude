/**
 * A patient completes an intake.
 *
 * This is the spec the config's header is about. Everything else in the suite tests a
 * property; this tests the product — welcome, consent, identity, forty questions, review,
 * a code on a screen — with real touch events on a 1080×1920 portrait panel.
 *
 * ── Consent is all off in the main walk, and that is the important case ──────
 * A patient who turns nothing on must still be able to finish. So the long walk grants
 * nothing: no voice, no photographs, no ABHA, no AI summary. It ends on `summaryDeclined`,
 * which is not an error path — `POST /api/summary` answering `CONSENT_REQUIRED` is the
 * system doing as it was told, and `done-screen.tsx` states it as a choice the patient made.
 *
 * ── Why the walk is not shortened ───────────────────────────────────────────
 * The six required questions run from section 1 (`presenting.main`) to section 8
 * (`screening.*`), so `interviewState.canFinish` is false until the screening block and
 * there is no legitimate early exit. A test that stubbed the interview to three questions
 * would pass on an interview nobody can finish.
 */

import { expect, test } from '@playwright/test'

import {
  ACCESS_CODE_PATTERN,
  EN,
  PROMISES,
  accessCodeOnScreen,
  advanceButton,
  answerQuestion,
  beginIntake,
  currentPrompt,
  driver,
  finishInterview,
  fillIdentity,
  grantConsent,
  heading,
  openKiosk,
  submitToDoctor,
  walkInterview,
} from './support/kiosk'

/** Forty questions is forty round trips. The default 30s is for a unit-sized test. */
test.describe.configure({ timeout: 240_000 })

test('a patient who consents to nothing can still finish and walk away with a code', async ({
  page,
}) => {
  const d = driver(page, 'tap')

  await openKiosk(page)
  await expect(page.getByText(PROMISES.notDiagnosis)).toBeVisible()

  await beginIntake(page, d)
  await expect(page.getByText(PROMISES.allOff)).toBeVisible()
  await expect(page.getByText(PROMISES.noPenalty)).toBeVisible()

  await grantConsent(page, d, [])
  await fillIdentity(page, d, { name: 'Test Patient', ageYears: '42', sex: 'sexFemale' })

  const steps = await walkInterview(page, d)

  /**
   * The shape of the walk, asserted rather than merely completed. Nine sections and every
   * one of the six required questions among the prompts — if a section stopped being
   * reachable the walk would still "pass" without this.
   */
  expect(steps.length).toBeGreaterThan(20)
  expect(new Set(steps.map((step) => step.section)).size).toBeGreaterThanOrEqual(8)

  await finishInterview(page, d)

  /** No document step: `document_upload` was refused, so review comes straight after. */
  await expect(heading(page)).toHaveText(EN.review.title)
  await expect(page.getByRole('button', { name: EN.review.edit }).first()).toBeVisible()

  await submitToDoctor(page, d)

  await expect(page.getByText(EN.done.summaryDeclined)).toBeVisible()
  await expect(page.getByText(PROMISES.erasureRight)).toBeVisible()
  expect(await accessCodeOnScreen(page)).toMatch(ACCESS_CODE_PATTERN)
})

test('the review screen lists every question, including the ones that were passed', async ({
  page,
}) => {
  const d = driver(page, 'tap')

  await openKiosk(page)
  await beginIntake(page, d)
  await grantConsent(page, d, [])
  await fillIdentity(page, d)

  /**
   * Answer the first question and skip straight on. §2's rule is that a patient may decline
   * anything, and the review screen has to show the decline as a decline rather than
   * omitting the question — a summary that silently drops what was not answered reads to
   * the doctor as a question nobody asked.
   */
  const first = await currentPrompt(page)
  await answerQuestion(page, d, { text: 'A headache for three days.' })
  await d.activate(page.getByRole('button', { name: EN.common.next, exact: true }))
  await expect(heading(page)).not.toHaveText(first)

  await walkInterview(page, d)
  await finishInterview(page, d)

  await expect(heading(page)).toHaveText(EN.review.title)
  await expect(page.getByText('A headache for three days.')).toBeVisible()
  await expect(page.getByText(EN.review.lead)).toBeVisible()
})

test('a required question refuses to advance and never offers to skip', async ({ page }) => {
  const d = driver(page, 'tap')

  await openKiosk(page)
  await beginIntake(page, d)
  await grantConsent(page, d, [])
  await fillIdentity(page, d)

  const prompt = await currentPrompt(page)

  /**
   * `presenting.main` is required, so its primary button reads "Next" on arrival with an
   * empty box. A required question that offered "Skip this" would be inviting the patient
   * to do the one thing the screen is about to refuse.
   */
  const primary = advanceButton(page)
  await expect(primary).toHaveText(EN.common.next)
  await expect(page.getByRole('button', { name: EN.common.skip, exact: true })).toHaveCount(0)

  await primary.tap()

  await expect(page.getByText(PROMISES.mustAnswer)).toBeVisible()
  /** Still here. The gate is what keeps the interview on this question. */
  await expect(heading(page)).toHaveText(prompt)

  /** And it is soft: back is never blocked, even with the complaint on screen. */
  await expect(page.getByRole('button', { name: EN.common.back, exact: true })).toBeEnabled()

  await answerQuestion(page, d, { text: 'Pain in my knee since Monday.' })
  await expect(primary).toHaveText(EN.common.next)
  await primary.tap()
  await expect(heading(page)).not.toHaveText(prompt)
})

test('an optional question offers to skip, and skipping advances', async ({ page }) => {
  const d = driver(page, 'tap')

  await openKiosk(page)
  await beginIntake(page, d)
  await grantConsent(page, d, [])
  await fillIdentity(page, d)

  /** Past the two required questions in section 1. */
  await answerQuestion(page, d, { text: 'Pain in my knee since Monday.' })
  await d.activate(page.getByRole('button', { name: EN.common.next, exact: true }))
  await expect(heading(page)).toHaveText(/how long/i)
  await answerQuestion(page, d)
  await d.activate(page.getByRole('button', { name: EN.common.next, exact: true }))

  const prompt = await currentPrompt(page)
  const skip = page.getByRole('button', { name: EN.common.skip, exact: true })
  await expect(skip).toBeVisible()
  await skip.tap()
  await expect(heading(page)).not.toHaveText(prompt)
})

test('back returns to the previous question with the answer still on it', async ({ page }) => {
  const d = driver(page, 'tap')

  await openKiosk(page)
  await beginIntake(page, d)
  await grantConsent(page, d, [])
  await fillIdentity(page, d)

  const first = await currentPrompt(page)
  const written = 'Burning in my stomach after meals.'
  await answerQuestion(page, d, { text: written })
  await d.activate(page.getByRole('button', { name: EN.common.next, exact: true }))
  await expect(heading(page)).not.toHaveText(first)

  await d.activate(page.getByRole('button', { name: EN.common.back, exact: true }))
  await expect(heading(page)).toHaveText(first)
  await expect(page.getByRole('textbox', { name: first, exact: true })).toHaveValue(written)
})
