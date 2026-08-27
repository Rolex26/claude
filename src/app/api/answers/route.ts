/**
 * `PUT /api/answers` — one answer to one question.
 * `DELETE /api/answers?questionKey=…` — the patient took it back.
 *
 * `PUT` because it is idempotent: the unique index on `(intakeId, questionKey)` makes
 * the write an upsert, so a retry after a dropped connection produces the same single
 * row rather than a second contradictory answer.
 *
 * ── What this route checks that the schema cannot ─────────────────────────────
 * `saveAnswerSchema` validates the shape. Four things need the ontology or the database:
 *
 *   1. The question exists in the ontology. A key that does not resolve would store an
 *      answer no screen renders and no summary reads — invisible data loss.
 *   2. A numeric answer is inside the range the question declares. The schema bounds it
 *      loosely because 0–10 for a severity scale and 2–300 for a weight in kilograms
 *      cannot both be expressed without knowing the key.
 *   3. A voice answer requires `voice_input` consent, checked here as well as in the UI.
 *   4. An `audioClipId` must belong to THIS intake. Without that check a valid uuid from
 *      another patient's record would attach their recording to this chart, and the
 *      doctor would play a stranger's voice while reading this patient's answer.
 *
 * ── Red flags are synced on the way out ──────────────────────────────────────
 * Every save re-evaluates every rule, because an answer can both raise a flag and clear
 * one — correcting "chest pain now" to "last month" must remove the warning it caused.
 * `sync` is the only writer to `mk_red_flags` and the unique index makes the repeated
 * evaluation harmless.
 *
 * The response includes the notice for the patient but never the rule id or the staff
 * label: a red flag is a triage statement about queue order, not a diagnosis, and the
 * kiosk has no business naming the symptom back at the person who reported it.
 *
 * ── Terminology suggestions are drafted here and returned to nobody ───────────
 * A free-text answer is run through the codes port and any matches are stored as
 * `suggested` for the doctor. They are NOT in the response: a patient must not be shown a
 * candidate diagnosis code for what they just typed, and §1's principle is that the machine
 * collects while the doctor decides.
 */

import { ok, parseJsonBody, route } from '@/lib/api'
import { conflict, consentRequired, notFound, validationFailed } from '@/lib/errors'
import { resolveLanguage } from '@/lib/i18n/languages'
import { enforceRateLimit, clientIdentity, RATE_BUCKET } from '@/lib/rate-limit'
import { requireKiosk } from '@/lib/session'
import { saveAnswerSchema } from '@/lib/validation/schemas'

import { CONSENT_SCOPE, INTAKE_STATUS } from '@/db/schema'
import { hasConsent } from '@/features/consent'
import { findClip } from '@/features/audio/repository'
import { suggestFor } from '@/features/codes'
import {
  advanceStatus,
  deleteAnswer,
  requireWritableIntake,
  saveAnswer,
} from '@/features/intake/repository'
import { load, navigate, currentQuestion, stateFor } from '@/features/interview/state'
import { QUESTION_BY_KEY } from '@/features/interview/ontology'
import { QUESTION_TYPE } from '@/features/interview/types'
import { sync } from '@/features/interview/red-flag-store'

export const dynamic = 'force-dynamic'

/**
 * Move to `interviewing` only from before it.
 *
 * `advanceStatus` refuses a backwards move, and an intake sitting at `ready` because the
 * summary is drafted is still writable — a patient may correct an answer while they
 * wait. Calling it unconditionally would turn that correction into a 409.
 */
const BEFORE_INTERVIEWING: readonly string[] = [
  INTAKE_STATUS.started,
  INTAKE_STATUS.consented,
]

