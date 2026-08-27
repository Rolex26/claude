/**
 * The clinical summary: drafted by a model, decided by a doctor.
 *
 * This module is where §1's governing principle stops being a slogan. `draftText` and
 * `finalText` are separate columns and neither ever overwrites the other, so the record
 * can always answer both "what did the machine propose" and "what did the doctor sign".
 * A schema that let an edit replace the draft would make the first question
 * unanswerable, which is the first question anyone auditing an AI-assisted record asks.
 *
 * ── The draft is built from structured answers, not free text ─────────────────
 * `buildDraftInput` walks the ontology in order and pairs each answered question with its
 * English prompt. The model receives labelled fields — `presenting.severity: 8` under
 * "How bad is it right now?" — rather than a transcript, which is what makes each line of
 * the output traceable back to something the patient actually confirmed.
 *
 * Prompts are sent in English regardless of the patient's language. The answers are in
 * whatever they typed or said. That mismatch is deliberate: a local model's instruction
 * following is markedly better in English, and the field labels are ours rather than the
 * patient's words, so translating them buys nothing and risks the model drafting in a
 * language the doctor does not read. [CHECK] before demo: confirm the drafted summary
 * reads correctly when the answers are in Devanagari.
 *
 * ── Provenance is stored, not computed ───────────────────────────────────────
 * `llmAdapter`, `llmModel` and `leftPremises` are written from the port at draft time.
 * Reading them off the configuration later would let a hospital that switched adapters
 * misreport what happened to a record drafted last month.
 */

import { eq } from 'drizzle-orm'

import { db } from '@/db'
import {
  SUMMARY_STATUS,
  summaries,
  type Summary,
  type SummaryStatus,
} from '@/db/schema'
import { encrypt, safeDecrypt } from '@/lib/crypto'
import { conflict, notFound } from '@/lib/errors'
import type { LanguageCode } from '@/lib/i18n/languages'
import type { AnswerForDraft, LlmDraftInput } from '@/ports/llm'

import { documentTexts } from '@/features/documents/repository'
import { readAnswers, readPatient } from '@/features/intake/repository'
import { answeredQuestions, contextFrom } from '@/features/interview/engine'
import { optionLabel, promptFor } from '@/features/interview/ontology'
import type { Question } from '@/features/interview/types'
import type { AnswerValue } from '@/features/interview/engine'

export type SummaryView = {
  readonly id: string
  readonly status: SummaryStatus
  readonly draftText: string | null
  readonly finalText: string | null
  readonly llmAdapter: string | null
  readonly llmModel: string | null
  readonly leftPremises: boolean
  readonly draftDurationMs: number | null
  readonly draftedAt: Date | null
  readonly acceptedAt: Date | null
  readonly acceptedByStaffId: string | null
}

const toView = (row: Summary): SummaryView => ({
  id: row.id,
  status: row.status as SummaryStatus,
  draftText: row.draftText === null ? null : safeDecrypt(row.draftText),
  finalText: row.finalText === null ? null : safeDecrypt(row.finalText),
  llmAdapter: row.llmAdapter,
  llmModel: row.llmModel,
  leftPremises: row.leftPremises,
  draftDurationMs: row.draftDurationMs,
  draftedAt: row.draftedAt,
  acceptedAt: row.acceptedAt,
  acceptedByStaffId: row.acceptedByStaffId,
})

export const findSummary = async (intakeId: string): Promise<SummaryView | null> => {
  const [row] = await db
    .select()
    .from(summaries)
    .where(eq(summaries.intakeId, intakeId))
    .limit(1)
  return row === undefined ? null : toView(row)
}

/**
 * Claim the drafting slot, or report that it is already claimed.
 *
 * One row per intake — `intakeId` is unique — so this is an upsert that only moves the
 * status to `drafting` when nothing has been accepted. Returning `false` rather than
 * throwing lets the enqueue route answer 200 with the existing state instead of a 409,
 * because a patient tapping "finish" twice has not made a mistake.
 */
export const beginDraft = async (intakeId: string): Promise<boolean> => {
  const existing = await findSummary(intakeId)
  if (existing !== null) {
    if (existing.status === SUMMARY_STATUS.accepted) return false
    if (existing.status === SUMMARY_STATUS.drafting) return false
    await db
      .update(summaries)
      .set({ status: SUMMARY_STATUS.drafting, updatedAt: new Date() })
      .where(eq(summaries.intakeId, intakeId))
    return true
  }

  await db
    .insert(summaries)
    .values({ intakeId, status: SUMMARY_STATUS.drafting })
    .onConflictDoNothing({ target: summaries.intakeId })
  return true
}

export type SaveDraftInput = {
  readonly text: string
  readonly adapter: string
  readonly model: string | null
  readonly leftPremises: boolean
  readonly durationMs: number
}

