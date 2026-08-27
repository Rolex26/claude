/**
 * Request bodies, one schema per endpoint.
 *
 * Kept in one file rather than beside each route for a reason that shows up in review:
 * reading this file top to bottom is reading the entire attack surface of the API. If
 * a field can reach the database, it is named here. A schema hidden inside a route
 * handler is a field nobody audits.
 *
 * Three rules hold throughout:
 *
 *   - `.strict()` on every object. An unknown key is a rejection, not a silently
 *     ignored extra — because the day a client sends `{ ..., acceptedAt: … }` hoping
 *     something spreads it into an update, the answer must already be no.
 *   - **No intake id in a patient-facing body.** The kiosk's intake comes from the
 *     signed session cookie, never from the request. A body-supplied intake id would
 *     let one patient at one kiosk write into another patient's record.
 *   - No `aadhaar`, anywhere. §10.
 */

import { z } from 'zod'

import { CODE_DECISION, CODE_SYSTEM, CONSENT_SCOPE, DOCUMENT_KIND, STAFF_ROLE } from '@/db/schema'
import {
  LIMIT,
  abhaAddress,
  accessCode,
  ageYears,
  answerNumber,
  anyLanguage,
  boundedText,
  inputMode,
  kioskId,
  optionId,
  optionalText,
  otp,
  pageLimit,
  pageOffset,
  questionKey,
  sex,
  terminologyCode,
  uuid,
} from './primitives'

// ── Intake lifecycle ───────────────────────────────────────────────────────

/**
 * `POST /api/intake` — a patient sits down and picks a language.
 *
 * That is the whole body. No name, no age, no ABHA: the first screen after language
 * selection is the consent notice, and nothing about the patient is collected before
 * they have read it.
 *
 * `anyLanguage` rather than `locale` on purpose. A patient who picked Kannada from a
 * list that marks it "planned" should be told it is not ready, not that their input was
 * invalid, so the route checks `isShippedLanguage` itself and throws
 * `LANGUAGE_UNSUPPORTED`. This is the one body where that distinction is visible to a
 * patient; everywhere else the locale arrives from the session, already checked.
 */
export const startIntakeSchema = z
  .object({
    locale: anyLanguage,
    kioskId: kioskId.optional(),
  })
  .strict()

/**
 * `POST /api/intake/resume` — the patient walked away and came back, or moved to a
 * different panel, and reads the code off their slip.
 *
 * The code alone is the credential, which is exactly why `accessCode` comes from a
 * 31-character alphabet, is non-sequential, and this endpoint is rate-limited hard.
 * Six characters is roughly 30 bits — fine against a human at a kiosk, not fine
 * against an unthrottled script, and the throttle is the part that makes it safe.
 */
export const resumeIntakeSchema = z.object({ accessCode }).strict()

/**
 * `PATCH /api/intake/patient` — the identity screen.
 *
 * Every field is optional and every one can be cleared: a patient may decline to give
 * a name, and `undisclosed` is a real answer for sex rather than an absence. Sending
 * `null` clears a field, which is how a patient corrects a mistyped phone number to
 * nothing at all.
 */
export const patientDetailsSchema = z
  .object({
    fullName: optionalText(LIMIT.name, 'name').nullish(),
    /**
     * Indian mobile, ten digits, first digit 6–9. Leading `+91`/`0` and any spaces or
     * dashes are stripped before the check, because a patient typing their own number
     * into a kiosk will format it however they format it.
     */
    phone: z
      .string()
      .trim()
      .transform((value) => value.replaceAll(/[\s()-]/g, '').replace(/^(?:\+?91|0)/, ''))
      .refine((value) => value.length === 0 || /^[6-9]\d{9}$/.test(value), {
        error: 'that does not look like a mobile number',
      })
      .transform((value) => (value.length === 0 ? null : value))
      .nullish(),
    ageYears: ageYears.nullish(),
    sex: sex.nullish(),
  })
  .strict()

// ── Consent ────────────────────────────────────────────────────────────────

