'use client'

/**
 * The progress rail.
 *
 * ── A fraction, not a percentage, and never an estimate of time ─────────────
 * The interview is adaptive: answering "no" to a screening question removes the four
 * follow-ups behind it. So the denominator moves, and it moves downward — which is
 * good news that a percentage renders as a jump. The rail shows answered-of-visible
 * and lets the bar grow; if the total drops, the bar grows faster, which is what
 * actually happened.
 *
 * There is deliberately no "about 3 minutes left". We do not know. A patient who was
 * told three minutes and is still answering at six has been lied to by the machine
 * that is about to ask them to trust a summary.
 *
 * ── Required-remaining is separate from the bar ──────────────────────────────
 * The bar counts every visible question; the small line counts only the ones the
 * doctor needs. Merging them would either hide optional questions from the count (so
 * the bar stalls while the patient answers things) or hide the requirement (so
 * "finish" refuses and the screen has not said why).
 *
 * ── The numbers are announced by the platform ───────────────────────────────
 * `role="progressbar"` with `aria-valuenow`/`-valuemax` lets the screen reader read
 * the fraction in its own conventions. We do not also write "3 of 9" into the label:
 * that is the same information twice, in two orders, in two languages when the
 * platform voice and the kiosk locale disagree.
 */

import { cn } from '@/lib/utils'
import { useCssVar } from '@/lib/design/css-var'

export type ProgressRailProps = {
  readonly answered: number
  readonly visible: number
  readonly ratio: number
  readonly requiredRemaining: number
  readonly label: string
  /** "Questions the doctor still needs" — rendered only when the count is above zero. */
  readonly remainingLabel: string
  readonly className?: string
}

export const ProgressRail = ({
  answered,
  visible,
  ratio,
  requiredRemaining,
  label,
  remainingLabel,
  className,
}: ProgressRailProps) => {
  const clamped = Math.min(1, Math.max(0, ratio))
  const track = useCssVar<HTMLDivElement>('--rail-fill', clamped)

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <div
        ref={track}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={visible}
        aria-valuenow={answered}
        className="h-4 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn(
            'h-full w-[calc(var(--rail-fill,0)*100%)] rounded-full bg-primary',
            'transition-[width] duration-(--animate-duration-settle) ease-(--ease-drape)',
          )}
        />
      </div>

      {requiredRemaining > 0 ? (
        <p className="text-kiosk-meta text-muted-foreground">
          {remainingLabel}
          {': '}
          {requiredRemaining}
        </p>
      ) : null}
    </div>
  )
}
