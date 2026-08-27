/**
 * Proxy — Next 16's replacement for `middleware.ts`.
 *
 * THE FILE NAME AND THE EXPORT NAME ARE BOTH LOAD-BEARING. Next 16 deprecated
 * `middleware.ts`; this must be `src/proxy.ts` exporting `proxy`. A file called
 * `middleware.ts` in a Next 16 app is silently a no-op, which is the worst
 * possible failure mode for a file whose job is security headers.
 *
 * It also runs on the Node.js runtime, unconditionally — Next 16 removed the
 * `runtime` config option here and throws if you set it.
 *
 * Three jobs, in order:
 *
 *   1. Mint a request id, so every log line and every API response for one request
 *      can be pulled together afterwards.
 *   2. Mint a CSP nonce and set the policy. This has to happen per request, which
 *      is why it cannot live in `next.config.ts` alongside the static headers.
 *   3. Gate the staff routes. DEFENCE IN DEPTH ONLY — see the warning below.
 *
 * ── The Server Function hole (from Next's own proxy docs) ────────────────────
 * Server Functions are not separate routes: they arrive as POSTs to the route
 * where they are used. A matcher that excludes a path therefore also skips proxy
 * coverage for Server Functions on that path, and moving a Server Function during
 * a refactor can silently remove its protection. So the gate below is a
 * convenience that keeps unauthenticated users out of the staff UI. It is NOT the
 * authorisation control. Every Server Function and every route handler that
 * touches PHI re-checks the session itself.
 *
 * ── Cost, stated plainly ────────────────────────────────────────────────────
 * A per-request nonce forces dynamic rendering on every matched route and is
 * incompatible with Partial Prerendering. For a waiting-room kiosk serving
 * per-patient state that was never going to be static anyway, that is the right
 * trade; for the pitch site it costs a genuine optimisation, and we take the hit
 * rather than run two policies.
 */

import { NextResponse, type NextRequest } from 'next/server'
import { env } from '@/lib/env'

type NodeEnv = typeof env.NODE_ENV

/** Must match `REQUEST_ID_HEADER` in `src/lib/api.ts`. */
const REQUEST_ID_HEADER = 'x-request-id'

/** Read by `src/app/layout.tsx` via `await headers()` and put on `<script nonce>`. */
export const NONCE_HEADER = 'x-nonce'

/**
 * Staff session cookie. HttpOnly + Secure + SameSite, set server-side only (§10).
 * Issuing and verifying it is Phase 2 work; this file only observes whether it is
 * present, and presence alone is deliberately NOT treated as authorisation.
 */
export const STAFF_SESSION_COOKIE = 'mk_staff'

/** Prefixes that require a staff session. Patient-facing kiosk routes are open. */
const STAFF_PREFIXES = ['/doctor', '/admin'] as const

const LOGIN_PATH = '/login'

/**
 * 122 bits from the platform CSPRNG, hex-encoded.
 *
 * `randomUUID()` rather than `getRandomValues` + base64 so this needs neither
 * `Buffer` (absent if this ever runs somewhere other than Node) nor a hand-rolled
 * base64. Hex is a subset of the CSP nonce charset, so it is spec-legal as-is.
 */
const mintNonce = () => crypto.randomUUID().replaceAll('-', '')

/**
 * The policy.
 *
 * Every relaxation below is deliberate and justified. Where a directive is looser
 * than §10 would like, the reason is stated — a CSP with an unexplained
 * `unsafe-inline` is a CSP nobody will ever dare tighten.
 *
 * Takes `nodeEnv` rather than an `isDev` boolean on purpose. The two
 * environment-dependent decisions here have *different* boundaries, and collapsing
 * them into one flag silently granted `unsafe-eval` under `NODE_ENV=test`, where
 * no Fast Refresh runtime exists to need it.
 */
