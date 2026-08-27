'use client'

/**
 * The erasure request form.
 *
 * ── This is the most destructive button in the product, and it is meant to be ─
 * §2's erasure promise is only real if somebody can actually execute it, so the console has
 * to offer it. Everything here is about making sure the person pressing it is erasing the
 * record they think they are:
 *
 *   the intake id      identifies the record
 *   the access code    proves they are holding the patient's slip, not guessing an id
 *   the word ERASE     stops a stray click from destroying a chart
 *
 * The route requires all three (`erasureSchema`) and compares the access code in constant
 * time. This form does not pre-fill any of them, and there is no "erase" link on a chart
 * page — an admin has to arrive here deliberately.
 *
 * ── What it does NOT claim ───────────────────────────────────────────────────
 * The POST returns 202, not 200. The worker does the deletion, and the audit row
 * (`intake.erased`) is written when the bytes are actually gone. So this form says the
 * request is queued and offers a check button, rather than announcing an erasure that has
 * not happened yet. An admin telling a patient "it is done" on the strength of a green tick
 * that only meant "accepted onto a queue" is the specific failure this avoids.
 *
 * ── The reason is stored as a length ─────────────────────────────────────────
 * Same as the summary reject note. The worker measures it; nothing keeps the text. Said on
 * screen, because an admin typing a patient's circumstances into a box deserves to know
 * where it goes.
 */

import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { ApiError, api } from '@/store/client'

type Queued = {
  readonly intakeId: string
  readonly erased: boolean
  readonly queued: boolean
  readonly erasedAtIso?: string | null
}

type Status = {
  readonly intakeId: string
  readonly status: string
  readonly erased: boolean
  readonly erasedAtIso: string | null
}

const CONFIRM_WORD = 'ERASE'

export const ErasureForm = () => {
  const [intakeId, setIntakeId] = useState('')
  const [accessCode, setAccessCode] = useState('')
  const [confirm, setConfirm] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [queued, setQueued] = useState<Queued | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  const armed = intakeId.trim().length > 0 && accessCode.trim().length > 0 && confirm === CONFIRM_WORD

  const submit = () => {
    setBusy(true)
    setFailed(null)
    setStatus(null)
    void (async () => {
      try {
        const result = await api<Queued>('/api/admin/erasure', {
          method: 'POST',
          body: {
            intakeId: intakeId.trim(),
            accessCode: accessCode.trim(),
            confirm: CONFIRM_WORD,
            reason: reason.length === 0 ? null : reason,
          },
        })
        setQueued(result)
        /**
         * The id survives so the check button has something to ask about; the code, the
         * confirmation and the reason are cleared. Leaving an armed form on screen after a
         * successful submit is how a second record gets erased by a double click.
         */
        setAccessCode('')
        setConfirm('')
        setReason('')
      } catch (error) {
        setFailed(error instanceof ApiError ? error.message : 'we could not queue that erasure')
      } finally {
        setBusy(false)
      }
    })()
  }

  const check = () => {
    setBusy(true)
    setFailed(null)
    void (async () => {
      try {
        const target = (queued?.intakeId ?? intakeId).trim()
        setStatus(
          await api<Status>(`/api/admin/erasure?intakeId=${encodeURIComponent(target)}`),
        )
      } catch (error) {
        setFailed(error instanceof ApiError ? error.message : 'we could not check that')
      } finally {
        setBusy(false)
      }
    })()
  }

  return (
    <section aria-labelledby="erasure-heading" className="rounded-lg border border-border bg-card">
      <div className="border-b border-border px-5 py-3">
        <h2 id="erasure-heading" className="text-base font-semibold">
          Erase a patient’s record
        </h2>
      </div>

      <div className="flex flex-col gap-4 px-5 py-5">
        <p className="text-sm text-muted-foreground">
          Deletes the answers, recordings, documents, draft and patient details for one
          intake. The proof of what they consented to survives, and it carries no personal
          data. This cannot be undone.
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Intake id</span>
            <input
              value={intakeId}
              onChange={(event) => {
                setIntakeId(event.target.value)
              }}
              autoComplete="off"
              spellCheck={false}
              className="rounded-lg border border-input bg-background px-3 py-2 font-mono text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Access code from their slip</span>
            <input
              value={accessCode}
              onChange={(event) => {
                setAccessCode(event.target.value)
              }}
              autoComplete="off"
              spellCheck={false}
              className="rounded-lg border border-input bg-background px-3 py-2 font-mono text-sm tracking-widest uppercase outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Why (optional)</span>
          <input
            value={reason}
            onChange={(event) => {
              setReason(event.target.value)
            }}
            className="rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <span className="text-xs text-muted-foreground">
            Only how long this is gets recorded, never what it says.
          </span>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">
            Type {CONFIRM_WORD} to confirm
          </span>
          <input
            value={confirm}
            onChange={(event) => {
              setConfirm(event.target.value)
            }}
            autoComplete="off"
            spellCheck={false}
            className="w-40 rounded-lg border border-input bg-background px-3 py-2 font-mono text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <Button variant="destructive" disabled={!armed || busy} onClick={submit}>
            {busy ? 'Working…' : 'Erase this record'}
          </Button>

          {queued === null && intakeId.trim().length === 0 ? null : (
            <Button variant="outline" disabled={busy} onClick={check}>
              Check whether it finished
            </Button>
          )}
        </div>

        {queued === null ? null : (
          <p role="status" className="text-sm">
            {queued.erased
              ? `Already erased${queued.erasedAtIso === undefined || queued.erasedAtIso === null ? '' : ` at ${new Date(queued.erasedAtIso).toLocaleString()}`}. Nothing further to do.`
              : 'Queued. The worker does the deletion — use the check button before telling the patient it is done.'}
          </p>
        )}

        {status === null ? null : (
          <p role="status" className="text-sm">
            {status.erased
              ? `Erased${status.erasedAtIso === null ? '' : ` at ${new Date(status.erasedAtIso).toLocaleString()}`}. The record is gone.`
              : `Not erased yet — the intake is still "${status.status}". The job may be waiting or retrying.`}
          </p>
        )}

        {failed === null ? null : (
          <p role="alert" className="text-sm text-destructive">
            {failed}
          </p>
        )}
      </div>
    </section>
  )
}
