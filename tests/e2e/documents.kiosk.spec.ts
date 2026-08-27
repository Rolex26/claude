/**
 * Photographing an old prescription, through the buttons a patient actually presses.
 *
 * ── The file chooser is driven, not bypassed ─────────────────────────────────
 * Both `<input type="file">` elements on this screen are `hidden`, and the visible buttons call
 * `.click()` on them. Calling `setInputFiles` on the hidden input directly would work and would
 * skip the part that breaks: the ref, the click, the `capture` attribute, and the `value = ''`
 * reset that makes a retry of the same file fire `change` a second time. So this waits for the
 * `filechooser` event the button opens, which is the same code path a finger takes.
 *
 * ── This spec needs real object storage ──────────────────────────────────────
 * `POST /api/documents` puts bytes in MinIO. Unlike the model adapters, storage is not pinned to
 * a mock by `playwright.config.ts`, because the thing worth proving here is that an image
 * survives the round trip — a mocked store would assert the screen's optimism and nothing else.
 * If MinIO is not up these tests fail with a save error, which is the honest outcome; they are
 * not skipped, because a silently skipped upload test is how an upload regression ships.
 *
 * ── Consent gates the screen, so consent is granted ─────────────────────────
 * `interview-screen.tsx` routes `finish()` straight past documents to review unless
 * `consent.document_upload` is granted. Reaching this screen at all is therefore already a
 * consent assertion; `consent.kiosk.spec.ts` owns the refusal side.
 */

import { expect, test, type Page } from '@playwright/test'

import {
  EN,
  beginIntake,
  driver,
  fillIdentity,
  finishEarly,
  grantConsent,
  heading,
  openKiosk,
  type Driver,
} from './support/kiosk'
import { labReportPng, notAnImage, prescriptionPng, type UploadFixture } from './support/fixtures'

test.describe.configure({ timeout: 300_000 })

/**
 * The screen's visible status line — every upload outcome is announced through it.
 *
 * `:not(.sr-only)` because there are always TWO `role="status"` regions on a kiosk screen and
 * a bare `getByRole('status')` is a strict-mode violation rather than a locator.
 * `src/lib/a11y/announce.tsx` mounts a global polite live region app-wide —
 * `<div role="status" aria-live="polite" class="sr-only">` — and `documents-screen.tsx`
 * renders its own visible `<p role="status">` for the outcome.
 *
 * They are not a duplicated pair. `documents-screen.tsx` never calls `announce()`; its
 * visible line IS the live region, which is the right way round — a screen reader announces
 * it once, and a patient watching the panel reads the same words. Writing it to both would
 * make a reader say it twice.
 *
 * [CHECK] Nothing in the app writes the POLITE sr-only region at all. `announce()` has one
 * caller, `urgency-notice.tsx`, and it passes `'assertive'`, which renders as `role="alert"`.
 * So the polite half of that component is unused infrastructure today — harmless, since an
 * empty live region is silent, and cheap enough to keep for the screen that needs a message
 * with nowhere visible to put it. Worth knowing before somebody "fixes" a screen by
 * announcing text that is already in a visible live region.
 */
const status = (page: Page) => page.locator('[role="status"]:not(.sr-only)')

/** The global polite live region, which must stay silent while a visible one is speaking. */
const politeRegion = (page: Page) => page.locator('[role="status"].sr-only')

const primary = (page: Page) =>
  page.getByRole('button', { name: EN.documents.useCamera, exact: true })

const footerPrimary = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true })

const reachDocuments = async (page: Page, d: Driver): Promise<void> => {
  await openKiosk(page)
  await beginIntake(page, d)
  await grantConsent(page, d, ['documentUpload'])
  await fillIdentity(page, d, { name: 'Paper Bringer', ageYears: '52', sex: 'sexFemale' })
  await finishEarly(page, d)
  await expect(heading(page)).toHaveText(EN.documents.title)
}

/**
 * Press a button, catch the chooser it opens, hand it bytes.
 *
 * `waitForEvent` is armed BEFORE the activation. The other order is a race that passes on a slow
 * machine and fails on a fast one, because the dialog can open before the listener attaches.
 */
const pick = async (
  page: Page,
  d: Driver,
  button: 'camera' | 'chooser',
  file: UploadFixture,
): Promise<void> => {
  const name = button === 'camera' ? EN.documents.useCamera : EN.documents.chooseFile
  const opened = page.waitForEvent('filechooser')
  await d.activate(page.getByRole('button', { name, exact: true }))
  const chooser = await opened
  await chooser.setFiles([{ name: file.name, mimeType: file.mimeType, buffer: file.buffer }])
}

