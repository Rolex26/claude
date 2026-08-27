'use client'

/**
 * The kiosk button. Not the shadcn one.
 *
 * `components/ui/button.tsx` is 32px tall and correct for the doctor console, which is
 * a laptop with a trackpad. On a wall panel it is a target you miss. This component
 * exists so that the two cannot be confused: nothing in `app/kiosk` imports the small
 * button, and the size floor here is `--spacing-touch-min` (88px, see
 * `lib/a11y/targets.ts` for why 88 and not 44).
 *
 * ── Three variants, and why there is no fourth ───────────────────────────────
 *   primary  the one thing to do on this screen
 *   quiet    everything else — back, skip, change language
 *   urgent   marigold. Clinical urgency ONLY (§5).
 *
 * `urgent` is not a "strong" or "warning" variant and must never be used to make a
 * button look important. It is reserved for the control that acknowledges a red-flag
 * notice, because marigold on this kiosk means one thing and a decorative use of it
 * would spend that meaning.
 *
 * There is no `destructive`. Nothing a patient can tap destroys anything — erasure goes
 * through the desk — so a red button would be describing an action that does not exist.
 *
 * ── No `disabled` for "not yet valid" ───────────────────────────────────────
 * `disabled` is here for one case: a request is in flight and pressing again would
 * send it twice. A button greyed out because a required field is empty gives the
 * patient nothing to act on — the screen says what is missing instead, and the button
 * stays pressable so the message can appear. `busy` is separate from `disabled` so a
 * screen reader hears "busy" rather than "unavailable".
 */

import * as React from 'react'
import { Slot } from 'radix-ui'

import { cn } from '@/lib/utils'

export type KioskButtonVariant = 'primary' | 'quiet' | 'urgent'
export type KioskButtonSize = 'standard' | 'large' | 'compact'

const BASE = [
  'inline-flex items-center justify-center gap-4 rounded-2xl',
  'text-center font-medium select-none',
  'transition-[background-color,box-shadow,transform]',
  'duration-(--animate-duration-quick) ease-(--ease-drape)',
  'outline-none focus-visible:ring-(length:--focus-ring-width)',
  'focus-visible:ring-ring focus-visible:ring-offset-(length:--focus-ring-offset)',
  'focus-visible:ring-offset-background',
  'active:translate-y-px',
  'disabled:pointer-events-none disabled:opacity-60',
  /**
   * `touch-manipulation` suppresses the 300ms double-tap-to-zoom delay that
   * mobile-derived browser engines still apply on a kiosk panel. Without it every
   * answer feels a third of a second late, which reads as a slow machine.
   */
  'touch-manipulation',
].join(' ')

const VARIANT: Record<KioskButtonVariant, string> = {
  primary: cn(
    'bg-(--btn-primary-bg) text-(--btn-primary-fg) shadow-drape',
    'hover:shadow-drape-lg',
  ),
  quiet: cn(
    'bg-(--btn-quiet-bg) text-(--btn-quiet-fg)',
    'border-(length:--field-border-width) border-(--btn-quiet-border)',
  ),
  urgent: cn(
    'bg-(--chip-urgency-bg) text-(--chip-urgency-fg)',
    'border-(length:--field-border-width) border-(--chip-urgency-border)',
  ),
}

/**
 * Heights step down exactly one notch below `md`, and the floor never moves.
 *
 * `standard` becomes 88px and `large` becomes 112px on a narrow screen — the panel's
 * `compact` and `standard`. That is ~32px back on the welcome footer, which is what
 * decides whether the primary button is above the fold on a 375×812 phone. `compact`
 * keeps its height and gives up horizontal padding only.
 *
 * Nothing here goes below `min-h-touch-min`. 88px is this project's kiosk floor
 * (`lib/a11y/targets.ts`) and it is already double WCAG 2.5.5's AAA figure, so there is
 * room to argue about it — but "the layout got tight" is not the argument, and a phone
 * has plenty of vertical space to spend on a control the patient has to hit.
 */
const SIZE: Record<KioskButtonSize, string> = {
  standard: 'min-h-touch-min px-8 text-kiosk-option md:min-h-touch md:px-10',
  large: 'min-h-touch px-8 text-kiosk-option md:min-h-touch-lg md:px-12',
  compact: 'min-h-touch-min px-6 text-kiosk-body md:px-8',
}

export type KioskButtonProps = React.ComponentProps<'button'> & {
  readonly variant?: KioskButtonVariant
  readonly size?: KioskButtonSize
  readonly block?: boolean
  /** A request is in flight. Blocks the press and says "busy", not "unavailable". */
  readonly busy?: boolean
  readonly asChild?: boolean
}

export const KioskButton = ({
  variant = 'quiet',
  size = 'standard',
  block = false,
  busy = false,
  asChild = false,
  className,
  disabled,
  children,
  ...props
}: KioskButtonProps) => {
  const Component = asChild ? Slot.Root : 'button'

  return (
    <Component
      data-slot="kiosk-button"
      data-variant={variant}
      className={cn(BASE, VARIANT[variant], SIZE[size], block && 'w-full', className)}
      aria-busy={busy || undefined}
      disabled={disabled === true || busy}
      {...props}
    >
      {children}
    </Component>
  )
}
