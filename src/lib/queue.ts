/**
 * The job queues.
 *
 * Three things are too slow to do inside a request and are therefore jobs: transcribing
 * a recording, reading a document, and drafting the summary. A patient tapping "next"
 * must not wait on a model, and a request that holds a connection open for forty seconds
 * is a request that dies to the first proxy timeout and leaves no record of why.
 *
 * This module is imported by BOTH sides — the route handlers that add jobs and the
 * worker that runs them — so the payload types cannot drift apart. That is the only
 * reason it exists as a shared file rather than living in `src/worker/`.
 *
 * ── Payloads carry ids, never PHI ────────────────────────────────────────────
 * A job payload is a JSON blob sitting in Redis, visible to anyone with `redis-cli`,
 * surviving in the completed-jobs list, and printed verbatim by every BullMQ dashboard.
 * So a payload names an intake and a row and nothing else: the worker reads the
 * transcript, the answers and the filename from Postgres, where they are encrypted.
 * `src/lib/redact.ts` cannot help here — the correct fix is not to put it in.
 *
 * ── Retries are bounded and the failure is visible ───────────────────────────
 * Three attempts with exponential backoff, then the job fails and the row's status
 * column says so. A doctor sees "transcription failed" rather than a field that is
 * silently and permanently empty, because an empty field reads as "the patient did not
 * say anything" and that is a clinical difference.
 *
 * `removeOnComplete` keeps the last 200. Long enough for an operator to see this
 * morning's throughput, short enough that Redis is not an unmanaged archive of which
 * intake ids were processed when.
 */

import { Queue, type JobsOptions } from 'bullmq'

import { devRedisActive } from './dev-store/active'
import { logger } from './logger'
import { queueConnection } from './redis'

const log = logger.child({ module: 'queue' })

export const QUEUE_NAME = {
  asr: 'mk-asr',
  ocr: 'mk-ocr',
  summary: 'mk-summary',
  /** Scheduled deletion of an intake's PHI: rows, then objects (§8 Module D). */
  erasure: 'mk-erasure',
} as const

export type QueueName = (typeof QUEUE_NAME)[keyof typeof QUEUE_NAME]

export type AsrJob = {
  readonly intakeId: string
  readonly audioClipId: string
  /** The language the patient selected. The adapter decides whether it can serve it. */
  readonly locale: string
}

export type OcrJob = {
  readonly intakeId: string
  readonly documentId: string
  readonly locale: string
}

export type SummaryJob = {
  readonly intakeId: string
  readonly locale: string
}

export type ErasureJob = {
  readonly intakeId: string
  /** Who asked. A staff id, or null for the retention sweep. */
  readonly requestedByStaffId: string | null
  readonly reason: string
}

export type JobPayload = {
  [QUEUE_NAME.asr]: AsrJob
  [QUEUE_NAME.ocr]: OcrJob
  [QUEUE_NAME.summary]: SummaryJob
  [QUEUE_NAME.erasure]: ErasureJob
}

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 2_000 },
  removeOnComplete: 200,
  removeOnFail: 500,
}

const queues = new Map<QueueName, Queue>()

/**
 * The queue for a name, created once per process.
 *
 * Cached because each `Queue` opens a connection and Next's dev server re-evaluates a
 * route module on every edit; without the cache a morning of development leaves a few
 * hundred idle Redis clients behind.
 */
export const queue = <N extends QueueName>(name: N): Queue<JobPayload[N], unknown, string> => {
  const existing = queues.get(name)
  if (existing) return existing as Queue<JobPayload[N], unknown, string>
  const created = new Queue<JobPayload[N], unknown, string>(name, {
    connection: queueConnection(),
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  })
  /**
   * `Queue` is an EventEmitter, and an emitted `error` with no listener is an
   * uncaught exception that takes the whole process down. A Redis outage must
   * degrade the queue, not kill the web tier serving the patients already mid-intake.
   */
  created.on('error', (error: Error) => {
    log.warn('queue connection error', { queue: name, err: error.message })
  })
  queues.set(name, created as unknown as Queue)
  return created
}

/**
 * Build a custom job id.
 *
 * **A colon is not allowed and BullMQ throws on one.** Its keys are
 * `bull:<queue>:<jobId>`, so a colon inside an id would let the id escape into a
 * neighbouring part of the keyspace — hence `Job.validateOptions`' flat refusal, with the
 * message `Custom Id cannot contain :`.
 *
 * That refusal is why this helper exists rather than a template literal at each call site.
 * Both call sites in this app used the obvious `ocr:<uuid>` / `asr:<uuid>` shape, so every
 * document upload and every audio upload threw a 500 from `enqueue` — after the bytes and
 * the row were already committed. The upload had in fact succeeded; the patient was told it
 * had not, and the retry then matched on content hash and answered "we already have that
 * one" with no OCR job ever queued.
 *
 * `-` is the separator, and the id is still unique because the second half is a UUID.
 */
export const jobId = (kind: string, id: string): string => `${kind}-${id}`

/**
 * Add a job.
 *
 * `jobId` deduplicates: BullMQ silently ignores an add whose id is already present, so
 * passing the row id means a double-submitted upload produces one transcription rather
 * than two charges against an ASR quota. Omit it where the same row legitimately needs
 * re-processing — a summary redrafted after the patient added an answer. Build it with
 * `jobId()` above; a hand-written one with a colon in it throws.
 */
export const enqueue = async <N extends QueueName>(
  name: N,
  payload: JobPayload[N],
  options: JobsOptions = {},
): Promise<string | null> => {
  /**
   * The development stand-in Redis cannot store a BullMQ job and says so rather
   * than pretending. Without this branch that refusal becomes a thrown ioredis
   * error, which `route()` classifies as a 500 — so a laptop with no Docker would
   * fail the patient's request over a background job that was never going to run
   * anyway. Every caller treats a job as fire-and-forget and reads the row's status
   * column for progress, so `null` is a state they already handle.
   *
   * Deliberately scoped to the stand-in. In production an unreachable queue is a
   * real operational failure and must keep throwing.
   */
  if (devRedisActive()) {
    log.warn('enqueue skipped: the dev store does not implement BullMQ', {
      queue: name,
      consequence: 'this job will not run and the row stays pending',
      remedy: 'docker compose up redis, then pnpm worker',
    })
    return null
  }

  /**
   * The cast is BullMQ's job-name generic, not a shortcut. It derives the name type
   * from the data type through a conditional that TypeScript cannot resolve while
   * `N` is still a parameter, so `name` is rejected against a deferred type. The
   * payload is checked by this function's own signature, which is the part that
   * matters — a queue holding the wrong shape is the bug worth preventing.
   */
  const target = queue(name) as unknown as Queue<JobPayload[QueueName], unknown, string>
  const job = await target.add(name, payload, options)
  return job.id ?? null
}

export type QueueDepth = {
  readonly name: QueueName
  readonly waiting: number
  readonly active: number
  readonly failed: number
}

/** Depths for `/api/health`. Counts only — never a job's data. */
export const queueDepths = async (): Promise<readonly QueueDepth[]> =>
  Promise.all(
    Object.values(QUEUE_NAME).map(async (name) => {
      const q = queue(name)
      const [waiting, active, failed] = await Promise.all([
        q.getWaitingCount(),
        q.getActiveCount(),
        q.getFailedCount(),
      ])
      return { name, waiting, active, failed }
    }),
  )

export const closeQueues = async (): Promise<void> => {
  const open = [...queues.values()]
  queues.clear()
  await Promise.all(open.map((q) => q.close()))
}