const contentSecurityPolicy = (nonce: string, nodeEnv: NodeEnv): string => {
  /** Development alone. Test runs no browser and needs no eval. */
  const allowEval = nodeEnv === 'development'
  /** Production alone. On http://localhost this directive breaks every request. */
  const upgradeInsecure = nodeEnv === 'production'

  const directives: string[] = [
    "default-src 'self'",

    /**
     * `strict-dynamic` is what makes this policy worth having: it discards the
     * host allowlist in favour of the nonce, so a script Next injects can load its
     * own chunks while an injected `<script src>` cannot.
     *
     * `wasm-unsafe-eval` is required by tesseract.js, which is the on-prem OCR
     * adapter and therefore the default path. It permits WebAssembly compilation
     * and nothing else — it is NOT `unsafe-eval`, and it does not enable
     * `eval()` on JavaScript.
     *
     * `unsafe-eval` appears under `NODE_ENV=development` only, because React Fast
     * Refresh and the dev-time module runtime need it. If it ever appears in a
     * production response, that is a bug.
     */
    [
      "script-src 'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      "'wasm-unsafe-eval'",
      ...(allowEval ? ["'unsafe-eval'"] : []),
    ].join(' '),

    /**
     * [CHECK] `style-src` keeps `unsafe-inline`, and this is the one real
     * concession in the policy.
     *
     * Next injects inline styles of its own, and the 3D layer (drei's HTML
     * overlays) injects more at runtime; neither carries our nonce. The honest
     * options were an inline-style allowance or a broken kiosk, and CSS injection
     * is a materially weaker vector than script injection — it cannot execute.
     * Revisit when the scenes exist (Phase 5) and it can be tested rather than
     * guessed at: if drei turns out to be nonce-clean, drop this to
     * `'self' 'nonce-…'`.
     */
    `style-src 'self' 'unsafe-inline'`,

    // next/font self-hosts everything. §10: no third-party font, ever.
    "font-src 'self'",

    /**
     * `blob:` covers camera capture object URLs and canvas readbacks; `data:`
     * covers the small inline SVGs Next emits. Scanned documents are served from
     * our own origin, not from MinIO directly — see connect-src.
     */
    "img-src 'self' blob: data:",

    // Recorded audio played back for review, held as a blob URL.
    "media-src 'self' blob:",

    /**
     * `'self'` only, and that is an architectural commitment rather than an
     * oversight: document and audio bytes are fetched through
     * `/api/documents/...` instead of via a presigned MinIO URL handed to the
     * browser. It costs a hop and buys two things — the CSP never has to name a
     * storage origin, and every access to a patient's scan passes through a place
     * where it can be logged.
     */
    "connect-src 'self'",

    // tesseract.js starts its worker from a blob URL.
    "worker-src 'self' blob:",

    // §10, verbatim.
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",

    // Nothing in this app posts anywhere else.
    "form-action 'self'",
    "frame-src 'none'",
    "manifest-src 'self'",
  ]

  if (upgradeInsecure) directives.push('upgrade-insecure-requests')

  // `report-uri` is deprecated but is still the only thing some browsers honour;
  // `report-to` is the modern one and pairs with the Reporting-Endpoints header.
  directives.push(`report-uri ${env.CSP_REPORT_PATH}`, 'report-to csp-endpoint')

  return directives.join('; ')
}

export function proxy(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl

  const nonce = mintNonce()
  /**
   * Honour an inbound request id under `development` only. In every other
   * environment it is minted here: accepting a client-supplied value lets a caller
   * forge log correlation or collide with another request's id, and an id is worth
   * exactly as much as its trustworthiness.
   */
  const requestId =
    (env.NODE_ENV === 'development' ? request.headers.get(REQUEST_ID_HEADER) : null) ??
    crypto.randomUUID()

  // Staff gate. Cookie PRESENCE only — verification happens in the route.
  const isStaffRoute = STAFF_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  if (isStaffRoute && request.cookies.get(STAFF_SESSION_COOKIE) === undefined) {
    const loginUrl = new URL(LOGIN_PATH, request.nextUrl)
    /**
     * The attempted path is passed on so login can return the user to it.
     *
     * `pathname` only — never `request.nextUrl.search`. Two reasons, and both are
     * load-bearing: a query string is somewhere §10 forbids anything sensitive
     * from being, so forwarding one would launder a violation into a redirect;
     * and because this value is a relative path derived from a matched staff
     * prefix rather than anything the caller supplied, it cannot be turned into
     * an open redirect. An open redirect on a hospital staff login page is a
     * ready-made phishing primitive, so the login page revalidates this against
     * the same prefix list before using it.
     */
    loginUrl.searchParams.set('next', pathname)
    const redirect = NextResponse.redirect(loginUrl)
    redirect.headers.set('cache-control', 'no-store')
    return redirect
  }

  /**
   * `request: { headers }` makes these visible to Server Components via
   * `await headers()`. Setting them on the response instead would send them to the
   * browser and leave the app unable to read the nonce, which is the mistake
   * Next's docs call out explicitly.
   */
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set(NONCE_HEADER, nonce)
  requestHeaders.set(REQUEST_ID_HEADER, requestId)

  const response = NextResponse.next({ request: { headers: requestHeaders } })

  const policy = contentSecurityPolicy(nonce, env.NODE_ENV)
  response.headers.set(
    env.CSP_REPORT_ONLY
      ? 'content-security-policy-report-only'
      : 'content-security-policy',
    policy,
  )
  response.headers.set(
    'reporting-endpoints',
    `csp-endpoint="${new URL(env.CSP_REPORT_PATH, request.nextUrl.origin).toString()}"`,
  )
  // Echoed so a browser devtools session and a server log share one id.
  response.headers.set(REQUEST_ID_HEADER, requestId)

  return response
}

export const config = {
  /**
   * Static assets are excluded: they get their headers from `next.config.ts`, and
   * a CSP only means anything on a document. `_next/data` is NOT excludable —
   * Next runs proxy for it regardless, on purpose, so that protecting a page
   * cannot leave its data route open.
   *
   * `offline.html` is deliberately absent from this list. It is a real HTML
   * document served by the service worker and it needs the policy like any other.
   */
  matcher: [
    '/((?!_next/static|_next/image|favicon\\.ico|icons/|models/|posters/|audio/).*)',
  ],
}
