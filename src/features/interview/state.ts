/**
 * One read of the interview, assembled for the kiosk.
 *
 * Three routes need the same thing — `GET /api/interview`, `PUT /api/answers` and
 * `POST /api/interview/advance` all answer with "here is where you are now" — and each
 * needs patient details, every answer, the consent map and the red-flag state to compute
 * it. Building that in one place keeps the three responses identical in shape, which is
 * what lets the kiosk render from any of them without a special case.
 *
 * ── What the patient is told about a red flag ────────────────────────────────
 * `notice` carries the rule's `patientNotice` and nothing else: no rule id, no
 * `staffLabel`, no severity word beyond the one that decides which sentence appears.
 * `SEE_THE_DESK` and `TELL_SOMEONE_NOW` are routing instructions — go and speak to a
 * human — and per `src/db/schema/clinical.ts` a red flag is explicitly not a diagnosis.
 * Sending `chest-pain-now` to the browser would let a kiosk screen, a screenshot or a
 * bystander read a symptom name off the panel and treat it as a finding.
 *
 * The interview does not stop when a flag fires. A patient told to see the desk may
 * still be waiting, and the questions they answer while waiting are the ones the doctor
 * will want. Blocking the panel would trade a complete history for a dramatic gesture.
 *
 * ── Progress is over VISIBLE questions ──────────────────────────────────────
 * `progress.visible` grows as follow-ups unlock, so the ratio can move backwards. That
 * is honest — the interview genuinely got longer because the patient reported something
 * that needs following up — and it is why the kiosk shows section pips rather than a
 * single percentage bar that would appear to lose ground.
 */

import { CONSENT_SCOPE } from '@/db/schema'
import { voiceCaptureEnabled } from '@/adapters/registry'
import { currentGrants, type GrantMap } from '@/features/consent'
import { readAnswers, readPatient } from '@/features/intake/repository'
import { localize, type LanguageCode } from '@/lib/i18n/languages'

import {
  canFinish,
  contextFrom,
  isVisible,
  missingRequired,
  nextQuestion,
  progress,
  questionAfter,
  questionBefore,
  sectionProgress,
  type InterviewContext,
  type Progress,
  type SectionProgress,
} from './engine'
import { QUESTION_BY_KEY, sectionTitle } from './ontology'
import { RULE_BY_ID, highestSeverity, type Firing } from './red-flags'
import type { Question } from './types'
import type { RedFlagSeverity } from '@/db/schema'
import { toAnswerEcho, toQuestionView, type AnswerEcho, type QuestionView } from './view'

export type InterviewNotice = {
  readonly severity: RedFlagSeverity
  readonly text: string
}

export type SectionView = {
  readonly section: string
  readonly title: string
  readonly visible: number
  readonly answered: number
  readonly complete: boolean
}

export type InterviewState = {
  readonly question: QuestionView | null
  readonly progress: Progress
  readonly sections: readonly SectionView[]
  readonly answers: readonly AnswerEcho[]
  readonly missingRequired: readonly string[]
  readonly canFinish: boolean
  readonly consent: GrantMap
  readonly notice: InterviewNotice | null
}

export type LoadedInterview = {
  readonly context: InterviewContext
  readonly locale: LanguageCode
  readonly consent: GrantMap
  readonly answers: readonly AnswerEcho[]
}

/**
 * Everything the engine needs, read once.
 *
 * `readPatient` is here for `sex` and `ageYears` alone — the two fields the visibility
 * gates depend on. It decrypts a name and a phone number we then discard, which is
 * wasteful and deliberate: a narrower query would be a second place that has to know
 * which columns are gate inputs, and that duplication is how a gate silently stops
 * working when a question adds a new one.
 */
export const load = async (intakeId: string, locale: LanguageCode): Promise<LoadedInterview> => {
  const [patient, answers, consent] = await Promise.all([
    readPatient(intakeId),
    readAnswers(intakeId),
    currentGrants(intakeId),
  ])

  return {
    context: contextFrom(answers, { sex: patient.sex, ageYears: patient.ageYears }),
    locale,
    consent,
    answers: answers.map(toAnswerEcho),
  }
}

const noticeFor = (
  firings: readonly Firing[],
  locale: LanguageCode,
): InterviewNotice | null => {
  const severity = highestSeverity(firings)
  if (severity === null) return null
  const firing = firings.find((candidate) => candidate.severity === severity)
  const rule = firing === undefined ? undefined : RULE_BY_ID.get(firing.ruleId)
  if (rule === undefined) return null
  return { severity, text: localize(rule.patientNotice, locale) }
}

