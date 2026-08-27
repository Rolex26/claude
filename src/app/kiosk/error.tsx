'use client'

/**
 * The screen the patient sees when a screen crashes.
 *
 * Without this file a React render error on a wall panel is a blank white rectangle:
 * the boundary unwinds to the root, and a patient standing in front of a dead panel has
 * no reason to think the fault is the machine's rather than theirs. §11 asks for an
 * error boundary per route surface; this is the kiosk's.
 *
 * ── The error itself is not shown ───────────────────────────────────────────
 * `error.message` is a developer's sentence, in English, sometimes carrying a request
 * URL or a field name. A patient cannot act on it, and a waiting-room panel is a public
 * display. `error.digest` is not rendered either — it is a hash, it is already in the
 * server log where support looks for it, and putting it on screen invites the patient to
 * copy it down instead of speaking to the desk. `errors.generic` sends them to the desk,
 * which is the only action available to them.
 *
 * ── Two ways out, because retry alone can be a trap ────────────────────────
 * Next's `reset()` re-renders the same phase. That is the right first move — a failed
 * fetch during a render resolves on the second attempt — and the wrong only move, since
 * a screen that throws deterministically would throw again forever. So the quiet button
 * clears the store first and then resets the boundary, which lands on the attract screen.
 * Nothing the patient has already answered is lost by that: every answer was written to
 * the server as it was given, and staff can look the intake up.
 *
 * ── Why the language comes from the store ──────────────────────────────────
 * The store is where the patient's choice lives, so it is the only source that can be
 * right. It also means an error thrown before anything was chosen prints
 * `DEFAULT_LANGUAGE`, which is the house language of the deployment — the same fallback
 * the attract screen opens in. The residual risk is honest: if the store module itself
 * were what threw, this boundary would throw too. A zustand read cannot be made
 * conditional, and a hard-coded English error screen would be a worse trade for every
 * other failure.
 */

import { KioskButton } from '@/components/kiosk'
import { copy } from '@/content/ui'
import { useKiosk } from '@/store'

type KioskErrorProps = {
  readonly error: Error & { readonly digest?: string }
  readonly reset: () => void
}

export default function KioskError({ reset }: KioskErrorProps) {
  const locale = useKiosk((state) => state.locale)
  const clear = useKiosk((state) => state.reset)

  const common = copy('common', locale)
  const errors = copy('errors', locale)

  return (
    <div className="flex min-h-dvh flex-col justify-center bg-background px-gutter py-gutter-lg text-foreground">
      {/* Capped so a 1920px desktop shows a readable measure and buttons the width of
          a control rather than the width of a window. `max-w-3xl` and not the frame's
          `max-w-6xl` because this is two sentences and two buttons, not a screen. */}
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 md:gap-10">
        <h1 className="text-kiosk-title">{errors.generic}</h1>

        <p className="text-kiosk-lead text-muted-foreground">{common.helpDesk}</p>

        <div className="flex flex-col gap-4 md:gap-6">
          <KioskButton variant="primary" size="large" block onClick={reset}>
            {common.retry}
          </KioskButton>

          <KioskButton
            variant="quiet"
            block
            onClick={() => {
              clear()
              reset()
            }}
          >
            {errors.startAgain}
          </KioskButton>
        </div>
      </div>
    </div>
  )
}
