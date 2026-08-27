'use client'

/**
 * The claim button.
 *
 * ── Reading a chart does not claim it ────────────────────────────────────────
 * `/api/doctor/intakes/[id]` explicitly does not assign on read: a doctor covering a
 * colleague's list, a registrar checking a red flag, an admin verifying an erasure request
 * all read without taking ownership. Claiming is this deliberate POST, because an
 * assignment that happens as a side effect of curiosity is an assignment nobody trusts.
 *
 * ── First writer wins, and losing is not an error ────────────────────────────
 * `assignIntake`'s WHERE clause includes `assigned_staff_id is null`, so two doctors
 * pressing this at once produce one assignment and one `claimed: false`. The loser is not
 * shown a failure — they are shown who has it, which is the information they actually
 * needed. The refresh is what puts that on screen.
 */

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'

import { Button } from '@/components/ui/button'
import { ApiError, api } from '@/store/client'

export type ClaimButtonProps = {
  readonly intakeId: string
  readonly mine: boolean
  readonly claimedByOther: boolean
}

export const ClaimButton = ({ intakeId, mine, claimedByOther }: ClaimButtonProps) => {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  if (mine) {
    return (
      <span className="rounded-md bg-secondary px-2.5 py-1 text-xs font-medium text-secondary-foreground">
        Yours
      </span>
    )
  }

  const claim = () => {
    setBusy(true)
    setFailed(null)
    void (async () => {
      try {
        await api(`/api/doctor/intakes/${intakeId}/assign`, { method: 'POST' })
        startTransition(() => {
          router.refresh()
        })
      } catch (error) {
        setFailed(error instanceof ApiError ? error.message : 'we could not claim this')
      } finally {
        setBusy(false)
      }
    })()
  }

  return (
    <span className="flex items-center gap-3">
      {claimedByOther ? (
        <span className="text-xs text-muted-foreground">Claimed by a colleague</span>
      ) : (
        <Button variant="outline" onClick={claim} disabled={busy || pending}>
          {busy ? 'Claiming…' : 'Claim'}
        </Button>
      )}
      {failed === null ? null : (
        <span role="alert" className="text-xs text-destructive">
          {failed}
        </span>
      )}
    </span>
  )
}
