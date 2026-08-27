import type { LanguageCode, Localized } from '@/lib/i18n/languages'

import { HISTORY_QUESTIONS } from './questions/history'
import { HPC_QUESTIONS } from './questions/hpc'
import { PERSONAL_QUESTIONS } from './questions/personal'
import { PRESENTING_QUESTIONS } from './questions/presenting'
import { SCREENING_QUESTIONS } from './questions/screening'
import { VITALS_QUESTIONS } from './questions/vitals'
import { SECTION, type Option, type Question, type SectionKey } from './types'

/**
 * What the patient is told about the wording of the questions they are reading.
 *
 * ── This used to leak a reviewer's note onto the patient's screen ─────────────
 * Every value here was the literal string `[CHECK] machine-drafted, not reviewed by a
 * native speaker`, and `view.ts` puts it in the API payload where `question-card.tsx`
 * renders it under the prompt. So a woman selecting Tamil saw, beneath each clinical
 * question, an English sentence beginning with a bracketed build-process marker. It
 * communicated nothing to her and looked like a defect in the software she was being
 * asked to trust with her symptoms.
 *
 * The honesty requirement is real and stays (§9, §12): five of the six shipped languages
 * are machine-drafted and the patient is entitled to know. But `[CHECK]` is addressed to
 * whoever reviews this repository, and the person standing at the kiosk is not that
 * person. So the claim is now made in the language it is a claim about.
 *
 * ── Why this is not `common.machineDrafted` ──────────────────────────────────
 * That string marks the *interface* chrome — buttons, headings, instructions. This one
 * marks the *clinical questions*, which are drafted from a different source and could be
 * reviewed on a different schedule. Merging them would let a native speaker sign off on
 * the button labels and silently clear the symptom wording too.
 *
 * `en` is `'source'`, a sentinel rather than a sentence: English is what the others were
 * translated from, so there is no claim to make. `view.ts` maps it to null.
 */
export const TRANSLATION_STATUS = {
  en: 'source',
  hi: 'ये सवाल मशीन से अनुवाद किए गए हैं। किसी जानकार ने अभी जाँचे नहीं हैं।',
  bn: 'এই প্রশ্নগুলি যন্ত্র দিয়ে অনুবাদ করা হয়েছে। এখনও কেউ যাচাই করেননি।',
  mr: 'हे प्रश्न यंत्राने भाषांतरित केले आहेत. कोणी तपासलेले नाहीत.',
  ta: 'இந்தக் கேள்விகள் இயந்திரம் மூலம் மொழிபெயர்க்கப்பட்டவை. இன்னும் யாரும் சரிபார்க்கவில்லை.',
  te: 'ఈ ప్రశ్నలు యంత్రం ద్వారా అనువదించబడ్డాయి. ఇంకా ఎవరూ తనిఖీ చేయలేదు.',
} as const

/**
 * The same fact, addressed to a reviewer instead of a patient.
 *
 * Kept as a separate exported constant so the `[CHECK]` marker §12 asks for is still
 * greppable in the source and still lands in the startup log — moving it out of
 * `TRANSLATION_STATUS` fixed the screen, and deleting it outright would have quietly
 * downgraded a known gap into an unrecorded one.
 *
 * The sentences above are themselves machine-drafted. That is the whole point: this
 * marker covers them too.
 */
export const PROMPT_REVIEW_STATUS =
  '[CHECK] question wording in hi, bn, mr, ta, te is machine-drafted and has not been read by a native speaker'

export type SectionDefinition = {
  readonly key: SectionKey
  readonly title: Localized
  readonly order: number
}

export const SECTIONS: readonly SectionDefinition[] = [
  {
    key: SECTION.presenting,
    order: 1,
    title: {
      en: 'Why you came today',
      hi: 'आप आज क्यों आए',
      bn: 'আজ কেন এসেছেন',
      mr: 'आज तुम्ही का आले',
      ta: 'இன்று ஏன் வந்தீர்கள்',
      te: 'ఈరోజు ఎందుకు వచ్చారు',
    },
  },
  {
    key: SECTION.hpc,
    order: 2,
    title: {
      en: 'More about it',
      hi: 'इसके बारे में और',
      bn: 'এ বিষয়ে আরও',
      mr: 'याबद्दल अधिक',
      ta: 'இதைப் பற்றி மேலும்',
      te: 'దీని గురించి మరింత',
    },
  },
  {
    key: SECTION.past,
    order: 3,
    title: {
      en: 'Illnesses you have had',
      hi: 'पहले हुई बीमारियाँ',
      bn: 'আগের অসুখ',
      mr: 'पूर्वीचे आजार',
      ta: 'முன்பு இருந்த நோய்கள்',
      te: 'గతంలో వచ్చిన అనారోగ్యాలు',
    },
  },
  {
    key: SECTION.medication,
    order: 4,
    title: {
      en: 'Medicines',
      hi: 'दवाएँ',
      bn: 'ওষুধ',
      mr: 'औषधे',
      ta: 'மருந்துகள்',
      te: 'మందులు',
    },
  },
  {
    key: SECTION.family,
    order: 5,
    title: {
      en: 'Your family',
      hi: 'आपका परिवार',
      bn: 'আপনার পরিবার',
      mr: 'तुमचे कुटुंब',
      ta: 'உங்கள் குடும்பம்',
      te: 'మీ కుటుంబం',
    },
  },
  {
    key: SECTION.personal,
    order: 6,
    title: {
      en: 'Your daily routine',
      hi: 'आपकी रोज की दिनचर्या',
      bn: 'আপনার দৈনন্দিন রুটিন',
      mr: 'तुमची रोजची दिनचर्या',
      ta: 'உங்கள் அன்றாட வழக்கம்',
      te: 'మీ రోజువారీ దినచర్య',
    },
  },
  {
    key: SECTION.vitals,
    order: 7,
    title: {
      en: 'Numbers, if you know them',
      hi: 'माप, अगर आपको पता हों',
      bn: 'মাপ, যদি জানা থাকে',
      mr: 'मोजमाप, माहीत असल्यास',
      ta: 'அளவுகள், தெரிந்திருந்தால்',
      te: 'కొలతలు, తెలిస్తే',
    },
  },
  {
    key: SECTION.screening,
    order: 8,
    title: {
      en: 'A few safety questions',
      hi: 'सुरक्षा के कुछ सवाल',
      bn: 'কয়েকটি সুরক্ষা প্রশ্ন',
      mr: 'सुरक्षेचे काही प्रश्न',
      ta: 'சில பாதுகாப்புக் கேள்விகள்',
      te: 'కొన్ని భద్రతా ప్రశ్నలు',
    },
  },
  {
    key: SECTION.closing,
    order: 9,
    title: {
      en: 'Anything else',
      hi: 'कुछ और',
      bn: 'আর কিছু',
      mr: 'आणखी काही',
      ta: 'வேறு எதுவும்',
      te: 'మరేదైనా',
    },
  },
]

