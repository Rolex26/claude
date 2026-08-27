import { cpus } from 'node:os'

import { defineConfig, devices } from '@playwright/test'

/**
 * Playwright configuration.
 *
 * The end-to-end suite exists to prove the things a unit test cannot: that a
 * patient can complete an intake without a mouse, that the consent gate actually
 * blocks, and that no PHI reaches a client store (§10). Those are properties of
 * the running system, not of a function.
 *
 * ── One project, one device, on purpose ──────────────────────────────────────
 * A waiting-room kiosk is a KNOWN device: a 1080×1920 portrait panel, touch,
 * Chromium. Testing this app across five browsers and three viewports would be
 * theatre — we do not ship to Safari on a phone, so a Safari-on-a-phone failure
 * is noise. The one viewport that matters is the panel, and the second project
 * below is the doctor console on a normal landscape laptop. Nothing else is real.
 *
 * ── Why webServer runs a production build under NODE_ENV=test ─────────────────
 * The dev server permits `unsafe-eval` in its CSP (Fast Refresh needs it), so a
 * security assertion against `next dev` would prove the wrong thing — it tests a
 * policy the kiosk will never ship. `pnpm build && pnpm start` gives the real
 * bundle and the strict, nonce-based `script-src`.
 *
 * But the runtime env is NODE_ENV=test, NOT production, and that distinction is
 * load-bearing. src/proxy.ts derives two things SEPARATELY: `allowEval` is on
 * only in development, and `upgrade-insecure-requests` is added only in
 * production. Test lands in the gap on purpose — the strict script policy the
 * kiosk ships, WITHOUT the https upgrade that would rewrite every request to
 * this http://127.0.0.1 server and break the run. src/lib/env.ts also refuses
 * DEMO_MODE=true and the local-default DATABASE_URL/REDIS_URL/S3_* under
 * production; test permits the fixtures the suite needs. tests/unit/proxy.test.ts
 * pins this "test is neither development nor production" behaviour so it cannot
 * regress. `next` only DEFAULTS NODE_ENV (see node_modules/next/dist/bin/next),
 * so setting it here is honoured rather than overridden.
 *
 * ── Why the suite runs `next start` and not the standalone server ────────────
 * `next.config.ts` sets `output: 'standalone'`, so `next start` prints a warning on
 * every boot telling us to run `node .next/standalone/server.js` instead. That
 * warning is right about deployment and wrong about this file, and the reason is
 * one line of generated code: `.next/standalone/server.js` line 5 is
 * `process.env.NODE_ENV = 'production'`. The artefact pins it, unconditionally,
 * before anything else loads.
 *
 * So the standalone server cannot be driven by this suite at all. It was tried,
 * and it fails at boot in `src/lib/env.ts` — "MediKiosk refuses to start", eight
 * production rules at once, which is env.ts working correctly. Feeding it
 * production-shaped values would not rescue the run either: `APP_URL` would have to
 * be https, and `upgrade-insecure-requests` would then rewrite every request to
 * this http loopback server.
 *
 * `pnpm start:standalone` exists for the artefact, with `scripts/start-standalone.mjs`
 * reproducing the container's asset layout — `.next/static` and `public/` are NOT
 * traced into the standalone bundle and must be copied in, which is what the three
 * COPY lines in `Dockerfile` do. Verifying that layout is a production-env task and
 * this suite is not it. Stated plainly because it is a real gap: nothing here proves
 * the deployed artefact serves its own icons or its 48 prompt WAVs.
 */

const PORT = 3100
const BASE_URL = `http://127.0.0.1:${PORT}`

/**
 * Measured, not guessed. Playwright's default is half the cores, which assumes a cheap
 * page; a `kiosk` page is 1080×1920, `isMobile`, with a live WebGL canvas. On 20 cores:
 *
 *   --workers=1    44 passed,  3 failed   (a real bug, since fixed)
 *   --workers=4    47 passed,  0 failed   (3.6 min)
 *   --workers=5    38 passed,  9 failed   (5.4 min)
 *   default (10)   22 passed, 25 failed   (9.4 min)
 *
 * Divisor 5 rather than 4 because `cores/4` computes 5 here, which is over the cliff.
 * Past 4 the failures and the wall clock rise together — the extra worker buys nothing.
 *
 * Every failure past 4 was an assertion timeout with a silent server: no 4xx, no 5xx.
 * The machine was starved, not the app broken. Raising the global `expect` timeout would
 * have hidden the day a 5-second "press Begin, next screen appears" budget genuinely
 * stops being met, so the over-subscription is what is capped. Calibrated on one machine;
 * a slower box may need `--workers=2`.
 *
 * Since that calibration, one run of the now-51-test suite failed a single test at 4
 * workers — the consent screen's axe setup, timing out on "press Begin, consent title
 * appears" — and three re-runs (that test alone, its whole spec, the whole suite) passed.
 * So 4 is below the cliff rather than clear of it, and the honest reading of the table
 * above is that it was measured on a smaller suite.
 */
