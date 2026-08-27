'use client'

/**
 * Old prescriptions and reports, photographed.
 *
 * ── This screen is skippable and says so ────────────────────────────────────
 * `documents.lead` ends "This is not needed", and the primary button reads "skip" until
 * something has been added. A patient who brought nothing must be able to leave in one
 * press without wondering whether they have failed a step — most people arrive at an OPD
 * with nothing but a memory of what they were given.
 *
 * ── The kind is chosen before the photograph, and it persists ────────────────
 * `POST /api/documents` needs a `kind`, and asking for it after the camera closes means
 * asking somebody holding a phone-sized panel to answer a question about a picture they
 * can no longer see. So the selection sits above the two buttons and stays put between
 * uploads, because a three-page lab report is three photographs of the same kind.
 *
 * It defaults to `prescription` — the paper people actually bring to an Ayush OPD — rather
 * than to nothing. This is the one place in the kiosk with a pre-selected answer, and it is
 * defensible only because it is not a consent decision and not clinical content: it is a
 * filing label on an image the doctor opens and reads themselves.
 *
 * `[CHECK]` The kind is the patient's own description and is never verified. A lab report
 * filed as a prescription is a wrong label on a correct image; nothing downstream treats
 * `kind` as a clinical fact, and the doctor console must keep it that way.
 *
 * ── The file inputs are hidden and the buttons are real ─────────────────────
 * `hidden` rather than `sr-only`, so the inputs are out of the accessibility tree
 * entirely and there is exactly one control per action instead of a button and a
 * shadow input that both announce themselves. The buttons call `.click()`, which works
 * from a keyboard because a button activation is a click.
 *
 * ── A duplicate is acknowledged, not corrected ──────────────────────────────
 * The server answers 200 with `duplicate: true` when the content hash is already on this
 * intake. A patient unsure the first photograph worked and taking a second is the most
 * ordinary event at this step, so the screen says "you already added that one" and the
 * list is unchanged. Nothing is refused and nothing is stored twice.
 *
 * ── The size limit is not stated ────────────────────────────────────────────
 * `UPLOAD_MAX_BYTES` is the hospital's configuration and there is no `NEXT_PUBLIC_*` key
 * for it (§8), so the browser genuinely does not know it. `store/documents.ts` attempts the
 * upload and maps `PAYLOAD_TOO_LARGE` to the translated message. A number printed here
 * would be a second limit that disagrees with theirs the first time they raise it.
 */

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'

import { KioskButton, KioskScreen, OptionList } from '@/components/kiosk'
import { copy } from '@/content/ui'
import type { DocumentKind, OcrStatus } from '@/db/schema/clinical'
import type { OptionView } from '@/features/interview/view'
import { KIOSK_PHASE, useDocuments, useKiosk, type UploadOutcome } from '@/store'

const DOCUMENT_KINDS = [
  'prescription',
  'lab_report',
  'discharge_summary',
  'other',
] as const satisfies readonly DocumentKind[]

