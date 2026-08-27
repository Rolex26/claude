import { readFileSync } from 'node:fs'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { confidenceFrom, whisperAsr } from '@/adapters/asr/whisper'
import { CONSENT_SCOPE, type ConsentScope } from '@/db/schema'
import type { GrantMap } from '@/features/consent'
import { QUESTION_BY_KEY, VOICE_QUESTION_KEYS } from '@/features/interview/ontology'
import { toQuestionView } from '@/features/interview/view'
import { SHIPPED_LANGUAGE_CODES } from '@/lib/i18n/languages'
import type { AudioInput } from '@/ports'

/**
 * The on-premise speech adapter, and the gate that keeps it away from five of the
 * six shipped languages.
 *
 * Three properties are worth a test here, and they are the three the user asked for.
 *
 * 1. THE CONTRACT. `transcribe` takes audio and returns a transcript, a confidence
 *    and a provenance stamp — and refuses, rather than guesses, when the server
 *    answers with something it did not expect.
 *
 * 2. THE ENGLISH-ONLY GATE. `ggml-base.en.bin` handed Hindi speech does not fail; it
 *    emits confident English-looking words that reach a doctor formatted exactly like
 *    a real transcript. Voice is English-only today, every language types, and no
 *    language gets a silently-degraded transcript. That sentence is only true if the
 *    gate holds, so it is asserted at all three layers.
 *
 * 3. NO PHI IN LOGS. Not by inspecting what the adapter passes to the logger, but by
 *    capturing the bytes the real logger writes to stdout and searching them for the
 *    patient's own words. A transcript is free text with no pattern to match on, so
 *    `redact()` cannot save a caller who logs it — the only control that works is not
 *    logging it, and this is what proves it is not logged.
 *
 * Every network call is stubbed. Nothing in this file needs the sidecar running, which
 * is the point: the gate has to be checkable on a laptop with no model downloaded.
 */

/** A transcript that looks like what a real waiting-room answer looks like. */
const PHI = 'I have had chest pain since Tuesday and my name is Lakshmi Raman'

/** Every fragment of the above that must never appear in a log line. */
const PHI_FRAGMENTS: readonly string[] = [
  'chest pain',
  'Tuesday',
  'Lakshmi',
  'Raman',
  PHI,
]

const clip = (overrides: Partial<AudioInput> = {}): AudioInput => ({
  bytes: Buffer.alloc(2_048, 7),
  mimeType: 'audio/webm',
  locale: 'en',
  durationMs: 6_400,
  ...overrides,
})

type Captured = {
  readonly url: string
  readonly body: unknown
  readonly headers: HeadersInit | undefined
}

const captured: Captured[] = []

/**
 * Stub `fetch` with a fixed JSON answer.
 *
 * `httpForm` calls the global, so this is the seam. The response is a real `Response`
 * rather than a hand-rolled object so `response.ok` and `response.json()` behave
 * exactly as they do in production — a stub that returns `{ ok: true, json: … }`
 * would pass while a subtly wrong status check shipped.
 */
const respondWith = (body: unknown, status = 200): void => {
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    captured.push({
      url: typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
      body: init?.body,
      headers: init?.headers,
    })
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    )
  })
}

const formOf = (index = 0): FormData => {
  const body = captured[index]?.body
  if (!(body instanceof FormData)) {
    throw new Error(`request ${index} did not carry a FormData body`)
  }
  return body
}

const verboseJson = (text: string, language = 'english') => ({
  task: 'transcribe',
  language,
  duration: 6.4,
  text,
  segments: [
    { id: 0, text, start: 0, end: 6.4, temperature: 0, avg_logprob: -0.21, no_speech_prob: 0.02 },
  ],
})

