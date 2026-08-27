import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { unstable_doesMiddlewareMatch, getRedirectUrl } from 'next/experimental/testing/server'
import { NONCE_HEADER, STAFF_SESSION_COOKIE, config, proxy } from '@/proxy'

/**
 * The proxy is the only place the CSP exists, so it is the only place the CSP can
 * be tested. Everything here is a property that silently degrades: an
 * `unsafe-inline` added to unblock a library, a matcher widened during a refactor,
 * a nonce that stops being per-request because someone hoisted it to module scope
 * to "avoid the allocation". None of those break a page. All of them break the
 * policy.
 *
 * The header names asserted below (`x-middleware-request-*`) are Next's internal
 * encoding for `NextResponse.next({ request: { headers } })`, verified by probing
 * the installed version rather than recalled. Next strips them before the response
 * reaches a browser; they are how the nonce travels *upstream* to the Server
 * Component that renders `<script nonce>`. If a Next upgrade changes that
 * encoding, this file is where it surfaces.
 */

const requestFor = (path: string, init?: { cookies?: Record<string, string> }) => {
  const request = new NextRequest(new Request(`https://kiosk.example${path}`))
  for (const [name, value] of Object.entries(init?.cookies ?? {})) {
    request.cookies.set(name, value)
  }
  return request
}

/** Pulls a single directive out of the policy string. */
const directive = (policy: string, name: string): string | undefined =>
  policy
    .split(';')
    .map((part) => part.trim())
    .find((part) => part === name || part.startsWith(`${name} `))

const policyOf = (response: Response): string => {
  const policy =
    response.headers.get('content-security-policy') ??
    response.headers.get('content-security-policy-report-only')
  expect(policy, 'a matched response must carry a policy under one header or the other')
    .not.toBeNull()
  return policy ?? ''
}

describe('matcher', () => {
  const matches = (url: string) =>
    unstable_doesMiddlewareMatch({ config, url: `https://kiosk.example${url}` })

  it('covers every document and API route', () => {
    for (const path of [
      '/',
      '/kiosk',
      '/kiosk/start',
      '/doctor/ik_123',
      '/login',
      '/api/intake',
      '/api/csp-report',
      // Served by the service worker, but still an HTML document that needs a
      // policy — deliberately NOT in the exclusion list.
      '/offline.html',
    ]) {
      expect(matches(path), `${path} must be matched`).toBe(true)
    }
  })

  it('skips build output and static media, which get their headers from next.config', () => {
    for (const path of [
      '/_next/static/chunks/main.js',
      '/_next/image?url=%2Ficons%2Ficon-192.png&w=256&q=75',
      '/favicon.ico',
      '/icons/icon-512.png',
      '/models/pot.glb',
      '/posters/scene-01.webp',
      '/audio/prompts/hi/welcome.mp3',
    ]) {
      expect(matches(path), `${path} must not be matched`).toBe(false)
    }
  })

  /**
   * Not an exclusion oversight. Next invokes proxy for `_next/data` regardless of
   * the matcher, on purpose, so that gating a page cannot leave its data route
   * open. Asserted so nobody "fixes" it by adding an exclusion that does nothing.
   */
  it('matches the data route that carries a gated page payload', () => {
    expect(matches('/_next/data/build-id/doctor/ik_123.json')).toBe(true)
  })
})

