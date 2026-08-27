/**
 * A real Postgres, with no Postgres to install.
 *
 * PGlite is PostgreSQL compiled to WebAssembly. `@electric-sql/pglite-socket` puts
 * it behind a TCP listener that speaks the genuine Postgres wire protocol, so this
 * module starts a server on whatever address `DATABASE_URL` already names and
 * every other part of MediKiosk carries on unchanged.
 *
 * ── Why a socket, and not `drizzle-orm/pglite` ───────────────────────────────
 * Drizzle ships a PGlite driver, and using it would have been less code: swap the
 * driver inside `src/db/index.ts` and done. It was the wrong answer twice over.
 *
 * The first reason is types. `PgliteDatabase` and `PostgresJsDatabase` are
 * different generic instantiations of `PgDatabase`, so `db` could no longer be
 * exported as `PostgresJsDatabase<typeof schema>` and every repository that names
 * that type would have had to widen. A dev convenience does not get to reshape the
 * production type surface.
 *
 * The second reason is fatal. `drizzle-orm/pglite` is in-process, and MediKiosk is
 * not one process: `pnpm worker` runs the ASR/OCR/summary consumers, `pnpm db:seed`
 * and `pnpm db:migrate` are separate invocations. Each would have opened its own
 * private in-memory database and seen an empty schema, so seeding would appear to
 * work and the app would still show nothing. A socket makes them all clients of
 * one database over TCP — the same topology as real Postgres, which is the whole
 * point of a fallback you can trust.
 *
 * ── Fidelity ─────────────────────────────────────────────────────────────────
 * This is not a mock. It is PostgreSQL 18, and it was verified to run this repo's
 * own `src/db/migrations` unmodified: all eleven tables, `gen_random_uuid()`
 * defaults (core since Postgres 13, so no extension is needed), transactions that
 * actually roll back, `RETURNING`, and unique violations arriving as SQLSTATE
 * 23505 carrying the real constraint name.
 *
 * Three limits worth knowing, and the third one bites.
 *
 * Queries are serialised through one WASM instance, so this is slower under
 * concurrency than a real server and is not a load-testing target. And the version is
 * whatever PGlite bundles, which will not be byte-identical to the Postgres in
 * `docker-compose.yml` — close enough for development, not a substitute for testing a
 * migration against the real thing before it ships.
 *
 * The third is not a performance note. **`@electric-sql/pglite-socket` 0.2.10 corrupts
 * the wire protocol once two client connections have queries in flight at the same
 * time.** An earlier version of this comment claimed "Drizzle cannot tell the
 * difference, because there is no meaningful difference to tell", and that was wrong:
 * a clean clone with no Docker answered 500 to `GET /api/interview` the moment a
 * patient reached the first question, because `src/features/interview/state.ts` reads
 * the patient, the answers and the consent grants in one `Promise.all`. With
 * `DATABASE_POOL_MAX=1` it passes; with 2 it throws `RangeError: The value of "offset"
 * is out of range … Received 36` inside postgres-js's `DataRow` handler, having lost
 * message-boundary alignment. With 10 the listener is left refusing connections with
 * `ECONNRESET`. The error names whichever statement was unlucky enough to be parsed
 * after the desync, which is why this reads as an application bug for a long time.
 *
 * `src/db/index.ts` pins its pool to a single connection whenever this stand-in is the
 * thing on the other end, which makes the app itself safe and costs nothing — a wider
 * pool never bought throughput against a single WASM instance. What it cannot fix is a
 * second PROCESS: `pnpm db:seed` and `pnpm worker` do not run `instrumentation.ts` and
 * so never learn that the stand-in is what they are talking to. Seeding while the dev
 * server is actively serving requests can therefore still desync the listener. If that
 * happens, the fix is the one this module logs on startup: `docker compose up postgres`.
 * Deleting `.medikiosk-dev-store/postgres` and restarting recovers a poisoned store.
 *
 * ── Why the imports are dynamic ──────────────────────────────────────────────
 * Both PGlite packages are devDependencies, and `output: 'standalone'` traces
 * imports to decide what ships. A static import would pull a WASM Postgres into
 * the production server bundle — and a fallback datastore sitting in a hospital's
 * deployment artefact is precisely what `DEV_STORE_FALLBACK` exists to prevent.
 * Importing inside the function means production never evaluates it, and if some
 * future edit ever reached this code in production it would fail loudly on a
 * missing module rather than quietly serving patients from a WASM database.
 */

