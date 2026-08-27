import type { Metadata } from 'next'
import { headers } from 'next/headers'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { randomUUID } from 'node:crypto'

import { seedIndex } from '@/adapters/codes/seed'
import { AnswerList } from '@/components/doctor/answer-list'
import { ClaimButton } from '@/components/doctor/claim-button'
import { CodePanel, type SuggestionCardView } from '@/components/doctor/code-panel'
import { DocumentPanel } from '@/components/doctor/document-panel'
import { RedFlagPanel, type RedFlagCardView } from '@/components/doctor/red-flag-panel'
import { SummaryEditor } from '@/components/doctor/summary-editor'
import { StaffHeader } from '@/components/staff/staff-header'
import { AUDIT_ACTION } from '@/db/schema/audit'
import { INTAKE_STATUS } from '@/db/schema/intake'
import { REQUEST_ID_HEADER } from '@/lib/api'
import { recordStaff } from '@/lib/audit'
import { ERROR_CODE, isAppError } from '@/lib/errors'
import { LANGUAGES, isShippedLanguage, type LanguageCode } from '@/lib/i18n/languages'
import { requireStaffPage } from '@/lib/staff-page'

import { patientNoticeFor, readChart, type Chart } from '@/features/doctor/chart'

/**
 * One patient's chart.
 *
 * ── This page records the audit row itself ───────────────────────────────────
 * `intake.viewed` is written here, not only in `/api/doctor/intakes/[id]`. §2 requires that
 * every read of a patient's record is attributable, and a Server Component that assembled
 * the chart by calling `readChart` directly while the audit stayed behind in the route
 * handler would be exactly the hole that requirement exists to close: the console would
 * show a doctor everything and record nothing.
 *
 * It is written AFTER `readChart` returns, for the reason the route gives — auditing first
 * would log a view of an erased or non-existent intake as though a doctor had seen
 * something.
 *
 * The request id comes from the `x-request-id` header the proxy sets, so this audit row and
 * the proxy's log line for the same page load carry the same id. A `randomUUID()` fallback
 * covers the case where something serves this page without passing through the proxy; an
 * audit row with an unmatched id is still attributable to a person and a patient, which is
 * what matters.
 *
 * ── One page view is one audit row, and a refresh is a new view ──────────────
 * Every mutation on this page (`accept`, `reject`, `claim`, `acknowledge`, `decide`) is a
 * POST to the existing HTTP route followed by `router.refresh()`. That refresh re-renders
 * this component, so it writes another `intake.viewed`. That is correct rather than noisy:
 * the doctor did look at the chart again, with different content on it.
 *
 * ── Erasure is a page, not a 404 ─────────────────────────────────────────────
 * `readChart` throws GONE for an erased intake. A doctor who follows a bookmark to an
 * erased record should be told the record was erased at the patient's request, because
 * "not found" invites them to go looking for it, and because a system that quietly
 * pretends the patient never existed is not the same thing as one that honours an erasure.
 *
 * ── Reading is not claiming ──────────────────────────────────────────────────
 * Opening this page does not assign the intake. See `claim-button.tsx`.
 */
export const metadata: Metadata = {
  /**
   * Deliberately not the patient's name. The title reaches the browser's tab strip, its
   * history file, and any screen-recording of a demo — §10's rule about where PHI may
   * appear does not stop at the document body.
   */
  title: 'Chart · MediKiosk',
  robots: { index: false, follow: false },
}

const SEX_LABEL: Readonly<Record<string, string>> = {
  female: 'F',
  male: 'M',
  other: 'other',
  undisclosed: 'not stated',
}

const localeOf = (value: string | string[] | undefined): LanguageCode => {
  const first = Array.isArray(value) ? value[0] : value
  return isShippedLanguage(first) ? first : 'en'
}

/**
 * The identifying line: who this is, in as few characters as a doctor can act on.
 *
 * `accessCode` is here because it is what the patient is holding and what they will read
 * out when the doctor asks whether they are in the right chart. It is short-lived and
 * scoped to one intake, which is why it is safe on screen where the ABHA address is
 * printed but the phone number is not.
 */
