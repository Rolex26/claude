/**
 * The chart — one intake assembled for one doctor, in one read.
 *
 * ── This is the two minutes ─────────────────────────────────────────────────
 * §1's whole claim is that the consultation starts with the history already taken. That
 * claim is cashed here or nowhere: whatever this function fails to assemble is something
 * the doctor has to ask again. So it returns the answers, the red flags, the documents,
 * the recordings, the codes, the consent state and the draft together, rather than making
 * the console fetch six endpoints and stitch them.
 *
 * ── The structured answers cross the language barrier; the free text does not ─
 * A patient tapping options answered in Tamil and the doctor reads those same options in
 * their own language, because the label is looked up from the ontology at read time rather
 * than stored. Free text does NOT work that way: `answer.text` is returned exactly as the
 * patient typed or spoke it, in their script, untranslated. Machine-translating a patient's
 * own words into a clinical record would be putting a model's sentence in a patient's
 * mouth. The console shows `patientLocale` next to the text so the doctor knows what they
 * are looking at.
 *
 * ── Nothing here decides anything ───────────────────────────────────────────
 * The summary is returned with its status and whether it was edited. Codes come back with
 * their confidence and their decision. Red flags come back with their acknowledgement
 * state. Every one of those is a field the doctor acts on; not one of them is acted on
 * here.
 *
 * ── Provenance travels with the data, not in a footnote ──────────────────────
 * Each transcript carries the adapter and model id that produced it, each OCR text carries
 * its adapter, the draft carries its adapter and whether it left the premises, and
 * `residency` says the same thing for the deployment as a whole. §7's provenance
 * requirement is that a doctor can ask "where did this sentence come from" about any
 * sentence on the screen, and get an answer without leaving the screen.
 *
 * ── Reading a chart is an audited event, but not audited here ────────────────
 * The route audits `intake.viewed`, not this function, because this function is also used
 * by the accept path and by tests, and an audit trail that records a read every time some
 * internal caller needs a field is an audit trail nobody can read. One HTTP GET by a
 * doctor is one audit row.
 */

import { residency, type Residency } from '@/adapters/registry'
import type { AsrStatus, DocumentKind, OcrStatus, RedFlagSeverity } from '@/db/schema/clinical'
import type { InputMode, IntakeStatus, Sex } from '@/db/schema/intake'
import { gone, notFound } from '@/lib/errors'
import {
  localize,
  resolveLanguage,
  type LanguageCode,
} from '@/lib/i18n/languages'

import { listClips, type ClipView } from '@/features/audio/repository'
import { acceptedCodes, listSuggestions, type SuggestionView } from '@/features/codes'
import { currentGrants, receiptHistory, type GrantMap } from '@/features/consent/receipts'
import { listDocuments, type DocumentView } from '@/features/documents/repository'
import {
  findIntake,
  readAnswers,
  readPatient,
  type PatientView,
} from '@/features/intake/repository'
import {
  answeredQuestions,
  contextFrom,
  progress,
  stranded,
  type Progress,
} from '@/features/interview/engine'
import { optionLabel, promptFor, sectionTitle } from '@/features/interview/ontology'
import { listForIntake, type RedFlagView } from '@/features/interview/red-flag-store'
import { RULE_BY_ID } from '@/features/interview/red-flags'
import { findSummary, wasEdited, type SummaryView } from '@/features/summary/repository'

export type ChartAudio = {
  readonly clipId: string
  readonly durationMs: number
  readonly asrStatus: AsrStatus
  readonly transcript: string | null
  readonly adapter: string | null
  readonly modelId: string | null
  readonly locale: string | null
  readonly confidence: number | null
  /**
   * False once the recording has been deleted — either because the patient declined
   * `audio_retention`, or because retention expired. The transcript survives and says so;
   * a console that showed a play button here would be offering something that no longer
   * exists.
   */
  readonly hasAudio: boolean
}

export type ChartAnswer = {
  readonly id: string
  readonly questionKey: string
  readonly section: string
  readonly sectionTitle: string
  readonly prompt: string
  readonly type: string
  readonly required: boolean
  /** Exactly as the patient wrote or said it, in their language. Never translated. */
  readonly text: string | null
  /** The chosen options, labelled in the DOCTOR's language. */
  readonly choices: readonly string[]
  readonly rawCodes: readonly string[]
  readonly number: number | null
  readonly inputMode: InputMode
  readonly confirmedByPatient: boolean
  readonly audio: ChartAudio | null
}

export type ChartRedFlag = {
  readonly id: string
  readonly ruleId: string
  readonly severity: RedFlagSeverity
  /**
   * The clinician-facing sentence from the rule table, in English, and deliberately not
   * localised: it is written for the person holding the prescription pad, it names a
   * finding rather than an interpretation, and there is exactly one wording of it so two
   * doctors reading the same flag read the same words.
   */
  readonly label: string
  readonly triggeredBy: readonly string[]
  readonly acknowledgedAt: Date | null
  readonly acknowledgedByStaffId: string | null
  readonly createdAt: Date
}

