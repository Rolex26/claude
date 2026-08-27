/**
 * The adapter registry — the one place env choices become objects.
 *
 * Nothing else in the codebase reads `env.LLM_ADAPTER` or imports an adapter file
 * directly. A feature asks for `llm()` and gets whatever the deployment selected,
 * which is what makes the ports real rather than decorative.
 *
 * Two properties are load-bearing:
 *
 * 1. LAZY. Each getter imports its adapter on first use. `tesseract.js` pulls in
 *    WASM, `@anthropic-ai/sdk` pulls in a client — neither should be loaded on a
 *    deployment that selected something else, and `/api/health` should be able to
 *    report on the selected set without instantiating the rest.
 * 2. HONEST ABOUT EGRESS. `residency()` reports, per port, whether the selected
 *    adapter sends data outside the hospital network. That is derived from the
 *    adapter objects themselves, not from a hand-maintained list, so a new adapter
 *    cannot be added without its answer appearing here.
 */

import { env } from '@/lib/env'
import type { LanguageCode } from '@/lib/i18n/languages'
import { SHIPPED_LANGUAGE_CODES } from '@/lib/i18n/languages'
import { logger } from '@/lib/logger'
import type { AbhaPort, AsrPort, CodesPort, LlmPort, OcrPort, PortHealth, TtsPort } from '@/ports'

export type PortName = 'llm' | 'ocr' | 'asr' | 'tts' | 'abha' | 'codes'

export const PORT_NAMES: readonly PortName[] = ['llm', 'ocr', 'asr', 'tts', 'abha', 'codes']

const log = logger.child({ module: 'adapters' })

/**
 * The LLM adapter this process will actually use.
 *
 * `DEMO_MODE` was dead configuration: `env.ts` defined it, defaulted it true, refused it in
 * production and `/api/health` reported it — and nothing read it. Meanwhile
 * `docker-compose.yml` promised "a judge cloning this on a laptop should not have to pull
 * llama3.1 to see the kiosk boot — DEMO_MODE=true serves the seeded fixtures instead", and
 * the ollama service's own comment said to set `DEMO_MODE=false` to use it. So the flag had
 * documented semantics in two files and an implementation nowhere, and the observable
 * result was a worker logging `ollama: request failed` three times per summary on any
 * machine without Ollama, leaving the draft `drafting` forever.
 *
 * ── Why only the LLM ─────────────────────────────────────────────────────────
 * Because it is the only port whose default needs something a fresh clone does not have.
 * `ASR_ADAPTER` and `ABHA_ADAPTER` already default to `mock`, `CODES_ADAPTER=seed` reads a
 * file in the repo, `TTS_ADAPTER=browser` runs in the patient's browser, and
 * `OCR_ADAPTER=tesseract` is a local WASM package. Routing those to mocks would make the
 * demo show less of the real system, not more.
 *
 * An override rather than a fallback, deliberately: it does not probe Ollama and switch on
 * failure. A flag whose effect depends on whether a service happened to answer is a flag
 * nobody can reason about, and "why did this deployment silently stop using our model" is a
 * question no hospital should have to ask. `env.ts` refuses `DEMO_MODE` in production, so
 * the override cannot reach a real deployment.
 */
const llmAdapter = (): typeof env.LLM_ADAPTER => (env.DEMO_MODE ? 'mock' : env.LLM_ADAPTER)

const cache = new Map<PortName, unknown>()

const memo = async <T>(name: PortName, load: () => Promise<T>): Promise<T> => {
  const existing = cache.get(name)
  if (existing) return existing as T
  const port = await load()
  cache.set(name, port)
  return port
}

