import type { Metadata } from 'next'

/**
 * The admin shell.
 *
 * Identical in shape to the doctor layout and deliberately not shared with it. The two
 * segments have different gates — `/admin` requires the admin role, `/doctor` does not — and
 * a common parent layout would be the wrong place to express that, because a layout cannot
 * stop a page from rendering. Keeping them apart means the gate stays in the page, where a
 * redirect actually works.
 */
export const metadata: Metadata = {
  title: 'Admin · MediKiosk',
  robots: { index: false, follow: false },
}

export default function AdminLayout({ children }: LayoutProps<'/admin'>) {
  return (
    <main id="main" className="min-h-svh bg-background text-foreground">
      {children}
    </main>
  )
}
