import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  TOUCH_GAP_PX,
  TOUCH_PX,
  TOUCH_REM,
  WCAG_TARGET_PX,
} from '@/lib/a11y/targets'

/**
 * The touch-target gate.
 *
 * `src/lib/a11y/targets.ts` has said since it was written that this file reads the numbers
 * back. It did not exist, so for the whole of Phase 0 the kiosk floor was a comment: any
 * commit could have taken 88px down to 44 and nothing would have objected. Four separate
 * promises are enforced here and they fail for different reasons on purpose:
 *
 *   1. TOUCH_PX arithmetic     the floor stopped being the AAA figure doubled, so the
 *                              sentence in targets.ts that says it is became false
 *   2. TOUCH_REM ↔ TOUCH_PX    the rem strings and the px numbers disagree
 *   3. globals.css             a --spacing-touch* value was edited in the CSS and not in
 *                              targets.ts, or shrunk inside the compact media query
 *   4. kiosk markup            a control in a kiosk component was given a height that is
 *                              below the floor
 *
 * ── Why (4) is here and not left to a browser test ───────────────────────────
 * A Playwright assertion on a rendered button is a better measurement and needs a running
 * browser, a seeded intake and a language chosen. This is a grep, and a grep runs on every
 * commit. The regression it catches is the realistic one: somebody copies `h-11` out of a
 * console component — where 44px is correct — into a kiosk screen where it is half the
 * floor. That is a plausible afternoon, not a hypothetical.
 */

// ── 1. The numbers, against the standard they claim to be derived from ──────
describe('TOUCH_PX', () => {
  it('puts the kiosk floor at the AAA figure doubled, as targets.ts says it does', () => {
    expect(TOUCH_PX.min).toBe(WCAG_TARGET_PX.enhancedAAA * 2)
  })

  it('clears the AA minimum on every tier, including the console', () => {
    for (const [tier, px] of Object.entries(TOUCH_PX)) {
      expect(px, tier).toBeGreaterThanOrEqual(WCAG_TARGET_PX.minimumAA)
    }
  })

  /**
   * The console tier is deliberately the smallest number in the file, and it is the one a
   * reader is most likely to mistake for a mistake. Asserting it equals the AAA figure
   * exactly says what it is: not a relaxed kiosk floor, but the standard's own enhanced
   * criterion applied to a trackpad.
   */
  it('sets the console tier to the AAA figure itself', () => {
    expect(TOUCH_PX.console).toBe(WCAG_TARGET_PX.enhancedAAA)
  })

  it('orders the kiosk tiers min < standard < primary', () => {
    expect(TOUCH_PX.min).toBeLessThan(TOUCH_PX.standard)
    expect(TOUCH_PX.standard).toBeLessThan(TOUCH_PX.primary)
  })

  /**
   * A gap smaller than a finger's contact patch makes two adjacent 112px buttons behave
   * like one 240px button with an ambiguous middle, which defeats the point of sizing them
   * generously in the first place.
   */
  it('keeps adjacent targets far enough apart to miss cleanly', () => {
    expect(TOUCH_GAP_PX).toBeGreaterThanOrEqual(16)
  })
})

// ── 2. The rem strings must be the px numbers at a 16px root ────────────────
describe('TOUCH_REM', () => {
  const EXPECTED = [
    ['min', TOUCH_PX.min],
    ['standard', TOUCH_PX.standard],
    ['primary', TOUCH_PX.primary],
  ] as const

  it.each(EXPECTED)('%s converts to the recorded px', (tier, px) => {
    const rem = Number(TOUCH_REM[tier].replace('rem', ''))
    expect(Number.isFinite(rem), `${TOUCH_REM[tier]} is not a rem value`).toBe(true)
    expect(rem * 16).toBe(px)
  })

  /**
   * There is deliberately no rem entry for `console`. The console is not sized in these
   * units — it uses the standard Tailwind scale — and an unused token here would invite
   * somebody to wire it into the kiosk CSS.
   */
  it('covers the kiosk tiers and nothing else', () => {
    expect(Object.keys(TOUCH_REM).sort()).toEqual(['min', 'primary', 'standard'])
  })
})

