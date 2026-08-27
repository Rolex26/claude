'use client'

/**
 * The urgency banner, and the only marigold on the console.
 *
 * ── §5's reservation, cashed ─────────────────────────────────────────────────
 * Marigold means clinical urgency and nothing else, anywhere in this product. That promise
 * is only worth something if the colour is genuinely rare, so this is the one component on
 * a chart allowed to use the `urgency` tokens — not the summary, not an unsaved-changes
 * warning, not a failed request.
 *
 * ── Acknowledging is not resolving ───────────────────────────────────────────
 * The button records that a named clinician has seen the flag, with a timestamp. It does
 * not clear the flag, does not change its severity, and does not remove it from the banner —
 * `features/doctor/chart.ts` puts it plainly: acknowledging that a patient reported chest
 * pain does not mean the chest pain stopped. So the row stays, and gains a line saying who
 * saw it and when.
 *
 * ── What the patient was already told ────────────────────────────────────────
 * `patientNotice` is the sentence the kiosk showed this patient in their own language,
 * passed down from the server. It is here so the doctor does not repeat it and — more
 * importantly — does not contradict it. A patient told to speak to the counter immediately
 * and then asked to sit back down has been failed by the software, not by the doctor.
 */

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'

import { Button } from '@/components/ui/button'
import type { RedFlagSeverity } from '@/db/schema/clinical'
import { cn } from '@/lib/utils'
import { ApiError, api } from '@/store/client'

export type RedFlagCardView = {
  readonly id: string
  readonly ruleId: string
  readonly severity: RedFlagSeverity
  readonly label: string
  readonly triggeredBy: readonly string[]
  readonly acknowledgedAtIso: string | null
  readonly acknowledgedByStaffId: string | null
  /** What the kiosk told the patient, in the patient's language. Null if the rule is gone. */
  readonly patientNotice: string | null
}

export type RedFlagPanelProps = {
  readonly intakeId: string
  readonly flags: readonly RedFlagCardView[]
  /** The signed-in staff id, so "acknowledged by you" can be said rather than an opaque id. */
  readonly staffId: string
}

const SEVERITY_HEADING: Readonly<Record<RedFlagSeverity, string>> = {
  urgent: 'Urgent — see this patient now',
  expedite: 'See this patient sooner than the queue order',
}

export const RedFlagPanel = ({ intakeId, flags, staffId }: RedFlagPanelProps) => {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  if (flags.length === 0) return null

  const urgent = flags.some((flag) => flag.severity === 'urgent')
  const heading = SEVERITY_HEADING[urgent ? 'urgent' : 'expedite']

  const acknowledge = (redFlagId: string) => {
    setBusyId(redFlagId)
    setFailed(null)
    void (async () => {
      try {
        await api(`/api/doctor/intakes/${intakeId}/red-flags`, {
          method: 'POST',
          body: { redFlagId },
        })
        /**
         * `refresh` re-runs the Server Component, which re-reads the flag with its new
         * acknowledgement. Keeping a local copy in state would mean this component and the
         * database disagreeing the moment a colleague acknowledges the same flag from
         * another workstation — which on a shared urgent flag is exactly when it matters.
         */
        startTransition(() => {
          router.refresh()
        })
      } catch (error) {
        setFailed(
          error instanceof ApiError
            ? error.message
            : 'we could not record that acknowledgement',
        )
      } finally {
        setBusyId(null)
      }
    })()
  }

  return (
    <section
      aria-labelledby="red-flags-heading"
      className={cn(
        'rounded-lg border',
        urgent ? 'border-urgency-border bg-urgency/10' : 'border-urgency-border',
      )}
    >
      <div className={cn('rounded-t-lg px-5 py-3', urgent ? 'bg-urgency' : '')}>
        <h2
          id="red-flags-heading"
          className={cn(
            'text-base font-semibold',
            urgent ? 'text-urgency-foreground' : 'text-urgency-text',
          )}
        >
          {heading}
        </h2>
      </div>

      <ul className="divide-y divide-border">
        {flags.map((flag) => {
          const acknowledged = flag.acknowledgedAtIso !== null
          return (
            <li key={flag.id} className="flex flex-col gap-2 px-5 py-4">
              <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                <p className="flex-1 text-base font-medium">{flag.label}</p>

                {acknowledged ? (
                  <p className="text-sm text-muted-foreground">
                    Seen{' '}
                    {flag.acknowledgedByStaffId === staffId
                      ? 'by you'
                      : 'by a colleague'}
                  </p>
                ) : (
                  <Button
                    variant="outline"
                    onClick={() => {
                      acknowledge(flag.id)
                    }}
                    disabled={busyId === flag.id || pending}
                  >
                    {busyId === flag.id ? 'Recording…' : 'I have seen this'}
                  </Button>
                )}
              </div>

              {flag.patientNotice === null ? null : (
                <p className="text-sm text-muted-foreground">
                  <span className="font-medium">The kiosk already told the patient: </span>
                  {flag.patientNotice}
                </p>
              )}

              {flag.triggeredBy.length === 0 ? null : (
                <p className="text-xs text-muted-foreground">
                  from {flag.triggeredBy.join(', ')}
                </p>
              )}
            </li>
          )
        })}
      </ul>

      {failed === null ? null : (
        <p role="alert" className="border-t border-border px-5 py-3 text-sm text-destructive">
          {failed}
        </p>
      )}
    </section>
  )
}
