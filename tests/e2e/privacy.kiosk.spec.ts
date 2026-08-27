/**
 * §2's storage rule, checked against the browser rather than against the source.
 *
 * "Never put a token, ABHA number, patient name, health data or OTP in localStorage,
 * sessionStorage, IndexedDB or a URL." Every module in `src/store` was written to that rule —
 * the Zustand store has no `persist` middleware, `store/client.ts` sends state in bodies, and
 * `lib/session.ts` sets HttpOnly cookies. A grep proves all of that about the code we wrote.
 * It proves nothing about React, Next's router, a Radix primitive, or the day somebody adds a
 * "remember my language" convenience. This spec asks the browser what it is holding after a
 * real, completed intake, which is the only place the answer is authoritative.
 *
 * ── The needles are distinctive on purpose ──────────────────────────────────
 * The patient's name and the free-text answer below are strings that occur nowhere else in
 * the application, so a substring hit is a real leak and not a coincidental match on a common
 * word. The age is deliberately NOT among them: two digits collide with chunk hashes and
 * timestamps, and a needle that can match by accident is a test that will one day be silenced
 * rather than believed.
 *
 * ── Empty stores are asserted, and so is the absence of each needle ──────────
 * Both, because they fail differently. "The stores are empty" catches the whole class at once
 * and is the assertion that will break first. The needle scan is what survives the day
 * something legitimately non-sensitive gets stored — a theme preference, a Next router cache
 * key — and the reviewer relaxes the emptiness assertion. At that point the scan is the rule
 * that still says what §2 says.
 */

import { expect, test } from '@playwright/test'

import {
  ACCESS_CODE_PATTERN,
  EN,
  accessCodeOnScreen,
  advanceQuestion,
  answerQuestion,
  bareAccessCode,
  beginIntake,
  driver,
  fillIdentity,
  finishEarly,
  grantConsent,
  openKiosk,
  submitToDoctor,
} from './support/kiosk'

test.describe.configure({ timeout: 300_000 })

/** Strings that exist nowhere in the app, so any hit is this patient's data. */
const NAME = 'Zephyrine Quilltop'
const COMPLAINT = 'Sharp pain behind my left ear since the Thursday market.'

type ClientState = {
  readonly local: readonly string[]
  readonly session: readonly string[]
  readonly databases: readonly string[]
  readonly cookie: string
  readonly href: string
  readonly resources: readonly string[]
}

/**
 * Everything a script running on the page can see, flattened.
 *
 * Keys AND values for the two web storages: a leak is just as real when the patient's name is
 * the key. `performance.getEntriesByType('resource')` is in here because §2 bans PHI in a URL
 * and a fetch URL is a URL — it is also the one place a leak would be invisible to every other
 * check, since the request completes and the entry is all that is left of it.
 */
const readClientState = async (): Promise<ClientState> => {
  const flatten = (store: Storage): string[] => {
    const out: string[] = []
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index)
      if (key === null) continue
      out.push(key, store.getItem(key) ?? '')
    }
    return out
  }

  const databases =
    'databases' in indexedDB
      ? (await indexedDB.databases()).map((info) => info.name ?? '')
      : []

  return {
    local: flatten(window.localStorage),
    session: flatten(window.sessionStorage),
    databases,
    cookie: document.cookie,
    href: window.location.href,
    resources: performance.getEntriesByType('resource').map((entry) => entry.name),
  }
}

