import type { RedFlagSeverity } from '@/db/schema/clinical'
import type { Localized } from '@/lib/i18n/languages'

import { isAnswered, type InterviewContext } from './engine'
import { QUESTION_BY_KEY } from './ontology'

export const SEVERITY = {
  expedite: 'expedite',
  urgent: 'urgent',
} as const satisfies { [K in RedFlagSeverity]: K }

export type Rule = {
  readonly id: string
  readonly severity: RedFlagSeverity
  readonly watches: readonly string[]
  readonly expects?: Readonly<Record<string, readonly string[]>>
  readonly staffLabel: string
  readonly patientNotice: Localized
  fires(context: InterviewContext): boolean
}

const chosen = (context: InterviewContext, key: string): ReadonlySet<string> => {
  const answer = context.answers.get(key)
  if (!isAnswered(answer) || !answer) return new Set()
  const values = new Set<string>(answer.codes)
  if (answer.number !== null) values.add(String(answer.number))
  const text = (answer.text ?? '').trim()
  if (text) values.add(text)
  return values
}

const isTrue = (context: InterviewContext, key: string): boolean => chosen(context, key).has('true')

const numberOf = (context: InterviewContext, key: string): number | null => {
  const answer = context.answers.get(key)
  return answer && answer.number !== null ? answer.number : null
}

const SEE_THE_DESK: Localized = {
  en: 'Please tell the person at the desk about this before you sit down.',
  hi: 'बैठने से पहले यह बात काउंटर पर बैठे व्यक्ति को बता दें।',
  bn: 'বসার আগে এই বিষয়টি কাউন্টারে থাকা ব্যক্তিকে জানান।',
  mr: 'बसण्यापूर्वी ही बाब काउंटरवरील व्यक्तीला सांगा.',
  ta: 'அமர்வதற்கு முன் இதை வரவேற்பில் இருப்பவரிடம் சொல்லுங்கள்.',
  te: 'కూర్చునే ముందు ఈ విషయాన్ని కౌంటర్‌లోని వ్యక్తికి తెలియజేయండి.',
}

const TELL_SOMEONE_NOW: Localized = {
  en: 'Please tell the person at the desk right now. Do not wait in the queue.',
  hi: 'कृपया अभी काउंटर पर बताएं। कतार में इंतज़ार न करें।',
  bn: 'অনুগ্রহ করে এখনই কাউন্টারে জানান। লাইনে অপেক্ষা করবেন না।',
  mr: 'कृपया आत्ताच काउंटरवर सांगा. रांगेत थांबू नका.',
  ta: 'இப்போதே வரவேற்பில் தெரிவிக்கவும். வரிசையில் காத்திருக்க வேண்டாம்.',
  te: 'ఇప్పుడే కౌంటర్‌లో తెలియజేయండి. క్యూలో వేచి ఉండకండి.',
}

