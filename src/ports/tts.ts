import type { LanguageCode } from '@/lib/i18n/languages'

import type { Port, Provenance } from './types'

export type SpeechInput = {
  readonly text: string
  readonly locale: LanguageCode
}

/**
 * How a line of speech reaches the patient's ears. A discriminated union rather
 * than `bytes: Buffer` because the default adapter genuinely cannot return audio
 * from the server, and a port that forces it to would make the honest
 * implementation the one that has to lie.
 *
 *   client  Nothing was synthesised. The device speaks it with SpeechSynthesis.
 *   url     A file already exists on disk, pre-rendered at build time.
 *   bytes   A synthesis service produced audio for this exact text.
 *
 * `bytes` is the only variant that can have `leftPremises: true`, and it is the
 * only one a reviewer needs to look at twice.
 */
export type SpeechOutput =
  | { readonly mode: 'client'; readonly provenance: Provenance }
  | { readonly mode: 'url'; readonly url: string; readonly provenance: Provenance }
  | {
      readonly mode: 'bytes'
      readonly bytes: Buffer
      readonly mimeType: string
      readonly provenance: Provenance
    }

export type TtsPort = Port & {
  speak(input: SpeechInput, signal?: AbortSignal): Promise<SpeechOutput>
}
