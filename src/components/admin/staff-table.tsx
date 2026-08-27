'use client'

/**
 * Staff accounts: who can sign in, and switching them off.
 *
 * ── Accounts are disabled, never deleted ─────────────────────────────────────
 * `disableStaff` flips a status. It does not remove the row, because `audit_log.actor_staff_id`
 * points at it — a deleted account would orphan every read that person ever made, and an
 * audit trail whose actors can be erased answers "who read this record" with a null. So the
 * only destructive action here is reversible in the only sense that matters: the history
 * survives it.
 *
 * ── The last admin cannot be disabled ────────────────────────────────────────
 * The route refuses with a CONFLICT and says why. This form does not try to predict it —
 * it shows the message. Duplicating the "is this the last admin" rule in the browser would
 * give two answers to one question, and the browser's would be the stale one.
 *
 * ── The password appears once, in a request body ─────────────────────────────
 * Typed here, POSTed, and never read back: `StaffView` has no hash field, so there is
 * nothing to display even by accident. The field is cleared on success. Twelve characters
 * minimum, enforced by `createStaffSchema`, and stated on screen so the failure is not a
 * surprise.
 */

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'

import { Button } from '@/components/ui/button'
import { STAFF_ROLE, type StaffRole } from '@/db/schema/staff'
import { cn } from '@/lib/utils'
import { ApiError, api } from '@/store/client'

export type StaffRowView = {
  readonly id: string
  readonly username: string | null
  readonly displayName: string
  readonly role: string
  readonly status: string
  readonly hasPassword: boolean
  readonly lastSeenAtIso: string | null
  readonly createdAtIso: string
}

export type StaffTableProps = {
  readonly staff: readonly StaffRowView[]
  /** The signed-in admin, so "this is you" can be said before they disable themselves. */
  readonly staffId: string
}

const ROLE_LABEL: Readonly<Record<string, string>> = {
  doctor: 'Doctor',
  admin: 'Admin',
}

export const StaffTable = ({ staff, staffId }: StaffTableProps) => {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [role, setRole] = useState<StaffRole>(STAFF_ROLE.doctor)
  const [password, setPassword] = useState('')
  const [creating, setCreating] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  const refresh = () => {
    startTransition(() => {
      router.refresh()
    })
  }

  const create = () => {
    setCreating(true)
    setFailed(null)
    void (async () => {
      try {
        await api('/api/admin/staff', {
          method: 'POST',
          body: { username, displayName, role, password },
        })
        setUsername('')
        setDisplayName('')
        setPassword('')
        refresh()
      } catch (error) {
        setFailed(error instanceof ApiError ? error.message : 'we could not create that account')
      } finally {
        setCreating(false)
      }
    })()
  }

  const disable = (id: string) => {
    setBusyId(id)
    setFailed(null)
    void (async () => {
      try {
        await api(`/api/admin/staff/${id}/disable`, { method: 'POST' })
        refresh()
      } catch (error) {
        setFailed(error instanceof ApiError ? error.message : 'we could not disable that account')
      } finally {
        setBusyId(null)
      }
    })()
  }

  return (
    <section aria-labelledby="staff-heading" className="rounded-lg border border-border bg-card">
      <div className="border-b border-border px-5 py-3">
        <h2 id="staff-heading" className="text-base font-semibold">
          Staff accounts
        </h2>
      </div>

      <ul className="divide-y divide-border">
        {staff.map((account) => {
          const disabled = account.status !== 'active'
          return (
            <li
              key={account.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5"
            >
              <span className={cn('text-sm font-medium', disabled ? 'text-muted-foreground' : '')}>
                {account.displayName}
                {account.id === staffId ? (
                  <span className="ms-2 text-xs font-normal text-muted-foreground">this is you</span>
                ) : null}
              </span>

              <span className="font-mono text-xs text-muted-foreground">
                {account.username ?? 'no username'}
              </span>

              <span className="rounded-md border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground">
                {ROLE_LABEL[account.role] ?? account.role}
              </span>

              {account.hasPassword ? null : (
                <span className="text-xs text-muted-foreground">no password set</span>
              )}

              <span className="flex-1 text-xs text-muted-foreground">
                {account.lastSeenAtIso === null
                  ? 'never signed in'
                  : `last seen ${new Date(account.lastSeenAtIso).toLocaleString()}`}
              </span>

              {disabled ? (
                <span className="text-xs font-medium text-muted-foreground">Disabled</span>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyId === account.id || pending}
                  onClick={() => {
                    disable(account.id)
                  }}
                >
                  Disable
                </Button>
              )}
            </li>
          )
        })}
      </ul>

      <div className="flex flex-col gap-4 border-t border-border px-5 py-5">
        <h3 className="text-sm font-semibold">Add an account</h3>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Username</span>
            <input
              value={username}
              onChange={(event) => {
                setUsername(event.target.value)
              }}
              autoComplete="off"
              spellCheck={false}
              className="rounded-lg border border-input bg-background px-3 py-2 font-mono text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
            <span className="text-xs text-muted-foreground">
              Letters, digits, dot, dash and underscore. At least three characters.
            </span>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Name as it should appear</span>
            <input
              value={displayName}
              onChange={(event) => {
                setDisplayName(event.target.value)
              }}
              autoComplete="off"
              className="rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Role</span>
            <select
              value={role}
              onChange={(event) => {
                setRole(event.target.value as StaffRole)
              }}
              className="rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <option value={STAFF_ROLE.doctor}>Doctor</option>
              <option value={STAFF_ROLE.admin}>Admin</option>
            </select>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Password</span>
            <input
              type="password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value)
              }}
              autoComplete="new-password"
              className="rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
            <span className="text-xs text-muted-foreground">
              At least twelve characters. Length is what matters; no other rules.
            </span>
          </label>
        </div>

        <div>
          <Button
            disabled={
              creating ||
              pending ||
              username.trim().length < 3 ||
              displayName.trim().length === 0 ||
              password.length < 12
            }
            onClick={create}
          >
            {creating ? 'Creating…' : 'Create account'}
          </Button>
        </div>
      </div>

      {failed === null ? null : (
        <p role="alert" className="border-t border-border px-5 py-3 text-sm text-destructive">
          {failed}
        </p>
      )}
    </section>
  )
}
