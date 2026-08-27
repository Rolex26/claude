/**
 * The still image behind every scene, drawn as SVG rather than shipped as a file.
 *
 * ── Why there are no files in `public/posters/` ──────────────────────────────
 * A poster is normally a PNG or a JPEG. Eight of them, at the size a 1080×1920 panel
 * wants, is roughly two megabytes of binary that has to be committed, fetched, cached and
 * invalidated — and every one of those is a way for the fallback to fail. The fallback is
 * the thing that runs when something else has already failed. It cannot depend on a
 * network request completing, a cache being warm, or a service worker having installed.
 *
 * So each fallback is a handful of SVG shapes inlined in the React tree. It renders in the
 * same commit as the text around it, at any resolution, with no request, offline, in the
 * first paint, before hydration, under a CSP that allows no external images. There is no
 * loading state because there is nothing to load.
 *
 * ── They are `currentColor` and token-driven, never hardcoded ───────────────
 * The three colours here come through CSS custom properties, so the fallback is correct in
 * both themes without a second set of assets — which a PNG could not do without shipping
 * sixteen files instead of eight. `--drape` and `--ground` are the same primitives the
 * WebGL palette copies, so a still and its scene are the same colours by construction.
 *
 * ── §5: nothing here is marigold ────────────────────────────────────────────
 * Same rule as `palette.ts`, same reason. These use `--mk-drape-green`, `--mk-drape-deep`
 * and the slates, and `tests/unit/three-palette.test.ts` scans this file's source for any
 * hex or token that resolves to the warm colour.
 *
 * ── They are hidden from assistive technology ────────────────────────────────
 * `aria-hidden` and no `<title>`, on every one. A decorative background has nothing to say
 * to somebody using a screen reader, and "abstract green curves" read aloud before the
 * consent question is noise placed in front of the one thing on the screen that matters.
 * The `<svg>` also carries `focusable="false"`, which is not redundant: IE-era SVG
 * behaviour survives in some embedded WebViews and a focusable background would put an
 * invisible stop in the tab order of a form.
 */

import { cn } from '@/lib/utils'

/**
 * Shared frame. Absolute inside `Stage`'s relative container, behind the content, and
 * unable to receive a touch — the last one is the important one on a kiosk, where an
 * element covering the screen that swallows a tap is indistinguishable from a frozen panel.
 */
const FRAME =
  'pointer-events-none absolute inset-0 h-full w-full select-none [--drape:var(--mk-drape-green)] [--drape-deep:var(--mk-drape-deep)]'

export type SceneFallbackProps = {
  readonly className?: string | undefined
}

type StillProps = SceneFallbackProps & {
  readonly children: React.ReactNode
}

/**
 * The wrapper every still shares.
 *
 * `preserveAspectRatio="xMidYMid slice"` makes the artwork behave like `object-fit: cover`
 * — it fills a 375×812 phone and a 1080×1920 panel and a 1280×800 laptop from one 100×100
 * viewBox, cropping rather than letterboxing. Without `slice` the shapes would letterbox
 * and leave hard bands of background at the edges on every aspect ratio but one.
 */
const Still = ({ children, className }: StillProps) => (
  <svg
    aria-hidden="true"
    focusable="false"
    viewBox="0 0 100 100"
    preserveAspectRatio="xMidYMid slice"
    className={cn(FRAME, className)}
  >
    {children}
  </svg>
)

/**
 * Welcome — a horizon. Wide, level, low: the visual claim is "you have arrived somewhere
 * calm", made with two shapes so it costs nothing.
 */
export const WelcomeStill = ({ className }: SceneFallbackProps) => (
  <Still className={className}>
    <circle cx="50" cy="104" r="46" fill="var(--drape)" opacity="0.14" />
    <circle cx="50" cy="110" r="34" fill="var(--drape-deep)" opacity="0.1" />
  </Still>
)

/**
 * Resume — an arc returning to where it started. The one screen reached only by somebody
 * who has already been interrupted once, so the shape closes rather than opens.
 */
