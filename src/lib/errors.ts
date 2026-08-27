/**
 * The error taxonomy.
 *
 * One class, one closed list of codes, and a hard rule about what crosses the
 * wire. The rule exists because the default behaviour of every web framework is
 * to leak: a Postgres unique-violation message contains the conflicting value, a
 * Zod issue contains the path, and an OCR failure contains the filename the
 * patient's relative wrote on their prescription.
 *
 * So every error has two faces:
 *
 *   internal   `message`, `cause`, `details` — full fidelity, for the log. Passes
 *              through `redact()` on its way there like everything else.
 *   public     `code` and nothing else that varies. What the client receives.
 *
 * The client renders copy from `code`, not from `message`. That is not only a
 * privacy control: patient-facing text has to appear in six languages, and an
 * English sentence assembled on the server can never be one of them.
 *
 * `expose: true` opts a specific error into sending its message verbatim, for the
 * handful of cases where the message is a fixed string we wrote ourselves and it
 * genuinely helps. It is never set from a caught third-party error.
 */

/**
 * Every failure MediKiosk can name. A const object rather than an enum (§3): an
 * enum does not survive type erasure, and these codes are also strings in a log
 * store and in the client's copy table, so they must be real strings everywhere.
 */
export const ERROR_CODE = {
  // ── Client-caused (4xx) ──────────────────────────────────────────────────
  /** Malformed request the schema rejected. */
  BAD_REQUEST: 'BAD_REQUEST',
  /** Zod rejected the body/params. Carries field paths in `details`. */
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  /** No session, or a session that no longer resolves. */
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  /** Authenticated, but not this resource. Staff routes, other kiosks' intakes. */
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  /**
   * The record existed and was deliberately destroyed — an erasure tombstone (§8
   * Module D). Distinct from NOT_FOUND because the UI copy differs and the honest
   * answer differs: "we cannot find that" invites the patient to retype their code,
   * where "that record was erased at your request" is the fact.
   */
  GONE: 'GONE',
  /** Two writers, one intake. Or an intake already handed to the doctor. */
  CONFLICT: 'CONFLICT',
  /** Over UPLOAD_MAX_BYTES, or over the per-session file count. */
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  /** Failed the magic-bytes / MIME / extension allowlist (§10). */
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  RATE_LIMITED: 'RATE_LIMITED',

  // ── Domain (4xx, but specific enough that the UI has real copy for them) ──
  /**
   * The patient has not granted the consent this operation needs. Never
   * auto-granted, never inferred from a previous visit (§8 Module D).
   */
  CONSENT_REQUIRED: 'CONSENT_REQUIRED',
  /** Kiosk sat idle past KIOSK_IDLE_TIMEOUT_SECONDS and cleared itself. */
  SESSION_EXPIRED: 'SESSION_EXPIRED',
  /** The doctor has accepted the summary; the intake is now read-only. */
  INTAKE_LOCKED: 'INTAKE_LOCKED',
  /** Asked for a language whose status is 'planned', not 'shipped'. */
  LANGUAGE_UNSUPPORTED: 'LANGUAGE_UNSUPPORTED',

  // ── Ours (5xx) ───────────────────────────────────────────────────────────
  /**
   * A port's adapter could not be reached — Ollama down, Bhashini timing out,
   * MinIO unreachable. Distinct from INTERNAL because it is usually transient and
   * the UI can offer "try again" honestly.
   */
  ADAPTER_UNAVAILABLE: 'ADAPTER_UNAVAILABLE',
  /** Adapter answered, but with something that failed our own schema. */
  ADAPTER_CONTRACT_VIOLATION: 'ADAPTER_CONTRACT_VIOLATION',
  /**
   * Configuration is wrong in a way that only shows up at runtime — an adapter
   * selected without its credentials past what env.ts can prove statically.
   */
  MISCONFIGURED: 'MISCONFIGURED',
  DATABASE_ERROR: 'DATABASE_ERROR',
  STORAGE_ERROR: 'STORAGE_ERROR',
  /** The last resort. Anything that reaches a handler unrecognised. */
  INTERNAL: 'INTERNAL',
} as const

export type ErrorCode = (typeof ERROR_CODE)[keyof typeof ERROR_CODE]

/** HTTP status per code. Exhaustive by construction — a new code will not compile. */
const HTTP_STATUS: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 422,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  GONE: 410,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  RATE_LIMITED: 429,

  CONSENT_REQUIRED: 403,
  SESSION_EXPIRED: 401,
  INTAKE_LOCKED: 409,
  LANGUAGE_UNSUPPORTED: 400,

  ADAPTER_UNAVAILABLE: 503,
  ADAPTER_CONTRACT_VIOLATION: 502,
  MISCONFIGURED: 500,
  DATABASE_ERROR: 500,
  STORAGE_ERROR: 500,
  INTERNAL: 500,
}

/**
 * Whether retrying the identical request could plausibly succeed. Drives the
 * `Retry-After` header and whether the kiosk offers a retry button or routes the
 * patient to the desk — a kiosk that says "try again" for a permanent failure
 * teaches a patient to poke at a screen while their turn passes.
 */
