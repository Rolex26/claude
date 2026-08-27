/**
 * The palette, as data.
 *
 * `src/app/globals.css` is where these values are *used*; this file is where
 * they are *true*. The test in `tests/unit/contrast.test.ts` asserts that the
 * CSS still contains every string below, so editing a colour in one place and
 * not the other fails CI rather than shipping a 3:1 body text.
 *
 * It is TypeScript rather than JSON because the 3D scenes need the same eleven
 * values for materials and fog, and a Three.js material cannot read a CSS
 * custom property.
 *
 * ── On measurement ──────────────────────────────────────────────────────────
 * `drape-deep`, `marigold` and `marigold-ink` are outside the sRGB gamut, so
 * what renders depends on how the browser maps them back in. There are two
 * plausible strategies and browsers do not agree:
 *
 *   chroma reduction   CSS Color 4's algorithm: hold lightness and hue, reduce
 *                      chroma until the colour fits. culori's `clampChroma`.
 *   per-channel clip   convert to sRGB and clamp each channel to [0,1]. Cruder,
 *                      shifts hue slightly.
 *
 * MEASURED, not assumed: Chrome 141 on an sRGB paint path CLIPS. It renders
 * marigold as #f29c00, not the #ef9d00 that chroma reduction produces, and
 * marigold-ink as #823d00, not #764500. Verified by filling a 1×1 sRGB canvas
 * with each OKLCH string and reading the pixel back. The other eight primitives
 * are in gamut and are byte-identical under both strategies.
 *
 * So the contrast gate asserts BOTH strategies and takes the worse one. Every
 * pair that must pass clears its floor under chroma reduction AND under
 * clipping; every banned pair fails under both.
 *
 * The tightest pair in the whole system is `danger-ink on bone` at 7.146 — only
 * 0.146 above AAA. danger-ink is inside the gamut, so that figure is exact and
 * not an artefact of mapping. It is the reason no primitive may be nudged
 * without re-running `pnpm test`.
 *
 * On a P3 kiosk panel neither strategy applies: nothing is out of gamut and the
 * colours render as specified, which is better than both figures above.
 */

/** Tier 1. Eleven measured values. Adding a twelfth means measuring it here. */
export const PRIMITIVES = {
  'slate-deep': 'oklch(24% 0.035 250)',
  'slate-mid': 'oklch(38% 0.04 250)',
  bone: 'oklch(97% 0.008 90)',
  ink: 'oklch(22% 0.02 250)',
  'drape-green': 'oklch(58% 0.095 175)',
  'drape-deep': 'oklch(42% 0.08 175)',
  marigold: 'oklch(76% 0.17 72)',
  'marigold-ink': 'oklch(44% 0.135 66)',
  'danger-ink': 'oklch(46% 0.17 25)',
  'fg-on-slate': 'oklch(94% 0.012 250)',
  'fg-muted-slate': 'oklch(72% 0.012 250)',
} as const

export type PrimitiveName = keyof typeof PRIMITIVES

/**
 * sRGB renderings of each primitive, under both gamut-mapping strategies.
 *
 * Eight of the eleven are in gamut and identical either way. The two marigolds
 * differ, and the difference is recorded rather than averaged away, because a
 * design document that says "#ef9d00" while Chrome paints "#f29c00" is a
 * document that will waste somebody's afternoon.
 *
 * Regenerated and asserted by tests/unit/contrast.test.ts, so neither column can
 * drift from the OKLCH source above.
 */
export const PRIMITIVE_SRGB = {
  'slate-deep': { chromaMapped: '#12202f', clipped: '#12202f' },
  'slate-mid': { chromaMapped: '#324457', clipped: '#324457' },
  bone: { chromaMapped: '#f7f5ef', clipped: '#f7f5ef' },
  ink: { chromaMapped: '#141b24', clipped: '#141b24' },
  'drape-green': { chromaMapped: '#2b8c77', clipped: '#2b8c77' },
  'drape-deep': { chromaMapped: '#005b4b', clipped: '#005b4b' },
  /** Out of gamut. Chrome paints the `clipped` value. */
  marigold: { chromaMapped: '#ef9d00', clipped: '#f29c00' },
  /** Out of gamut. Chrome paints the `clipped` value. */
  'marigold-ink': { chromaMapped: '#764500', clipped: '#823d00' },
  'danger-ink': { chromaMapped: '#a21921', clipped: '#a21921' },
  'fg-on-slate': { chromaMapped: '#e5ecf3', clipped: '#e5ecf3' },
  'fg-muted-slate': { chromaMapped: '#9fa5ac', clipped: '#9fa5ac' },
} as const satisfies Record<
  PrimitiveName,
  { readonly chromaMapped: string; readonly clipped: string }
