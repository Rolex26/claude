import { expect, test, type Page } from '@playwright/test'

import {
  HOUSE,
  KIOSK_PATH,
  advanceQuestion,
  answerQuestion,
  beginIntake,
  driver,
  fillIdentity,
  finishEarly,
  grantConsent,
  heading,
  openKiosk,
  submitToDoctor,
} from './support/kiosk'

test.describe.configure({ timeout: 300_000 })

const NAME = 'Peregrine Ashdown'
const COMPLAINT = 'A dull ache in both knees that is worse on the stairs.'

// `ready` only means a registration is active; `controller` means this page's
// requests actually pass through the worker, which every assertion here needs.
const workerControlling = async (page: Page): Promise<void> => {
  await page.waitForFunction(
    async () => {
      await navigator.serviceWorker.ready
      return navigator.serviceWorker.controller !== null
    },
    undefined,
    { timeout: 30_000 },
  )
}

// Every cache the origin holds, not just ours — a leak one cache over still leaks.
const cachedUrls = (page: Page): Promise<string[]> =>
  page.evaluate(async () => {
    const names = await caches.keys()
    const urls: string[] = []
    for (const name of names) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) urls.push(request.url)
    }
    return urls
  })

const cacheNames = (page: Page): Promise<string[]> => page.evaluate(() => caches.keys())

test('the worker registers, and its scope stops at the kiosk', async ({ page }) => {
  await openKiosk(page)
  await workerControlling(page)

  const registration = await page.evaluate(async () => {
    const active = await navigator.serviceWorker.ready
    return {
      scope: active.scope,
      script: active.active?.scriptURL ?? null,
      state: active.active?.state ?? null,
    }
  })

  expect(registration.state).toBe('activated')
  expect(registration.script).toMatch(/\/sw\.js$/)
  // No trailing slash: scope matches by URL prefix, and `/kiosk/` would exclude the
  // kiosk page itself, which lives at exactly `/kiosk`.
  expect(new URL(registration.scope).pathname).toBe(KIOSK_PATH)
})

test('a completed intake puts nothing from /api/ into any cache', async ({ page }) => {
  const d = driver(page, 'tap')

  await openKiosk(page)
  await workerControlling(page)

  await beginIntake(page, d)
  await grantConsent(page, d, ['aiSummary', 'abhaLinkage'])
  await fillIdentity(page, d, { name: NAME, ageYears: '64', sex: 'sexMale' })
  await answerQuestion(page, d, { text: COMPLAINT })
  await advanceQuestion(page, d)
  await finishEarly(page, d)
  await submitToDoctor(page, d)

  const urls = await cachedUrls(page)

  for (const url of urls) {
    expect(new URL(url).pathname, `no /api/ response may be cached: ${url}`).not.toMatch(
      /^\/api\//,
    )
  }

  // Extensionless paths too — a cached `/kiosk` has no extension to match on.
  const documents = urls.filter((url) => {
    const { pathname } = new URL(url)
    return pathname.endsWith('.html') || !pathname.slice(1).includes('.')
  })
  expect(documents.map((url) => new URL(url).pathname)).toEqual(['/offline.html'])

  const haystack = urls.join('\n')
  expect(haystack).not.toContain('Peregrine')
  expect(haystack).not.toContain('knees')
})

test('the assets a kiosk needs to speak are cached, and nothing else is', async ({ page }) => {
  await openKiosk(page)
  await workerControlling(page)

  // /audio/ is cached on use, not precached, so a fresh panel holds nothing until a
  // screen plays something. Without this the two rules above would also be satisfied
  // by a worker that failed to install.
  const audioUrl = '/audio/prompts/en/welcome.wav'
  const status = await page.evaluate(async (url) => {
    const response = await fetch(url)
    return response.status
  }, audioUrl)
  expect(status).toBe(200)

  await expect
    .poll(async () => (await cachedUrls(page)).map((url) => new URL(url).pathname), {
      timeout: 15_000,
    })
    .toContain(audioUrl)

  const urls = await cachedUrls(page)
  const paths = urls.map((url) => new URL(url).pathname)

  // /models/ and /posters/ are excluded from the proxy matcher but absent from this
  // allowlist on purpose: neither directory exists yet, and cache-first on a
  // multi-megabyte .glb is a decision to make when there is a file to measure.
  const allowed = ['/offline.html', '/_next/static/', '/icons/', '/audio/']
  for (const path of paths) {
    expect(
      allowed.some((prefix) => path === prefix || path.startsWith(prefix)),
      `${path} is cached but is not on sw.js's allowlist`,
    ).toBe(true)
  }

  const names = await cacheNames(page)
  expect(names.length).toBeGreaterThan(0)
  for (const name of names) expect(name).toMatch(/^medikiosk-(shell|assets)-v\d+$/)

  const origin = new URL(page.url()).origin
  for (const url of urls) expect(new URL(url).origin).toBe(origin)
})

test('a kiosk that loses the network gets the offline page, and recovers when it returns', async ({
  page,
  context,
}) => {
  await openKiosk(page)
  await workerControlling(page)

  await context.setOffline(true)
  await page.goto(KIOSK_PATH)

  // English only, per offline.html's header: no translation layer is available
  // offline and a machine-drafted line would break the review discipline.
  await expect(heading(page)).toHaveText('You are offline')
  expect(page.url()).toContain(KIOSK_PATH)

  // Served from cache with a long-stale nonce, so a script here would be blocked
  // however it arrived. Inertness is the requirement, not a simplification.
  expect(await page.locator('script').count()).toBe(0)

  // The page promises the patient it returns on its own; this is the only mechanism
  // behind that promise.
  await expect(page.locator('meta[http-equiv="refresh"]')).toHaveAttribute('content', '20')

  await context.setOffline(false)
  await page.goto(KIOSK_PATH)

  // House language, not EN — a fresh document means a fresh store, which is what a
  // shared kiosk should do with the last patient's language choice.
  await expect(heading(page)).toHaveText(HOUSE.welcome.title)
})
