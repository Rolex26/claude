'use client'

/**
 * MicPulse — the microphone level meter. Labelled "I can hear you".
 *
 * ── The name ────────────────────────────────────────────────────────────────
 * It is named for what it does. It is NOT named after Nadi Pariksha or any other
 * Ayurvedic diagnostic procedure (§5). A volume meter borrowing the vocabulary of
 * pulse examination would be claiming a clinical relationship this component does not
 * have, on the screen of a patient who has no way to know that.
 *
 * ── Why a meter at all ──────────────────────────────────────────────────────
 * The single most common reason a voice intake fails is that the patient is talking
 * and nothing is being captured — a muted panel, a mic pointed at a wall, a room too
 * loud to pick a voice out of. Without feedback they find out after they finish, and
 * they do not try again.
 *
 * So the meter answers one question, in one sentence: I can hear you. Everything else
 * about it is in service of that sentence being trustworthy.
 *
 * ── Three states, and why "too loud" is marigold ────────────────────────────
 * `idle` (border grey), `listening` (primary), `clipping` (`--micpulse-clip`, which
 * resolves to marigold). Clipping is the exception to §5's rule that marigold means
 * clinical urgency, and it earns it: it is the one microphone state the patient must
 * act on, and the token is named `--micpulse-clip` in tier 3 precisely so that this
 * use is the only one.
 *
 * ── The level goes through a CSS variable ───────────────────────────────────
 * `useCssVar` writes `--micpulse-level` on the track. It cannot be a Tailwind class:
 * the value changes many times a second and the v4 scanner cannot see a computed
 * class name. It must not be an inline `style` (§10, and eslint enforces it). See
 * `lib/design/css-var.ts` for the full reasoning.
 *
 * Smoothing is the caller's job. This component draws exactly the number it is given,
 * so a jittery meter is a bug in the audio hook rather than something hidden here.
 */

import { cn } from '@/lib/utils'
import { useCssVar } from '@/lib/design/css-var'

export type MicPulseState = 'idle' | 'listening' | 'clipping'

export type MicPulseProps = {
  /** 0 to 1. Clamped, because a level above 1 would draw outside the track. */
  readonly level: number
  readonly state: MicPulseState
  /** "I can hear you" from `content/ui.ts`, in the patient's language. */
  readonly label: string
  readonly className?: string
}

const FILL: Record<MicPulseState, string> = {
  idle: 'bg-(--micpulse-idle)',
  listening: 'bg-(--micpulse-active)',
  clipping: 'bg-(--micpulse-clip)',
}

export const MicPulse = ({ level, state, label, className }: MicPulseProps) => {
  const clamped = Math.min(1, Math.max(0, level))
  const track = useCssVar<HTMLDivElement>('--micpulse-level', clamped)

  return (
    <div className={cn('flex flex-col gap-4', className)}>
      {/**
       * `role="meter"` with the value on it, so the level is available to assistive
       * technology rather than being a purely visual signal. `aria-valuetext` is not
       * set: a screen reader user does not need "0.62", they need the label, and the
       * label is the accessible name.
       */}
      <div
        ref={track}
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={1}
        aria-valuenow={clamped}
        data-state={state}
        className={cn(
          'h-8 w-full overflow-hidden rounded-full',
          'border-(length:--field-border-width) border-border bg-muted',
        )}
      >
        <div
          className={cn(
            'h-full w-[calc(var(--micpulse-level,0)*100%)] rounded-full',
            'transition-[width] duration-75 ease-linear',
            FILL[state],
          )}
        />
      </div>
      <p className="text-kiosk-body text-muted-foreground">{label}</p>
    </div>
  )
}
