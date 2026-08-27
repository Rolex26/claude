/**
 * The silent TTS adapter, for tests and for a kiosk with no audio hardware.
 *
 * It returns `mode: 'client'` for everything, which is the truthful answer: this
 * adapter did not produce audio and did not send the text anywhere. A client that
 * cannot speak simply shows the text, which is the same behaviour as a device
 * whose SpeechSynthesis has no voice for the language.
 */

import type { PortHealth, SpeechInput, SpeechOutput, TtsPort } from '@/ports'
import { healthy } from '@/ports'

const NAME = 'mock'

export const mockTts: TtsPort = {
  name: NAME,
  leftPremises: false,

  async speak(_input: SpeechInput): Promise<SpeechOutput> {
    return {
      mode: 'client',
      provenance: { adapter: NAME, modelId: null, leftPremises: false },
    }
  },

  async health(): Promise<PortHealth> {
    return healthy(NAME, 0, 'synthesises nothing and sends nothing')
  },
}
