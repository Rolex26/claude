/**
 * Sessions.
 *
 * §10, restated because it governs every line of this file: never put a token, an
 * ABHA number, a patient name, health data or an OTP in localStorage,
 * sessionStorage, IndexedDB or a URL. So:
 *
 *   - The only thing that reaches the browser is a cookie: HttpOnly, Secure,
 *     SameSite=Lax, Path=/. JavaScript cannot read it, which means an XSS that
 *     survives the CSP still cannot exfiltrate it.
 *   - The cookie carries an OPAQUE id and a signature over it. No claims, no role,
 *     no intake id, nothing encoded in the value. A stolen cookie is useless once
 *     the server-side record is deleted, and a tampered one fails the signature
 *     before Redis is ever touched.
 *   - The record in Redis holds an intake id, a staff id and a role. It holds no
 *     name, no ABHA address, no answer, no transcript. If this store were dumped it
 *     would reveal that a session existed, not who it belonged to.
 *
 * ── Why a signature at all, when the id is already 256 random bits ────────────
 * It is not confidentiality — it is load-shedding and clarity. An unsigned id means
 * every forged or stale cookie costs a Redis round trip, and a garbage value and an
 * expired value are indistinguishable in the log. With an HMAC, a tampered cookie is
 * rejected in constant time with no network call, and `SESSION_EXPIRED` genuinely
 * means expired.
 *
 * ── Sliding expiry, and why kiosk and staff differ ───────────────────────────
 * A kiosk session slides on every touch and dies `KIOSK_IDLE_TIMEOUT_SECONDS` after
 * the last one, because an abandoned kiosk must clear itself before the next patient
 * sits down — that is a privacy control, not a convenience. A staff session has a
 * fixed lifetime (`STAFF_SESSION_TTL_SECONDS`, default 8h ≈ one shift) and does NOT
 * slide indefinitely, so a console left logged in overnight is signed out by morning.
 *
 * ── No `next/headers` in this file ───────────────────────────────────────────
 * Everything here works off a `Request` and produces `Set-Cookie` strings, so it is
 * unit-testable with no Next request scope and usable from a route handler, a Server
 * Function or a plain fetch handler. A Server Component that needs the session uses
 * `readSessionCookie(await headers())`-style plumbing at its own call site.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

import type { StaffRole } from '@/db/schema'
import { STAFF_ROLE } from '@/db/schema'
import { env, isProduction } from '@/lib/env'
import { forbidden, sessionExpired, unauthenticated } from '@/lib/errors'
import { KEY_SPACE, key, redis, withRedis } from '@/lib/redis'

export const SESSION_KIND = {
  /** A patient at the kiosk, mid-intake. Holds an intake id and nothing else. */
  kiosk: 'kiosk',
  /** A doctor or admin in the console. */
  staff: 'staff',
} as const

export type SessionKind = (typeof SESSION_KIND)[keyof typeof SESSION_KIND]

/** Must match `STAFF_SESSION_COOKIE` in `src/proxy.ts`. */
export const STAFF_COOKIE = 'mk_staff'
export const KIOSK_COOKIE = 'mk_kiosk'

export const COOKIE_NAME: Readonly<Record<SessionKind, string>> = {
  kiosk: KIOSK_COOKIE,
  staff: STAFF_COOKIE,
}

const ttlSeconds = (kind: SessionKind): number =>
  kind === SESSION_KIND.kiosk ? env.KIOSK_IDLE_TIMEOUT_SECONDS : env.STAFF_SESSION_TTL_SECONDS

/**
 * What is stored server-side. Read the field list as a promise: adding a patient
 * name here would be a §10 violation, and there is no field it could hide in.
 */
export type KioskSession = {
  readonly kind: typeof SESSION_KIND.kiosk
  readonly intakeId: string
  readonly locale: string
  readonly createdAt: number
}

export type StaffSession = {
  readonly kind: typeof SESSION_KIND.staff
  readonly staffId: string
  readonly role: StaffRole
  readonly createdAt: number
}

export type Session = KioskSession | StaffSession

