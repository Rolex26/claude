/**
 * The default TTS adapter, which deliberately synthesises nothing here.
 *
 * Two things speak in this kiosk and neither is a server call:
 *
 * 1. The eight fixed prompts in `content/audio-prompts.json`, pre-rendered to
 *    `public/audio/prompts/<lang>/<id>.wav` at build time. `speak()` returns that
 *    URL when the text matches a known prompt, so the kiosk plays a local file.
 * 2. Anything else — a question prompt, a read-back — is spoken by the browser's
 *    own SpeechSynthesis on the device. That cannot happen in a server adapter, so
 *    `speak()` returns `mode: 'client'` and the client component takes it from
 *    there.
 *
 * The result is that patient-adjacent text is never posted to a synthesis service
 * at runtime, which is why `leftPremises` is false.
 */

import { readFile } from 'node:fs/promises'
import path from 'node:path'

import type { LanguageCode } from '@/lib/i18n/languages'
import type { PortHealth, SpeechInput, SpeechOutput, TtsPort } from '@/ports'
import { healthy, unhealthy } from '@/ports'

const NAME = 'browser'

const MANIFEST = path.join(process.cwd(), 'content', 'audio-prompts.json')

type Manifest = {
  readonly prompts: readonly {
    readonly id: string
    readonly text: Readonly<Record<string, string>>
  }[]
}

let index: Promise<ReadonlyMap<string, string>> | null = null

const normalise = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase()

const cacheKey = (locale: LanguageCode, text: string): string => `${locale}::${normalise(text)}`

const loadIndex = (): Promise<ReadonlyMap<string, string>> => {
  index ??= (async () => {
    const map = new Map<string, string>()
    const manifest = JSON.parse(await readFile(MANIFEST, 'utf8')) as Manifest
    for (const prompt of manifest.prompts) {
      for (const [locale, text] of Object.entries(prompt.text)) {
        map.set(cacheKey(locale as LanguageCode, text), `/audio/prompts/${locale}/${prompt.id}.wav`)
      }
    }
    return map
  })()
  return index
}

export const prebuiltPromptUrl = async (
  locale: LanguageCode,
  text: string,
): Promise<string | null> => {
  const map = await loadIndex()
  return map.get(cacheKey(locale, text)) ?? null
}

export const browserTts: TtsPort = {
  name: NAME,
  leftPremises: false,

  async speak(input: SpeechInput): Promise<SpeechOutput> {
    const url = await prebuiltPromptUrl(input.locale, input.text)
    if (url !== null) {
      return {
        mode: 'url',
        url,
        provenance: { adapter: NAME, modelId: null, leftPremises: false },
      }
    }
    return {
      mode: 'client',
      provenance: { adapter: NAME, modelId: null, leftPremises: false },
    }
  },

  async health(): Promise<PortHealth> {
    const startedAt = performance.now()
    try {
      const map = await loadIndex()
      return healthy(
        NAME,
        Math.round(performance.now() - startedAt),
        `${map.size} pre-rendered prompt lines; everything else is spoken on the device`,
      )
    } catch (error) {
      return unhealthy(
        NAME,
        error instanceof Error
          ? `prompt manifest unreadable: ${error.message}`
          : 'prompt manifest unreadable',
      )
    }
  },
}
