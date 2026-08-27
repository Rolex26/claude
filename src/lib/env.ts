/**
 * The environment contract.
 *
 * Every configurable value in MediKiosk is declared once, here, and validated
 * with `.parse()` at import time. A misconfigured hospital deployment fails on
 * boot with a list of keys, not at 09:40 in a waiting room with a stack trace in
 * front of a patient.
 *
 * Three rules this file exists to enforce:
 *
 *   1. On-prem by default. `LLM_ADAPTER=ollama` and `OCR_ADAPTER=tesseract` are
 *      the defaults (§8 Module D), so a deployment that sets nothing sends no
 *      clinical text off the premises. Choosing a hosted adapter is an explicit,
 *      auditable act.
 *   2. A clean clone boots. Every key has a working local default, so `pnpm dev`
 *      works with no `.env` file at all. Production is where the screws tighten:
 *      see PRODUCTION_REQUIREMENTS below.
 *   3. No secret is ever printed. Validation failures name the key and describe
 *      the shape; for anything in SECRET_KEYS the message is replaced outright.
 *      §10 forbids identifiers in logs, and a boot crash is a log line.
 *
 * ── Server only ─────────────────────────────────────────────────────────────
 * This module reads `process.env` and throws if evaluated in a browser. Client
 * Components must NOT import it. A Client Component that needs a value receives
 * it as a prop from a Server Component — that is the Next 16 data flow, and it
 * also means we never have to reason about which keys got inlined into a bundle.
 * There is deliberately no `NEXT_PUBLIC_*` key in this schema.
 */

import { z } from 'zod'

if (typeof window !== 'undefined') {
  throw new Error(
    'src/lib/env.ts was imported in the browser. It reads process.env and must ' +
      'stay server-only — pass the value down from a Server Component instead.',
  )
}

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * `FOO=` (declared, empty) means "not set". Docker Compose, systemd unit files
 * and `.env` files all produce empty strings for keys an operator commented out
 * halfway, and an empty string that survives into `z.coerce.number()` becomes 0,
 * which is a silent wrong answer rather than an error.
 */
const withoutEmptyValues = (source: NodeJS.ProcessEnv): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'string' && value.trim() !== '') out[key] = value
  }
  return out
}

/**
 * Env booleans are strings, and `Boolean('false')` is `true`. Accept the spellings
 * an operator will actually type, and reject everything else loudly rather than
 * quietly treating `LLM_ADAPTER_STRICT=flase` as enabled.
 */
const envBool = (defaultValue: boolean) =>
  z
    .string()
    .default(defaultValue ? 'true' : 'false')
    .transform((value) => value.trim().toLowerCase())
    .pipe(z.enum(['true', 'false', '1', '0', 'yes', 'no', 'on', 'off']))
    .transform((value) => value === 'true' || value === '1' || value === 'yes' || value === 'on')

const envInt = (defaultValue: number, min: number, max: number) =>
  z.coerce.number().int().min(min).max(max).default(defaultValue)

/**
 * URL validation by scheme. `z.url()` exists in Zod 4.4.3 (verified), but it does
 * not usefully constrain `postgres://` or `redis://`, so scheme checking is done
 * against the WHATWG parser directly.
 */
const urlWithScheme = (schemes: readonly string[], label: string) =>
  z
    .string()
    .min(1)
    .refine(
      (value) => {
        try {
          return schemes.includes(new URL(value).protocol.replace(/:$/, ''))
        } catch {
          return false
        }
      },
      {
        message: `must be a ${label} URL (${schemes.map((s) => `${s}://`).join(' or ')})`,
      },
    )

/** 32 raw bytes, base64-encoded — the key size for AES-256-GCM in lib/crypto. */
const base64Key32 = z
  .string()
  .min(1)
  .refine((value) => Buffer.from(value, 'base64').length === 32, {
    message:
      'must be 32 bytes encoded as base64 (generate with: openssl rand -base64 32)',
  })

// ── Local defaults ─────────────────────────────────────────────────────────

/**
 * Values shipped in `.env.example`. They must work on a laptop and must never
 * reach production, so they are enumerated and rejected there. Keeping the list
 * here rather than in a comment means the check cannot rot away from the file.
 */