beforeEach(() => {
  captured.length = 0
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('whisper asr contract', () => {
  it('is an on-premise port and says so before anything is called', () => {
    expect(whisperAsr.name).toBe('whisper')
    expect(whisperAsr.leftPremises).toBe(false)
    expect(typeof whisperAsr.transcribe).toBe('function')
    expect(typeof whisperAsr.health).toBe('function')
  })

  it('returns the transcript, a confidence and an on-premise provenance stamp', async () => {
    respondWith(verboseJson('there is a pain in my knee'))
    const output = await whisperAsr.transcribe(clip())

    expect(output.transcript).toBe('there is a pain in my knee')
    expect(output.locale).toBe('en')
    expect(output.confidence).not.toBeNull()
    expect(output.provenance.adapter).toBe('whisper')
    expect(output.provenance.leftPremises).toBe(false)
    expect(output.provenance.modelId).toBe('ggml-base.en.bin')
  })

  it('posts multipart to /inference and lets fetch own the content-type', async () => {
    respondWith(verboseJson('a short answer'))
    await whisperAsr.transcribe(clip())

    expect(captured).toHaveLength(1)
    expect(captured[0]?.url).toMatch(/\/inference$/)

    /**
     * The load-bearing negative. A multipart request must not carry a `content-type`
     * we wrote: fetch derives it from the FormData and appends the boundary it
     * generated, and a hand-set header would name a boundary that is not in the body.
     * The server would then read zero fields and answer 400 on a perfectly good clip.
     */
    const headers = new Headers(captured[0]?.headers)
    expect(headers.has('content-type')).toBe(false)
    expect(headers.get('accept')).toBe('application/json')
  })

  it('asks for verbose_json and greedy decoding', async () => {
    respondWith(verboseJson('a short answer'))
    await whisperAsr.transcribe(clip())

    const form = formOf()
    /** `json` returns `{ text }` alone, which would leave the language check blind. */
    expect(form.get('response_format')).toBe('verbose_json')
    /** Temperature sampling is what invents fluent text from unclear audio. */
    expect(form.get('temperature')).toBe('0')
  })

  it('names the upload from the sniffed type, so ffmpeg gets its demuxer hint', async () => {
    const cases: readonly (readonly [string, string])[] = [
      ['audio/webm', 'audio.webm'],
      ['audio/wav', 'audio.wav'],
      ['audio/x-wav', 'audio.wav'],
      ['audio/mp4', 'audio.m4a'],
      ['audio/x-m4a', 'audio.m4a'],
      ['audio/ogg', 'audio.ogg'],
      ['AUDIO/WEBM', 'audio.webm'],
    ]

    for (const [mimeType, expected] of cases) {
      captured.length = 0
      respondWith(verboseJson('a short answer'))
      await whisperAsr.transcribe(clip({ mimeType }))
      const file = formOf().get('file')
      expect(file).toBeInstanceOf(File)
      if (file instanceof File) expect(file.name, mimeType).toBe(expected)
    }
  })

  it('sends the bytes it was given, unaltered', async () => {
    respondWith(verboseJson('a short answer'))
    const bytes = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0xff])
    await whisperAsr.transcribe(clip({ bytes }))

    const file = formOf().get('file')
    expect(file).toBeInstanceOf(File)
    if (file instanceof File) {
      expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array(bytes))
    }
  })

  it('collapses whitespace and repairs nothing else', async () => {
    respondWith(verboseJson('  my  knee   hurts when i walk  '))
    const output = await whisperAsr.transcribe(clip())

    expect(output.transcript).toBe('my knee hurts when i walk')
    /** No capitalisation, no added full stop. The patient confirms this text. */
    expect(output.transcript.startsWith('my')).toBe(true)
    expect(output.transcript.endsWith('walk')).toBe(true)
  })

  it('refuses an audio type the upload allowlist does not name, before any call', async () => {
    respondWith(verboseJson('unreachable'))
    await expect(whisperAsr.transcribe(clip({ mimeType: 'audio/aiff' }))).rejects.toMatchObject({
      code: 'ADAPTER_CONTRACT_VIOLATION',
    })
    expect(captured).toHaveLength(0)
  })

  it('reports the sidecar being down as retryable rather than as a bad transcript', async () => {
    respondWith({ error: 'nope' }, 503)
    await expect(whisperAsr.transcribe(clip())).rejects.toMatchObject({
      code: 'ADAPTER_UNAVAILABLE',
      retryable: true,
    })
  })

  it('refuses a response shape it does not recognise', async () => {
    respondWith({ segments: [] })
    await expect(whisperAsr.transcribe(clip())).rejects.toMatchObject({
      code: 'ADAPTER_CONTRACT_VIOLATION',
    })
  })

  it('tolerates the extra keys the server actually emits', async () => {
    respondWith({
      ...verboseJson('a short answer'),
      detected_language: 'english',
      detected_language_probability: 0.98,
      language_probabilities: { en: 0.98 },
      segments: [
        {
          id: 0,
          text: 'a short answer',
          start: 0,
          end: 2,
          speaker: '0',
          tokens: [{ id: 50_364, text: 'a', p: 0.9 }],
          words: [{ word: 'a', start: 0, end: 0.2 }],
          temperature: 0,
          avg_logprob: -0.1,
          no_speech_prob: 0.01,
        },
      ],
    })

    const output = await whisperAsr.transcribe(clip())
    expect(output.transcript).toBe('a short answer')
  })

  it('degrades to no confidence rather than failing a clip the patient already gave', async () => {
    respondWith({ text: 'a short answer', language: 'english', segments: [{ text: 'a short answer' }] })
    const output = await whisperAsr.transcribe(clip())

    expect(output.transcript).toBe('a short answer')
    expect(output.confidence).toBeNull()
  })

  it('accepts a missing segments array, because plain json omits it', async () => {
    respondWith({ text: 'a short answer', language: 'english' })
    const output = await whisperAsr.transcribe(clip())

    expect(output.transcript).toBe('a short answer')
    expect(output.confidence).toBeNull()
  })
})

