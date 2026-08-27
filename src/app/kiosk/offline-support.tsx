'use client'

import { useEffect } from 'react'

const SW_URL = '/sw.js'
// Narrowed from the origin root so the doctor console is never controlled — a
// clinician must see a network failure, not a page a worker assembled.
const SW_SCOPE = '/kiosk'

export const OfflineSupport = () => {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return

    // `next dev` reuses chunk URLs as the code behind them changes, so cache-first
    // on /_next/static/ would serve stale modules. Tear down any worker left by a
    // production build on the same origin.
    if (process.env.NODE_ENV === 'development') {
      void navigator.serviceWorker.getRegistrations().then((registrations) => {
        for (const registration of registrations) void registration.unregister()
      })
      return
    }

    navigator.serviceWorker
      .register(SW_URL, { scope: SW_SCOPE, updateViaCache: 'none' })
      .catch((error: unknown) => {
        console.error('Service worker registration failed; offline support is off.', error)
      })
  }, [])

  return null
}
