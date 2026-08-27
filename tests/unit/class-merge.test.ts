import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { THEME_SCALES } from '@/lib/design/class-merge'
import { cn } from '@/lib/utils'

/**
 * The class-merge gate.
 *
 * `cn()` resolves conflicts by consulting a table of class-name meanings. Every name
 * in a custom `@theme` scale that is missing from that table is silently misfiled, and
 * a misfiled class does not warn — it deletes a correct class from the DOM. That is how
 * the primary kiosk button shipped with no foreground colour.
 *
 * So there are two promises here:
 *
 *   1. the pairs that actually collide in this codebase both survive
 *   2. every custom name in globals.css is registered
 *
 * (2) is the one that matters in six months. (1) can only catch the collisions we
 * already know about; (2) fails the moment a new token is added without telling the
 * merge about it, which is the mistake this file is here to prevent.
 */

const GLOBALS = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8')

/**
 * Names declared under a `--<prefix>-` family in globals.css.
 *
 * Tailwind's per-token modifiers (`--text-kiosk-body--line-height`) are dropped, since
 * they are properties OF a scale entry and never appear in a utility class. Anything
 * `calc()`-derived is kept — `--radius-2xl` is as much a scale name as a literal one.
 */
const declaredNames = (prefix: string): readonly string[] => {
  const found = new Set<string>()
  const pattern = new RegExp(`^\\s*--${prefix}-([a-z0-9-]+)\\s*:`, 'gim')
  for (const match of GLOBALS.matchAll(pattern)) {
    const name = match[1]
    if (name === undefined || name.includes('--')) continue
    found.add(name)
  }
  return [...found].sort()
}

describe('custom theme scales are registered with tailwind-merge', () => {
  /**
   * `--text-*`, `--spacing-*`, `--shadow-*` and `--ease-*` are the four families whose
   * utilities share a class prefix with a colour utility (`text-`, `shadow-`) or with
   * each other, so an unregistered name in one of them is a class that will be dropped.
   *
   * `--font-*` is included because `font-heading` sits beside `font-semibold` in the
   * base layer, and `--color-*` is deliberately absent: the colour groups accept any
   * name already, which is precisely why they swallow everything else.
   */
  const families: readonly (readonly [string, readonly string[]])[] = [
    ['text', THEME_SCALES.text],
    ['spacing', THEME_SCALES.spacing],
    ['shadow', THEME_SCALES.shadow],
    ['ease', THEME_SCALES.ease],
    ['font', THEME_SCALES.font],
  ]

  for (const [prefix, registered] of families) {
    it(`covers every --${prefix}-* name in globals.css`, () => {
      const missing = declaredNames(prefix).filter((name) => !registered.includes(name))
      expect(missing, `add these to THEME_SCALES.${prefix} in lib/design/class-merge.ts`).toEqual(
        [],
      )
    })
  }

  it('declares nothing that globals.css does not', () => {
    for (const [prefix, registered] of families) {
      const declared = declaredNames(prefix)
      const stale = registered.filter((name) => !declared.includes(name))
      expect(stale, `THEME_SCALES.${prefix} names a token globals.css no longer has`).toEqual([])
    }
  })
})

describe('cn keeps both halves of a real collision', () => {
  /**
   * The regression proper. Each of these is a class string this codebase actually
   * builds; before `class-merge.ts` existed the right-hand class deleted the left one.
   */
  it('keeps a CSS-variable foreground beside a kiosk font size', () => {
    const merged = cn('bg-(--btn-primary-bg) text-(--btn-primary-fg)', 'text-kiosk-option')
    expect(merged).toContain('text-(--btn-primary-fg)')
    expect(merged).toContain('text-kiosk-option')
  })

  it('keeps a theme foreground beside a kiosk font size, in either order', () => {
    expect(cn('text-primary-foreground', 'text-kiosk-option')).toBe(
      'text-primary-foreground text-kiosk-option',
    )
    expect(cn('text-kiosk-body', 'text-muted-foreground')).toBe(
      'text-kiosk-body text-muted-foreground',
    )
  })

  it('keeps the focus ring offset width beside the offset colour', () => {
    const merged = cn(
      'focus-visible:ring-offset-(length:--focus-ring-offset)',
      'focus-visible:ring-offset-background',
    )
    expect(merged).toContain('ring-offset-(length:--focus-ring-offset)')
    expect(merged).toContain('ring-offset-background')
  })

  it('keeps a border width beside a border colour', () => {
    expect(cn('border-(length:--field-border-width)', 'border-(--btn-quiet-border)')).toBe(
      'border-(length:--field-border-width) border-(--btn-quiet-border)',
    )
  })
})

describe('cn still resolves genuine conflicts', () => {
  /**
   * Registering the scales must not turn `cn` into `clsx`. A caller passing
   * `className="text-kiosk-title"` to a component whose size prop already set
   * `text-kiosk-option` expects to win — that is the only reason `cn` is here.
   */
  it('lets a later font size beat an earlier one', () => {
    expect(cn('text-kiosk-body', 'text-kiosk-title')).toBe('text-kiosk-title')
  })

  it('lets a later colour beat an earlier one', () => {
    expect(cn('text-muted-foreground', 'text-foreground')).toBe('text-foreground')
  })

  it('lets a later touch height beat an earlier one', () => {
    expect(cn('min-h-touch', 'min-h-touch-lg')).toBe('min-h-touch-lg')
    expect(cn('px-gutter', 'px-gutter-lg')).toBe('px-gutter-lg')
  })

  it('lets a later drape shadow and easing beat an earlier one', () => {
    expect(cn('shadow-drape', 'shadow-drape-lg')).toBe('shadow-drape-lg')
    expect(cn('ease-drape', 'ease-drape-in')).toBe('ease-drape-in')
  })

  /**
   * A hinted arbitrary variable is a width; an unhinted one stays ambiguous and is
   * left to the colour group. Asserted so the narrowness of the `ring-offset-w`
   * extension is a decision on record rather than an accident of a regex.
   */
  it('does not claim an unhinted arbitrary variable as a ring offset width', () => {
    expect(cn('ring-offset-(--a)', 'ring-offset-background')).toBe('ring-offset-background')
  })
})