describe('whisper confidence', () => {
  it('is null when nothing measurable came back, never a made-up 0.5', () => {
    expect(confidenceFrom([])).toBeNull()
    expect(confidenceFrom([{ text: 'hello' }, { text: 'again' }])).toBeNull()
  })

  it('turns a log-probability into a 0..1 number', () => {
    expect(confidenceFrom([{ text: 'hello', avg_logprob: 0 }])).toBe(1)
    expect(confidenceFrom([{ text: 'hello', avg_logprob: Math.log(0.5) }])).toBe(0.5)
  })

  it('discounts a segment the model thinks is silence', () => {
    const speech = confidenceFrom([{ text: 'hello', avg_logprob: 0, no_speech_prob: 0.02 }])
    const noise = confidenceFrom([{ text: 'hello', avg_logprob: 0, no_speech_prob: 0.9 }])
    expect(speech).not.toBeNull()
    expect(noise).not.toBeNull()
    if (speech === null || noise === null) return
    expect(speech).toBeGreaterThan(noise)
    expect(noise).toBeCloseTo(0.1, 3)
  })

  it('clamps, because exp() of a value near zero can land above 1', () => {
    expect(confidenceFrom([{ text: 'hello', avg_logprob: 5 }])).toBe(1)
    expect(confidenceFrom([{ text: 'hello', avg_logprob: 0, no_speech_prob: 1.4 }])).toBe(0)
  })

  it('weights by segment length, so a two-word tail does not sink a long sentence', () => {
    const weighted = confidenceFrom([
      { text: 'a long and perfectly clear sentence about a knee', avg_logprob: 0 },
      { text: 'um', avg_logprob: Math.log(0.2) },
    ])
    expect(weighted).not.toBeNull()
    /** An unweighted mean of 1 and 0.2 would be 0.6. */
    expect(weighted).toBeGreaterThan(0.9)
  })

  it('counts a single-character segment for something rather than nothing', () => {
    expect(confidenceFrom([{ text: '', avg_logprob: Math.log(0.4) }])).toBe(0.4)
  })
})