export type ActiveSession<S extends Session = Session> = {
  readonly id: string
  readonly session: S
  /** Seconds left before this session expires, as Redis sees it. */
  readonly expiresInSeconds: number
}

const SIGNATURE_SEPARATOR = '.'

const base64url = (buffer: Buffer): string => buffer.toString('base64url')

const sign = (id: string): string =>
  base64url(createHmac('sha256', env.SESSION_SECRET).update(id).digest())

/**
 * Constant-time compare of two signatures.
 *
 * Length is checked first because `timingSafeEqual` throws on a mismatch, and a
 * thrown error inside an auth check is a failure mode that reads as a 500 rather
 * than a 401.
 */
const signatureMatches = (expected: string, provided: string): boolean => {
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(provided, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

export const mintSessionId = (): string => base64url(randomBytes(32))

export const signSessionId = (id: string): string => `${id}${SIGNATURE_SEPARATOR}${sign(id)}`

/**
 * Recover the id from a cookie value, or null.
 *
 * Returns null for every kind of bad input — wrong shape, wrong signature, empty —
 * because the caller's next move is the same in all of them and distinguishing them
 * for the client would be free reconnaissance.
 */
export const verifySignedSessionId = (value: string): string | null => {
  const separator = value.lastIndexOf(SIGNATURE_SEPARATOR)
  if (separator <= 0 || separator === value.length - 1) return null
  const id = value.slice(0, separator)
  const signature = value.slice(separator + 1)
  if (!signatureMatches(sign(id), signature)) return null
  return id
}

/**
 * Parse a `Cookie` header. Hand-written because the platform gives us the raw header
 * on a `Request` and `next/headers` is deliberately not imported here.
 *
 * Deliberately tolerant of the shapes a real proxy produces — extra spaces, an
 * empty pair, a value containing `=` — and deliberately intolerant of nothing else,
 * since a cookie that fails to parse simply means no session.
 */
export const parseCookieHeader = (header: string | null): ReadonlyMap<string, string> => {
  const jar = new Map<string, string>()
  if (!header) return jar
  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 1) continue
    const name = part.slice(0, separator).trim()
    const value = part.slice(separator + 1).trim()
    if (name.length === 0 || jar.has(name)) continue
    jar.set(name, decodeURIComponent(value))
  }
  return jar
}

export type CookieOptions = {
  readonly maxAgeSeconds: number
}

/**
 * Build a `Set-Cookie` value.
 *
 * `Secure` is unconditional in production and follows `APP_URL` otherwise, because a
 * Secure cookie is never sent over http and hard-coding it would make the whole
 * kiosk unusable on a developer's `http://localhost`. Production refuses a non-https
 * `APP_URL` in `env.ts`, so this cannot silently drop the flag where it matters.
 *
 * `SameSite=Lax` rather than `Strict`: the staff login flow is a top-level
 * navigation back from `/login?next=…`, and `Strict` withholds the cookie on it,
 * producing a redirect loop that looks like broken auth. Lax still blocks the
 * cross-site POST that CSRF needs.
 */
