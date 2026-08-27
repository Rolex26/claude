/**
 * `pnpm db:seed` — make an empty database usable.
 *
 * ── What it creates, and what it deliberately does not ───────────────────────
 * Two staff accounts and nothing else. No sample patients, no fake answers, no demo
 * intakes. A seeded patient record is indistinguishable from a real one three weeks later,
 * and a demo that shows a chart nobody filled in is a demo of the screen rather than of the
 * system. Every intake in this database got there through the kiosk.
 *
 * ── Idempotent ──────────────────────────────────────────────────────────────
 * Safe to run twice. An existing username is reported and skipped rather than being an
 * error, because `db:seed` after `db:migrate` is a thing an operator will do more than once
 * while getting a deployment up.
 *
 * ── Refuses to run in production ────────────────────────────────────────────
 * The passwords are printed to the terminal, which is the only way a first login is
 * possible and exactly what must never happen on a real deployment. `NODE_ENV=production`
 * exits non-zero with an explanation. A production deployment creates its first admin by
 * running this against a staging copy and re-hashing, or by mapping an IdP identity — which
 * is the intended path anyway (`features/staff/passwords.ts` explains why).
 *
 * ── The password is generated, not hardcoded ─────────────────────────────────
 * `admin/admin` in a seed file ends up in a screenshot, then in a slide deck, then on a
 * kiosk at a hospital. A random one has to be read from this output, which means it has to
 * be stored somewhere on purpose.
 */

import { randomBytes } from 'node:crypto'

import { closeDb } from '@/db'
import { STAFF_ROLE } from '@/db/schema'
import { env, isProduction } from '@/lib/env'
import { createStaff, hasActiveAdmin, listStaff } from '@/features/staff/repository'
import { ERROR_CODE, isAppError } from '@/lib/errors'

/**
 * Twelve bytes of base64url — 16 characters, no ambiguous glyphs to mistype off a terminal,
 * and comfortably past `createStaffSchema`'s twelve-character minimum.
 */
const generatePassword = (): string => randomBytes(12).toString('base64url')

type SeedAccount = {
  readonly username: string
  readonly displayName: string
  readonly role: (typeof STAFF_ROLE)[keyof typeof STAFF_ROLE]
}

const ACCOUNTS: readonly SeedAccount[] = [
  { username: 'admin', displayName: 'Kiosk Administrator', role: STAFF_ROLE.admin },
  { username: 'doctor', displayName: 'Duty Doctor', role: STAFF_ROLE.doctor },
]

const main = async (): Promise<void> => {
  if (isProduction) {
    console.error(
      'db:seed refuses to run with NODE_ENV=production: it prints passwords to stdout.\n' +
        'Create the first account through your identity provider, or run this against a\n' +
        'non-production database and copy the row.',
    )
    process.exitCode = 1
    return
  }

  console.log(`seeding ${env.DATABASE_URL.replace(/\/\/[^@]*@/, '//***@')}`)

  const existing = new Set((await listStaff()).map((account) => account.username))
  const created: { readonly username: string; readonly password: string }[] = []

  for (const account of ACCOUNTS) {
    if (existing.has(account.username)) {
      console.log(`  ${account.username.padEnd(8)} already exists — left alone`)
      continue
    }

    const password = generatePassword()
    try {
      await createStaff({ ...account, password })
      created.push({ username: account.username, password })
      console.log(`  ${account.username.padEnd(8)} created (${account.role})`)
    } catch (error) {
      /**
       * A conflict here means somebody created the account between the list and the insert.
       * Reported and skipped; anything else is a real failure and is re-thrown.
       */
      if (isAppError(error) && error.code === ERROR_CODE.CONFLICT) {
        console.log(`  ${account.username.padEnd(8)} was created concurrently — left alone`)
        continue
      }
      throw error
    }
  }

  if (created.length > 0) {
    console.log('\n  ── sign in with these, then change them ──')
    for (const account of created) {
      console.log(`  ${account.username.padEnd(8)} ${account.password}`)
    }
    console.log(
      '\n  Printed once and not stored anywhere. Lost passwords are re-created by\n' +
        '  deleting the row and running this again.',
    )
  }

  /**
   * Checked at the end rather than assumed. A database with rows but no active admin has no
   * way to create one through the UI, and finding that out during a demo is worse than
   * finding it out here.
   */
  if (!(await hasActiveAdmin())) {
    console.error('\n  WARNING: there is no active admin account in this database.')
    process.exitCode = 1
  }
}

main()
  .catch((error: unknown) => {
    console.error('seed failed:', error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(() => {
    /**
     * The pool has to be closed or the process hangs. `tsx` does not exit on an open
     * postgres connection, and a seed script that never returns looks like a seed script
     * that is still working.
     */
    void closeDb()
  })