export const saveDraft = async (intakeId: string, input: SaveDraftInput): Promise<void> => {
  await db
    .update(summaries)
    .set({
      status: SUMMARY_STATUS.drafted,
      draftText: encrypt(input.text),
      llmAdapter: input.adapter,
      llmModel: input.model,
      leftPremises: input.leftPremises,
      draftDurationMs: input.durationMs,
      draftedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(summaries.intakeId, intakeId))
}

export const markDraftFailed = async (
  intakeId: string,
  adapter: string | null,
): Promise<void> => {
  await db
    .update(summaries)
    .set({
      status: SUMMARY_STATUS.failed,
      updatedAt: new Date(),
      ...(adapter === null ? {} : { llmAdapter: adapter }),
    })
    .where(eq(summaries.intakeId, intakeId))
}

export type AcceptInput = {
  readonly staffId: string
  /** The doctor's text. Absent means they accepted the draft unchanged. */
  readonly editedText?: string | null
  readonly reject?: boolean
}

/**
 * The doctor's decision.
 *
 * Three outcomes and all three are recorded: accepted as drafted, accepted after editing,
 * or rejected outright. `rejected` is not a failure state — a doctor who throws the draft
 * away and writes their own note has used this system correctly, and a design that could
 * not record that would be measuring only its own successes.
 *
 * `finalText` is set on an edit AND on an unchanged acceptance, copying the draft. The
 * copy is redundant and worth it: a reader of `finalText` gets the signed text without
 * having to know that null means "same as the draft", and a later draft regeneration
 * cannot retroactively change what was signed.
 */
export const decide = async (intakeId: string, input: AcceptInput): Promise<SummaryView> => {
  const existing = await findSummary(intakeId)
  if (existing === null) throw notFound({ message: 'there is no summary for this intake' })
  if (existing.status === SUMMARY_STATUS.accepted) {
    throw conflict({
      message: 'this summary has already been accepted',
      expose: true,
      details: { status: existing.status },
    })
  }
  if (input.reject === true) {
    const [row] = await db
      .update(summaries)
      .set({
        status: SUMMARY_STATUS.rejected,
        acceptedByStaffId: input.staffId,
        acceptedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(summaries.intakeId, intakeId))
      .returning()
    if (row === undefined) throw notFound({ message: 'that summary no longer exists' })
    return toView(row)
  }

  const edited = input.editedText ?? null
  const finalText = edited ?? existing.draftText
  if (finalText === null) {
    throw conflict({
      message: 'there is no draft to accept yet',
      expose: true,
      details: { status: existing.status },
    })
  }

  const [row] = await db
    .update(summaries)
    .set({
      status: SUMMARY_STATUS.accepted,
      finalText: encrypt(finalText),
      acceptedByStaffId: input.staffId,
      acceptedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(summaries.intakeId, intakeId))
    .returning()
  if (row === undefined) throw notFound({ message: 'that summary no longer exists' })
  return toView(row)
}

/**
 * Did the doctor change the text before signing it?
 *
 * Derived by comparing the two columns rather than stored. `SUMMARY_STATUS.edited` exists
 * in the schema for a doctor who saves a partial edit without accepting, and no route
 * writes it yet — the console's editor submits once. Recording "edited" as the terminal
 * status instead of `accepted` would have made the accepted set incomplete, and adding a
 * boolean column would duplicate what the two texts already say.
 *
 * [CHECK] before demo: decide whether the console needs autosave. If it does, this is the
 * function that has to stop being a comparison.
 */
export const wasEdited = (view: SummaryView): boolean =>
  view.finalText !== null &&
  view.draftText !== null &&
  view.finalText.trim() !== view.draftText.trim()

const answerToText = (question: Question, answer: AnswerValue): string => {
  const parts: string[] = []
  if (answer.codes.length > 0) {
    const labels = answer.codes.map((value) => {
      const option = question.options?.find((candidate) => candidate.value === value)
      return option === undefined ? value : optionLabel(option, 'en')
    })
    parts.push(labels.join(', '))
  }
  if (answer.number !== null) parts.push(String(answer.number))
  if (answer.text !== null && answer.text.trim().length > 0) parts.push(answer.text.trim())
  return parts.join(' — ')
}

/**
 * Assemble the model's input from the record.
 *
 * Only ANSWERED and currently VISIBLE questions are included: `answeredQuestions` walks
 * the engine's ordering, so a follow-up whose parent was later changed is left out rather
 * than being handed to the model as a fact about the patient.
 *
 * A patient's name is never included, and neither is their phone number or ABHA address.
 * The summary is about a presentation, not an identity, and the doctor already knows who
 * is in front of them — sending a name to a model buys nothing and would make every
 * adapter, including a cloud one, a place a patient's name has been.
 */
export const buildDraftInput = async (
  intakeId: string,
  locale: LanguageCode,
): Promise<LlmDraftInput> => {
  const [patient, answers, texts] = await Promise.all([
    readPatient(intakeId),
    readAnswers(intakeId),
    documentTexts(intakeId),
  ])

  const context = contextFrom(answers, { sex: patient.sex, ageYears: patient.ageYears })
  const forDraft: AnswerForDraft[] = answeredQuestions(context).map(({ question, answer }) => ({
    questionKey: question.key,
    prompt: promptFor(question, 'en'),
    answer: answerToText(question, answer),
  }))

  return {
    locale,
    ageYears: patient.ageYears,
    sex: patient.sex,
    answers: forDraft,
    documentTexts: texts,
  }
}
