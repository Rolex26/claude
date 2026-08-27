/**
 * Validation primitives.
 *
 * Every route body in this app is built from the pieces in this file rather than from
 * bare `z.string()`, for one reason worth stating plainly: **an unbounded string is a
 * denial-of-service primitive.** `z.string()` accepts ten megabytes of text, which
 * then gets encrypted, written to Postgres, embedded in an LLM prompt and rendered in
 * a doctor's browser. Every string type here has a maximum length chosen for what the
 * field actually holds.
 *
 * The second rule is that a validated value is a NARROWER TYPE, not just a checked
 * one. `locale` parses to `LanguageCode`, `sex` to `Sex`, `inputMode` to `InputMode`
 * — so a handler cannot pass an unvalidated string into a column that expects one of
 * six values, and adding a seventh language is a compile error in the places that
 * need to care.
 *
 * ── What is deliberately NOT here ────────────────────────────────────────────
 * There is no `aadhaar` primitive and there will not be one. §10: an Aadhaar number
 * is never written to this database, so there is no field to validate. The ABHA
 * *address* is the only identifier that has a schema (`abhaAddress`).
 *
 * ── Trimming, and why it happens before length ───────────────────────────────
 * A patient using an on-screen keyboard produces leading and trailing spaces
 * constantly. Every text primitive trims first and then measures, so " " is empty
 * rather than one character, and a 200-character answer with a trailing newline is
 * not a validation failure the patient cannot see the cause of.
 */

import { z } from 'zod'

import { INPUT_MODE, SEX } from '@/db/schema'
import { LANGUAGE_CODES, isShippedLanguage } from '@/lib/i18n/languages'

/** Field caps. Named so a route can cite one and a test can assert against it. */
export const LIMIT = {
  /** A person's name, in any script. Long enough for a full South Indian name. */
  name: 120,
  /** One typed or transcribed answer. About a paragraph. */
  answer: 2_000,
  /** A doctor's edit to the summary — the longest free text in the system. */
  summary: 20_000,
  /** An ABHA address: `handle@abdm`. */
  abhaAddress: 128,
  /** An ontology key, e.g. `dashavidha.prakriti`. Matches the column width. */
  questionKey: 128,
  /** A terminology search query. */
  search: 120,
  /** A NAMASTE or ICD-11 code. */
  code: 64,
  /** A kiosk asset tag. */
  kioskId: 64,
  /** An uploaded file's original name, only ever used to derive an extension. */
  filename: 255,
  /** A short reason or note recorded in the audit log. Never PHI. */
  note: 500,
} as const

/**
 * A trimmed, bounded, non-empty string.
 *
 * `.trim()` is a transform in zod 4, so it runs before the length checks below it —
 * which is the order that makes " " fail as empty rather than pass as length 1.
 */
export const boundedText = (max: number, label: string) =>
  z
    .string({ error: `${label} must be text` })
    .trim()
    .min(1, { error: `${label} is required` })
    .max(max, { error: `${label} is too long` })

/** The same, but an empty value is allowed and normalises to `null`. */
export const optionalText = (max: number, label: string) =>
  z
    .string({ error: `${label} must be text` })
    .trim()
    .max(max, { error: `${label} is too long` })
    .transform((value) => (value.length === 0 ? null : value))

/**
 * A UUID. `z.uuid()` rather than the deprecated `z.string().uuid()` — zod 4 moved
 * every format check to a top-level constructor.
 */
export const uuid = z.uuid({ error: 'not a valid id' })

/**
 * The kiosk access code the front desk reads out.
 *
 * Uppercase, and from the unambiguous alphabet the column comment in
 * `src/db/schema/intake.ts` describes: no O/0, no I/1/L. Lowercase input is upcased
 * before the check, because a patient typing on a kiosk keyboard should not be told
 * their code is wrong on account of case.
 */
export const ACCESS_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export const accessCode = z
  .string({ error: 'enter the code from your slip' })
  .trim()
  .transform((value) => value.toUpperCase().replaceAll(/[\s-]/g, ''))
  .refine((value) => value.length === 6, { error: 'the code is six characters' })
  .refine((value) => [...value].every((char) => ACCESS_CODE_ALPHABET.includes(char)), {
    error: 'that code contains a character we do not use',
  })

/**
 * A language the kiosk actually ships.
 *
 * Parses to `LanguageCode`, and rejects a planned-but-unshipped language rather than
 * silently falling back to Hindi: a patient who selected Kannada and got a Hindi
 * interview has been misled, which is worse than being told the language is not ready.
 */
export const locale = z
  .enum(LANGUAGE_CODES, { error: 'that language is not available' })
  .refine(isShippedLanguage, { error: 'that language is not available yet' })

/**
 * A language MediKiosk knows about, shipped or merely planned.
 *
 * Used only where the route needs to tell those two failures apart. `locale` collapses
 * "Klingon" and "Kannada, which is planned for Phase 6" into one VALIDATION_FAILED, and
 * the second deserves its own answer — `ERROR_CODE.LANGUAGE_UNSUPPORTED` exists so the
 * kiosk can say "not ready yet" instead of "invalid input". A route that takes this
 * primitive owes the caller an explicit `isShippedLanguage` check.
 */
export const anyLanguage = z.enum(LANGUAGE_CODES, {
  error: 'that language is not one we know',
})

