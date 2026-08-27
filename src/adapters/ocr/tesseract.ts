/**
 * On-premise OCR.
 *
 * Recognition happens in this process, in WASM. No image and no recognised text
 * crosses the network, which is why `leftPremises` is false and why this is the
 * default in `.env.example`.
 *
 * One caveat, stated rather than hidden: with `TESSERACT_LANG_PATH` unset,
 * tesseract.js downloads its `.traineddata` from a public CDN the first time a
 * language is used. That is a model download and contains nothing about the
 * patient — but it is still an outbound request, so the adapter warns once per
 * language and the README tells an operator how to mirror the files.
 */

import { env } from '@/lib/env'
import { adapterContractViolation } from '@/lib/errors'
import type { LanguageCode } from '@/lib/i18n/languages'
import { logger } from '@/lib/logger'
import type { ImageInput, OcrOutput, OcrPort, PortHealth } from '@/ports'
import { healthy, unhealthy } from '@/ports'

const NAME = 'tesseract'

/**
 * Tesseract language data codes. Marathi and Hindi share Devanagari but have
 * separate models, and both are loaded together with `eng` because an Indian
 * prescription is nearly always bilingual — a Devanagari-only model reads
 * "Tab. Amlodipine 5mg" as noise.
 */
const TRAINEDDATA: Readonly<Record<LanguageCode, readonly string[]>> = {
  hi: ['hin', 'eng'],
  en: ['eng'],
  bn: ['ben', 'eng'],
  mr: ['mar', 'eng'],
  ta: ['tam', 'eng'],
  te: ['tel', 'eng'],
  kn: ['kan', 'eng'],
  ml: ['mal', 'eng'],
  gu: ['guj', 'eng'],
  pa: ['pan', 'eng'],
  or: ['ori', 'eng'],
  ur: ['urd', 'eng'],
  sa: ['san', 'eng'],
  bho: ['hin', 'eng'],
  mai: ['hin', 'eng'],
}

type TesseractWorker = {
  recognize(image: Buffer): Promise<{ data: { text: string; confidence: number } }>
  terminate(): Promise<unknown>
}

const workers = new Map<string, Promise<TesseractWorker>>()
const warned = new Set<string>()

type TesseractOptions = {
  langPath?: string
  errorHandler: (detail: unknown) => void
}

/**
 * Options for `createWorker` — and the one that keeps this process alive.
 *
 * ── `errorHandler` is not optional, whatever its type says ────────────────────
 * tesseract.js reports a failed job by BOTH rejecting the promise AND throwing. From
 * `createWorker.js`:
 *
 *     promises[promiseId].reject(data)
 *     if (action === 'load') workerResReject(data)
 *     if (errorHandler) { errorHandler(data) } else { throw Error(data) }
 *
 * That bare `throw` runs inside a MessagePort message handler, so Node re-raises it via
 * `process.nextTick` as an uncaught exception — and the nextTick queue drains BEFORE the
 * promise microtask we are awaiting. So the worker process died before `handleOcr`'s catch
 * ever ran: no `markOcrFailed`, no `job failed` log line, the document row stuck at
 * `running`, and the death itself invisible to our logger because the stack went straight
 * to stderr.
 *
 * The blast radius is the part that matters. This process also runs mk-asr, mk-summary and
 * mk-erasure, so ONE unreadable photograph stopped transcription, summary drafting and
 * scheduled erasure for every other patient in the queue. `checkUpload` cannot prevent it:
 * it sniffs the PNG signature, and a phone that loses signal mid-upload produces a file
 * with a perfectly good signature and a truncated IDAT. Found exactly that way — a 1×1 PNG
 * with a bad IDAT checksum took the whole tier down with `libpng error: IDAT: incorrect
 * data check`.
 *
 * Supplying a handler removes the `else` branch. The `reject` above is untouched and stays
 * the mechanism that fails the job, so this only has to not re-throw. It also covers the
 * `load` case, where a CDN that cannot serve `.traineddata` was killing the process the
 * same way before a single document had been read.
 */
