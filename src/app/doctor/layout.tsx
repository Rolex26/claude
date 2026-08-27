import type { Metadata } from 'next'

/**
 * The console's shell.
 *
 * Deliberately thin. The kiosk layout mounts a live region, a locale sync and the `main`
 * landmark because eight screens share them; the console's two pages each own their own
 * header and content, so the only things that belong here are the landmark and the
 * metadata defaults.
 *
 * `robots: noindex` is set here as well as on each page. Not redundant — a page added later
 * inherits it, and the failure mode being guarded against is a demo deployment on a public
 * URL putting a hospital's queue in a search index because somebody forgot one file.
 */
export const metadata: Metadata = {
  title: 'MediKiosk',
  robots: { index: false, follow: false },
}

export default function DoctorLayout({ children }: LayoutProps<'/doctor'>) {
  return (
    <main id="main" className="min-h-svh bg-background text-foreground">
      {children}
    </main>
  )
}
