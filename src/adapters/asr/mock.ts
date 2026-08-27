/**
 * The default ASR adapter, and the one that does the least.
 *
 * It keeps the recording and transcribes nothing. `ASR_ADAPTER` defaults to this
 * because the two real options both cost something a fresh clone does not have:
 * `whisper` needs a 148 MB download and a sidecar, and `bhashini` sends patient audio
 * to a government endpoint.
 *
 * It returns a sentence, in the patient's language, that says exactly that. It must
 * never return plausible-looking words: a fabricated transcript attached to a real
 * recording is the single most damaging thing this file could do, because the doctor
 * would read the text and not play the audio.
 *
 * ── The microphone IS offered with this adapter, in every language ───────────
 * Which looks wrong and is deliberate. `asrLanguages()` in ../registry.ts returns the
 * full shipped list here, because the thing being gated elsewhere is a WRONG
 * transcript, and this adapter cannot produce one. The recording still reaches the
 * doctor, the patient is told in their own language that it was not written up, and
 * §12's honesty rule holds.
 *
 * The gate exists for `whisper`, whose English-only checkpoint answers Hindi speech
 * with confident English nonsense. Voice is English-only today under that adapter,
 * every language types, and no language gets a silently-degraded transcript.
 */

import type { LanguageCode, Localized } from '@/lib/i18n/languages'
import { localize } from '@/lib/i18n/languages'
import type { AsrOutput, AsrPort, AudioInput, PortHealth } from '@/ports'
import { healthy } from '@/ports'

const NAME = 'mock'

const NOT_TRANSCRIBED: Localized = {
  en: 'Your recording was saved. It was not turned into text — the doctor will listen to it.',
  hi: 'आपकी रिकॉर्डिंग सुरक्षित है। इसे लिखा नहीं गया — डॉक्टर इसे सुनेंगे।',
  bn: 'আপনার রেকর্ডিং সংরক্ষিত হয়েছে। এটি লেখা হয়নি — ডাক্তার এটি শুনবেন।',
  mr: 'तुमचे रेकॉर्डिंग जतन झाले आहे. ते लिहिले गेले नाही — डॉक्टर ते ऐकतील.',
  ta: 'உங்கள் பதிவு சேமிக்கப்பட்டது. அது எழுத்தாக மாற்றப்படவில்லை — மருத்துவர் அதைக் கேட்பார்.',
  te: 'మీ రికార్డింగ్ భద్రపరచబడింది. దానిని వచనంగా మార్చలేదు — వైద్యుడు దానిని వింటారు.',
}

export const notTranscribedText = (locale: LanguageCode): string =>
  localize(NOT_TRANSCRIBED, locale)

export const mockAsr: AsrPort = {
  name: NAME,
  leftPremises: false,

  async transcribe(input: AudioInput): Promise<AsrOutput> {
    return {
      transcript: notTranscribedText(input.locale),
      confidence: null,
      locale: input.locale,
      provenance: { adapter: NAME, modelId: null, leftPremises: false },
    }
  },

  async health(): Promise<PortHealth> {
    return healthy(NAME, 0, 'audio is stored, never transcribed and never sent anywhere')
  },
}
