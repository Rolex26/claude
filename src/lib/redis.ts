/**
 * The Redis client.
 *
 * Redis holds three things in this system and no others:
 *
 *   1. Kiosk and staff sessions      (`mk:sess:*`)
 *   2. Rate-limit counters           (`mk:rl:*`)
 *   3. The BullMQ queue              (`QUEUE_PREFIX`, managed by bullmq itself)
 *
 * §10 constrains what may be written here. A session value holds an intake id and a
 * role — never a name, never an ABHA number, never an answer. Redis is not backed up
 * in the compose file and is expected to be a volatile store, so anything that must
 * survive a restart belongs in Postgres.
 *
 * ── Two connections, on purpose ──────────────────────────────────────────────
 * BullMQ requires `maxRetriesPerRequest: null` on the connections it owns, because
 * its blocking reads (BRPOPLPUSH) legitimately sit open for minutes and any retry
 * cap would kill them. That setting is exactly wrong for a request path: with it, a
 * command issued while Redis is down queues forever and the patient watches a
 * spinner. So the app client caps retries and fails fast, and the worker gets its
 * own connection from `queueConnection()`. One shared client configured for both is
 * how you end up with a kiosk that hangs instead of saying "please try again".
 *
 * ── The dev hot-reload trap ──────────────────────────────────────────────────
 * Same problem as `src/db/index.ts`: `next dev` re-evaluates modules on edit, and a
 * fresh connection per reload marches `CLIENT LIST` upward until Redis refuses more.
 * The client is stashed on `globalThis` outside production.
 */

import { Redis, type RedisOptions } from 'ioredis'

import { env, isProduction } from '@/lib/env'
import { adapterUnavailable } from '@/lib/errors'
import { logger } from '@/lib/logger'

const log = logger.child({ module: 'redis' })

/**
 * Key namespaces. Every key this application writes goes through `key()`, so a
 * `redis-cli --scan --pattern 'mk:*'` names everything we own and an operator can
 * tell our keys from another tenant's on a shared instance.
 */
export const KEY_SPACE = {
  session: 'sess',
  rateLimit: 'rl',
  idempotency: 'idem',
  csp: 'csp',
} as const

export type KeySpace = (typeof KEY_SPACE)[keyof typeof KEY_SPACE]

export const key = (space: KeySpace, id: string): string => `mk:${space}:${id}`

/**
 * Reconnect with backoff, and give up saying so.
 *
 * ioredis retries forever by default. On a kiosk that means a Redis outage produces
 * an endless stream of connection errors in the log and no signal that anything is
 * wrong. Ten attempts over roughly a minute, then the client stays down and
 * `/api/health` reports it — which is the state an operator can act on.
 */
const MAX_RECONNECT_ATTEMPTS = 10

const baseOptions = {
  connectTimeout: 5_000,
  retryStrategy: (attempt: number): number | null => {
    if (attempt > MAX_RECONNECT_ATTEMPTS) {
      log.error('redis is unreachable; giving up reconnecting', {
        attempts: attempt,
        remedy: 'check REDIS_URL and the redis container, then restart the process',
      })
      return null
    }
    return Math.min(attempt * 200, 3_000)
  },
} satisfies RedisOptions

const appOptions = {
  ...baseOptions,
  /**
   * Two attempts, then throw. A session lookup that cannot reach Redis must fail
   * the request quickly so the kiosk can show its offline copy.
   */
  maxRetriesPerRequest: 2,
  commandTimeout: 3_000,
  /**
   * With the offline queue on, a command issued before the socket is ready waits
   * instead of failing — which is what we want during the first few hundred
   * milliseconds of boot, and is bounded by `commandTimeout` afterwards.
   */
  enableOfflineQueue: true,
} satisfies RedisOptions

const attach = (client: Redis, role: string): Redis => {
  client.on('error', (error: Error) => {
    log.warn('redis connection error', { role, err: error.message })
  })
  client.on('end', () => {
    log.warn('redis connection closed', { role })
  })
  return client
}

const globalForRedis = globalThis as unknown as { __mk_redis?: Redis }

const buildClient = (): Redis => attach(new Redis(env.REDIS_URL, appOptions), 'app')

export const redis: Redis = globalForRedis.__mk_redis ?? buildClient()

if (!isProduction) globalForRedis.__mk_redis = redis

/**
 * A connection for BullMQ.
 *
 * Returns a NEW client every call, deliberately: BullMQ takes ownership of the
 * connections it is given, a `Worker` blocks on its own, and sharing one across
 * queue and worker produces the "Blocking command in a shared connection" class of
 * bug. The caller closes what it opens.
 */
export const queueConnection = (): Redis =>
  attach(
    new Redis(env.REDIS_URL, {
      ...baseOptions,
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    }),
    'queue',
  )

export type RedisPing = {
  readonly ok: boolean
  readonly latencyMs: number | null
  readonly detail: string
}

/**
 * Probe Redis for `/api/health`.
 *
 * Resolves rather than throws: the health endpoint reports one unhealthy component
 * and stays up, because a health check that 500s tells an operator less than one
 * that names the thing that is down.
 */
export const pingRedis = async (): Promise<RedisPing> => {
  const startedAt = performance.now()
  try {
    const reply = await redis.ping()
    const latencyMs = Math.round(performance.now() - startedAt)
    return reply === 'PONG'
      ? { ok: true, latencyMs, detail: 'PONG' }
      : { ok: false, latencyMs, detail: `unexpected reply to PING: ${reply}` }
  } catch (error) {
    return {
      ok: false,
      latencyMs: null,
      detail: error instanceof Error ? error.message : 'PING failed',
    }
  }
}

/**
 * Wrap a Redis operation so a caller gets a classified, retryable error instead of
 * an ioredis one. Used by session and rate-limit code, both of which are on the
 * request path and must not leak a driver message to a patient's screen.
 */
export const withRedis = async <T>(operation: string, run: () => Promise<T>): Promise<T> => {
  try {
    return await run()
  } catch (cause) {
    throw adapterUnavailable({
      message: `redis ${operation} failed`,
      cause,
      details: { operation },
    })
  }
}

/** Called by the worker's shutdown handler and by tests. Never by a route. */
export const closeRedis = async (): Promise<void> => {
  await redis.quit()
}