const Identity = ({ chart }: { chart: Chart }) => {
  const bits: string[] = []
  if (chart.patient.ageYears !== null) bits.push(`${chart.patient.ageYears}`)
  if (chart.patient.sex !== null) bits.push(SEX_LABEL[chart.patient.sex] ?? chart.patient.sex)
  bits.push(LANGUAGES[chart.patientLocale].nativeName)

  return (
    <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span className="text-lg font-semibold">
        {chart.patient.fullName ?? 'Name not given'}
      </span>
      <span className="text-sm text-muted-foreground">{bits.join(' · ')}</span>
      <span className="font-mono text-sm tracking-widest text-muted-foreground">
        {chart.accessCode}
      </span>
      {chart.patient.abhaAddress === null ? null : (
        <span className="font-mono text-xs text-muted-foreground">
          {chart.patient.abhaAddress}
        </span>
      )}
    </span>
  )
}

/**
 * A one-line statement of where this patient's data went.
 *
 * §7 asks that a clinician can answer "did this leave the hospital" on the screen where
 * they are reading the data, rather than on a settings page nobody opens. When every
 * adapter is local it says so in one sentence; when one is not, it names the ports rather
 * than showing a reassuring green tick.
 */
const ResidencyNote = ({ chart }: { chart: Chart }) => (
  <p className="text-xs text-muted-foreground">
    {chart.residency.fullyOnPremise
      ? 'Every adapter in this deployment runs inside the hospital — nothing on this page left the premises.'
      : `Sent off the premises by: ${chart.residency.egress.join(', ')}. Everything else stayed inside the hospital.`}
  </p>
)