export const QUESTIONS: readonly Question[] = [
  ...PRESENTING_QUESTIONS,
  ...HPC_QUESTIONS,
  ...HISTORY_QUESTIONS,
  ...PERSONAL_QUESTIONS,
  ...VITALS_QUESTIONS,
  ...SCREENING_QUESTIONS,
]

const buildIndex = (): ReadonlyMap<string, Question> => {
  const index = new Map<string, Question>()
  for (const question of QUESTIONS) {
    if (index.has(question.key)) {
      throw new Error(`ontology: duplicate question key ${question.key}`)
    }
    index.set(question.key, question)
  }

  const sectionKeys = new Set<string>(SECTIONS.map((section) => section.key))
  for (const question of QUESTIONS) {
    if (!sectionKeys.has(question.section)) {
      throw new Error(`ontology: ${question.key} sits in unknown section ${question.section}`)
    }
    for (const followUp of question.followUps ?? []) {
      if (!index.has(followUp)) {
        throw new Error(`ontology: ${question.key} follows up to unknown key ${followUp}`)
      }
    }
    const gate = question.visibleWhen?.answered
    if (gate) {
      const target = index.get(gate.key)
      if (!target) {
        throw new Error(`ontology: ${question.key} depends on unknown key ${gate.key}`)
      }
      const values = new Set((target.options ?? []).map((option) => option.value))
      const booleanTarget = target.type === 'boolean'
      for (const value of gate.oneOf) {
        if (booleanTarget) {
          if (value !== 'true' && value !== 'false') {
            throw new Error(
              `ontology: ${question.key} expects ${gate.key}=${value}, but that question is boolean`,
            )
          }
          continue
        }
        if (values.size > 0 && !values.has(value)) {
          throw new Error(`ontology: ${question.key} expects ${gate.key}=${value}, which is not an option`)
        }
      }
    }
    if (question.type === 'single' || question.type === 'multi') {
      if (!question.options || question.options.length === 0) {
        throw new Error(`ontology: ${question.key} is a choice question with no options`)
      }
      const seen = new Set<string>()
      for (const option of question.options) {
        if (seen.has(option.value)) {
          throw new Error(`ontology: ${question.key} repeats option value ${option.value}`)
        }
        seen.add(option.value)
      }
    }
    if (question.type === 'scale' && !question.scale) {
      throw new Error(`ontology: ${question.key} is a scale question with no scale`)
    }
    if (question.type === 'number' && !question.range) {
      throw new Error(`ontology: ${question.key} is a number question with no range`)
    }
    const bounds = question.visibleWhen?.ageYears
    if (bounds && bounds[0] > bounds[1]) {
      throw new Error(`ontology: ${question.key} has an inverted age window`)
    }
  }

  return index
}

export const QUESTION_BY_KEY = buildIndex()

export const SECTION_ORDER: readonly SectionKey[] = [...SECTIONS]
  .sort((a, b) => a.order - b.order)
  .map((section) => section.key)

export const questionsInSection = (section: SectionKey): readonly Question[] =>
  QUESTIONS.filter((question) => question.section === section)

export const getQuestion = (key: string): Question | undefined => QUESTION_BY_KEY.get(key)

export const requireQuestion = (key: string): Question => {
  const question = QUESTION_BY_KEY.get(key)
  if (!question) throw new Error(`ontology: unknown question key ${key}`)
  return question
}

const localizedText = (text: Localized, locale: LanguageCode): string => {
  const candidate = (text as Record<string, string | undefined>)[locale]
  return candidate ?? text.en
}

export const promptFor = (question: Question, locale: LanguageCode): string =>
  localizedText(question.prompt, locale)

export const helpFor = (question: Question, locale: LanguageCode): string | null =>
  question.help ? localizedText(question.help, locale) : null

export const optionLabel = (option: Option, locale: LanguageCode): string =>
  localizedText(option.label, locale)

export const sectionTitle = (section: SectionKey, locale: LanguageCode): string => {
  const definition = SECTIONS.find((candidate) => candidate.key === section)
  if (!definition) throw new Error(`ontology: unknown section ${section}`)
  return localizedText(definition.title, locale)
}

export const VOICE_QUESTION_KEYS: readonly string[] = QUESTIONS.filter(
  (question) => question.voice,
).map((question) => question.key)

export const REQUIRED_QUESTION_KEYS: readonly string[] = QUESTIONS.filter(
  (question) => question.required,
).map((question) => question.key)

export { SECTION, type Option, type Question, type SectionKey }
