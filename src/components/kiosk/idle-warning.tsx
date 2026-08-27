'use client'

/**
 * "Are you still here?" — shown in the last seconds before the screen clears itself.
 *
 * ── Why the screen clears at all ────────────────────────────────────────────
 * A kiosk in a corridor is left mid-answer regularly: somebody is called in, somebody
 * gives up, somebody wanders off. Whatever is on the panel is then readable by the next
 * person in the queue. The session cookie expires server-side either way; this is the
 * client half, and its job is to make sure the visible symptoms go away at the same time.
 *
 * ── Why it warns instead of just wiping ─────────────────────────────────────
 * A patient reading a long consent paragraph is not idle, but a page with no pointer or
 * key events looks idle. Twenty seconds of warning turns "the machine deleted my
 * answers" into "the machine asked and I touched it".
 *
 * ── It is a modal, and that is the point ────────────────────────────────────
 * `role="alertdialog"`, `aria-modal`, focus trapped, focus landing on the one button.
 * A banner would be missed by exactly the person this exists for. Any touch anywhere
 * also counts as activity — `useIdleReset` listens at the document — so the overlay is
 * a message rather than a toll gate, and tapping past it is not a failure.
 *
 * ── The countdown number is rendered alone ──────────────────────────────────
 * "Clearing in {n} seconds" would need a reviewed plural rule in six languages. Instead
 * the numeral sits beside a fixed sentence fragment ("seconds left"), which is true at
 * every value, in every one of them.
 */

import { cn } from '@/lib/utils'
import { useFocusTrap } from '@/lib/a11y'

import { KioskButton } from './kiosk-button'

export type IdleWarningProps = {
  /** Null hides the overlay. `useIdleReset` returns exactly this shape. */
  readonly secondsLeft: number | null
  readonly title: string
  readonly lead: string
  readonly secondsLabel: string
  readonly stayLabel: string
  readonly onStay: () => void
}

export const IdleWarning = ({
  secondsLeft,
  title,
  lead,
  secondsLabel,
  stayLabel,
  onStay,
}: IdleWarningProps) => {
  const open = secondsLeft !== null
  const panel = useFocusTrap<HTMLDivElement>(open)

  if (secondsLeft === null) return null

  return (
    <div
      className={cn(
        'fixed inset-0 z-50 flex items-center justify-center',
        'bg-background/90 px-gutter backdrop-blur-sm',
      )}
    >
      <div
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="idle-warning-title"
        aria-describedby="idle-warning-lead"
        className={cn(
          'flex w-full max-w-3xl flex-col gap-6 rounded-3xl md:gap-8 bg-card p-gutter',
          'border-(length:--field-border-width) border-border shadow-drape-lg',
        )}
      >
        <h2 id="idle-warning-title" className="text-kiosk-title">
          {title}
        </h2>

        <p id="idle-warning-lead" className="text-kiosk-body leading-relaxed text-muted-foreground">
          {lead}
        </p>

        {/**
         * `aria-hidden` on the countdown: a number that changes every second would be
         * re-announced every second, which is the loudest possible way to tell somebody
         * to hurry. The sentence above already says what is about to happen.
         */}
        <p aria-hidden="true" className="flex items-baseline gap-4">
          <span className="text-kiosk-display font-medium">{secondsLeft}</span>
          <span className="text-kiosk-body text-muted-foreground">{secondsLabel}</span>
        </p>

        <KioskButton variant="primary" size="large" block onClick={onStay}>
          {stayLabel}
        </KioskButton>
      </div>
    </div>
  )
}
