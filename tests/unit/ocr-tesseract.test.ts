import { describe, expect, it, vi } from 'vitest'

import { __ocrWorkerOptionsForTests } from '@/adapters/ocr/tesseract'

/**
 * The option that keeps the worker process alive.
 *
 * tesseract.js reports a failed job by both rejecting the promise and throwing. From
 * `createWorker.js`:
 *
 *     promises[promiseId].reject(data)
 *     if (errorHandler) { errorHandler(data) } else { throw Error(data) }
 *
 * The bare `throw` runs inside a MessagePort message handler, so Node re-raises it through
 * `process.nextTick` — which drains before the promise microtask the adapter is awaiting.
 * With no handler configured, one unreadable photograph took the entire worker process
 * down before `handleOcr`'s catch could mark the document failed, stopping transcription,
 * summary drafting and erasure for every other patient in the queue.
 *
 * ── Why this is a unit test and not an integration test ───────────────────────
 * Reproducing the crash needs the WASM engine and a `.traineddata` download from a CDN,
 * which does not belong in this suite. Verified by hand instead: three corrupt PNGs in a
 * row produce three rejections, three handler calls and a still-usable worker. What is
 * gated here is the invariant whose absence caused the outage — that the options object
 * carries a handler at all — so a refactor cannot quietly restore the `else` branch.
 */
describe('tesseract worker options', () => {
  it('always supplies an errorHandler, so tesseract.js never takes its throwing branch', () => {
    expect(typeof __ocrWorkerOptionsForTests('eng').errorHandler).toBe('function')
  })

  /**
   * The handler's only hard requirement. The `reject` above already failed the job, so this
   * has nothing left to do but stay quiet — a handler that threw would reintroduce the
   * uncaught exception it exists to prevent.
   */
  it('has a handler that does not throw, whatever it is handed', () => {
    const { errorHandler } = __ocrWorkerOptionsForTests('hin+eng')
    for (const detail of ['Error: Error attempting to read image.', '', null, undefined, 42, {}]) {
      expect(() => {
        errorHandler(detail)
      }, `handed ${String(detail)}`).not.toThrow()
    }
  })

  /**
   * A long string is truncated and a non-string never reaches the line as a stringified
   * payload. Tesseract's own messages are fixed text from its C++ layer and describe the file
   * rather than its contents, but "someone else's error string cannot contain PHI" is not a
   * claim worth resting §10 on.
   *
   * Spying on `process.stderr.write` rather than `console.warn` because that is what
   * `src/lib/logger.ts` actually writes to for `warn` and `error` — a `console` spy would
   * capture nothing and the test would pass without asserting anything.
   */
  it('logs a bounded string and nothing derived from the image', () => {
    const written: string[] = []
    const spy = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation((chunk: string | Uint8Array): boolean => {
        written.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'))
        return true
      })

    try {
      __ocrWorkerOptionsForTests('eng').errorHandler('x'.repeat(5_000))
      __ocrWorkerOptionsForTests('eng').errorHandler({ secret: 'patient name' })
    } finally {
      spy.mockRestore()
    }

    const output = written.join('')
    expect(output, 'the handler must actually log').toContain('tesseract reported a job error')
    expect(output).not.toContain('x'.repeat(300))
    expect(output).not.toContain('patient name')
    expect(output).toContain('non-string error')
  })
})