describe('whisper health', () => {
  it('treats any HTTP answer as healthy, because there is no GET route', async () => {
    for (const status of [200, 404, 405, 501]) {
      captured.length = 0
      respondWith({}, status)
      const health = await whisperAsr.health()
      expect(health.ok, `HTTP ${status}`).toBe(true)
      expect(health.adapter).toBe('whisper')
      expect(health.detail).toContain('English only')
    }
  })

  it('probes the root, not /inference, so no encoder pass is paid per poll', async () => {
    respondWith({}, 404)
    await whisperAsr.health()
    expect(captured[0]?.url).toMatch(/\/$/)
    expect(captured[0]?.url).not.toContain('inference')
  })

  it('reports unreachable with the command that fixes it, and never the hostname', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed')))
    const health = await whisperAsr.health()

    expect(health.ok).toBe(false)
    expect(health.detail).toContain('--profile voice')
    /** A health payload is served to a browser; an internal hostname is free recon. */
    expect(health.detail).not.toContain('127.0.0.1')
    expect(health.detail).not.toContain('8080')
  })

  it('distinguishes a timeout from an unreachable host', async () => {
    const timeout = new Error('The operation was aborted due to timeout')
    timeout.name = 'TimeoutError'
    vi.stubGlobal('fetch', () => Promise.reject(timeout))

    const health = await whisperAsr.health()
    expect(health.ok).toBe(false)
    expect(health.detail).toContain('did not answer in time')
  })
})

/**
 * The gate, at every layer that has one.
 *
 * `asrLanguages()` reads `env` at module scope, so each case re-imports the registry
 * with a different `ASR_ADAPTER` — the same `process.env` + `vi.resetModules()` pattern
 * `proxy.test.ts` uses for the CSP flags.
 */
describe('the english-only gate', () => {
  const original = { ...process.env }

  beforeEach(() => {
    vi.resetModules()
  })

  afterEach(() => {
    process.env = { ...original }
    vi.resetModules()
  })

  const loadRegistry = async (adapter: 'whisper' | 'bhashini' | 'mock') => {
    process.env['ASR_ADAPTER'] = adapter
    /**
     * `env.ts` refuses to parse at all with `bhashini` selected and no credentials —
     * "is required when any adapter is set to bhashini" — so selecting it here means
     * supplying them. Both are `z.string().min(1)`, nothing is dialled, and NODE_ENV is
     * `test`, so the production refusal of placeholder secrets is not in play.
     */
    if (adapter === 'bhashini') {
      process.env['BHASHINI_USER_ID'] = 'test-user-id'
      process.env['BHASHINI_ULCA_API_KEY'] = 'test-ulca-key'
    }
    return import('@/adapters/registry')
  }

  it('offers voice in English alone under the on-premise adapter', async () => {
    const { asrLanguages, voiceCaptureEnabled } = await loadRegistry('whisper')

    expect(asrLanguages()).toEqual(['en'])
    expect(voiceCaptureEnabled('en')).toBe(true)
    for (const locale of SHIPPED_LANGUAGE_CODES) {
      if (locale === 'en') continue
      expect(voiceCaptureEnabled(locale), locale).toBe(false)
    }
  })

  /**
   * The mock keeps the recording and transcribes nothing, so there is no wrong
   * transcript for the gate to prevent — the microphone is offered in every language
   * and the patient is told, in their own language, that it was not written up.
   */
  it('offers voice in every shipped language under the mock', async () => {
    const { asrLanguages, voiceCaptureEnabled } = await loadRegistry('mock')

    expect([...asrLanguages()].sort()).toEqual([...SHIPPED_LANGUAGE_CODES].sort())
    for (const locale of SHIPPED_LANGUAGE_CODES) {
      expect(voiceCaptureEnabled(locale), locale).toBe(true)
    }
  })

  it('never claims a language the kiosk does not ship', async () => {
    for (const adapter of ['whisper', 'bhashini', 'mock'] as const) {
      vi.resetModules()
      const { asrLanguages } = await loadRegistry(adapter)
      for (const locale of asrLanguages()) {
        expect(SHIPPED_LANGUAGE_CODES, adapter).toContain(locale)
      }
    }
  })

  it('refuses at the adapter too, as a 500, because reaching it is our bug', async () => {
    respondWith(verboseJson('this should never be produced'))

    for (const locale of SHIPPED_LANGUAGE_CODES) {
      if (locale === 'en') continue
      await expect(whisperAsr.transcribe(clip({ locale })), locale).rejects.toMatchObject({
        code: 'MISCONFIGURED',
        httpStatus: 500,
      })
    }
    /** Refused before the request, so no Hindi audio ever reached the model. */
    expect(captured).toHaveLength(0)
  })

  it('refuses a response that reports any language but English', async () => {
    for (const language of ['hindi', 'tamil', 'bengali', 'nn', 'auto']) {
      captured.length = 0
      respondWith(verboseJson('confident english-looking nonsense', language))
      await expect(whisperAsr.transcribe(clip()), language).rejects.toMatchObject({
        code: 'ADAPTER_CONTRACT_VIOLATION',
      })
    }
  })

  it('accepts every spelling of English the server might use', async () => {
    for (const language of ['en', 'eng', 'english', 'English', ' ENGLISH ']) {
      captured.length = 0
      respondWith(verboseJson('a short answer', language))
      const output = await whisperAsr.transcribe(clip())
      expect(output.transcript, language).toBe('a short answer')
    }
  })

  it('trusts detected_language over the forced label when both are present', async () => {
    respondWith({ ...verboseJson('a short answer', 'english'), detected_language: 'hindi' })
    await expect(whisperAsr.transcribe(clip())).rejects.toMatchObject({
      code: 'ADAPTER_CONTRACT_VIOLATION',
    })
  })
})

