/**
 * The Content-Security-Policy, read off the wire.
 *
 * `src/proxy.ts` builds the policy and `tests/unit/proxy.test.ts` checks the string it
 * returns. Neither of those proves the header reaches the browser: a `middleware.ts` in Next
 * 16 is silently a no-op, a matcher can exclude a path by accident, and a hosting layer can
 * strip a header. This spec asks the running server, on the document a patient actually loads.
 *
 * ── The header NAME is the first assertion, and it is the important one ──────
 * `env.CSP_REPORT_ONLY` defaults to TRUE, and report-only means the browser reports a
 * violation and then allows it. A suite that accepted either header name would pass while
 * every directive below was advisory. `playwright.config.ts` pins it false for exactly this
 * reason and this test is what makes the pin load-bearing.
 *
 * ── `wasm-unsafe-eval` is not `unsafe-eval`, and the difference is asserted ───
 * tesseract.js needs WebAssembly compilation, which is the on-prem OCR path and therefore the
 * default. `'wasm-unsafe-eval'` permits that and nothing else. `'unsafe-eval'` — which would
 * re-enable `eval()` on JavaScript — appears under `NODE_ENV=development` alone, and the
 * suite runs under `NODE_ENV=test` precisely so that this can be checked on the real bundle.
 * The naive `policy.includes("'unsafe-eval'")` would match inside `'wasm-unsafe-eval'`, so the
 * check is against the tokenised directive.
 */

import { expect, test, type Page } from '@playwright/test'

import {
  KIOSK_PATH,
  answerQuestion,
  advanceQuestion,
  beginIntake,
  driver,
  fillIdentity,
  grantConsent,
  openKiosk,
} from './support/kiosk'

test.describe.configure({ timeout: 240_000 })

const ENFORCING = 'content-security-policy'
const REPORT_ONLY = 'content-security-policy-report-only'

/** The policy split into `directive -> tokens`, so a token can be matched exactly. */
const directivesOf = (policy: string): ReadonlyMap<string, readonly string[]> => {
  const map = new Map<string, readonly string[]>()
  for (const part of policy.split(';')) {
    const tokens = part.trim().split(/\s+/).filter((token) => token.length > 0)
    const [name, ...rest] = tokens
    if (name === undefined) continue
    map.set(name, rest)
  }
  return map
}

const policyOf = async (page: Page, path: string): Promise<string> => {
  const response = await page.goto(path)
  expect(response, `no response for ${path}`).not.toBeNull()
  const headers = response === null ? {} : response.headers()

  /** Report-only must be absent, not merely accompanied by the enforcing one. */
  expect(headers[REPORT_ONLY]).toBeUndefined()
  const policy = headers[ENFORCING]
  expect(policy, `${path} was served without an enforcing CSP`).toBeDefined()
  return policy ?? ''
}

test('the kiosk document is served with an enforcing, nonce-based policy', async ({ page }) => {
  const policy = await policyOf(page, KIOSK_PATH)
  const directives = directivesOf(policy)

  expect(directives.get('default-src')).toEqual(["'self'"])

  const script = directives.get('script-src') ?? []
  expect(script).toContain("'self'")
  expect(script).toContain("'strict-dynamic'")
  expect(script).toContain("'wasm-unsafe-eval'")
  /** Token equality, not substring: `'wasm-unsafe-eval'` contains the shorter string. */
  expect(script).not.toContain("'unsafe-eval'")
  expect(script.filter((token) => token.startsWith("'nonce-"))).toHaveLength(1)

  /** §10, verbatim. A kiosk in a hospital corridor must not be frameable. */
  expect(directives.get('frame-ancestors')).toEqual(["'none'"])
  expect(directives.get('object-src')).toEqual(["'none'"])
  expect(directives.get('base-uri')).toEqual(["'self'"])
  expect(directives.get('form-action')).toEqual(["'self'"])
  expect(directives.get('frame-src')).toEqual(["'none'"])

  /**
   * `connect-src 'self'` is the architectural commitment: document and audio bytes are
   * fetched through our own routes rather than from a presigned MinIO URL, so no storage
   * origin is ever named here. A storage host appearing in this directive means the app
   * started handing patients' scans to the browser from somewhere we cannot log.
   */
  expect(directives.get('connect-src')).toEqual(["'self'"])
  expect(directives.get('font-src')).toEqual(["'self'"])

  /**
   * Absent under `NODE_ENV=test` on purpose — it would rewrite every request to this
   * `http://127.0.0.1` server. `proxy.ts` derives it from `production` alone, separately from
   * the eval decision, and this is the assertion that keeps the two boundaries apart.
   */
  expect(directives.has('upgrade-insecure-requests')).toBe(false)

  /** A policy nobody hears about is a policy nobody fixes. */
  expect(directives.get('report-uri')).toEqual(['/api/csp-report'])
  expect(directives.get('report-to')).toEqual(['csp-endpoint'])
})

