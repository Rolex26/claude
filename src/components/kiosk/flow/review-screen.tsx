'use client'

/**
 * What the doctor will read, read back first.
 *
 * ── Why this screen exists at all ───────────────────────────────────────────
 * §1's principle is that the machine collects and the doctor decides. This is the last
 * point at which the patient is still the authority on their own history, so every visible
 * question is listed — including the ones they passed — and every one of them is a door
 * back into the interview. A summary the patient never saw is a summary they cannot be said
 * to have given.
 *
 * ── The answers arrive as prose, already localized ──────────────────────────
 * `GET /api/interview/review` renders codes into words server-side (see
 * `features/interview/review.ts`). This component cannot compute an answer text, which is
 * the point: there is one renderer, so what the patient reads here and what the console
 * shows the doctor cannot drift apart.
 *
 * ── Editing is a jump, not a walk ───────────────────────────────────────────
 * `move('to', questionKey)` asks the server for one named question, and the engine still
 * checks that it is visible — a follow-up withdrawn by a later edit must not become
 * reachable just because this list was rendered before that edit. Walking back with
 * repeated `back` presses would be worse than a jump on a forty-question interview and
 * would also mean the patient re-reads questions they did not ask to see.
 *
 * ── The papers are listed by kind, not counted ──────────────────────────────
 * A count is a claim about completeness the patient cannot check at a glance. Four rows
 * saying "a prescription" is a list they can compare against the papers in their hand.
 * The photographs themselves are not shown: the upload route returns metadata only, and
 * putting a prescription image on a waiting-room panel shows it to the queue behind them.
 */

import { useEffect, useMemo } from 'react'

import { KioskButton, KioskScreen } from '@/components/kiosk'
import { copy } from '@/content/ui'
import type { DocumentKind } from '@/db/schema/clinical'
import type { ReviewLine } from '@/features/interview/review'
import { KIOSK_PHASE, useDocuments, useKiosk, useReview } from '@/store'

type Group = {
  readonly section: string
  readonly title: string
  readonly lines: readonly ReviewLine[]
}

const groupBySection = (lines: readonly ReviewLine[]): readonly Group[] => {
  const groups: { section: string; title: string; lines: ReviewLine[] }[] = []
  for (const line of lines) {
    const last = groups.at(-1)
    if (last?.section === line.section) last.lines.push(line)
    else groups.push({ section: line.section, title: line.sectionTitle, lines: [line] })
  }
  return groups
}

export const ReviewScreen = () => {
  const locale = useKiosk((state) => state.locale)
  const busy = useKiosk((state) => state.busy)
  const consent = useKiosk((state) => state.consentGranted)
  const goTo = useKiosk((state) => state.goTo)
  const move = useKiosk((state) => state.move)
  const finish = useKiosk((state) => state.finish)

  const { lines, loaded, failed, load } = useReview()
  const { items, load: loadDocuments } = useDocuments()

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (consent.document_upload) void loadDocuments()
  }, [consent.document_upload, loadDocuments])

  const common = copy('common', locale)
  const documents = copy('documents', locale)
  const review = copy('review', locale)

  const groups = useMemo(() => groupBySection(lines), [lines])

  const kindLabel = (value: DocumentKind): string => {
    switch (value) {
      case 'prescription':
        return documents.kindPrescription
      case 'lab_report':
        return documents.kindLabReport
      case 'discharge_summary':
        return documents.kindDischargeSummary
      case 'other':
        return documents.kindOther
    }
  }

  const edit = (questionKey: string): void => {
    void (async () => {
      await move('to', questionKey)
      goTo(KIOSK_PHASE.interview)
    })()
  }

  return (
    <KioskScreen
      screenKey="review"
      title={review.title}
      lead={review.lead}
      footer={
        <div className="flex flex-wrap gap-4">
          <KioskButton
            variant="quiet"
            disabled={busy}
            onClick={() => {
              goTo(
                consent.document_upload ? KIOSK_PHASE.documents : KIOSK_PHASE.interview,
              )
            }}
          >
            {common.back}
          </KioskButton>
          <KioskButton
            variant="primary"
            size="large"
            block
            busy={busy}
            onClick={() => {
              void finish()
            }}
          >
            {review.submit}
          </KioskButton>
        </div>
      }
    >
      {/**
       * A failed load must not read as "you answered nothing". The retry is the same
       * request, and the submit button in the footer stays available either way — the
       * answers are already saved on the server, and this screen not loading is not a
       * reason to trap the patient on it.
       */}
      {failed ? (
        <div className="flex flex-col gap-6">
          <p role="status" className="text-kiosk-body">
            {common.saveFailed}
          </p>
          <KioskButton
            variant="quiet"
            onClick={() => {
              void load()
            }}
          >
            {common.retry}
          </KioskButton>
        </div>
      ) : null}

      {!loaded && !failed ? (
        <p className="text-kiosk-body text-muted-foreground">{common.loading}</p>
      ) : null}

      {groups.map((group) => (
        <section key={group.section} className="flex flex-col gap-6">
          <h2 className="text-kiosk-lead">{group.title}</h2>

          <ul className="flex flex-col gap-4">
            {group.lines.map((line) => (
              <li
                key={line.questionKey}
                className="flex flex-col gap-4 rounded-2xl border-(length:--field-border-width) border-border bg-card p-5 md:p-8"
              >
                <p className="text-kiosk-meta text-muted-foreground">{line.prompt}</p>

                {line.answer === null ? (
                  <p className="text-kiosk-body text-muted-foreground">{review.notAnswered}</p>
                ) : (
                  <p className="text-kiosk-option">{line.answer}</p>
                )}

                {line.hasAudio ? (
                  <p className="text-kiosk-meta text-muted-foreground">{review.hasRecording}</p>
                ) : null}

                <KioskButton
                  variant="quiet"
                  size="compact"
                  disabled={busy}
                  onClick={() => {
                    edit(line.questionKey)
                  }}
                >
                  {review.edit}
                </KioskButton>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {consent.document_upload && items.length > 0 ? (
        <section className="flex flex-col gap-6">
          <h2 className="text-kiosk-lead">{review.papers}</h2>
          <ul className="flex flex-col gap-4">
            {items.map((item) => (
              <li
                key={item.documentId}
                className="rounded-2xl border-(length:--field-border-width) border-border bg-card px-5 py-4 md:px-8 md:py-6 text-kiosk-body"
              >
                {kindLabel(item.kind)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </KioskScreen>
  )
}