>

/**
 * Single hex per primitive, for the two places that cannot take a CSS custom
 * property or an OKLCH string: `<meta name="theme-color">` and the PWA manifest.
 *
 * Uses the CLIPPED column, because that is what a browser actually paints — the
 * point of these two values is to match the rendered chrome exactly, and being
 * theoretically correct while visibly off by a shade would defeat them. (For
 * `bone`, the only one currently used, both columns agree anyway.)
 */
export const PRIMITIVE_HEX = {
  'slate-deep': PRIMITIVE_SRGB['slate-deep'].clipped,
  'slate-mid': PRIMITIVE_SRGB['slate-mid'].clipped,
  bone: PRIMITIVE_SRGB.bone.clipped,
  ink: PRIMITIVE_SRGB.ink.clipped,
  'drape-green': PRIMITIVE_SRGB['drape-green'].clipped,
  'drape-deep': PRIMITIVE_SRGB['drape-deep'].clipped,
  marigold: PRIMITIVE_SRGB.marigold.clipped,
  'marigold-ink': PRIMITIVE_SRGB['marigold-ink'].clipped,
  'danger-ink': PRIMITIVE_SRGB['danger-ink'].clipped,
  'fg-on-slate': PRIMITIVE_SRGB['fg-on-slate'].clipped,
  'fg-muted-slate': PRIMITIVE_SRGB['fg-muted-slate'].clipped,
} as const satisfies Record<PrimitiveName, string>

/** WCAG 2.2 thresholds. No enum (§3) — a const object survives type erasure. */
export const WCAG = {
  /** 1.4.3 — normal-size text, AA */
  AA_TEXT: 4.5,
  /** 1.4.6 — normal-size text, AAA. The kiosk floor. */
  AAA_TEXT: 7,
  /** 1.4.11 — borders, icons, focus rings, chart fills */
  NON_TEXT: 3,
} as const

export type ContrastPair = {
  readonly fg: PrimitiveName
  readonly bg: PrimitiveName
  /**
   * Ratio under chroma reduction, to 2 dp. This is the figure §5 quotes and the
   * one the test uses as a drift guard — if a primitive is edited, this number
   * moves and the test fails.
   *
   * It is NOT the accessibility guarantee on its own. The guarantee is that the
   * WORSE of {chroma-reduced, clipped} clears `floor`, which the test asserts
   * separately. For every in-gamut pair the two are identical.
   */
  readonly ratio: number
  /** The threshold this pair is certified against. */
  readonly floor: number
  /** Where it is allowed to appear. Read this before reusing a pair elsewhere. */
  readonly use: string
}

/**
 * The eight pairs the brief certifies in §5, independently re-measured.
 * All eight of the brief's stated ratios reproduce exactly.
 */
export const CERTIFIED_PAIRS: readonly ContrastPair[] = [
  {
    fg: 'ink',
    bg: 'bone',
    ratio: 15.86,
    floor: WCAG.AAA_TEXT,
    use: 'kiosk body and headings',
  },
  {
    fg: 'drape-deep',
    bg: 'bone',
    ratio: 7.44,
    floor: WCAG.AAA_TEXT,
    use: 'kiosk secondary/muted text, links, focus ring',
  },
  {
    fg: 'marigold-ink',
    bg: 'bone',
    ratio: 7.31,
    floor: WCAG.AAA_TEXT,
    use: 'kiosk urgency wording, and the urgency chip border',
  },
  {
    fg: 'danger-ink',
    bg: 'bone',
    ratio: 7.15,
    floor: WCAG.AAA_TEXT,
    use: 'kiosk validation errors — never urgency',
  },
  {
    fg: 'bone',
    bg: 'drape-deep',
    ratio: 7.44,
    floor: WCAG.AAA_TEXT,
    use: 'kiosk primary button label',
  },
  {
    fg: 'fg-on-slate',
    bg: 'slate-deep',
    ratio: 13.79,
    floor: WCAG.AAA_TEXT,
    use: 'pitch body and headings',
  },
  {
    fg: 'fg-muted-slate',
    bg: 'slate-deep',
    ratio: 6.63,
    floor: WCAG.AA_TEXT,
    use: 'pitch captions ONLY. Below 7 by design; the one AA pair in the system, and no patient ever reads it. Illegal on slate-mid.',
  },
  {
    fg: 'marigold',
    bg: 'slate-deep',
    ratio: 7.44,
    floor: WCAG.AAA_TEXT,
    use: 'pitch urgency wording, on the deep ground only',
  },
]

