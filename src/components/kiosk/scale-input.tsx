'use client'

/**
 * The 0–10 scale, for pain and anything else the ontology scores.
 *
 * ── Why not a slider ────────────────────────────────────────────────────────
 * `<input type="range">` on a touch panel requires a drag, and a drag is the one
 * gesture that fails on a scratched, gloved or badly calibrated screen — you press,
 * the thumb does not move, and there is no way to tell whether the machine or your
 * finger is at fault. It also has no discrete announced value on the way past, so a
 * screen reader user hears eleven numbers to reach one.
 *
 * Eleven buttons in a row give a single tap, an unambiguous target, and an announced
 * state. The row is a `radiogroup`, so arrow keys and Home/End work through
 * `useArrowNavigation`, and Home/End matter here more than anywhere: "no pain" and
 * "worst pain" are the two answers people most often want.
 *
 * The row is laid out horizontally and says so with `aria-orientation`, and both axes
 * move the selection — it wraps to a second line on a narrow panel, so Up/Down is a
 * real gesture here and not only Left/Right.
 *
 * `disabled` is `aria-disabled`, not the `disabled` attribute. A save is in flight for
 * a couple of hundred milliseconds, and disabling a focused button blurs it — the
 * patient's place in the group would be lost every time they answered.
 *
 * ── The end labels are the question's, not ours ─────────────────────────────
 * `minLabel`/`maxLabel` come from the ontology and are already localized. This
 * component does not supply defaults like "None"/"Worst" — an unlabelled scale where
 * the anchors were invented in the UI would let two questions with different meanings
 * look identical.
 *
 * ── No colour ramp ──────────────────────────────────────────────────────────
 * A green-to-red gradient across the numbers would be the interface telling the
 * patient which answers are bad. It also spends marigold, which on this kiosk means
 * clinical urgency and nothing else (§5). Selected is primary; the rest are neutral.
 */

import { useCallback, useRef } from 'react'

import { cn } from '@/lib/utils'
import { useArrowNavigation } from '@/lib/a11y'

export type ScaleInputProps = {
  readonly min: number
  readonly max: number
  readonly minLabel: string
  readonly maxLabel: string
  readonly value: number | null
  readonly onChange: (value: number) => void
  readonly label: string
  readonly disabled?: boolean
}

export const ScaleInput = ({
  min,
  max,
  minLabel,
  maxLabel,
  value,
  onChange,
  label,
  disabled = false,
}: ScaleInputProps) => {
  const container = useRef<HTMLDivElement | null>(null)

  const steps: readonly number[] = Array.from(
    { length: Math.max(0, max - min + 1) },
    (_, index) => min + index,
  )

  const activeIndex = value === null ? 0 : Math.min(steps.length - 1, Math.max(0, value - min))

  const onIndex = useCallback(
    (next: number) => {
      const step = steps[next]
      if (step === undefined) return
      onChange(step)
      container.current
        ?.querySelectorAll<HTMLButtonElement>('[data-slot="scale-step"]')
        .item(next)
        .focus()
    },
    [onChange, steps],
  )

  const onKeyDown = useArrowNavigation(steps.length, activeIndex, onIndex, 'both')

  return (
    <div className="flex flex-col gap-4">
      <div
        ref={container}
        role="radiogroup"
        aria-label={label}
        aria-orientation="horizontal"
        aria-disabled={disabled || undefined}
        onKeyDown={disabled ? undefined : onKeyDown}
        className="flex flex-wrap gap-3"
      >
        {steps.map((step, index) => {
          const checked = value === step
          return (
            <button
              key={step}
              type="button"
              data-slot="scale-step"
              role="radio"
              aria-checked={checked}
              aria-disabled={disabled || undefined}
              tabIndex={index === activeIndex ? 0 : -1}
              onClick={() => {
                if (disabled) return
                onChange(step)
              }}
              className={cn(
                'flex min-h-touch-min flex-1 basis-24 items-center justify-center',
                'rounded-xl text-kiosk-option font-medium touch-manipulation',
                'border-(length:--field-border-width)',
                'transition-colors duration-(--animate-duration-quick) ease-(--ease-drape)',
                'outline-none focus-visible:ring-(length:--focus-ring-width)',
                'focus-visible:ring-ring focus-visible:ring-offset-(length:--focus-ring-offset)',
                'focus-visible:ring-offset-background',
                'aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
                checked
                  ? 'border-primary bg-primary text-primary-foreground shadow-drape'
                  : 'border-border bg-card text-card-foreground',
              )}
            >
              {step}
            </button>
          )
        })}
      </div>

      {/**
       * The anchors sit under the ends they describe. `aria-hidden` because the group
       * already has an accessible name and each button announces its own number —
       * reading the anchors again on arrival would be three labels for one control.
       */}
      <div
        aria-hidden="true"
        className="flex justify-between gap-6 text-kiosk-meta text-muted-foreground"
      >
        <span>{minLabel}</span>
        <span className="text-right">{maxLabel}</span>
      </div>
    </div>
  )
}
