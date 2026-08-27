/**
 * Teaching `tailwind-merge` this project's theme.
 *
 * ── The bug this file exists to fix ──────────────────────────────────────────
 * `cn()` is `twMerge(clsx(...))`, and `twMerge` decides which of two classes wins by
 * looking up the class name in a table of Tailwind's DEFAULT theme. Our theme is not
 * the default one. `text-kiosk-option` is a font size here, but to an unconfigured
 * `twMerge` it is an unrecognised word after `text-`, which is exactly the shape of a
 * theme colour — so it is filed under `text-color` and it deletes any real colour in
 * the same call.
 *
 * That is not a hypothetical. `KioskButton` composes
 *
 *     VARIANT.primary = 'bg-(--btn-primary-bg) text-(--btn-primary-fg) …'
 *     SIZE.large      = 'min-h-touch-lg px-12 text-kiosk-option'
 *
 * and shipped without `text-(--btn-primary-fg)` ever reaching the DOM. The primary
 * button — the one thing to press on the welcome screen — rendered near-black ink on
 * deep green, because the foreground silently fell back to the inherited body colour.
 * Nothing catches this: the class is spelled correctly, Tailwind generates it, `tsc`
 * and ESLint see a string, and the contrast gate in `tests/unit/contrast.test.ts`
 * checks the token PAIR that the component intended, not the pair the browser got.
 * The only way to see it was to read a computed style in a real browser.
 *
 * The same fault dropped `focus-visible:ring-offset-(length:--focus-ring-offset)`
 * from every kiosk button: `twMerge` 3.6 recognises `ring-offset-[3px]` as a width
 * but not the `(length:--var)` shorthand, so the following `ring-offset-background`
 * looked like a conflict and won.
 *
 * ── Why configure rather than avoid ─────────────────────────────────────────
 * The alternative is to stop passing both a size and a colour through one `cn()`,
 * which means either dropping `cn` (and with it a caller's ability to override a
 * variant through `className`) or hand-ordering class strings so no two ever collide.
 * Both put the burden on every future component. This puts it in one list, and the
 * test beside it fails when the list falls behind `globals.css`.
 *
 * ── What has to be in the list ──────────────────────────────────────────────
 * Every custom name in a `@theme` scale that `twMerge` could mistake for a colour or
 * for nothing: the two type scales, the touch/gutter spacing, the drape shadows, the
 * drape easings and the heading family. Colour names do NOT need registering —
 * `twMerge`'s colour groups accept any word, which is the whole reason a font size
 * gets swallowed by one.
 */

import { extendTailwindMerge } from 'tailwind-merge'

import { KIOSK_TYPE_PX } from './tokens'

/**
 * Derived from `KIOSK_TYPE_PX` rather than typed out again, so a new kiosk size
 * cannot be added to the type scale and forgotten here. `KIOSK_TYPE_PX` is already
 * gated against `globals.css` by the contrast test.
 */
const KIOSK_TEXT = Object.keys(KIOSK_TYPE_PX).map((name) => `kiosk-${name}`)

/**
 * The pitch scale has no px mirror to derive from — nothing asserts a minimum font
 * size for a deck read sitting down — so it is spelled out, and the drift test below
 * `globals.css` is what keeps it honest.
 */
const PITCH_TEXT = ['pitch-caption', 'pitch-body', 'pitch-lead', 'pitch-h3', 'pitch-h2', 'pitch-h1']

export const THEME_SCALES = {
  text: [...KIOSK_TEXT, ...PITCH_TEXT],
  spacing: ['touch-min', 'touch', 'touch-lg', 'gutter', 'gutter-lg'],
  shadow: ['drape-sm', 'drape', 'drape-lg'],
  ease: ['drape', 'drape-in'],
  /**
   * `sans` and `mono` are Tailwind's own names and re-registering them changes
   * nothing. They are listed anyway so the drift test can demand that every
   * `--font-*` in `globals.css` appears here — a gate with an exception list is a
   * gate somebody adds an exception to.
   */
  font: ['heading', 'sans', 'mono'],
} as const

/**
 * `ring-offset-(length:--x)` is a width, not a colour.
 *
 * Narrow on purpose: only the explicit `length:` hint qualifies. An unhinted
 * `ring-offset-(--x)` genuinely is ambiguous — it could be either — and quietly
 * claiming it as a width here would trade one silent misclassification for another.
 */
const isArbitraryLengthVariable = (value: string): boolean => /^\(length:--[\w-]+\)$/.test(value)

export const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: THEME_SCALES.text,
      spacing: THEME_SCALES.spacing,
      shadow: THEME_SCALES.shadow,
      ease: THEME_SCALES.ease,
      font: THEME_SCALES.font,
    },
    classGroups: {
      'ring-offset-w': [{ 'ring-offset': [isArbitraryLengthVariable] }],
    },
  },
})