const DEV_PLACEHOLDERS = {
  SESSION_SECRET: 'dev-only-session-secret-change-me-0000000000',
  PHI_ENCRYPTION_KEY: 'ZGV2LW9ubHkta2V5LWRvLW5vdC11c2UtaW4tcHJvZC0=',
} as const

const LOCAL_DEFAULTS = {
  DATABASE_URL: 'postgres://medikiosk:medikiosk@127.0.0.1:5432/medikiosk',
  REDIS_URL: 'redis://127.0.0.1:6379',
  S3_ENDPOINT: 'http://127.0.0.1:9000',
  S3_ACCESS_KEY_ID: 'medikiosk',
  S3_SECRET_ACCESS_KEY: 'medikiosk-dev-secret',
} as const

/**
 * Deliberately NOT a member of LOCAL_DEFAULTS.
 *
 * That object is swept by a blanket production refusal below, and every key in it
 * is one the app cannot run without. WHISPER_URL is different: it is read by
 * exactly one adapter, and the default adapter is `mock`. Folding it into
 * LOCAL_DEFAULTS would refuse to boot every production deployment that never asked
 * for local speech recognition, over a key nothing in the process reads — the
 * definition of a check that trains operators to work around checks.
 *
 * So it gets its own rule, gated on `ASR_ADAPTER === 'whisper'`, which asks the
 * question that actually matters: is this deployment about to send patient audio to
 * 127.0.0.1 inside its own container, where nothing is listening.
 */
const WHISPER_LOCAL_DEFAULT = 'http://127.0.0.1:8080'

// ── Schema ─────────────────────────────────────────────────────────────────