export const RULES: readonly Rule[] = [
  {
    id: 'chest-pain-now',
    severity: SEVERITY.urgent,
    watches: ['screening.chestPain'],
    staffLabel: 'Reports chest pain, pressure or tightness right now',
    patientNotice: TELL_SOMEONE_NOW,
    fires: (context) => isTrue(context, 'screening.chestPain'),
  },
  {
    id: 'breathless-now',
    severity: SEVERITY.urgent,
    watches: ['screening.breathless'],
    staffLabel: 'Reports difficulty breathing right now',
    patientNotice: TELL_SOMEONE_NOW,
    fires: (context) => isTrue(context, 'screening.breathless'),
  },
  {
    id: 'uncontrolled-bleeding',
    severity: SEVERITY.urgent,
    watches: ['screening.bleeding'],
    staffLabel: 'Reports bleeding that has not stopped',
    patientNotice: TELL_SOMEONE_NOW,
    fires: (context) => isTrue(context, 'screening.bleeding'),
  },
  {
    id: 'syncope-today',
    severity: SEVERITY.urgent,
    watches: ['screening.fainted'],
    staffLabel: 'Fainted or blacked out today',
    patientNotice: TELL_SOMEONE_NOW,
    fires: (context) => isTrue(context, 'screening.fainted'),
  },
  {
    id: 'severe-pain',
    severity: SEVERITY.urgent,
    watches: ['presenting.severity'],
    staffLabel: 'Rates the problem 9 or 10 out of 10',
    patientNotice: TELL_SOMEONE_NOW,
    fires: (context) => (numberOf(context, 'presenting.severity') ?? 0) >= 9,
  },
  {
    id: 'sudden-onset-severe',
    severity: SEVERITY.urgent,
    watches: ['hpc.onset', 'presenting.severity'],
    expects: { 'hpc.onset': ['sudden'] },
    staffLabel: 'Sudden onset with severity 7 or above',
    patientNotice: TELL_SOMEONE_NOW,
    fires: (context) =>
      chosen(context, 'hpc.onset').has('sudden') &&
      (numberOf(context, 'presenting.severity') ?? 0) >= 7,
  },
  {
    id: 'possible-pregnancy',
    severity: SEVERITY.expedite,
    watches: ['screening.pregnancy'],
    staffLabel: 'Pregnant or possibly pregnant — check before any prescription',
    patientNotice: SEE_THE_DESK,
    fires: (context) => isTrue(context, 'screening.pregnancy'),
  },
  {
    id: 'prolonged-fever',
    severity: SEVERITY.expedite,
    watches: ['screening.feverLong'],
    staffLabel: 'Fever lasting more than seven days',
    patientNotice: SEE_THE_DESK,
    fires: (context) => isTrue(context, 'screening.feverLong'),
  },
  {
    id: 'unintended-weight-loss',
    severity: SEVERITY.expedite,
    watches: ['screening.weightLoss'],
    staffLabel: 'Unintended weight loss',
    patientNotice: SEE_THE_DESK,
    fires: (context) => isTrue(context, 'screening.weightLoss'),
  },
  {
    id: 'stopped-medication',
    severity: SEVERITY.expedite,
    watches: ['medication.adherence'],
    expects: { 'medication.adherence': ['stopped'] },
    staffLabel: 'Has stopped taking prescribed medicine',
    patientNotice: SEE_THE_DESK,
    fires: (context) => chosen(context, 'medication.adherence').has('stopped'),
  },
  {
    id: 'worsening-course',
    severity: SEVERITY.expedite,
    watches: ['hpc.progression'],
    expects: { 'hpc.progression': ['worse'] },
    staffLabel: 'Says the problem is getting worse',
    patientNotice: SEE_THE_DESK,
    fires: (context) => chosen(context, 'hpc.progression').has('worse'),
  },
  {
    id: 'long-standing-complaint',
    severity: SEVERITY.expedite,
    watches: ['presenting.duration'],
    expects: { 'presenting.duration': ['months_gt_6'] },
    staffLabel: 'Complaint running longer than six months',
    patientNotice: SEE_THE_DESK,
    fires: (context) => chosen(context, 'presenting.duration').has('months_gt_6'),
  },
  {
    id: 'infant',
    severity: SEVERITY.expedite,
    watches: [],
    staffLabel: 'Under two years old',
    patientNotice: SEE_THE_DESK,
    fires: (context) => context.ageYears !== null && context.ageYears < 2,
  },
  {
    id: 'very-elderly',
    severity: SEVERITY.expedite,
    watches: [],
    staffLabel: 'Eighty years or older',
    patientNotice: SEE_THE_DESK,
    fires: (context) => context.ageYears !== null && context.ageYears >= 80,
  },
]

const validateRules = (): void => {
  const seen = new Set<string>()
  for (const rule of RULES) {
    if (seen.has(rule.id)) throw new Error(`red-flags: duplicate rule id ${rule.id}`)
    seen.add(rule.id)
    for (const key of rule.watches) {
      if (!QUESTION_BY_KEY.has(key)) {
        throw new Error(`red-flags: ${rule.id} watches unknown question key ${key}`)
      }
    }
    for (const [key, values] of Object.entries(rule.expects ?? {})) {
      const question = QUESTION_BY_KEY.get(key)
      if (!question) throw new Error(`red-flags: ${rule.id} expects unknown question key ${key}`)
      if (!rule.watches.includes(key)) {
        throw new Error(`red-flags: ${rule.id} expects ${key} without watching it`)
      }
      const available = new Set((question.options ?? []).map((option) => option.value))
      for (const value of values) {
        if (!available.has(value)) {
          throw new Error(`red-flags: ${rule.id} expects ${key}=${value}, which is not an option`)
        }
      }
    }
  }
}

validateRules()

export const RULE_BY_ID: ReadonlyMap<string, Rule> = new Map(RULES.map((rule) => [rule.id, rule]))

export type Firing = {
  readonly ruleId: string
  readonly severity: RedFlagSeverity
  readonly triggeredBy: readonly string[]
}

const SEVERITY_RANK: Readonly<Record<RedFlagSeverity, number>> = {
  urgent: 0,
  expedite: 1,
}

export const evaluate = (context: InterviewContext): readonly Firing[] =>
  RULES.filter((rule) => rule.fires(context))
    .map((rule) => ({
      ruleId: rule.id,
      severity: rule.severity,
      triggeredBy: rule.watches.filter((key) => isAnswered(context.answers.get(key))),
    }))
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])

export const highestSeverity = (firings: readonly Firing[]): RedFlagSeverity | null => {
  if (firings.some((firing) => firing.severity === SEVERITY.urgent)) return SEVERITY.urgent
  if (firings.length > 0) return SEVERITY.expedite
  return null
}
