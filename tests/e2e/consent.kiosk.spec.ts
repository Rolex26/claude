/**
 * The consent gate, exercised rather than described.
 *
 * §2's rule is that every toggle starts off, nothing is pre-checked, and refusing costs the
 * patient nothing. Those are the easiest sentences in the brief to write and the easiest to
 * break — a `defaultChecked` added for a demo, a dependent switch that quietly stays on when
 * its parent is withdrawn — and none of it is visible in a screenshot. So it is asserted
 * here, on the running screen, against the accessible state a screen reader would announce.
 *
 * ── `aria-checked`, not a CSS class ─────────────────────────────────────────
 * Every assertion below reads `aria-checked`, which is what the switch tells assistive
 * technology and what the store submits. A border colour can agree with the truth or not;
 * this cannot.
 *
 * ── Why the notice hash is checked on screen ─────────────────────────────────
 * `consent_receipts` records the sha256 of the exact words the patient agreed to. The screen
 * prints the version and the first twelve characters of that digest so a patient or an
 * auditor can match the panel against the receipt without a database. If the panel ever
 * showed text whose hash it did not print, the receipt would be a claim about words nobody
 * could recover.
 */

import { expect, test } from '@playwright/test'

import {
  EN,
  PROMISES,
  beginIntake,
  consentSwitch,
  driver,
  heading,
  noticeFromServer,
  openKiosk,
} from './support/kiosk'

const SCOPES = ['voiceInput', 'audioRetention', 'documentUpload', 'abhaLinkage', 'aiSummary'] as const

test('every switch is off on arrival, and the screen says so in words', async ({ page }) => {
  const d = driver(page, 'tap')

  await openKiosk(page)
  await beginIntake(page, d)

  for (const scope of SCOPES) {
    await expect(consentSwitch(page, scope)).toHaveAttribute('aria-checked', 'false')
  }

  await expect(page.getByText(PROMISES.allOff)).toBeVisible()
  await expect(page.getByText(PROMISES.noPenalty)).toBeVisible()
  await expect(page.getByText(EN.consent.withdrawAnytime)).toBeVisible()

  /**
   * Five switches and no more. A sixth scope added to `CONSENT_SCOPES` without a decision
   * about it is exactly the change this count is here to catch.
   */
  await expect(page.getByRole('switch')).toHaveCount(SCOPES.length)
})

test('a patient can continue having refused everything', async ({ page }) => {
  const d = driver(page, 'tap')

  await openKiosk(page)
  await beginIntake(page, d)

  const cont = page.getByRole('button', { name: EN.consent.continue, exact: true })
  await expect(cont).toBeEnabled()
  await cont.tap()

  await expect(heading(page)).toHaveText(EN.identity.title)

  /**
   * And the refusal is carried, not just recorded: the ABHA block is absent rather than
   * disabled, because a greyed-out field is a standing reminder of a decision already made.
   */
  await expect(page.getByLabel(EN.identity.abhaAddress, { exact: true })).toHaveCount(0)
  await expect(page.getByText(PROMISES.neverAadhaar)).toHaveCount(0)
})

test('the recording switch is blocked until voice is on, and names what to turn on first', async ({
  page,
}) => {
  const d = driver(page, 'tap')

  await openKiosk(page)
  await beginIntake(page, d)

  const voice = consentSwitch(page, 'voiceInput')
  const keep = consentSwitch(page, 'audioRetention')

  await expect(keep).toBeDisabled()
  /**
   * A dead control is indistinguishable from a broken kiosk, so the reason replaces the
   * `why` line and names the parent by the parent's own label.
   */
  await expect(
    page.getByText(`${EN.consent.needsFirst} ${EN.consent.voiceInput}`),
  ).toBeVisible()

  await voice.tap()
  await expect(keep).toBeEnabled()
  await expect(page.getByText(EN.consent.audioRetentionWhy)).toBeVisible()

  await keep.tap()
  await expect(keep).toHaveAttribute('aria-checked', 'true')

  /**
   * Withdrawing the parent withdraws the dependent. Keeping the recording of a voice
   * answer the patient has just refused to give would be a grant nobody made.
   */
  await voice.tap()
  await expect(voice).toHaveAttribute('aria-checked', 'false')
  await expect(keep).toHaveAttribute('aria-checked', 'false')
  await expect(keep).toBeDisabled()
})

test('the notice is on the screen, with the version and hash the receipt will carry', async ({
  page,
}) => {
  const d = driver(page, 'tap')

  await openKiosk(page)
  await beginIntake(page, d)

  const toggle = page.getByRole('button', { name: EN.consent.readNotice, exact: true })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('#consent-notice')).toHaveCount(0)

  await toggle.tap()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')

  const notice = page.locator('#consent-notice')
  await expect(notice).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-controls', 'consent-notice')

  /**
   * Compared against the server's own values rather than matched with a pattern. A regex
   * would prove the line is well-formed; this proves it is the same version and the same
   * digest that `recordDecisions` will pin into the receipt. Twelve hex characters rather
   * than sixty-four because the whole digest wraps into noise nobody checks on a 1080px
   * panel — but twelve is still enough to match a receipt by eye.
   */
  const rendered = await noticeFromServer(page)
  await expect(notice.locator('p.font-mono')).toHaveText(
    `${rendered.version} · ${rendered.sha256.slice(0, 12)}`,
  )

  /** One paragraph per scope, so the words behind each switch are actually reachable. */
  await expect(notice.getByRole('heading', { level: 3 })).toHaveCount(SCOPES.length)
  expect(rendered.scopes).toHaveLength(SCOPES.length)

  await toggle.tap()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('#consent-notice')).toHaveCount(0)
})

test('the residency claim on screen matches the adapters this deployment is running', async ({
  page,
}) => {
  const d = driver(page, 'tap')

  await openKiosk(page)
  await beginIntake(page, d)

  /**
   * The screen prints one of two sentences and it is not allowed to guess. `fullyOnPremise`
   * comes from the server with the notice, computed from the configured adapters, and a demo
   * pointed at a cloud model must not be able to claim the hospital keeps everything.
   *
   * The suite pins every adapter to `mock`, so the honest answer here is "stays here" — and
   * it is read from the endpoint rather than assumed, so this test still means something on a
   * deployment configured differently.
   */
  const notice = await noticeFromServer(page)

  await expect(
    page.getByText(notice.fullyOnPremise ? EN.consent.staysHere : EN.consent.leavesPremises),
  ).toBeVisible()
  await expect(
    page.getByText(notice.fullyOnPremise ? EN.consent.leavesPremises : EN.consent.staysHere),
  ).toHaveCount(0)
})

test('granting ABHA linkage reveals the address field and the Aadhaar promise', async ({
  page,
}) => {
  const d = driver(page, 'tap')

  await openKiosk(page)
  await beginIntake(page, d)

  /**
   * The promise is on the consent screen before the decision, which is where it belongs:
   * "we never ask for your Aadhaar number and never store one" is the `why` under the
   * switch, not a footnote on the field.
   */
  await expect(page.getByText(PROMISES.neverAadhaar)).toBeVisible()

  await consentSwitch(page, 'abhaLinkage').tap()
  await page.getByRole('button', { name: EN.consent.continue, exact: true }).tap()

  await expect(heading(page)).toHaveText(EN.identity.title)
  await expect(page.getByLabel(EN.identity.abhaAddress, { exact: true })).toBeVisible()

  /** And still no Aadhaar field, on the one screen where somebody might add one. */
  await expect(page.getByLabel(/aadhaar/i)).toHaveCount(0)
})