test('a photographed prescription is added, and the screen stops offering to skip', async ({
  page,
}) => {
  const d = driver(page, 'tap')
  await reachDocuments(page, d)

  /** Nothing yet, and the footer offers to leave rather than to continue. */
  await expect(page.getByText(EN.documents.none)).toBeVisible()
  await expect(footerPrimary(page, EN.common.skip)).toBeVisible()

  await pick(page, d, 'camera', prescriptionPng())

  await expect(status(page)).toHaveText(EN.documents.added, { timeout: 30_000 })
  await expect(page.getByText(EN.documents.none)).toHaveCount(0)

  /**
   * Announced once, not twice. The visible line is itself a live region, so a screen reader
   * reads it on change; if a well-meaning edit ever also pushed the outcome through
   * `announce()`, a reader would say "Added" twice and this assertion is what would object.
   */
  await expect(politeRegion(page)).toHaveText('')

  /**
   * The list names the KIND, not the filename. That is deliberate in `documents-screen.tsx`:
   * a filename is the patient's own device leaking onto a screen other people can see, and
   * `prescription.png` tells them nothing they did not just do.
   */
  await expect(page.getByRole('listitem')).toHaveCount(1)
  await expect(page.getByRole('listitem').first()).toContainText(EN.documents.kindPrescription)

  /**
   * And the footer changes its mind. "Skip this" over a screen holding a photograph the patient
   * just took reads as though the photograph will be thrown away.
   */
  await expect(footerPrimary(page, EN.common.skip)).toHaveCount(0)
  await expect(footerPrimary(page, EN.common.next)).toBeVisible()
})

test('the same paper photographed twice is acknowledged, not stored twice', async ({ page }) => {
  const d = driver(page, 'tap')
  await reachDocuments(page, d)

  await pick(page, d, 'camera', prescriptionPng())
  await expect(status(page)).toHaveText(EN.documents.added, { timeout: 30_000 })

  /**
   * `pngBytes` is deterministic, so these are byte-identical and the server's content hash
   * matches. A patient unsure the first photograph worked and taking a second is the most
   * ordinary event at this step — the answer is a sentence, not a refusal and not a second row.
   */
  await pick(page, d, 'camera', prescriptionPng())
  await expect(status(page)).toHaveText(EN.documents.duplicate, { timeout: 30_000 })
  await expect(page.getByRole('listitem')).toHaveCount(1)
})

test('a second, different paper is added beside the first, with its own kind', async ({ page }) => {
  const d = driver(page, 'tap')
  await reachDocuments(page, d)

  await pick(page, d, 'camera', prescriptionPng())
  await expect(status(page)).toHaveText(EN.documents.added, { timeout: 30_000 })

  /**
   * The kind is chosen before the photograph and persists between uploads, so changing it here
   * is the real sequence for somebody carrying a prescription and a lab report.
   */
  await d.activate(page.getByRole('radio', { name: EN.documents.kindLabReport, exact: true }))
  await pick(page, d, 'chooser', labReportPng())

  await expect(status(page)).toHaveText(EN.documents.added, { timeout: 30_000 })

  /**
   * Asserted through the list items, because each kind name is on this screen twice: once as
   * the label of the radio that chooses it, and once as the kind of a photograph already
   * taken. An unscoped `getByText('A prescription')` is a strict-mode violation, and
   * `.first()` would have silenced it by asserting the radio label is visible — which proves
   * nothing. The claim is that the list holds one row of each kind.
   */
  const rows = page.getByRole('listitem')
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: EN.documents.kindPrescription })).toHaveCount(1)
  await expect(rows.filter({ hasText: EN.documents.kindLabReport })).toHaveCount(1)
})

test('a file that is not a photograph is refused, and the screen says why', async ({ page }) => {
  const d = driver(page, 'tap')
  await reachDocuments(page, d)

  /**
   * `setFiles` ignores the input's `accept` list, which is the point: `accept` is a convenience
   * for the OS dialog and not a control. The refusal has to come from `POST /api/documents`,
   * which sniffs the content type rather than trusting the extension — `notes.exe` here is the
   * shape of an actual attack, not a typo.
   */
  await pick(page, d, 'chooser', notAnImage())

  await expect(status(page)).toHaveText(EN.documents.wrongType, { timeout: 30_000 })
  await expect(page.getByRole('listitem')).toHaveCount(0)
  await expect(page.getByText(EN.documents.none)).toBeVisible()

  /** Refusing one file must not disable the screen. */
  await expect(primary(page)).toBeEnabled()
  await pick(page, d, 'camera', prescriptionPng())
  await expect(status(page)).toHaveText(EN.documents.added, { timeout: 30_000 })
})

test('a photograph can be removed, and the screen goes back to empty', async ({ page }) => {
  const d = driver(page, 'tap')
  await reachDocuments(page, d)

  await pick(page, d, 'camera', prescriptionPng())
  await expect(status(page)).toHaveText(EN.documents.added, { timeout: 30_000 })

  await d.activate(page.getByRole('button', { name: EN.documents.remove, exact: true }))

  await expect(page.getByRole('listitem')).toHaveCount(0)
  await expect(page.getByText(EN.documents.none)).toBeVisible()
  await expect(footerPrimary(page, EN.common.skip)).toBeVisible()
})
