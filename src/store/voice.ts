'use client'

/**
 * Voice answers: record, upload, wait for the transcript, let the patient confirm it.
 *
 * ── The confirmation step is the product ────────────────────────────────────
 * This hook deliberately makes it impossible to write a transcript into an answer
 * without the patient having agreed to it. `confirm()` is the only thing that calls
 * `saveAnswer`, and it always sends `confirmedByPatient: true` with the words the patient
 * saw on screen. An unconfirmed transcript is the machine's guess about what somebody
 * said, and the whole design rests on a doctor never reading one as if it were the
 * patient's own words.
 *
 * `reject()` exists for the same reason and is not an error path. "That is not what I
 * said" is a normal outcome of speech recognition in a corridor, and the answer it leads
 * to is typing — which is why it discards the clip and leaves the question unanswered
 * rather than saving a partial guess.
 *
 * ── Polling, not a socket ───────────────────────────────────────────────────
 * `POST /api/audio` answers 202 and a worker transcribes. Polling `GET /api/audio/<id>`
 * every 1.2 seconds is unglamorous and correct: the panel is on the hospital's own
 * network, there is exactly one outstanding job per patient, and a socket would add a
 * connection to keep alive through the kiosk's idle timeout for no gain.
 *
 * A ceiling on attempts matters more than the interval. If the ASR worker is down, the
 * patient must be told to type rather than watching a spinner until the session expires.
 *
 * ── The status strings are literals ─────────────────────────────────────────
 * Same reason as `content/consent-scopes.ts`: `ASR_STATUS` lives in `db/schema/clinical.ts`
 * next to `pgTable` definitions, and importing it as a value would pull the Postgres
 * schema builder into the kiosk bundle. The type-only import plus `satisfies` keeps the
 * drift check in the compiler.
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import type { AsrStatus } from '@/db/schema/clinical'
import { useRecorder, type Recorder } from '@/lib/audio/recorder'

import { api } from './client'
import { useKiosk } from './kiosk'

const ASR_TERMINAL = ['done', 'failed', 'audio_discarded'] as const satisfies readonly AsrStatus[]

const POLL_MS = 1200
const MAX_POLLS = 40

export const VOICE_STAGE = {
  /** Nothing has happened yet, or the patient has just rejected a transcript. */
  idle: 'idle',
  recording: 'recording',
  uploading: 'uploading',
  transcribing: 'transcribing',
  /** A transcript is on screen and the patient has not yet said whether it is right. */
  checking: 'checking',
  /** The transcript was saved as the answer. */
  confirmed: 'confirmed',
  failed: 'failed',
} as const

export type VoiceStage = (typeof VOICE_STAGE)[keyof typeof VOICE_STAGE]

type UploadResponse = {
  readonly audioClipId: string
  readonly asrStatus: AsrStatus
}

type ClipResponse = {
  readonly audioClipId: string
  readonly asrStatus: AsrStatus
  readonly transcript: string | null
  readonly asrAdapter: string | null
  readonly asrModelId: string | null
  readonly asrLocale: string | null
}

export type VoiceAnswer = {
  readonly stage: VoiceStage
  readonly recorder: Recorder
  /** What the machine heard. Never written anywhere until `confirm`. */
  readonly transcript: string | null
  /**
   * The adapter and model that produced the transcript. Shown on screen, because a
   * patient asked to confirm words they did not type is entitled to know a machine
   * produced them and which one.
   */
  readonly provenance: { readonly adapter: string; readonly modelId: string } | null
  readonly start: () => Promise<void>
  readonly stop: () => Promise<void>
  readonly confirm: (text: string) => Promise<void>
  readonly reject: () => Promise<void>
}

/**
 * Everything the hook knows, stamped with the question it belongs to.
 *
 * One object rather than three `useState` calls, and it carries the key, because the
 * stage, the transcript and its provenance are only ever meaningful together and only
 * ever about one question. A transcript that arrives for the question the patient has
 * just left must not offer itself as the answer to the one now on screen — the single
 * worst thing this hook could do — and the way to make that impossible is to make it
 * unrepresentable: state whose key does not match the question being asked is read as
 * "nothing has happened yet".
 *
 * The alternative — an effect on `questionKey` that clears three atoms — sets state
 * during an effect, which cascades a second render on every question, and it fixes the
 * display a frame after the wrong transcript has already been rendered once.
 */
type VoiceState = {
  readonly key: string
  readonly stage: VoiceStage
  readonly transcript: string | null
  readonly provenance: VoiceAnswer['provenance']
}

const idleFor = (key: string): VoiceState => ({
  key,
  stage: VOICE_STAGE.idle,
  transcript: null,
  provenance: null,
})

