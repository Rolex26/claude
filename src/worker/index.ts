/**
 * The worker process — everything that must not happen inside a request.
 *
 * Transcription, OCR and summary drafting take seconds to tens of seconds on hospital
 * hardware. A patient at a kiosk gets a 202 and a status to poll; the actual work
 * happens here, in a separate container (`Dockerfile.worker`) that can be scaled,
 * restarted, or given a GPU without touching the web tier.
 *
 * ── Run with `tsx`, not `next build` ─────────────────────────────────────────
 * `package.json` runs `tsx src/worker/index.ts`. This is not a Next entrypoint and
 * bundling it through `next build` fights the framework for no benefit — see
 * `Dockerfile.worker`'s header. The `@/` alias resolves through `tsconfig.json`, which
 * `tsx` honours.
 *
 * ── One connection per Worker, by design ─────────────────────────────────────
 * `queueConnection()` returns a NEW ioredis client every call, and each `Worker` gets
 * its own. BullMQ puts a blocking `BRPOPLPUSH` on its connection, so a shared client
 * would have one queue's blocking read starve the others. Four workers means four
 * connections, which is the correct cost.
 *
 * ── Concurrency is per queue and deliberately low ────────────────────────────
 * `WORKER_CONCURRENCY` defaults to 2. On a single on-prem box the LLM and the OCR
 * engine are both CPU-bound and will happily consume every core; a high concurrency
 * turns a queue of five patients into five simultaneously slow drafts rather than five
 * quick ones. Erasure runs at 1 regardless: it deletes bytes, and there is nothing to
 * gain from doing that in parallel.
 *
 * ── Shutdown is graceful and bounded ─────────────────────────────────────────
 * SIGTERM (what Docker sends) closes each worker, which lets an in-flight job finish
 * and stops new ones being taken. A job killed mid-flight is not lost — BullMQ returns
 * it to the queue after the stalled interval — but a job that finishes cleanly does not
 * have to be retried, and the handlers' writes are the part worth protecting.
 */

import { Worker, type Job } from 'bullmq'

import { closeQueues, QUEUE_NAME, type JobPayload, type QueueName } from '@/lib/queue'
import { env } from '@/lib/env'
import { logger } from '@/lib/logger'
import { closeRedis, queueConnection } from '@/lib/redis'
import { selection } from '@/adapters/registry'

import { handleAsr } from './handlers/asr'
import { handleErasure } from './handlers/erasure'
import { handleOcr } from './handlers/ocr'
import { handleSummary } from './handlers/summary'

const log = logger.child({ module: 'worker' })

type Processor<N extends QueueName> = (job: Job<JobPayload[N]>) => Promise<unknown>

/**
 * Build one worker.
 *
 * The `lockDuration` matters more than it looks: BullMQ considers a job stalled if the
 * lock is not renewed, and a 30-second default will declare a perfectly healthy
 * 90-second Ollama draft dead and hand it to a second worker — producing two drafts and
 * two model runs for one patient. Five minutes is generous on purpose.
 */
const build = <N extends QueueName>(
  name: N,
  processor: Processor<N>,
  concurrency: number,
): Worker<JobPayload[N]> => {
  const worker = new Worker<JobPayload[N]>(name, processor, {
    connection: queueConnection(),
    concurrency,
    lockDuration: 300_000,
  })

  worker.on('completed', (job) => {
    log.info('job completed', { queue: name, jobId: job.id ?? null, attempts: job.attemptsMade })
  })

  /**
   * `failed` fires on every attempt, not just the last. The attempt count is logged so
   * a transient failure that eventually succeeded reads differently from one that
   * exhausted its attempts — without it, three lines look like three broken jobs.
   *
   * The error MESSAGE is logged and the job DATA is not. Job data is ids only, so it
   * would be safe, but `err.stack` on a database error can contain a parameter list,
   * and that is where a decrypted answer would appear. `logger`'s redaction covers the
   * fields it knows; this covers the field it cannot.
   */
  worker.on('failed', (job, error) => {
    log.error('job failed', {
      queue: name,
      jobId: job?.id ?? null,
      attempts: job?.attemptsMade ?? 0,
      willRetry: job !== undefined && job.attemptsMade < (job.opts.attempts ?? 1),
      err: error.message,
    })
  })

  worker.on('error', (error) => {
    log.error('worker error', { queue: name, err: error.message })
  })

  return worker
}