/**
 * `POST /api/consent` — the patient's decisions.
 *
 * Opt-in only (§9): a scope absent from `decisions` is NOT granted, and there is no
 * "grant everything" shape this body can take. Each decision is its own receipt so
 * each can be withdrawn on its own, and a withdrawal posts here again with
 * `granted: false` rather than deleting anything.
 *
 * `noticeSha256` is sent back by the client as proof of which words were on screen.
 * The server recomputes it from its own rendered notice and refuses a mismatch — a
 * client-supplied hash that is merely stored would prove nothing.
 */
export const consentDecisionsSchema = z
  .object({
    decisions: z
      .array(
        z
          .object({
            scope: z.enum(CONSENT_SCOPE, { error: 'unknown consent scope' }),
            granted: z.boolean({ error: 'each choice must be yes or no' }),
          })
          .strict(),
      )
      .min(1, { error: 'no choices were sent' })
      .max(Object.keys(CONSENT_SCOPE).length, { error: 'too many choices' }),
    noticeSha256: z.string().regex(/^[a-f0-9]{64}$/, { error: 'notice fingerprint is malformed' }),
  })
  .strict()
  .refine(
    (body) => new Set(body.decisions.map((decision) => decision.scope)).size === body.decisions.length,
    { error: 'the same scope was answered twice' },
  )

// ── The interview ──────────────────────────────────────────────────────────

/**
 * `PUT /api/answers` — one answer to one question.
 *
 * All four value shapes are optional and at least one must be present, because the
 * ontology has questions answered by a tap, by typing, by a number and by voice. The
 * refinement below is what stops an empty answer being recorded as an answered
 * question, which would make "Not reported" in the summary a lie.
 *
 * `audioClipId` may only be set when `inputMode` is `voice`. That pairing is the
 * provenance chain the whole system is built on — a clip attached to a typed answer
 * would put a play button next to text nobody said.
 */
export const saveAnswerSchema = z
  .object({
    questionKey,
    valueText: optionalText(LIMIT.answer, 'your answer').nullish(),
    selectedCodes: z.array(optionId).max(24, { error: 'too many options' }).default([]),
    valueNumber: answerNumber.nullish(),
    inputMode,
    audioClipId: uuid.nullish(),
    transcriptStart: z.number().int().min(0).max(100_000).nullish(),
    transcriptEnd: z.number().int().min(0).max(100_000).nullish(),
    confirmedByPatient: z.boolean().default(false),
  })
  .strict()
  .refine(
    (body) =>
      (body.valueText ?? null) !== null ||
      body.selectedCodes.length > 0 ||
      (body.valueNumber ?? null) !== null,
    { error: 'nothing was answered' },
  )
  .refine((body) => body.inputMode === 'voice' || (body.audioClipId ?? null) === null, {
    error: 'only a spoken answer can be linked to a recording',
  })
  .refine(
    (body) => {
      const start = body.transcriptStart ?? null
      const end = body.transcriptEnd ?? null
      return start === null || end === null || end > start
    },
    { error: 'the transcript range is inverted' },
  )

/** `POST /api/interview/advance` — the patient tapped next or back. */
export const advanceInterviewSchema = z
  .object({
    /**
     * `to` is how the review screen honours "touch any answer to change it": it asks for
     * one named question rather than a step from the current one. It is a separate
     * direction rather than a second route because the answer is the same
     * `InterviewState`, and because it is subject to the same visibility check — a
     * question whose parent answer changed since the review screen rendered must not
     * become reachable just because it is named.
     */
    direction: z.enum(['next', 'back', 'to'], { error: 'unknown direction' }).default('next'),
    /** The question the patient believes they are on. Guards against a stale client. */
    fromQuestionKey: questionKey.optional(),
  })
  .strict()

// ── Audio ──────────────────────────────────────────────────────────────────

/**
 * `POST /api/audio` metadata, sent as multipart fields beside the clip.
 *
 * `durationMs` is capped at 120 seconds. A waiting-room answer is a sentence; a
 * two-minute ceiling is generous for a patient who takes their time and firm enough
 * that the endpoint cannot be used to push an hour of audio through an ASR service
 * that charges by the second.
 */