// ── 3. globals.css must not drift from targets.ts ───────────────────────────
describe('globals.css touch spacing', () => {
  const CSS = readFileSync(
    join(import.meta.dirname, '..', '..', 'src', 'app', 'globals.css'),
    'utf8',
  )

  /**
   * The CSS custom property for each tier. Spelled out rather than derived from the
   * `TOUCH_REM` keys, because the CSS names and the TypeScript names differ on purpose —
   * `--spacing-touch` with no suffix is the standard control, and a mechanical
   * `--spacing-touch-${key}` would silently look for `--spacing-touch-standard`.
   */
  const DECLARATIONS = [
    ['--spacing-touch-min', TOUCH_REM.min],
    ['--spacing-touch', TOUCH_REM.standard],
    ['--spacing-touch-lg', TOUCH_REM.primary],
  ] as const

  it.each(DECLARATIONS)('%s is declared as %s', (property, rem) => {
    expect(CSS).toMatch(new RegExp(`${property}:\\s*${rem.replace('.', '\\.')}\\s*;`))
  })

  /**
   * ── The promise this one exists to keep ─────────────────────────────────────
   * `globals.css` re-tunes the type scale below a width threshold and states, in the same
   * block, that `--spacing-touch*` is exempt: "A fingertip is the same size on a phone.
   * 88/112/120 stand." That is the single easiest promise in the file to break under
   * layout pressure, because shrinking the buttons is exactly what makes a tight phone
   * layout fit. So: no re-declaration anywhere inside a media query.
   *
   * Matching on `@media` rather than on the specific compact query is deliberate. A future
   * `@media (pointer: fine)` block that shrank the targets would be the same mistake
   * arriving through a different door.
   */
  it('never re-declares a touch size inside a media query', () => {
    const firstMedia = CSS.indexOf('@media')
    if (firstMedia === -1) return
    const responsive = CSS.slice(firstMedia)
    for (const [property] of DECLARATIONS) {
      expect(responsive, `${property} is re-declared responsively`).not.toMatch(
        new RegExp(`${property}:`),
      )
    }
  })
})

// ── 4. No kiosk control may be shorter than the floor ───────────────────────
describe('kiosk markup', () => {
  const KIOSK_DIR = join(import.meta.dirname, '..', '..', 'src', 'components', 'kiosk')

  const tsxFiles = (dir: string): readonly string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) return tsxFiles(path)
      return entry.name.endsWith('.tsx') ? [path] : []
    })

  const FILES = tsxFiles(KIOSK_DIR)

  it('finds the kiosk components at all', () => {
    expect(FILES.length).toBeGreaterThan(10)
  })

  /**
   * ── The allowlist is the point, not a weakness ──────────────────────────────
   * Three kiosk elements are genuinely shorter than a touch target, and each is a thing
   * the patient does not tap: the drawn switch inside a consent card whose whole surface
   * is the target, the "I can hear you" meter, and the progress rail. They are named here
   * with the reason, so a fourth small height cannot appear without somebody writing down
   * why it is not a control.
   *
   * Keyed by filename rather than path so a file that moves between `kiosk/` and
   * `kiosk/flow/` does not fail for the wrong reason.
   */
  const NOT_CONTROLS: Readonly<Record<string, readonly string[]>> = {
    // The visual switch is decorative — the entire card is the tappable surface.
    'consent-switch.tsx': ['h-12', 'h-16'],
    // The `MicPulse` level meter. Nothing about it responds to a tap.
    'mic-pulse.tsx': ['h-8'],
    // The progress rail. A bar, not a scrubber; the patient cannot seek with it.
    'progress-rail.tsx': ['h-4'],
  }

  /**
   * `min-h-0` is a flexbox instruction, not a size, and appears in `screen.tsx` for the
   * usual "let this child shrink so the scroll container works" reason. Excluding it by
   * pattern rather than by allowlist keeps the allowlist about controls.
   */
  const FLEX_IDIOMS = new Set(['min-h-0', 'h-0'])

  /** Tailwind spacing steps are 4px, so anything under 22 steps is under 88px. */
  const FLOOR_STEPS = TOUCH_PX.min / 4

  it.each(FILES.map((path) => [path.slice(KIOSK_DIR.length + 1), path] as const))(
    '%s uses no height below the touch floor',
    (label, path) => {
      const source = readFileSync(path, 'utf8')
      const found = [...source.matchAll(/\b(?:min-)?h-(\d+(?:\.\d+)?)\b/g)]
      const allowed = NOT_CONTROLS[label.split(/[\\/]/).at(-1) ?? label] ?? []

      const offenders = found
        .map((match) => match[0])
        .filter((cls) => !FLEX_IDIOMS.has(cls) && !allowed.includes(cls))
        .filter((cls) => {
          const steps = Number(cls.replace(/^(?:min-)?h-/, ''))
          return Number.isFinite(steps) && steps < FLOOR_STEPS
        })

      expect(offenders, `${label}: use min-h-touch-min (or justify in NOT_CONTROLS)`).toEqual(
        [],
      )
    },
  )

  /**
   * The other direction. A file that renders a `<button>` and mentions no touch token is
   * either relying on `KioskButton` — in which case it has no bare `<button>` — or has
   * grown a control that inherited whatever height its padding gave it.
   */
  it.each(FILES.map((path) => [path.slice(KIOSK_DIR.length + 1), path] as const))(
    '%s sizes its own buttons against a touch token',
    (label, path) => {
      const source = readFileSync(path, 'utf8')
      if (!source.includes('<button')) return
      expect(source, `${label} has a bare <button> and no min-h-touch* on it`).toMatch(
        /h-touch(-min|-lg)?\b/,
      )
    },
  )
})
