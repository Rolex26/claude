import type { Localized } from '@/lib/i18n/languages'

import { QUESTION_BY_KEY } from './ontology'

/**
 * Dashavidha Pariksha — the ten-fold assessment.
 *
 * §5: nothing here is shown to a patient. This is a COVERAGE MAP for the doctor's
 * console, so a clinician can see which of the ten a waiting-room kiosk was able to
 * collect and which are still theirs to do.
 *
 * The honest part is `collectedBy`. Four of the ten — Prakriti, Vikriti, Sara,
 * Samhanana — are physician assessments. A kiosk asking a patient to self-report
 * their own constitution would be inventing data, so those entries carry no
 * question keys and say so.
 */

export const DASHAVIDHA_ASPECTS = [
  'prakriti',
  'vikriti',
  'sara',
  'samhanana',
  'pramana',
  'satmya',
  'sattva',
  'aharaShakti',
  'vyayamaShakti',
  'vaya',
] as const

export type DashavidhaAspect = (typeof DASHAVIDHA_ASPECTS)[number]

export type CollectedBy = 'kiosk' | 'clinician'

export type DashavidhaEntry = {
  readonly aspect: DashavidhaAspect
  readonly traditionalTerm: string
  readonly plainLabel: Localized
  readonly collectedBy: CollectedBy
  readonly questionKeys: readonly string[]
  readonly note: string | null
}

export const DASHAVIDHA: readonly DashavidhaEntry[] = [
  {
    aspect: 'prakriti',
    traditionalTerm: 'Prakriti',
    plainLabel: {
      en: 'Constitution',
      hi: 'प्रकृति',
      bn: 'প্রকৃতি',
      mr: 'प्रकृती',
      ta: 'உடல் இயல்பு',
      te: 'శరీర తత్వం',
    },
    collectedBy: 'clinician',
    questionKeys: [],
    note: 'Assessed by the physician. A self-report questionnaire would not be the same thing.',
  },
  {
    aspect: 'vikriti',
    traditionalTerm: 'Vikriti',
    plainLabel: {
      en: 'Present disturbance',
      hi: 'वर्तमान विकृति',
      bn: 'বর্তমান বিকৃতি',
      mr: 'सध्याची विकृती',
      ta: 'தற்போதைய மாற்றம்',
      te: 'ప్రస్తుత మార్పు',
    },
    collectedBy: 'clinician',
    questionKeys: [],
    note: 'Requires examination. The kiosk supplies the history it is read against, not the reading.',
  },
  {
    aspect: 'sara',
    traditionalTerm: 'Sara',
    plainLabel: {
      en: 'Tissue quality',
      hi: 'सार',
      bn: 'সার',
      mr: 'सार',
      ta: 'திசு தரம்',
      te: 'ధాతు నాణ్యత',
    },
    collectedBy: 'clinician',
    questionKeys: [],
    note: 'Requires examination.',
  },
  {
    aspect: 'samhanana',
    traditionalTerm: 'Samhanana',
    plainLabel: {
      en: 'Build',
      hi: 'संहनन',
      bn: 'সংহনন',
      mr: 'संहनन',
      ta: 'உடல் அமைப்பு',
      te: 'శరీర నిర్మాణం',
    },
    collectedBy: 'clinician',
    questionKeys: [],
    note: 'Requires examination.',
  },
  {
    aspect: 'pramana',
    traditionalTerm: 'Pramana',
    plainLabel: {
      en: 'Measurements',
      hi: 'माप',
      bn: 'মাপ',
      mr: 'मोजमाप',
      ta: 'அளவுகள்',
      te: 'కొలతలు',
    },
    collectedBy: 'kiosk',
    questionKeys: ['vitals.weightKg', 'vitals.heightCm'],
    note: 'Self-reported and optional. The patient is told a guess is worse than a blank.',
  },
  {
    aspect: 'satmya',
    traditionalTerm: 'Satmya',
    plainLabel: {
      en: 'What suits them',
      hi: 'सात्म्य',
      bn: 'সাত্ম্য',
      mr: 'सात्म्य',
      ta: 'ஒத்துப்போவது',
      te: 'సరిపడేవి',
    },
    collectedBy: 'kiosk',
    questionKeys: ['personal.diet', 'personal.habits', 'past.allergy'],
    note: null,
  },
  {
    aspect: 'sattva',
    traditionalTerm: 'Sattva',
    plainLabel: {
      en: 'Mental state',
      hi: 'मानसिक स्थिति',
      bn: 'মানসিক অবস্থা',
      mr: 'मानसिक स्थिती',
      ta: 'மனநிலை',
      te: 'మానసిక స్థితి',
    },
    collectedBy: 'kiosk',
    questionKeys: ['personal.stress', 'personal.sleep'],
    note: 'A worry rating and a sleep pattern. Not a psychiatric assessment.',
  },
  {
    aspect: 'aharaShakti',
    traditionalTerm: 'Ahara Shakti',
    plainLabel: {
      en: 'Appetite and digestion',
      hi: 'भूख और पाचन',
      bn: 'খিদে ও হজম',
      mr: 'भूक आणि पचन',
      ta: 'பசி மற்றும் செரிமானம்',
      te: 'ఆకలి, జీర్ణం',
    },
    collectedBy: 'kiosk',
    questionKeys: ['personal.appetite', 'personal.diet', 'personal.thirst'],
    note: null,
  },
  {
    aspect: 'vyayamaShakti',
    traditionalTerm: 'Vyayama Shakti',
    plainLabel: {
      en: 'Physical capacity',
      hi: 'शारीरिक क्षमता',
      bn: 'শারীরিক ক্ষমতা',
      mr: 'शारीरिक क्षमता',
      ta: 'உடல் திறன்',
      te: 'శారీరక సామర్థ్యం',
    },
    collectedBy: 'kiosk',
    questionKeys: ['personal.activity'],
    note: 'Approximated from the kind of work the patient does day to day.',
  },
  {
    aspect: 'vaya',
    traditionalTerm: 'Vaya',
    plainLabel: {
      en: 'Age',
      hi: 'आयु',
      bn: 'বয়স',
      mr: 'वय',
      ta: 'வயது',
      te: 'వయస్సు',
    },
    collectedBy: 'kiosk',
    questionKeys: [],
    note: 'Taken at registration, not in the interview. Stored as years on the intake.',
  },
]

