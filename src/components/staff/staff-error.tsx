'use client'

/**
 * The console's error boundary body, shared by `/login`, `/doctor` and `/admin`.
 *
 * ── A clinician gets the error text; a patient does not ──────────────────────
 * The kiosk boundary deliberately hides `error.message` — a waiting-room panel is a public
 * display and a patient cannot act on a developer's sentence. This audience is the
 * opposite: the person reading it can retry, can telephone IT, and can say "the summary
 * endpoint returned ADAPTER_UNAVAILABLE" instead of "it broke". So the message and the
 * digest are both shown.
 *
 * That is a considered exception, not an oversight, and it has one hard limit: an
 * `ApiError` message from our own routes is written for a human and carries no PHI by
 * §2, and a React render error carries a component stack. Neither includes patient data,
 * because no route puts patient data in an error message. If one ever does, this is a
 * place it would surface — which is a reason to keep it out of error messages, not a
 * reason to blank the screen here.
 */

import { Button } from '@/components/ui/button'

export type StaffErrorProps = {
  readonly error: Error & { readonly digest?: string }
  readonly reset: () => void
  /** What failed, in the clinician's terms — "the queue", "this chart". */
  readonly what: string
}

export const StaffError = ({ error, reset, what }: StaffErrorProps) => (
  <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-6 py-16">
    <h1 className="text-xl font-semibold">We could not load {what}</h1>

    <p className="text-sm text-muted-foreground">
      Nothing the patient entered is affected — every answer was saved as it was given.
    </p>

    <div className="rounded-lg border border-border bg-card p-4">
      <p className="font-mono text-sm break-words">{error.message}</p>
      {error.digest === undefined ? null : (
        <p className="mt-2 font-mono text-xs text-muted-foreground">
          reference {error.digest}
        </p>
      )}
    </div>

    <div className="flex gap-3">
      <Button size="lg" onClick={reset}>
        Try again
      </Button>
      {/*
        A plain anchor and not `<Link>`. If the router itself is what failed, a client-side
        navigation fails the same way; a full document load is the escape hatch that does
        not depend on the thing that is broken.

        `no-html-link-for-pages` is suppressed rather than satisfied for exactly that reason:
        the rule is asking us to use the mechanism this button exists to bypass.
      */}
      <Button size="lg" variant="outline" asChild>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/doctor">Back to the queue</a>
      </Button>
    </div>
  </div>
)
