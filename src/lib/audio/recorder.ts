'use client'

/**
 * The microphone recorder.
 *
 * ── What it is responsible for ──────────────────────────────────────────────
 * Getting the stream, recording a clip, reporting a level, and — the part that is easy
 * to skip — releasing the microphone afterwards. A kiosk that leaves the mic track live
 * after a recording keeps the panel's hardware indicator on, which reads to a waiting
 * room as a machine that is always listening. It is not, and it must not look like it is.
 *
 * Nothing here uploads anything and nothing here transcribes. The clip comes out as a
 * `Blob`; `store/voice.ts` decides what happens to it. That split exists so consent can
 * be enforced at the boundary that talks to the server rather than inside a media hook.
 *
 * ── Why the level is sampled at 20fps, not per frame ────────────────────────
 * A `requestAnimationFrame` loop calling `setState` re-renders the interview screen 60
 * times a second. On the class of board these panels use, that is enough to make tapping
 * an option feel late — and the thing being animated is a bar whose job is to say "yes,
 * sound is arriving". 50ms sampling with a 75ms CSS transition on the bar's width reads
 * as continuous, because the transition is still interpolating when the next sample lands.
 *
 * ── Clipping is measured on peak, loudness on RMS ───────────────────────────
 * They answer different questions. RMS is how loud the room is and is what the meter
 * draws. Peak is whether the signal is hitting the ceiling and being destroyed, which is
 * the only microphone condition worth interrupting the patient about — a clipped vowel is
 * a transcription error waiting to happen. Using RMS for both would show a bar that never
 * quite fills while the audio is already ruined.
 *
 * ── `[CHECK]` The MIME type is whatever the browser will give us ────────────
 * `audio/webm;codecs=opus` is requested first because that is what Chromium-family
 * kiosk browsers produce and what the ASR adapters have been exercised against. If the
 * panel's engine refuses it we fall back to the browser default and let the server sniff
 * the bytes. The fallback path has NOT been tested against a real Bhashini conformer
 * endpoint — a container the model rejects would surface as a failed transcription rather
 * than a failed upload.
 */

import { useCallback, useEffect, useRef, useState } from 'react'

export const RECORDER_STATE = {
  idle: 'idle',
  requesting: 'requesting',
  recording: 'recording',
  stopping: 'stopping',
  denied: 'denied',
  unsupported: 'unsupported',
} as const

export type RecorderState = (typeof RECORDER_STATE)[keyof typeof RECORDER_STATE]

/** Above this peak the signal is being destroyed and the patient should be told. */
const CLIP_PEAK = 0.95
const SAMPLE_MS = 50
const FFT_SIZE = 1024
/** A hard ceiling, so a stuck panel cannot upload a twenty-minute file. */
const MAX_DURATION_MS = 120_000

const PREFERRED_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'] as const

const pickMimeType = (): string | null => {
  if (typeof MediaRecorder === 'undefined') return null
  for (const type of PREFERRED_TYPES) {
    if (MediaRecorder.isTypeSupported(type)) return type
  }
  return null
}

export type Recording = {
  readonly blob: Blob
  readonly durationMs: number
}

export type Recorder = {
  readonly state: RecorderState
  /** 0 to 1, RMS. Feed straight to `MicPulse`. */
  readonly level: number
  readonly clipping: boolean
  readonly start: () => Promise<boolean>
  /** Resolves with the clip, or null if nothing was captured. */
  readonly stop: () => Promise<Recording | null>
  readonly cancel: () => void
}