/**
 * Pairs the token system needs that §5 does not cover — a raised pitch surface,
 * and text sitting on a marigold fill. Measured here, at the same floors.
 * These exist because extending §5 by eye would have shipped three failures.
 */
export const DERIVED_PAIRS: readonly ContrastPair[] = [
  {
    fg: 'fg-on-slate',
    bg: 'slate-mid',
    ratio: 8.38,
    floor: WCAG.AAA_TEXT,
    use: 'pitch card body text. §5 certifies fg-on-slate only against slate-deep; this is the raised surface.',
  },
  {
    fg: 'bone',
    bg: 'slate-mid',
    ratio: 9.15,
    floor: WCAG.AAA_TEXT,
    use: 'pitch card text where maximum contrast is wanted',
  },
  {
    fg: 'slate-mid',
    bg: 'bone',
    ratio: 9.15,
    floor: WCAG.AAA_TEXT,
    use: 'kiosk chart series 4',
  },
  {
    fg: 'ink',
    bg: 'marigold',
    ratio: 7.83,
    floor: WCAG.AAA_TEXT,
    use: 'KIOSK urgency chip label. This is why the chip label is ink: marigold-ink on marigold is 3.61 and fails.',
  },
  {
    fg: 'slate-deep',
    bg: 'marigold',
    ratio: 7.44,
    floor: WCAG.AAA_TEXT,
    use: 'PITCH urgency chip label',
  },
  {
    fg: 'bone',
    bg: 'danger-ink',
    ratio: 7.15,
    floor: WCAG.AAA_TEXT,
    use: 'destructive button label, both surfaces',
  },
  {
    fg: 'bone',
    bg: 'marigold-ink',
    ratio: 7.31,
    floor: WCAG.AAA_TEXT,
    use: 'kiosk urgency button label, when urgency needs to be a solid dark control',
  },
  {
    fg: 'bone',
    bg: 'slate-deep',
    ratio: 15.07,
    floor: WCAG.AAA_TEXT,
    use: 'pitch chart series 5',
  },
  {
    fg: 'drape-green',
    bg: 'bone',
    ratio: 3.74,
    floor: WCAG.NON_TEXT,
    use: 'kiosk borders, inputs, dividers, 3D materials. NON-TEXT ONLY — see BANNED_PAIRS.',
  },
  {
    fg: 'drape-green',
    bg: 'slate-deep',
    ratio: 4.03,
    floor: WCAG.NON_TEXT,
    use: 'pitch borders on the deep ground. NON-TEXT ONLY, and never on slate-mid.',
  },
]

export type BannedPair = {
  readonly fg: PrimitiveName
  readonly bg: PrimitiveName
  readonly ratio: number
  /** The pair must measure strictly BELOW this, or the ban is stale. */
  readonly below: number
  readonly why: string
}

/**
 * Combinations that must keep failing. Asserted as tests because a ban with no
 * test is a comment, and because if a future tweak to a primitive accidentally
 * lifted one of these above its threshold, the honest response is to re-derive
 * the system rather than to quietly gain a colour.
 */
