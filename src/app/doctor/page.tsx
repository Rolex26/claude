import type { Metadata, Route } from 'next'
import Link from 'next/link'

import { QueueList, type QueueRowView } from '@/components/doctor/queue-list'
import { StaffHeader } from '@/components/staff/staff-header'
import type { RedFlagSeverity } from '@/db/schema/clinical'
import { STAFF_ROLE } from '@/db/schema/staff'
import { requireStaffPage } from '@/lib/staff-page'
import { cn } from '@/lib/utils'

import { listQueue } from '@/features/intake/repository'
import { severitiesFor } from '@/features/interview/red-flag-store'
import { SEVERITY } from '@/features/interview/red-flags'

/**
 * The queue.
 *
 * ── The first paint comes from the database, not from a fetch ────────────────
 * This page calls `listQueue` directly rather than fetching `/api/doctor/queue`. A doctor
 * opening the console gets rows in the first response instead of a spinner followed by
 * rows, and the request never leaves the machine. `QueueList` then polls the HTTP route to
 * stay current, so the endpoint is still the live source — the server render is a head
 * start, not a second implementation.
 *
 * The row shape is duplicated between here and the route, and that is the cost. It is
 * contained by both projecting from the same `listQueue` + `severitiesFor` pair, so a
 * column added to one is available to the other; a drift shows up as a missing field on
 * the polled update, not as wrong data.
 *
 * ── Not audited, deliberately ────────────────────────────────────────────────
 * Reading the queue is not reading a patient's record: no name, no age, no answer text
 * (see `queue-list.tsx`). `intake.viewed` is recorded when a chart is opened, which is the
 * moment §2 cares about. Auditing the list as well would add a row every ten seconds per
 * open console and bury the reads that matter.
 */
export const metadata: Metadata = {
  title: 'Queue · MediKiosk',
  robots: { index: false, follow: false },
}

const worst = (severities: readonly RedFlagSeverity[] | undefined): RedFlagSeverity | null => {
  if (severities === undefined || severities.length === 0) return null
  if (severities.includes(SEVERITY.urgent)) return SEVERITY.urgent
  return SEVERITY.expedite
}

export default async function DoctorQueuePage({ searchParams }: PageProps<'/doctor'>) {
  const { session } = await requireStaffPage({ attempted: '/doctor' })

  const params = await searchParams
  const rawMine = params['mine']
  const mine = (Array.isArray(rawMine) ? rawMine[0] : rawMine) === 'true'

  const limit = 50
  const rows = await listQueue({
    limit,
    offset: 0,
    ...(mine ? { staffId: session.staffId } : {}),
  })
  const severities = await severitiesFor(rows.map((row) => row.id))

  const initial: readonly QueueRowView[] = rows.map((row) => ({
    intakeId: row.id,
    accessCode: row.accessCode,
    status: row.status,
    locale: row.locale,
    kioskId: row.kioskId,
    assignedStaffId: row.assignedStaffId,
    mine: row.assignedStaffId === session.staffId,
    answerCount: row.answerCount,
    waitingSinceIso: row.createdAt.toISOString(),
    severity: worst(severities.get(row.id)),
    redFlagCount: severities.get(row.id)?.length ?? 0,
  }))

  const urgentCount = initial.filter((row) => row.severity === 'urgent').length

  return (
    <>
      <StaffHeader
        role={session.role}
        title="Waiting room"
        subtitle={
          urgentCount === 0
            ? 'History already taken. Open a chart to read it.'
            : `${urgentCount} ${urgentCount === 1 ? 'patient' : 'patients'} flagged urgent.`
        }
      >
        {/*
          Links, not buttons with client state. The filter is in the URL, so a doctor can
          bookmark "my list", the back button behaves, and the server render already has the
          right rows — a client-side toggle would need a fetch before it could show anything.
        */}
        <nav aria-label="Queue filter" className="flex rounded-lg border border-border p-0.5">
          {([
            { href: '/doctor', label: 'Everyone', active: !mine },
            { href: '/doctor?mine=true', label: 'Mine', active: mine },
          ] satisfies readonly { href: Route; label: string; active: boolean }[]).map((tab) => (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={tab.active ? 'page' : undefined}
              className={cn(
                'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                tab.active
                  ? 'bg-secondary text-secondary-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {tab.label}
            </Link>
          ))}
        </nav>

        {session.role === STAFF_ROLE.admin ? (
          <Link
            href="/admin"
            className="rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            Admin
          </Link>
        ) : null}
      </StaffHeader>

      <div className="mx-auto w-full max-w-7xl px-6 py-6">
        <QueueList initial={initial} initialHasMore={rows.length === limit} mine={mine} />
      </div>
    </>
  )
}
