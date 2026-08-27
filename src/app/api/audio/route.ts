/**
 * `POST /api/audio` — a recording arrives from the kiosk.
 *
 * Multipart, not JSON: base64 in a JSON body inflates a clip by a third and forces the
 * whole thing through a string parser before anything can be validated.
 *
 * ── Consent is checked before the bytes are read ──────────────────────────────
 * `voice_input` gates recording at all. The check is first, so a patient who has not
 * agreed never has their audio in this process's memory even briefly — refusing after
 * buffering would mean the recording existed on our server, which is exactly what they
 * declined.
 *
 * `audio_retention` is separate and is NOT checked here. Its meaning is "keep the bytes
 * after the transcript is confirmed", so the clip is stored either way and the withdrawal
 * path (`discardAllAudio`) deletes it. Refusing the upload without retention consent
 * would make voice input impossible for anyone who wanted the transcript but not the
 * recording, which is a reasonable thing to want.
 *
 * ── So is the language ───────────────────────────────────────────────────────
 * The second check, also before the body is read, is whether the configured recogniser
 * can transcribe this patient's language at all. With `ASR_ADAPTER=whisper` it cannot
 * for hi/bn/mr/ta/te, and an English-only model does not refuse foreign speech — it
 * invents English. Voice is English-only today, every language types, and no language
 * gets a silently-degraded transcript.
 *
 * ── The type comes from the bytes ────────────────────────────────────────────
 * `checkUpload` sniffs magic bytes and ignores the browser's `Content-Type` except as a
 * cross-check. A kiosk claiming `audio/webm` while sending a PDF gets rejected on what
 * the file actually is.
 *
 * ── Transcription is a job ───────────────────────────────────────────────────
 * The response is 202 with the clip id and `asrStatus: 'pending'`. A model that takes
 * eight seconds cannot run inside a request the patient is watching, and the kiosk polls
 * `GET /api/audio/<id>` for the transcript. The job id is deduplicated on the clip id so
 * a retried upload does not transcribe twice.
 *
 * The rate bucket is `asr`, not `upload`: this endpoint is the only thing that causes a
 * transcription, so it is where a per-patient ceiling on model calls belongs.
 */

import { accepted, route } from '@/lib/api'
import { consentRequired, languageUnsupported, validationFailed } from '@/lib/errors'
import { resolveLanguage } from '@/lib/i18n/languages'
import { asrLanguages, voiceCaptureEnabled } from '@/adapters/registry'
import { clientIdentity, enforceRateLimit, RATE_BUCKET } from '@/lib/rate-limit'
import { requireKiosk } from '@/lib/session'
import { checkUpload } from '@/lib/validation/uploads'
import { audioMetadataSchema } from '@/lib/validation/schemas'
import { QUEUE_NAME, enqueue, jobId } from '@/lib/queue'

import { CONSENT_SCOPE } from '@/db/schema'
import { hasConsent } from '@/features/consent'
import { createClip } from '@/features/audio/repository'
import { QUESTION_BY_KEY } from '@/features/interview/ontology'

export const dynamic = 'force-dynamic'

export const POST = route<unknown, Response>(async (request, _params, { requestId }) => {
  await enforceRateLimit({ bucket: RATE_BUCKET.asr, identity: clientIdentity(request) })
  const { session } = await requireKiosk(request)

  if (!(await hasConsent(session.intakeId, CONSENT_SCOPE.voiceInput))) {
    throw consentRequired({
      message: 'consent for voice input has not been granted',
      expose: true,
      details: { scope: CONSENT_SCOPE.voiceInput },
    })
  }

  /**
   * Second: can the SELECTED recogniser transcribe this patient's language.
   *
   * Refused before the body is read, for the same reason consent is. With
   * `ASR_ADAPTER=whisper` the on-premise sidecar loads an English-only checkpoint, and
   * an English-only Whisper handed Hindi speech does not fail — it returns fluent,
   * confident English-looking words that reach a doctor formatted exactly like a real
   * transcript, next to a real recording, in a field the doctor is being asked to
   * accept. Storing the clip and letting the worker discover the problem would put
   * that outcome one adapter bug away.
   *
   * The kiosk already knows: `canSpeak` is false for these locales and no microphone
   * is drawn. This is the check for a stale tab, a client whose config changed under
   * it, and anything hand-rolling a POST — a UI gate is a suggestion, and `fetch` does
   * not honour suggestions.
   *
   * `expose: true` because the message is a fixed string written here and the kiosk
   * needs to be able to say something true: voice is English-only today, every
   * language types, and no language gets a silently-degraded transcript.
   */
  if (!voiceCaptureEnabled(resolveLanguage(session.locale))) {
    throw languageUnsupported({
      message: 'speech recognition is not available in this language — please type instead',
      expose: true,
      details: {
        locale: resolveLanguage(session.locale),
        available: asrLanguages(),
      },
    })
  }

  const form = await request.formData()
  const file = form.get('audio')
  if (!(file instanceof File)) {
    throw validationFailed({
      message: 'no recording was attached',
      expose: true,
      details: { field: 'audio' },
    })
  }

  const metadata = audioMetadataSchema.parse({
    questionKey: form.get('questionKey') ?? undefined,
    durationMs: form.get('durationMs'),
  })

  if (metadata.questionKey !== undefined && !QUESTION_BY_KEY.has(metadata.questionKey)) {
    throw validationFailed({
      message: 'we do not have that question',
      expose: true,
      details: { field: 'questionKey' },
    })
  }

  const bytes = new Uint8Array(await file.arrayBuffer())
  const upload = checkUpload({
    bytes,
    declaredMimeType: file.type === '' ? null : file.type,
    expect: 'audio',
  })

  const locale = resolveLanguage(session.locale)
  const clip = await createClip({
    intakeId: session.intakeId,
    bytes,
    mimeType: upload.mimeType,
    extension: upload.extension,
    durationMs: metadata.durationMs,
    locale,
    ...(metadata.questionKey === undefined ? {} : { questionKey: metadata.questionKey }),
  })

  await enqueue(
    QUEUE_NAME.asr,
    { intakeId: session.intakeId, audioClipId: clip.id, locale },
    { jobId: jobId('asr', clip.id) },
  )

  return accepted(
    {
      audioClipId: clip.id,
      asrStatus: clip.asrStatus,
      durationMs: clip.durationMs,
      mimeType: clip.mimeType,
      ...(clip.questionKey === null ? {} : { questionKey: clip.questionKey }),
    },
    requestId,
  )
})