export const audioMetadataSchema = z
  .object({
    questionKey: questionKey.optional(),
    durationMs: z.coerce.number().int().min(200, { error: 'that recording was too short' }).max(120_000, {
      error: 'that recording was too long',
    }),
  })
  .strict()

// ── Documents ──────────────────────────────────────────────────────────────

/** `POST /api/documents` metadata, sent as multipart fields beside the file. */
export const documentMetadataSchema = z
  .object({
    kind: z.enum(DOCUMENT_KIND).default(DOCUMENT_KIND.other),
    /**
     * The filename from the patient's device. Bounded and kept ENCRYPTED, and never
     * used to derive an extension or a storage key — `checkUpload()` decides the
     * extension from the magic bytes. See `src/lib/validation/uploads.ts`.
     */
    originalFilename: optionalText(LIMIT.filename, 'file name').nullish(),
  })
  .strict()

// ── ABHA ───────────────────────────────────────────────────────────────────

/**
 * `POST /api/abha/otp` and `POST /api/abha/verify`.
 *
 * The address, then the address plus a transaction and a code. There is no field here
 * for an Aadhaar number and there will not be: §10 is absolute, and the ABDM flow
 * hands back an address without the number ever reaching us.
 */
export const abhaRequestOtpSchema = z.object({ abhaAddress }).strict()

export const abhaVerifyOtpSchema = z
  .object({
    txnId: uuid,
    otp,
  })
  .strict()

// ── Terminology ────────────────────────────────────────────────────────────

/** `GET /api/codes/search?q=…` — query params, so everything coerces from text. */
export const codeSearchSchema = z
  .object({
    q: boundedText(LIMIT.search, 'search'),
    limit: z.coerce.number().int().min(1).max(50).default(10),
  })
  .strict()

/**
 * `POST /api/doctor/intakes/[id]/codes/decide` — the doctor accepts or rejects one code.
 *
 * The intake is in the PATH, not the body. A staff session is not bound to an intake, so
 * a suggestion id on its own would be the whole of the authorisation, and the repository
 * scopes its update by both — the path is what supplies the other half.
 */
export const codeDecisionSchema = z
  .object({
    suggestionId: uuid,
    decision: z.enum([CODE_DECISION.accepted, CODE_DECISION.rejected], {
      error: 'a code is accepted or rejected, nothing else',
    }),
  })
  .strict()

/**
 * `POST /api/doctor/intakes/[id]/codes` — the doctor adds a code nothing suggested.
 *
 * The commonest path in practice: the seed file is small (§9), so a doctor searching and
 * typing the code themselves is the normal case rather than the exception.
 */
export const codeAddSchema = z
  .object({
    system: z.enum(CODE_SYSTEM, { error: 'unknown code system' }),
    code: terminologyCode,
    display: boundedText(LIMIT.search, 'term'),
    sourceQuestionKey: questionKey.optional(),
  })
  .strict()

// ── Summary and the doctor's decision ──────────────────────────────────────

/**
 * `POST /api/doctor/intakes/[id]/summary` — the moment the governing principle is enforced.
 *
 * `finalText` is what the doctor signed off. It is written to a DIFFERENT column from
 * the draft, never over it, so "what did the machine propose" stays answerable
 * forever. `accepted: false` records a rejection with the draft intact, because a
 * rejected draft is the more informative record.
 */
export const acceptSummarySchema = z
  .object({
    accepted: z.boolean(),
    finalText: boundedText(LIMIT.summary, 'the summary').optional(),
    /** Why it was rejected. For the audit log; never PHI. */
    note: optionalText(LIMIT.note, 'note').nullish(),
  })
  .strict()
  .refine((body) => !body.accepted || body.finalText !== undefined, {
    error: 'accepting requires the text being accepted',
  })

/** `POST /api/doctor/intakes/[id]/red-flags` — a doctor marks a flag as seen. */
export const acknowledgeRedFlagSchema = z.object({ redFlagId: uuid }).strict()

