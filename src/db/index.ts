import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import postgres, { type Sql } from 'postgres'

import { env, isProduction } from '@/lib/env'
import { devStores } from '@/lib/dev-store/active'
import { logger } from '@/lib/logger'

import * as schema from './schema'

/**
 * The database client.
 *
 * One `postgres` connection pool and one Drizzle instance for the whole process,
 * created at import. Route handlers and the worker import `db` and never touch the
 * driver directly, so pool sizing, logging and SSL are decided once, here.
 *
 * ── The dev hot-reload trap, and why it is handled ───────────────────────────
 * `next dev` re-evaluates modules on edit. A naive `postgres(url)` at module scope
 * would open a fresh pool on every reload and march the connection count up until
 * Postgres refuses new ones — the classic "sorry, too many clients already" that
 * looks like a leak in the app and is really a leak in the dev loop. The fix is to
 * stash the pool on `globalThis` in non-production so a reload reuses it. In
 * production the module is evaluated once and the global dance is skipped.
 *
 * ── Why postgres-js and not node-postgres ────────────────────────────────────
 * `postgres` (porsager) is what drizzle-kit and the Docker image already depend on,
 * it has no native build step (matters for the Alpine image), and its prepared-
 * statement handling is the default Drizzle path. No second driver earns its place.
 */

/**
 * How many connections this pool may open.
 *
 * `DATABASE_POOL_MAX` normally, and 1 when this process is talking to the PGlite
 * stand-in from `src/lib/dev-store/` — which is not a tuning preference but a
 * correctness requirement.
 *
 * `@electric-sql/pglite-socket` 0.2.10 corrupts the Postgres wire protocol as soon as
 * two client connections have queries in flight at the same time. The failure is
 * measurable and deterministic: with `max: 1` the interview's three-way `Promise.all`
 * in `src/features/interview/state.ts` succeeds; with `max: 2` it fails inside
 * postgres-js's `DataRow` handler with `RangeError: The value of "offset" is out of
 * range … Received 36`, because the stream is no longer aligned to a message
 * boundary. The victim is whichever query is parsed after the desync — so the error
 * names an innocent statement, and the corruption then poisons the listener, after
 * which further connects fail with `ECONNRESET`. On a clean clone with no Docker that
 * presented as `GET /api/interview` answering 500 the moment a patient reached the
 * first question.
 *
 * Capping at 1 costs nothing here, which is what makes this the right fix rather than
 * a workaround: PGlite serialises every query through a single WASM instance anyway,
 * so a wider pool never bought throughput against it — only the race.
 *
 * `devStores()` and not a probe, because a pool is built synchronously. The flag is
 * safe to read from the production request path: `active.ts` is import-free, reads one
 * property off `globalThis` and answers false when nothing set it. It is also set
 * before this module can be evaluated — `instrumentation.ts` runs `startDevStores()`
 * once per server instance before the first request is accepted, and route handlers
 * are what import `db`.
 *
 * ── What this does NOT cover ─────────────────────────────────────────────────
 * A second PROCESS. `pnpm db:seed` and `pnpm worker` do not run `instrumentation.ts`,
 * so they never see this flag, and queries they issue while `pnpm dev` is serving
 * requests are concurrent from the listener's point of view and can desync it just
 * the same. There is no in-process fix for that; the remedy is the one the stand-in
 * already prints, `docker compose up postgres`, and it is stated in
 * `src/lib/dev-store/postgres.ts` next to the rest of the fidelity caveats.
 */
const poolMax = (): number => {
  if (!devStores().postgres) return env.DATABASE_POOL_MAX

  logger.warn('db: pinning the pool to a single connection for the PGlite stand-in', {
    configured: env.DATABASE_POOL_MAX,
    using: 1,
    reason: 'pglite-socket desyncs the wire protocol with concurrent in-flight queries',
    cost: 'none — PGlite serialises queries through one WASM instance regardless',
    toUseTheRealThing: 'docker compose up postgres',
  })

  return 1
}

const buildPool = (): Sql =>
  postgres(env.DATABASE_URL, {
    max: poolMax(),
    /**
     * Fail a checkout after 10s rather than hanging a request forever when the
     * database is unreachable. A kiosk that spins is worse than one that shows an
     * honest "try again" — `ADAPTER_UNAVAILABLE`/`DATABASE_ERROR` both carry a
     * retryable flag for exactly this.
     */
    connect_timeout: 10,
    /**
     * Recycle idle connections after 5 minutes. A hospital's network gear happily
     * drops long-idle TCP sessions and a stale pooled connection surfaces as a
     * random query error much later; retiring them proactively avoids it.
     */
    idle_timeout: 300,
    // Spread, not `onnotice: undefined` — exactOptionalPropertyTypes rejects
    // present-and-undefined. TLS is decided by DATABASE_URL, not here.
    ...(isProduction ? { onnotice: () => {} } : {}),
  })

/**
 * Bridge postgres-js's query log into our redacting logger.
 *
 * A query string can contain a literal — and a literal can be PHI — so this NEVER
 * logs parameters and only logs the SQL text at `debug`, which production does not
 * emit. `redact()` in the logger is the backstop, but not sending the values is the
 * actual control.
 */
const drizzleLogger = {
  logQuery: (query: string): void => {
    logger.debug('db query', { sql: query })
  },
}

/**
 * The dev-only global cache. Typed rather than `any`, and namespaced so it cannot
 * collide with another library doing the same trick.
 */
const globalForDb = globalThis as unknown as {
  __mk_pool?: Sql
  __mk_db?: PostgresJsDatabase<typeof schema>
}

const pool: Sql = globalForDb.__mk_pool ?? buildPool()

export const db: PostgresJsDatabase<typeof schema> =
  globalForDb.__mk_db ??
  drizzle(pool, {
    schema,
    // Log at debug only, and never in production (LOG_LEVEL gates it out anyway).
    logger: isProduction ? false : drizzleLogger,
  })

if (!isProduction) {
  globalForDb.__mk_pool = pool
  globalForDb.__mk_db = db
}

/**
 * Close the pool. Called by the worker's shutdown handler and by tests; a Next
 * route handler never calls this — the pool lives as long as the process.
 */
export const closeDb = async (): Promise<void> => {
  await pool.end({ timeout: 5 })
}

/** The raw pool, for the two callers that need it: the migrator and a health ping. */
export const sql: Sql = pool

export type DatabasePing = {
  readonly ok: boolean
  readonly latencyMs: number | null
  readonly detail: string
}

/**
 * Probe Postgres for `/api/health`.
 *
 * `select 1` and nothing else. Counting rows in a patient table would make the
 * health endpoint a source of load and — worse — of information about how many
 * patients a clinic saw, which is not something an unauthenticated endpoint should
 * be able to answer.
 *
 * Resolves rather than throws: the endpoint names the component that is down and
 * stays up.
 */
export const pingDatabase = async (): Promise<DatabasePing> => {
  const startedAt = performance.now()
  try {
    await pool`select 1`
    return {
      ok: true,
      latencyMs: Math.round(performance.now() - startedAt),
      detail: 'select 1',
    }
  } catch (error) {
    return {
      ok: false,
      latencyMs: null,
      detail: error instanceof Error ? error.message : 'select 1 failed',
    }
  }
}

export { schema }