export const serializeCookie = (
  name: string,
  value: string,
  options: CookieOptions,
): string => {
  const secure = isProduction || env.APP_URL.startsWith('https://')
  const attributes = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`,
  ]
  if (secure) attributes.push('Secure')
  return attributes.join('; ')
}

export const clearCookie = (name: string): string => serializeCookie(name, '', { maxAgeSeconds: 0 })

const redisKey = (id: string): string => key(KEY_SPACE.session, id)

const isStaffRole = (value: unknown): value is StaffRole =>
  typeof value === 'string' && Object.values(STAFF_ROLE).some((role) => role === value)

const isSession = (value: unknown): value is Session => {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as {
    kind?: unknown
    intakeId?: unknown
    locale?: unknown
    staffId?: unknown
    role?: unknown
  }
  if (candidate.kind === SESSION_KIND.kiosk) {
    return typeof candidate.intakeId === 'string' && typeof candidate.locale === 'string'
  }
  if (candidate.kind === SESSION_KIND.staff) {
    return typeof candidate.staffId === 'string' && isStaffRole(candidate.role)
  }
  return false
}

export type CreatedSession = {
  readonly id: string
  readonly cookie: string
  readonly expiresInSeconds: number
}

/**
 * Create a session and return the `Set-Cookie` header for it.
 *
 * The id is minted here and never derived from anything the client sent, so a
 * caller cannot pin a session id (session fixation) by presenting one.
 */
export const createSession = async (session: Session): Promise<CreatedSession> => {
  const id = mintSessionId()
  const ttl = ttlSeconds(session.kind)
  await withRedis('SET session', async () => {
    await redis.set(redisKey(id), JSON.stringify(session), 'EX', ttl)
  })
  return {
    id,
    cookie: serializeCookie(COOKIE_NAME[session.kind], signSessionId(id), {
      maxAgeSeconds: ttl,
    }),
    expiresInSeconds: ttl,
  }
}

/**
 * Load a session by id.
 *
 * A kiosk session's TTL is extended on every successful read; a staff session's is
 * not. See the header for why those differ.
 */
export const loadSession = async (id: string): Promise<ActiveSession | null> => {
  const stored = await withRedis('GET session', async () => redis.get(redisKey(id)))
  if (stored === null) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(stored)
  } catch {
    await destroySession(id)
    return null
  }
  if (!isSession(parsed)) {
    await destroySession(id)
    return null
  }

  const ttl = ttlSeconds(parsed.kind)
  if (parsed.kind === SESSION_KIND.kiosk) {
    await withRedis('EXPIRE session', async () => {
      await redis.expire(redisKey(id), ttl)
    })
    return { id, session: parsed, expiresInSeconds: ttl }
  }

  const remaining = await withRedis('TTL session', async () => redis.ttl(redisKey(id)))
  return { id, session: parsed, expiresInSeconds: remaining > 0 ? remaining : ttl }
}

export const destroySession = async (id: string): Promise<void> => {
  await withRedis('DEL session', async () => {
    await redis.del(redisKey(id))
  })
}

/** Read the cookie for one session kind off a request, without touching Redis. */
export const readSessionCookie = (request: Request, kind: SessionKind): string | null => {
  const jar = parseCookieHeader(request.headers.get('cookie'))
  const raw = jar.get(COOKIE_NAME[kind])
  if (raw === undefined || raw.length === 0) return null
  return verifySignedSessionId(raw)
}

/**
 * The session for a request, or null.
 *
 * Never throws for an absent session — "no session" is an ordinary state for a
 * public route. Use `requireKiosk`/`requireStaff` where a session is mandatory.
 */
export const getSession = async (
  request: Request,
  kind: SessionKind,
): Promise<ActiveSession | null> => {
  const id = readSessionCookie(request, kind)
  if (id === null) return null
  const active = await loadSession(id)
  if (active === null) return null
  if (active.session.kind !== kind) {
    await destroySession(id)
    return null
  }
  return active
}

/**
 * A kiosk session, or `SESSION_EXPIRED`.
 *
 * The code is deliberately not `UNAUTHENTICATED`: from a patient's point of view
 * there was never a login, and the honest message is "the kiosk cleared itself".
 */
export const requireKiosk = async (request: Request): Promise<ActiveSession<KioskSession>> => {
  const active = await getSession(request, SESSION_KIND.kiosk)
  if (active?.session.kind !== SESSION_KIND.kiosk) {
    throw sessionExpired({
      message: 'the kiosk session has ended',
      expose: true,
    })
  }
  return { ...active, session: active.session }
}

export const requireStaff = async (
  request: Request,
  roles?: readonly StaffRole[],
): Promise<ActiveSession<StaffSession>> => {
  const active = await getSession(request, SESSION_KIND.staff)
  if (active?.session.kind !== SESSION_KIND.staff) {
    throw unauthenticated({ message: 'staff sign-in required' })
  }
  if (roles !== undefined && !roles.includes(active.session.role)) {
    throw forbidden({
      message: 'this account does not have access to that',
      details: { role: active.session.role, required: roles },
    })
  }
  return { ...active, session: active.session }
}
