/**
 * Which stand-in stores are running, readable from anywhere without a side effect.
 *
 * `src/lib/queue.ts` needs to know whether Redis is the real thing or the
 * development stand-in, so it can turn "BullMQ command refused" into a warning
 * instead of a 500. It cannot import `./index` to find out: that module pulls in
 * the PGlite loader, and `queue.ts` is on the request path in production.
 *
 * The flags live on `globalThis` rather than in a module variable on purpose.
 * Instrumentation and route handlers are separate bundles in the same Node process,
 * so this module can legitimately be instantiated twice; state hung off the global
 * is shared by both, state in a closure is not.
 *
 * Keep this file import-free.
 */

export type DevStoreFlags = {
  readonly redis: boolean
  readonly postgres: boolean
}

const NONE: DevStoreFlags = { redis: false, postgres: false }

const globalForFlags = globalThis as unknown as { __mk_dev_store?: DevStoreFlags }

export const markDevStores = (flags: DevStoreFlags): void => {
  globalForFlags.__mk_dev_store = flags
}

export const devStores = (): DevStoreFlags => globalForFlags.__mk_dev_store ?? NONE

/**
 * True only when this process started the Redis stand-in.
 *
 * False in production, false when a real Redis was found listening, and false in
 * the worker process — which is correct: the worker never gets this far, because
 * BullMQ's own connection handshake fails against the stand-in first.
 */
export const devRedisActive = (): boolean => devStores().redis