const KIOSK_WORKERS = Math.max(1, Math.floor(cpus().length / 5))

export default defineConfig({
  testDir: './tests/e2e',
  // A clinical flow is a sequence; a test that depends on order is a test that
  // hides state leaks. Each spec sets up its own intake.
  fullyParallel: true,
  // A stray `test.only` committed to a shared branch silently skips the rest of
  // the suite on CI. Refuse to run rather than pass a subset.
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 2 : 0,
  /**
   * Serial on CI, cores/5 locally — see `KIOSK_WORKERS` above for the measurement.
   *
   * One worker on CI because the webServer is a single Next process backed by one
   * set of fixtures, and parallel intakes against shared fixtures is a flake.
   */
  workers: process.env['CI'] ? 1 : KIOSK_WORKERS,

  reporter: process.env['CI']
    ? [['github'], ['html', { open: 'never' }]]
    : [['list'], ['html', { open: 'never' }]],

  // A patient-flow failure is hard to read from a stack trace; the trace viewer
  // shows the actual screen. On CI that is the first retry, which is cheap because
  // `retries` is 2 there. Locally `retries` is 0, so `on-first-retry` would capture
  // nothing ever — and a local flake that leaves no trace costs a whole run to
  // re-diagnose. So locally: keep the trace of anything that failed.
  use: {
    baseURL: BASE_URL,
    trace: process.env['CI'] ? 'on-first-retry' : 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    // The kiosk grants camera and microphone (documents and voice). Granting
    // them here means the permission prompt never blocks a headless run.
    permissions: ['camera', 'microphone'],
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
  },

  projects: [
    {
      name: 'kiosk',
      testMatch: /.*\.kiosk\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        // The actual panel. Portrait, touch, no mouse hover.
        viewport: { width: 1080, height: 1920 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'console',
      testMatch: /.*\.console\.spec\.ts/,
      // The doctor's laptop. Landscape, keyboard-first — the console is operated
      // between patients without looking down at a mouse.
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  webServer: {
    command: 'pnpm build && pnpm start',
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: !process.env['CI'],
    timeout: 180_000,
    // The suite needs the production BUNDLE with a test RUNTIME — see the header.
    // DEMO_MODE serves the seeded fixtures so no real Postgres, Redis or MinIO is
    // required to start; every adapter is pinned to `mock` so nothing external is
    // contacted even by accident. The two secrets are the right shape (32-char
    // session secret, 32 base64 bytes) and are deliberately NOT the .env.example
    // placeholders, so this config never trains anyone to copy a real one here.
    //
    // CSP_REPORT_ONLY is pinned false because src/lib/env.ts defaults it TRUE, and
    // report-only is exactly the mode in which a violation is reported and then
    // allowed. A suite that asserted against `content-security-policy-report-only`
    // would prove the header's wording while the browser executed whatever it
    // liked. tests/e2e/csp.kiosk.spec.ts reads the enforcing header by name and
    // would fail rather than fall back, so this cannot silently regress.
    //
    // ── The rate limit is raised, and this is not a workaround ──────────────────
    // The shipped default is 120 requests per 60 seconds per client, which is a
    // sensible ceiling for one patient at one kiosk. The whole suite is ONE client:
    // every worker drives 127.0.0.1 and the limiter keys on the address. A single
    // full intake is roughly fifty requests on its own — an intake POST, a consent
    // POST, three identity PATCHes and one `PUT /api/answers` per question across
    // forty-odd questions — so two consecutive walks exhaust the window and the
    // third patient is refused.
    //
    // That refusal is the app working. It was measured: a serial run produced six
    // 429s, four on `POST /api/intake` and two on `PUT /api/answers`, and they
    // surfaced as six test failures that looked like UI bugs — the kiosk sitting on
    // the welcome screen after Begin, and a question that would not advance. The
    // limiter is doing its job and the suite was accidentally testing it.
    //
    // So the ceiling is lifted here rather than lowered in the app, and it is lifted
    // rather than disabled: the limiter still runs, still keys, still counts, and a
    // bug that made it refuse the FIRST request would still fail the suite loudly.
    // Nothing asserts on the shipped numbers — `tests/unit/api.test.ts` builds the
    // `rateLimited()` error directly and does not read the env.
    env: {
      NODE_ENV: 'test',
      PORT: String(PORT),
      APP_URL: BASE_URL,
      DEMO_MODE: 'true',
      CSP_REPORT_ONLY: 'false',
      LLM_ADAPTER: 'mock',
      OCR_ADAPTER: 'mock',
      ASR_ADAPTER: 'mock',
      TTS_ADAPTER: 'mock',
      ABHA_ADAPTER: 'mock',
      SESSION_SECRET: 'e2e-only-session-secret-not-for-any-real-use',
      PHI_ENCRYPTION_KEY: 'ZTJlLW9ubHktZW5jcnlwdGlvbi1rZXktMzJieXRlcyE=',
      RATE_LIMIT_MAX_REQUESTS: '5000',
      RATE_LIMIT_WINDOW_SECONDS: '60',
    },
  },
})