export const llm = (): Promise<LlmPort> =>
  memo('llm', async () => {
    const selected = llmAdapter()
    /**
     * Never silent. A summary drafted from a fixture must not be mistakable for a summary
     * drafted from the patient's own answers, and this line is the operator-side half of
     * that — the patient-side half is `/api/summary` reporting `llmAdapter` and the consent
     * notice's sentence about where text is processed, both of which read `selection()`
     * below and so report `mock` too.
     */
    if (selected !== env.LLM_ADAPTER) {
      log.warn('DEMO_MODE overrides the configured LLM adapter', {
        configured: env.LLM_ADAPTER,
        using: selected,
        consequence: 'summaries are seeded fixtures, not drafted from this patient',
        remedy: 'set DEMO_MODE=false',
      })
    }
    switch (selected) {
      case 'ollama':
        return (await import('./llm/ollama')).ollamaLlm
      case 'anthropic':
        return (await import('./llm/anthropic')).anthropicLlm
      case 'mock':
        return (await import('./llm/mock')).mockLlm
    }
  })

export const ocr = (): Promise<OcrPort> =>
  memo('ocr', async () => {
    switch (env.OCR_ADAPTER) {
      case 'tesseract':
        return (await import('./ocr/tesseract')).tesseractOcr
      case 'bhashini':
        return (await import('./ocr/bhashini')).bhashiniOcr
      case 'mock':
        return (await import('./ocr/mock')).mockOcr
    }
  })

export const asr = (): Promise<AsrPort> =>
  memo('asr', async () => {
    switch (env.ASR_ADAPTER) {
      case 'whisper':
        return (await import('./asr/whisper')).whisperAsr
      case 'bhashini':
        return (await import('./asr/bhashini')).bhashiniAsr
      case 'mock':
        return (await import('./asr/mock')).mockAsr
    }
  })

/**
 * Which languages the SELECTED speech recogniser can actually transcribe.
 *
 * This exists because "does the kiosk have a microphone" is not one question. It is
 * one question per language, and the honest answer differs by adapter:
 *
 *   whisper    ['en'] — the sidecar loads `ggml-base.en.bin`, an English-only
 *              checkpoint. Given Hindi or Tamil speech it does not error; it returns
 *              confident English-looking words that reach a doctor formatted exactly
 *              like a real transcript. That is the failure this function prevents.
 *   bhashini   every shipped language. Dhruva has real Indic ASR models — at the
 *              cost of patient audio leaving the hospital, which is why it is not the
 *              default. Note that its EN model is the same English-only Whisper
 *              deployment (`ASR_SERVICE.englishWhisper`), routed per language.
 *   mock       every shipped language, because it transcribes nothing at all. It
 *              returns one localised sentence saying the recording was saved and not
 *              turned into text, so there is no wrong transcript to produce.
 *
 * ── Deliberately synchronous, and deliberately not on the port ───────────────
 * It reads `env` and returns a constant. No adapter is imported, so the kiosk's
 * per-question view can call it on every render without loading WASM or an SDK, and
 * `state.ts` can call it while assembling a response.
 *
 * Putting it on `AsrPort` instead was the obvious alternative and is worse: every
 * caller would become async, and the two places that need it most — building a
 * question view and deciding whether to draw a microphone — are precisely the places
 * where an `await` per question is a cost nobody would notice adding and everybody
 * would notice later.
 *
 * ── Where a multilingual Whisper would go ───────────────────────────────────
 * Here, and nowhere else. It is a one-line change in this function and a change of
 * checkpoint in docker-compose.yml — and it must NOT be made until somebody has
 * measured base-size multilingual accuracy on Indian-language clinical speech.
 * Shipping it unmeasured is the same mistake wearing a different filename.
 */
export const asrLanguages = (): readonly LanguageCode[] => {
  switch (env.ASR_ADAPTER) {
    case 'whisper':
      return ['en']
    case 'bhashini':
    case 'mock':
      return SHIPPED_LANGUAGE_CODES
  }
}

/**
 * Whether the kiosk should offer a microphone in this language.
 *
 * The UI half of the gate. `POST /api/audio` asks the same question again before it
 * stores anything, because a UI check alone is a suggestion and `fetch` does not
 * honour suggestions — and `whisper.ts` asks a third time in front of the model.
 * Three checks for one rule is not redundancy here; it is that each layer can be
 * edited without the other two, and the consequence of the rule lapsing is a
 * fabricated transcript in a clinical record.
 *
 * Consent is a SEPARATE condition and is not checked here: `voiceInput` must also be
 * granted, which `toQuestionView` combines with this. A patient who refused voice
 * gets no microphone in English either.
 */
