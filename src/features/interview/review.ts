/**
 * The interview as a list the patient can read back.
 *
 * ── Why this is rendered on the server ───────────────────────────────────────
 * An `AnswerEcho` carries codes, not words: `['burning', 'dull']`, `['true']`,
 * `['lower-back']`. Turning those into a sentence needs the ontology's option labels, the
 * body-region vocabulary and the yes/no copy — which together are the whole six-language
 * content bundle. `view.ts` already refuses to ship that to the panel, for the same two
 * reasons that apply here: the first paint on a slow kiosk board, and the client-side
 * fallback chain that could quietly put Hindi on a Tamil screen.
 *
 * So the review screen receives strings it can only display. It cannot compute a different
 * answer text than the one the doctor's console will compute, because neither of them
 * computes it.
 *
 * ── Every visible question appears, answered or not ──────────────────────────
 * The list is `visibleQuestions`, not the answers. A patient checking their answers needs
 * to see the questions they skipped — that is most of the value of the screen — and the
 * screen says `notAnswered` rather than hiding the row. Invisible questions are absent
 * because they were never asked; showing a withdrawn follow-up would ask the patient to
 * account for something the machine decided not to raise.
 *
 * ── No option codes reach the browser here ───────────────────────────────────
 * `answer` is prose. The kiosk needs `questionKey` to navigate back to a question and
 * nothing else, so a screenshot of this screen carries the patient's words rather than a
 * vocabulary that reads as a coded finding.
 */

import { BODY_REGIONS } from '@/content/body-regions'
import { copy } from '@/content/ui'
import { localize, type LanguageCode, type Localized } from '@/lib/i18n/languages'

import { visibleQuestions } from './engine'
import { optionLabel, promptFor, sectionTitle } from './ontology'
import type { LoadedInterview } from './state'
import type { Question } from './types'
import type { AnswerEcho } from './view'

export type ReviewLine = {
  readonly questionKey: string
  readonly section: string
  readonly sectionTitle: string
  readonly prompt: string
  /** The patient's answer as words, or null when they passed the question. */
  readonly answer: string | null
  readonly required: boolean
  readonly hasAudio: boolean
}

const BODY_REGION_LABEL: ReadonlyMap<string, Localized> = new Map(
  BODY_REGIONS.map((region) => [region.code, region.label]),
)

/**
 * Codes to words, with the code itself as the last resort.
 *
 * A code that matches no option is not an error worth throwing on: `PUT /api/answers`
 * deliberately does not validate `selectedCodes` against the question's options, so a
 * value from an older version of the ontology can outlive it in the database. Printing the
 * raw code is ugly and honest; dropping it would silently shorten the patient's answer.
 */
const codesToWords = (
  question: Question,
  codes: readonly string[],
  locale: LanguageCode,
): readonly string[] =>
  codes.map((code) => {
    const option = (question.options ?? []).find((candidate) => candidate.value === code)
    if (option !== undefined) return optionLabel(option, locale)
    const region = BODY_REGION_LABEL.get(code)
    if (region !== undefined) return localize(region, locale)
    return code
  })

const answerWords = (
  question: Question,
  answer: AnswerEcho | undefined,
  locale: LanguageCode,
): string | null => {
  if (answer === undefined) return null

  if (answer.text !== null && answer.text.trim() !== '') return answer.text.trim()

  if (answer.number !== null) {
    if (question.range !== undefined) {
      return `${answer.number} ${localize(question.range.unit, locale)}`
    }
    /**
     * A scale reads with its ceiling. "7" alone is meaningless on a screen the patient is
     * checking for mistakes; "7 / 10" is the thing they set the slider to.
     */
    if (question.scale !== undefined) return `${answer.number} / ${question.scale.max}`
    return String(answer.number)
  }

  if (question.type === 'boolean') {
    const common = copy('common', locale)
    if (answer.codes.includes('true')) return common.yes
    if (answer.codes.includes('false')) return common.no
    return null
  }

  if (answer.codes.length === 0) return null
  return codesToWords(question, answer.codes, locale).join(', ')
}

export const reviewLines = (loaded: LoadedInterview): readonly ReviewLine[] => {
  const byKey = new Map(loaded.answers.map((answer) => [answer.questionKey, answer]))

  return visibleQuestions(loaded.context).map((question) => {
    const answer = byKey.get(question.key)
    return {
      questionKey: question.key,
      section: question.section,
      sectionTitle: sectionTitle(question.section, loaded.locale),
      prompt: promptFor(question, loaded.locale),
      answer: answerWords(question, answer, loaded.locale),
      required: question.required,
      hasAudio: answer?.hasAudio ?? false,
    }
  })
}