const RETRYABLE: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  ERROR_CODE.RATE_LIMITED,
  ERROR_CODE.ADAPTER_UNAVAILABLE,
  ERROR_CODE.DATABASE_ERROR,
  ERROR_CODE.STORAGE_ERROR,
])

/**
 * Structured context attached to an error for the log. Passes through `redact()`
 * like any other payload, so a `details` that happens to contain a phone number is
 * masked rather than printed — but do not rely on that. Put ids here, not values.
 */
export type ErrorDetails = Record<string, unknown>

export type AppErrorOptions = {
  /** Internal message. Never sent to a client unless `expose` is true. */
  readonly message?: string
  readonly cause?: unknown
  readonly details?: ErrorDetails
  /**
   * Send `message` to the client verbatim. Only ever set for a fixed string
   * written in our source. Defaults to false, which is the safe direction.
   */
  readonly expose?: boolean
}

export class AppError extends Error {
  readonly code: ErrorCode
  readonly httpStatus: number
  readonly details: ErrorDetails | undefined
  readonly expose: boolean
  readonly retryable: boolean

  constructor(code: ErrorCode, options: AppErrorOptions = {}) {
    super(options.message ?? code, options.cause === undefined ? {} : { cause: options.cause })
    this.name = 'AppError'
    this.code = code
    this.httpStatus = HTTP_STATUS[code]
    this.details = options.details
    this.expose = options.expose ?? false
    this.retryable = RETRYABLE.has(code)
    // Keeps the stack pointing at the throw site rather than at this constructor.
    Error.captureStackTrace?.(this, AppError)
  }
}

export const isAppError = (value: unknown): value is AppError => value instanceof AppError

// ── Named constructors ─────────────────────────────────────────────────────
// Terser at the call site than `new AppError(ERROR_CODE.X, {...})`, and they make
// a grep for `notFound(` find every 404 in the codebase.

const make =
  (code: ErrorCode) =>
  (options: AppErrorOptions = {}): AppError =>
    new AppError(code, options)

export const badRequest = make(ERROR_CODE.BAD_REQUEST)
export const unauthenticated = make(ERROR_CODE.UNAUTHENTICATED)
export const forbidden = make(ERROR_CODE.FORBIDDEN)
export const notFound = make(ERROR_CODE.NOT_FOUND)
export const gone = make(ERROR_CODE.GONE)
export const conflict = make(ERROR_CODE.CONFLICT)
export const payloadTooLarge = make(ERROR_CODE.PAYLOAD_TOO_LARGE)
export const unsupportedMediaType = make(ERROR_CODE.UNSUPPORTED_MEDIA_TYPE)
export const rateLimited = make(ERROR_CODE.RATE_LIMITED)
export const validationFailed = make(ERROR_CODE.VALIDATION_FAILED)
export const consentRequired = make(ERROR_CODE.CONSENT_REQUIRED)
export const sessionExpired = make(ERROR_CODE.SESSION_EXPIRED)
export const intakeLocked = make(ERROR_CODE.INTAKE_LOCKED)
export const languageUnsupported = make(ERROR_CODE.LANGUAGE_UNSUPPORTED)
export const adapterUnavailable = make(ERROR_CODE.ADAPTER_UNAVAILABLE)
export const adapterContractViolation = make(ERROR_CODE.ADAPTER_CONTRACT_VIOLATION)
export const misconfigured = make(ERROR_CODE.MISCONFIGURED)
export const databaseError = make(ERROR_CODE.DATABASE_ERROR)
export const storageError = make(ERROR_CODE.STORAGE_ERROR)
export const internal = make(ERROR_CODE.INTERNAL)

/**
 * Normalise anything a `catch` can produce into an AppError.
 *
 * An AppError passes through unchanged. Everything else becomes INTERNAL with the
 * original attached as `cause` — deliberately NOT as the message, because the
 * message of a caught error is the single most likely place for a stray
 * identifier, and `expose` stays false so it cannot reach a client.
 *
 * A thrown non-Error (`throw 'nope'`, or a rejected promise carrying an object)
 * is recorded by type only. Stringifying an unknown value is how a leak happens.
 */
export const toAppError = (value: unknown): AppError => {
  if (isAppError(value)) return value
  if (value instanceof Error) {
    return internal({ message: value.message, cause: value })
  }
  return internal({
    message: `Non-Error thrown (${typeof value})`,
    details: { thrownType: typeof value },
  })
}

/**
 * The client-facing projection. This is the ONLY function that decides what a
 * browser learns about a failure.
 *
 * `message` is the code when not exposed. That reads oddly in a curl session and
 * is exactly right in production: the kiosk and the doctor UI both look up their
 * own copy from `code`, so the wire message is a developer convenience, and a
 * developer convenience is not worth a disclosure.
 */
export const toPublicError = (
  error: AppError,
): { code: ErrorCode; message: string; retryable: boolean; details?: ErrorDetails } => ({
  code: error.code,
  message: error.expose ? error.message : error.code,
  retryable: error.retryable,
  // Details are opt-in via `expose` too — a Zod path can name a field that only
  // exists on the server, which is information a client has no business having.
  ...(error.expose && error.details !== undefined ? { details: error.details } : {}),
})
