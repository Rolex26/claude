import type { Localized } from '@/lib/i18n/languages'

export const SECTION = {
  presenting: 'presenting',
  hpc: 'hpc',
  past: 'past',
  medication: 'medication',
  family: 'family',
  personal: 'personal',
  vitals: 'vitals',
  screening: 'screening',
  closing: 'closing',
} as const

export type SectionKey = (typeof SECTION)[keyof typeof SECTION]

export const QUESTION_TYPE = {
  text: 'text',
  single: 'single',
  multi: 'multi',
  scale: 'scale',
  number: 'number',
  boolean: 'boolean',
  bodyMap: 'bodyMap',
} as const

export type QuestionType = (typeof QUESTION_TYPE)[keyof typeof QUESTION_TYPE]

// Which traditional history-taking framework a question belongs to. These are
// STRUCTURING frameworks for what to ask, never a claim about what the answer means.
export const FRAMEWORK = {
  dashavidha: 'dashavidha',
  ashtavidha: 'ashtavidha',
  nidana: 'nidana',
  modern: 'modern',
} as const

export type Framework = (typeof FRAMEWORK)[keyof typeof FRAMEWORK]

export type Option = {
  readonly value: string
  readonly label: Localized
  // Set when choosing this option means "nothing applies", so the UI can clear
  // every other checkbox instead of letting a patient tick "none" and "fever".
  readonly exclusive?: boolean
}

export type Scale = {
  readonly min: number
  readonly max: number
  readonly minLabel: Localized
  readonly maxLabel: Localized
}

export type NumberRange = {
  readonly min: number
  readonly max: number
  readonly unit: Localized
}

export type VisibleWhen = {
  readonly sex?: readonly ('female' | 'male' | 'other' | 'undisclosed')[]
  readonly ageYears?: readonly [number, number]
  readonly answered?: {
    readonly key: string
    readonly oneOf: readonly string[]
  }
}

export type Question = {
  readonly key: string
  readonly section: SectionKey
  readonly type: QuestionType
  readonly framework: readonly Framework[]
  readonly prompt: Localized
  readonly help?: Localized
  readonly required: boolean
  // Whether the patient may answer by speaking. False for anything where a
  // mis-transcription would be worse than a tap.
  readonly voice: boolean
  readonly options?: readonly Option[]
  readonly scale?: Scale
  readonly range?: NumberRange
  readonly visibleWhen?: VisibleWhen
  // Question keys the engine may ask next when this one has a substantive answer.
  readonly followUps?: readonly string[]
}