export type ChartDocument = {
  readonly id: string
  readonly kind: DocumentKind
  readonly mimeType: string
  readonly byteSize: number
  readonly originalFilename: string | null
  readonly ocrStatus: OcrStatus
  readonly ocrText: string | null
  readonly ocrAdapter: string | null
  readonly ocrConfidence: number | null
  readonly createdAt: Date
}

export type ChartSummary = {
  readonly status: SummaryView['status']
  readonly draftText: string | null
  readonly finalText: string | null
  readonly adapter: string | null
  readonly model: string | null
  readonly leftPremises: boolean
  readonly draftDurationMs: number | null
  readonly draftedAt: Date | null
  readonly acceptedAt: Date | null
  readonly acceptedByStaffId: string | null
  readonly edited: boolean
}

export type ChartConsent = {
  readonly grants: GrantMap
  readonly history: Awaited<ReturnType<typeof receiptHistory>>
}

export type Chart = {
  readonly intakeId: string
  readonly accessCode: string
  readonly status: IntakeStatus
  /** The language the patient answered in. The free text is in this language. */
  readonly patientLocale: LanguageCode
  /** The language this chart's prompts and option labels were rendered in. */
  readonly renderedLocale: LanguageCode
  readonly kioskId: string | null
  readonly assignedStaffId: string | null
  readonly createdAt: Date
  readonly acceptedAt: Date | null
  readonly patient: PatientView
  readonly progress: Progress
  readonly answers: readonly ChartAnswer[]
  readonly redFlags: readonly ChartRedFlag[]
  readonly documents: readonly ChartDocument[]
  readonly summary: ChartSummary | null
  readonly suggestions: readonly SuggestionView[]
  readonly accepted: readonly SuggestionView[]
  readonly consent: ChartConsent
  /**
   * Recordings with no answer pointing at them — an abandoned attempt, or an answer the
   * patient replaced. Surfaced rather than dropped because the bytes exist and the
   * retention promise applies to them too.
   */
  readonly unlinkedAudio: readonly ChartAudio[]
  /**
   * Answers to questions that are no longer visible, because a later answer changed the
   * branch. Reported as keys only. A patient who said "yes, pregnant" and then corrected
   * their sex leaves an answer that no longer belongs in the history, and a chart that
   * silently showed it would be showing a fact nobody currently claims.
   */
  readonly strandedAnswerKeys: readonly string[]
  readonly residency: Residency
}

const toChartAudio = (clip: ClipView): ChartAudio => ({
  clipId: clip.id,
  durationMs: clip.durationMs,
  asrStatus: clip.asrStatus,
  transcript: clip.transcript,
  adapter: clip.asrAdapter,
  modelId: clip.asrModelId,
  locale: clip.asrLocale,
  confidence: clip.asrConfidence,
  hasAudio: clip.hasAudio,
})

const toChartDocument = (document: DocumentView): ChartDocument => ({
  id: document.id,
  kind: document.kind,
  mimeType: document.mimeType,
  byteSize: document.byteSize,
  originalFilename: document.originalFilename,
  ocrStatus: document.ocrStatus,
  ocrText: document.ocrText,
  ocrAdapter: document.ocrAdapter,
  ocrConfidence: document.ocrConfidence,
  createdAt: document.createdAt,
})

const toChartRedFlag = (flag: RedFlagView): ChartRedFlag => {
  const rule = RULE_BY_ID.get(flag.ruleId)
  return {
    id: flag.id,
    ruleId: flag.ruleId,
    severity: flag.severity,
    /**
     * A stored flag whose rule has since been removed from the table still has to render.
     * The fallback names the id instead of pretending to a label, because a blank row in
     * an urgency list is the one kind of missing data that must not look like an absence.
     */
    label: rule?.staffLabel ?? `unrecognised rule: ${flag.ruleId}`,
    triggeredBy: flag.triggeredBy,
    acknowledgedAt: flag.acknowledgedAt,
    acknowledgedByStaffId: flag.acknowledgedByStaffId,
    createdAt: flag.createdAt,
  }
}

const toChartSummary = (summary: SummaryView): ChartSummary => ({
  status: summary.status,
  draftText: summary.draftText,
  finalText: summary.finalText,
  adapter: summary.llmAdapter,
  model: summary.llmModel,
  leftPremises: summary.leftPremises,
  draftDurationMs: summary.draftDurationMs,
  draftedAt: summary.draftedAt,
  acceptedAt: summary.acceptedAt,
  acceptedByStaffId: summary.acceptedByStaffId,
  edited: wasEdited(summary),
})

export type ReadChartOptions = {
  /** The console's display language. Defaults to English. */
  readonly locale?: LanguageCode
}

