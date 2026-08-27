import { defineConfig } from 'drizzle-kit'

/**
 * Drizzle Kit configuration.
 *
 * ── Why this file reads process.env directly ─────────────────────────────────
 * `src/lib/env.ts` is the application's contract and is the only place in `src/`
 * that touches `process.env`. This file is not in `src/` and does not run inside
 * the app: `drizzle-kit` is a CLI that loads it in its own process, before and
 * outside any request. Importing the app's env module here would pull the whole
 * Zod schema — and its production refusals — into a migration command, so that
 * `pnpm db:generate` on a laptop could fail for reasons that have nothing to do
 * with the schema. The default below is the same string as env.ts's
 * LOCAL_DEFAULTS.DATABASE_URL, on purpose.
 *
 * ── Why `migrations` is committed and `push` is never used ───────────────────
 * `drizzle-kit push` diffs the schema against a live database and applies the
 * difference. That is a fine tool for a prototype and a bad one for a system
 * holding patient records: it produces no artefact anyone can review, and a
 * column drop looks identical to a column rename. Every change here goes through
 * `db:generate` → a reviewed SQL file in `src/db/migrations/` → `db:migrate`.
 * The erasure story in §8 Module D depends on being able to say exactly which
 * migration created which column.
 */

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://medikiosk:medikiosk@127.0.0.1:5432/medikiosk'

export default defineConfig({
  dialect: 'postgresql',

  /**
   * A directory, not a single file. The two-table erasure design (§8 Module D)
   * splits `consent_receipts` from `patient_data`, and keeping those in separate
   * schema files makes the boundary visible in a file tree rather than only in a
   * comment — someone adding a column has to choose which file it goes in, which
   * is exactly the decision we want them to make consciously.
   */
  schema: './src/db/schema',
  out: './src/db/migrations',

  dbCredentials: { url: DATABASE_URL },

  /**
   * Every table this project creates is prefixed, and `tablesFilter` keeps
   * drizzle-kit from proposing to drop anything it does not recognise. A hospital
   * may well point DATABASE_URL at a database that already has other schemas in
   * it; without this, a `db:generate` could emit DROP TABLE for their tables.
   */
  tablesFilter: ['mk_*'],

  /** Deterministic, reviewable SQL. `breakpoints` splits statements so a failure
   *  reports which statement failed rather than which file. */
  breakpoints: true,
  strict: true,
  verbose: true,
})
