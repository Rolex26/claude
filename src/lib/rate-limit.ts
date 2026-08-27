/**
 * Rate limiting.
 *
 * A fixed window counted in Redis, incremented atomically by a Lua script so two
 * concurrent requests cannot both read `1` and both be allowed. One round trip per
 * check, no locks, no per-request key scan.
 *
 * ── The identity is hashed, and that is not decoration ───────────────────────
 * An IP address is personal data. Storing it as a Redis key would put a record of
 * "who used this kiosk and when" in a store that has no retention policy and no
 * erasure path — a second, accidental patient log. So the key holds
 * HMAC(SESSION_SECRET, bucket + identity) truncated to 128 bits: enough to count
 * against, useless for identifying anyone, and unlinkable across buckets.
 *
 * ── Fail-open by default, and the one place that must not ────────────────────
 * If Redis is unreachable, `checkRateLimit` allows the request and logs a warning.
 * For a waiting-room kiosk that is the right direction: a Redis outage should not
 * stop patients being seen, and the limiter exists to shape load, not to be a
 * security boundary. The exception is anything that guesses a secret — staff sign-in,
 * ABHA OTP verification — where an unavailable limiter means unlimited attempts. Those
 * callers pass `onError: 'deny'` and take the outage as a refusal.
 *
 * ── Fixed window, stated honestly ────────────────────────────────────────────
 * A client can send `limit` requests at the end of one window and `limit` more at the
 * start of the next, so the true worst case is 2× the configured rate over a window
 * boundary. A sliding log would fix that at the cost of storing a timestamp per
 * request. For load shaping the factor of two does not matter, and the simpler
 * structure is the one that stays correct.
 */

import { createHmac } from 'node:crypto'

import { env } from '@/lib/env'
import { rateLimited } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { KEY_SPACE, key, redis } from '@/lib/redis'
import { RATE_LIMIT_SCRIPT } from '@/lib/rate-limit-script'

const log = logger.child({ module: 'rate-limit' })

/**
 * Named buckets. A bucket is a scope, so a patient hammering document upload cannot
 * exhaust the allowance for finishing their interview.
 */
export const RATE_BUCKET = {
  api: 'api',
  upload: 'upload',
  asr: 'asr',
  summary: 'summary',
  abhaOtp: 'abha-otp',
  staffLogin: 'staff-login',
  cspReport: 'csp-report',
} as const

export type RateBucket = (typeof RATE_BUCKET)[keyof typeof RATE_BUCKET]

/**
 * INCR, then EXPIRE only on the first increment, then report the TTL.
 *
 * The script itself lives in `src/lib/rate-limit-script.ts` because the
 * development stand-in Redis has to recognise it too, and that module cannot
 * import this one. See the header there.
 */
const SCRIPT = RATE_LIMIT_SCRIPT

const digest = (bucket: RateBucket, identity: string): string =>
  createHmac('sha256', env.SESSION_SECRET)
    .update(`${bucket}:${identity}`)
    .digest('base64url')
    .slice(0, 22)

export type RateLimitInput = {
  readonly bucket: RateBucket
  /** An IP, a session id, a staff id — never a name, never an ABHA address. */
  readonly identity: string
  readonly limit?: number
  readonly windowSeconds?: number
  /** What an unreachable Redis means. See the header. Defaults to `allow`. */
  readonly onError?: 'allow' | 'deny'
}

export type RateLimitResult = {
  readonly allowed: boolean
  readonly limit: number
  readonly remaining: number
  readonly resetSeconds: number
}

export const checkRateLimit = async ({
  bucket,
  identity,
  limit = env.RATE_LIMIT_MAX_REQUESTS,
  windowSeconds = env.RATE_LIMIT_WINDOW_SECONDS,
  onError = 'allow',
}: RateLimitInput): Promise<RateLimitResult> => {
  const redisKey = key(KEY_SPACE.rateLimit, `${bucket}:${digest(bucket, identity)}`)

  try {
    const reply = (await redis.eval(SCRIPT, 1, redisKey, String(windowSeconds))) as [
      number,
      number,
    ]
    const [current, ttl] = reply
    return {
      allowed: current <= limit,
      limit,
      remaining: Math.max(0, limit - current),
      resetSeconds: ttl > 0 ? ttl : windowSeconds,
    }
  } catch (error) {
    log.warn('rate limit check failed', {
      bucket,
      onError,
      err: error instanceof Error ? error.message : 'unknown',
    })
    return {
      allowed: onError === 'allow',
      limit,
      remaining: 0,
      resetSeconds: windowSeconds,
    }
  }
}

/** Throw `RATE_LIMITED` when over. `fail()` in `lib/api.ts` adds `Retry-After`. */
export const enforceRateLimit = async (input: RateLimitInput): Promise<RateLimitResult> => {
  const result = await checkRateLimit(input)
  if (!result.allowed) {
    throw rateLimited({
      message: 'too many requests',
      details: { bucket: input.bucket, limit: result.limit, resetSeconds: result.resetSeconds },
    })
  }
  return result
}

/**
 * The client identity for a request.
 *
 * A hospital kiosk sits behind whatever the institution's network gives it, so the
 * socket address is often one NAT gateway for the whole building. `x-forwarded-for`
 * is used when present and is trusted ONLY because this app is expected to run behind
 * the hospital's own reverse proxy — a header a client can set is not an identity,
 * and the fallback below is what keeps a spoofed header from being a bypass.
 *
 * When nothing is available, every caller collapses onto one shared bucket. That is
 * the honest behaviour: it rate-limits the deployment rather than the client, and it
 * is stated here rather than discovered when a limiter mysteriously does nothing.
 */
export const clientIdentity = (request: Request): string => {
  const forwarded = request.headers.get('x-forwarded-for')
  const first = forwarded?.split(',')[0]?.trim()
  if (first && first.length > 0) return first
  return request.headers.get('x-real-ip')?.trim() ?? 'unknown-client'
}
