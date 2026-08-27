import type { LanguageCode } from '@/lib/i18n/languages'

import type { Port, Provenance } from './types'

export type AnswerForDraft = {
  readonly questionKey: string
  readonly prompt: string
  readonly answer: string
}

export type LlmDraftInput = {
  readonly locale: LanguageCode
  readonly ageYears: number | null
  readonly sex: string | null
  readonly answers: readonly AnswerForDraft[]
  readonly documentTexts: readonly string[]
}

export type LlmDraftOutput = {
  readonly text: string
  readonly provenance: Provenance
  readonly durationMs: number
}

export type LlmPort = Port & {
  draftSummary(input: LlmDraftInput, signal?: AbortSignal): Promise<LlmDraftOutput>
}
