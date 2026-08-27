'use client'

/**
 * Tappable answers, single- or multi-select.
 *
 * ── Buttons with radio/checkbox roles, not native inputs ────────────────────
 * A native `<input type="radio">` cannot be made 112px tall without hiding the real
 * control and styling a sibling, which is a well-known pattern and also the reason so
 * many of them end up with the label unclickable, the focus ring on an invisible box,
 * or the checked state announced from an element that is `display: none`.
 *
 * So each option is a real `<button>` carrying `role="radio"`/`"checkbox"` and
 * `aria-checked`, inside a `radiogroup`/`group`. The whole 112px slab is the target,
 * the focus ring is on the thing you see, and the announced state comes from the
 * element you pressed.
 *
 * ── Roving tabindex ────────────────────────────────────────────────────────
 * A radio group is one tab stop with arrow keys inside it, which is what a keyboard
 * user expects and what `useArrowNavigation` implements — including Home and End,
 * because a ten-option list should not need nine keypresses to reach the last answer.
 *
 * A multi-select group is a plain group and every checkbox is its own tab stop, which
 * is the standard difference and not an inconsistency.
 *
 * ── `disabled` is aria-disabled, never the attribute ───────────────────────
 * The identity screen saves on every change, so `disabled` goes true for the couple of
 * hundred milliseconds a PATCH is in flight. A focused button that becomes `disabled`
 * is blurred by the browser, which sent the keyboard patient back to the top of the
 * document each time they picked an answer. `aria-disabled` announces the same state
 * and keeps the focus; the click handler and the arrow keys are what actually refuse.
 *
 * ── Exclusive options ──────────────────────────────────────────────────────
 * "None of these" is marked `exclusive` in the ontology. Selecting it clears
 * everything else, and selecting anything else clears it. A patient who has ticked
 * four symptoms and then taps "none of these" means the last thing they tapped, and a
 * list that kept both would send the doctor a contradiction.
 */

import { useCallback, useRef } from 'react'

import type { OptionView } from '@/features/interview/view'
import { cn } from '@/lib/utils'
import { useArrowNavigation } from '@/lib/a11y'

export type OptionListProps = {
  readonly options: readonly OptionView[]
  readonly mode: 'single' | 'multi'
  readonly value: readonly string[]
  readonly onChange: (value: readonly string[]) => void
  readonly label: string
  readonly disabled?: boolean
}

export const OptionList = ({
  options,
  mode,
  value,
  onChange,
  label,
  disabled = false,
}: OptionListProps) => {
  const container = useRef<HTMLDivElement | null>(null)

  const selectedIndex = options.findIndex((option) => value.includes(option.value))
  const activeIndex = selectedIndex === -1 ? 0 : selectedIndex

  /**
   * Arrow keys move the selection in a radio group, not just the focus. That is the
   * WAI-ARIA behaviour for radios and it is also the one a patient using a keyboard
   * expects — pressing down and then enter to confirm a choice you have already made
   * is a step nobody performs.
   */
  const onIndex = useCallback(
    (next: number) => {
      const option = options[next]
      if (option === undefined) return
      if (mode === 'single') onChange([option.value])
      const buttons = container.current?.querySelectorAll<HTMLButtonElement>(
        '[data-slot="option"]',
      )
      buttons?.item(next).focus()
    },
    [mode, onChange, options],
  )

  const onKeyDown = useArrowNavigation(options.length, activeIndex, onIndex, 'both')

  const toggle = (option: OptionView): void => {
    if (mode === 'single') {
      onChange([option.value])
      return
    }

    if (option.exclusive) {
      onChange(value.includes(option.value) ? [] : [option.value])
      return
    }

    const withoutExclusive = value.filter((selected) => {
      const found = options.find((candidate) => candidate.value === selected)
      return found?.exclusive !== true
    })

    onChange(
      withoutExclusive.includes(option.value)
        ? withoutExclusive.filter((selected) => selected !== option.value)
        : [...withoutExclusive, option.value],
    )
  }

  return (
    <div
      ref={container}
      role={mode === 'single' ? 'radiogroup' : 'group'}
      aria-label={label}
      aria-orientation={mode === 'single' ? 'vertical' : undefined}
      aria-disabled={disabled || undefined}
      className="flex flex-col gap-3 md:gap-4"
      onKeyDown={mode === 'single' && !disabled ? onKeyDown : undefined}
    >
      {options.map((option, index) => {
        const checked = value.includes(option.value)
        return (
          <button
            key={option.value}
            type="button"
            data-slot="option"
            role={mode === 'single' ? 'radio' : 'checkbox'}
            aria-checked={checked}
            aria-disabled={disabled || undefined}
            tabIndex={mode === 'single' ? (index === activeIndex ? 0 : -1) : 0}
            onClick={() => {
              if (disabled) return
              toggle(option)
            }}
            className={cn(
              'flex min-h-touch-min w-full items-center gap-4 rounded-2xl px-5 text-left',
              'md:min-h-touch md:gap-6 md:px-8',
              'text-kiosk-option transition-colors',
              'duration-(--animate-duration-quick) ease-(--ease-drape)',
              'border-(length:--field-border-width) touch-manipulation',
              'outline-none focus-visible:ring-(length:--focus-ring-width)',
              'focus-visible:ring-ring focus-visible:ring-offset-(length:--focus-ring-offset)',
              'focus-visible:ring-offset-background',
              'aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
              checked
                ? 'border-primary bg-primary text-primary-foreground shadow-drape'
                : 'border-border bg-card text-card-foreground',
            )}
          >
            {/**
             * The tick box is decorative — the state is already on the button via
             * `aria-checked`, so this is `aria-hidden` rather than a second thing for a
             * screen reader to read out.
             */}
            <span
              aria-hidden="true"
              className={cn(
                'flex size-10 shrink-0 items-center justify-center md:size-12',
                'border-(length:--field-border-width)',
                mode === 'single' ? 'rounded-full' : 'rounded-lg',
                checked ? 'border-primary-foreground' : 'border-border',
              )}
            >
              <span
                className={cn(
                  'size-5 bg-primary-foreground transition-opacity md:size-6',
                  'duration-(--animate-duration-quick)',
                  mode === 'single' ? 'rounded-full' : 'rounded-sm',
                  checked ? 'opacity-100' : 'opacity-0',
                )}
              />
            </span>
            <span className="flex-1">{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}