const EnvSchema = z.object({
  // ── Runtime ──────────────────────────────────────────────────────────────
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  /**
   * Absolute origin the kiosk is served from. Needed for presigned-URL callbacks
   * and for the CSP report endpoint, both of which must be absolute.
   */
  APP_URL: urlWithScheme(['http', 'https'], 'http(s)').default('http://localhost:3000'),
  PORT: envInt(3000, 1, 65535),

  /**
   * §8: with adapters in demo mode nothing external is contacted and the seeded
   * fixtures are served instead. Default TRUE so a judge can clone and run.
   * Production refuses to boot with this on — see PRODUCTION_REQUIREMENTS.
   */
  DEMO_MODE: envBool(true),

  // ── Data stores ──────────────────────────────────────────────────────────
  DATABASE_URL: urlWithScheme(['postgres', 'postgresql'], 'PostgreSQL').default(
    LOCAL_DEFAULTS.DATABASE_URL,
  ),
  DATABASE_POOL_MAX: envInt(10, 1, 200),
  REDIS_URL: urlWithScheme(['redis', 'rediss'], 'Redis').default(LOCAL_DEFAULTS.REDIS_URL),

  /**
   * Rule 2 above says a clean clone boots. Without this it did not: every key had
   * a working local default, but the defaults point at a Postgres and a Redis that
   * a fresh clone has no way to start unless Docker happens to be installed and
   * running. `pnpm dev` came up and then every API call returned 500, which is a
   * worse first impression than refusing to start.
   *
   * When this is on, `src/instrumentation.ts` probes the addresses DATABASE_URL
   * and REDIS_URL name. If something is already listening it does nothing at all —
   * a developer with `docker compose up` running gets the real services and never
   * notices this key exists. If nothing is listening it starts in-process
   * stand-ins on those same addresses, so no other configuration changes.
   *
   * Three deliberate properties, because a fallback datastore is exactly the kind
   * of convenience that turns into a clinical incident:
   *
   *   1. Production refuses to boot with it on — see PRODUCTION_REQUIREMENTS.
   *   2. Real services always win. The fallback is only ever reached when the
   *      address is dead, so it cannot shadow a database that exists.
   *   3. It is never silent. Starting one writes a warning line naming the
   *      backend and its fidelity limits.
   */
  DEV_STORE_FALLBACK: envBool(true),

  /**
   * Object storage for scanned documents and audio. MinIO on-prem by default;
   * the same adapter speaks to S3 if a hospital already has one.
   */
  S3_ENDPOINT: urlWithScheme(['http', 'https'], 'http(s)').default(LOCAL_DEFAULTS.S3_ENDPOINT),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_BUCKET: z.string().min(1).default('medikiosk'),
  S3_ACCESS_KEY_ID: z.string().min(1).default(LOCAL_DEFAULTS.S3_ACCESS_KEY_ID),
  S3_SECRET_ACCESS_KEY: z.string().min(1).default(LOCAL_DEFAULTS.S3_SECRET_ACCESS_KEY),
  /** MinIO needs path-style addressing; real S3 does not. */
  S3_FORCE_PATH_STYLE: envBool(true),
  /** How long a document/audio download link stays valid. Short on purpose. */
  S3_PRESIGN_TTL_SECONDS: envInt(300, 30, 3600),

  // ── Crypto ───────────────────────────────────────────────────────────────
  /** Signs the session cookie. HttpOnly + Secure + SameSite, never localStorage. */
  SESSION_SECRET: z.string().min(32).default(DEV_PLACEHOLDERS.SESSION_SECRET),
  /** Encrypts PHI columns at rest (§10). Rotating this needs a re-encrypt job. */
  PHI_ENCRYPTION_KEY: base64Key32.default(DEV_PLACEHOLDERS.PHI_ENCRYPTION_KEY),

  // ── Adapters (§8 Module D: on-prem is the default, not the fallback) ──────
  /**
   * `ollama` keeps every token of clinical text inside the hospital. `anthropic`
   * is opt-in and must be a documented decision by the deploying institution.
   * `mock` returns the seeded fixture summaries and contacts nothing.
   */
  LLM_ADAPTER: z.enum(['ollama', 'anthropic', 'mock']).default('ollama'),
  /** `tesseract` runs in-process via WASM. `bhashini` leaves the premises. */
  OCR_ADAPTER: z.enum(['tesseract', 'bhashini', 'mock']).default('tesseract'),
  /**
   * `whisper` is on-premise speech-to-text: a whisper.cpp server in the compose
   * file, and no audio leaves the building. It is ENGLISH ONLY — see WHISPER_URL
   * below and `asrLanguages()` in src/adapters/registry.ts, which is what stops the
   * kiosk offering a microphone in the other five languages.
   *
   * `mock` remains the default because it needs no 148 MB download and no sidecar:
   * audio is stored, never transcribed, and the patient is told so.
   *
   * Turning on `bhashini` is what sends patient audio to a government endpoint, and
   * the consent copy says so.
   */
  ASR_ADAPTER: z.enum(['whisper', 'bhashini', 'mock']).default('mock'),
  /** `browser` = SpeechSynthesis on the kiosk itself; no audio leaves the room. */
  TTS_ADAPTER: z.enum(['browser', 'bhashini', 'mock']).default('browser'),
  /** ABHA linkage. `mock` issues fake addresses against the seeded sandbox. */
  ABHA_ADAPTER: z.enum(['mock', 'abdm']).default('mock'),
  /**
   * NAMASTE has no public bulk download and no official machine-readable
   * mapping file — codes are browsable at namaste.ayush.gov.in and that is all.
   * `seed` uses the hand-curated file in `content/`; `csv` reads an operator's
   * own export. There is no third option, because there is no official API.
   */
  CODES_ADAPTER: z.enum(['seed', 'csv']).default('seed'),
  /** Absolute path to the operator's NAMASTE CSV. Required when CODES_ADAPTER=csv. */
  CODES_CSV_PATH: z.string().min(1).optional(),

  // ── Tesseract ────────────────────────────────────────────────────────────
  /**
   * Directory holding the `.traineddata` files. Recognition itself is in-process
   * WASM and no image or text ever leaves the host — but when this is unset,
   * tesseract.js fetches its language data from a public CDN on first use. That
   * is a model download, not patient data, and the adapter says so out loud in a
   * warning rather than letting a hospital discover it in a firewall log.
   *
   * Set it to a mirrored directory for a genuinely air-gapped install.
   */
  TESSERACT_LANG_PATH: z.string().min(1).optional(),

  // ── Ollama ───────────────────────────────────────────────────────────────
  OLLAMA_BASE_URL: urlWithScheme(['http', 'https'], 'http(s)').default(
    'http://127.0.0.1:11434',
  ),
  /**
   * [CHECK] Tag must exist on the deployment host — `ollama pull llama3.1:8b`.
   * We do not pin a digest: hospitals mirror their own model registries and a
   * hard-pinned digest would make the default unbootable for them.
   */
  OLLAMA_MODEL: z.string().min(1).default('llama3.1:8b'),
  OLLAMA_TIMEOUT_MS: envInt(120_000, 1_000, 600_000),

  // ── Whisper (used when ASR_ADAPTER=whisper) ──────────────────────────────
  /**
   * A whisper.cpp server on the premises. `docker compose --profile voice up -d`
   * starts it and `pnpm fetch:whisper-model` fetches the weights it loads.
   *
   * ── English only, and that is the model, not the setting ─────────────────
   * The service loads `ggml-base.en.bin`. An English-only Whisper checkpoint fed
   * Hindi or Tamil speech does not fail — it returns confident English-looking
   * words, which reaches a doctor looking exactly like a transcript. So the adapter
   * refuses every locale but `en` and the kiosk draws no microphone for the other
   * five: voice is English-only today, every language types, and no language gets a
   * silently-degraded transcript.
   *
   * ── http is intended ─────────────────────────────────────────────────────
   * `http://` is allowed here where BHASHINI_* and ABDM_* demand https, and the
   * asymmetry is the point: those cross the internet, this crosses a Docker bridge
   * or a loopback interface. Requiring TLS between two containers on the same host
   * would mean a certificate authority for a connection that never leaves the
   * kernel, and operators would answer it with a self-signed cert and
   * NODE_TLS_REJECT_UNAUTHORIZED=0. Put it on https if it crosses a real network.
   */
  WHISPER_URL: urlWithScheme(['http', 'https'], 'http(s)').default(WHISPER_LOCAL_DEFAULT),
  /**
   * Generous, because this is CPU inference on the smallest useful model and the
   * caller is a queued worker rather than a request a patient is waiting on. A
   * 60-second answer on a busy 4-thread box is normal; the kiosk has already told
   * the patient their recording is being written up.
   */
  WHISPER_TIMEOUT_MS: envInt(120_000, 1_000, 600_000),
  /**
   * A LABEL, not a probe.
   *
   * Every derived artefact stores a `Provenance` row so a hospital can prove, per
   * record, what produced the text — and "whisper" alone does not distinguish
   * `base.en` from `small.en`, which is a real accuracy difference a reviewing
   * doctor is entitled to know about.
   *
   * [CHECK] whisper.cpp's server exposes no endpoint that reports the loaded model,
   * so this CANNOT be verified at runtime: it is what the operator says the sidecar
   * was started with. It must match the `--model` flag on the `whisper` service in
   * docker-compose.yml. If you change one, change the other — a wrong value here is
   * a wrong provenance record, which is worse than no provenance record.
   */
  WHISPER_MODEL: z.string().min(1).default('ggml-base.en.bin'),

  // ── Anthropic (opt-in; only reachable when LLM_ADAPTER=anthropic) ─────────
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  ANTHROPIC_MODEL: z.string().min(1).default('claude-sonnet-5'),

  // ── Bhashini (opt-in; §9) ────────────────────────────────────────────────
  /**
   * Two credentials and two endpoints, because ULCA and Dhruva are separate
   * services: you authenticate against ULCA to discover a pipeline, then call
   * Dhruva for inference with the key ULCA hands back.
   */
  BHASHINI_USER_ID: z.string().min(1).optional(),
  BHASHINI_ULCA_API_KEY: z.string().min(1).optional(),
  BHASHINI_INFERENCE_API_KEY: z.string().min(1).optional(),
  /** [CHECK] Re-confirm against your own ULCA account before a live demo. */
  BHASHINI_PIPELINE_ID: z.string().min(1).default('64392f96daac500b55c543cd'),
  BHASHINI_CONFIG_URL: urlWithScheme(['https'], 'https').default(
    'https://meity-auth.ulcacontrib.org/ulca/apis/v0/model/getModelsPipeline',
  ),
  BHASHINI_INFERENCE_URL: urlWithScheme(['https'], 'https').default(
    'https://dhruva-api.bhashini.gov.in/services/inference/pipeline',
  ),
  BHASHINI_TIMEOUT_MS: envInt(30_000, 1_000, 120_000),

  // ── ABDM / ABHA (opt-in) ─────────────────────────────────────────────────
  /**
   * §10, non-negotiable: an Aadhaar number is never written to our database. The
   * ABDM flow returns an ABHA address and that address is the only thing stored.
   */
  ABDM_BASE_URL: urlWithScheme(['https'], 'https').optional(),
  ABDM_CLIENT_ID: z.string().min(1).optional(),
  ABDM_CLIENT_SECRET: z.string().min(1).optional(),

  // ── Consent (§8 Module D, two-table erasure design) ──────────────────────
  /**
   * Bumped whenever the notice text changes. `consent_receipts` stores this
   * version plus a SHA-256 of the notice, and no personal data, so a receipt
   * survives erasure of the patient row it refers to.
   */
  CONSENT_NOTICE_VERSION: z.string().min(1).default('2026-08-24.1'),

  // ── Uploads (§10) ────────────────────────────────────────────────────────
  /** Hard cap, enforced before the body is read and again server-side. 10 MiB. */
  UPLOAD_MAX_BYTES: envInt(10_485_760, 1_024, 52_428_800),
  UPLOAD_MAX_FILES_PER_SESSION: envInt(12, 1, 100),

  // ── Content Security Policy (§10: report-only first, then tighten) ───────
  CSP_REPORT_ONLY: envBool(true),
  CSP_REPORT_PATH: z.string().startsWith('/').default('/api/csp-report'),

  // ── Sessions and rate limits ─────────────────────────────────────────────
  /** A kiosk left mid-interview must clear itself before the next patient sits. */
  KIOSK_IDLE_TIMEOUT_SECONDS: envInt(120, 30, 900),
  STAFF_SESSION_TTL_SECONDS: envInt(28_800, 300, 86_400),
  RATE_LIMIT_WINDOW_SECONDS: envInt(60, 1, 3600),
  RATE_LIMIT_MAX_REQUESTS: envInt(120, 1, 100_000),

  // ── Worker ───────────────────────────────────────────────────────────────
  WORKER_CONCURRENCY: envInt(2, 1, 64),
  QUEUE_PREFIX: z.string().min(1).default('medikiosk'),

  // ── Observability ────────────────────────────────────────────────────────
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  /**
   * Emergency switch, not a feature. It disables the redaction pass in
   * lib/logger, so it is refused in production and named to be obvious in a
   * config review.
   */
  LOG_UNREDACTED_DANGEROUS: envBool(false),
})