import { mkdir } from 'node:fs/promises'

import { logger } from '@/lib/logger'
import { env } from '@/lib/env'

import { formatTarget, isListening, parseTcpTarget, type TcpTarget } from './tcp-probe'

/**
 * Where the database lives on disk.
 *
 * On disk rather than in memory so that a seeded database survives the dev server
 * restarting, which it does constantly. Gitignored, and named with a leading dot
 * and a `dev` in the middle so nobody mistakes it for something to back up.
 */
export const DEV_POSTGRES_DATA_DIR = '.medikiosk-dev-store/postgres'

export type DevPostgres = {
  readonly target: TcpTarget
  readonly dataDir: string
  readonly stop: () => Promise<void>
}

/**
 * Start the stand-in, unless a real Postgres is already listening.
 *
 * Returns `null` for "not needed" — which is the good case, and the one a
 * developer with Docker running will always hit.
 */
export const startDevPostgres = async (): Promise<DevPostgres | null> => {
  const target = parseTcpTarget(env.DATABASE_URL, 5432)

  if (await isListening(target)) {
    logger.info('dev store: postgres already listening, using it', {
      target: formatTarget(target),
    })
    return null
  }

  const { PGlite } = await import('@electric-sql/pglite')
  const { PGLiteSocketServer } = await import('@electric-sql/pglite-socket')

  /**
   * Create the data directory before PGlite is handed it. PGlite's WASM filesystem
   * does a plain `mkdir` of the leaf and does NOT create the parent, so on the first
   * boot of a clean checkout — the exact case this whole module exists for —
   * `PGlite.create` throws `ENOENT` on `.medikiosk-dev-store/postgres` because
   * `.medikiosk-dev-store` is not there yet. `recursive: true` makes both directories
   * and is a no-op on the second run, so the seeded database still survives a restart.
   */
  await mkdir(DEV_POSTGRES_DATA_DIR, { recursive: true })

  const database = await PGlite.create({ dataDir: DEV_POSTGRES_DATA_DIR })

  const server = new PGLiteSocketServer({
    db: database,
    host: target.host,
    port: target.port,
    /**
     * Headroom for other PROCESSES, not for a wider pool in the app.
     *
     * `src/db/index.ts` pins its own pool to one connection when this stand-in is
     * running, because more than one in-flight query desyncs pglite-socket's wire
     * protocol (see the fidelity note above). This limit is what still lets a
     * `pnpm db:seed` or a `pnpm worker` connect at all — refusing them outright
     * would break seeding a fresh clone, which is the main thing this module exists
     * to make possible. The default here is 1, which would refuse them.
     */
    maxConnections: env.DATABASE_POOL_MAX + 6,
  })

  await server.start()

  logger.warn('dev store: started an in-process PostgreSQL (PGlite) — DEVELOPMENT ONLY', {
    target: formatTarget(target),
    dataDir: DEV_POSTGRES_DATA_DIR,
    reason: 'nothing was listening on DATABASE_URL',
    fidelity: 'real PostgreSQL over the real wire protocol; serialised queries, not a load-test target',
    limit:
      'pglite-socket desyncs if two connections have queries in flight at once — the app pins its pool to 1, other processes cannot',
    toUseTheRealThing: 'docker compose up postgres',
  })

  return {
    target,
    dataDir: DEV_POSTGRES_DATA_DIR,
    stop: async () => {
      await server.stop()
      await database.close()
    },
  }
}