export const ResumeStill = ({ className }: SceneFallbackProps) => (
  <Still className={className}>
    <circle
      cx="50"
      cy="52"
      r="38"
      fill="none"
      stroke="var(--drape)"
      strokeWidth="0.8"
      strokeDasharray="150 90"
      opacity="0.2"
    />
    <circle cx="50" cy="52" r="24" fill="var(--drape-deep)" opacity="0.07" />
  </Still>
)

/**
 * Consent — two separated fields. Nothing overlaps, because the screen's whole subject is
 * that the patient chooses what crosses which boundary, and a background of interlocking
 * shapes would argue the opposite while they read it.
 */
export const ConsentStill = ({ className }: SceneFallbackProps) => (
  <Still className={className}>
    <rect x="-10" y="8" width="54" height="84" rx="6" fill="var(--drape)" opacity="0.08" />
    <rect x="58" y="8" width="54" height="84" rx="6" fill="var(--drape-deep)" opacity="0.08" />
  </Still>
)

/**
 * Identity — a single centred form, held. One shape because one person.
 */
export const IdentityStill = ({ className }: SceneFallbackProps) => (
  <Still className={className}>
    <ellipse cx="50" cy="46" rx="30" ry="38" fill="var(--drape)" opacity="0.1" />
    <ellipse cx="50" cy="46" rx="16" ry="22" fill="var(--drape-deep)" opacity="0.08" />
  </Still>
)

/**
 * Interview — a rising sequence. The only still with a direction, because it is the only
 * screen the patient is part-way through, and the shapes read as progress without printing
 * a number the interview screen has not committed to.
 */
export const InterviewStill = ({ className }: SceneFallbackProps) => (
  <Still className={className}>
    <rect x="4" y="66" width="14" height="40" rx="3" fill="var(--drape)" opacity="0.1" />
    <rect x="24" y="56" width="14" height="50" rx="3" fill="var(--drape)" opacity="0.12" />
    <rect x="44" y="44" width="14" height="62" rx="3" fill="var(--drape-deep)" opacity="0.1" />
    <rect x="64" y="58" width="14" height="48" rx="3" fill="var(--drape)" opacity="0.08" />
    <rect x="84" y="70" width="14" height="36" rx="3" fill="var(--drape)" opacity="0.07" />
  </Still>
)

/**
 * Documents — overlapping sheets, offset. The one still where shapes are allowed to stack,
 * because stacking is literally the subject.
 */
export const DocumentsStill = ({ className }: SceneFallbackProps) => (
  <Still className={className}>
    <rect
      x="18"
      y="18"
      width="52"
      height="68"
      rx="4"
      fill="var(--drape)"
      opacity="0.09"
      transform="rotate(-8 44 52)"
    />
    <rect
      x="30"
      y="24"
      width="52"
      height="68"
      rx="4"
      fill="var(--drape-deep)"
      opacity="0.08"
      transform="rotate(6 56 58)"
    />
  </Still>
)

/**
 * Review — a settled grid. Even, quiet, nothing moving: the patient is checking their own
 * answers and the background's job is to get out of the way of reading.
 */
export const ReviewStill = ({ className }: SceneFallbackProps) => (
  <Still className={className}>
    <g fill="var(--drape)" opacity="0.07">
      <rect x="10" y="14" width="80" height="10" rx="2" />
      <rect x="10" y="32" width="80" height="10" rx="2" />
      <rect x="10" y="50" width="80" height="10" rx="2" />
      <rect x="10" y="68" width="80" height="10" rx="2" />
    </g>
    <rect x="10" y="86" width="44" height="10" rx="2" fill="var(--drape-deep)" opacity="0.08" />
  </Still>
)

/**
 * Done — an opening. The mirror of the welcome horizon, inverted: the shape that curved
 * away at the start curves toward the top here. It is the only still that reads as release,
 * and it is deliberately not a tick or a badge — the patient has finished answering, which
 * is not the same as having been told anything about their health (§5).
 */
export const DoneStill = ({ className }: SceneFallbackProps) => (
  <Still className={className}>
    <circle cx="50" cy="-6" r="44" fill="var(--drape)" opacity="0.12" />
    <circle cx="50" cy="-14" r="30" fill="var(--drape-deep)" opacity="0.1" />
  </Still>
)
