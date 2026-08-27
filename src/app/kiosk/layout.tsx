import type { Metadata } from 'next'

import { LiveRegion } from '@/lib/a11y'

import { LocaleSync } from './locale-sync'
import { OfflineSupport } from './offline-support'

/**
 * The wall panel's shell. Everything mounted here is mounted for the whole visit.
 *
 * ── Four things live above the flow ─────────────────────────────────────────
 * `<main id="main">` is the skip link's target — the link is the first focusable
 * element in the root layout and it has to land somewhere. `KioskScreen` renders a
 * plain `div`, so the landmark is owned here, once, rather than by eight screens that
 * would each have to remember to be a `main`.
 *
 * `<LiveRegion/>` has to exist in the DOM before anything is announced into it: a
 * region created and populated in the same tick is frequently not spoken at all. See
 * `lib/a11y/announce.tsx` — it says to mount it in the kiosk layout, and this is that.
 *
 * `<LocaleSync/>` corrects `<html lang>` after the patient picks a language.
 *
 * `<OfflineSupport/>` registers the service worker, scoped to `/kiosk` so the doctor
 * console is never controlled by it — which is why it is mounted here and not in the
 * root layout.
 *
 * ── No surface attribute ───────────────────────────────────────────────────
 * The kiosk surface is `:root` in `globals.css` — bone, ink, the 24px body floor. Only
 * the pitch site re-maps the tokens, via `[data-surface="pitch"]`. A decorative
 * `data-surface="kiosk"` here would match no selector and read like it did something.
 *
 * ── The title is the product name, in every language ───────────────────────
 * Metadata is resolved on the server, before the patient has chosen a language, so any
 * sentence here would be a sentence in the wrong language for most patients. "MediKiosk"
 * is a proper noun and identical in all six. The screens themselves carry the localized
 * headings, and each one is an `h1` — see `components/kiosk/screen.tsx` on why.
 */
export const metadata: Metadata = {
  title: { absolute: 'MediKiosk' },
}

export default function KioskLayout({ children }: LayoutProps<'/kiosk'>) {
  return (
    <main id="main">
      <LocaleSync />
      <OfflineSupport />
      <LiveRegion />
      {children}
    </main>
  )
}
