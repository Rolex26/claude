'use client'

/**
 * One consent toggle.
 *
 * ── Off, and never pre-checked ──────────────────────────────────────────────
 * §2: every toggle starts off and nothing is pre-selected. This component has no
 * `defaultChecked`, no "recommended" styling, and no visual asymmetry that makes the
 * granted state look like the finished state. A patient who taps nothing on the consent
 * screen has withheld everything, and the screen should look complete when they do.
 *
 * ── The reason is always visible ────────────────────────────────────────────
 * `why` renders as body text under the label, not behind a "learn more" disclosure.
 * Consent obtained by a person who did not open the disclosure is consent obtained
 * without the reason, and hiding the reason behind a tap on a kiosk — where nobody taps
 * anything optional — makes that the normal case.
 *
 * ── Dependencies are shown, not silently enforced ───────────────────────────
 * `audio_retention` cannot be granted without `voice_input`. When the parent is off
 * this switch is disabled AND says why, because a control that is simply dead is
 * indistinguishable from a broken kiosk. The store also clears dependents when a
 * parent is withdrawn; this is the visible half of that rule.
 *
 * ── role="switch", not a checkbox ───────────────────────────────────────────
 * A switch takes effect when you flip it, which is what happens here — the draft
 * updates immediately and the whole set is submitted with one press. A checkbox implies
 * a form you must still submit for anything to be true, and on the consent screen the
 * difference between "ticked" and "recorded" is the difference between a receipt that
 * exists and one that does not.
 */

import { cn } from '@/lib/utils'

export type ConsentSwitchProps = {
  readonly label: string
  readonly why: string
  readonly granted: boolean
  readonly onToggle: (granted: boolean) => void
  /** Rendered instead of `why` when the switch is blocked by an ungranted parent. */
  readonly blockedReason?: string | undefined
  readonly disabled?: boolean
  readonly className?: string
}

export const ConsentSwitch = ({
  label,
  why,
  granted,
  onToggle,
  blockedReason,
  disabled = false,
  className,
}: ConsentSwitchProps) => {
  const blocked = blockedReason !== undefined
  const unavailable = disabled || blocked

  return (
    <div
      className={cn(
        'flex flex-col gap-4 rounded-2xl bg-card p-5 md:p-8',
        'border-(length:--field-border-width)',
        granted ? 'border-primary' : 'border-border',
        unavailable && 'opacity-70',
        className,
      )}
    >
      <button
        type="button"
        role="switch"
        aria-checked={granted}
        disabled={unavailable}
        onClick={() => {
          onToggle(!granted)
        }}
        className={cn(
          'flex min-h-touch-min w-full items-center justify-between gap-4 md:gap-8',
          'text-left text-kiosk-option touch-manipulation',
          'outline-none focus-visible:ring-(length:--focus-ring-width)',
          'focus-visible:ring-ring focus-visible:ring-offset-(length:--focus-ring-offset)',
          'focus-visible:ring-offset-background rounded-xl',
          'disabled:pointer-events-none',
        )}
      >
        <span className="flex-1">{label}</span>

        {/**
         * The track is decorative — `aria-checked` on the button is the state. Drawn
         * as a track and knob rather than a tick because a switch that looks like a
         * checkbox gets read as "will apply later".
         *
         * It is also the only thing here that shrinks on a narrow screen, and it can,
         * precisely because it is decorative: the whole card is the touch target, so a
         * smaller track costs nothing a fingertip cares about. 112px of track plus a
         * 16px gap left the label 167px of a 295px row at 375px, which is four words of
         * `text-kiosk-option` per line for a phrase like "Record my voice while I
         * answer". At 80px the label gets 199px.
         *
         * The travel distance is a literal per breakpoint rather than a calculation,
         * because `translate-x-*` reads the spacing scale while the knob reads `size-*`
         * and the track reads `w-*`, `p-*` and `border-*`: they resolve to px
         * independently, so the arithmetic has to be done by hand and written down. The
         * track is `border-box`, so the border eats into the travel too:
         *
         *   compact:  80 (w-20) − 4 (2px border ×2) − 16 (p-2 ×2) − 32 (size-8)  = 28
         *   md:      112 (w-28) − 4                 − 16          − 44 (size-11) = 48
         *
         * Hence `translate-x-7` and `translate-x-12`, measured in a browser as a 10px
         * gap on both sides at both widths. The border is the easy term to drop, and
         * dropping it gives 32 and 44 — 44 is what this file shipped with, which is why
         * the knob used to stop 4px short of the right-hand edge.
         */}
        <span
          aria-hidden="true"
          className={cn(
            'flex h-12 w-20 shrink-0 items-center rounded-full p-2 md:h-16 md:w-28',
            'border-(length:--field-border-width) transition-colors',
            'duration-(--animate-duration-quick) ease-(--ease-drape)',
            granted ? 'border-primary bg-primary' : 'border-border bg-muted',
          )}
        >
          <span
            className={cn(
              'size-8 rounded-full bg-card shadow-drape-sm transition-transform md:size-11',
              'duration-(--animate-duration-quick) ease-(--ease-drape)',
              granted ? 'translate-x-7 md:translate-x-12' : 'translate-x-0',
            )}
          />
        </span>
      </button>

      <p className="text-kiosk-body leading-relaxed text-muted-foreground">
        {blocked ? blockedReason : why}
      </p>
    </div>
  )
}