/**
 * Cross-field rules that a per-key schema cannot express.
 *
 * Each one is a real failure mode observed in this class of deployment: an
 * adapter switched on without its credentials, or a laptop default reaching a
 * hospital. They are checked in the same pass so an operator sees every problem
 * at once instead of fixing six in sequence.
 */
const withCrossFieldRules = EnvSchema.superRefine((value, ctx) => {
  const isProduction = value.NODE_ENV === 'production'

  /**
   * `params.safe` marks a message as hand-authored here, so `formatIssues` prints
   * it verbatim even for a secret key. Without the flag, an operator whose
   * SESSION_SECRET is still the placeholder would be told only "invalid", which
   * is the least useful true statement available.
   */
  const require = (
    ok: boolean,
    path: keyof z.infer<typeof EnvSchema>,
    message: string,
  ) => {
    if (!ok) ctx.addIssue({ code: 'custom', path: [path], message, params: { safe: true } })
  }

  // Adapters must arrive with their credentials.
  require(
    value.LLM_ADAPTER !== 'anthropic' || value.ANTHROPIC_API_KEY !== undefined,
    'ANTHROPIC_API_KEY',
    'is required when LLM_ADAPTER=anthropic',
  )
  const needsBhashini =
    value.OCR_ADAPTER === 'bhashini' ||
    value.ASR_ADAPTER === 'bhashini' ||
    value.TTS_ADAPTER === 'bhashini'
  require(
    !needsBhashini || value.BHASHINI_USER_ID !== undefined,
    'BHASHINI_USER_ID',
    'is required when any adapter is set to bhashini',
  )
  require(
    !needsBhashini || value.BHASHINI_ULCA_API_KEY !== undefined,
    'BHASHINI_ULCA_API_KEY',
    'is required when any adapter is set to bhashini',
  )
  require(
    value.ABHA_ADAPTER !== 'abdm' || value.ABDM_BASE_URL !== undefined,
    'ABDM_BASE_URL',
    'is required when ABHA_ADAPTER=abdm',
  )
  require(
    value.ABHA_ADAPTER !== 'abdm' || value.ABDM_CLIENT_ID !== undefined,
    'ABDM_CLIENT_ID',
    'is required when ABHA_ADAPTER=abdm',
  )
  require(
    value.ABHA_ADAPTER !== 'abdm' || value.ABDM_CLIENT_SECRET !== undefined,
    'ABDM_CLIENT_SECRET',
    'is required when ABHA_ADAPTER=abdm',
  )
  require(
    value.CODES_ADAPTER !== 'csv' || value.CODES_CSV_PATH !== undefined,
    'CODES_CSV_PATH',
    'is required when CODES_ADAPTER=csv (NAMASTE has no public bulk download, ' +
      'so the CSV must come from your own export)',
  )

  // Laptop values must not reach a hospital.
  require(
    !isProduction || value.SESSION_SECRET !== DEV_PLACEHOLDERS.SESSION_SECRET,
    'SESSION_SECRET',
    'is still the .env.example placeholder and must be replaced in production',
  )
  require(
    !isProduction || value.PHI_ENCRYPTION_KEY !== DEV_PLACEHOLDERS.PHI_ENCRYPTION_KEY,
    'PHI_ENCRYPTION_KEY',
    'is still the .env.example placeholder and must be replaced in production',
  )
  require(
    !isProduction || !value.DEMO_MODE,
    'DEMO_MODE',
    'must be false in production — demo mode serves fixtures instead of contacting real services',
  )
  require(
    !isProduction || !value.LOG_UNREDACTED_DANGEROUS,
    'LOG_UNREDACTED_DANGEROUS',
    'must be false in production — PHI must never appear in a log line',
  )
  /**
   * The one that matters most in this list. The stand-in stores keep data in a
   * local directory and in process memory; a hospital that reached them would be
   * writing clinical records somewhere nobody backs up and losing the session
   * store on every restart. Refusing the flag outright means the only way to run
   * MediKiosk in production is against a real Postgres and a real Redis, and a
   * deployment that forgot to start them fails on boot rather than at 09:40.
   */
  require(
    !isProduction || !value.DEV_STORE_FALLBACK,
    'DEV_STORE_FALLBACK',
    'must be false in production — the in-process stand-in stores are for local ' +
      'development only and must never hold clinical records',
  )
  require(
    !isProduction || value.APP_URL.startsWith('https://'),
    'APP_URL',
    'must be https in production — the session cookie is Secure and will not be sent over http',
  )
  for (const [key, fallback] of Object.entries(LOCAL_DEFAULTS)) {
    const current = value[key as keyof typeof LOCAL_DEFAULTS]
    require(
      !isProduction || current !== fallback,
      key as keyof z.infer<typeof EnvSchema>,
      'is still the local development default and must be set explicitly in production',
    )
  }
  /**
   * The same rule as the loop above, gated on the adapter that reads the key.
   *
   * WHISPER_URL is not in LOCAL_DEFAULTS on purpose — see the comment beside
   * WHISPER_LOCAL_DEFAULT. In short: DATABASE_URL is read by every deployment, so a
   * blanket refusal is right; WHISPER_URL is read only when ASR_ADAPTER=whisper, and
   * refusing it unconditionally would break production stacks running the default
   * `mock` over a value nothing in the process opens.
   *
   * When it IS read, `127.0.0.1:8080` inside a container is the container itself,
   * and the failure is a queued transcription job retrying against a closed port —
   * visible in `/api/health` as a degraded adapter, hours after the deploy, with
   * patient audio already sitting in object storage waiting for it. Naming
   * `http://whisper:8080` on boot is cheaper. `docker-compose.yml` sets it on both
   * `app` and `worker` already.
   */
  require(
    !isProduction ||
      value.ASR_ADAPTER !== 'whisper' ||
      value.WHISPER_URL !== WHISPER_LOCAL_DEFAULT,
    'WHISPER_URL',
    'is still the local development default and must name the whisper.cpp service ' +
      'explicitly in production (e.g. http://whisper:8080) when ASR_ADAPTER=whisper',
  )
})