const validate = (): void => {
  const seen = new Set<DashavidhaAspect>()
  for (const entry of DASHAVIDHA) {
    if (seen.has(entry.aspect)) throw new Error(`dashavidha: duplicate aspect ${entry.aspect}`)
    seen.add(entry.aspect)
    if (entry.collectedBy === 'clinician' && entry.questionKeys.length > 0) {
      throw new Error(`dashavidha: ${entry.aspect} is clinician-assessed but claims kiosk questions`)
    }
    for (const key of entry.questionKeys) {
      if (!QUESTION_BY_KEY.has(key)) {
        throw new Error(`dashavidha: ${entry.aspect} points at unknown question key ${key}`)
      }
    }
  }
  for (const aspect of DASHAVIDHA_ASPECTS) {
    if (!seen.has(aspect)) throw new Error(`dashavidha: ${aspect} is missing`)
  }
}

validate()

export const DASHAVIDHA_BY_ASPECT: ReadonlyMap<DashavidhaAspect, DashavidhaEntry> = new Map(
  DASHAVIDHA.map((entry) => [entry.aspect, entry]),
)

export const KIOSK_COLLECTED: readonly DashavidhaEntry[] = DASHAVIDHA.filter(
  (entry) => entry.collectedBy === 'kiosk',
)

export const CLINICIAN_ONLY: readonly DashavidhaEntry[] = DASHAVIDHA.filter(
  (entry) => entry.collectedBy === 'clinician',
)
