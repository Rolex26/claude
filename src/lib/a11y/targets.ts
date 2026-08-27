/**
 * Touch target sizes, as numbers a test can assert.
 *
 * The values live in `globals.css` as `--spacing-touch*`; this file is where they
 * are justified and where `tests/unit/a11y.test.ts` reads them from, so a
 * well-meaning "tighten up the buttons" commit fails CI instead of shipping a
 * 44px control to a wet fingertip.
 *
 * ── What the standard actually says ─────────────────────────────────────────
 * WCAG 2.2 has two target-size criteria and they are often quoted as one:
 *
 *   2.5.8 Target Size (Minimum), AA   24×24 CSS px
 *   2.5.5 Target Size (Enhanced), AAA 44×44 CSS px
 *
 * Both are floors for a handheld device held at a comfortable distance. Neither was
 * written for a wall-mounted panel operated standing up, at arm's length, by
 * somebody holding a bag and a prescription slip.
 *
 * [CHECK] 88px is the AAA figure doubled. That is a judgement, not a citation —
 * there is no standard that asks for 88, and no published study we are relying on.
 * It is recorded as a decision so that a reviewer can disagree with it, rather than
 * appearing in the CSS as a number that looks derived.
 */

/**
 * The two figures from the standard, so the derivation above is checkable rather than
 * only stated. `tests/unit/a11y.test.ts` asserts `TOUCH_PX.min` against these, which
 * means changing the floor to 80 fails a test that names the sentence it contradicts —
 * the number and the prose cannot drift apart in silence.
 */
export const WCAG_TARGET_PX = {
  /** 2.5.8 Target Size (Minimum), level AA. */
  minimumAA: 24,
  /** 2.5.5 Target Size (Enhanced), level AAA. */
  enhancedAAA: 44,
} as const

export const TOUCH_PX = {
  /**
   * The absolute floor for anything a patient may tap. Nothing in the kiosk is
   * smaller, including the language chips and the "go back" control.
   */
  min: 88,
  /** A standard kiosk control — the size a button is unless there is a reason. */
  standard: 112,
  /** A primary answer button. Larger because it is the one thing on the screen. */
  primary: 120,
  /**
   * The doctor console runs on a laptop with a trackpad and is operated by staff
   * between patients, so it uses the AAA figure rather than the kiosk floor. A
   * 112px row in a queue of thirty patients would mean scrolling to see four.
   */
  console: 44,
} as const

/** Minimum gap between two adjacent tappable things, so a near-miss hits nothing. */
export const TOUCH_GAP_PX = 16

/**
 * The rem strings the CSS must contain, at the default 16px root.
 *
 * Kept as strings rather than computed, because the assertion is textual — the test
 * greps `globals.css` — and a computed `5.5rem` that formatted as `5.500rem` would
 * pass the arithmetic and fail the file.
 */
export const TOUCH_REM = {
  min: '5.5rem',
  standard: '7rem',
  primary: '7.5rem',
} as const satisfies Record<'min' | 'standard' | 'primary', string>
