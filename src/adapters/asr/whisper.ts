/**
 * On-premise speech-to-text, via a whisper.cpp server on the same host.
 *
 * This is the adapter that lets the kiosk offer a microphone without a single byte
 * of patient audio leaving the building. `leftPremises` is `false` and that is the
 * whole reason the file exists — `bhashini.ts` does the same job and ships the
 * recording to a government endpoint, which is a decision a hospital has to make
 * deliberately rather than inherit from a default.
 *
 * The server side is `docker compose --profile voice up -d whisper`, and the weights
 * come from `pnpm fetch:whisper-model`.
 *
 * ── ENGLISH ONLY. Read this before "adding Hindi support" ─────────────────────
 * The sidecar loads `ggml-base.en.bin`, an English-only checkpoint. Handed Hindi or
 * Tamil speech it does not fail. It emits fluent, confident, English-looking words
 * that have nothing to do with what the patient said — and that output reaches a
 * doctor formatted exactly like a real transcript, next to a real recording, in a
 * field the doctor is being asked to accept. There is no failure mode in this
 * codebase worse than that one.
 *
 * So the refusal is in three places, deliberately:
 *
 *   1. HERE, as `misconfigured` — a 500, because reaching it means the two gates
 *      above it both failed and that is our bug, not the patient's.
 *   2. `POST /api/audio`, as `languageUnsupported` — a 400 with copy, for a client
 *      that asks anyway.
 *   3. `asrLanguages()` in ../registry.ts, which is what stops the microphone being
 *      drawn at all in the other five languages.
 *
 * Voice is English-only today, every language types, and no language gets a
 * silently-degraded transcript. That is the honest statement of where this is, and
 * it is a property of the available models rather than an oversight: `ASR_SERVICE`
 * in src/lib/i18n/languages.ts records that the Whisper deployment on Bhashini is
 * English-only too.
 *
 * ── The language is set on the server, not per request ───────────────────────
 * `/inference` accepts `file`, `temperature`, `temperature_inc`, `prompt`,
 * `carry_initial_prompt` and `response_format`. There is no language field, so this
 * adapter CANNOT force `-l en` per call — the `-l en` in docker-compose.yml is
 * load-bearing. What the adapter can do is check the language the server reports
 * back, and refuse a response that names anything but English. That check is below,
 * and it is the reason `response_format=verbose_json` is used for what is otherwise
 * a plain-text need.
 *
 * ── No transcript text in any log line ──────────────────────────────────────
 * §10, and the reason the log call at the bottom carries byte counts, a duration, a
 * segment count and a latency and nothing else. The transcript IS the patient's
 * chief complaint. `lib/logger` redacts, but a transcript is free text with no
 * pattern to match on, so redaction cannot save a caller who logs it — not logging
 * it is the only control that works. `src/worker/handlers/asr.ts` follows the same
 * rule at the layer above.
 */

import { z } from 'zod'

import { httpForm } from '@/adapters/http'
import { env } from '@/lib/env'
import { adapterContractViolation, misconfigured } from '@/lib/errors'
import type { LanguageCode } from '@/lib/i18n/languages'
import { logger } from '@/lib/logger'
import { ALLOWED_TYPES } from '@/lib/validation/uploads'
import type { AsrOutput, AsrPort, AudioInput, PortHealth } from '@/ports'
import { healthy, unhealthy } from '@/ports'

const NAME = 'whisper'

/** The only locale this adapter will accept. See the header. */
const SUPPORTED_LOCALE: LanguageCode = 'en'

/**
 * `whisper_lang_str_full` returns a full English name, so a response says
 * `"english"` where the `-l` flag said `"en"`. Both spellings are accepted and
 * everything else is refused; matching is case-insensitive because this is a label
 * from another process, not an identifier of ours.
 */
const ENGLISH_NAMES: ReadonlySet<string> = new Set(['en', 'eng', 'english'])

