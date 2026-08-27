import type { MetadataRoute } from 'next'

import { PRIMITIVE_HEX } from '@/lib/design/tokens'

/**
 * The web app manifest, served at `/manifest.webmanifest`.
 *
 * A `.ts` manifest rather than a static `public/manifest.webmanifest` for one
 * reason: the colours below must be the SAME values the chrome renders, and the
 * only source of truth for those is `PRIMITIVE_HEX`. A hand-copied hex in a JSON
 * file is a hex that drifts the first time a primitive is re-measured. This file
 * imports the constant, so `<meta name="theme-color">` (set in layout.tsx from
 * the same source) and the installed-app theme cannot disagree.
 *
 * `layout.tsx` already points `metadata.manifest` at `/manifest.webmanifest`,
 * which is the path Next serves this from.
 *
 * ── display: standalone, not fullscreen ──────────────────────────────────────
 * The kiosk is a fixed panel and fullscreen is tempting, but fullscreen hides the
 * OS status bar, and on the Android tablets these run on the status bar is where
 * a staff member sees battery and wifi before the clinic opens. standalone drops
 * the browser chrome without hiding the system row.
 *
 * ── No `orientation` lock ─────────────────────────────────────────────────────
 * The panel is mounted portrait and the OS enforces that at the hardware level;
 * a software lock here would only fight a doctor who rotates a loaner tablet, and
 * §5's zoom rule (never trap the user's viewport) is the same instinct.
 *
 * ── purpose: 'any' and 'maskable' are SEPARATE entries ────────────────────────
 * One icon marked `"purpose": "any maskable"` is the common bug: a launcher that
 * wants a maskable icon crops the `any` art and cuts the glyph's edges. The
 * generator emits a full-bleed maskable variant precisely so it can be listed on
 * its own line here. See scripts/generate-icons.mjs.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'MediKiosk',
    short_name: 'MediKiosk',
    description:
      'Waiting-room case-taking for Ayush OPDs. The kiosk collects the history; the doctor decides.',

    // Where an installed launch lands. The kiosk chooses its language on the
    // first screen, so the root is correct for both the panel and a doctor who
    // installs the console.
    start_url: '/',
    scope: '/',
    id: '/',

    display: 'standalone',
    background_color: PRIMITIVE_HEX.bone,
    theme_color: PRIMITIVE_HEX.bone,

    // Never offered to an app store, and it must not suggest a native app the
    // hospital does not have. Both false by omission is the default; stating the
    // first is documentation.
    prefer_related_applications: false,

    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: '/icons/icon-maskable-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  }
}