export const BANNED_PAIRS: readonly BannedPair[] = [
  {
    fg: 'marigold',
    bg: 'bone',
    ratio: 2.03,
    below: WCAG.AA_TEXT,
    why: 'Marigold is a FILL on the kiosk, never text. This is the single easiest mistake to make in this palette.',
  },
  {
    fg: 'drape-green',
    bg: 'bone',
    ratio: 3.74,
    below: WCAG.AA_TEXT,
    why: 'The green is a boundary and a material. It is legal at 3:1 non-text and illegal as text.',
  },
  {
    fg: 'drape-green',
    bg: 'slate-mid',
    ratio: 2.45,
    below: WCAG.NON_TEXT,
    why: 'Fails even as a boundary. Never put the green on the pitch raised surface.',
  },
  {
    fg: 'marigold-ink',
    bg: 'marigold',
    ratio: 3.61,
    below: WCAG.AA_TEXT,
    why: 'Not in §5. The obvious "dark-on-its-own-light" pairing does not work here — the urgency chip label must be ink.',
  },
  {
    fg: 'fg-muted-slate',
    bg: 'slate-mid',
    ratio: 4.03,
    below: WCAG.AA_TEXT,
    why: 'Not in §5. The pitch muted colour is certified against the deep ground only; inside a card it must be promoted to card-foreground.',
  },
  {
    fg: 'marigold-ink',
    bg: 'slate-deep',
    ratio: 2.06,
    below: WCAG.NON_TEXT,
    why: 'marigold-ink is kiosk-only. On the pitch, urgency is marigold.',
  },
  {
    fg: 'danger-ink',
    bg: 'slate-deep',
    ratio: 2.11,
    below: WCAG.NON_TEXT,
    why: 'danger-ink is tuned for bone. On the pitch it must be a fill with a light label, never text.',
  },
  {
    fg: 'drape-deep',
    bg: 'slate-deep',
    ratio: 2.03,
    below: WCAG.NON_TEXT,
    why: 'drape-deep is kiosk-only. On the pitch the readable green is drape-green, and only as a boundary.',
  },
]

/**
 * Kiosk type scale, in px, mirroring the `--text-kiosk-*` tokens in globals.css.
 * Exported so the a11y test can assert the floor rather than trusting a comment.
 *
 * This column is the product: a 1080×1920 wall panel, read standing up.
 */
export const KIOSK_TYPE_PX = {
  meta: 20,
  body: 24,
  lead: 30,
  option: 34,
  question: 44,
  title: 56,
  display: 76,
} as const

export type KioskTypeToken = keyof typeof KIOSK_TYPE_PX

/**
 * The same scale, recalibrated for a viewport narrower than the panel.
 *
 * ── Why a second column and not a second design ──────────────────────────────
 * The panel scale is not wrong on a phone, it is simply too big for one: measured
 * at 375×812, a 56px `--text-kiosk-title` wraps a six-word Hindi heading onto three
 * lines and eats 23% of the viewport before the first question. Every kiosk utility
 * reads its value through `var()`, so re-declaring these seven names inside one media
 * query retunes the whole interface without a single breakpoint variant in markup.
 *
 * ── It compresses from the top, because the bottom has nowhere to go ─────────
 * `meta` is `KIOSK_MIN_FONT_PX` and stays there. So the range narrows rather than
 * sliding: 76→44 at the display end, 20→20 at the floor. The ratio between adjacent
 * steps shrinks with it, which is what a smaller viewport wants anyway — the panel
 * needs a 2.8× spread between body and display to be readable at arm's length, and a
 * phone held at 40cm does not.
 *
 * Gated against globals.css by `tests/unit/contrast.test.ts` exactly as the panel
 * column is, so neither can drift.
 */
export const KIOSK_TYPE_PX_COMPACT = {
  meta: 20,
  body: 22,
  lead: 26,
  option: 28,
  question: 32,
  title: 36,
  display: 44,
} as const satisfies Record<KioskTypeToken, number>

/**
 * The width below which `KIOSK_TYPE_PX_COMPACT` applies, as it is written in the
 * media query.
 *
 * 48rem is Tailwind's `md`, deliberately: a `md:` variant in markup and the media
 * query in globals.css must never disagree about which side of the line a viewport is
 * on, and the only way to guarantee that is to use the same number.
 */
export const KIOSK_COMPACT_BELOW = '48rem'

/**
 * The smallest type a patient is ever shown. WCAG sets no minimum font size, so
 * this is a product decision, not a standard: below this the kiosk is unusable
 * for the person most likely to be using it.
 *
 * It binds both columns above. A responsive pass that "just made everything a bit
 * smaller" is the most likely way this floor ever gets broken, which is why the
 * compact scale holds `meta` at exactly this value instead of scaling it too.
 */
export const KIOSK_MIN_FONT_PX = 20
