'use client'

/**
 * The free-text answer box.
 *
 * ── Uncontrolled between saves, on purpose ──────────────────────────────────
 * Typing is local and the save is debounced by the caller. If this were a fully
 * controlled input driven by the store, every keystroke would be a store write and a
 * re-render of the whole screen, and on a low-end kiosk board that shows up as dropped
 * characters — the single worst failure a text field can have, because the patient sees
 * their own sentence come out wrong and blames themselves.
 *
 * So `defaultValue` seeds the box, `onChange` reports upward, and `resetKey` (the
 * question key) forces a fresh mount when the question changes. Without `resetKey` the
 * previous question's text would still be sitting in the box.
 *
 * ── No character counter, no maxLength cliff ─────────────────────────────────
 * The server bounds the field. A counter ticking down while somebody describes their
 * symptoms is an instruction to say less, and this is the one field where saying more
 * helps the doctor. `maxLength` is set high enough to be a guard against a stuck key
 * rather than a limit anyone writes into.
 *
 * ── Autocorrect and autocapitalise are off ──────────────────────────────────
 * A platform keyboard "correcting" a symptom word, a place name or a medicine name
 * into a common English word is silent corruption of clinical text. Spellcheck stays
 * off for the same reason: red underlines under correctly-spelled Tamil are noise.
 */

import { cn } from '@/lib/utils'

const MAX_LENGTH = 2000

export type TextAnswerProps = {
  readonly resetKey: string
  readonly defaultValue: string
  readonly onChange: (value: string) => void
  readonly label: string
  readonly placeholder?: string
  readonly rows?: number
  readonly disabled?: boolean
  readonly className?: string
}

export const TextAnswer = ({
  resetKey,
  defaultValue,
  onChange,
  label,
  placeholder,
  rows = 5,
  disabled = false,
  className,
}: TextAnswerProps) => (
  <textarea
    key={resetKey}
    defaultValue={defaultValue}
    onChange={(event) => {
      onChange(event.currentTarget.value)
    }}
    aria-label={label}
    placeholder={placeholder}
    rows={rows}
    maxLength={MAX_LENGTH}
    disabled={disabled}
    autoComplete="off"
    autoCorrect="off"
    autoCapitalize="off"
    spellCheck={false}
    className={cn(
      'w-full resize-none rounded-2xl px-5 py-4 md:px-8 md:py-6',
      'text-kiosk-body leading-relaxed',
      'border-(length:--field-border-width) border-(--field-border)',
      'bg-(--field-bg) text-(--field-fg)',
      'placeholder:text-muted-foreground',
      'outline-none',
      'focus-visible:border-(length:--field-border-width-focus)',
      'focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-ring',
      'focus-visible:ring-offset-(length:--focus-ring-offset) focus-visible:ring-offset-background',
      'disabled:opacity-60',
      className,
    )}
  />
)
