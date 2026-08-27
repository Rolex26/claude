'use client'

/**
 * The red-flag notice.
 *
 * ── What this is not ────────────────────────────────────────────────────────
 * It is not a diagnosis, and it does not name a condition. A red-flag rule fires on a
 * pattern of answers and the only thing it is entitled to say is a statement about
 * queue order — see somebody sooner. The wording comes from the rule's
 * `patientNotice`, already localized; this component supplies the frame and nothing
 * else. It must never compose its own sentence from a rule id or a symptom name.
 *
 * ── Marigold, and this is what marigold is for ──────────────────────────────
 * §5 reserves marigold for clinical urgency. This is the one screen element that
 * carries it. Every decorative use of the colour elsewhere would have made this box
 * ordinary, which is the whole reason the rule exists.
 *
 * The panel is a card with a marigold edge rather than a marigold slab. Two reasons,
 * and the second is the load-bearing one:
 *   1. A full-bleed marigold block behind a paragraph of clinical text is hard to read
 *      under OPD glare.
 *   2. `--chip-urgency-fg` is measured against `--chip-urgency-bg` as a pair. Marigold
 *      is only ever used where that pair is intact — the heading chip and the button.
 *      Body text on marigold would be an unmeasured contrast ratio, and this is the
 *      last box on the kiosk where anyone can afford to squint.
 *
 * Both severities use the same colour. `expedite` and `urgent` differ in what the queue
 * does, not in how loudly the patient is shouted at, and a two-tier colour scheme would
 * ask a patient to grade their own emergency. The severity is on `data-severity` for the
 * console's benefit and for tests.
 *
 * ── It is announced, and it is not a dialog ─────────────────────────────────
 * `announce(text, 'assertive')` on mount, so a screen reader user hears it without
 * having to find it. But it is a `role="status"` region in the flow, not a modal: a
 * patient who is being told to see somebody sooner should not have their answers
 * blocked behind a dismiss button, and `keepGoing` says so explicitly.
 */

import { useEffect } from 'react'

import type { RedFlagSeverity } from '@/db/schema/clinical'
import { cn } from '@/lib/utils'
import { announce } from '@/lib/a11y'

import { KioskButton } from './kiosk-button'

export type UrgencyNoticeProps = {
  readonly severity: RedFlagSeverity
  /** The rule's `patientNotice`, localized. Never assembled here. */
  readonly text: string
  readonly heading: string
  readonly keepGoing: string
  readonly acknowledgeLabel: string
  readonly onAcknowledge: () => void
  readonly className?: string
}

export const UrgencyNotice = ({
  severity,
  text,
  heading,
  keepGoing,
  acknowledgeLabel,
  onAcknowledge,
  className,
}: UrgencyNoticeProps) => {
  useEffect(() => {
    announce(text, 'assertive')
  }, [text])

  return (
    <section
      role="status"
      data-severity={severity}
      className={cn(
        'flex flex-col gap-5 overflow-hidden rounded-2xl md:gap-6',
        'border-(length:--field-border-width-focus) border-(--chip-urgency-border)',
        'bg-card text-card-foreground shadow-drape-lg',
        className,
      )}
    >
      <h2
        className={cn(
          'bg-(--chip-urgency-bg) px-5 py-4 md:px-8 md:py-6',
          'text-(--chip-urgency-fg) text-kiosk-lead font-medium',
        )}
      >
        {heading}
      </h2>

      <div className="flex flex-col gap-5 px-5 pb-5 md:gap-6 md:px-8 md:pb-8">
        <p className="text-kiosk-body leading-relaxed">{text}</p>
        <p className="text-kiosk-meta text-muted-foreground">{keepGoing}</p>
        <KioskButton variant="urgent" size="standard" block onClick={onAcknowledge}>
          {acknowledgeLabel}
        </KioskButton>
      </div>
    </section>
  )
}