// ── Staff ──────────────────────────────────────────────────────────────────

/**
 * `POST /api/staff/login`.
 *
 * The username is bounded and lowercased; the password is bounded at 200 rather than
 * left open, because a login endpoint that accepts a megabyte password is an Argon2
 * denial-of-service. There is no minimum length here on purpose — a minimum on the
 * LOGIN path only tells an attacker what the policy is, and it belongs on the
 * password-setting path, which is where it lives.
 */
export const staffLoginSchema = z
  .object({
    username: z
      .string({ error: 'enter your username' })
      .trim()
      .toLowerCase()
      .min(1, { error: 'enter your username' })
      .max(64, { error: 'enter your username' }),
    password: z
      .string({ error: 'enter your password' })
      .min(1, { error: 'enter your password' })
      .max(200, { error: 'that password is too long' }),
  })
  .strict()

/** `POST /api/admin/staff` — an admin creates an account. */
export const createStaffSchema = z
  .object({
    username: z
      .string()
      .trim()
      .toLowerCase()
      .min(3, { error: 'a username is at least three characters' })
      .max(64)
      .regex(/^[a-z0-9][a-z0-9._-]*$/, { error: 'letters, digits, dot, dash and underscore only' }),
    displayName: boundedText(LIMIT.name, 'name'),
    role: z.enum(STAFF_ROLE, { error: 'unknown role' }),
    /**
     * 12 characters minimum, and this IS the setting path, so the policy belongs
     * here. No composition rules: length is the property that matters and character
     * classes mostly produce `Passw0rd!`.
     */
    password: z
      .string()
      .min(12, { error: 'use at least twelve characters' })
      .max(200, { error: 'that password is too long' }),
  })
  .strict()

// ── Queue and erasure ──────────────────────────────────────────────────────

/** `GET /api/doctor/queue` — query params for the console's list. */
export const queueQuerySchema = z
  .object({
    limit: pageLimit,
    offset: pageOffset,
    mine: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
  })
  .strict()

/**
 * `POST /api/admin/erasure` — execute a patient's erasure request.
 *
 * Requires the intake id AND its access code. Two reasons: it makes an accidental
 * erasure of the wrong row much harder, and it means the request is traceable to the
 * physical slip the patient handed over. `confirm` must be the literal string, so a
 * replayed or malformed body cannot destroy a record.
 */
export const erasureSchema = z
  .object({
    intakeId: uuid,
    accessCode,
    confirm: z.literal('ERASE', { error: 'the confirmation word is required' }),
    reason: optionalText(LIMIT.note, 'reason').nullish(),
  })
  .strict()

export type StartIntakeInput = z.output<typeof startIntakeSchema>
export type ResumeIntakeInput = z.output<typeof resumeIntakeSchema>
export type PatientDetailsInput = z.output<typeof patientDetailsSchema>
export type ConsentDecisionsInput = z.output<typeof consentDecisionsSchema>
export type SaveAnswerInput = z.output<typeof saveAnswerSchema>
export type AdvanceInterviewInput = z.output<typeof advanceInterviewSchema>
export type AudioMetadataInput = z.output<typeof audioMetadataSchema>
export type DocumentMetadataInput = z.output<typeof documentMetadataSchema>
export type AbhaRequestOtpInput = z.output<typeof abhaRequestOtpSchema>
export type AbhaVerifyOtpInput = z.output<typeof abhaVerifyOtpSchema>
export type CodeSearchInput = z.output<typeof codeSearchSchema>
export type CodeDecisionInput = z.output<typeof codeDecisionSchema>
export type CodeAddInput = z.output<typeof codeAddSchema>
export type AcceptSummaryInput = z.output<typeof acceptSummarySchema>
export type StaffLoginInput = z.output<typeof staffLoginSchema>
export type CreateStaffInput = z.output<typeof createStaffSchema>
export type QueueQueryInput = z.output<typeof queueQuerySchema>
export type ErasureInput = z.output<typeof erasureSchema>
