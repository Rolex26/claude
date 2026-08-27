/**
 * Fill in whatever is missing so a clean clone boots.
 *
 * MediKiosk needs Postgres and Redis. `docker compose up` provides both, and that
 * is the documented path — but "clone it and see it run" was not actually true
 * without Docker, and on a machine where Docker cannot start, every request failed:
 * sessions live in Redis and nothing else, so `requireKiosk` threw before any route
 * body executed, and `POST /api/intake` answered 500.
 *
 * This module probes the addresses in `DATABASE_URL` and `REDIS_URL`, starts an
 * in-process stand-in for each address that nothing answers on, and gets out of the
 * way otherwise. Three properties, each deliberate:
 *
 *   1. **The real thing always wins.** A TCP probe runs first. Start Docker and the
 *      stand-ins are never constructed, so there is no way to be quietly developing
 *      against the wrong database.
 *   2. **Production refuses it.** `DEV_STORE_FALLBACK` must be false when
 *      `NODE_ENV=production`; `src/lib/env.ts` fails validation otherwise, so a
 *      hospital deployment cannot boot onto a stand-in store holding real records.
 *   3. **It is never silent.** Each stand-in logs a warning naming what it is, why
 *      it started, what it does not implement, and the command to use the real
 *      service instead.
 *
 * ── What still does not work ─────────────────────────────────────────────────
 * Background jobs. BullMQ needs a real Redis — 49 Lua scripts, blocking sorted-set
 * reads, streams — and the stand-in refuses all of it rather than half-implementing
 * a queue that loses jobs. Every patient-facing flow completes end to end; the
 * derived artefacts (transcript, OCR text, AI draft) stay `pending`, which is the
 * same state as "Redis is up, no worker running" and is handled throughout.
 *
 * ── Shutdown ─────────────────────────────────────────────────────────────────
 * Nothing is registered on SIGINT. Next installs its own signal handlers and racing
 * them buys nothing: Ctrl+C leaves the PGlite data directory exactly as a killed
 * Postgres would, and Postgres recovers from that on the next start. A stop handle
 * is returned for callers that have a real lifecycle to hook into.
 */

import { env, isProduction } from '@/lib/env'
import { logger } from '@/lib/logger'

import { markDevStores } from './active'
import { migrateDevPostgres } from './migrate'
import { startDevPostgres, type DevPostgres } from './postgres'
import { startDevRedis, type DevRedis } from './redis-server'

export type DevStores = {
  readonly redis: DevRedis | null
  readonly postgres: DevPostgres | null
  readonly stop: () => Promise<void>
}

const boot = async (): Promise<DevStores | null> => {
  if (isProduction) return null

  if (!env.DEV_STORE_FALLBACK) {
    logger.debug('dev store: disabled by DEV_STORE_FALLBACK', {
      expectation: 'a real PostgreSQL and Redis must be reachable',
    })
    return null
  }

  /**
   * Redis first, and not just for tidiness. `src/lib/redis.ts` constructs its
   * client at module scope with no `lazyConnect`, so the first import of anything
   * touching sessions opens a socket immediately. Having the listener up before
   * that happens means the client connects on its first attempt instead of
   * burning a retry.
   */
  const redis = await startDevRedis()
  const postgres = await startDevPostgres()

  if (postgres !== null) await migrateDevPostgres(postgres.target)

  markDevStores({ redis: redis !== null, postgres: postgres !== null })

  return {
    redis,
    postgres,
    stop: async () => {
      if (redis !== null) await redis.stop()
      if (postgres !== null) await postgres.stop()
    },
  }
}

const globalForBoot = globalThis as unknown as { __mk_dev_store_boot?: Promise<DevStores | null> }

/**
 * Start the stand-ins, once per process.
 *
 * The promise is cached on `globalThis` because `register()` can be invoked more
 * than once across a dev-server recompile, and a second `listen()` on the same port
 * would throw EADDRINUSE and take the server down with it.
 *
 * A failure here is logged and swallowed. The reasoning: a developer who then starts
 * Docker gets a working app, and a boot hook that can abort the whole server is a
 * worse failure mode than one component being absent — the health endpoint already
 * names exactly which one.
 */
export const startDevStores = async (): Promise<DevStores | null> => {
  globalForBoot.__mk_dev_store_boot ??= boot().catch((cause: unknown) => {
    logger.error('dev store: failed to start; falling back to no local stores', {
      err: cause instanceof Error ? cause.message : 'unknown',
      remedy: 'docker compose up postgres redis, or set DEV_STORE_FALLBACK=false',
    })
    return null
  })
  return globalForBoot.__mk_dev_store_boot
}