const workerOptions = (langs: string): TesseractOptions => ({
  ...(env.TESSERACT_LANG_PATH === undefined ? {} : { langPath: env.TESSERACT_LANG_PATH }),
  errorHandler: (detail: unknown) => {
    logger.warn('tesseract reported a job error', {
      adapter: NAME,
      langs,
      /**
       * Tesseract's own message, which describes the file and never its contents — the
       * strings are fixed text from the C++ layer ("Error attempting to read image."), not
       * anything derived from the pixels or the recognised words. Truncated anyway, because
       * "this string cannot contain PHI" is a claim about someone else's code.
       */
      detail: typeof detail === 'string' ? detail.slice(0, 200) : 'non-string error',
    })
  },
})

const getWorker = (locale: LanguageCode): Promise<TesseractWorker> => {
  const langs = TRAINEDDATA[locale]
  const key = langs.join('+')

  const existing = workers.get(key)
  if (existing) return existing

  if (env.TESSERACT_LANG_PATH === undefined && !warned.has(key)) {
    warned.add(key)
    logger.warn('tesseract language data will be fetched from a public CDN', {
      adapter: NAME,
      langs: key,
      remedy: 'set TESSERACT_LANG_PATH to a mirrored tessdata directory',
    })
  }

  const created = (async (): Promise<TesseractWorker> => {
    const tesseract = await import('tesseract.js')
    const create = tesseract.createWorker ?? tesseract.default?.createWorker
    if (!create) {
      throw adapterContractViolation({
        message: `${NAME}: tesseract.js exposed no createWorker`,
        details: { adapter: NAME },
      })
    }
    const worker = await create([...langs], undefined, workerOptions(key))
    return worker as unknown as TesseractWorker
  })()

  workers.set(key, created)
  created.catch(() => workers.delete(key))
  return created
}

/**
 * The `createWorker` options this adapter builds, exposed for one test.
 *
 * The test asserts an `errorHandler` is present. That looks like testing a trivial object
 * literal until you know what its absence did: an unreadable photograph killed the whole
 * worker process — OCR, transcription, summary drafting and erasure for every patient in
 * the queue — and nothing in the suite noticed, because reproducing it needs the WASM
 * engine and a `.traineddata` download. This is the cheap gate that does fit in a unit
 * test, standing in for the expensive one that does not.
 */
export const __ocrWorkerOptionsForTests = workerOptions

export const terminateOcrWorkers = async (): Promise<void> => {
  const pending = [...workers.values()]
  workers.clear()
  await Promise.allSettled(
    pending.map(async (promise) => {
      const worker = await promise
      await worker.terminate()
    }),
  )
}

export const tesseractOcr: OcrPort = {
  name: NAME,
  leftPremises: false,

  async extract(input: ImageInput): Promise<OcrOutput> {
    const worker = await getWorker(input.locale)

    /**
     * tesseract.js rejects with a bare string, not an Error.
     *
     * Left alone it reaches `handleOcr`'s catch as a value whose `.message` is undefined, so
     * the log line reads `err: "unknown"` and BullMQ stores a failed job with no reason on
     * it — which defeats the whole point of `OCR_STATUS.failed` being a separate state from
     * `OCR_STATUS.empty`. The doctor is meant to be able to tell "we read it and there was
     * nothing legible" from "the reader broke", and an operator is meant to be able to tell
     * *how* it broke. Wrapped here because the adapter is the layer that knows this
     * library's contract.
     */
    let result: Awaited<ReturnType<TesseractWorker['recognize']>>
    try {
      result = await worker.recognize(input.bytes)
    } catch (cause) {
      throw new Error(
        `${NAME}: ${typeof cause === 'string' ? cause : 'recognition failed'} (${TRAINEDDATA[input.locale].join('+')})`,
        { cause },
      )
    }

    const text = (result.data.text ?? '').trim()
    const raw = result.data.confidence
    const confidence = typeof raw === 'number' && Number.isFinite(raw) ? raw / 100 : null

    return {
      text,
      confidence,
      provenance: {
        adapter: NAME,
        modelId: TRAINEDDATA[input.locale].join('+'),
        leftPremises: false,
      },
    }
  },

  async health(): Promise<PortHealth> {
    const startedAt = performance.now()
    try {
      await getWorker('en')
      return healthy(
        NAME,
        Math.round(performance.now() - startedAt),
        env.TESSERACT_LANG_PATH === undefined
          ? 'language data comes from a CDN on first use; no patient data leaves the host'
          : `language data from ${env.TESSERACT_LANG_PATH}`,
      )
    } catch (error) {
      return unhealthy(NAME, error instanceof Error ? error.message : 'worker failed to start')
    }
  },
}