export type Env = z.infer<typeof EnvSchema>

/**
 * Keys whose Zod-generated validation message is discarded and replaced. Zod's
 * own messages do not echo string values, but "does not echo today" is not a
 * guarantee worth betting a credential on, and a boot failure is written to a log
 * the hospital's ops team can read.
 *
 * Messages authored in `withCrossFieldRules` carry `params.safe` and are exempt —
 * they are constants in this file and cannot contain a value.
 */
const SECRET_KEYS: ReadonlySet<string> = new Set([
  'SESSION_SECRET',
  'PHI_ENCRYPTION_KEY',
  'S3_SECRET_ACCESS_KEY',
  'S3_ACCESS_KEY_ID',
  'ANTHROPIC_API_KEY',
  'BHASHINI_USER_ID',
  'BHASHINI_ULCA_API_KEY',
  'BHASHINI_INFERENCE_API_KEY',
  'ABDM_CLIENT_ID',
  'ABDM_CLIENT_SECRET',
  // Connection strings carry an embedded password.
  'DATABASE_URL',
  'REDIS_URL',
])

const isSafeMessage = (issue: z.core.$ZodIssue): boolean =>
  issue.code === 'custom' && issue.params?.['safe'] === true

const formatIssues = (error: z.ZodError): string =>
  error.issues
    .map((issue) => {
      const key = issue.path.join('.') || '(root)'
      const message =
        SECRET_KEYS.has(key) && !isSafeMessage(issue)
          ? 'invalid — see .env.example for the expected shape (value withheld)'
          : issue.message
      return `  ${key}: ${message}`
    })
    .sort()
    .join('\n')

