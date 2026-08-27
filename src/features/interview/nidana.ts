import type { Localized } from '@/lib/i18n/languages'

import type { CollectedBy } from './dashavidha'
import { QUESTION_BY_KEY } from './ontology'

/**
 * Nidana Panchaka — the five-fold approach to understanding an illness.
 *
 * Four of the five are history. That is why this framework is the backbone of the
 * kiosk interview: asking about cause, early signs, present features and what gives
 * relief is exactly what a waiting room can do well.
 *
 * The fifth, Samprapti, is reasoning about how the illness came about. It is the
 * clinician's, entirely and permanently. MediKiosk never diagnoses, and inferring
 * pathogenesis is diagnosis — so this entry has no question keys and never will.
 */

export const NIDANA_ASPECTS = [
  'nidana',
  'purvarupa',
  'rupa',
  'upashaya',
  'samprapti',
] as const

export type NidanaAspect = (typeof NIDANA_ASPECTS)[number]

export type NidanaEntry = {
  readonly aspect: NidanaAspect
  readonly traditionalTerm: string
  readonly plainLabel: Localized
  readonly collectedBy: CollectedBy
  readonly questionKeys: readonly string[]
  readonly note: string | null
}

export const NIDANA: readonly NidanaEntry[] = [
  {
    aspect: 'nidana',
    traditionalTerm: 'Nidana',
    plainLabel: {
      en: 'What brought it on',
      hi: 'किस कारण से हुआ',
      bn: 'কী কারণে হয়েছে',
      mr: 'कशामुळे झाले',
      ta: 'எதனால் ஏற்பட்டது',
      te: 'ఏ కారణంగా వచ్చింది',
    },
    collectedBy: 'kiosk',
    questionKeys: ['hpc.trigger', 'personal.diet', 'personal.habits', 'personal.stress'],
    note: 'What the patient believes brought it on, recorded as their belief and nothing more.',
  },
  {
    aspect: 'purvarupa',
    traditionalTerm: 'Purvarupa',
    plainLabel: {
      en: 'Early signs',
      hi: 'शुरुआती लक्षण',
      bn: 'প্রাথমিক লক্ষণ',
      mr: 'सुरुवातीची लक्षणे',
      ta: 'ஆரம்ப அறிகுறிகள்',
      te: 'ప్రారంభ సూచనలు',
    },
    collectedBy: 'kiosk',
    questionKeys: ['hpc.earlySigns'],
    note: 'The one question a rushed consultation almost always loses. This is the strongest argument for taking history in the waiting room.',
  },
  {
    aspect: 'rupa',
    traditionalTerm: 'Rupa',
    plainLabel: {
      en: 'What it looks like now',
      hi: 'अभी कैसा है',
      bn: 'এখন কেমন',
      mr: 'आत्ता कसे आहे',
      ta: 'இப்போது எப்படி உள்ளது',
      te: 'ఇప్పుడు ఎలా ఉంది',
    },
    collectedBy: 'kiosk',
    questionKeys: [
      'presenting.main',
      'presenting.duration',
      'presenting.site',
      'presenting.severity',
      'hpc.onset',
      'hpc.pattern',
      'hpc.character',
      'hpc.radiation',
      'hpc.progression',
      'hpc.associated',
    ],
    note: null,
  },
  {
    aspect: 'upashaya',
    traditionalTerm: 'Upashaya and Anupashaya',
    plainLabel: {
      en: 'What helps and what worsens',
      hi: 'किससे आराम, किससे बढ़े',
      bn: 'কীসে আরাম, কীসে বাড়ে',
      mr: 'कशाने आराम, कशाने वाढते',
      ta: 'எது நிவாரணம், எது அதிகமாக்கும்',
      te: 'ఏది ఉపశమనం, ఏది పెంచుతుంది',
    },
    collectedBy: 'kiosk',
    questionKeys: ['hpc.relieving', 'hpc.aggravating', 'medication.current', 'medication.ayush'],
    note: 'Reported relief, including relief from medicines already being taken. Not a therapeutic trial the kiosk conducted.',
  },
  {
    aspect: 'samprapti',
    traditionalTerm: 'Samprapti',
    plainLabel: {
      en: 'How it developed',
      hi: 'कैसे बढ़ा',
      bn: 'কীভাবে বিকশিত হয়েছে',
      mr: 'कसे वाढले',
      ta: 'எப்படி வளர்ந்தது',
      te: 'ఎలా అభివృద్ధి చెందింది',
    },
    collectedBy: 'clinician',
    questionKeys: [],
    note: 'Clinical reasoning, not history. The kiosk supplies the four inputs above and stops.',
  },
]

const validate = (): void => {
  const seen = new Set<NidanaAspect>()
  for (const entry of NIDANA) {
    if (seen.has(entry.aspect)) throw new Error(`nidana: duplicate aspect ${entry.aspect}`)
    seen.add(entry.aspect)
    if (entry.collectedBy === 'clinician' && entry.questionKeys.length > 0) {
      throw new Error(`nidana: ${entry.aspect} is clinician-assessed but claims kiosk questions`)
    }
    if (entry.collectedBy === 'kiosk' && entry.questionKeys.length === 0) {
      throw new Error(`nidana: ${entry.aspect} claims kiosk collection with no question`)
    }
    for (const key of entry.questionKeys) {
      if (!QUESTION_BY_KEY.has(key)) {
        throw new Error(`nidana: ${entry.aspect} points at unknown question key ${key}`)
      }
    }
  }
  for (const aspect of NIDANA_ASPECTS) {
    if (!seen.has(aspect)) throw new Error(`nidana: ${aspect} is missing`)
  }
}

validate()

export const NIDANA_BY_ASPECT: ReadonlyMap<NidanaAspect, NidanaEntry> = new Map(
  NIDANA.map((entry) => [entry.aspect, entry]),
)

export const NIDANA_KIOSK_COLLECTED: readonly NidanaEntry[] = NIDANA.filter(
  (entry) => entry.collectedBy === 'kiosk',
)
