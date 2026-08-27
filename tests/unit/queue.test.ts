import { describe, expect, it } from 'vitest'

import { QUEUE_NAME, jobId } from '@/lib/queue'

/**
 * Job ids, and the character that broke every upload in the system.
 *
 * BullMQ builds its Redis keys as `bull:<queue>:<jobId>`, so it refuses a custom id
 * containing a colon — `Custom Id cannot contain :`. Both enqueue call sites in this app
 * had been written as `ocr:<uuid>` and `asr:<uuid>`, which meant `POST /api/documents` and
 * `POST /api/audio` threw a 500 out of `enqueue` **after** the object and the row were
 * committed. The upload had succeeded and the patient was told it failed; retrying matched
 * on content hash and answered "we already have that one" with no OCR job ever queued.
 *
 * It survived because nothing exercised it: the failure needs a real Redis, and the dev
 * stand-in returns early from `enqueue` before BullMQ sees the options at all.
 *
 * ── Why the rules are restated here instead of called ─────────────────────────
 * `validateOptions` is a private instance method on `Job` that reads `this.opts`, so there
 * is no way to invoke BullMQ's own validator without a `Queue` and therefore a Redis
 * connection. The two rules below are transcribed from
 * `bullmq/dist/cjs/classes/job.js`, and both are exercised against what `jobId()` actually
 * produces rather than against a literal, so a change to the builder fails here.
 */
describe('jobId', () => {
  const ids = ['0d5d96be-9442-404e-a003-cd7ee17c9688', 'deb6d32c-1b56-48f6-b365-43c37aff6bb5']

  /**
   * The real rule is `includes(':') && split(':').length !== 3` — a two-segment id throws
   * while a three-segment one is tolerated, for backwards compatibility with old
   * repeatable-job keys. Asserting no colon at all rather than aiming at the gap in that
   * condition, because `a:b:c` passing validation is compatibility debt, not a licence.
   */
  it('never puts a colon in an id, for any queue and any row', () => {
    for (const kind of Object.values(QUEUE_NAME)) {
      for (const id of ids) {
        expect(jobId(kind, id), `${kind} + ${id}`).not.toContain(':')
      }
    }
  })

  /** BullMQ's other refusal: `Custom Id cannot be integers`. */
  it('never produces an all-digit id', () => {
    for (const kind of Object.values(QUEUE_NAME)) {
      const built = jobId(kind, '123456789')
      expect(`${String(Number.parseInt(built, 10))}` === built, built).toBe(false)
    }
  })

  it('stays distinct per row and per kind', () => {
    const built = [
      jobId('ocr', ids[0] ?? ''),
      jobId('ocr', ids[1] ?? ''),
      jobId('asr', ids[0] ?? ''),
    ]
    expect(new Set(built).size).toBe(built.length)
  })
})