const parseEnv = (source: NodeJS.ProcessEnv): Env => {
  const result = withCrossFieldRules.safeParse(withoutEmptyValues(source))
  if (result.success) return result.data
  throw new Error(
    `Invalid environment. MediKiosk refuses to start.\n\n${formatIssues(result.error)}\n\n` +
      'Copy .env.example to .env.local and fill in the keys above.',
  )
}

/**
 * Parsed once, at import. Exported as the only way to read configuration —
 * `process.env` is not referenced anywhere else in `src/`, which is what makes
 * this file an actual contract instead of documentation.
 */
export const env: Env = parseEnv(process.env)

export const isProduction = env.NODE_ENV === 'production'
export const isDevelopment = env.NODE_ENV === 'development'
export const isTest = env.NODE_ENV === 'test'

/**
 * True when no clinical text or audio can leave the hospital under the current
 * configuration. Surfaced in the doctor UI and the README, because "on-prem"
 * should be something the deployment can prove rather than claim.
 *
 * `whisper` counts here and `bhashini` does not, and that is the whole distinction
 * this flag exists to draw: one is a container on the same host, the other is a
 * government endpoint on the internet. This is a static read of the configuration —
 * the authoritative version is `residency()` in src/adapters/registry.ts, which asks
 * each loaded port object for its own `leftPremises` and therefore cannot drift from
 * what the adapters actually do.
 */
export const isFullyOnPremise =
  (env.LLM_ADAPTER === 'ollama' || env.LLM_ADAPTER === 'mock') &&
  (env.OCR_ADAPTER === 'tesseract' || env.OCR_ADAPTER === 'mock') &&
  (env.ASR_ADAPTER === 'whisper' || env.ASR_ADAPTER === 'mock') &&
  (env.TTS_ADAPTER === 'browser' || env.TTS_ADAPTER === 'mock')

/** Exposed for tests, so the schema can be exercised without mutating process.env. */
export const __parseEnvForTests = parseEnv
export const __DEV_PLACEHOLDERS = DEV_PLACEHOLDERS