describe('the gate reaches the microphone', () => {
  const granted: GrantMap = Object.freeze(
    Object.fromEntries(
      Object.values(CONSENT_SCOPE).map((scope) => [scope, true]),
    ) as Record<ConsentScope, boolean>,
  )

  const voiceQuestion = () => {
    const key = VOICE_QUESTION_KEYS[0]
    if (key === undefined) throw new Error('the ontology has no voice-enabled question')
    const question = QUESTION_BY_KEY.get(key)
    if (question === undefined) throw new Error(`ontology: ${key} is not indexed`)
    return question
  }

  it('draws no microphone when the recogniser cannot speak the language', () => {
    const question = voiceQuestion()
    expect(question.voice).toBe(true)

    expect(toQuestionView(question, 'en', granted, true).canSpeak).toBe(true)
    /** Consent granted, question speakable — and still no microphone. */
    expect(toQuestionView(question, 'hi', granted, false).canSpeak).toBe(false)
  })

  it('still draws none without consent, in a language the recogniser does speak', () => {
    const withoutVoice: GrantMap = { ...granted, [CONSENT_SCOPE.voiceInput]: false }
    expect(toQuestionView(voiceQuestion(), 'en', withoutVoice, true).canSpeak).toBe(false)
  })

  /**
   * A source-order assertion, and the only unit-level way to check this one.
   *
   * `POST /api/audio` refuses an unsupported language BEFORE `request.formData()`, for
   * the same reason it refuses missing consent first: a patient whose language cannot
   * be transcribed should never have had their audio in this process's memory at all.
   * Exercising the route properly needs a session, a database and a queue — which is
   * `tests/e2e`'s job — so what is checked here is the ordering, because reordering
   * these two lines is a silent change with a real consequence.
   */
  it('refuses in the route before the body is buffered', () => {
    const source = readFileSync(
      path.join(process.cwd(), 'src', 'app', 'api', 'audio', 'route.ts'),
      'utf8',
    )
    const gate = source.indexOf('voiceCaptureEnabled(')
    const body = source.indexOf('request.formData()')

    expect(gate, 'the language gate is missing from the route').toBeGreaterThan(-1)
    expect(body, 'the route no longer reads a multipart body').toBeGreaterThan(-1)
    expect(gate).toBeLessThan(body)
    expect(source).toContain('languageUnsupported')
  })
})

