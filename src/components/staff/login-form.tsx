'use client'

/**
 * The staff sign-in form.
 *
 * ── `next` is revalidated here, not trusted ──────────────────────────────────
 * The proxy puts the attempted path in `?next=`, so the value arriving at this component
 * came through the address bar and must be treated as attacker-controlled. An open
 * redirector on a login page is the classic phishing primitive: a link to
 * `…/login?next=https://evil.example` that shows a real hospital login form and then hands
 * the browser to somebody else. `safeNext` below is what stops that, and it allows exactly
 * the two prefixes the console lives under rather than trying to spot bad values.
 *
 * ── The password never leaves this component ─────────────────────────────────
 * No state lifted to a parent, no `sessionStorage`, no value in a URL (§2, §10). The
 * uncontrolled inputs are read from `FormData` on submit and the request body is the only
 * place either field exists. `autoComplete` is on: a hospital using a password manager is
 * strictly better than a hospital sharing one password, and `current-password` is what
 * tells the manager to offer to fill it.
 *
 * ── One message for four failures ───────────────────────────────────────────
 * The route deliberately returns the same `UNAUTHENTICATED` for unknown username,
 * disabled account, no password set and wrong password. This renders whatever it is
 * handed and adds nothing, because a helpful "no such user" here would undo the
 * enumeration defence the route and repository were built to provide.
 */

import type { Route } from 'next'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'

import { Button } from '@/components/ui/button'
import { ApiError, api } from '@/store/client'

/**
 * The prefixes a post-login redirect may target.
 *
 * Mirrors `STAFF_PREFIXES` in `src/proxy.ts`. Duplicated rather than imported because
 * importing the proxy into a Client Component pulls the CSP builder and `node:crypto`
 * into the browser bundle. The cost of the duplication is that adding a third staff
 * prefix means editing two files; the alternative was worse.
 */
const ALLOWED_PREFIXES = ['/doctor', '/admin'] as const

const DEFAULT_NEXT = '/doctor'

/**
 * A staff path, in the vocabulary `typedRoutes` uses.
 *
 * `Route<'/doctor/${string}'>` resolves to every static route in the app plus the one
 * dynamic family a post-login redirect can legitimately land on — a chart. `/admin` and
 * `/doctor?mine=true` are already covered by the static half, and there are no `/admin/…`
 * sub-routes to cover.
 */
type StaffPath = Route<`/doctor/${string}`>

/**
 * A path from `?next=` that is safe to navigate to, or the queue.
 *
 * Rejects anything that is not a single-slash-rooted path under an allowed prefix.
 *
 * ── Which line is actually load-bearing ──────────────────────────────────────
 * The allowlist at the bottom is. `//evil.example/x` is rejected because it is not `/doctor`
 * and does not start with `/doctor/`, not because of the `//` test above it — verified by
 * deleting that test and watching `tests/unit/safe-next.test.ts` stay green. The `//` test
 * stays anyway, as a second gate that keeps working if somebody ever loosens the allowlist
 * to a bare `startsWith(prefix)`; it is cheap and it fails closed.
 *
 * The `${prefix}/` in the allowlist is the subtle one, and it IS load-bearing: without the
 * trailing slash, `/doctorate.evil.example` would match the `/doctor` prefix. There is a
 * test for exactly that string.
 *
 * ── The one cast, and why it is here rather than at the call site ─────────────
 * This function takes an arbitrary string off the query string and returns a route. No
 * type can express that, because the value is untrusted at compile time and trustworthy
 * only after these four checks run — which is the entire reason the function exists. So
 * the assertion belongs on this return statement and nowhere else: it is the line where
 * the runtime proof is complete. Pushing it out to `router.replace(x as Route)` would move
 * an unchecked cast next to a navigation, which is exactly the shape of the bug this
 * function prevents.
 *
 * `DEFAULT_NEXT` needs no cast — `/doctor` is a known static route, so the compiler checks
 * the fallback for us. If the queue page is ever renamed, the build breaks here.
 */
export const safeNext = (value: string | undefined): StaffPath => {
  if (value === undefined || value.length === 0) return DEFAULT_NEXT
  if (!value.startsWith('/') || value.startsWith('//')) return DEFAULT_NEXT
  if (value.includes('\\')) return DEFAULT_NEXT
  const path = value.split('?')[0]?.split('#')[0] ?? ''
  const allowed = ALLOWED_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  )
  return allowed ? (path as StaffPath) : DEFAULT_NEXT
}

export type LoginFormProps = {
  readonly next?: string
}

export const LoginForm = ({ next }: LoginFormProps) => {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [message, setMessage] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const destination = safeNext(next)

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting) return

    const form = new FormData(event.currentTarget)
    const username = String(form.get('username') ?? '')
    const password = String(form.get('password') ?? '')

    setMessage(null)
    setSubmitting(true)

    void (async () => {
      try {
        await api('/api/staff/login', {
          method: 'POST',
          body: { username, password },
        })
        /**
         * `refresh` before `replace`. The session cookie was set by the response we just
         * awaited, and without a refresh the router may serve the cached RSC payload for
         * `/doctor` that was rendered while nobody was signed in — which redirects
         * straight back to this page.
         *
         * `replace` rather than `push` so the browser's back button does not return to a
         * login form the user has already passed.
         */
        startTransition(() => {
          router.refresh()
          router.replace(destination)
        })
      } catch (error) {
        setSubmitting(false)
        setMessage(
          error instanceof ApiError
            ? error.message
            : 'something went wrong signing you in',
        )
      }
    })()
  }

  const busy = submitting || pending

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
      <div className="flex flex-col gap-2">
        <label htmlFor="username" className="text-sm font-medium">
          Username
        </label>
        <input
          id="username"
          name="username"
          type="text"
          required
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          disabled={busy}
          className="h-11 rounded-lg border border-input bg-card px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
        />
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="password" className="text-sm font-medium">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          required
          autoComplete="current-password"
          disabled={busy}
          className="h-11 rounded-lg border border-input bg-card px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
        />
      </div>

      {/*
        `role="alert"` and not `aria-live="polite"`: a failed sign-in is the one thing the
        person is waiting to hear about, and politeness here means a screen reader finishes
        reading the form before mentioning that the password was wrong.
      */}
      {message === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}

      <Button type="submit" size="lg" disabled={busy} className="h-11 text-base">
        {busy ? 'Signing in…' : 'Sign in'}
      </Button>
    </form>
  )
}
