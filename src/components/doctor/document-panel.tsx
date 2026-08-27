/**
 * Uploaded documents, what we read off them, and what the patient allowed.
 *
 * Server-rendered: every element is a link or text.
 *
 * ── The OCR text is shown to the doctor and never to the patient ─────────────
 * `GET /api/documents` — the kiosk's endpoint — deliberately omits `ocrText`. A patient
 * standing at a panel does not need a machine's reading of their own prescription, and a
 * wrong reading on a public screen invites them to argue with it. The doctor does need it,
 * because it is faster to scan than a photograph, and it is labelled as a machine's reading
 * so a misread dose is treated as a misread rather than as a fact.
 *
 * ── Every OCR state is named, including the two that look alike ──────────────
 * `empty` means we read the image and found nothing legible. `failed` means the reader
 * broke. Collapsing them into "no text" would hide a broken deployment behind a plausible
 * story about bad photographs — which is exactly what happened here once, when an
 * unreadable image was killing the entire worker process and every document simply
 * appeared to be pending.
 *
 * ── Consent is shown as what it permits, not as five boolean toggles ──────────
 * A doctor's question is never "is `audio_retention` true", it is "may I play this
 * recording". So each scope is rendered as the consequence of the answer, and a declined
 * scope explains what is therefore missing from the chart rather than just saying "off".
 */

import type { ChartDocument } from '@/features/doctor/chart'
import type { GrantMap } from '@/features/consent'

export type DocumentPanelProps = {
  readonly documents: readonly ChartDocument[]
  readonly consent: GrantMap
}

const KIND_LABEL: Readonly<Record<string, string>> = {
  prescription: 'Prescription',
  report: 'Report',
  discharge_summary: 'Discharge summary',
  other: 'Other',
}

const OCR_NOTE: Readonly<Record<string, string>> = {
  pending: 'not read yet',
  running: 'being read now',
  empty: 'read, but nothing legible was found',
  failed: 'the reader failed on this image — open the photograph',
}

const bytes = (size: number): string =>
  size < 1_024 * 1_024
    ? `${Math.round(size / 1_024)} KB`
    : `${(size / (1_024 * 1_024)).toFixed(1)} MB`

/**
 * The five consent scopes, in the terms a clinician acts on.
 *
 * `declined` is not "the patient refused" — it is what the doctor must now do differently.
 * A chart that said "audio_retention: false" tells them nothing; "the recording was deleted,
 * the transcript is what you have" tells them why there is no play button.
 */
const CONSENT_LINES: readonly {
  readonly scope: keyof GrantMap
  readonly label: string
  readonly declined: string
}[] = [
  {
    scope: 'voice_input',
    label: 'Answered by speaking',
    declined: 'Voice was declined — everything here was tapped or typed.',
  },
  {
    scope: 'audio_retention',
    label: 'Recordings kept for you to play',
    declined: 'Recordings were deleted after transcription. The transcripts are what remain.',
  },
  {
    scope: 'document_upload',
    label: 'Photographs of documents',
    declined: 'Document upload was declined.',
  },
  {
    scope: 'abha_linkage',
    label: 'Linked to an ABHA address',
    declined: 'Not linked to ABHA.',
  },
  {
    scope: 'ai_summary',
    label: 'A draft summary was written',
    declined: 'A draft summary was declined — the answers below are the whole record.',
  },
]

export const DocumentPanel = ({ documents, consent }: DocumentPanelProps) => (
  <div className="flex flex-col gap-5">
    <section aria-labelledby="documents-heading" className="rounded-lg border border-border bg-card">
      <div className="border-b border-border px-5 py-3">
        <h2 id="documents-heading" className="text-base font-semibold">
          Documents
        </h2>
      </div>

      {documents.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted-foreground">
          {consent.document_upload
            ? 'The patient did not photograph anything.'
            : 'Document upload was declined at the kiosk.'}
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {documents.map((document) => (
            <li key={document.id} className="flex flex-col gap-2 px-5 py-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="text-sm font-medium">
                  {KIND_LABEL[document.kind] ?? document.kind}
                </span>
                <span className="text-xs text-muted-foreground">{bytes(document.byteSize)}</span>
                {/*
                  A plain anchor. The route streams bytes with a content-disposition header
                  and audits the read; `<Link>` would try to prefetch an RSC payload from an
                  endpoint that returns an image, and a prefetch of a patient's document is
                  an audited read nobody asked for.
                */}
                <a
                  href={`/api/documents/${document.id}/file`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm font-medium underline underline-offset-2 hover:no-underline"
                >
                  Open the photograph
                </a>
              </div>

              {document.ocrText === null || document.ocrText.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {OCR_NOTE[document.ocrStatus] ?? document.ocrStatus}
                </p>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">
                    Read by {document.ocrAdapter ?? 'an unnamed reader'}
                    {document.ocrConfidence === null
                      ? ''
                      : ` at ${Math.round(document.ocrConfidence * 100)}% confidence`}
                    {' '}— a machine’s reading, not a transcription anybody checked.
                  </p>
                  {/*
                    `whitespace-pre-wrap` because OCR output is line-oriented and a dose on
                    its own line is meaningfully different from the same words run into a
                    paragraph. Rendered as text, never as markup — §2 bans innerHTML and this
                    is precisely the untrusted string it is banned for.
                  */}
                  <p className="max-h-56 overflow-y-auto rounded-md border border-border bg-background p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
                    {document.ocrText}
                  </p>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>

    <section aria-labelledby="consent-heading" className="rounded-lg border border-border bg-card">
      <div className="border-b border-border px-5 py-3">
        <h2 id="consent-heading" className="text-base font-semibold">
          What the patient agreed to
        </h2>
      </div>
      <ul className="divide-y divide-border">
        {CONSENT_LINES.map((line) => {
          const granted = consent[line.scope]
          return (
            <li key={line.scope} className="flex items-start gap-3 px-5 py-2.5">
              <span
                aria-hidden
                className={
                  granted
                    ? 'mt-1.5 size-2 shrink-0 rounded-full bg-foreground'
                    : 'mt-1.5 size-2 shrink-0 rounded-full border border-muted-foreground'
                }
              />
              <span className="text-sm">
                {granted ? (
                  line.label
                ) : (
                  <span className="text-muted-foreground">{line.declined}</span>
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  </div>
)