/**
 * `z.enum` over the const objects the schema already exports, rather than a second
 * hand-written list of the same strings. Adding `SEX.intersex` in
 * `src/db/schema/intake.ts` widens this automatically; a duplicated literal list
 * would not, and the divergence would show up as a database constraint error.
 */
export const sex = z.enum(SEX, { error: 'choose one of the options' })

export const inputMode = z.enum(INPUT_MODE, { error: 'unknown input mode' })

/**
 * Age in whole years.
 *
 * 0 is valid — a neonate in an OPD is an ordinary case — and the upper bound is 130
 * rather than 120, because rejecting a genuine centenarian is a worse failure than
 * accepting an implausible number a clerk will notice.
 */
export const ageYears = z
  .number({ error: 'age must be a number' })
  .int({ error: 'age must be a whole number of years' })
  .min(0, { error: 'age cannot be negative' })
  .max(130, { error: 'check the age' })

/**
 * An ABHA address, e.g. `lakshmi@abdm`.
 *
 * Shape only. Whether it exists is ABDM's answer, not ours, and a stricter local
 * pattern would reject handles a real gateway accepts. `@` is required because the
 * bare handle and the address are different things and confusing them is how an
 * Aadhaar number would end up in this field by accident.
 */
export const abhaAddress = z
  .string({ error: 'enter your ABHA address' })
  .trim()
  .toLowerCase()
  .min(3, { error: 'that is not an ABHA address' })
  .max(LIMIT.abhaAddress, { error: 'that is not an ABHA address' })
  .regex(/^[a-z0-9][a-z0-9._-]{0,62}@[a-z0-9][a-z0-9.-]{0,30}$/, {
    error: 'an ABHA address looks like name@abdm',
  })

/**
 * A six-digit OTP.
 *
 * Never logged, never stored, never echoed. The schema exists so a wrong-length code
 * is rejected before it reaches an adapter and consumes one of the patient's attempts.
 */
export const otp = z
  .string({ error: 'enter the code you received' })
  .trim()
  .regex(/^\d{6}$/, { error: 'the code is six digits' })

/**
 * An ontology question key. Never PHI; a fixed vocabulary this app owns.
 *
 * `section.camelCase` — `presenting.main`, `hpc.earlySigns`, `vitals.weightKg`. The
 * uppercase letters in the segment are not a concession: they are how every key in
 * `src/features/interview/questions/` is spelled, and an earlier lowercase-only pattern
 * here quietly rejected eight of the forty-three. Those eight questions could not be
 * answered at all — `PUT /api/answers` returned 422, so did `POST /api/interview/advance`
 * with the same key as `fromQuestionKey`, and a patient reaching one got the "tell the
 * desk" screen with no way past it. Three of the eight were red-flag screening questions,
 * `screening.chestPain` among them.
 *
 * `tests/unit/interview.test.ts` now runs every key in the ontology through this schema,
 * because the two drifting apart is invisible from either side alone.
 */
export const questionKey = z
  .string({ error: 'missing question' })
  .trim()
  .min(1)
  .max(LIMIT.questionKey)
  .regex(/^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9_]*)+$/, { error: 'not a question key' })

/** An ontology option id, as chosen by a tap. */
export const optionId = z
  .string()
  .trim()
  .min(1)
  .max(LIMIT.questionKey)
  .regex(/^[a-z0-9][a-z0-9._-]*$/, { error: 'not an option id' })

/**
 * A terminology code as printed in NAMASTE or ICD-11: `AAE-16`, `SM2A.0`.
 *
 * Case is preserved. NAMASTE codes are uppercase and ICD-11 codes mix cases
 * meaningfully, so upcasing would silently corrupt one of the two systems.
 */
export const terminologyCode = z
  .string()
  .trim()
  .min(1)
  .max(LIMIT.code)
  .regex(/^[A-Za-z0-9][A-Za-z0-9.\-_/]*$/, { error: 'not a code' })

/**
 * A numeric answer, validated before the question is known.
 *
 * This cannot be bounded tightly here, because which bound applies depends on the key:
 * the ontology's numeric questions are two 0–10 severity scales, a weight in kilograms
 * (2–300) and a height in centimetres (40–250). So this is the widest sane envelope and
 * `PUT /api/answers` narrows it to the range the question itself declares.
 *
 * It replaced a `severityScore` of `min(0).max(10)`, whose comment asserted that a
 * severity score was "the only numeric answer the interview collects". It was not:
 * `vitals.weightKg` and `vitals.heightCm` rejected every plausible answer, so those two
 * questions could not be answered and the kiosk showed the patient an error screen. A 9 kg
 * infant would have gone through, which is the kind of half-working that reads as flaky
 * rather than as a bug.
 */
export const answerNumber = z.number().int().min(0).max(10_000)

/**
 * Pagination for the doctor's queue.
 *
 * `coerce` because these arrive as query-string text. The cap is 100 and the default
 * is 25: an unbounded `limit` on a table of patients is a data-export endpoint
 * wearing a list endpoint's clothes.
 */
export const pageLimit = z.coerce.number().int().min(1).max(100).default(25)
export const pageOffset = z.coerce.number().int().min(0).max(10_000).default(0)

/** A kiosk asset tag. Not a patient attribute; safe to log. */
export const kioskId = z
  .string()
  .trim()
  .max(LIMIT.kioskId)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, { error: 'not a kiosk id' })

export type Locale = z.output<typeof locale>
export type AccessCode = z.output<typeof accessCode>
