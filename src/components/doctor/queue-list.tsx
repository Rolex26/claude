'use client'

/**
 * The waiting list, live.
 *
 * ── What a row may show, and what it may not ─────────────────────────────────
 * A code, a language, a status, an answer count, a wait time, and the urgency of the
 * highest red flag. No name, no age, no answer text. That is not a UI choice — it is
 * `/api/doctor/queue`'s contract, and the route explains why: opening an intake is an
 * audited read of a patient's record, and a list that showed names would make every page
 * load one of those, which is the same as having no audit trail.
 *
 * The severity badge IS on the row, as a considered exception. A waiting room where the
 * person reporting chest pain is indistinguishable from the person with a six-month cough
 * until somebody clicks them is the failure this feature exists to prevent. A severity says
 * "one of fourteen rules fired", not what the patient said.
 *
 * ── Marigold means one thing ─────────────────────────────────────────────────
 * §5 reserves marigold — the `urgency` tokens — for clinical urgency. It appears on this
 * page only on a row with an urgent red flag. Nothing decorative is ever marigold, so a
 * doctor scanning the list can trust that the colour means the same thing every time.
 *
 * ── Polling, and why it is polling ───────────────────────────────────────────
 * Server-sent events would be tidier and would add a long-lived connection per open
 * console to a deployment whose §8 target is a single hospital VM. Ten seconds is well
 * inside the time it takes to walk to the waiting room. The initial rows are rendered on
 * the server, so this never shows an empty list while a first request is in flight.
 *
 * A poll that fails does NOT clear the list. Stale rows with a visible "last updated" are
 * strictly more useful to somebody standing at a desk than an empty screen, and the
 * timestamp is what stops stale from being mistaken for current.
 */

import Link from 'next/link'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

import type { RedFlagSeverity } from '@/db/schema/clinical'
import { LANGUAGES, isShippedLanguage } from '@/lib/i18n/languages'
import { cn } from '@/lib/utils'
import { api } from '@/store/client'

export type QueueRowView = {
  readonly intakeId: string
  readonly accessCode: string
  readonly status: string
  readonly locale: string
  readonly kioskId: string | null
  readonly assignedStaffId: string | null
  readonly mine: boolean
  readonly answerCount: number
  readonly waitingSinceIso: string
  readonly severity: RedFlagSeverity | null
  readonly redFlagCount: number
}

type QueueResponse = {
  readonly intakes: readonly QueueRowView[]
  readonly hasMore: boolean
}

const POLL_MS = 10_000

/**
 * A wait, in the units somebody standing at a desk thinks in.
 *
 * Minutes up to an hour, then hours and minutes. Never seconds: a row that says "8s"
 * invites reading precision into a number that is one poll interval stale anyway.
 */
const waitedFor = (iso: string, now: number): string => {
  const ms = now - new Date(iso).getTime()
  if (!Number.isFinite(ms) || ms < 0) return 'just now'
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  return `${hours} h ${minutes % 60} min`
}

const languageName = (code: string): string =>
  isShippedLanguage(code) ? LANGUAGES[code].englishName : code

/**
 * ── The clock, as a store outside React rather than state set from an effect ──
 * A wait time needs `Date.now()`, and reading the clock during render makes the server's
 * markup disagree with the browser's. The obvious fix — hold `now` in state, start it at
 * null, set it in an effect — is a cascading render on every mount, and React's lint rule
 * is right to refuse it. The clock genuinely IS an external system, so it is modelled as
 * one and this component subscribes.
 *
 * `clockNow` quantises to the poll interval, and that is load-bearing rather than cosmetic:
 * `useSyncExternalStore` requires a snapshot that is equal between renders, and a raw
 * `Date.now()` returns a different number on every call — React would re-render forever.
 *
 * `clockOnServer` returns null, which is what gives the first paint a wait line with no
 * number in it. That is a deliberate one-tick delay, not a missing feature: "waiting" with
 * no figure is honest, and a figure computed on the server would be wrong by however long
 * the response spent in flight.
 */
const subscribeToClock = (onChange: () => void): (() => void) => {
  const id = setInterval(onChange, POLL_MS)
  return () => clearInterval(id)
}

const clockNow = (): number => Math.floor(Date.now() / POLL_MS) * POLL_MS

const clockOnServer = (): null => null

/**
 * The status words a clinician reads, rather than the enum.
 *
 * `drafting` is the one that matters: it means the patient is still answering, so the
 * chart will grow between now and the consultation. "Still answering" says that;
 * "drafting" says nothing to somebody who has not read the schema.
 */
