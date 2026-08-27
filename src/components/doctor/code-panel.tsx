'use client'

/**
 * Suggested terminology codes, and the doctor's decision on each.
 *
 * ── Every code here is a suggestion, including the confident ones ─────────────
 * The confidence figure is the mapping's, not a clinical probability, and a high number
 * means "these strings matched well" rather than "this is the diagnosis". So nothing is
 * pre-accepted, nothing is sorted so the top item looks chosen, and the buttons are the
 * same size for accept and reject. §1 again: the machine collects, the doctor decides.
 *
 * ── The NAMASTE caveat is on the screen, not in a README ──────────────────────
 * NAMASTE has no public bulk download and no official machine-readable mapping file. These
 * codes come from a hand-curated seed file transcribed by eye, and the seed adapter reports
 * `codesVerified: false`. A clinician about to put one of these in a record is entitled to
 * know that, at the moment they are about to do it.
 *
 * ── A rejected code does not disappear ───────────────────────────────────────
 * It stays visible with its decision, because "we suggested this and the doctor said no" is
 * a fact about the consultation. Hiding it would let the same wrong suggestion be
 * re-litigated on the next screen refresh, and would hide a pattern of bad mappings from
 * whoever maintains the seed file.
 */

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { ApiError, api } from '@/store/client'

export type SuggestionCardView = {
  readonly id: string
  readonly system: string
  readonly code: string
  readonly display: string
  readonly sourceQuestionKey: string | null
  readonly confidence: number | null
  readonly decision: string
}

export type CodePanelProps = {
  readonly intakeId: string
  readonly suggestions: readonly SuggestionCardView[]
  readonly locked: boolean
  /** True when the codes adapter cannot vouch for its own code values. */
  readonly codesVerified: boolean
}

/**
 * The exact `CODE_SYSTEM` values, which are already display-ready.
 *
 * A lookup rather than printing `suggestion.system` straight through, so a system added to
 * the schema with a machine-shaped value cannot reach a clinician's screen unlabelled — and
 * the fallback prints the raw value rather than blanking, because an unlabelled code is
 * still a code somebody has to decide about.
 */
const SYSTEM_LABEL: Readonly<Record<string, string>> = {
  NAMASTE: 'NAMASTE',
  'ICD-11': 'ICD-11',
}

export const CodePanel = ({ intakeId, suggestions, locked, codesVerified }: CodePanelProps) => {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  if (suggestions.length === 0) return null

  const decide = (suggestionId: string, decision: 'accepted' | 'rejected') => {
    setBusyId(suggestionId)
    setFailed(null)
    void (async () => {
      try {
        await api(`/api/doctor/intakes/${intakeId}/codes/decide`, {
          method: 'POST',
          body: { suggestionId, decision },
        })
        startTransition(() => {
          router.refresh()
        })
      } catch (error) {
        setFailed(error instanceof ApiError ? error.message : 'we could not record that decision')
      } finally {
        setBusyId(null)
      }
    })()
  }

  return (
    <section aria-labelledby="codes-heading" className="rounded-lg border border-border bg-card">
      <div className="border-b border-border px-5 py-3">
        <h2 id="codes-heading" className="text-base font-semibold">
          Suggested codes
        </h2>
      </div>

      <ul className="divide-y divide-border">
        {suggestions.map((suggestion) => {
          const decided = suggestion.decision !== 'suggested'
          return (
            <li
              key={suggestion.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5"
            >
              <span className="rounded-md border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground">
                {SYSTEM_LABEL[suggestion.system] ?? suggestion.system}
              </span>

              <span className="font-mono text-sm tabular-nums">{suggestion.code}</span>

              <span className="flex-1 text-sm">{suggestion.display}</span>

              {suggestion.confidence === null ? null : (
                <span className="text-xs tabular-nums text-muted-foreground">
                  match {Math.round(suggestion.confidence * 100)}%
                </span>
              )}

              {decided ? (
                <span
                  className={cn(
                    'rounded-md px-2 py-0.5 text-xs font-medium',
                    suggestion.decision === 'accepted'
                      ? 'bg-secondary text-secondary-foreground'
                      : 'text-muted-foreground line-through',
                  )}
                >
                  {suggestion.decision === 'accepted' ? 'Accepted' : 'Rejected'}
                </span>
              ) : locked ? (
                <span className="text-xs text-muted-foreground">Not decided</span>
              ) : (
                <span className="flex gap-2">
                  <Button
                    size="sm"
                    disabled={busyId === suggestion.id || pending}
                    onClick={() => {
                      decide(suggestion.id, 'accepted')
                    }}
                  >
                    Accept
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyId === suggestion.id || pending}
                    onClick={() => {
                      decide(suggestion.id, 'rejected')
                    }}
                  >
                    Reject
                  </Button>
                </span>
              )}
            </li>
          )
        })}
      </ul>

      {codesVerified ? null : (
        <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">
          These come from a hand-transcribed seed file. NAMASTE publishes no bulk download or
          official mapping file, so the code values have not been checked against a
          published source — confirm any code before it enters a record.
        </p>
      )}

      {failed === null ? null : (
        <p role="alert" className="border-t border-border px-5 py-3 text-sm text-destructive">
          {failed}
        </p>
      )}
    </section>
  )
}
