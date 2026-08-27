import { describe, expect, it } from 'vitest'
import { clampChroma, formatHex, parse, rgb, wcagContrast } from 'culori'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  BANNED_PAIRS,
  CERTIFIED_PAIRS,
  DERIVED_PAIRS,
  KIOSK_COMPACT_BELOW,
  KIOSK_MIN_FONT_PX,
  KIOSK_TYPE_PX,
  KIOSK_TYPE_PX_COMPACT,
  PRIMITIVE_HEX,
  PRIMITIVE_SRGB,
  PRIMITIVES,
  WCAG,
  type PrimitiveName,
} from '@/lib/design/tokens'

/**
 * The palette gate.
 *
 * Four separate promises are enforced here, and they fail for different reasons
 * on purpose:
 *
 *   1. certified + derived pairs   a text colour got less readable, under EITHER
 *                                  gamut-mapping strategy a browser might use
 *   2. banned pairs                a forbidden combination became "fine",
 *                                  which means the palette drifted
 *   3. PRIMITIVE_SRGB              the recorded hex no longer matches the OKLCH
 *   4. globals.css consistency     someone edited a colour in the CSS and not
 *                                  in tokens.ts, or the reverse
 */

/**
 * `parse` returns `Color | undefined`, and §3 bans the non-null assertion, so an
 * unparseable primitive fails loudly here rather than becoming NaN downstream —
 * a contrast test that silently compares undefined colours is worse than none.
 */