export const DocumentsScreen = () => {
  const locale = useKiosk((state) => state.locale)
  const goTo = useKiosk((state) => state.goTo)
  const { items, busy, lastOutcome, load, upload, remove } = useDocuments()

  const [kind, setKind] = useState<DocumentKind>('prescription')
  /**
   * Tracked here rather than reading `busy`, which is also raised by a removal. "Sending"
   * shown while a photograph is being deleted is a small lie, and this screen has no other
   * way for the patient to tell the two apart.
   */
  const [sending, setSending] = useState(false)
  const camera = useRef<HTMLInputElement | null>(null)
  const chooser = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    void load()
  }, [load])

  const common = copy('common', locale)
  const documents = copy('documents', locale)

  const kindOptions = useMemo<readonly OptionView[]>(
    () => [
      { value: 'prescription', label: documents.kindPrescription, exclusive: false },
      { value: 'lab_report', label: documents.kindLabReport, exclusive: false },
      { value: 'discharge_summary', label: documents.kindDischargeSummary, exclusive: false },
      { value: 'other', label: documents.kindOther, exclusive: false },
    ],
    [
      documents.kindPrescription,
      documents.kindLabReport,
      documents.kindDischargeSummary,
      documents.kindOther,
    ],
  )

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

  /**
   * What the patient is told about a photograph they cannot see the inside of. The
   * extracted text is deliberately never sent to the panel — a waiting-room screen showing
   * Tesseract's reading of a prescription shows it to whoever is standing behind them.
   */
  const ocrLabel = (status: OcrStatus): string | null => {
    switch (status) {
      case 'pending':
      case 'running':
        return documents.reading
      case 'empty':
      case 'failed':
        return documents.notRead
      case 'done':
        return null
    }
  }

  const outcomeLabel = (outcome: UploadOutcome): string => {
    switch (outcome) {
      case 'added':
        return documents.added
      case 'duplicate':
        return documents.duplicate
      case 'too-big':
        return documents.tooBig
      case 'wrong-type':
        return documents.wrongType
      case 'failed':
        return common.saveFailed
    }
  }

  const onPicked = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0]
    /**
     * Cleared so that picking the same file again fires `change` again. Without this a
     * patient whose first attempt came back "too large" cannot retry the same file, and a
     * duplicate they meant to replace looks like a dead button.
     */
    event.target.value = ''
    if (file === undefined) return
    setSending(true)
    void upload(file, kind).finally(() => {
      setSending(false)
    })
  }

  const selectKind = (value: readonly string[]): void => {
    const chosen = value[0]
    if (chosen === undefined) return
    const match = DOCUMENT_KINDS.find((candidate) => candidate === chosen)
    if (match !== undefined) setKind(match)
  }

  return (
    <KioskScreen
      screenKey="documents"
      title={documents.title}
      lead={documents.lead}
      footer={
        <div className="flex flex-wrap gap-4">
          <KioskButton
            variant="quiet"
            onClick={() => {
              goTo(KIOSK_PHASE.interview)
            }}
          >
            {common.back}
          </KioskButton>
          <KioskButton
            variant="primary"
            size="large"
            block
            onClick={() => {
              goTo(KIOSK_PHASE.review)
            }}
          >
            {items.length === 0 ? common.skip : common.next}
          </KioskButton>
        </div>
      }
    >
      <input
        ref={camera}
        hidden
        type="file"
        accept="image/*"
        capture="environment"
        onChange={onPicked}
      />
      <input
        ref={chooser}
        hidden
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        onChange={onPicked}
      />

      <OptionList
        options={kindOptions}
        mode="single"
        value={[kind]}
        onChange={selectKind}
        label={documents.kind}
        disabled={busy}
      />

      <div className="flex flex-col gap-4">
        <KioskButton
          variant="primary"
          size="large"
          block
          busy={busy}
          onClick={() => {
            camera.current?.click()
          }}
        >
          {documents.useCamera}
        </KioskButton>
        <KioskButton
          variant="quiet"
          size="large"
          block
          busy={busy}
          onClick={() => {
            chooser.current?.click()
          }}
        >
          {documents.chooseFile}
        </KioskButton>
      </div>

      <p role="status" className="text-kiosk-body">
        {sending ? documents.uploading : lastOutcome === null ? '' : outcomeLabel(lastOutcome)}
      </p>

      {items.length === 0 ? (
        <p className="text-kiosk-body text-muted-foreground">{documents.none}</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {items.map((item) => {
            const reading = ocrLabel(item.ocrStatus)
            return (
              <li
                key={item.documentId}
                className="flex min-h-touch-min items-center gap-4 rounded-2xl md:min-h-touch md:gap-6 border-(length:--field-border-width) border-border bg-card px-5 py-4 md:px-8 md:py-6"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <span className="text-kiosk-option">{kindLabel(item.kind)}</span>
                  {reading === null ? null : (
                    <span className="text-kiosk-meta text-muted-foreground">{reading}</span>
                  )}
                </div>
                <KioskButton
                  variant="quiet"
                  size="compact"
                  disabled={busy}
                  onClick={() => {
                    void remove(item.documentId)
                  }}
                >
                  {documents.remove}
                </KioskButton>
              </li>
            )
          })}
        </ul>
      )}
    </KioskScreen>
  )
}