const sectionsFor = (
  rows: readonly SectionProgress[],
  locale: LanguageCode,
): readonly SectionView[] =>
  rows.map((row) => ({
    section: row.section,
    title: sectionTitle(row.section, locale),
    visible: row.visible,
    answered: row.answered,
    complete: row.complete,
  }))

/**
 * The state to send back, focused on `question`.
 *
 * Callers pass the question explicitly rather than letting this recompute it, because
 * "where should the patient be" differs by route: a fresh load lands on the first gap,
 * an answer moves one step forward from the question just answered, and back navigation
 * moves one step the other way. Recomputing here would collapse all three into "first
 * unanswered", which would make the back button impossible.
 */
export const stateFor = (
  loaded: LoadedInterview,
  question: Question | null,
  firings: readonly Firing[],
): InterviewState => ({
  question:
    question === null
      ? null
      : toQuestionView(
          question,
          loaded.locale,
          loaded.consent,
          /**
           * Computed here rather than inside `toQuestionView` because it reads `env`
           * through the adapter registry, and `view.ts` exports types that Client
           * Components import. It is a synchronous read of a constant — see
           * `asrLanguages()` — so calling it per state build costs nothing.
           *
           * The answer is per LANGUAGE, not per question: with `ASR_ADAPTER=whisper`
           * the on-premise recogniser is English-only, so a Hindi interview gets no
           * microphone on any question. Voice is English-only today, every language
           * types, and no language gets a silently-degraded transcript.
           */
          voiceCaptureEnabled(loaded.locale),
        ),
  progress: progress(loaded.context),
  sections: sectionsFor(sectionProgress(loaded.context), loaded.locale),
  answers: loaded.answers,
  missingRequired: missingRequired(loaded.context),
  canFinish: canFinish(loaded.context),
  consent: loaded.consent,
  notice: noticeFor(firings, loaded.locale),
})

/** Where a patient who just opened or resumed the interview should land. */
export const currentQuestion = (loaded: LoadedInterview): Question | null =>
  nextQuestion(loaded.context)

/**
 * Resolve a navigation request against the live context.
 *
 * `fromKey` is what the CLIENT believes it is on, so it is untrusted twice over: it may
 * name a question that never existed, and it may name one that has since become
 * invisible. An unknown key falls through to the first gap rather than erroring, because
 * a stale tab is a normal event in a waiting room and a 400 would strand the patient on
 * a screen with no way forward.
 *
 * ── Backing off the front stays put ─────────────────────────────────────────
 * `questionBefore` answers null at the start of the interview, and to the kiosk a null
 * question means one thing: there is nothing left to ask. Passing that through would tell
 * a patient who pressed back on the very first question that they had finished — with
 * nothing answered. So back from the first visible question returns that question.
 *
 * ── `to` jumps, but only to a question that is still visible ─────────────────
 * The review screen names a question directly. An invisible one falls through to the
 * first gap rather than being opened, because a question the gates have withdrawn is one
 * the patient should no longer be asked — the review list they tapped was rendered before
 * their last edit changed which follow-ups apply.
 */
export const navigate = (
  loaded: LoadedInterview,
  direction: 'next' | 'back' | 'to',
  fromKey: string | undefined,
): Question | null => {
  if (fromKey === undefined || !QUESTION_BY_KEY.has(fromKey)) return nextQuestion(loaded.context)
  if (direction === 'to') {
    const target = QUESTION_BY_KEY.get(fromKey)
    return target !== undefined && isVisible(target, loaded.context)
      ? target
      : nextQuestion(loaded.context)
  }
  if (direction === 'back') {
    return questionBefore(loaded.context, fromKey) ?? QUESTION_BY_KEY.get(fromKey) ?? null
  }
  return questionAfter(loaded.context, fromKey)
}

/**
 * Whether the microphone may be offered on this intake, in this language.
 *
 * Both halves, because either alone is wrong. Consent alone offered a microphone in
 * Hindi to a deployment whose recogniser only speaks English; language alone would
 * offer one to a patient who declined voice input.
 *
 * The two are still checked SEPARATELY in `POST /api/audio`, deliberately — a refusal
 * needs to say which reason applies, and `CONSENT_REQUIRED` and
 * `LANGUAGE_UNSUPPORTED` have different copy and different HTTP statuses. This
 * combined form is for callers that only need the yes/no.
 */
export const voiceAllowed = (consent: GrantMap, locale: LanguageCode): boolean =>
  consent[CONSENT_SCOPE.voiceInput] && voiceCaptureEnabled(locale)