describe('content security policy', () => {
  it('scopes script execution to the nonce, with strict-dynamic and no inline escape', () => {
    const response = proxy(requestFor('/kiosk/start'))
    const scriptSrc = directive(policyOf(response), 'script-src')
    expect(scriptSrc).toBeDefined()
    expect(scriptSrc).toMatch(/'nonce-[0-9a-f]{32}'/)
    expect(scriptSrc).toContain("'strict-dynamic'")
    // The two that would make the nonce decorative.
    expect(scriptSrc).not.toContain("'unsafe-inline'")
    expect(scriptSrc).not.toMatch(/(?<!wasm-)'unsafe-eval'/)
  })

  it('allows wasm compilation without allowing eval — tesseract.js needs the first only', () => {
    const scriptSrc = directive(policyOf(proxy(requestFor('/kiosk/documents'))), 'script-src')
    expect(scriptSrc).toContain("'wasm-unsafe-eval'")
  })

  it('sets the four directives §10 names explicitly', () => {
    const policy = policyOf(proxy(requestFor('/')))
    expect(directive(policy, 'default-src')).toBe("default-src 'self'")
    expect(directive(policy, 'frame-ancestors')).toBe("frame-ancestors 'none'")
    expect(directive(policy, 'object-src')).toBe("object-src 'none'")
    expect(directive(policy, 'base-uri')).toBe("base-uri 'self'")
  })

  it('keeps document and audio fetches on our own origin', () => {
    // If this ever needs the storage origin, the download path has stopped going
    // through the API and stopped being auditable. That is the real regression.
    expect(directive(policyOf(proxy(requestFor('/'))), 'connect-src')).toBe(
      "connect-src 'self'",
    )
  })

  it('points at a report endpoint under both the old and new mechanisms', () => {
    const response = proxy(requestFor('/'))
    const policy = policyOf(response)
    expect(directive(policy, 'report-uri')).toContain('/api/csp-report')
    expect(directive(policy, 'report-to')).toBe('report-to csp-endpoint')
    expect(response.headers.get('reporting-endpoints')).toBe(
      'csp-endpoint="https://kiosk.example/api/csp-report"',
    )
  })

  it('mints a fresh nonce per request', () => {
    const nonces = new Set(
      Array.from({ length: 50 }, () => {
        const scriptSrc = directive(policyOf(proxy(requestFor('/'))), 'script-src') ?? ''
        return /'nonce-([0-9a-f]{32})'/.exec(scriptSrc)?.[1]
      }),
    )
    expect(nonces.size).toBe(50)
    expect(nonces.has(undefined)).toBe(false)
  })

  it('hands the nonce upstream to the renderer, not outward to the browser', () => {
    const response = proxy(requestFor('/'))
    const override = response.headers.get('x-middleware-override-headers') ?? ''
    expect(override.split(',')).toContain(NONCE_HEADER)

    const forwarded = response.headers.get(`x-middleware-request-${NONCE_HEADER}`)
    expect(forwarded).toMatch(/^[0-9a-f]{32}$/)
    // The nonce in the policy and the nonce the layout will read must be the same
    // value, or every script on the page is blocked.
    expect(policyOf(response)).toContain(`'nonce-${forwarded}'`)

    // And it is not set as a plain response header, which would send it to the client.
    expect(response.headers.get(NONCE_HEADER)).toBeNull()
  })
})

describe('request id', () => {
  it('forwards an id upstream and echoes it to the client', () => {
    const response = proxy(requestFor('/api/intake'))
    const forwarded = response.headers.get('x-middleware-request-x-request-id')
    expect(forwarded).toMatch(/^[0-9a-f-]{36}$/)
    expect(response.headers.get('x-request-id')).toBe(forwarded)
  })
})