/**
 * Assemble one intake.
 *
 * Throws `GONE` for an erased intake rather than returning an empty chart, because §2's
 * erasure promise is that the record is gone, and a chart of nulls invites a reader to
 * conclude the patient answered nothing.
 */
export const readChart = async (
  intakeId: string,
  options: ReadChartOptions = {},
): Promise<Chart> => {
  const intake = await findIntake(intakeId)
  if (intake === null) {
    throw notFound({ message: 'we could not find that intake', expose: true })
  }
  if (intake.erasedAt !== null) {
    throw gone({ message: 'this record was erased at the patient’s request', expose: true })
  }

  const renderedLocale = options.locale ?? 'en'
  const patientLocale = resolveLanguage(intake.locale)

  /**
   * Read in parallel. Seven round trips in sequence is most of a second on a busy
   * database, and the doctor is standing in front of a patient waiting for the page.
   */
  const [patient, answerRows, clips, documents, flags, summary, suggestions, accepted, grants, history, ports] =
    await Promise.all([
      readPatient(intakeId),
      readAnswers(intakeId),
      listClips(intakeId),
      listDocuments(intakeId),
      listForIntake(intakeId),
      findSummary(intakeId),
      listSuggestions(intakeId),
      acceptedCodes(intakeId),
      currentGrants(intakeId),
      receiptHistory(intakeId),
      residency(),
    ])

  const context = contextFrom(answerRows, { sex: patient.sex as Sex | null, ageYears: patient.ageYears })
  const clipById = new Map(clips.map((clip) => [clip.id, clip]))
  const linkedClipIds = new Set<string>()
  const rowByKey = new Map(answerRows.map((row) => [row.questionKey, row]))

  const chartAnswers = answeredQuestions(context).flatMap((pair): readonly ChartAnswer[] => {
    const row = rowByKey.get(pair.question.key)
    if (row === undefined) return []

    const clip = row.audioClipId === null ? undefined : clipById.get(row.audioClipId)
    if (clip !== undefined) linkedClipIds.add(clip.id)

    const chosen = new Set(row.codes)
    const choices = (pair.question.options ?? [])
      .filter((option) => chosen.has(option.value))
      .map((option) => optionLabel(option, renderedLocale))

    return [
      {
        id: row.id,
        questionKey: pair.question.key,
        section: pair.question.section,
        sectionTitle: sectionTitle(pair.question.section, renderedLocale),
        prompt: promptFor(pair.question, renderedLocale),
        type: pair.question.type,
        required: pair.question.required,
        text: row.text,
        choices,
        /**
         * The raw values as well as the labels. A code the ontology no longer defines
         * would otherwise vanish from `choices` with nothing to show it was ever chosen.
         */
        rawCodes: row.codes,
        number: row.number,
        inputMode: row.inputMode,
        confirmedByPatient: row.confirmedByPatient,
        audio: clip === undefined ? null : toChartAudio(clip),
      },
    ]
  })

  return {
    intakeId,
    accessCode: intake.accessCode,
    status: intake.status as IntakeStatus,
    patientLocale,
    renderedLocale,
    kioskId: intake.kioskId,
    assignedStaffId: intake.assignedStaffId,
    createdAt: intake.createdAt,
    acceptedAt: intake.acceptedAt,
    patient,
    progress: progress(context),
    answers: chartAnswers,
    redFlags: flags.map(toChartRedFlag),
    documents: documents.map(toChartDocument),
    summary: summary === null ? null : toChartSummary(summary),
    suggestions,
    accepted,
    consent: { grants, history },
    unlinkedAudio: clips.filter((clip) => !linkedClipIds.has(clip.id)).map(toChartAudio),
    strandedAnswerKeys: stranded(context),
    residency: ports,
  }
}

/**
 * The one-line urgency banner for a chart, or null.
 *
 * Marigold is reserved for clinical urgency (§5), and this is the only function that
 * decides a chart has earned it. `urgent` outranks `expedite`; an acknowledged flag still
 * counts, because acknowledging that a patient reported chest pain does not mean the chest
 * pain stopped.
 */
export const urgency = (chart: Chart): RedFlagSeverity | null => {
  if (chart.redFlags.some((flag) => flag.severity === 'urgent')) return 'urgent'
  if (chart.redFlags.some((flag) => flag.severity === 'expedite')) return 'expedite'
  return null
}

/**
 * The patient-facing notice text for a flag, in the patient's language.
 *
 * Used by the console when a doctor wants to know what the kiosk already told this
 * patient — so they do not repeat it, and so they do not contradict it.
 */
export const patientNoticeFor = (ruleId: string, locale: LanguageCode): string | null => {
  const rule = RULE_BY_ID.get(ruleId)
  return rule === undefined ? null : localize(rule.patientNotice, locale)
}
