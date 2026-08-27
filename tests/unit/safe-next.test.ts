import { describe, expect, it } from 'vitest'

import { safeNext } from '@/components/staff/login-form'

/**
 * The open-redirect gate.
 *
 * `safeNext` is the only thing standing between `?next=` — a value that arrives through the
 * address bar and is therefore attacker-controlled — and a `router.replace`. Get it wrong
 * and the hospital has a phishing primitive on its own domain: a link that shows the real
 * MediKiosk login form, takes a real password, and hands the browser to somebody else.
 *
 * It also contains the console's single type assertion. That cast is what tells the compiler
 * the returned string is a route, and it is only true because the checks below hold at
 * runtime — so the checks are exactly what needs a test. Without one, the assertion is a
 * promise with nothing behind it.
 *
 * ── Why the payloads are spelled out rather than generated ───────────────────
 * Every case here is a shape that has been used against a real login page. A property-based
 * generator would produce more strings and would not produce `//evil.example`, `/\evil`, or
 * a scheme with an embedded newline, because those are not random — they are what people
 * try. The list is the value.
 */

const QUEUE = '/doctor'

describe('safeNext falls back to the queue', () => {
  /**
   * `//host` is the one worth naming. It passes `startsWith('/')`, reads as a path, and a
   * browser resolves it as a protocol-relative URL to another origin — which is to say it
   * is the exact bug an unwary `startsWith('/')` check ships.
   */
  const HOSTILE = [
    ['undefined', undefined],
    ['empty', ''],
    ['protocol-relative', '//evil.example/x'],
    ['protocol-relative with credentials', '//user:pass@evil.example'],
    ['triple slash', '///evil.example'],
    ['absolute http', 'http://evil.example/doctor'],
    ['absolute https', 'https://evil.example/doctor'],
    ['scheme-only', 'javascript:alert(1)'],
    ['data url', 'data:text/html,<script>alert(1)</script>'],
    ['backslash host', '/\\evil.example'],
    ['backslash anywhere', '/doctor\\..\\admin'],
    ['no leading slash', 'doctor'],
    ['relative traversal', '../admin'],
    ['a route outside the console', '/kiosk'],
    ['the login page itself', '/login'],
    ['the API', '/api/doctor/queue'],
    ['a prefix that only looks right', '/doctorate'],
    ['a prefix that only looks right, admin', '/administrator'],
    ['tab-separated scheme', '\thttps://evil.example'],
    ['leading newline', '\n/doctor'],
  ] as const

  it.each(HOSTILE)('%s', (_label, value) => {
    expect(safeNext(value)).toBe(QUEUE)
  })
})

describe('safeNext keeps a legitimate destination', () => {
  const ALLOWED = [
    ['the queue', '/doctor', '/doctor'],
    ['a chart', '/doctor/8f1c0f7e-1f1a-4c62-9f3e-2b6a5d9c0e11', '/doctor/8f1c0f7e-1f1a-4c62-9f3e-2b6a5d9c0e11'],
    ['the admin console', '/admin', '/admin'],
  ] as const

  it.each(ALLOWED)('%s', (_label, value, expected) => {
    expect(safeNext(value)).toBe(expected)
  })
})

/**
 * ── The query string is dropped, and that is the requirement, not a side effect ──
 * §10 forbids anything sensitive from appearing in a URL, and `?next=` is a URL that gets
 * logged by every proxy between the browser and us. `src/proxy.ts` therefore forwards a
 * pathname only. This asserts the second half of that contract: even if something did
 * append a query string, it does not survive the round trip.
 */
describe('safeNext returns a pathname only', () => {
  it.each([
    ['a query string', '/doctor?mine=true'],
    ['a hash', '/doctor#top'],
    ['both', '/doctor?mine=true#top'],
    ['a query on a chart', '/doctor/abc?locale=hi'],
  ])('%s is stripped', (_label, value) => {
    expect(safeNext(value)).not.toContain('?')
    expect(safeNext(value)).not.toContain('#')
  })

  it('keeps the path that carried the query', () => {
    expect(safeNext('/doctor/abc?locale=hi')).toBe('/doctor/abc')
  })
})

/**
 * A returned value is always something this app can navigate to. Asserting the shape rather
 * than a specific list is what makes this survive a new staff route being added: whatever
 * comes back must still be a single-slash-rooted path with no scheme, no backslash and no
 * query.
 */
describe('safeNext output shape', () => {
  const EVERY_INPUT = [
    undefined,
    '',
    '/doctor',
    '/admin',
    '//evil.example',
    'https://evil.example',
    '/doctor/x?y=1',
    '/kiosk',
    '/doctor\\admin',
  ]

  it.each(EVERY_INPUT.map((value) => [String(value), value] as const))(
    'for %s',
    (_label, value) => {
      const result = safeNext(value)
      expect(result.startsWith('/')).toBe(true)
      expect(result.startsWith('//')).toBe(false)
      expect(result).not.toContain('\\')
      expect(result).not.toContain(':')
      expect(result).not.toContain('?')
      expect(result).not.toContain('#')
    },
  )
})
