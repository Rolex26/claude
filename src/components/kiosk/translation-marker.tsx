'use client'

/**
 * The machine-translation marker.
 *
 * Five of the six shipped languages are machine-drafted and have not been read by a
 * native speaker (§9). This is the component that says so, on the screen, next to the
 * wording it applies to.
 *
 * ── Why it is on the patient's screen and not only in a README ──────────────
 * A patient answering clinical questions in Tamil is entitled to know that the Tamil
 * was produced by a machine, because it changes how they read an ambiguous question —
 * and because the alternative is a translation quality claim we cannot support. The
 * project would rather show a marker on every non-English screen than let a reviewer
 * assume the copy was checked.
 *
 * ── Deliberately quiet, deliberately not marigold ───────────────────────────
 * It is a fact about the interface, not a warning about the patient's health.
 * Marigold means clinical urgency (§5), so this is muted foreground at meta size. It
 * is also not dismissible: a marker you can close is a marker that is absent for
 * everyone who closes it once.
 *
 * ── It renders nothing for English ──────────────────────────────────────────
 * `translationCaveat` returns null for the source language and the component returns
 * null in turn, rather than rendering an empty badge — which is why the caller may
 * place it unconditionally.
 */

import { cn } from '@/lib/utils'

export type TranslationMarkerProps = {
  /**
   * The marker text. Either `copy('common', locale).machineDrafted` for UI wording, or
   * the ontology's own `translationStatus` for a question — those two are separate
   * claims about separate strings and must not be merged into one badge.
   */
  readonly text: string | null
  readonly className?: string
}

export const TranslationMarker = ({ text, className }: TranslationMarkerProps) => {
  if (text === null || text.length === 0) return null

  return (
    <p
      data-slot="translation-marker"
      className={cn('text-kiosk-meta text-muted-foreground', className)}
    >
      {text}
    </p>
  )
}
