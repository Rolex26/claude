import type { Localized } from '@/lib/i18n/languages'

import { QUESTION_BY_KEY } from './ontology'

/**
 * SOCRATES — the standard modern mnemonic for characterising a symptom.
 *
 * This file does not add questions. It records which ontology keys cover which
 * letter, so a doctor can see at a glance that nothing was skipped and a test can
 * fail when a rewrite quietly drops the "radiates" question.
 */

export const SOCRATES_LETTERS = [
  'site',
  'onset',
  'character',
  'radiation',
  'associated',
  'timing',
  'exacerbating',
  'severity',
] as const

export type SocratesLetter = (typeof SOCRATES_LETTERS)[number]

export type SocratesEntry = {
  readonly letter: SocratesLetter
  readonly label: Localized
  readonly questionKeys: readonly string[]
}

export const SOCRATES: readonly SocratesEntry[] = [
  {
    letter: 'site',
    label: {
      en: 'Where it is',
      hi: 'कहाँ है',
      bn: 'কোথায়',
      mr: 'कुठे आहे',
      ta: 'எங்கே உள்ளது',
      te: 'ఎక్కడ ఉంది',
    },
    questionKeys: ['presenting.site'],
  },
  {
    letter: 'onset',
    label: {
      en: 'How it started',
      hi: 'कैसे शुरू हुआ',
      bn: 'কীভাবে শুরু হয়েছে',
      mr: 'कसे सुरू झाले',
      ta: 'எப்படி தொடங்கியது',
      te: 'ఎలా మొదలైంది',
    },
    questionKeys: ['hpc.onset', 'presenting.duration'],
  },
  {
    letter: 'character',
    label: {
      en: 'What it feels like',
      hi: 'कैसा महसूस होता है',
      bn: 'কেমন অনুভব হয়',
      mr: 'कसे वाटते',
      ta: 'எப்படி உணரப்படுகிறது',
      te: 'ఎలా అనిపిస్తుంది',
    },
    questionKeys: ['hpc.character'],
  },
  {
    letter: 'radiation',
    label: {
      en: 'Where it spreads',
      hi: 'कहाँ तक फैलता है',
      bn: 'কোথায় ছড়ায়',
      mr: 'कुठवर पसरते',
      ta: 'எங்கு பரவுகிறது',
      te: 'ఎక్కడికి వ్యాపిస్తుంది',
    },
    questionKeys: ['hpc.radiation'],
  },
  {
    letter: 'associated',
    label: {
      en: 'What comes with it',
      hi: 'साथ में क्या होता है',
      bn: 'সঙ্গে আর কী হয়',
      mr: 'सोबत काय होते',
      ta: 'உடன் என்ன வருகிறது',
      te: 'దానితో పాటు ఏమి వస్తుంది',
    },
    questionKeys: ['hpc.associated'],
  },
  {
    letter: 'timing',
    label: {
      en: 'When it happens',
      hi: 'कब होता है',
      bn: 'কখন হয়',
      mr: 'केव्हा होते',
      ta: 'எப்போது ஏற்படுகிறது',
      te: 'ఎప్పుడు వస్తుంది',
    },
    questionKeys: ['hpc.pattern', 'hpc.progression'],
  },
  {
    letter: 'exacerbating',
    label: {
      en: 'What changes it',
      hi: 'किससे बदलता है',
      bn: 'কীসে বদলায়',
      mr: 'कशाने बदलते',
      ta: 'எதனால் மாறுகிறது',
      te: 'దేనితో మారుతుంది',
    },
    questionKeys: ['hpc.aggravating', 'hpc.relieving', 'hpc.trigger'],
  },
  {
    letter: 'severity',
    label: {
      en: 'How bad it is',
      hi: 'कितना गंभीर है',
      bn: 'কতটা খারাপ',
      mr: 'किती तीव्र आहे',
      ta: 'எவ்வளவு கடுமையானது',
      te: 'ఎంత తీవ్రంగా ఉంది',
    },
    questionKeys: ['presenting.severity'],
  },
]

const validate = (): void => {
  const covered = new Set<SocratesLetter>()
  for (const entry of SOCRATES) {
    if (covered.has(entry.letter)) throw new Error(`socrates: duplicate letter ${entry.letter}`)
    covered.add(entry.letter)
    if (entry.questionKeys.length === 0) {
      throw new Error(`socrates: ${entry.letter} has no question`)
    }
    for (const key of entry.questionKeys) {
      if (!QUESTION_BY_KEY.has(key)) {
        throw new Error(`socrates: ${entry.letter} points at unknown question key ${key}`)
      }
    }
  }
  for (const letter of SOCRATES_LETTERS) {
    if (!covered.has(letter)) throw new Error(`socrates: ${letter} is not covered`)
  }
}

validate()

export const SOCRATES_BY_LETTER: ReadonlyMap<SocratesLetter, SocratesEntry> = new Map(
  SOCRATES.map((entry) => [entry.letter, entry]),
)

export const SOCRATES_QUESTION_KEYS: readonly string[] = [
  ...new Set(SOCRATES.flatMap((entry) => entry.questionKeys)),
]

export const lettersForQuestion = (key: string): readonly SocratesLetter[] =>
  SOCRATES.filter((entry) => entry.questionKeys.includes(key)).map((entry) => entry.letter)