describe('staff gate', () => {
  it('redirects an uncredentialled staff request to login', () => {
    const response = proxy(requestFor('/doctor/ik_123'))
    expect(response.status).toBe(307)
    expect(getRedirectUrl(response)).toBe(
      'https://kiosk.example/login?next=%2Fdoctor%2Fik_123',
    )
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it('gates /admin as well as /doctor', () => {
    expect(proxy(requestFor('/admin/kiosks')).status).toBe(307)
  })

  it('lets a request with the session cookie through to be verified downstream', () => {
    const response = proxy(requestFor('/doctor/ik_123', { cookies: { [STAFF_SESSION_COOKIE]: 'x' } }))
    expect(response.status).toBe(200)
    expect(policyOf(response)).toContain('script-src')
  })

  /**
   * The gate checks presence, not validity — verification needs the signing key and
   * belongs in the route. Asserted because it is a genuine limitation someone could
   * otherwise mistake for authorisation: a forged cookie reaches the handler, and
   * the handler is what must reject it.
   */
  it('does not attempt to validate the cookie', () => {
    expect(proxy(requestFor('/doctor/ik_1', { cookies: { [STAFF_SESSION_COOKIE]: 'forged' } })).status)
      .toBe(200)
  })

  it('never gates a patient-facing kiosk route', () => {
    for (const path of ['/', '/kiosk', '/kiosk/start', '/kiosk/interview', '/login']) {
      expect(proxy(requestFor(path)).status, `${path} must not redirect`).toBe(200)
    }
  })
})

/**
 * `env` is parsed once at import, so switching a flag means re-importing the graph.
 */
describe('environment-driven behaviour', () => {
  const original = { ...process.env }

  /**
   * Next's ambient types declare `process.env.NODE_ENV` readonly, so a plain
   * assignment does not compile. The runtime property is ordinary and writable —
   * this is the environment being exercised, not a type being defeated.
   */
  const setNodeEnv = (value: 'development' | 'test' | 'production') => {
    Object.defineProperty(process.env, 'NODE_ENV', {
      value,
      configurable: true,
      writable: true,
      enumerable: true,
    })
  }

  beforeEach(() => {
    vi.resetModules()
  })

  afterEach(() => {
    process.env = { ...original }
    vi.resetModules()
  })

  const loadProxy = async () => {
    const mod = await import('@/proxy')
    return mod.proxy
  }

  it('ships report-only, so a bad policy cannot break a live kiosk', async () => {
    process.env['CSP_REPORT_ONLY'] = 'true'
    const response = (await loadProxy())(requestFor('/'))
    expect(response.headers.get('content-security-policy-report-only')).toContain('script-src')
    expect(response.headers.get('content-security-policy')).toBeNull()
  })

  it('enforces once the flag is flipped', async () => {
    process.env['CSP_REPORT_ONLY'] = 'false'
    const response = (await loadProxy())(requestFor('/'))
    expect(response.headers.get('content-security-policy')).toContain('script-src')
    expect(response.headers.get('content-security-policy-report-only')).toBeNull()
  })

  it('adds upgrade-insecure-requests and refuses a caller-supplied id in production', async () => {
    setNodeEnv('production')
    /**
     * Every flag `env.ts` refuses in production, spelled out.
     *
     * This list has to track `parseEnv`'s `isProduction` requires, and it did not: this test
     * was failing outright because `DEV_STORE_FALLBACK` defaults to **true** and production
     * rejects it, so importing `@/proxy` under `NODE_ENV=production` threw
     * "Invalid environment. MediKiosk refuses to start." before a single assertion ran.
     * Nothing about CSP was being tested at all.
     *
     * Enumerating them by hand is the weak part and is deliberate for now — `env.ts` does not
     * export the set, and inventing an export so a test can introspect it would put the
     * production refusal list under a test's control. A fifth refusal will break this test
     * the same way; the error message names the variable, which is the affordance that
     * matters.
     */
    process.env['DEMO_MODE'] = 'false'
    process.env['DEV_STORE_FALLBACK'] = 'false'
    process.env['LOG_UNREDACTED_DANGEROUS'] = 'false'
    process.env['APP_URL'] = 'https://kiosk.hospital.example'
    process.env['SESSION_SECRET'] = 'a-real-production-session-secret-value-32+'
    process.env['PHI_ENCRYPTION_KEY'] = Buffer.alloc(32, 7).toString('base64')
    process.env['DATABASE_URL'] = 'postgres://app:realpw@db.hospital.internal:5432/medikiosk'
    process.env['REDIS_URL'] = 'redis://cache.hospital.internal:6379'
    process.env['S3_ENDPOINT'] = 'https://minio.hospital.internal'
    process.env['S3_ACCESS_KEY_ID'] = 'prod-access-key-id'
    process.env['S3_SECRET_ACCESS_KEY'] = 'prod-secret-access-key'

    const proxyProd = await loadProxy()
    const request = new NextRequest(
      new Request('https://kiosk.hospital.example/api/intake', {
        headers: { 'x-request-id': 'attacker-chosen-id' },
      }),
    )
    const response = proxyProd(request)

    const policy = policyOf(response)
    expect(directive(policy, 'script-src')).not.toMatch(/(?<!wasm-)'unsafe-eval'/)
    expect(directive(policy, 'upgrade-insecure-requests')).toBe('upgrade-insecure-requests')
    // A client-supplied correlation id can be forged or made to collide.
    expect(response.headers.get('x-request-id')).not.toBe('attacker-chosen-id')
    expect(response.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('permits unsafe-eval in development only, because Fast Refresh needs it', async () => {
    setNodeEnv('development')
    const policy = policyOf((await loadProxy())(requestFor('/')))
    expect(directive(policy, 'script-src')).toContain("'unsafe-eval'")
    expect(directive(policy, 'upgrade-insecure-requests')).toBeUndefined()
  })

  /**
   * Regression guard. `unsafe-eval` was originally gated on `NODE_ENV !==
   * 'production'`, which handed it to the test environment as well — a CI run
   * would then have proved a policy looser than the one development uses and
   * stricter than nothing, i.e. a policy nobody ships. The two flags have
   * different boundaries and are now derived separately.
   */
  it('treats test as neither development nor production', async () => {
    setNodeEnv('test')
    const policy = policyOf((await loadProxy())(requestFor('/')))
    expect(directive(policy, 'script-src')).not.toContain("'unsafe-eval'")
    expect(directive(policy, 'script-src')).toContain("'wasm-unsafe-eval'")
    expect(directive(policy, 'upgrade-insecure-requests')).toBeUndefined()
  })
})
