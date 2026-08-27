'use client'

/**
 * The draft, and the decision.
 *
 * ── This component is where §1's governing principle is either kept or broken ─
 * "The machine collects, the doctor decides." A draft summary is a suggestion with no
 * standing until a named clinician accepts it. So there is no auto-accept, no "looks good"
 * shortcut that skips the text, no pre-ticked box, and no path from a drafted summary to a
 * locked intake that does not pass through a human pressing a button on the words they are
 * about to own.
 *
 * Accepting sends `finalText` — always, and always the contents of the textarea rather than
 * the draft it started from. The route requires it (`acceptSummarySchema` refuses an accept
 * with no text) and the repository compares it to the draft to decide whether `edited` is
 * true. That comparison is the audit trail's only measure of how much the model was
 * trusted, and it only works if the client sends what is on the screen.
 *
 * ── Provenance is on the same screen as the text ─────────────────────────────
 * Which adapter drafted it, which model, whether it left the premises, how long it took.
 * §7's requirement is that a doctor can ask "where did this sentence come from" without
 * leaving the page. A `mock` adapter says so in plain words, because a demo that looks like
 * a real model is the specific dishonesty this project refuses.
 *
 * ── Rejecting takes a note, and the note is not stored ───────────────────────
 * The route audits the note's LENGTH, never its text, because the audit table is the one
 * place §2 keeps forever and a doctor's note about a patient's history does not belong
 * there. The field is offered anyway: writing down why a draft was wrong is how the drafting
 * prompt gets fixed, and the honest thing is to say on screen that only the length is kept.
 */

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { ApiError, api } from '@/store/client'

export type SummaryEditorProps = {
  readonly intakeId: string
  readonly status: string
  readonly draftText: string | null
  readonly finalText: string | null
  readonly adapter: string | null
  readonly model: string | null
  readonly leftPremises: boolean
  readonly draftDurationMs: number | null
  readonly edited: boolean
  readonly acceptedAtIso: string | null
  /** True once the intake is locked. The editor becomes a transcript of what was accepted. */
  readonly locked: boolean
}

const provenanceLine = (props: SummaryEditorProps): string => {
  if (props.adapter === null) return 'No draft has been produced for this intake.'
  const where = props.leftPremises
    ? 'sent off the premises to produce this'
    : 'produced on this hospital’s own hardware'
  const model = props.model === null ? '' : ` (${props.model})`
  const took =
    props.draftDurationMs === null ? '' : ` in ${(props.draftDurationMs / 1000).toFixed(1)}s`
  return `Drafted by ${props.adapter}${model}${took} — ${where}.`
}

