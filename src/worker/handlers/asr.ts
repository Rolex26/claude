/**
 * ASR — turn a recorded answer into text.
 *
 * Runs in the worker, never in a request. Transcription takes seconds; a patient who
 * has just finished speaking should see "we are writing that down" and be able to
 * carry on, not watch a spinner block the panel.
 *
 * ── The transcript is a draft, and the patient is the reviewer ────────────────
 * Nothing here marks an answer as confirmed. The transcript lands on the clip, the
 * kiosk shows it back, and the patient taps to accept or re-records. §1's principle
 * applies to the patient's own words as much as to the summary: the machine wrote
 * down what it heard, and somebody who knows better gets the last say.
 *
 * ── The English-only constraint, enforced where it is visible ────────────────
 * §9: the Bhashini Whisper model `ai4bharat/whisper-medium-en--gpu--t4` is ENGLISH
 * ONLY. The adapter decides whether it can serve a locale and says so; this handler
 * stores whatever model id came back next to the locale it was asked for, so a
 * mismatch is a row anyone can look at rather than a claim in a document. It does not
 * second-guess the adapter's language support, because duplicating that table here
 * would give two places to keep right.
 *
 * ── Consent is re-checked here ───────────────────────────────────────────────
 * `POST /api/audio` already refused without `voice_input`. This checks again, because
 * a job can sit in Redis across a withdrawal: a patient who changes their mind while
 * the queue is backed up must not have their voice transcribed afterwards. When that
 * happens the bytes are discarded and the clip is left without a transcript.
 */

import { asr } from '@/adapters/registry'
import { CONSENT_SCOPE } from '@/db/schema'
import {
  clipObjectKey,
  discardAudio,
  findClip,
  markFailed,
  markRunning,
  saveTranscript,
} from '@/features/audio/repository'
import { hasConsent } from '@/features/consent'
import { resolveLanguage } from '@/lib/i18n/languages'
import { logger } from '@/lib/logger'
import type { AsrJob } from '@/lib/queue'
import { getObject } from '@/lib/storage'

const log = logger.child({ module: 'worker.asr' })

export type AsrHandlerResult = {
  readonly transcribed: boolean
  readonly reason?: string
}

export const handleAsr = async (job: AsrJob): Promise<AsrHandlerResult> => {
  const { intakeId, audioClipId } = job

  if (!(await hasConsent(intakeId, CONSENT_SCOPE.voiceInput))) {
    await discardAudio(audioClipId)
    log.warn('voice consent withdrawn before transcription; audio discarded', { audioClipId })
    return { transcribed: false, reason: 'consent-withdrawn' }
  }

  const clip = await findClip(intakeId, audioClipId)
  if (clip === null) {
    /**
     * The clip is gone — erased, or the patient deleted the answer. Not a failure to
     * retry: there is nothing left to transcribe and three attempts would just be
     * three log lines.
     */
    log.info('clip no longer exists; nothing to transcribe', { audioClipId })
    return { transcribed: false, reason: 'clip-missing' }
  }
  if (!clip.hasAudio) {
    log.info('clip has no bytes; audio was discarded', { audioClipId })
    return { transcribed: false, reason: 'audio-discarded' }
  }

  const port = await asr()

  try {
    await markRunning(audioClipId)

    /**
     * Bytes are streamed through this process rather than presigned to the adapter.
     * `presignedGetUrl` would save a hop and is exactly what the storage module says
     * it is for — but Bhashini takes inline base64 audio, not a URL, so a presigned
     * URL here would be a credential minted for nobody. The local adapter needs the
     * bytes too. When an adapter appears that fetches a URL, this is the line to
     * change.
     *
     * The key is looked up rather than carried on the job: §10 keeps a job payload
     * down to ids, and an object key is a path that ends up in Redis and in logs.
     */
    const located = await clipObjectKey(intakeId, audioClipId)
    if (located === null) throw new Error('clip has no stored object')
    const bytes = await getObject(located.key)

    const locale = resolveLanguage(job.locale)
    const output = await port.transcribe({
      bytes,
      mimeType: clip.mimeType,
      locale,
      durationMs: clip.durationMs,
    })

    await saveTranscript(audioClipId, {
      transcript: output.transcript,
      adapter: output.provenance.adapter,
      modelId: output.provenance.modelId,
      /**
       * The locale the ADAPTER reports, which may differ from the one we asked for:
       * the English-only Whisper model returns `en` for a clip declared `mr`. Storing
       * its answer rather than our request is what makes that visible.
       */
      locale: output.locale,
      confidence: output.confidence,
    })

    /**
     * Retention is checked AFTER transcription, not before. A patient who granted
     * `voice_input` but not `audio_retention` gets their words written down and their
     * recording destroyed the moment it is no longer needed — which is the promise the
     * consent screen makes, and it can only be kept in this order.
     */
    if (!(await hasConsent(intakeId, CONSENT_SCOPE.audioRetention))) {
      await discardAudio(audioClipId)
      log.info('audio discarded after transcription; retention not granted', { audioClipId })
    }

    log.info('transcribed', {
      audioClipId,
      adapter: output.provenance.adapter,
      modelId: output.provenance.modelId,
      requestedLocale: locale,
      reportedLocale: output.locale,
      durationMs: clip.durationMs,
    })
    return { transcribed: true }
  } catch (error) {
    await markFailed(audioClipId, port.name)
    log.error('transcription failed', {
      audioClipId,
      adapter: port.name,
      err: error instanceof Error ? error.message : 'unknown',
    })
    throw error
  }
}