export default async function ChartPage({ params, searchParams }: PageProps<'/doctor/[intakeId]'>) {
  const { intakeId } = await params
  const { session } = await requireStaffPage({ attempted: `/doctor/${intakeId}` })

  const query = await searchParams
  const locale = localeOf(query['locale'])

  let chart: Chart
  try {
    chart = await readChart(intakeId, { locale })
  } catch (error) {
    if (isAppError(error) && error.code === ERROR_CODE.GONE) {
      return (
        <>
          <StaffHeader role={session.role} title="Erased" />
          <div className="mx-auto w-full max-w-3xl px-6 py-16">
            <h1 className="text-xl font-semibold">This record was erased</h1>
            <p className="mt-3 text-sm text-muted-foreground">
              The patient asked for their data to be deleted and it was. The answers,
              recordings, documents and draft are gone and cannot be recovered. What remains
              is the proof of what they consented to, which carries no personal data.
            </p>
            <Link
              href="/doctor"
              className="mt-6 inline-block text-sm font-medium underline underline-offset-2"
            >
              Back to the queue
            </Link>
          </div>
        </>
      )
    }
    /**
     * A missing intake becomes Next's own 404 rather than a bespoke page: it is a bad URL,
     * not a clinical situation, and `not-found` already renders inside this segment's
     * layout. Anything else — a database error, an adapter failure — is rethrown for
     * `error.tsx`, because swallowing it here would show the doctor an empty chart of a
     * patient who has actually answered forty questions.
     */
    if (isAppError(error) && error.code === ERROR_CODE.NOT_FOUND) notFound()
    throw error
  }

  const requestId = (await headers()).get(REQUEST_ID_HEADER) ?? randomUUID()
  await recordStaff(AUDIT_ACTION.intakeViewed, session.staffId, requestId, {
    intakeRef: intakeId,
    details: {
      answers: chart.answers.length,
      documents: chart.documents.length,
      redFlags: chart.redFlags.length,
      status: chart.status,
    },
  })

  const mine = chart.assignedStaffId === session.staffId
  const locked = chart.status === INTAKE_STATUS.accepted

  /**
   * `urgency(chart)` is deliberately not called here. It exists to decide whether a QUEUE
   * row earns marigold, and on this page `RedFlagPanel` is already the marigold — it reads
   * the severities off the flags it was handed. A second copy of that decision in the header
   * would put the same colour in two places with two code paths, which is how the one rule
   * §5 asks us to keep ("marigold means clinical urgency, nothing else") starts to drift.
   */
  const flags: readonly RedFlagCardView[] = chart.redFlags.map((flag) => ({
    id: flag.id,
    ruleId: flag.ruleId,
    severity: flag.severity,
    label: flag.label,
    triggeredBy: flag.triggeredBy,
    acknowledgedAtIso: flag.acknowledgedAt?.toISOString() ?? null,
    acknowledgedByStaffId: flag.acknowledgedByStaffId,
    /**
     * Resolved in the PATIENT's language, not the console's. The point of showing it is to
     * tell the doctor what words this patient has already read.
     */
    patientNotice: patientNoticeFor(flag.ruleId, chart.patientLocale),
  }))

  const suggestions: readonly SuggestionCardView[] = chart.suggestions.map((suggestion) => ({
    id: suggestion.id,
    system: suggestion.system,
    code: suggestion.code,
    display: suggestion.display,
    sourceQuestionKey: suggestion.sourceQuestionKey,
    confidence: suggestion.confidence,
    decision: suggestion.decision,
  }))

  /**
   * Only ask the seed file about itself. If this deployment loaded a real terminology
   * server the caveat does not apply, and printing "hand-transcribed" over codes that came
   * from a published source would be a different kind of lie about provenance.
   */
  const codesPort = chart.residency.ports.find((entry) => entry.port === 'codes')
  const codesVerified =
    codesPort?.adapter === 'seed' ? (await seedIndex()).codesVerified : true

  return (
    <>
      <StaffHeader
        role={session.role}
        title="Chart"
        subtitle={`${chart.progress.answered} of ${chart.progress.visible} questions answered${
          chart.progress.requiredRemaining === 0
            ? ''
            : ` — ${chart.progress.requiredRemaining} required still blank`
        }`}
      >
        <ClaimButton
          intakeId={intakeId}
          mine={mine}
          claimedByOther={chart.assignedStaffId !== null && !mine}
        />
        <Link
          href="/doctor"
          className="text-sm font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground"
        >
          Back to the queue
        </Link>
      </StaffHeader>

      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-6 py-6">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <Identity chart={chart} />
          <span className="text-xs text-muted-foreground">
            Arrived {chart.createdAt.toLocaleString()}
            {chart.kioskId === null ? '' : ` · panel ${chart.kioskId}`}
          </span>
        </div>

        {flags.length === 0 ? null : (
          <RedFlagPanel intakeId={intakeId} flags={flags} staffId={session.staffId} />
        )}

        {/*
          Two columns on a workstation, one on a tablet. The summary and codes go first in
          source order so a doctor reading with a screen reader, or on a phone at a
          bedside, reaches the decision they have to make before the forty answers behind
          it — the same order as the visual layout, rather than an order invented by the
          grid.
        */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="flex min-w-0 flex-col gap-6">
            <SummaryEditor
              intakeId={intakeId}
              status={chart.summary?.status ?? 'none'}
              draftText={chart.summary?.draftText ?? null}
              finalText={chart.summary?.finalText ?? null}
              adapter={chart.summary?.adapter ?? null}
              model={chart.summary?.model ?? null}
              leftPremises={chart.summary?.leftPremises ?? false}
              draftDurationMs={chart.summary?.draftDurationMs ?? null}
              edited={chart.summary?.edited ?? false}
              acceptedAtIso={chart.summary?.acceptedAt?.toISOString() ?? null}
              locked={locked}
            />

            <AnswerList answers={chart.answers} patientLocale={chart.patientLocale} />
          </div>

          <div className="flex min-w-0 flex-col gap-6">
            <CodePanel
              intakeId={intakeId}
              suggestions={suggestions}
              locked={locked}
              codesVerified={codesVerified}
            />

            <DocumentPanel documents={chart.documents} consent={chart.consent.grants} />

            {chart.strandedAnswerKeys.length === 0 ? null : (
              <section className="rounded-lg border border-border bg-card px-5 py-4">
                <h2 className="text-base font-semibold">Answers no longer asked for</h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  A later answer changed the branch, so these questions are no longer part
                  of this history. They are named rather than shown, because showing them
                  would present a fact nobody currently claims.
                </p>
                <p className="mt-2 font-mono text-xs text-muted-foreground">
                  {chart.strandedAnswerKeys.join(', ')}
                </p>
              </section>
            )}

            {chart.unlinkedAudio.length === 0 ? null : (
              <section className="rounded-lg border border-border bg-card px-5 py-4">
                <h2 className="text-base font-semibold">
                  Recordings with no answer attached
                </h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  {chart.unlinkedAudio.length}{' '}
                  {chart.unlinkedAudio.length === 1 ? 'recording' : 'recordings'} the patient
                  made and then replaced or abandoned. Listed because the bytes exist and the
                  retention promise applies to them too.
                </p>
              </section>
            )}
          </div>
        </div>

        <footer className="border-t border-border pt-4">
          <ResidencyNote chart={chart} />
          <p className="mt-1 text-xs text-muted-foreground">
            Opening this chart was recorded against your account. Nothing on this page is a
            diagnosis; every suggestion is yours to accept, edit or reject.
          </p>
        </footer>
      </div>
    </>
  )
}
