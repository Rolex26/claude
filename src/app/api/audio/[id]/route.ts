/**
 * `GET /api/audio/[id]` — the transcript, once the worker has it.
 * `DELETE /api/audio/[id]` — the patient deletes one recording.
 *
 * The kiosk polls this after uploading. It returns the clip's status and, when ready, the
 * transcript for the patient to read and confirm — the confirmation is the point, because
 * an unconfirmed transcript is the machine's guess about what somebody said and the whole
 * design rests on the patient having agreed it is right before a doctor reads it.
 *
 * The clip is looked up by id AND intake, so an id from another patient's record returns
 * 404 rather than their words.
 *
 * `DELETE` removes the bytes and keeps the row as `audio_discarded`. It is not the same
 * as withdrawing `audio_retention` consent, which discards every clip on the intake; this
 * is one recording the patient does not want kept, and the transcript they already
 * confirmed stays part of their history.
 */

import { noContent, ok, route } from '@/lib/api'
import { notFound } from '@/lib/errors'
import { requireKiosk } from '@/lib/session'

import { discardAudio, findClip } from '@/features/audio/repository'

export const dynamic = 'force-dynamic'

/**
 * The second argument Next hands a dynamic route handler, spelled out.
 *
 * `params` is a promise in this version, so it is awaited rather than destructured
 * directly. Next also exposes a global helper called `RouteContext` for this, which is
 * not used here because `src/lib/api.ts` exports a type of the same name for the
 * logger-and-request-id context and one file importing both would read as a mistake.
 */
type ClipParams = { readonly params: Promise<{ readonly id: string }> }

export const GET = route<ClipParams, Response>(async (request, { params }, { requestId }) => {
  const { session } = await requireKiosk(request)
  const { id } = await params
  const clip = await findClip(session.intakeId, id)
  if (clip === null) throw notFound({ message: 'we could not find that recording', expose: true })

  return ok(
    {
      audioClipId: clip.id,
      questionKey: clip.questionKey,
      asrStatus: clip.asrStatus,
      transcript: clip.transcript,
      durationMs: clip.durationMs,
      hasAudio: clip.hasAudio,
      /**
       * Provenance travels with the transcript, in the clear. A patient asked to confirm
       * words they did not type is entitled to know a machine produced them, and the
       * model id is what makes §9's English-only constraint checkable at a glance rather
       * than a claim in a document.
       */
      asrAdapter: clip.asrAdapter,
      asrModelId: clip.asrModelId,
      asrLocale: clip.asrLocale,
      asrConfidence: clip.asrConfidence,
    },
    requestId,
  )
})

export const DELETE = route<ClipParams, Response>(async (request, { params }, { requestId }) => {
  const { session } = await requireKiosk(request)
  const { id } = await params
  const clip = await findClip(session.intakeId, id)
  if (clip === null) throw notFound({ message: 'we could not find that recording', expose: true })

  await discardAudio(clip.id)
  return noContent(requestId)
})
