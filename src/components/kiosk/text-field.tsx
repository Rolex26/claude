'use client'

/**
 * A single-line field, at kiosk size, with a real label.
 *
 * ── The label is a `<label>` ────────────────────────────────────────────────
 * Not a placeholder. A placeholder disappears the moment somebody types, which means a
 * patient who is interrupted halfway through their own name comes back to a box with no
 * idea what it wanted. It is also the field's accessible name only by accident.
 *
 * ── `help` is beside the field, not in a tooltip ────────────────────────────
 * "We only use this to call you if the doctor needs to" is the sort of thing a patient
 * wants to read before typing a phone number, and a tooltip on a touch panel is a thing
 * nobody opens. It is wired with `aria-describedby` so it is read after the label rather
 * than being visual-only.
 *
 * ── Uncontrolled, like `text-answer.tsx`, and for the same reason ───────────
 * Every keystroke through the store is a re-render of the whole screen, and dropped
 * characters in a name field are the failure a patient blames themselves for. The caller
 * saves on blur.
 */

import { useId } from 'react'

import { cn } from '@/lib/utils'

export type TextFieldProps = {
  readonly label: string
  readonly defaultValue: string
  readonly onCommit: (value: string) => void
  readonly help?: string | undefined
  readonly inputMode?: 'text' | 'numeric' | 'tel' | 'email'
  readonly autoComplete?: string
  readonly maxLength?: number
  readonly disabled?: boolean
  readonly dir?: 'ltr' | 'rtl' | 'auto'
  readonly className?: string
}

export const TextField = ({
  label,
  defaultValue,
  onCommit,
  help,
  inputMode = 'text',
  autoComplete = 'off',
  maxLength = 120,
  disabled = false,
  dir = 'auto',
  className,
}: TextFieldProps) => {
  const id = useId()
  const helpId = `${id}-help`

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <label htmlFor={id} className="text-kiosk-body font-medium">
        {label}
      </label>

      {help === undefined ? null : (
        <p id={helpId} className="text-kiosk-meta text-muted-foreground">
          {help}
        </p>
      )}

      <input
        id={id}
        type="text"
        inputMode={inputMode}
        dir={dir}
        defaultValue={defaultValue}
        onBlur={(event) => {
          onCommit(event.currentTarget.value)
        }}
        autoComplete={autoComplete}
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={maxLength}
        disabled={disabled}
        {...(help === undefined ? {} : { 'aria-describedby': helpId })}
        className={cn(
          'min-h-touch-min w-full rounded-2xl px-5 md:px-8',
          'text-kiosk-body',
          'border-(length:--field-border-width) border-(--field-border)',
          'bg-(--field-bg) text-(--field-fg)',
          'outline-none',
          'focus-visible:border-(length:--field-border-width-focus)',
          'focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-ring',
          'focus-visible:ring-offset-(length:--focus-ring-offset) focus-visible:ring-offset-background',
          'disabled:opacity-60',
        )}
      />
    </div>
  )
}
