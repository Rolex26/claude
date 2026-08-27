import type { Metadata } from 'next'
import Link from 'next/link'

import { healthAll, residency } from '@/adapters/registry'
import { ErasureForm } from '@/components/admin/erasure-form'
import { StaffTable, type StaffRowView } from '@/components/admin/staff-table'
import { StaffHeader } from '@/components/staff/staff-header'
import { STAFF_ROLE } from '@/db/schema/staff'
import { requireStaffPage } from '@/lib/staff-page'

import { listStaff } from '@/features/staff/repository'

/**
 * The admin console: accounts, erasure, and where the data goes.
 *
 * ── Role is checked on the server, twice over ────────────────────────────────
 * `requireStaffPage({ roles: [admin] })` gates the page and each of the three routes below
 * it re-checks with `requireStaff(request, [STAFF_ROLE.admin])`. That is not redundancy for
 * its own sake: `src/proxy.ts` can only see whether a staff cookie is PRESENT — it cannot
 * verify a signature or read a role — so the page gate is the first real check and the route
 * gate is the one that holds when somebody calls the endpoint directly.
 *
 * A doctor who follows a link here is redirected to `/doctor`, not to the login form.
 * Signing in again would not help; their account is real and simply is not an admin.
 *
 * ── Residency is stated as a fact about this deployment ──────────────────────
 * §8's claim is that a hospital can run MediKiosk with nothing leaving the building. That is
 * a configuration property, not a slogan, so it is read from the adapters actually selected
 * and printed per port. When something does leave, the port is named.
 *
 * ── No queue, no charts, no patient data on this page ────────────────────────
 * An admin's job here is accounts and erasure. Neither needs a name, an answer or a
 * document, so none is fetched — the erasure form takes an id and a code the admin is
 * holding, and shows nothing back about the patient.
 */
export const metadata: Metadata = {
  title: 'Admin · MediKiosk',
  robots: { index: false, follow: false },
}

export default async function AdminPage() {
  const { session } = await requireStaffPage({
    attempted: '/admin',
    roles: [STAFF_ROLE.admin],
  })

  /**
   * `healthAll` actually probes every adapter, so this page load can be as slow as the
   * slowest one. That is the right trade here and it would not be on the kiosk: an admin
   * asking "where does the data go" is asking about the live deployment, and a cached answer
   * from before somebody changed `LLM_ADAPTER` is the wrong answer confidently given. Each
   * probe already fails to an unhealthy row rather than throwing, so one dead port shows as
   * one dead port.
   */
  const [accounts, ports, health] = await Promise.all([
    listStaff(),
    residency(),
    healthAll(),
  ])

  const staff: readonly StaffRowView[] = accounts.map((account) => ({
    id: account.id,
    username: account.username,
    displayName: account.displayName,
    role: account.role,
    status: account.status,
    hasPassword: account.hasPassword,
    lastSeenAtIso: account.lastSeenAt?.toISOString() ?? null,
    createdAtIso: account.createdAt.toISOString(),
  }))

  const healthByPort = new Map(health.map((entry) => [entry.port, entry]))

  return (
    <>
      <StaffHeader role={session.role} title="Admin" subtitle="Accounts, erasure, and where the data goes.">
        <Link
          href="/doctor"
          className="text-sm font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground"
        >
          Back to the queue
        </Link>
      </StaffHeader>

      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-6">
        <StaffTable staff={staff} staffId={session.staffId} />

        <section aria-labelledby="residency-heading" className="rounded-lg border border-border bg-card">
          <div className="border-b border-border px-5 py-3">
            <h2 id="residency-heading" className="text-base font-semibold">
              Where the data goes
            </h2>
          </div>

          <p className="px-5 pt-4 text-sm">
            {ports.fullyOnPremise
              ? 'Every adapter runs inside the hospital. No patient data leaves this deployment.'
              : `Patient data leaves the hospital through: ${ports.egress.join(', ')}.`}
          </p>

          <ul className="divide-y divide-border px-5 pt-3 pb-1">
            {ports.ports.map((entry) => {
              const status = healthByPort.get(entry.port)
              return (
                <li key={entry.port} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2.5">
                  <span className="w-14 text-sm font-medium">{entry.port}</span>
                  <span className="font-mono text-sm">{entry.adapter}</span>
                  <span
                    className={
                      entry.leftPremises
                        ? 'text-xs font-medium text-destructive'
                        : 'text-xs text-muted-foreground'
                    }
                  >
                    {entry.leftPremises ? 'leaves the premises' : 'on-premise'}
                  </span>
                  {/*
                    The adapter's own account of itself, verbatim — including the `[CHECK]`
                    markers it puts in its detail line. A dashboard that filtered those out
                    would be hiding the one sentence an admin most needs to read before
                    trusting the port.
                  */}
                  <span className="flex-1 text-xs text-muted-foreground">
                    {status === undefined
                      ? 'not checked'
                      : `${status.ok ? 'reachable' : 'unreachable'}${status.detail === null ? '' : ` — ${status.detail}`}`}
                  </span>
                </li>
              )
            })}
          </ul>
        </section>

        <ErasureForm />
      </div>
    </>
  )
}