export const voiceCaptureEnabled = (locale: LanguageCode): boolean =>
  asrLanguages().includes(locale)

export const tts = (): Promise<TtsPort> =>
  memo('tts', async () => {
    switch (env.TTS_ADAPTER) {
      case 'browser':
        return (await import('./tts/browser')).browserTts
      case 'bhashini':
        return (await import('./tts/bhashini')).bhashiniTts
      case 'mock':
        return (await import('./tts/mock')).mockTts
    }
  })

export const abha = (): Promise<AbhaPort> =>
  memo('abha', async () => {
    switch (env.ABHA_ADAPTER) {
      case 'mock':
        return (await import('./abha/mock')).mockAbha
      case 'abdm':
        return (await import('./abha/abdm')).abdmAbha
    }
  })

export const codes = (): Promise<CodesPort> =>
  memo('codes', async () => {
    switch (env.CODES_ADAPTER) {
      case 'seed':
        return (await import('./codes/seed')).seedCodes
      case 'csv':
        return (await import('./codes/csv')).csvCodes
    }
  })

/**
 * What each port is configured to use, without loading anything.
 *
 * `llmAdapter()` rather than `env.LLM_ADAPTER`, so this reports what `llm()` will actually
 * return. Reading the raw env here would make `/api/health`, the doctor's console footer and
 * the consent notice all say "ollama" while the summary was written by a fixture — and the
 * residency claim built on top of it would be a confident sentence that is wrong.
 */
export const selection = (): Readonly<Record<PortName, string>> => ({
  llm: llmAdapter(),
  ocr: env.OCR_ADAPTER,
  asr: env.ASR_ADAPTER,
  tts: env.TTS_ADAPTER,
  abha: env.ABHA_ADAPTER,
  codes: env.CODES_ADAPTER,
})

const loaders: Readonly<Record<PortName, () => Promise<{ name: string; leftPremises: boolean; health(signal?: AbortSignal): Promise<PortHealth> }>>> =
  {
    llm,
    ocr,
    asr,
    tts,
    abha,
    codes,
  }

export type ResidencyEntry = {
  readonly port: PortName
  readonly adapter: string
  readonly leftPremises: boolean
}

export type Residency = {
  readonly fullyOnPremise: boolean
  readonly ports: readonly ResidencyEntry[]
  readonly egress: readonly PortName[]
}

/**
 * Which ports send data out of the hospital, derived from the adapters themselves.
 *
 * Loads every selected adapter, which is acceptable because the only callers are
 * `/api/health` and the doctor's console footer, both of which are meant to be
 * able to say "this deployment is fully on-premise" and be right.
 */
export const residency = async (): Promise<Residency> => {
  const ports: ResidencyEntry[] = []
  for (const name of PORT_NAMES) {
    const port = await loaders[name]()
    ports.push({ port: name, adapter: port.name, leftPremises: port.leftPremises })
  }
  const egress = ports.filter((entry) => entry.leftPremises).map((entry) => entry.port)
  return { fullyOnPremise: egress.length === 0, ports, egress }
}

export type PortStatus = PortHealth & { readonly port: PortName }

/**
 * Health of every selected adapter, in parallel, with a shared deadline.
 *
 * A port whose probe throws is reported unhealthy rather than crashing the check —
 * a health endpoint that 500s tells an operator less than one that names the one
 * port that is down.
 */
export const healthAll = async (signal?: AbortSignal): Promise<readonly PortStatus[]> =>
  Promise.all(
    PORT_NAMES.map(async (name): Promise<PortStatus> => {
      try {
        const port = await loaders[name]()
        return { port: name, ...(await port.health(signal)) }
      } catch (error) {
        return {
          port: name,
          ok: false,
          adapter: selection()[name],
          latencyMs: null,
          detail: error instanceof Error ? error.message : 'adapter failed to load',
        }
      }
    }),
  )

export const __clearRegistryForTests = (): void => {
  cache.clear()
}