export const SummaryEditor = (props: SummaryEditorProps) => {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  /**
   * The accepted text wins over the draft. Once an intake is locked this component is a
   * record of what a clinician signed off, and showing the draft they replaced would be
   * showing the wrong sentences under the word "accepted".
   */
  const starting = props.finalText ?? props.draftText ?? ''
  const [text, setText] = useState(starting)
  const [note, setNote] = useState('')
  const [rejecting, setRejecting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  const dirty = text !== starting
  const disabled = busy || pending

  const send = (body: Record<string, unknown>) => {
    setBusy(true)
    setFailed(null)
    void (async () => {
      try {
        await api(`/api/doctor/intakes/${props.intakeId}/summary`, { method: 'POST', body })
        startTransition(() => {
          router.refresh()
        })
        setRejecting(false)
      } catch (error) {
        setFailed(error instanceof ApiError ? error.message : 'we could not record that')
      } finally {
        setBusy(false)
      }
    })()
  }

  if (props.status === 'drafting') {
    return (
      <section aria-labelledby="summary-heading" className="rounded-lg border border-border bg-card">
        <div className="border-b border-border px-5 py-3">
          <h2 id="summary-heading" className="text-base font-semibold">
            Summary
          </h2>
        </div>
        <div className="px-5 py-6">
          <p role="status" className="text-sm text-muted-foreground">
            A draft is being written now. The answers below are complete and readable while
            you wait — the draft is a convenience, not the record.
          </p>
        </div>
      </section>
    )
  }

  if (props.draftText === null && props.finalText === null) {
    return (
      <section aria-labelledby="summary-heading" className="rounded-lg border border-border bg-card">
        <div className="border-b border-border px-5 py-3">
          <h2 id="summary-heading" className="text-base font-semibold">
            Summary
          </h2>
        </div>
        <div className="px-5 py-6">
          <p className="text-sm text-muted-foreground">
            No draft. {props.status === 'failed' ? 'Drafting failed — ' : ''}the answers below
            are the record and are complete without it.
          </p>
        </div>
      </section>
    )
  }

  return (
    <section aria-labelledby="summary-heading" className="rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-5 py-3">
        <h2 id="summary-heading" className="text-base font-semibold">
          Summary
        </h2>

        {props.locked ? (
          <span className="rounded-md bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground">
            {props.edited ? 'Accepted, edited' : 'Accepted unchanged'}
          </span>
        ) : (
          <span className="rounded-md border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground">
            Draft — not part of the record until you accept it
          </span>
        )}

        {props.leftPremises ? (
          <span className="rounded-md border border-destructive/40 px-2 py-0.5 text-xs font-medium text-destructive">
            Left the premises
          </span>
        ) : null}
      </div>

      <div className="flex flex-col gap-4 px-5 py-5">
        {/*
          A textarea and not a rich editor. The summary is plain text in the database, it is
          read out loud and pasted into a hospital's own system, and every formatting feature
          would be a way to put markup into a clinical record. `dangerouslySetInnerHTML` is
          banned by §2 and nothing here needs it.
        */}
        <label htmlFor="summary-text" className="sr-only">
          Summary text
        </label>
        <textarea
          id="summary-text"
          value={text}
          onChange={(event) => {
            setText(event.target.value)
          }}
          readOnly={props.locked}
          rows={14}
          spellCheck
          className={cn(
            'w-full resize-y rounded-lg border border-input bg-background p-4 font-mono text-sm leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50',
            props.locked ? 'text-muted-foreground' : '',
          )}
        />

        <p className="text-xs text-muted-foreground">{provenanceLine(props)}</p>

        {props.adapter === 'mock' ? (
          <p className="text-xs text-muted-foreground">
            This deployment is running the mock adapter, so the text above is a seeded
            fixture and was not drafted from this patient’s answers. Set{' '}
            <code className="font-mono">DEMO_MODE=false</code> to draft for real.
          </p>
        ) : null}

        {props.locked ? (
          <p className="text-sm text-muted-foreground">
            Accepted{props.acceptedAtIso === null ? '' : ` at ${new Date(props.acceptedAtIso).toLocaleString()}`}.
            The intake is locked; the text above is what was signed off.
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <Button
                size="lg"
                disabled={disabled || text.trim().length === 0}
                onClick={() => {
                  send({ accepted: true, finalText: text })
                }}
              >
                {busy ? 'Saving…' : dirty ? 'Accept my edits' : 'Accept as written'}
              </Button>

              <Button
                size="lg"
                variant="outline"
                disabled={disabled}
                onClick={() => {
                  setRejecting((current) => !current)
                }}
              >
                Reject the draft
              </Button>

              {dirty ? (
                <span className="text-sm text-muted-foreground">
                  Edited. Accepting records that you changed it.
                </span>
              ) : null}
            </div>

            {rejecting ? (
              <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
                <label htmlFor="reject-note" className="text-sm font-medium">
                  What was wrong with it? (optional)
                </label>
                <textarea
                  id="reject-note"
                  value={note}
                  onChange={(event) => {
                    setNote(event.target.value)
                  }}
                  rows={3}
                  className="w-full resize-y rounded-lg border border-input bg-background p-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                />
                <p className="text-xs text-muted-foreground">
                  Only how long this note is gets recorded, never what it says — the audit
                  log is kept permanently and a patient’s history does not belong in it.
                </p>
                <div className="flex gap-3">
                  <Button
                    variant="destructive"
                    disabled={disabled}
                    onClick={() => {
                      send({ accepted: false, note: note.length === 0 ? null : note })
                    }}
                  >
                    {busy ? 'Saving…' : 'Reject'}
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => {
                      setRejecting(false)
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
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
