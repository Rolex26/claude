import type { InputMode, Sex } from '@/db/schema/intake'

import { QUESTIONS, QUESTION_BY_KEY, SECTIONS, SECTION_ORDER } from './ontology'
import type { Question, SectionKey } from './types'

export type AnswerValue = {
  readonly questionKey: string
  readonly text: string | null
  readonly codes: readonly string[]
  readonly number: number | null
  readonly inputMode: InputMode
  readonly confirmedByPatient: boolean
}

export type InterviewContext = {
  readonly sex: Sex | null
  readonly ageYears: number | null
  readonly answers: ReadonlyMap<string, AnswerValue>
}

export const emptyContext = (): InterviewContext => ({
  sex: null,
  ageYears: null,
  answers: new Map(),
})

export const contextFrom = (
  answers: readonly AnswerValue[],
  patient: { readonly sex?: Sex | null; readonly ageYears?: number | null } = {},
): InterviewContext => ({
  sex: patient.sex ?? null,
  ageYears: patient.ageYears ?? null,
  answers: new Map(answers.map((answer) => [answer.questionKey, answer])),
})

export const isAnswered = (answer: AnswerValue | undefined): boolean => {
  if (!answer) return false
  if (answer.number !== null) return true
  if (answer.codes.length > 0) return true
  return (answer.text ?? '').trim().length > 0
}

const PARENT_OF: ReadonlyMap<string, string> = (() => {
  const parents = new Map<string, string>()
  for (const question of QUESTIONS) {
    for (const child of question.followUps ?? []) {
      const existing = parents.get(child)
      if (existing && existing !== question.key) {
        throw new Error(`engine: ${child} is a follow-up of both ${existing} and ${question.key}`)
      }
      parents.set(child, question.key)
    }
  }
  for (const [child, parent] of parents) {
    const seen = new Set<string>([child])
    let cursor: string | undefined = parent
    while (cursor) {
      if (seen.has(cursor)) throw new Error(`engine: follow-up cycle at ${cursor}`)
      seen.add(cursor)
      cursor = parents.get(cursor)
    }
  }
  return parents
})()

const gateAllows = (question: Question, context: InterviewContext): boolean => {
  const gate = question.visibleWhen
  if (!gate) return true

  if (gate.sex) {
    if (!context.sex) return false
    if (!gate.sex.includes(context.sex)) return false
  }

  if (gate.ageYears) {
    if (context.ageYears === null) return false
    const [low, high] = gate.ageYears
    if (context.ageYears < low || context.ageYears > high) return false
  }

  if (gate.answered) {
    const source = context.answers.get(gate.answered.key)
    if (!isAnswered(source)) return false
    const chosen = new Set<string>(source?.codes ?? [])
    if (source?.text) chosen.add(source.text)
    if (source?.number !== null && source?.number !== undefined) chosen.add(String(source.number))
    if (!gate.answered.oneOf.some((value) => chosen.has(value))) return false
  }

  return true
}

export const isVisible = (question: Question, context: InterviewContext): boolean => {
  if (!gateAllows(question, context)) return false

  const parentKey = PARENT_OF.get(question.key)
  if (!parentKey) return true

  const parent = QUESTION_BY_KEY.get(parentKey)
  if (!parent) return false
  if (!isVisible(parent, context)) return false
  return isAnswered(context.answers.get(parentKey))
}

const SECTION_RANK: ReadonlyMap<SectionKey, number> = new Map(
  SECTION_ORDER.map((section, position) => [section, position]),
)

const ORDERED_QUESTIONS: readonly Question[] = [...QUESTIONS]
  .map((question, position) => ({ question, position }))
  .sort((a, b) => {
    const sectionDelta =
      (SECTION_RANK.get(a.question.section) ?? 0) - (SECTION_RANK.get(b.question.section) ?? 0)
    return sectionDelta !== 0 ? sectionDelta : a.position - b.position
  })
  .map((entry) => entry.question)

export const visibleQuestions = (context: InterviewContext): readonly Question[] =>
  ORDERED_QUESTIONS.filter((question) => isVisible(question, context))

export const nextQuestion = (context: InterviewContext): Question | null => {
  for (const question of ORDERED_QUESTIONS) {
    if (!isVisible(question, context)) continue
    if (!isAnswered(context.answers.get(question.key))) return question
  }
  return null
}

/**
 * The visible question immediately after `fromKey`, answered or not.
 *
 * Distinct from `nextQuestion`, which finds the first UNANSWERED one. Both are needed:
 * the interview lands a returning patient on their first gap, while tapping "continue"
 * on an already-answered question they navigated back to should move one step forward
 * rather than jumping them to the end.
 *
 * A `fromKey` that is not currently visible returns the first unanswered question. That
 * happens when an answer stops satisfying a gate — the patient was on a follow-up and
 * then changed the parent — and dropping them back into the flow is the only sensible
 * recovery.
 */
export const questionAfter = (
  context: InterviewContext,
  fromKey: string,
): Question | null => {
  const visible = visibleQuestions(context)
  const index = visible.findIndex((question) => question.key === fromKey)
  if (index === -1) return nextQuestion(context)
  return visible[index + 1] ?? null
}

/** The visible question immediately before `fromKey`, or null at the start. */
export const questionBefore = (
  context: InterviewContext,
  fromKey: string,
): Question | null => {
  const visible = visibleQuestions(context)
  const index = visible.findIndex((question) => question.key === fromKey)
  if (index <= 0) return null
  return visible[index - 1] ?? null
}

export const missingRequired = (context: InterviewContext): readonly string[] =>
  ORDERED_QUESTIONS.filter(
    (question) =>
      question.required &&
      isVisible(question, context) &&
      !isAnswered(context.answers.get(question.key)),
  ).map((question) => question.key)

export const canFinish = (context: InterviewContext): boolean => missingRequired(context).length === 0

export type Progress = {
  readonly answered: number
  readonly visible: number
  readonly ratio: number
  readonly requiredRemaining: number
  readonly currentSection: SectionKey | null
}

export const progress = (context: InterviewContext): Progress => {
  const visible = visibleQuestions(context)
  const answered = visible.filter((question) => isAnswered(context.answers.get(question.key))).length
  const current = nextQuestion(context)
  return {
    answered,
    visible: visible.length,
    ratio: visible.length === 0 ? 0 : answered / visible.length,
    requiredRemaining: missingRequired(context).length,
    currentSection: current?.section ?? null,
  }
}

export type SectionProgress = {
  readonly section: SectionKey
  readonly visible: number
  readonly answered: number
  readonly complete: boolean
}

export const sectionProgress = (context: InterviewContext): readonly SectionProgress[] => {
  const visible = visibleQuestions(context)
  return SECTIONS.map((definition) => {
    const inSection = visible.filter((question) => question.section === definition.key)
    const answered = inSection.filter((question) => isAnswered(context.answers.get(question.key)))
      .length
    return {
      section: definition.key,
      visible: inSection.length,
      answered,
      complete: inSection.length > 0 && answered === inSection.length,
    }
  })
}

export const answeredQuestions = (
  context: InterviewContext,
): readonly { readonly question: Question; readonly answer: AnswerValue }[] =>
  ORDERED_QUESTIONS.flatMap((question) => {
    const answer = context.answers.get(question.key)
    return isAnswered(answer) && answer ? [{ question, answer }] : []
  })

export const stranded = (context: InterviewContext): readonly string[] =>
  [...context.answers.keys()].filter((key) => {
    const question = QUESTION_BY_KEY.get(key)
    return !question || !isVisible(question, context)
  })
