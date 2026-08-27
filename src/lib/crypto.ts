/**
 * PHI encryption at rest.
 *
 * Every column that holds patient-typed text or a transcript is stored as
 * ciphertext (§10). This module is the only place that turns a string into that
 * ciphertext and back, so the algorithm choice lives in exactly one file and a
 * review of "how is PHI encrypted" is a review of this one.
 *
 * ── Algorithm: AES-256-GCM, and why it is not negotiable here ────────────────
 * GCM is authenticated: the 16-byte tag means a row whose ciphertext was altered
 * in the database fails to decrypt rather than returning plausible garbage. For a
 * clinical note that distinction is the whole game — a silently corrupted symptom
 * is worse than a missing one. 256-bit because PHI_ENCRYPTION_KEY is 32 bytes by
 * contract (env.ts asserts it), and a 32-byte key with AES means AES-256.
 *
 * ── The wire format ──────────────────────────────────────────────────────────
 * A single self-describing string, colon-separated, base64url per part:
 *
 *     v1:<iv>:<tag>:<ciphertext>
 *
 * The `v1` prefix is not decoration. Rotating the key or the algorithm later means
 * writing a `v2` and keeping `v1` decryptable during the migration; a format with
 * no version is a format you cannot change without a flag day. `decrypt` dispatches
 * on it and refuses anything it does not recognise, so a truncated or foreign value
 * is an error, never a partial read.
 *
 * base64url (not base64) because these strings pass through places where `+` and
 * `/` are hostile — a URL, a log line, a JSON field an operator greps. It has no
 * padding to strip and no characters to escape.
 *
 * ── IV discipline ────────────────────────────────────────────────────────────
 * 12 random bytes per encryption, from the platform CSPRNG, never reused. GCM's
 * one catastrophic misuse is a repeated (key, IV) pair — it leaks the XOR of two
 * plaintexts and breaks the tag. 12 bytes is GCM's native nonce size (a longer IV
 * is rehashed internally and buys nothing), and at 96 random bits the birthday
 * bound is comfortably beyond the number of rows a clinic will ever write under
 * one key. Rotation, when it happens, is driven by the key changing, not by a
 * counter here.
 *
 * ── What this module deliberately does NOT do ────────────────────────────────
 * It does not hash, it does not sign cookies (that is SESSION_SECRET in
 * lib/session), and it does not touch the filesystem or the database. It is a pure
 * codec over strings and Buffers so it can be unit-tested without any of them.
 */

import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'

import { env } from '@/lib/env'

const ALGORITHM = 'aes-256-gcm'
const IV_BYTES = 12
const TAG_BYTES = 16
const VERSION = 'v1'

/**
 * The key, decoded once. `PHI_ENCRYPTION_KEY` is base64 of exactly 32 bytes —
 * env.ts refuses to boot otherwise — so this cannot be the wrong length at
 * runtime. Decoding here rather than per-call keeps the hot path allocation-free
 * of the key and means a bad key is a boot failure, not a first-write failure.
 */
const KEY = Buffer.from(env.PHI_ENCRYPTION_KEY, 'base64')

/**
 * Guard the invariant the whole module rests on. env.ts already proves it, but a
 * 24-byte key would quietly give AES-192 and a different security level than the
 * name of this file promises, so it is asserted at the point of use too.
 */
if (KEY.length !== 32) {
  throw new Error(
    'PHI_ENCRYPTION_KEY did not decode to 32 bytes. crypto.ts requires AES-256; ' +
      'this should have been caught by env.ts and is a build/runtime mismatch.',
  )
}

/**
 * A string that has been through `encrypt`.
 *
 * This brand is the enforcement mechanism for §10, and it is worth understanding
 * why it exists rather than a runtime check. Every PHI column in `src/db/schema`
 * is declared `.$type<Encrypted>()`, so TypeScript refuses to assign a plain
 * `string` to it. The ONLY way to obtain an `Encrypted` is to call `encrypt()`.
 * Forgetting to encrypt a patient's name is therefore a compile error, not a
 * privacy incident discovered in a database review six months later.
 *
 * It is a type-level construct with no runtime footprint — at run time these are
 * ordinary strings. That matters for the toolchain: the schema imports this with
 * `import type`, which is erased, so `drizzle-kit generate` never loads this
 * module and never has to satisfy `env.ts` (see drizzle.config.ts's header).
 *
 * The declaration is intentionally impossible to forge from outside: `unique
 * symbol` cannot be produced by a caller, so there is no `as Encrypted` that is
 * not a deliberate, greppable lie.
 */
