'use client'

/**
 * The language picker.
 *
 * ── It prints the list, never a count ───────────────────────────────────────
 * §7's rule, enforced structurally: this component takes `languages` and renders one
 * tile each. There is no "6 languages" string anywhere in it, because a count is a
 * claim nobody standing at the kiosk can check and one that goes stale the moment a
 * seventh language is half-finished. The list is checkable by looking at it.
 *
 * The caller passes `SHIPPED_LANGUAGES`. Languages with `status: 'planned'` have correct
 * Bhashini routing in the registry and are deliberately not offered — a tile that leads
 * to English questions is worse than no tile.
 *
 * ── Endonyms, never transliterations ────────────────────────────────────────
 * The large label is `nativeName` in its own script: तमिल written in Devanagari helps
 * nobody find Tamil. The English name is a second, smaller line, for the staff member
 * helping somebody at the panel — not a transliteration of the endonym, which is what
 * makes both lines readable to the person who needs each.
 *
 * `dir` is set per tile from the registry rather than assumed `ltr`, so an RTL language
 * would render correctly the day its status flips instead of the day somebody notices.
 *
 * ── The current language is announced as selected, not just outlined ────────
 * `radiogroup`/`radio` with `aria-checked`, so a screen reader user arriving on this
 * screen is told which language is active. On a kiosk that has just been used by
 * somebody else, that is the most important fact on the page.
 *
 * ── One tab stop, both axes, no declared orientation ────────────────────────
 * Roving tabindex, like every other radio group here: the tile for the current language
 * is the stop and arrows move from there. Both axes move the selection because this
 * wraps to two or three columns, so neither Left/Right nor Up/Down is the only sensible
 * gesture. `aria-orientation` is deliberately absent — the layout is a grid, and
 * claiming either axis would be a claim a screen reader would then repeat.
 *
 * ── Two columns is the panel's layout and it stays the panel's layout ────────
 * Six tiles as 2×3 is what the 1080px panel is designed around, so `grid-cols-2` is the
 * base and `xl:` adds a third column for a desktop wide enough to want one. What DID
 * have to give on a phone is the padding inside each tile: at panel padding the six
 * tiles ran ~300px past the fold, and an endonym in a script the patient cannot see is
 * the same as no language picker at all. Tiles hold the 88px floor.
 *
 * `grid-cols-1` below 20rem is the one place this project draws a hard lower bound on
 * width, and it is drawn here because this is where the first thing overflows. Two
 * columns of a 20px gutter and a 12px gap leave each tile `(w − 52) / 2`, of which
 * `px-5` takes 40 — so the label gets `(w − 132) / 2`. Measured in a browser, the widest
 * endonym line is "English" at 91px, which needs a 314px viewport. 320px is the
 * narrowest screen any shipping phone has, it clears that by 3px, and 3px is not a
 * margin — a slightly wider fallback font eats it. So the second column is switched on
 * at exactly the width that can hold it and the tiles stack below that, rather than a
 * word being clipped by a rounded corner on a screen nobody tested.
 */

import { useCallback, useRef } from 'react'

import type { Language, LanguageCode } from '@/lib/i18n/languages'
import { useArrowNavigation } from '@/lib/a11y'
import { cn } from '@/lib/utils'

export type LanguageGridProps = {
  readonly languages: readonly Language[]
  readonly value: LanguageCode
  readonly onChange: (code: LanguageCode) => void
  readonly label: string
  readonly disabled?: boolean
  readonly className?: string
}

export const LanguageGrid = ({
  languages,
  value,
  onChange,
  label,
  disabled = false,
  className,
}: LanguageGridProps) => {
  const container = useRef<HTMLDivElement | null>(null)

  const selectedIndex = languages.findIndex((language) => language.code === value)
  const activeIndex = selectedIndex === -1 ? 0 : selectedIndex

  const onIndex = useCallback(
    (next: number) => {
      const language = languages[next]
      if (language === undefined) return
      onChange(language.code)
      container.current
        ?.querySelectorAll<HTMLButtonElement>('[data-slot="language"]')
        .item(next)
        .focus()
    },
    [languages, onChange],
  )

  const onKeyDown = useArrowNavigation(languages.length, activeIndex, onIndex, 'both')

  return (
    <div
      ref={container}
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      onKeyDown={disabled ? undefined : onKeyDown}
      className={cn(
        'grid grid-cols-1 gap-3 min-[20rem]:grid-cols-2 md:gap-4 xl:grid-cols-3',
        className,
      )}
    >
      {languages.map((language, index) => {
        const selected = language.code === value
        return (
          <button
            key={language.code}
            type="button"
            data-slot="language"
            role="radio"
            aria-checked={selected}
            aria-disabled={disabled || undefined}
            tabIndex={index === activeIndex ? 0 : -1}
            lang={language.code}
            dir={language.dir}
            onClick={() => {
              if (disabled) return
              onChange(language.code)
            }}
            className={cn(
              'flex min-h-touch-min flex-col items-start justify-center gap-1',
              'rounded-2xl px-5 py-4 text-left touch-manipulation',
              'md:min-h-touch md:gap-2 md:px-8 md:py-6',
              'border-(length:--field-border-width)',
              'transition-colors duration-(--animate-duration-quick) ease-(--ease-drape)',
              'outline-none focus-visible:ring-(length:--focus-ring-width)',
              'focus-visible:ring-ring focus-visible:ring-offset-(length:--focus-ring-offset)',
              'focus-visible:ring-offset-background',
              'aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
              selected
                ? 'border-primary bg-primary text-primary-foreground shadow-drape'
                : 'border-border bg-card text-card-foreground',
            )}
          >
            <span className="text-kiosk-option">{language.nativeName}</span>
            <span
              lang="en"
              dir="ltr"
              className={cn(
                'text-kiosk-meta',
                selected ? 'opacity-90' : 'text-muted-foreground',
              )}
            >
              {language.englishName}
            </span>
          </button>
        )
      })}
    </div>
  )
}
