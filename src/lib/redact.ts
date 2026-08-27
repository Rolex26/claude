/**
 * Log redaction.
 *
 * §10: no PHI and no identifier appears in a log line. That is easy to state and
 * easy to violate, because the natural thing to write is
 * `logger.info({ intake })` and an intake object contains a name, a phone number
 * and a transcript. So the logger does not trust its callers: every payload
 * passes through `redact()` on the way out, and this module is where the rules
 * live.
 *
 * Two layers, because either one alone leaks:
 *
 *   by key    `patientName`, `phone`, `transcript`, `otp` → replaced wholesale,
 *             whatever the value is. Catches structured data.
 *   by shape  a 12-digit run, an email, an ABHA address, a bearer token found
 *             INSIDE a string that was otherwise fine → masked in place. Catches
 *             free text, error messages, and SQL echoed back by a driver.
 *
 * The bias is deliberately toward over-redaction. A log line reading
 * `[redacted]` where a harmless order number used to be costs an engineer a
 * minute; the reverse costs a patient their medical history. Where a value is
 * genuinely needed for correlation, use `pseudonymise()` — it is stable within a
 * deployment and reverses to nothing.
 */

import { createHmac } from 'node:crypto'
import { env } from '@/lib/env'

/** What replaces a redacted value. Distinctive enough to grep for in a log store. */
export const REDACTED = '[redacted]'

/**
 * Key names that are replaced regardless of value.
 *
 * Matched case-insensitively against the key with separators stripped, so
 * `patient_name`, `patientName` and `PATIENT-NAME` all resolve to `patientname`
 * and all hit the same entry. Substring match, so `name` covers `firstName`,
 * `guardianName` and `nameOnDocument` without listing them.
 */
const REDACT_KEY_SUBSTRINGS: readonly string[] = [
  // Identity
  'name',
  'aadhaar',
  'aadhar',
  'abha',
  'phone',
  'mobile',
  'email',
  'address',
  'pincode',
  'dob',
  'dateofbirth',
  'birthdate',
  'guardian',
  'attendant',
  'nextofkin',
  // Credentials
  'password',
  'passwd',
  'secret',
  'token',
  'apikey',
  'authorization',
  'cookie',
  'otp',
  'signature',
  'privatekey',
  'sessionid',
  // Clinical free text and its derivatives
  'transcript',
  'utterance',
  'answer',
  'response',
  'complaint',
  'symptom',
  'history',
  'summary',
  'note',
  'narrative',
  'diagnosis',
  'medication',
  'prescription',
  'ocrtext',
  'extractedtext',
  'audio',
  'photo',
  'image',
]

/**
 * Keys that are explicitly SAFE and survive redaction.
 *
 * Most entries do not currently collide with anything in the list above — as
 * written, the only key this list actively rescues is `queueToken`, which the
 * `token` rule would otherwise eat. The rest are here as a forward guard: this is
 * the enumerated set of fields a MediKiosk log line may carry as a raw value, so
 * adding a broad rule above (say, `id`) cannot silently blind the logs.
 *
 * Exact match, not substring. An allowlist that matched substrings would be a
 * hole: `name` would be rescued by `noticeversion` sharing no letters, but
 * `patientCode` would sail through on `code`.
 */
const SAFE_KEYS: ReadonlySet<string> = new Set([
  'requestid',
  'intakeid',
  'kioskid',
  'queuetoken',
  'traceid',
  'jobid',
  'correlationid',
  'noticeversion',
  'consentreceiptid',
  'code',
  'status',
  'statuscode',
  'method',
  'route',
  'path',
  'durationms',
  'adapter',
  'model',
  'language',
  'locale',
  'step',
  'event',
  'level',
  'msg',
  'message',
  'count',
  'attempt',
  'reason',
])

const normaliseKey = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, '')

const shouldRedactKey = (key: string): boolean => {
  const normalised = normaliseKey(key)
  if (SAFE_KEYS.has(normalised)) return false
  return REDACT_KEY_SUBSTRINGS.some((needle) => normalised.includes(needle))
}