test('a completed intake leaves nothing about the patient in the browser', async ({
  page,
  context,
}) => {
  const d = driver(page, 'tap')

  await openKiosk(page)
  await beginIntake(page, d)
  await grantConsent(page, d, [])
  await fillIdentity(page, d, { name: NAME, ageYears: '58', sex: 'sexOther' })

  /** The first question is the presenting complaint, and it is free text. */
  await answerQuestion(page, d, { text: COMPLAINT })
  await advanceQuestion(page, d)

  await finishEarly(page, d)
  await submitToDoctor(page, d)

  const code = await accessCodeOnScreen(page)
  expect(code).toMatch(ACCESS_CODE_PATTERN)

  const state = await page.evaluate(readClientState)

  /** The blunt assertion first: nothing at all is stored, which is the design. */
  expect(state.local).toEqual([])
  expect(state.session).toEqual([])
  expect(state.databases).toEqual([])

  /**
   * And no cookie is readable from script. Every cookie this app sets carries HttpOnly (see
   * `lib/session.ts`), so the correct value here is the empty string — a non-empty one means
   * something set a cookie without the flag, whatever it happens to contain today.
   */
  expect(state.cookie).toBe('')

  /** No query string and no fragment: the address bar is a place PHI is forbidden to be. */
  const address = new URL(state.href)
  expect(address.search).toBe('')
  expect(address.hash).toBe('')

  /**
   * Both forms of the code are needles. The screen prints `Y6B-Z77` and the server holds
   * `Y6BZ77`, so a leak would be written in the second form while this test was handed the
   * first — searching only for what was on screen would miss it entirely.
   */
  const needles = [NAME, COMPLAINT, code, bareAccessCode(code)] as const
  const haystack = [
    ...state.local,
    ...state.session,
    ...state.databases,
    state.cookie,
    state.href,
    ...state.resources,
  ].join('\n')

  for (const needle of needles) {
    expect(
      haystack,
      `client-visible state must not contain ${JSON.stringify(needle)}`,
    ).not.toContain(needle)
  }

  /**
   * The cookie jar as the browser holds it, not as script sees it. This is where the session
   * cookie actually is, so it is the only place its flags can be checked — and the value is
   * `signSessionId(id)`, an opaque identifier and a signature, which is why the needle scan
   * runs over it too.
   */
  const cookies = await context.cookies()
  expect(cookies.length).toBeGreaterThan(0)
  for (const cookie of cookies) {
    expect(cookie.httpOnly, `${cookie.name} must be HttpOnly`).toBe(true)
    expect(cookie.sameSite, `${cookie.name} must be SameSite=Lax`).toBe('Lax')
    expect(cookie.path).toBe('/')
    for (const needle of needles) {
      expect(cookie.value).not.toContain(needle)
    }
  }
})

test('the kiosk URL never carries the session, the code or anything about the patient', async ({
  page,
}) => {
  const d = driver(page, 'tap')

  /**
   * The whole flow lives at one address. That is a deliberate architectural choice rather
   * than an accident of using a store: a phase in the path would put "this patient is on the
   * consent screen" in the browser's history, and an id in the query would put a handle to
   * their record there. Every URL the main frame visits is recorded and checked, not just the
   * last one, because a redirect that bounced through `/kiosk?intake=…` would be invisible by
   * the time the intake finished.
   *
   * The listener is armed BEFORE the first navigation, and that is the whole point of the
   * `seen.length` guard below. Attached after `openKiosk`, it recorded nothing at all — the
   * kiosk never navigates again, so the loop had no URLs to check and the test passed while
   * asserting nothing. Recording the opening `goto` means the guard is satisfied by a real
   * navigation, and a future redirect would be recorded rather than assumed absent.
   */
  const seen: string[] = []
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) seen.push(frame.url())
  })

  await openKiosk(page)
  await beginIntake(page, d)
  await grantConsent(page, d, ['abhaLinkage'])
  await fillIdentity(page, d, { name: NAME, ageYears: '31', sex: 'sexFemale' })
  await answerQuestion(page, d, { text: COMPLAINT })

  expect(page.url()).toMatch(/\/kiosk$/)
  expect(seen.length).toBeGreaterThan(0)
  for (const url of seen) {
    expect(url).not.toContain('Zephyrine')
    expect(new URL(url).search).toBe('')
  }
})

test('the ABHA address never travels beside an Aadhaar number, in the URL or anywhere else', async ({
  page,
}) => {
  const d = driver(page, 'tap')

  await openKiosk(page)
  await beginIntake(page, d)
  await grantConsent(page, d, ['abhaLinkage'])

  /**
   * §2 again, and the sharpest version of it: "Never store an Aadhaar number in our database;
   * store the resulting ABHA address only." The identity screen with linkage granted is the
   * one place in the kiosk where somebody could plausibly add an Aadhaar field, so the
   * assertion is that the field does not exist rather than that it is handled carefully. An
   * OTP box is the same class of thing — it appears only after "send code" and its value is
   * never carried in a URL.
   */
  const abha = page.getByLabel(EN.identity.abhaAddress, { exact: true })
  await expect(abha).toBeVisible()
  await expect(page.getByLabel(/aadhaar/i)).toHaveCount(0)
  await expect(page.getByPlaceholder(/aadhaar/i)).toHaveCount(0)

  const state = await page.evaluate(readClientState)
  expect(state.local).toEqual([])
  expect(state.session).toEqual([])
  expect(state.cookie).toBe('')
})