/**
 * The response shape, read from `examples/server/server.cpp` upstream.
 *
 * Loose in two directions on purpose. Extra keys are ignored (`z.object` strips),
 * because the server emits `detected_language_probability`, `language_probabilities`,
 * `tokens` and `words` under conditions this adapter does not control and does not
 * care about. And `avg_logprob` / `no_speech_prob` are optional even though the
 * source always emits them for `verbose_json`, because the confidence derived from
 * them is a nice-to-have: a missing field must degrade to `confidence: null`, never
 * to a failed transcription of audio a patient has already recorded.
 *
 * `compression_ratio` is NOT in here because it is commented out upstream and never
 * emitted — a schema that required it would reject every real response.
 */
const SegmentSchema = z.object({
  text: z.string(),
  avg_logprob: z.number().optional(),
  no_speech_prob: z.number().optional(),
})

const InferenceSchema = z.object({
  text: z.string(),
  /** Present for `verbose_json`; the full name, e.g. `"english"`. */
  language: z.string().optional(),
  /** Present when the server ran detection rather than being forced with `-l`. */
  detected_language: z.string().optional(),
  segments: z.array(SegmentSchema).default([]),
})

type Inference = z.infer<typeof InferenceSchema>

/**
 * The filename part of the multipart body.
 *
 * Derived from the SNIFFED MIME type via the upload allowlist, never from anything
 * the client sent — `checkUpload` already replaced the declared type with the one
 * the magic bytes prove, and this reads the same table so the two cannot drift.
 *
 * The extension matters despite `--convert`: the server writes the upload to a temp
 * file and hands the path to ffmpeg, which uses the extension as a demuxer hint. A
 * `.bin` full of Opus usually still works and sometimes does not, and "sometimes"
 * is not a property worth having in a clinical path.
 */
const filenameFor = (mimeType: string): string => {
  const normalised = mimeType.trim().toLowerCase()
  const match = ALLOWED_TYPES.find(
    (type) =>
      type.category === 'audio' &&
      (type.mimeType === normalised ||
        type.aliases.some((alias) => alias.toLowerCase() === normalised)),
  )
  if (match === undefined) {
    throw adapterContractViolation({
      message: `${NAME}: no audio type in the upload allowlist matches ${normalised}`,
      details: { adapter: NAME, mimeType: normalised },
    })
  }
  return `audio${match.extension}`
}

/**
 * A confidence number for the doctor UI, derived rather than measured.
 *
 * whisper.cpp reports no calibrated probability. What it reports per segment is
 * `avg_logprob` (mean log-probability of the chosen tokens) and `no_speech_prob`
 * (how strongly the model thinks the window is silence). `exp(avg_logprob)` turns
 * the first into a 0..1 number, and multiplying by `1 - no_speech_prob` discounts
 * the case Whisper is famous for: hallucinating a fluent sentence out of room noise.
 *
 * Weighted by the character length of each segment, so a long clear sentence is not
 * dragged down by a two-word tail, and clamped because floating-point exp of a value
 * near zero can land a hair above 1.
 *
 * `null` when no segment carried `avg_logprob`. A made-up 0.5 would be worse than an
 * absent number, because the UI renders an absent number as "not scored" and renders
 * 0.5 as a measurement.
 *
 * This is a PROXY, and the doctor-facing copy must not call it accuracy. It is
 * useful for the one thing it is used for — sorting a doctor's attention towards the
 * answers most likely to need a spoken correction.
 */
export const confidenceFrom = (segments: readonly Inference['segments'][number][]): number | null => {
  let weighted = 0
  let weight = 0

  for (const segment of segments) {
    if (segment.avg_logprob === undefined) continue
    const spoken = Math.exp(segment.avg_logprob)
    const speech = segment.no_speech_prob === undefined ? 1 : 1 - segment.no_speech_prob
    /** At least 1, so a single-character segment still counts for something. */
    const length = Math.max(1, segment.text.trim().length)
    weighted += Math.max(0, Math.min(1, spoken * speech)) * length
    weight += length
  }

  if (weight === 0) return null
  return Number(Math.max(0, Math.min(1, weighted / weight)).toFixed(3))
}

