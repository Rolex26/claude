import type { Metadata, Viewport } from 'next'
import { cookies } from 'next/headers'
import './globals.css'
import { FONT_VARIABLES } from './fonts'
import { cn } from '@/lib/utils'
import { getLanguage, resolveLanguage } from '@/lib/i18n/languages'
import { PRIMITIVE_HEX } from '@/lib/design/tokens'

/**
 * The single root layout.
 *
 * Reading a cookie here opts the whole tree into dynamic rendering. That sounds
 * expensive and is in fact free: the nonce-based CSP in `src/proxy.ts` already
 * forces every response to be dynamic, so there is no static rendering left to
 * lose. Choosing between a per-request nonce and static rendering is a real
 * trade-off; §10 makes the call, and this follows it rather than fighting it.
 *
 * The locale cookie holds a two-letter language code and nothing else. It is not
 * a session, carries no identifier, and is readable by client script on purpose
 * so the service worker can pick the right offline page. Nothing about a patient
 * is in it. (§10: no token, ABHA number, name, health data or OTP in any client
 * store — that rule is about the session cookie in `lib/session`, and it is
 * absolute there.)
 */
export const LOCALE_COOKIE = 'mk_locale'

export const metadata: Metadata = {
  title: {
    default: 'MediKiosk',
    template: '%s · MediKiosk',
  },
  description:
    'Waiting-room case-taking for Ayush OPDs. The kiosk collects the history; the doctor decides.',
  applicationName: 'MediKiosk',
  // A kiosk is not a search result, and the doctor console must never be indexed.
  robots: { index: false, follow: false, nocache: true },
  formatDetection: {
    // Autolinking a phone number in a clinical note is a data-integrity bug.
    telephone: false,
    address: false,
    email: false,
    date: false,
  },
  // Set in Phase 5 alongside the service worker.
  manifest: '/manifest.webmanifest',
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  /**
   * Zoom is NOT locked. `maximum-scale=1` and `user-scalable=no` are the two
   * most common accessibility failures on kiosk builds, and the users of this
   * one are disproportionately people who need to zoom. WCAG 1.4.4.
   */
  userScalable: true,
  // The Android on-screen keyboard must shrink the layout, not cover the field.
  interactiveWidget: 'resizes-content',
  // Bone. The kiosk is the product, so the kiosk colour is the chrome colour.
  themeColor: PRIMITIVE_HEX.bone,
}

export default async function RootLayout({ children }: LayoutProps<'/'>) {
  const cookieStore = await cookies()
  const language = getLanguage(
    resolveLanguage(cookieStore.get(LOCALE_COOKIE)?.value),
  )

  return (
    <html
      lang={language.code}
      dir={language.dir}
      className={cn('font-sans', FONT_VARIABLES)}
    >
      <body className="min-h-dvh">
        {/*
          The skip link is the first focusable element in the document, because
          the doctor console is operated by keyboard between patients and the
          left rail is long. Visible only on focus, and when visible it uses
          primary-on-background, which is 7.44:1.
        */}
        <a
          href="#main"
          className="focusable-sr-only fixed start-4 top-4 z-50 rounded-lg bg-primary px-6 py-4 text-kiosk-body font-medium text-primary-foreground"
        >
          Skip to content
        </a>
        {children}
      </body>
    </html>
  )
}
