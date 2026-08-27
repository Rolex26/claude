import type { LanguageCode } from '@/lib/i18n/languages'

import type { AudioInput, Port, Provenance } from './types'

export type AsrOutput = {
  readonly transcript: string
  readonly confidence: number | null
  readonly locale: LanguageCode
  readonly provenance: Provenance
}

export type AsrPort = Port & {
  transcribe(input: AudioInput, signal?: AbortSignal): Promise<AsrOutput>
}