export const useVoiceAnswer = (questionKey: string): VoiceAnswer => {
  const recorder = useRecorder()
  const saveAnswer = useKiosk((state) => state.saveAnswer)

  const [held, setHeld] = useState<VoiceState>(() => idleFor(questionKey))
  const clipId = useRef<string | null>(null)
  const cancelled = useRef(false)

  /**
   * Unmount abandons whatever is in flight. The polling loop below checks this between
   * attempts so a hook the patient has walked away from stops asking the server about a
   * clip nobody is waiting for.
   */
  useEffect(
    () => () => {
      cancelled.current = true
    },
    [],
  )

  const current = held.key === questionKey ? held : idleFor(questionKey)

  /**
   * Advance the state of one named question, or do nothing.
   *
   * Every write except `start`'s goes through here, so a response that arrives after the
   * patient moved on is dropped rather than applied to whatever is on screen now.
   */
  const update = useCallback(
    (key: string, next: Partial<Omit<VoiceState, 'key'>>): void => {
      setHeld((prev) => (prev.key === key ? { ...prev, ...next } : prev))
    },
    [],
  )

  /**
   * Pressing the microphone is what claims the hook for a question — the one write that
   * replaces state held for a different one, because it is the patient acting on the
   * question in front of them. It also drops any clip id from a previous attempt: if the
   * recorder fails to start, a stale id must not still be attached to what they say next.
   */
  const start = useCallback(async (): Promise<void> => {
    clipId.current = null
    setHeld(idleFor(questionKey))
    const started = await recorder.start()
    update(questionKey, { stage: started ? VOICE_STAGE.recording : VOICE_STAGE.failed })
  }, [questionKey, recorder, update])

  const stop = useCallback(async (): Promise<void> => {
    const recording = await recorder.stop()
    if (recording === null) {
      update(questionKey, { stage: VOICE_STAGE.idle })
      return
    }

    update(questionKey, { stage: VOICE_STAGE.uploading })

    const form = new FormData()
    form.append('audio', recording.blob, 'answer.webm')
    form.append('questionKey', questionKey)
    form.append('durationMs', String(recording.durationMs))

    let upload: UploadResponse
    try {
      upload = await api<UploadResponse>('/api/audio', { method: 'POST', body: form })
    } catch {
      update(questionKey, { stage: VOICE_STAGE.failed })
      return
    }

    if (cancelled.current) return
    clipId.current = upload.audioClipId
    update(questionKey, { stage: VOICE_STAGE.transcribing })

    for (let attempt = 0; attempt < MAX_POLLS; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, POLL_MS))
      if (cancelled.current) return

      let clip: ClipResponse
      try {
        clip = await api<ClipResponse>(`/api/audio/${encodeURIComponent(upload.audioClipId)}`)
      } catch {
        update(questionKey, { stage: VOICE_STAGE.failed })
        return
      }

      if (!ASR_TERMINAL.some((status) => status === clip.asrStatus)) continue

      if (clip.asrStatus !== 'done' || clip.transcript === null || clip.transcript === '') {
        update(questionKey, { stage: VOICE_STAGE.failed })
        return
      }

      update(questionKey, {
        stage: VOICE_STAGE.checking,
        transcript: clip.transcript,
        provenance:
          clip.asrAdapter === null || clip.asrModelId === null
            ? null
            : { adapter: clip.asrAdapter, modelId: clip.asrModelId },
      })
      return
    }

    /**
     * The worker never answered. Failed rather than left transcribing, so the screen can
     * offer the keyboard — a patient watching a spinner until the idle timeout fires
     * loses the answers they had already given.
     */
    update(questionKey, { stage: VOICE_STAGE.failed })
  }, [questionKey, recorder, update])

  /**
   * `text` is passed in rather than read from state, because the patient may have edited
   * the transcript before agreeing to it. What gets saved is what was on screen when they
   * pressed yes, which is the only thing they actually confirmed.
   */
  const confirm = useCallback(
    async (text: string): Promise<void> => {
      /**
       * An empty confirmation is not an answer. `saveAnswerSchema` requires one of text,
       * codes or a number, so this would come back 422, and `saveAnswer` records a 422 as
       * an error — which puts the kiosk on the "something went wrong, tell the desk"
       * screen for a patient who had merely cleared the box. `QuestionCard` disables the
       * button that reaches here; this is the same rule restated at the layer that owns
       * the request, because `confirm` takes its text from whoever calls it.
       *
       * Returning without touching the stage leaves the transcript on screen with both
       * answers still offered, which is the true state of things: nothing was confirmed.
       */
      const answer = text.trim()
      if (answer === '') return

      const saved = await saveAnswer({
        questionKey,
        valueText: answer,
        inputMode: 'voice',
        confirmedByPatient: true,
        ...(clipId.current === null ? {} : { audioClipId: clipId.current }),
      })
      update(questionKey, { stage: saved ? VOICE_STAGE.confirmed : VOICE_STAGE.checking })
    },
    [questionKey, saveAnswer, update],
  )

  /**
   * The recording goes with the rejection. A clip whose transcript the patient disowned
   * has no clinical use and keeping it would mean the kiosk held audio of something the
   * patient said was misheard, with nothing linking it to a confirmed answer.
   */
  const reject = useCallback(async (): Promise<void> => {
    const id = clipId.current
    clipId.current = null
    update(questionKey, { stage: VOICE_STAGE.idle, transcript: null, provenance: null })
    if (id === null) return
    try {
      await api(`/api/audio/${encodeURIComponent(id)}`, { method: 'DELETE' })
    } catch {
      /**
       * Swallowed on purpose. The patient's next action is typing their answer, and a
       * failure to delete a clip they rejected is a problem for the erasure job, not
       * something to put on a screen in front of them.
       */
    }
  }, [questionKey, update])

  return {
    stage: current.stage,
    recorder,
    transcript: current.transcript,
    provenance: current.provenance,
    start,
    stop,
    confirm,
    reject,
  }
}
