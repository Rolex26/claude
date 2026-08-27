/**
 * The colours a scene is allowed to be.
 *
 * ── Why this file exists at all ──────────────────────────────────────────────
 * WebGL cannot read a CSS custom property. `THREE.Color` accepts hex, rgb(), hsl() and
 * the named colours; it does not accept `oklch()`, which is what every token in
 * `globals.css` is written in. So a scene either resolves tokens at runtime through
 * `getComputedStyle` — a layout read per material, on a panel we are trying to keep at
 * 60fps — or the values are stated once, here, in a form Three understands.
 *
 * This is the second option, and it is the same deliberate-duplication trade the keypad
 * makes with the access-code alphabet: state it twice, then write the test that fails
 * when the two drift. `tests/unit/three-palette.test.ts` is that test. It reads the hex
 * out of each token's own comment in `globals.css` and asserts it matches the value
 * below, so a designer who re-measures a token breaks the build here rather than
 * shipping a scene that is quietly the old green.
 *
 * ── The §5 rule this file enforces in code ───────────────────────────────────
 * Marigold is reserved for clinical urgency. Nothing decorative is ever marigold, so
 * that a doctor glancing at a panel across a corridor can trust the colour means one
 * thing. A decorative background scene is the single most likely place for that rule to
 * erode — a warm rim light is a very natural thing for someone to reach for — and the
 * erosion would be invisible in review because it would look good.
 *
 * So marigold is not in this module. It is not exported, not imported, and
 * `FORBIDDEN_IN_SCENES` names it explicitly so the test can assert that no value in
 * `SCENE_PALETTE` is within a visible distance of it. A scene physically cannot reach
 * the colour: to use it, somebody would have to type the hex in, and the test computes
 * distance rather than comparing strings so typing a near-miss fails too.
 *
 * ── Why hue is the only axis the scenes vary ─────────────────────────────────
 * All eight scenes are drawn from four greens and four slates. They differ in geometry
 * and in motion, not in palette. A waiting room panel that changed colour scheme every
 * screen would read as eight different products, and the patient — who has been told
 * once, on the welcome screen, that this is not a diagnosis — needs the frame around
 * that promise to stay still.
 */

/**
 * Hex forms of the tier-1 primitives, copied from the comment beside each token.
 *
 * `as const` so the test can iterate the exact set, and so a typo in a key is a type
 * error at the call site rather than an `undefined` that Three silently renders black.
 */
export const SCENE_PALETTE = {
  slateDeep: '#12202f',
  slateMid: '#324457',
  bone: '#f7f5ef',
  ink: '#141b24',
  drapeGreen: '#2b8c77',
  drapeDeep: '#005b4b',
} as const

export type ScenePaletteKey = keyof typeof SCENE_PALETTE

/**
 * The CSS custom property each entry above was copied from.
 *
 * Kept as data rather than as a comment so the test can walk it. The test resolves each
 * name in `globals.css`, pulls the hex out of the trailing comment, and compares.
 */
export const SCENE_PALETTE_TOKENS: Readonly<Record<ScenePaletteKey, string>> = {
  slateDeep: '--mk-slate-deep',
  slateMid: '--mk-slate-mid',
  bone: '--mk-bone',
  ink: '--mk-ink',
  drapeGreen: '--mk-drape-green',
  drapeDeep: '--mk-drape-deep',
}

/**
 * Colours a decorative scene may never use, and why.
 *
 * Both marigolds, because §5 reserves the warm colour for clinical urgency, and the
 * danger red, because a background that drifts toward red is a scene making a claim
 * about the patient's answers. `tests/unit/three-palette.test.ts` measures every scene
 * colour against every entry here.
 */
export const FORBIDDEN_IN_SCENES: Readonly<Record<string, string>> = {
  '--mk-marigold': '#ef9d00',
  '--mk-marigold-ink': '#764500',
  '--mk-danger-ink': '#a21921',
}

/**
 * The ground colour behind a scene, per theme.
 *
 * A scene never paints its own background — `Stage` leaves the canvas transparent and
 * the page's `--background` shows through, so the two can never disagree. These values
 * exist for the one thing that does need a ground: fog, which has to match whatever is
 * behind it or the geometry appears to fade into a colour that is not there.
 */
export const SCENE_FOG = {
  kiosk: SCENE_PALETTE.bone,
  pitch: SCENE_PALETTE.slateDeep,
} as const

export type SceneTheme = keyof typeof SCENE_FOG