describe('no patient words in any log line', () => {
  const written: string[] = []

  beforeEach(() => {
    written.length = 0
    /**
     * The real logger, writing to a captured stdout — not a mocked logger. What is
     * being tested is the bytes that would land in the hospital's log aggregator,
     * which means the real serialiser and the real `redact()` must be in the path.
     * Mocking `@/lib/logger` would pass even if `redact()` were deleted.
     */
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: Uint8Array | string) => {
      written.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'))
      return true
    })
  })

  const lineFor = (message: string): Record<string, unknown> => {
    for (const chunk of written) {
      for (const line of chunk.split('\n')) {
        if (!line.startsWith('{') || !line.includes(message)) continue
        const parsed: unknown = JSON.parse(line)
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>
        }
      }
    }
    throw new Error(`no log line carried "${message}"`)
  }

  it('logs the transcription without the transcript', async () => {
    respondWith(verboseJson(PHI))
    const output = await whisperAsr.transcribe(clip())

    expect(output.transcript).toBe(PHI)

    const everything = written.join('')
    for (const fragment of PHI_FRAGMENTS) {
      expect(everything, fragment).not.toContain(fragment)
    }

    const line = lineFor('asr transcribed on premises')
    /**
     * Byte counts, a duration, a segment count, a length and a derived score. The
     * exact key set is asserted rather than only the absences, because the failure
     * this guards against is somebody adding `transcript` or `sample` in a hurry, and
     * a list of forbidden names cannot anticipate the one they choose.
     *
     * `characters` and not `transcriptLength`: this assertion is what caught the
     * original name being eaten by `redact()`, which replaces any field whose name
     * contains `transcript`. The count survived as `"[redacted]"` — harmless, and
     * useless. Renaming it back will fail here.
     */
    expect(Object.keys(line).sort()).toEqual([
      'adapter',
      'bytes',
      'characters',
      'confidence',
      'durationMs',
      'latencyMs',
      'level',
      'locale',
      'modelId',
      'msg',
      'segments',
      'ts',
    ])
    expect(line['bytes']).toBe(2_048)
    expect(line['durationMs']).toBe(6_400)
    expect(line['characters']).toBe(PHI.length)
  })

  it('keeps the patient out of the error it throws on a bad shape', async () => {
    respondWith({ text: 42, segments: [{ text: PHI }] })

    const error: unknown = await whisperAsr.transcribe(clip()).then(
      () => null,
      (thrown: unknown) => thrown,
    )
    expect(error).toBeInstanceOf(Error)
    if (!(error instanceof Error)) return

    /**
     * A Zod issue can quote the string it rejected, so only the issue COUNT goes into
     * `details`. This asserts the whole error, message and details together, carries
     * none of the text.
     */
    const serialised = `${error.message} ${JSON.stringify('details' in error ? error.details : {})}`
    for (const fragment of PHI_FRAGMENTS) {
      expect(serialised, fragment).not.toContain(fragment)
    }
    expect(serialised).toContain('issues')
  })

  it('keeps the patient out of the error it throws on the wrong language', async () => {
    respondWith(verboseJson(PHI, 'hindi'))

    const error: unknown = await whisperAsr.transcribe(clip()).then(
      () => null,
      (thrown: unknown) => thrown,
    )
    expect(error).toBeInstanceOf(Error)
    if (!(error instanceof Error)) return

    const serialised = `${error.message} ${JSON.stringify('details' in error ? error.details : {})}`
    for (const fragment of PHI_FRAGMENTS) {
      expect(serialised, fragment).not.toContain(fragment)
    }
    /** The language IS named — it is the thing the operator has to fix. */
    expect(error.message).toContain('hindi')
  })
})