const STATUS_LABEL: Readonly<Record<string, string>> = {
  drafting: 'Still answering',
  ready: 'Ready',
  accepted: 'Accepted',
}

const SEVERITY_LABEL: Readonly<Record<RedFlagSeverity, string>> = {
  urgent: 'Urgent',
  expedite: 'See sooner',
}

const SeverityBadge = ({ severity, count }: { severity: RedFlagSeverity | null; count: number }) => {
  if (severity === null) return null
  const urgent = severity === 'urgent'
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold',
        urgent
          ? 'bg-urgency text-urgency-foreground'
          : 'border border-urgency-border text-urgency-text',
      )}
    >
      {SEVERITY_LABEL[severity]}
      {count > 1 ? <span className="font-normal opacity-80">×{count}</span> : null}
    </span>
  )
}

export type QueueListProps = {
  readonly initial: readonly QueueRowView[]
  readonly initialHasMore: boolean
  readonly mine: boolean
}

export const QueueList = ({ initial, initialHasMore, mine }: QueueListProps) => {
  const [rows, setRows] = useState<readonly QueueRowView[]>(initial)
  const [hasMore, setHasMore] = useState(initialHasMore)
  const [staleSince, setStaleSince] = useState<number | null>(null)
  const now = useSyncExternalStore(subscribeToClock, clockNow, clockOnServer)

  const poll = useCallback(async (signal: AbortSignal) => {
    try {
      const data = await api<QueueResponse>(
        `/api/doctor/queue?limit=50&mine=${mine ? 'true' : 'false'}`,
        { signal },
      )
      setRows(data.intakes)
      setHasMore(data.hasMore)
      setStaleSince(null)
    } catch {
      /**
       * The list is left exactly as it was. `staleSince` is what tells the reader the
       * screen has stopped tracking the room — see the header note below.
       */
      setStaleSince((current) => current ?? Date.now())
    }
  }, [mine])

  /**
   * Two intervals on the same period rather than one, because they are two different
   * things: the clock above is a render input and this is a network fetch. Sharing a timer
   * would mean a slow poll delays the wait times, and an aborted poll stops the clock.
   *
   * No initial fetch. The server already rendered the current rows into `initial`, so
   * fetching on mount would ask the same question twice and, worse, would flash a second
   * render of identical data.
   */
  useEffect(() => {
    const controller = new AbortController()
    const id = setInterval(() => {
      void poll(controller.signal)
    }, POLL_MS)
    return () => {
      controller.abort()
      clearInterval(id)
    }
  }, [poll])

  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-border bg-card px-6 py-12 text-center">
        <p className="text-base font-medium">
          {mine ? 'Nothing assigned to you' : 'Nobody is waiting'}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          {mine
            ? 'Charts you claim appear here. Switch to everyone to see the whole room.'
            : 'This list updates on its own as patients finish at the kiosk.'}
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      {staleSince === null ? null : (
        <p role="status" className="text-sm text-destructive">
          This list stopped updating {now === null ? 'a moment ago' : waitedFor(new Date(staleSince).toISOString(), now)} ago.
          What you see below is from before that.
        </p>
      )}

      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li key={row.intakeId}>
            <Link
              href={`/doctor/${row.intakeId}`}
              className={cn(
                'flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border bg-card px-4 py-3.5 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                row.severity === 'urgent' ? 'border-urgency-border' : 'border-border',
              )}
            >
              {/* The access code is the handle staff use out loud at the desk, so it is
                  the most prominent thing on the row — and it identifies nobody. */}
              <span className="font-mono text-base font-semibold tabular-nums">
                {row.accessCode}
              </span>

              <SeverityBadge severity={row.severity} count={row.redFlagCount} />

              <span className="text-sm text-muted-foreground">
                {STATUS_LABEL[row.status] ?? row.status}
              </span>

              <span className="text-sm text-muted-foreground">
                {languageName(row.locale)}
              </span>

              <span className="text-sm text-muted-foreground">
                {row.answerCount} answered
              </span>

              <span className="ms-auto flex items-center gap-4 text-sm text-muted-foreground">
                {row.mine ? (
                  <span className="rounded-md bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground">
                    Yours
                  </span>
                ) : row.assignedStaffId === null ? null : (
                  <span className="text-xs">Claimed</span>
                )}
                <span className="tabular-nums">
                  {now === null ? 'waiting' : `waiting ${waitedFor(row.waitingSinceIso, now)}`}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>

      {hasMore ? (
        <p className="px-4 py-2 text-sm text-muted-foreground">
          More than fifty are waiting. This shows the first fifty — the oldest are at the
          bottom of each status group.
        </p>
      ) : null}
    </div>
  )
}