const workers: Worker[] = [
  build(QUEUE_NAME.asr, async (job) => handleAsr(job.data), env.WORKER_CONCURRENCY),
  build(QUEUE_NAME.ocr, async (job) => handleOcr(job.data), env.WORKER_CONCURRENCY),
  build(QUEUE_NAME.summary, async (job) => handleSummary(job.data), env.WORKER_CONCURRENCY),
  build(QUEUE_NAME.erasure, async (job) => handleErasure(job.data), 1),
] as Worker[]

/**
 * What this process will actually use, printed once at startup.
 *
 * An operator debugging "why is the transcript in English" should not have to read the
 * environment to find out that `ASR_ADAPTER=mock`. Adapter NAMES only — no keys, no
 * endpoints, no credentials.
 */
log.info('worker started', {
  queues: Object.values(QUEUE_NAME),
  concurrency: env.WORKER_CONCURRENCY,
  adapters: selection(),
})

let shuttingDown = false

const shutdown = async (signal: string): Promise<void> => {
  if (shuttingDown) return
  shuttingDown = true
  log.info('shutting down', { signal })

  try {
    await Promise.all(workers.map(async (worker) => worker.close()))
    await closeQueues()
    await closeRedis()
    log.info('shutdown complete')
    process.exit(0)
  } catch (error) {
    log.error('shutdown failed', { err: error instanceof Error ? error.message : 'unknown' })
    process.exit(1)
  }
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM')
})
process.on('SIGINT', () => {
  void shutdown('SIGINT')
})

/**
 * An unhandled rejection in a worker process is a bug, and the honest response is to
 * die loudly rather than continue in an unknown state. Docker restarts the container;
 * BullMQ returns the in-flight job to the queue. Swallowing it would leave a worker
 * that appears healthy and silently processes nothing.
 */
process.on('unhandledRejection', (reason) => {
  log.error('unhandled rejection', {
    err: reason instanceof Error ? reason.message : String(reason),
  })
  process.exit(1)
})

/**
 * The same stance for a synchronous throw nobody caught — but the reason this exists is the
 * log line, not the exit.
 *
 * A dependency that throws from inside an event handler gets its exception re-raised by
 * Node through `process.nextTick`, which no `try`/`catch` of ours can reach. tesseract.js
 * did exactly that on an unreadable image (see `src/adapters/ocr/tesseract.ts`), and the
 * result was this process vanishing with a raw stack on stderr and **not one line** from
 * our logger: no queue name, no job id, nothing to tell an operator reading the container
 * log that ASR, summary drafting and erasure had all stopped along with OCR. Whatever else
 * happens, that death should be visible in the same log stream as everything else.
 *
 * Exiting rather than continuing, for the reason the Node docs give: after an uncaught
 * exception the process state is undefined, and a worker holding half-applied writes to a
 * patient's chart is worse than one that is gone. Compose gives this service
 * `restart: unless-stopped`, and BullMQ hands the in-flight job back once its lock expires.
 *
 * ── What this deliberately is not ────────────────────────────────────────────
 * Not a substitute for fixing the throw. A crash loop on a poison job is still a crash
 * loop; it just becomes a diagnosable one. `lockDuration` is five minutes here, so the
 * reclaim is slow — another reason the adapter-level fix is the real one.
 */
process.on('uncaughtException', (error) => {
  log.error('uncaught exception', {
    err: error instanceof Error ? error.message : String(error),
    consequence: 'the worker process is exiting; every queue stops until it restarts',
  })
  process.exit(1)
})