/**
 * Whitespace only. Whisper prefixes every segment with a space and the concatenation
 * arrives with runs of them; collapsing those is presentation. Nothing else is
 * touched — no capitalisation, no punctuation repair, no dictionary pass. A patient
 * confirms this text on screen and a doctor reads it, and both are entitled to see
 * what the recogniser actually produced.
 */
const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim()

const englishOrThrow = (parsed: Inference): void => {
  const reported = parsed.detected_language ?? parsed.language
  if (reported === undefined) return
  if (ENGLISH_NAMES.has(reported.trim().toLowerCase())) return

  /**
   * The sidecar answered about a non-English language, which means it is running a
   * multilingual checkpoint or without `-l en`. Refusing is the only safe move: the
   * text may be a real transcript of real Hindi, or it may be the confident nonsense
   * described in the header, and this adapter has no way to tell the two apart.
   * Better a failed job the operator can see in `/api/health` than a transcript
   * nobody can trust in a field a doctor is about to accept.
   */
  throw adapterContractViolation({
    message: `${NAME}: server reported language "${reported}" — this adapter is English only`,
    details: { adapter: NAME, reportedLanguage: reported, expected: SUPPORTED_LOCALE },
  })
}

const inferenceUrl = (): string => new URL('/inference', env.WHISPER_URL).toString()