/**
 * Shape-based rules, applied to every string that survives the key pass.
 *
 * ORDER IS LOAD-BEARING, and two orderings here were got wrong first time and
 * fixed by the tests:
 *
 *   credentials-in-url before email  `//user:hunter2@db.internal` contains
 *                                    something an email pattern will happily
 *                                    match, leaving the username in the clear.
 *   phone before aadhaar             `+919876543210` is twelve digits. The
 *                                    Aadhaar rule matched it first and labelled a
 *                                    phone number as an Aadhaar. Still redacted,
 *                                    but a mislabelled redaction sends whoever
 *                                    reads the log looking for the wrong bug.
 *
 * Moving `phone` above the Aadhaar and ABHA rules is safe because it refuses to
 * start or end adjacent to another digit, so it cannot take a bite out of a longer
 * number and leave the rest of it in the clear.
 *
 * `12 digits` is the Aadhaar rule and it is knowingly broad — it will also eat a
 * 12-digit invoice number. §10 does not permit an Aadhaar number anywhere near a
 * log, and there is no way to tell the two apart from the outside, so the broad
 * rule is the correct one.
 */
const VALUE_PATTERNS: readonly {
  readonly pattern: RegExp
  readonly label: string
  /** Overrides the default `[redacted:label]`, to preserve surrounding structure. */
  readonly replacement?: string
}[] = [
  // JWT / bearer-looking material, before anything else can nibble at it.
  { pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/g, label: 'jwt' },
  { pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi, label: 'bearer' },
  { pattern: /\bsk-[A-Za-z0-9_-]{12,}/g, label: 'api-key' },
  /**
   * A connection string's embedded password. Keeps the `//` and `@` so the line
   * still reads as a URL — `postgres://[redacted]@host:5432/db` is diagnosable,
   * `postgres:[redacted:credentials]host:5432/db` is not.
   */
  {
    pattern: /\/\/[^/\s:@]+:[^/\s@]+@/g,
    label: 'credentials-in-url',
    replacement: '//[redacted]@',
  },
  // ABHA address: handle@provider, e.g. someone@abdm or someone@sbx.
  { pattern: /\b[A-Za-z0-9._-]{2,}@(?:abdm|sbx|ndhm)\b/gi, label: 'abha' },
  { pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, label: 'email' },
  /**
   * Indian mobile, with or without a `+91`.
   *
   * The guards are `(?<!\d)` and `(?!\d)`, not `\b`, and that is the whole trick.
   * `\b` placed before the optional country-code group lets the pattern start
   * mid-number and bite the trailing ten digits out of a longer run; `\b` placed
   * after the group cannot match `+919876543210` at all, because the boundary
   * would have to fall between the `1` of `91` and the `9` of the number, and
   * there is no boundary between two digits. Explicit digit lookaround expresses
   * the actual requirement: not adjacent to another digit on either side.
   */
  { pattern: /(?<!\d)(?:\+91[-\s]?)?[6-9]\d{9}(?!\d)/g, label: 'phone' },
  // ABHA number: 14 digits, usually grouped in fours. Before the Aadhaar rule.
  { pattern: /\b\d{2}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/g, label: 'abha-number' },
  // Aadhaar: 12 digits, optionally grouped.
  { pattern: /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/g, label: 'aadhaar' },
]

/**
 * A canonical UUID, and the whole string must be one.
 *
 * Every identifier MediKiosk logs is a UUID — `requestId`, `intakeId`, `audioClipId`,
 * `consentReceiptId` — and a UUID's hex groups regularly look exactly like the numbers
 * above. A 12-hex-digit final group that happens to be all digits IS a ten-digit run
 * starting 6-9; three all-digit middle groups ARE twelve digits with separators. So the
 * shape pass was rewriting the one field an operator greps to correlate a request into
 * `8a51b8d0-77e1-4e01-8e1e-[redacted:phone]de`, and doing it intermittently, which is
 * worse than doing it always: the ids that survived made the mangled ones look like a
 * different kind of event.
 *
 * `requestid` being in `SAFE_KEYS` did not help. That list only stops the KEY pass from
 * replacing the value wholesale; the value still went through every pattern below. The
 * fix belongs here rather than as a second key list because ids also travel inside
 * arrays and under keys nobody thought to enumerate.
 *
 * Exempting them is safe rather than a hole: 122 random bits cannot encode an Aadhaar
 * number, a phone number or a name, so there is nothing in a UUID to redact. The anchors
 * are the load-bearing part — a UUID found *inside* a longer string still goes through
 * every rule, because the rest of that string is unknown text.
 */
const OPAQUE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Mask identifiers found inside a string. Returns the string unchanged when
 * nothing matched, so the common case allocates nothing.
 */