const parsePrimitive = (name: PrimitiveName) => {
  const parsed = parse(PRIMITIVES[name])
  if (parsed === undefined) {
    throw new Error(
      `Primitive "${name}" is not parseable as a colour: ${PRIMITIVES[name]}`,
    )
  }
  return parsed
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/** CSS Color 4 style: hold lightness and hue, reduce chroma until it fits. */
const chromaMapped = (name: PrimitiveName) =>
  clampChroma(parsePrimitive(name), 'oklch')

/**
 * Per-channel clip: convert to sRGB, clamp each channel. Cruder, and measurably
 * what Chrome does on an sRGB paint path — see the note in tokens.ts.
 */
const clipped = (name: PrimitiveName) => {
  const c = rgb(parsePrimitive(name))
  return { mode: 'rgb', r: clamp01(c.r), g: clamp01(c.g), b: clamp01(c.b) } as const
}

const ratioChromaMapped = (fg: PrimitiveName, bg: PrimitiveName) =>
  wcagContrast(chromaMapped(fg), chromaMapped(bg))

const ratioClipped = (fg: PrimitiveName, bg: PrimitiveName) =>
  wcagContrast(clipped(fg), clipped(bg))

/**
 * The accessibility guarantee: whichever strategy the browser uses, this is the
 * ratio the patient actually gets.
 */
const worstCase = (fg: PrimitiveName, bg: PrimitiveName) =>
  Math.min(ratioChromaMapped(fg, bg), ratioClipped(fg, bg))

/** For a ban: the most generous reading, which is the one that could break it. */
const bestCase = (fg: PrimitiveName, bg: PrimitiveName) =>
  Math.max(ratioChromaMapped(fg, bg), ratioClipped(fg, bg))

/** Round to 2 dp the way the recorded figures were rounded. */
const to2dp = (n: number) => Math.round(n * 100) / 100

const PRIMITIVE_NAMES = Object.keys(PRIMITIVES) as PrimitiveName[]

// ── Text and non-text pairs that must hold ─────────────────────────────────
describe('certified pairs (§5, independently re-measured)', () => {
  it.each(CERTIFIED_PAIRS)(
    '$fg on $bg clears $floor under BOTH gamut strategies',
    ({ fg, bg, ratio: recorded, floor }) => {
      expect(ratioChromaMapped(fg, bg)).toBeGreaterThanOrEqual(floor)
      expect(ratioClipped(fg, bg)).toBeGreaterThanOrEqual(floor)
      expect(worstCase(fg, bg)).toBeGreaterThanOrEqual(floor)
      // Drift guard against the recorded chroma-reduced figure.
      expect(to2dp(ratioChromaMapped(fg, bg))).toBe(recorded)
    },
  )
})

describe('derived pairs (measured in Phase 0, absent from §5)', () => {
  it.each(DERIVED_PAIRS)(
    '$fg on $bg clears $floor under BOTH gamut strategies',
    ({ fg, bg, ratio: recorded, floor }) => {
      expect(ratioChromaMapped(fg, bg)).toBeGreaterThanOrEqual(floor)
      expect(ratioClipped(fg, bg)).toBeGreaterThanOrEqual(floor)
      expect(worstCase(fg, bg)).toBeGreaterThanOrEqual(floor)
      expect(to2dp(ratioChromaMapped(fg, bg))).toBe(recorded)
    },
  )
})

// ── Combinations that must keep failing ────────────────────────────────────
describe('banned pairs stay banned', () => {
  it.each(BANNED_PAIRS)(
    '$fg on $bg stays below $below under BOTH gamut strategies',
    ({ fg, bg, ratio: recorded, below }) => {
      // The best case is the one that could break a ban, so assert on that.
      expect(bestCase(fg, bg)).toBeLessThan(below)
      expect(to2dp(ratioChromaMapped(fg, bg))).toBe(recorded)
    },
  )
})

/**
 * The headroom guard.
 *
 * Clearing 7.0 by 0.001 is not a design that survives contact with a future
 * tweak. The tightest pairs in the system, measured:
 *
 *   danger-ink on bone / bone on danger-ink   7.146   +0.146   ← tightest
 *   marigold-ink on bone / bone on marigold   7.308   +0.308
 *   drape-deep on bone / bone on drape-deep   7.425   +0.425  (clipped)
 *
 * danger-ink is inside the sRGB gamut, so its 7.146 is exact under both
 * strategies rather than an artefact of gamut mapping. 0.1 is therefore the
 * threshold that does real work: it fails if anyone nudges a primitive enough to
 * matter, without failing on §5's palette as designed.
 */
const MIN_HEADROOM = 0.1

it(`every passing pair clears its floor by at least ${MIN_HEADROOM}`, () => {
  const tight = [...CERTIFIED_PAIRS, ...DERIVED_PAIRS]
    .map((p) => ({ ...p, margin: worstCase(p.fg, p.bg) - p.floor }))
    .filter((p) => p.margin < MIN_HEADROOM)
    .map((p) => `${p.fg} on ${p.bg} (+${p.margin.toFixed(3)})`)
  expect(tight).toEqual([])
})

// ── Hex mirror, used by theme-color and the web manifest ───────────────────
describe('PRIMITIVE_SRGB matches both gamut strategies', () => {
  it.each(PRIMITIVE_NAMES)('%s — chroma-reduced column', (name) => {
    expect(formatHex(chromaMapped(name))).toBe(
      PRIMITIVE_SRGB[name].chromaMapped,
    )
  })

  it.each(PRIMITIVE_NAMES)('%s — clipped column', (name) => {
    expect(formatHex(clipped(name))).toBe(PRIMITIVE_SRGB[name].clipped)
  })

  it('records exactly the two primitives that are out of sRGB gamut', () => {
    const differing = PRIMITIVE_NAMES.filter(
      (name) =>
        PRIMITIVE_SRGB[name].chromaMapped !== PRIMITIVE_SRGB[name].clipped,
    )
    // drape-deep is out of gamut too, but chroma reduction and clipping happen
    // to land on the same sRGB value for it, so only two columns differ.
    expect(differing.sort()).toEqual(['marigold', 'marigold-ink'])
  })

  it('PRIMITIVE_HEX is the clipped column, which is what browsers paint', () => {
    for (const name of PRIMITIVE_NAMES) {
      expect(PRIMITIVE_HEX[name]).toBe(PRIMITIVE_SRGB[name].clipped)
    }
  })
})

// ── globals.css must not drift from tokens.ts ──────────────────────────────
describe('globals.css declares every primitive with the canonical value', () => {
  const css = readFileSync(
    join(import.meta.dirname, '..', '..', 'src', 'app', 'globals.css'),
    'utf8',
  )

  const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  it.each(PRIMITIVE_NAMES)('--mk-%s', (name) => {
    const value = PRIMITIVES[name]
    const pattern = new RegExp(
      `--mk-${escapeRegExp(name)}:\\s*${escapeRegExp(value)}\\s*;`,
    )
    expect(css).toMatch(pattern)
  })

  /**
   * The tier boundary, asserted mechanically. If a `--color-*` token in a
   * @theme block pointed straight at a `--mk-*` primitive, Tailwind would
   * generate a utility for a raw colour and markup could reach past the
   * semantic layer. No such declaration may exist.
   */
  it('no --color-* token references a primitive directly', () => {
    const offenders = [...css.matchAll(/--color-[\w-]+:\s*var\(--mk-[\w-]+\)/g)]
    expect(offenders.map((m) => m[0])).toEqual([])
  })

  /**
   * Both surfaces must define every semantic colour token, or a token silently
   * inherits the kiosk value on the pitch site and the contrast promise for
   * that surface is void.
   */
  it('the pitch surface re-maps every semantic colour the kiosk defines', () => {
    const rootBlock = css.match(/:root\s*\{([\s\S]*?)\n\}/)
    const pitchBlock = css.match(/\[data-surface="pitch"\]\s*\{([\s\S]*?)\n\}/)
    expect(rootBlock?.[1]).toBeDefined()
    expect(pitchBlock?.[1]).toBeDefined()

    const semanticNames = (block: string) =>
      new Set(
        [...block.matchAll(/^\s*(--[\w-]+):\s*var\(--mk-[\w-]+\)/gm)].flatMap(
          (m) => (m[1] === undefined ? [] : [m[1]]),
        ),
      )

    const kiosk = semanticNames(rootBlock?.[1] ?? '')
    const pitch = semanticNames(pitchBlock?.[1] ?? '')

    expect(kiosk.size).toBeGreaterThan(20)
    const missing = [...kiosk].filter((n) => !pitch.has(n))
    expect(missing).toEqual([])
  })
})

// ── Kiosk type scale ───────────────────────────────────────────────────────
/**
 * There are two columns, and both are gated the same way.
 *
 * `KIOSK_TYPE_PX` is the product: a 1080×1920 wall panel read standing up.
 * `KIOSK_TYPE_PX_COMPACT` is the same scale on a viewport narrower than the panel,
 * applied by re-declaring the seven `--text-kiosk-*` names inside one media query —
 * see the block in globals.css for why that is possible at all.
 *
 * Gating the compact column matters MORE than gating the panel one. The panel scale is
 * the design and somebody would notice it changing. The compact scale is a correction
 * nobody looks at, seven numbers whose only job is to stay above a floor, and "the
 * layout was tight so I made the small one smaller" is exactly how a 20px floor becomes
 * an 18px floor.
 */
describe('kiosk type scale', () => {
  const ORDER = [
    'meta',
    'body',
    'lead',
    'option',
    'question',
    'title',
    'display',
  ] as const

  const CSS = readFileSync(
    join(import.meta.dirname, '..', '..', 'src', 'app', 'globals.css'),
    'utf8',
  )

  /**
   * Split at the media query, so each column is asserted against the segment of CSS
   * that actually declares it. Matching on the whole file would let a wrong value in
   * the compact block hide behind the right value in `@theme` — the same class of
   * false pass this file exists to prevent.
   */
  const MARKER = `@media (width < ${KIOSK_COMPACT_BELOW})`

  const split = () => {
    const at = CSS.indexOf(MARKER)
    if (at === -1) {
      throw new Error(
        `globals.css has no "${MARKER}" block. KIOSK_COMPACT_BELOW and the media query must agree.`,
      )
    }
    return { panel: CSS.slice(0, at), compact: CSS.slice(at) } as const
  }

  const COLUMNS = [
    ['panel', KIOSK_TYPE_PX, 'panel'],
    ['compact', KIOSK_TYPE_PX_COMPACT, 'compact'],
  ] as const

  describe.each(COLUMNS)('%s column', (_label, scale, segment) => {
    it.each(ORDER)('%s is at or above the 20px floor', (token) => {
      expect(scale[token]).toBeGreaterThanOrEqual(KIOSK_MIN_FONT_PX)
    })

    it('is strictly ascending in the documented order', () => {
      const sizes = ORDER.map((token) => scale[token])
      for (let i = 1; i < sizes.length; i += 1) {
        const prev = sizes[i - 1]
        const curr = sizes[i]
        if (prev === undefined || curr === undefined) {
          throw new Error('a kiosk type column is missing a documented token')
        }
        expect(curr).toBeGreaterThan(prev)
      }
    })

    it('covers exactly the tokens declared in globals.css', () => {
      // `[a-z]+` deliberately excludes a hyphen so this matches the size tokens
      // only, not their `--line-height` / `--letter-spacing` companions.
      const declared = new Set(
        [...split()[segment].matchAll(/--text-kiosk-([a-z]+):\s*[\d.]+rem;/g)].flatMap((m) =>
          m[1] === undefined ? [] : [m[1]],
        ),
      )
      expect([...declared].sort()).toEqual([...ORDER].sort())
    })

    it('each rem value in globals.css equals the recorded px at a 16px root', () => {
      for (const token of ORDER) {
        const m = split()[segment].match(
          new RegExp(`--text-kiosk-${token}:\\s*([\\d.]+)rem;`),
        )
        const rem = m?.[1]
        if (rem === undefined) {
          throw new Error(`--text-kiosk-${token} not found in the ${segment} segment of globals.css`)
        }
        expect(Number(rem) * 16).toBe(scale[token])
      }
    })
  })

  /**
   * The compact column may not exceed the panel one at any step. Without this, the two
   * columns could each be internally valid and still cross over — a phone rendering
   * larger type than the wall panel it was scaled down from.
   *
   * `meta` is allowed to be equal, and is: it sits on the floor in both, which is the
   * point of the floor.
   */
  it.each(ORDER)('compact %s is no larger than the panel value', (token) => {
    expect(KIOSK_TYPE_PX_COMPACT[token]).toBeLessThanOrEqual(KIOSK_TYPE_PX[token])
  })

  it('holds the smallest step exactly on the floor in both columns', () => {
    expect(KIOSK_TYPE_PX.meta).toBe(KIOSK_MIN_FONT_PX)
    expect(KIOSK_TYPE_PX_COMPACT.meta).toBe(KIOSK_MIN_FONT_PX)
  })

  /**
   * The compact block must retune type only. A narrower screen does not make a
   * fingertip smaller, so `--spacing-touch*` staying out of that media query is a
   * promise about the 88px floor, not a stylistic preference — asserted here because a
   * later "just shrink the buttons a bit" edit is otherwise invisible.
   */
  it('does not shrink a touch target on a narrow viewport', () => {
    const { compact } = split()
    const touchOverrides = [...compact.matchAll(/^\s*(--spacing-touch[\w-]*)\s*:/gm)].flatMap((m) =>
      m[1] === undefined ? [] : [m[1]],
    )
    expect(
      touchOverrides,
      'a fingertip is the same size on a phone — see lib/a11y/targets.ts',
    ).toEqual([])
  })
})

it('WCAG floor constants are the real thresholds', () => {
  expect(WCAG.AA_TEXT).toBe(4.5)
  expect(WCAG.AAA_TEXT).toBe(7)
  expect(WCAG.NON_TEXT).toBe(3)
})