test('the reporting endpoint header names an endpoint on this origin', async ({ page }) => {
  const response = await page.goto(KIOSK_PATH)
  const endpoints = response?.headers()['reporting-endpoints'] ?? ''
  expect(endpoints).toContain('csp-endpoint=')
  expect(endpoints).toContain('/api/csp-report')

  /**
   * And it answers, so a violation is recorded rather than dropped.
   *
   * This POST is why a run of this suite prints one `csp violation` warn line naming
   * `script-src`, `blockedUri: "inline"` and `documentUri: "/kiosk"`. Nothing was blocked
   * and no browser reported anything: the body below is fabricated here, by hand, to prove
   * the endpoint parses a report and records it. `sourceFile`, `line` and `disposition` come
   * out null and `hadSample` false because this synthetic report carries none of those
   * fields, which is what distinguishes it from a real one at a glance.
   *
   * Worth stating plainly, because that log line reads like a genuine policy failure when
   * you meet it while grepping the server output, and it cost a real investigation once.
   * `a patient can walk the whole kiosk without a single policy violation` below is the test
   * that would fail if the browser ever did block a script — it reads the reports back and
   * asserts the list is empty.
   */
  const report = await page.request.post('/api/csp-report', {
    headers: { 'content-type': 'application/csp-report' },
    data: {
      'csp-report': {
        'document-uri': `${KIOSK_PATH}`,
        'violated-directive': 'script-src',
        'blocked-uri': 'inline',
      },
    },
  })
  expect(report.status(), 'the CSP report endpoint must accept a report').toBeLessThan(300)
})

test('the nonce is fresh per request and is the one the scripts carry', async ({ page }) => {
  const first = await policyOf(page, KIOSK_PATH)

  /**
   * Chrome hides the `nonce` content attribute from `getAttribute` once the document is
   * parsed — that is the CSP spec's nonce-hiding behaviour, and it is why this reads the
   * `.nonce` IDL property instead. A test using `getAttribute('nonce')` would see empty
   * strings and conclude the nonce was missing.
   */
  const carried = await page.evaluate(() =>
    Array.from(document.querySelectorAll('script')).map((element) => element.nonce),
  )
  const fromHeader = (directivesOf(first).get('script-src') ?? [])
    .find((token) => token.startsWith("'nonce-"))
    ?.slice("'nonce-".length, -1)

  expect(fromHeader).toBeDefined()
  expect(carried.filter((value) => value.length > 0)).not.toHaveLength(0)
  for (const value of carried.filter((entry) => entry.length > 0)) {
    expect(value).toBe(fromHeader)
  }

  /**
   * A second load gets a different nonce. A nonce reused across requests is worth nothing —
   * an attacker who reads one page can then inject a script that any later page will run.
   */
  const second = await policyOf(page, KIOSK_PATH)
  expect(second).not.toBe(first)
})

/**
 * Collect `securitypolicyviolation` events for the life of the page.
 *
 * Installed before any application script runs. Under an enforcing policy a violation is also
 * a broken feature, so this catches the class of bug where a third-party dependency starts
 * injecting a nonce-less script and the kiosk quietly loses a control rather than erroring.
 */
const watchViolations = async (page: Page): Promise<() => Promise<readonly string[]>> => {
  await page.addInitScript(() => {
    const store: string[] = []
    ;(window as unknown as { __violations: string[] }).__violations = store
    document.addEventListener('securitypolicyviolation', (event) => {
      store.push(`${event.violatedDirective} ← ${event.blockedURI}`)
    })
  })

  return async () =>
    page.evaluate(() => (window as unknown as { __violations?: string[] }).__violations ?? [])
}

test('a patient can walk the whole kiosk without a single policy violation', async ({ page }) => {
  const violations = await watchViolations(page)
  const d = driver(page, 'tap')

  await openKiosk(page)
  await beginIntake(page, d)
  await grantConsent(page, d, ['documentUpload'])
  await fillIdentity(page, d, { name: 'Policy Patient', ageYears: '45', sex: 'sexMale' })

  /** A handful of questions is enough: the scene, the store and the router are all mounted. */
  for (let step = 0; step < 4; step += 1) {
    await answerQuestion(page, d)
    await advanceQuestion(page, d)
  }

  expect(await violations()).toEqual([])
})

test('the style-src concession is still necessary', async ({ page }) => {
  const policy = await policyOf(page, KIOSK_PATH)
  const style = (directivesOf(policy).get('style-src') ?? []).join(' ')

  /**
   * `proxy.ts` keeps `'unsafe-inline'` for styles and marks it `[CHECK]`: Next injects inline
   * styles and drei's overlays inject more, and none of them carry our nonce. This test is the
   * canary that tells us when that stops being true.
   *
   * It counts what the policy is currently paying for. If the count reaches zero, the
   * concession has become unnecessary and the correct action is to tighten `style-src` in
   * `proxy.ts` — so the assertion below fails in that case, deliberately, with instructions.
   * Deleting this test to make it green would throw away the only signal that the one real
   * weakness in the policy can be closed.
   */
  const inline = await page.evaluate(() => ({
    styleElements: Array.from(document.querySelectorAll('style')).filter(
      (element) => element.nonce.length === 0,
    ).length,
    styleAttributes: document.querySelectorAll('[style]').length,
  }))

  test.info().annotations.push({
    type: 'style-src',
    description: `${inline.styleElements} nonce-less <style>, ${inline.styleAttributes} [style] attributes`,
  })

  if (inline.styleElements === 0 && inline.styleAttributes === 0) {
    expect(
      style,
      "no nonce-less inline style is left on this page — drop 'unsafe-inline' from style-src in src/proxy.ts",
    ).not.toContain("'unsafe-inline'")
  } else {
    expect(style).toContain("'self'")
  }
})
