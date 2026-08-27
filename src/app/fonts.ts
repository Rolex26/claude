import {
  Anek_Devanagari,
  Anek_Latin,
  IBM_Plex_Mono,
  IBM_Plex_Sans,
  IBM_Plex_Sans_Devanagari,
  Noto_Sans_Bengali,
  Noto_Sans_Tamil,
  Noto_Sans_Telugu,
} from 'next/font/google'

/**
 * Type loading.
 *
 * `next/font/google` downloads each family at BUILD time and self-hosts the
 * result, so there is no request to Google from the kiosk and no third-party
 * font before consent (§10). The cost is that `next build` needs network access.
 * For an air-gapped on-prem install that is a real problem, and the fix is
 * `next/font/local` with the .woff2 files committed — see the note in README.
 * [CHECK] Confirm with the deploying hospital whether their build host has
 * outbound network. If not, this file changes, nothing else does.
 *
 * ── Why eight families ──────────────────────────────────────────────────────
 * Anek is the display face: it carries a `wdth` axis, which is the only honest
 * way to fit a Devanagari question and its English gloss into one fixed kiosk
 * column without dropping the type size. IBM Plex is the body and data face.
 * The three Noto faces exist because Bengali, Tamil and Telugu are shipped
 * languages and a missing glyph is not a degraded kiosk, it is a broken one.
 *
 * ── Why only two are preloaded ──────────────────────────────────────────────
 * Preloading eight families means eight blocking requests before first paint.
 * Only the Latin faces are preloaded; the rest are fetched on demand with
 * `display: 'swap'`. On a kiosk served from the hospital LAN the swap is
 * imperceptible, and the language picker is on screen for several seconds
 * before any script-specific text matters.
 */

/** Display / headings, Latin. The one face on the critical path. */
const anekLatin = Anek_Latin({
  subsets: ['latin'],
  weight: 'variable',
  axes: ['wdth'],
  display: 'swap',
  variable: '--font-anek-latin',
  preload: true,
})

/** Display / headings, Devanagari — Hindi and Marathi. */
const anekDevanagari = Anek_Devanagari({
  subsets: ['devanagari'],
  weight: 'variable',
  axes: ['wdth'],
  display: 'swap',
  variable: '--font-anek-deva',
  preload: false,
})

/** Body and data, Latin. The other face on the critical path. */
const plexLatin = IBM_Plex_Sans({
  subsets: ['latin'],
  weight: 'variable',
  axes: ['wdth'],
  display: 'swap',
  variable: '--font-plex-latin',
  preload: true,
})

/**
 * Body and data, Devanagari. This family has NO variable axis on Google Fonts,
 * so the weights used by the type scale are listed explicitly: 400 body,
 * 500 meta/option, 600 question/title, 700 display.
 */
const plexDevanagari = IBM_Plex_Sans_Devanagari({
  subsets: ['devanagari'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-plex-deva',
  preload: false,
})

/**
 * Monospace, for the things that must be read one character at a time:
 * NAMASTE and ICD-11 codes, ABHA addresses, queue tokens, audio timestamps.
 * Also not variable — two weights is enough for tabular data.
 */
const plexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  display: 'swap',
  variable: '--font-plex-mono',
  preload: false,
})

const notoBengali = Noto_Sans_Bengali({
  subsets: ['bengali'],
  weight: 'variable',
  display: 'swap',
  variable: '--font-noto-beng',
  preload: false,
})

const notoTamil = Noto_Sans_Tamil({
  subsets: ['tamil'],
  weight: 'variable',
  display: 'swap',
  variable: '--font-noto-taml',
  preload: false,
})

const notoTelugu = Noto_Sans_Telugu({
  subsets: ['telugu'],
  weight: 'variable',
  display: 'swap',
  variable: '--font-noto-telu',
  preload: false,
})

/**
 * All eight CSS variables, as one class string for `<html>`.
 *
 * Every one of these must be defined for the `--font-sans` and `--font-heading`
 * stacks in globals.css to be valid CSS — a `var()` pointing at an undefined
 * property invalidates the whole `font-family` declaration, which would silently
 * fall back to the browser default. That is why they are wired as a set.
 */
export const FONT_VARIABLES = [
  anekLatin.variable,
  anekDevanagari.variable,
  plexLatin.variable,
  plexDevanagari.variable,
  plexMono.variable,
  notoBengali.variable,
  notoTamil.variable,
  notoTelugu.variable,
].join(' ')
