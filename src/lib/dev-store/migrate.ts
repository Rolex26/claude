/**
 * Apply the migrations to a freshly created stand-in database.
 *
 * A stand-in Postgres with no tables in it fails exactly as loudly as no Postgres
 * at all — `relation "mk_intakes" does not exist` instead of `ECONNREFUSED` — so
 * starting the server is only half the job. This runs the repo's own
 * `src/db/migrations` against it, using the same Drizzle migrator that
 * `pnpm db:migrate` uses, over the same wire protocol. There is no second
 * migration path to keep in sync, which is the only reason this is safe.
 *
 * ── Why its own short-lived pool ─────────────────────────────────────────────
 * It would be tempting to reuse the process-wide pool from `src/db/index.ts`.
 * Importing that module here would instead couple the dev-store to the app's
 * database singleton and cache it on `globalThis` before the listener is even up.
 * A pool that exists for four statements and then closes cannot leak into the
 * app's connection budget, and it lets `onnotice` be silenced for just this
 * step — the migrator emits `relation "__drizzle_migrations" already exists,
 * skipping` on every boot after the first, which is noise, not news.
 *
 * ── Idempotence ──────────────────────────────────────────────────────────────
 * Drizzle records applied migrations in `drizzle.__drizzle_migrations`, so this is
 * a no-op on every start after the first. That is what makes it safe to run
 * unconditionally on boot rather than trying to detect a fresh data directory.
 */

import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'

import { logger } from '@/lib/logger'

import { formatTarget, type TcpTarget } from './tcp-probe'

/**
 * Path is relative to the process working directory, which for `next dev`, the
 * worker and every `pnpm` script is the package root. The same string
 * `drizzle.config.ts` uses.
 */
const MIGRATIONS_FOLDER = './src/db/migrations'

export const migrateDevPostgres = async (target: TcpTarget): Promise<void> => {
  /**
   * Credentials are deliberately not read from DATABASE_URL. PGlite ignores the
   * user and database name in the startup packet entirely — it has exactly one
   * database and reports itself as `postgres` regardless of what is asked for —
   * so passing anything here is theatre. Naming that in a literal is more honest
   * than threading a secret-bearing URL through a function that discards it.
   */
  const pool = postgres({
    host: target.host,
    port: target.port,
    user: 'postgres',
    database: 'postgres',
    max: 1,
    connect_timeout: 10,
    onnotice: () => {},
  })

  try {
    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_FOLDER })
    logger.info('dev store: migrations applied', {
      target: formatTarget(target),
      folder: MIGRATIONS_FOLDER,
    })
  } finally {
    await pool.end({ timeout: 5 })
  }
}
