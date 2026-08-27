'use client'

/**
 * The on-screen keypad.
 *
 * ── Why not just the OS keyboard ────────────────────────────────────────────
 * A kiosk panel in a hospital corridor may be a browser in kiosk mode on a machine
 * with no touch keyboard configured, and the one place we cannot afford that is the
 * resume screen: a patient holding a printed access code who cannot type it has lost
 * their answers. So the two short, closed-alphabet fields — the access code and the
 * age — get a keypad drawn by us, on the page, at the touch floor.
 *
 * Free text is a different problem and uses `text-answer.tsx` with the real keyboard.
 * Drawing a full QWERTY for six languages here would be a worse keyboard than the one
 * the platform already ships.
 *
 * ── The key set is a prop ───────────────────────────────────────────────────
 * The resume screen passes the access-code alphabet; the age field passes digits. The
 * alphabet is deliberately NOT imported from `lib/validation/primitives.ts`: that
 * module imports zod, and a value import would pull the validator into the kiosk
 * bundle to obtain 31 characters. The caller states the alphabet and a unit test
 * asserts it still equals `ACCESS_CODE_ALPHABET` — the drift check runs in Node,
 * where importing zod costs nothing.
 *
 * ── Layout ──────────────────────────────────────────────────────────────────
 * `columns` is 3 or 6 rather than any number, because the grid class has to be a
 * literal Tailwind utility — a computed `grid-cols-${n}` is invisible to the v4
 * scanner and would generate no CSS at all.
 *
 * The 6-wide pad (the 31-character access-code alphabet) drops to 4 columns below `md`,
 * and that is the one place in the kiosk where a target is narrower than the 88px floor:
 * on a 375px screen four columns give keys about 78px wide. Written down rather than done
 * quietly, because it is a real exception. Three reasons it is the right one:
 *
 *   · the keys stay 88px TALL, so the shortfall is in one dimension, not in area
 *   · 78px is well above WCAG 2.5.5's 44px AAA target, which is the figure written for a
 *     handheld device; 88px was chosen for a wall panel operated standing up
 *   · the alternatives are worse for the same patient. Six columns at 375px give 48px
 *     keys — genuinely too small — and three columns give eleven rows, ~970px of
 *     scrolling to type a six-character code somebody is holding on a printed slip.
 *
 * The 3-wide digit pad is unchanged at every size; it has never needed the room.
 */

import { cn } from '@/lib/utils'

export type KeypadProps = {
  readonly keys: readonly string[]
  readonly onKey: (key: string) => void
  readonly onBackspace: () => void
  /** Accessible name for the pad, e.g. "Enter your code". */
  readonly label: string
  /** Label for the backspace key, in the patient's language. */
  readonly backspaceLabel: string
  readonly columns?: 3 | 6
  readonly disabled?: boolean
  readonly className?: string
}

const COLUMNS: Record<3 | 6, string> = {
  3: 'grid-cols-3',
  6: 'grid-cols-4 md:grid-cols-6',
}

const KEY_CLASS = cn(
  'flex min-h-touch-min items-center justify-center rounded-xl',
  'text-kiosk-option font-medium select-none touch-manipulation',
  'border-(length:--field-border-width) border-border',
  'bg-card text-card-foreground',
  'transition-colors duration-(--animate-duration-quick) ease-(--ease-drape)',
  'active:bg-muted',
  'outline-none focus-visible:ring-(length:--focus-ring-width)',
  'focus-visible:ring-ring focus-visible:ring-offset-(length:--focus-ring-offset)',
  'focus-visible:ring-offset-background',
  'disabled:pointer-events-none disabled:opacity-60',
)

export const Keypad = ({
  keys,
  onKey,
  onBackspace,
  label,
  backspaceLabel,
  columns = 3,
  disabled = false,
  className,
}: KeypadProps) => (
  <div
    role="group"
    aria-label={label}
    className={cn('grid gap-2 md:gap-3', COLUMNS[columns], className)}
  >
    {keys.map((key) => (
      <button
        key={key}
        type="button"
        disabled={disabled}
        onClick={() => {
          onKey(key)
        }}
        className={KEY_CLASS}
      >
        {key}
      </button>
    ))}

    {/**
     * Backspace spans the row it lands on so it is never a one-cell target lost among
     * thirty identical ones. It is the only key on the pad that removes something, so
     * it says so in words as well — an arrow glyph alone is not readable to everyone,
     * and the accessible name carries the translated label either way.
     */}
    <button
      type="button"
      disabled={disabled}
      onClick={onBackspace}
      aria-label={backspaceLabel}
      className={cn(KEY_CLASS, 'col-span-full text-kiosk-body')}
    >
      {backspaceLabel}
    </button>
  </div>
)
