/**
 * The staff gate, from outside.
 *
 * Everything behind `/doctor` and `/admin` is another person's medical record. `src/proxy.ts`
 * redirects an unauthenticated request to `/login`, and `tests/unit/proxy.test.ts` proves the
 * function returns a redirect. What that cannot prove is that the proxy RUNS: in Next 16 a file
 * named `middleware.ts` is silently a no-op, and the matcher is a regex with four negative
 * lookaheads. Either mistake serves the doctor console to the corridor and neither shows up in a
 * unit test.
 *
 * ── This project has no credentials, deliberately ────────────────────────────
 * The console project drives a browser with no staff cookie, and there is no fixture here that
 * mints one. Creating a real clinician session in an e2e suite means a password in a config file
 * and a habit of copying it — so the assertions here are all about the closed door. The
 * behaviour AFTER the door (`safeNext`'s destination filtering) is unit-tested in
 * `tests/unit/safe-next.test.ts`, where a session can be forged safely.
 */

import { expect, test, type Page } from '@playwright/test'

const GUARDED = ['/doctor', '/doctor/patient-1', '/admin', '/admin/terminology'] as const

/** Follow no redirects: the 3xx and its `location` are the thing being asserted. */
const rawGet = (page: Page, path: string) =>
  page.request.get(path, { maxRedirects: 0 })

test('every guarded path sends an anonymous visitor to the sign-in screen', async ({ page }) => {
  for (const path of GUARDED) {
    const response = await rawGet(page, path)

    expect(response.status(), `${path} must redirect`).toBeGreaterThanOrEqual(300)
    expect(response.status()).toBeLessThan(400)

    const location = response.headers()['location'] ?? ''
    expect(location, `${path} must redirect to /login`).toContain('/login')
    expect(location).toContain(`next=${encodeURIComponent(path)}`)

    /**
     * `no-store`, because the redirect is a function of the request's cookie. A shared proxy
     * that cached "GET /doctor → 307 /login" would serve that redirect to the clinician who
     * signs in next, and the console would appear broken to exactly the person who needs it.
     */
    expect(response.headers()['cache-control'], `${path} redirect must not be cached`).toContain(
      'no-store',
    )
  }
})

test('the query string is not carried into the sign-in URL', async ({ page }) => {
  /**
   * `?mine=true&patient=…` on a console URL can name a patient, and `next=` ends up in the
   * browser's history, in a server log and in a `Referer`. `proxy.ts` takes `pathname` only —
   * this is the assertion that keeps it doing so.
   */
  const response = await rawGet(page, '/doctor?mine=true&patient=abha-1234')
  const location = response.headers()['location'] ?? ''

  expect(location).toContain(`next=${encodeURIComponent('/doctor')}`)
  expect(location).not.toContain('mine')
  expect(location).not.toContain('abha-1234')
})

test('the sign-in screen renders, asks for two things, and refuses to be indexed', async ({
  page,
}) => {
  await page.goto('/login')

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Clinician sign-in')

  /**
   * A username, not an email. Deliberate in `login-form.tsx`: a hospital's staff directory is
   * not necessarily email-based and an OPD terminal shared between shifts is signed into by the
   * person on duty, not by an inbox owner.
   */
  await expect(page.getByLabel('Username', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible()

  /**
   * A hospital's staff login in a search index is a list of hospitals running this software,
   * which is reconnaissance handed over for free.
   */
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    'content',
    /noindex/,
  )
})

test('a hostile next parameter does not become a link out of the sign-in screen', async ({
  page,
}) => {
  await page.goto('/login?next=https://evil.example/harvest')

  /**
   * The screen renders normally rather than erroring: an unusable login page is a denial of
   * service against the clinician, and the attacker chose the URL. What must not happen is
   * the browser being handed to somebody else — so every destination on the page has to stay
   * on this origin.
   *
   * `safeNext` in `login-form.tsx` is what enforces the post-submit destination, and proving
   * THAT requires a successful sign-in and therefore a credential this project does not have.
   * `tests/unit/safe-next.test.ts` covers it; this is the reachable half.
   */
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Clinician sign-in')

  const destinations = await page.evaluate(() => [
    ...Array.from(document.querySelectorAll('a')).map((element) => element.href),
    ...Array.from(document.querySelectorAll('form')).map((element) => element.action),
  ])

  expect(destinations.length, 'the page has a skip link and a form to check').toBeGreaterThan(1)

  for (const destination of destinations) {
    const url = new URL(destination)

    /**
     * Origin and path, deliberately — not `toContain('evil.example')`, which is what this
     * test asserted first and which failed on a page that is behaving correctly.
     *
     * `HTMLAnchorElement.href` and `HTMLFormElement.action` are both resolved against the
     * document's URL, and the document's URL is `/login?next=https://evil.example/harvest`
     * because that is the address the attacker chose. So the skip link `<a href="#main">`
     * reads back as `…/login?next=https://evil.example/harvest#main`, and the form — which
     * has no `action`, submitting to itself through `onSubmit` — reads back as the same URL
     * without the fragment. Both strings contain the hostile host and neither is a way out
     * of this origin: one scrolls to `<main>`, the other is cancelled by `preventDefault`.
     *
     * A substring test on the whole resolved URL therefore cannot distinguish "the page
     * links somewhere hostile" from "the page is on a URL somebody typed a hostile string
     * into". `origin` plus `pathname` is where a navigation actually goes, so that is what
     * is asserted; the query and fragment are excluded on purpose, and the `next` value
     * riding along in the query of a same-origin form post is the intended mechanism —
     * `safeNext` runs on it server-side and again before `router.replace`.
     */
    expect(`${url.origin}${url.pathname}`, `${destination} must not leave this origin`).toBe(
      `${new URL(page.url()).origin}/login`,
    )
  }
})

test('a signed-out visitor gets no clinical data from the console APIs either', async ({ page }) => {
  /**
   * The gate has to hold on the data as well as on the pages. A redirect on `/doctor` with an
   * open `/api/doctor/*` is not a gate — it is a UI preference, and `fetch` does not honour UI
   * preferences.
   *
   * These are refused by the ROUTE rather than by the proxy, and the difference matters: the
   * proxy matches `/doctor`, and `/api/doctor/queue` does not start with `/doctor`, so
   * `requireStaff` inside each handler is the only thing standing here. That is precisely the
   * kind of per-route check that is easy to forget on the next endpoint, which is why the
   * assertion is on the status code and on the body being empty of records.
   */
  for (const path of ['/api/doctor/queue', '/api/doctor/intakes/any-id', '/api/admin/staff']) {
    const response = await page.request.get(path, { maxRedirects: 0 })
    const status = response.status()
    expect(
      status >= 400 || (status >= 300 && status < 400),
      `${path} answered ${status} to an anonymous request`,
    ).toBe(true)

    const body = await response.text()
    expect(body).not.toContain('"intakeId"')
    expect(body).not.toContain('"patient"')
  }
})