export const whisperAsr: AsrPort = {
  name: NAME,
  leftPremises: false,

  async transcribe(input: AudioInput, signal?: AbortSignal): Promise<AsrOutput> {
    if (input.locale !== SUPPORTED_LOCALE) {
      /**
       * Unreachable through the UI and through `POST /api/audio`, both of which
       * refuse first. Kept as the innermost gate because the two outer ones are in
       * files that get edited for other reasons, and this is the one that sits
       * directly in front of the model.
       */
      throw misconfigured({
        message:
          `${NAME}: the loaded checkpoint is English only and must never be routed ` +
          `for ${input.locale} — see asrLanguages() in src/adapters/registry.ts`,
        details: { adapter: NAME, locale: input.locale, supported: SUPPORTED_LOCALE },
      })
    }

    const form = new FormData()
    form.append(
      'file',
      new Blob([new Uint8Array(input.bytes)], { type: input.mimeType }),
      filenameFor(input.mimeType),
    )
    /**
     * `verbose_json` rather than `json` so the response carries `segments` and the
     * reported language. `json` returns `{ "text": … }` and nothing else, which
     * would leave both the confidence number and the English-only check with nothing
     * to read.
     */
    form.append('response_format', 'verbose_json')
    /**
     * Zero, not the upstream default's fallback ladder. Temperature sampling is what
     * produces a fluent invention when the audio is unclear, and unclear audio is
     * the normal case in a waiting room. A patient re-reading their own answer needs
     * the greedy, boring transcription.
     */
    form.append('temperature', '0')

    const startedAt = performance.now()
    const response = await httpForm<unknown>({
      adapter: NAME,
      url: inferenceUrl(),
      form,
      timeoutMs: env.WHISPER_TIMEOUT_MS,
      signal,
    })
    const latencyMs = Math.round(performance.now() - startedAt)

    const result = InferenceSchema.safeParse(response)
    if (!result.success) {
      throw adapterContractViolation({
        message: `${NAME}: /inference response did not match the expected shape`,
        /**
         * `result.error.issues` carries paths, not values — and even so only the
         * count goes out, because a Zod issue on a `text` field can quote the string
         * it rejected and that string is the patient's own words.
         */
        details: { adapter: NAME, issues: result.error.issues.length },
      })
    }

    englishOrThrow(result.data)

    const transcript = tidy(result.data.text)
    const confidence = confidenceFrom(result.data.segments)

    /**
     * Byte length, duration, segment count, latency and a derived score. No
     * `transcript`, no `text`, no sample of either — see the header. `confidence` is
     * a number about the recogniser, not about the patient, and it is the field an
     * operator needs when someone reports that voice input "does not work".
     *
     * `characters` rather than `transcriptLength`, and the name is load-bearing:
     * `redact()` replaces any field whose name contains `transcript`, so the count
     * arrived in the log as `"[redacted]"` under the obvious name. That is the
     * redactor doing its job — a field that looks like it holds clinical free text is
     * emptied without asking — so the count has to be named for the number it is.
     */
    logger.info('asr transcribed on premises', {
      adapter: NAME,
      modelId: env.WHISPER_MODEL,
      locale: input.locale,
      bytes: input.bytes.byteLength,
      durationMs: input.durationMs,
      segments: result.data.segments.length,
      characters: transcript.length,
      confidence,
      latencyMs,
    })

    return {
      transcript,
      confidence,
      /**
       * `input.locale`, not the server's label. They have already been proved equal
       * by `englishOrThrow`, and echoing our own request keeps the returned type a
       * `LanguageCode` rather than whatever string another process chose to send.
       */
      locale: input.locale,
      provenance: { adapter: NAME, modelId: env.WHISPER_MODEL, leftPremises: false },
    }
  },

  async health(signal?: AbortSignal): Promise<PortHealth> {
    const startedAt = performance.now()

    try {
      /**
       * A bare GET on `/`, and any HTTP answer counts as healthy — including a 404.
       *
       * There is no GET route on this server: `/inference` and `/load` are both POST.
       * So a 404 is what a perfectly working whisper.cpp says to this request, and a
       * probe that required 2xx would report every healthy sidecar as down.
       *
       * What the 404 proves is more than reachability, and this is the useful part:
       * upstream `main()` calls `whisper_init_from_file_with_params` and exits on
       * failure BEFORE `svr.listen()`, so a process that has bound the port has
       * already loaded the model. Nothing is listening on a sidecar whose weights
       * are missing — which is the failure an operator who skipped
       * `pnpm fetch:whisper-model` will actually hit.
       *
       * [CHECK] That ordering is read from `examples/server/server.cpp`. If upstream
       * ever moves the load behind the listener, this check degrades from "the model
       * is loaded" to "a process is up" without saying so. The alternative — POSTing
       * a synthetic silent clip — was rejected on cost: whisper pads every input to
       * a 30-second window, so even 100ms of silence is a full encoder pass, and
       * `/api/health` gives every probe 2.5 seconds and is polled by a dashboard.
       */
      const probe = await fetch(new URL('/', env.WHISPER_URL).toString(), {
        method: 'GET',
        signal:
          signal === undefined
            ? AbortSignal.timeout(2_000)
            : AbortSignal.any([signal, AbortSignal.timeout(2_000)]),
        cache: 'no-store',
      })

      const latencyMs = Math.round(performance.now() - startedAt)
      return healthy(
        NAME,
        latencyMs,
        `whisper.cpp answered HTTP ${probe.status}; model ${env.WHISPER_MODEL} loaded, ` +
          'English only, audio never leaves the premises',
      )
    } catch (cause) {
      /**
       * Deliberately does not name the URL. `WHISPER_URL` is not a secret, but a
       * health payload is served to a browser and an internal hostname is free
       * reconnaissance; the operator who needs the address has the config file.
       */
      return unhealthy(
        NAME,
        cause instanceof Error && cause.name === 'TimeoutError'
          ? 'whisper.cpp did not answer in time — is the `voice` compose profile up?'
          : 'whisper.cpp is unreachable — run `docker compose --profile voice up -d whisper`',
      )
    }
  },
}
