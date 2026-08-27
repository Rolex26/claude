import type { Localized } from '@/lib/i18n/languages'

import type { CollectedBy } from './dashavidha'
import { QUESTION_BY_KEY } from './ontology'

/**
 * Ashtavidha Pariksha — the eight-fold examination.
 *
 * Six of the eight need a clinician's hands and eyes. A kiosk cannot read a pulse,
 * look at a tongue, or judge appearance, and pretending otherwise would be the
 * exact failure this system is built to avoid. Only Mutra and Mala are
 * patient-reportable, and only as a report.
 *
 * §5: none of this vocabulary reaches a patient screen, and no kiosk scene is named
 * after any of it. This map exists so the doctor's console can show what the kiosk
 * did and did not cover.
 */

export const ASHTAVIDHA_ASPECTS = [
  'nadi',
  'mutra',
  'mala',
  'jihva',
  'shabda',
  'sparsha',
  'drik',
  'akriti',
] as const

export type AshtavidhaAspect = (typeof ASHTAVIDHA_ASPECTS)[number]

export type AshtavidhaEntry = {
  readonly aspect: AshtavidhaAspect
  readonly traditionalTerm: string
  readonly plainLabel: Localized
  readonly collectedBy: CollectedBy
  readonly questionKeys: readonly string[]
  readonly note: string | null
}

export const ASHTAVIDHA: readonly AshtavidhaEntry[] = [
  {
    aspect: 'nadi',
    traditionalTerm: 'Nadi',
    plainLabel: {
      en: 'Pulse',
      hi: 'नाड़ी',
      bn: 'নাড়ি',
      mr: 'नाडी',
      ta: 'நாடி',
      te: 'నాడి',
    },
    collectedBy: 'clinician',
    questionKeys: [],
    note: 'Read by the physician at the wrist. The kiosk has no business here.',
  },
  {
    aspect: 'mutra',
    traditionalTerm: 'Mutra',
    plainLabel: {
      en: 'Urine',
      hi: 'पेशाब',
      bn: 'প্রস্রাব',
      mr: 'लघवी',
      ta: 'சிறுநீர்',
      te: 'మూత్రం',
    },
    collectedBy: 'kiosk',
    questionKeys: ['personal.urine'],
    note: 'The patient reports a change. Any actual examination is still the clinician’s.',
  },
  {
    aspect: 'mala',
    traditionalTerm: 'Mala',
    plainLabel: {
      en: 'Stool',
      hi: 'शौच',
      bn: 'পায়খানা',
      mr: 'शौच',
      ta: 'மலம்',
      te: 'మలం',
    },
    collectedBy: 'kiosk',
    questionKeys: ['personal.bowel'],
    note: 'Self-reported pattern only.',
  },
  {
    aspect: 'jihva',
    traditionalTerm: 'Jihva',
    plainLabel: {
      en: 'Tongue',
      hi: 'जीभ',
      bn: 'জিভ',
      mr: 'जीभ',
      ta: 'நாக்கு',
      te: 'నాలుక',
    },
    collectedBy: 'clinician',
    questionKeys: [],
    note: 'Looked at by the physician.',
  },
  {
    aspect: 'shabda',
    traditionalTerm: 'Shabda',
    plainLabel: {
      en: 'Voice',
      hi: 'आवाज़',
      bn: 'কণ্ঠস্বর',
      mr: 'आवाज',
      ta: 'குரல்',
      te: 'స్వరం',
    },
    collectedBy: 'clinician',
    questionKeys: [],
    note: 'The kiosk records audio for transcription only. It makes no clinical judgement about a voice, and nothing in this system infers anything from how a patient sounds.',
  },
  {
    aspect: 'sparsha',
    traditionalTerm: 'Sparsha',
    plainLabel: {
      en: 'Touch',
      hi: 'स्पर्श',
      bn: 'স্পর্শ',
      mr: 'स्पर्श',
      ta: 'தொடு உணர்வு',
      te: 'స్పర్శ',
    },
    collectedBy: 'clinician',
    questionKeys: [],
    note: 'Requires the physician.',
  },
  {
    aspect: 'drik',
    traditionalTerm: 'Drik',
    plainLabel: {
      en: 'Eyes',
      hi: 'आँखें',
      bn: 'চোখ',
      mr: 'डोळे',
      ta: 'கண்கள்',
      te: 'కళ్ళు',
    },
    collectedBy: 'clinician',
    questionKeys: [],
    note: 'Requires the physician.',
  },
  {
    aspect: 'akriti',
    traditionalTerm: 'Akriti',
    plainLabel: {
      en: 'General appearance',
      hi: 'सामान्य रूप',
      bn: 'সাধারণ চেহারা',
      mr: 'सामान्य रूप',
      ta: 'பொது தோற்றம்',
      te: 'సాధారణ రూపం',
    },
    collectedBy: 'clinician',
    questionKeys: [],
    note: 'Requires the physician.',
  },
]

const validate = (): void => {
  const seen = new Set<AshtavidhaAspect>()
  for (const entry of ASHTAVIDHA) {
    if (seen.has(entry.aspect)) throw new Error(`ashtavidha: duplicate aspect ${entry.aspect}`)
    seen.add(entry.aspect)
    if (entry.collectedBy === 'clinician' && entry.questionKeys.length > 0) {
      throw new Error(`ashtavidha: ${entry.aspect} is clinician-assessed but claims kiosk questions`)
    }
    if (entry.collectedBy === 'kiosk' && entry.questionKeys.length === 0) {
      throw new Error(`ashtavidha: ${entry.aspect} claims kiosk collection with no question`)
    }
    for (const key of entry.questionKeys) {
      if (!QUESTION_BY_KEY.has(key)) {
        throw new Error(`ashtavidha: ${entry.aspect} points at unknown question key ${key}`)
      }
    }
  }
  for (const aspect of ASHTAVIDHA_ASPECTS) {
    if (!seen.has(aspect)) throw new Error(`ashtavidha: ${aspect} is missing`)
  }
}

validate()

export const ASHTAVIDHA_BY_ASPECT: ReadonlyMap<AshtavidhaAspect, AshtavidhaEntry> = new Map(
  ASHTAVIDHA.map((entry) => [entry.aspect, entry]),
)

export const ASHTAVIDHA_KIOSK_COLLECTED: readonly AshtavidhaEntry[] = ASHTAVIDHA.filter(
  (entry) => entry.collectedBy === 'kiosk',
)

export const ASHTAVIDHA_CLINICIAN_ONLY: readonly AshtavidhaEntry[] = ASHTAVIDHA.filter(
  (entry) => entry.collectedBy === 'clinician',
)