declare const PHI_BRAND: unique symbol
export type Encrypted = string & { readonly [PHI_BRAND]: 'aes-256-gcm' }

const toB64Url = (buffer: Buffer): string => buffer.toString('base64url')

/**
 * Decode one base64url part and assert its length. A part of the wrong size means
 * a tampered or foreign token, and catching it here — before it reaches
 * `createDecipheriv` — turns a cryptic OpenSSL error into a clear one.
 */
const fromB64Url = (part: string, expectedBytes: number | undefined, label: string): Buffer => {
  const buffer = Buffer.from(part, 'base64url')
  if (expectedBytes !== undefined && buffer.length !== expectedBytes) {
    throw new Error(`crypto: ${label} is ${buffer.length} bytes, expected ${expectedBytes}`)
  }
  return buffer
}

/**
 * Encrypt a UTF-8 string. Returns the `v1:iv:tag:ciphertext` envelope.
 *
 * The empty string is encrypted like any other value, not special-cased to "".
 * A column that stores "" as plaintext while everything around it is ciphertext
 * is a column that tells an observer which patients left a field blank, and that
 * is itself a small disclosure. Length is not hidden by GCM regardless, but the
 * plaintext content of an empty answer should not be readable.
 */
export const encrypt = (plaintext: string): Encrypted => {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(ALGORITHM, KEY, iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [VERSION, toB64Url(iv), toB64Url(tag), toB64Url(ciphertext)].join(':') as Encrypted
}

/**
 * Decrypt a `v1:...` envelope back to its UTF-8 string.
 *
 * Throws on any deviation: wrong version, wrong shape, wrong part length, or a
 * failed authentication tag. GCM's `final()` is what enforces the tag — if the
 * ciphertext or tag was altered, it throws, and this function lets that propagate
 * rather than returning a best-effort plaintext. A caller that wants a fallback
 * uses `safeDecrypt`.
 */
export const decrypt = (envelope: Encrypted | string): string => {
  const parts = envelope.split(':')
  if (parts.length !== 4) {
    throw new Error(`crypto: malformed envelope (${parts.length} parts, expected 4)`)
  }
  const [version, ivPart, tagPart, dataPart] = parts as [string, string, string, string]
  if (version !== VERSION) {
    throw new Error(`crypto: unknown envelope version '${version}'`)
  }

  const iv = fromB64Url(ivPart, IV_BYTES, 'iv')
  const tag = fromB64Url(tagPart, TAG_BYTES, 'tag')
  const ciphertext = fromB64Url(dataPart, undefined, 'ciphertext')

  const decipher = createDecipheriv(ALGORITHM, KEY, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
}

/**
 * A `looksEncrypted` guard for migration and defence in depth.
 *
 * Not a decryption and not a security boundary — it only checks the shape, so a
 * caller can tell an already-encrypted value from a plaintext one during a
 * backfill without attempting (and logging) a decrypt failure. `decrypt` remains
 * the only thing that actually authenticates.
 */
export const looksEncrypted = (value: string): boolean =>
  value.startsWith(`${VERSION}:`) && value.split(':').length === 4

/**
 * Decrypt without throwing. Returns `null` on any failure.
 *
 * For read paths that render many rows and must not let one corrupt cell take
 * down a whole doctor console. The caller shows a "could not be read" marker for
 * the null and moves on — which is the honest thing to display, and better than a
 * 500. It swallows the error TYPE only; nothing about the value is returned.
 */
export const safeDecrypt = (envelope: Encrypted | string): string | null => {
  try {
    return decrypt(envelope)
  } catch {
    return null
  }
}

/**
 * Constant-time equality for two secrets of the same length.
 *
 * Re-exported here so callers comparing a token or an OTP do not reach for `===`,
 * which short-circuits on the first differing byte and leaks length-of-match
 * through timing. Returns false for length mismatch WITHOUT calling
 * `timingSafeEqual` (which throws on unequal lengths) — the length of a secret is
 * not itself the secret, so an early false there is acceptable.
 */
export const safeEqual = (a: string, b: string): boolean => {
  const bufferA = Buffer.from(a, 'utf8')
  const bufferB = Buffer.from(b, 'utf8')
  if (bufferA.length !== bufferB.length) return false
  return timingSafeEqual(bufferA, bufferB)
}
