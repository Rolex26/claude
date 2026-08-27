import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { differenceCiede2000, parse } from 'culori'
import { describe, expect, it } from 'vitest'

import {
  FORBIDDEN_IN_SCENES,
  SCENE_FOG,
  SCENE_PALETTE,
  SCENE_PALETTE_TOKENS,
} from '@/components/three/palette'

/**
 * §5's marigold rule, enforced by measurement rather than by review.
 *
 * "Marigold is reserved for clinical urgency. Nothing decorative is ever marigold." A
 * decorative WebGL background is the most likely place in this codebase for that rule to
 * erode, and the erosion would pass review because a warm rim light looks good. It would only
 * be caught by a doctor, on a ward, wondering why the panel looked urgent.
 *
 * Comparing strings is not enough. Somebody reaching for "a slightly warm green" would type a
 * hex that is not `#ef9d00` and would sail past an equality check while landing squarely in
 * marigold's neighbourhood. So this measures perceptual distance with CIEDE2000 — the same
 * metric the design tokens were measured with — and fails on proximity, not on identity.
 *
 * The second half of the file gates the duplication in `palette.ts`: those hex values are
 * copies of tokens written in `oklch()`, because `THREE.Color` cannot parse `oklch()`. Same
 * deliberate-duplication trade as the keypad's access-code alphabet, so it gets the same kind
 * of test — read the source of truth, compare, fail on drift.
 */

const cssSource = readFileSync(
  join(import.meta.dirname, '..', '..', 'src', 'app', 'globals.css'),
  'utf8',
)

const fallbackSource = readFileSync(
  join(import.meta.dirname, '..', '..', 'src', 'components', 'three', 'fallbacks.tsx'),
  'utf8',
)

const sceneSource = readFileSync(
  join(import.meta.dirname, '..', '..', 'src', 'components', 'three', 'scenes.tsx'),
  'utf8',
)

/**
 * Pull the hex out of a token's own trailing comment in `globals.css`.
 *
 * Every tier-1 primitive is written as `--name: oklch(...); /* #rrggbb  note *\/`, and that
 * hex is the measured sRGB form the design work was done against. Matching the comment rather
 * than converting the `oklch()` ourselves is deliberate: culori's conversion and the
 * comment's value are two independent claims, and it is the comment a designer reads.
 */
const tokenHex = (token: string): string | undefined => {
  const pattern = new RegExp(`${token}:\\s*oklch\\([^)]*\\);\\s*/\\*\\s*(#[0-9a-fA-F]{6})`, 'u')
  return cssSource.match(pattern)?.[1]?.toLowerCase()
}

const distance = differenceCiede2000()

const apart = (left: string, right: string): number => {
  const a = parse(left)
  const b = parse(right)
  if (a === undefined || b === undefined) {
    throw new Error(`unparseable colour in comparison: ${left} vs ${right}`)
  }
  return distance(a, b)
}

/**
 * Below this, two colours are the same colour to a person looking at a wall panel from two
 * metres away. CIEDE2000 puts "just noticeable" near 1 and "clearly different" near 5; 12 is
 * generous on purpose, because the claim being defended is not "these are distinguishable" but
 * "nobody would call this marigold".
 */
const TOO_CLOSE = 12

