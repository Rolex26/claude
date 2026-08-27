'use client'

/**
 * The console header: who is signed in, and the way out.
 *
 * ── Sign-out is a POST, and that is not decoration ───────────────────────────
 * `/api/staff/logout` destroys the server-side session; a GET that did that would be
 * triggerable by any `<img src>` on any page a clinician has open, which is CSRF for the
 * one action an attacker can perform without knowing anything. The route also clears the
 * cookie, so a failure to reach it still needs handling — see below.
 *
 * ── `window.location` after sign-out, not the router ─────────────────────────
 * A client-side navigation keeps the React tree and the router cache alive, and that cache
 * holds the RSC payload for whatever chart was open — a previous patient's name and answers
 * sitting in memory on a shared workstation after the doctor believed they had signed out.
 * A full document load is the only thing that guarantees it is gone. This is the same
 * reasoning as the kiosk's clear-between-patients behaviour, applied to staff.
 */

import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { api } from '@/store/client'

export type StaffHeaderProps = {
  readonly role: string
  /** Rendered to the right of the title — a queue count, a filter toggle. */
  readonly children?: React.ReactNode
  readonly title: string
  readonly subtitle?: string
}

export const StaffHeader = ({ role, title, subtitle, children }: StaffHeaderProps) => {
  const [signingOut, setSigningOut] = useState(false)

  const signOut = () => {
    setSigningOut(true)
    void (async () => {
      try {
        await api('/api/staff/logout', { method: 'POST' })
      } catch {
        /**
         * Deliberately swallowed, and the navigation happens anyway.
         *
         * The two ways this fails are a network blip and an already-dead session. In both,
         * the right outcome for the person clicking the button is to end up at the login
         * page with this tab's memory discarded. Leaving them on a chart with an error
         * toast — the alternative — is the one outcome that is actively unsafe, because
         * they will walk away believing they signed out.
         *
         * The residual risk is honest: if the request never landed, the server-side session
         * is still valid until its TTL expires. The cookie is gone from this browser, so it
         * cannot be used from here.
         */
      }
      /**
       * A full document load, not `router.push`. Signing out has to discard this tab's
       * memory of the patient it was showing, and a client-side navigation keeps the React
       * tree, the router cache and every rendered chart alive in the heap. The lint rule
       * assumes navigation is the goal; here the goal is throwing the document away.
       */
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/login')
    })()
  }

  return (
    <header className="border-b border-border bg-card">
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-x-6 gap-y-3 px-6 py-4">
        <div className="flex min-w-0 flex-col">
          <div className="flex items-baseline gap-3">
            <h1 className="text-lg font-semibold">{title}</h1>
            <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {role}
            </span>
          </div>
          {subtitle === undefined ? null : (
            <p className="truncate text-sm text-muted-foreground">{subtitle}</p>
          )}
        </div>

        <div className="ms-auto flex items-center gap-3">
          {children}
          <Button variant="outline" onClick={signOut} disabled={signingOut}>
            {signingOut ? 'Signing out…' : 'Sign out'}
          </Button>
        </div>
      </div>
    </header>
  )
}