export const PUT = route<unknown, Response>(async (request, _params, { requestId }) => {
  await enforceRateLimit({ bucket: RATE_BUCKET.api, identity: clientIdentity(request) })
  const { session } = await requireKiosk(request)
  const body = await parseJsonBody(request, saveAnswerSchema)

  const question = QUESTION_BY_KEY.get(body.questionKey)
  if (question === undefined) {
    throw notFound({
      message: 'we do not have that question',
      expose: true,
      details: { questionKey: body.questionKey },
    })
  }

  const intake = await requireWritableIntake(session.intakeId)

  /**
   * A numeric answer has to sit inside the range the question declares.
   *
   * `answerNumber` bounds `valueNumber` loosely on purpose — which bound applies depends
   * on a key the schema has validated but cannot look up. `presenting.severity` is a 0–10
   * scale; `vitals.weightKg` is 2–300 kilograms. Enforced here rather than trusted from
   * the kiosk, because the range printed beside the field is a hint a client is free to
   * ignore, and "3000 kg" in a chart is a number a doctor has to stop and disbelieve.
   *
   * A number sent for a question that takes no number is refused rather than dropped. The
   * row would store a value no screen renders and no summary reads, which is the same
   * invisible data loss an unresolvable key would cause.
   */
  const number = body.valueNumber ?? null
  if (number !== null) {
    const bounds =
      question.type === QUESTION_TYPE.scale
        ? (question.scale ?? null)
        : question.type === QUESTION_TYPE.number
          ? (question.range ?? null)
          : null

    if (bounds === null) {
      throw validationFailed({
        message: 'that question is not answered with a number',
        expose: true,
        details: { field: 'valueNumber' },
      })
    }
    if (number < bounds.min || number > bounds.max) {
      throw validationFailed({
        message: 'that number is outside the range for this question',
        expose: true,
        details: { field: 'valueNumber', min: bounds.min, max: bounds.max },
      })
    }
  }

  if (body.inputMode === 'voice') {
    if (!(await hasConsent(session.intakeId, CONSENT_SCOPE.voiceInput))) {
      throw consentRequired({
        message: 'consent for voice input has not been granted',
        expose: true,
        details: { scope: CONSENT_SCOPE.voiceInput },
      })
    }
    if (!question.voice) {
      throw validationFailed({
        message: 'that question is not answered by voice',
        expose: true,
        details: { field: 'inputMode' },
      })
    }
  }

  const clipId = body.audioClipId ?? null
  if (clipId !== null) {
    const clip = await findClip(session.intakeId, clipId)
    if (clip === null) {
      throw notFound({ message: 'we could not find that recording', expose: true })
    }
    if (clip.questionKey !== null && clip.questionKey !== body.questionKey) {
      throw conflict({
        message: 'that recording belongs to a different question',
        expose: true,
      })
    }
  }

  await saveAnswer(session.intakeId, {
    questionKey: body.questionKey,
    text: body.valueText ?? null,
    codes: body.selectedCodes,
    number: body.valueNumber ?? null,
    inputMode: body.inputMode,
    audioClipId: clipId,
    transcriptStart: body.transcriptStart ?? null,
    transcriptEnd: body.transcriptEnd ?? null,
    confirmedByPatient: body.confirmedByPatient,
  })

  if (BEFORE_INTERVIEWING.includes(intake.status)) {
    await advanceStatus(session.intakeId, INTAKE_STATUS.interviewing)
  }

  /**
   * Terminology suggestions, from free text only.
   *
   * Awaited rather than fired and forgotten, because a serverless-style runtime can
   * discard work still running after the response goes out and a suggestion that
   * sometimes appears is worse than one that never does. It is cheap — a lexical search
   * over a small seed file — and `suggestFor` swallows its own failures, so a terminology
   * adapter being down costs the doctor a search box rather than costing this patient the
   * ability to answer the next question.
   *
   * Only `text` questions. Running the matcher over an option value would suggest codes
   * from the ontology's own vocabulary, which is a match against the question rather than
   * against anything the patient said.
   */
  if (question.type === QUESTION_TYPE.text) {
    const text = body.valueText ?? null
    if (text !== null) await suggestFor(session.intakeId, body.questionKey, text)
  }

  const loaded = await load(session.intakeId, resolveLanguage(session.locale))
  const { firings } = await sync(session.intakeId, loaded.context)

  return ok(stateFor(loaded, navigate(loaded, 'next', body.questionKey), firings), requestId)
})

/**
 * Remove an answer.
 *
 * The question key arrives as a query parameter rather than a body because a `DELETE`
 * with a body is inconsistently handled by proxies and fetch polyfills, and a question
 * key is a public ontology identifier — it is not PHI and it is safe in a URL. §2's ban
 * is on tokens, names and health data; `presenting.severity` is none of those.
 *
 * Deleting an answer can unlock a follow-up's parent and strand its children. The engine
 * treats an invisible answer as absent rather than deleting it, so a patient who changes
 * their mind back finds their earlier follow-up still filled in.
 */
export const DELETE = route<unknown, Response>(async (request, _params, { requestId }) => {
  const { session } = await requireKiosk(request)
  const questionKey = new URL(request.url).searchParams.get('questionKey')
  if (questionKey === null || !QUESTION_BY_KEY.has(questionKey)) {
    throw validationFailed({
      message: 'we do not have that question',
      expose: true,
      details: { field: 'questionKey' },
    })
  }

  await deleteAnswer(session.intakeId, questionKey)

  const loaded = await load(session.intakeId, resolveLanguage(session.locale))
  const { firings } = await sync(session.intakeId, loaded.context)

  return ok(stateFor(loaded, currentQuestion(loaded), firings), requestId)
})