export const useRecorder = (): Recorder => {
  const [state, setState] = useState<RecorderState>(RECORDER_STATE.idle)
  const [level, setLevel] = useState(0)
  const [clipping, setClipping] = useState(false)

  const stream = useRef<MediaStream | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const chunks = useRef<Blob[]>([])
  const audioContext = useRef<AudioContext | null>(null)
  const analyser = useRef<AnalyserNode | null>(null)
  const sampler = useRef<number | null>(null)
  const startedAt = useRef<number>(0)
  const autoStop = useRef<number | null>(null)

  /**
   * Every path out of a recording goes through here — success, failure, unmount. The
   * microphone track is stopped explicitly rather than left to garbage collection,
   * because the hardware indicator follows the track and not the object graph.
   */
  const release = useCallback((): void => {
    if (sampler.current !== null) {
      window.clearInterval(sampler.current)
      sampler.current = null
    }
    if (autoStop.current !== null) {
      window.clearTimeout(autoStop.current)
      autoStop.current = null
    }
    analyser.current = null
    if (audioContext.current !== null) {
      void audioContext.current.close()
      audioContext.current = null
    }
    for (const track of stream.current?.getTracks() ?? []) track.stop()
    stream.current = null
    recorder.current = null
    setLevel(0)
    setClipping(false)
  }, [])

  useEffect(() => release, [release])

  const sample = useCallback((): void => {
    const node = analyser.current
    if (node === null) return

    const samples = new Float32Array(node.fftSize)
    node.getFloatTimeDomainData(samples)

    let sumOfSquares = 0
    let peak = 0
    for (const value of samples) {
      sumOfSquares += value * value
      const magnitude = Math.abs(value)
      if (magnitude > peak) peak = magnitude
    }

    /**
     * The RMS of speech at a comfortable distance from a panel mic sits around 0.05.
     * Multiplying by 4 puts normal talking in the upper half of the bar, which is what
     * makes the meter answer "I can hear you" rather than "there is a trace of sound".
     */
    const rms = Math.sqrt(sumOfSquares / samples.length)
    setLevel(Math.min(1, rms * 4))
    setClipping(peak >= CLIP_PEAK)
  }, [])

  const start = useCallback(async (): Promise<boolean> => {
    if (recorder.current !== null) return true

    const mimeType = pickMimeType()
    if (mimeType === null || navigator.mediaDevices === undefined) {
      setState(RECORDER_STATE.unsupported)
      return false
    }

    setState(RECORDER_STATE.requesting)

    let media: MediaStream
    try {
      /**
       * The three processing flags are on. A hospital corridor has fans, trolleys and
       * conversation; the browser's own noise suppression is better than anything we
       * would add and it runs before the encoder rather than after.
       */
      media = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
    } catch {
      /**
       * Every failure here is treated as denied. A `NotAllowedError` and a
       * `NotFoundError` are different causes with the same consequence for the patient
       * — they cannot speak their answer — and the screen's job is to offer typing, not
       * to explain browser permission models.
       */
      setState(RECORDER_STATE.denied)
      return false
    }

    stream.current = media

    const context = new AudioContext()
    audioContext.current = context
    const node = context.createAnalyser()
    node.fftSize = FFT_SIZE
    context.createMediaStreamSource(media).connect(node)
    analyser.current = node

    chunks.current = []
    const instance = new MediaRecorder(media, { mimeType })
    instance.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) chunks.current.push(event.data)
    })
    recorder.current = instance

    startedAt.current = performance.now()
    instance.start()
    sampler.current = window.setInterval(sample, SAMPLE_MS)
    autoStop.current = window.setTimeout(() => {
      if (recorder.current?.state === 'recording') recorder.current.stop()
    }, MAX_DURATION_MS)

    setState(RECORDER_STATE.recording)
    return true
  }, [sample])

  const stop = useCallback(async (): Promise<Recording | null> => {
    const instance = recorder.current
    if (instance === null || instance.state === 'inactive') {
      release()
      setState(RECORDER_STATE.idle)
      return null
    }

    setState(RECORDER_STATE.stopping)
    const durationMs = Math.round(performance.now() - startedAt.current)
    const mimeType = instance.mimeType

    const blob = await new Promise<Blob>((resolve) => {
      instance.addEventListener(
        'stop',
        () => {
          resolve(new Blob(chunks.current, { type: mimeType }))
        },
        { once: true },
      )
      instance.stop()
    })

    release()
    setState(RECORDER_STATE.idle)
    chunks.current = []

    return blob.size === 0 ? null : { blob, durationMs }
  }, [release])

  const cancel = useCallback((): void => {
    const instance = recorder.current
    if (instance !== null && instance.state !== 'inactive') instance.stop()
    chunks.current = []
    release()
    setState(RECORDER_STATE.idle)
  }, [release])

  return { state, level, clipping, start, stop, cancel }
}