describe('§5: nothing decorative is marigold', () => {
  it('every scene colour is far from every forbidden colour', () => {
    for (const [key, colour] of Object.entries(SCENE_PALETTE)) {
      for (const [token, forbidden] of Object.entries(FORBIDDEN_IN_SCENES)) {
        const delta = apart(colour, forbidden)
        expect(
          delta,
          `SCENE_PALETTE.${key} (${colour}) is ${delta.toFixed(1)} from ${token} (${forbidden}) — §5 reserves the warm colour for clinical urgency`,
        ).toBeGreaterThan(TOO_CLOSE)
      }
    }
  })

  it('the fog colours are also clear of them', () => {
    for (const [theme, colour] of Object.entries(SCENE_FOG)) {
      for (const [token, forbidden] of Object.entries(FORBIDDEN_IN_SCENES)) {
        expect(apart(colour, forbidden), `SCENE_FOG.${theme} vs ${token}`).toBeGreaterThan(
          TOO_CLOSE,
        )
      }
    }
  })

  /**
   * The palette module is not the only way to reach a colour. A scene could hardcode one
   * inline, and the fallbacks are hand-written SVG where a fill is one attribute away. So both
   * sources are scanned for any literal hex and every one found is measured.
   */
  it('no literal hex anywhere in the scenes or the stills is near a forbidden colour', () => {
    for (const [label, source] of [
      ['scenes.tsx', sceneSource],
      ['fallbacks.tsx', fallbackSource],
    ] as const) {
      const literals = source.match(/#[0-9a-fA-F]{6}\b/gu) ?? []
      for (const literal of literals) {
        for (const [token, forbidden] of Object.entries(FORBIDDEN_IN_SCENES)) {
          expect(
            apart(literal, forbidden),
            `${label} contains ${literal}, which is within ${TOO_CLOSE} of ${token}`,
          ).toBeGreaterThan(TOO_CLOSE)
        }
      }
    }
  })

  /**
   * The other route in is a CSS variable. `fallbacks.tsx` resolves its colours through
   * `--mk-*` custom properties, so naming a forbidden token would inherit the colour without
   * ever writing a hex.
   */
  it('the stills reference no forbidden token by name', () => {
    for (const token of Object.keys(FORBIDDEN_IN_SCENES)) {
      expect(fallbackSource, `fallbacks.tsx references ${token}`).not.toContain(`var(${token})`)
      expect(sceneSource, `scenes.tsx references ${token}`).not.toContain(token)
    }
  })

  /**
   * `palette.ts` must not export the forbidden colours as usable values. `FORBIDDEN_IN_SCENES`
   * necessarily contains them — that is the point of it — so the assertion is that the
   * *allowed* palette does not, by key or by value.
   */
  it('marigold is not reachable through SCENE_PALETTE under any key', () => {
    const keys = Object.keys(SCENE_PALETTE).join(' ').toLowerCase()
    expect(keys).not.toContain('marigold')
    expect(keys).not.toContain('urgency')
    expect(keys).not.toContain('danger')

    const values = Object.values(SCENE_PALETTE).map((value) => value.toLowerCase())
    for (const forbidden of Object.values(FORBIDDEN_IN_SCENES)) {
      expect(values).not.toContain(forbidden.toLowerCase())
    }
  })
})

describe('the scene palette has not drifted from globals.css', () => {
  it('every entry matches the hex in its token comment', () => {
    for (const [key, token] of Object.entries(SCENE_PALETTE_TOKENS)) {
      const fromCss = tokenHex(token)
      expect(fromCss, `${token} not found in globals.css, or its hex comment was removed`).toBeDefined()
      expect(
        SCENE_PALETTE[key as keyof typeof SCENE_PALETTE].toLowerCase(),
        `SCENE_PALETTE.${key} disagrees with ${token} in globals.css`,
      ).toBe(fromCss)
    }
  })

  it('names a token for every colour, and a colour for every token', () => {
    expect(Object.keys(SCENE_PALETTE).sort()).toEqual(Object.keys(SCENE_PALETTE_TOKENS).sort())
  })

  /**
   * The forbidden list is only meaningful if its own hexes are still the ones in the
   * stylesheet. A designer re-measuring marigold must not silently narrow this gate.
   */
  it('the forbidden colours still match globals.css', () => {
    for (const [token, hex] of Object.entries(FORBIDDEN_IN_SCENES)) {
      expect(tokenHex(token), `${token} in globals.css`).toBe(hex.toLowerCase())
    }
  })

  it('the fog colours come from the palette rather than from a literal', () => {
    const allowed = Object.values(SCENE_PALETTE) as string[]
    for (const [theme, colour] of Object.entries(SCENE_FOG)) {
      expect(allowed, `SCENE_FOG.${theme} is not a palette member`).toContain(colour)
    }
  })
})
