/**
 * The patient-facing projection of a question.
 *
 * One place turns a `Question` from the ontology plus a locale plus the consent state
 * into the JSON the kiosk renders. Both `GET /api/interview` and the answer route return
 * this shape, so the panel has one renderer and there is no second copy of the "may this
 * question be spoken" rule.
 *
 * ── Voice is gated here, not in the component ────────────────────────────────
 * `canSpeak` is three conditions and all of them must hold:
 *
 *   question.voice     the question is one a person can sensibly answer out loud.
 *                      "Point to where it hurts" is not.
 *   voice_input        the patient granted the consent scope. Off by default, like
 *                      every scope.
 *   voiceAvailable     the SELECTED recogniser can transcribe THIS language. Passed
 *                      in rather than read here, because the answer comes from
 *                      `voiceCaptureEnabled()` in the adapter registry, which reads
 *                      `env` — and this module's types are imported by Client
 *                      Components, so it must stay free of any server-only import.
 *
 * The third one is the newest and the least obvious. With `ASR_ADAPTER=whisper` the
 * on-premise sidecar loads an English-only checkpoint, and an English-only model fed
 * Hindi speech does not error — it returns confident English-looking words that reach
 * a doctor formatted exactly like a real transcript. So: voice is English-only today,
 * every language types, and no language gets a silently-degraded transcript.
 *
 * The kiosk shows a microphone only when `canSpeak` is true, and `POST /api/audio`
 * independently re-checks both the consent and the language — a UI check alone would
 * be a suggestion, and a server check alone would show patients a microphone that
 * errors when tapped.
 *
 * ── Localisation is resolved server-side ─────────────────────────────────────
 * The payload carries strings, not `Localized` objects. Shipping the whole six-language
 * bundle to a kiosk that has selected one language wastes the first paint on a slow
 * panel, and it invites a client-side fallback chain that could silently show Hindi to a
 * Tamil speaker. `promptFor` falls back to English exactly once, in the ontology, where
 * that decision is documented.
 *
 * ── The translation marker travels with the text ─────────────────────────────
 * `translationStatus` is the ontology's patient-facing note for this locale: a sentence,
 * in that locale, saying the questions were machine-translated and nobody has checked
 * them. It is in the payload rather than only in the source so a demo cannot present
 * unreviewed machine translation as finished work — the kiosk renders a small marker, and
 * §12's honesty rule survives contact with the screen.
 *
 * It carried the reviewer-facing `[CHECK] …` string until recently, which meant a Tamil
 * speaker read an English build marker under every clinical question. See
 * `TRANSLATION_STATUS` and `PROMPT_REVIEW_STATUS` in `./ontology` for the split.
 */

import type { GrantMap } from '@/features/consent'
import { CONSENT_SCOPE } from '@/db/schema'
import { localize, type LanguageCode } from '@/lib/i18n/languages'

import type { AnswerView } from '@/features/intake/repository'
import {
  TRANSLATION_STATUS,
  helpFor,
  optionLabel,
  promptFor,
  sectionTitle,
} from './ontology'
import type { Question } from './types'

export type OptionView = {
  readonly value: string
  readonly label: string
  readonly exclusive: boolean
}

export type QuestionView = {
  readonly key: string
  readonly section: string
  readonly sectionTitle: string
  readonly type: string
  readonly prompt: string
  readonly help: string | null
  readonly required: boolean
  readonly canSpeak: boolean
  readonly options: readonly OptionView[]
  readonly scale: {
    readonly min: number
    readonly max: number
    readonly minLabel: string
    readonly maxLabel: string
  } | null
  readonly range: { readonly min: number; readonly max: number; readonly unit: string } | null
  readonly translationStatus: string
}

export const toQuestionView = (
  question: Question,
  locale: LanguageCode,
  consent: GrantMap,
  voiceAvailable: boolean,
): QuestionView => ({
  key: question.key,
  section: question.section,
  sectionTitle: sectionTitle(question.section, locale),
  type: question.type,
  prompt: promptFor(question, locale),
  help: helpFor(question, locale),
  required: question.required,
  canSpeak: question.voice && consent[CONSENT_SCOPE.voiceInput] && voiceAvailable,
  options: (question.options ?? []).map((option) => ({
    value: option.value,
    label: optionLabel(option, locale),
    exclusive: option.exclusive ?? false,
  })),
  scale:
    question.scale === undefined
      ? null
      : {
          min: question.scale.min,
          max: question.scale.max,
          minLabel: localize(question.scale.minLabel, locale),
          maxLabel: localize(question.scale.maxLabel, locale),
        },
  range:
    question.range === undefined
      ? null
      : {
          min: question.range.min,
          max: question.range.max,
          unit: localize(question.range.unit, locale),
        },
  translationStatus: TRANSLATION_STATUS[locale as keyof typeof TRANSLATION_STATUS],
})

export type AnswerEcho = {
  readonly questionKey: string
  readonly text: string | null
  readonly codes: readonly string[]
  readonly number: number | null
  readonly inputMode: string
  readonly confirmedByPatient: boolean
  readonly hasAudio: boolean
}

/**
 * What a saved answer looks like coming back to the patient.
 *
 * `hasAudio` rather than the clip id. The kiosk needs to know whether to draw the
 * playback affordance; handing it the id would give a shared browser a handle to a
 * recording, and the audio stream route resolves the clip from the session's intake
 * instead.
 */
export const toAnswerEcho = (answer: AnswerView): AnswerEcho => ({
  questionKey: answer.questionKey,
  text: answer.text,
  codes: answer.codes,
  number: answer.number,
  inputMode: answer.inputMode,
  confirmedByPatient: answer.confirmedByPatient,
  hasAudio: answer.audioClipId !== null,
})