export const scrubString = (value: string): string => {
  if (OPAQUE_ID.test(value)) return value

  let out = value
  for (const { pattern, label, replacement } of VALUE_PATTERNS) {
    // Each RegExp carries /g and therefore lastIndex; `replace` resets it, but
    // constructing per call would be worse, so rely on replace's reset.
    out = out.replace(pattern, replacement ?? `[redacted:${label}]`)
  }
  return out
}

/**
 * Stable pseudonym for a value, for the cases where a log genuinely needs to
 * correlate two lines about the same patient without naming them.
 *
 * HMAC-SHA-256 keyed on SESSION_SECRET, truncated to 12 hex characters. Stable
 * for the lifetime of a deployment's secret, different across deployments, and
 * not reversible — 12 characters is short enough to read in a terminal and long
 * enough that collisions are not a practical concern at OPD volumes.
 *
 * This is a correlation aid, not an anonymisation guarantee: the input space for
 * something like a phone number is small enough to brute-force if the secret ever
 * leaks. Do not pseudonymise where you could simply omit.
 */
export const pseudonymise = (value: string): string =>
  createHmac('sha256', env.SESSION_SECRET).update(value).digest('hex').slice(0, 12)

/** Depth beyond which a structure is summarised rather than walked. */
const MAX_DEPTH = 6
/** Strings longer than this are truncated; a stack trace is not a log field. */
const MAX_STRING_LENGTH = 2_000
/** Arrays longer than this report their length instead of their contents. */
const MAX_ARRAY_LENGTH = 50

const truncate = (value: string) =>
  value.length <= MAX_STRING_LENGTH
    ? value
    : `${value.slice(0, MAX_STRING_LENGTH)}…[+${value.length - MAX_STRING_LENGTH} chars]`

/**
 * Deep-redact an arbitrary log payload.
 *
 * Cycle-safe, depth-limited, and total: it never throws, because a logger that
 * can throw turns a handled error into an unhandled one. Anything it cannot
 * understand becomes a type marker rather than being stringified blindly — an
 * unknown class's `toString()` is exactly where PHI hides.
 */
export const redact = (input: unknown): unknown => {
  const seen = new WeakSet<object>()

  const walk = (value: unknown, depth: number): unknown => {
    if (value === null || value === undefined) return value

    switch (typeof value) {
      case 'string':
        return truncate(scrubString(value))
      case 'number':
      case 'boolean':
        return value
      case 'bigint':
        return `${value.toString()}n`
      case 'function':
        return '[function]'
      case 'symbol':
        return '[symbol]'
      case 'undefined':
      case 'object':
        // `undefined` already returned above; objects need the deep walk below.
        break
    }

    if (depth >= MAX_DEPTH) return '[depth-limit]'

    if (value instanceof Date) return value.toISOString()
    if (value instanceof RegExp) return value.source
    if (value instanceof Error) {
      return {
        name: value.name,
        message: truncate(scrubString(value.message)),
        // The stack is where a driver echoes back the SQL it was given.
        stack: value.stack === undefined ? undefined : truncate(scrubString(value.stack)),
        ...(value.cause === undefined ? {} : { cause: walk(value.cause, depth + 1) }),
      }
    }
    // A Buffer is either a file or a key. Never its contents.
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) {
      return `[buffer ${value.byteLength} bytes]`
    }
    if (value instanceof ArrayBuffer) return `[arraybuffer ${value.byteLength} bytes]`

    if (typeof value === 'object' && value !== null) {
      if (seen.has(value)) return '[circular]'
      seen.add(value)
    }

    if (Array.isArray(value)) {
      if (value.length > MAX_ARRAY_LENGTH) return `[array ${value.length} items]`
      return value.map((item) => walk(item, depth + 1))
    }
    if (value instanceof Set) return `[set ${value.size} items]`
    if (value instanceof Map) {
      const out: Record<string, unknown> = {}
      for (const [key, item] of value) {
        const name = typeof key === 'string' ? key : String(key)
        out[name] = shouldRedactKey(name) ? REDACTED : walk(item, depth + 1)
      }
      return out
    }

    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = shouldRedactKey(key) ? REDACTED : walk(item, depth + 1)
    }
    return out
  }

  try {
    return walk(input, 0)
  } catch {
    return '[unredactable]'
  }
}

/** Exported so the test can assert the key rules directly rather than by proxy. */
export const __shouldRedactKey = shouldRedactKey
