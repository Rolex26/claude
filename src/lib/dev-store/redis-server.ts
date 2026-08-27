/**
 * A stand-in Redis: RESP over a real TCP socket, in the Next dev process.
 *
 * Sessions are the reason this exists. `src/lib/session.ts` keeps every kiosk and
 * staff session in Redis and nowhere else, so `requireKiosk`/`requireStaff` fail
 * before any route body runs — which is why a laptop with no Redis returned 503 (or
 * a 500 from `POST /api/intake`) on literally every request. Postgres being absent
 * was the same story. Fix both and the entire patient flow works with nothing
 * installed.
 *
 * ── Why a server and not a fake client ───────────────────────────────────────
 * The obvious shortcut is to swap the `redis` export in `src/lib/redis.ts` for an
 * in-memory object. That was rejected for the same reasons the Postgres side does
 * not swap Drizzle's driver:
 *
 *   - It would put a dev-only branch inside a module on the request path, and give
 *     `export const redis: Redis` a type it does not really have.
 *   - `queueConnection()` hands BullMQ its own clients, and the worker is a
 *     separate process entirely. A fake client in the Next process is invisible to
 *     both.
 *
 * Speaking the wire protocol instead means `src/lib/redis.ts` is untouched, real
 * ioredis does real command round-trips, and `pnpm worker` in another terminal is a
 * client of the same store. The stand-in is *behind* the abstraction rather than
 * replacing it.
 *
 * ── What it implements, and what it refuses ──────────────────────────────────
 * Exactly the commands MediKiosk itself issues, which is a short list: GET, SET
 * with `EX`, DEL, INCR, EXPIRE, TTL, PING, QUIT, and one EVAL. Plus the handshake
 * ioredis performs on connect (INFO, SELECT, CLIENT, HELLO, ECHO).
 *
 * Everything else — the hashes, sorted sets, streams, blocking reads and 49 Lua
 * scripts BullMQ needs — is answered with an error, on purpose. Half-implementing
 * BullMQ's storage would produce a queue that looks like it works and loses jobs.
 * An unknown-command error makes `enqueue` fail visibly, and background work
 * staying `pending` is a state the app already handles by design: it is exactly
 * what "Redis is up but no worker is running" looks like, which the health
 * endpoint documents and the kiosk's voice path already times out into the
 * keyboard fallback after 48 seconds. See `src/lib/queue.ts` for the guard that
 * turns that error into a warning.
 *
 * ── EVAL is matched, not interpreted ─────────────────────────────────────────
 * There is no Lua interpreter here. The rate limiter's script is compared against
 * the shared constant in `src/lib/rate-limit-script.ts` and its INCR/EXPIRE/TTL
 * behaviour is reimplemented natively; any other script is refused by name. That
 * is deliberately brittle in the safe direction — a second EVAL added to the
 * codebase gets a loud error in development rather than a plausible wrong number.
 */

import { createServer, type Server, type Socket } from 'node:net'

import { env } from '@/lib/env'
import { logger } from '@/lib/logger'
import { RATE_LIMIT_SCRIPT } from '@/lib/rate-limit-script'

import { formatTarget, isListening, parseTcpTarget, type TcpTarget } from './tcp-probe'

// ── RESP encoding ──────────────────────────────────────────────────────────

const CRLF = '\r\n'

const simpleString = (value: string): string => `+${value}${CRLF}`
const error = (message: string): string => `-ERR ${message}${CRLF}`
const integer = (value: number): string => `:${value}${CRLF}`
const bulkString = (value: string | null): string =>
  value === null
    ? `$-1${CRLF}`
    : `$${Buffer.byteLength(value, 'utf8')}${CRLF}${value}${CRLF}`
const array = (items: readonly string[]): string => `*${items.length}${CRLF}${items.join('')}`

// ── The store ──────────────────────────────────────────────────────────────

type Entry = {
  value: string
  /** Epoch milliseconds, or null for "no expiry". */
  expiresAt: number | null
}

/**
 * Expiry is lazy: a key is removed when it is next looked at, not by a timer.
 *
 * Redis does both — lazy on access plus an active sampling cycle — and the second
 * half only exists to reclaim memory from keys nobody reads again. For a
 * single-developer session holding a handful of session and rate-limit keys, a
 * sweep would be a timer to leak and nothing more. The observable semantics are
 * identical either way, which is what matters: a read after the deadline misses.
 */
export const createStore = () => {
  const entries = new Map<string, Entry>()

  const live = (key: string): Entry | undefined => {
    const entry = entries.get(key)
    if (entry === undefined) return undefined
    if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      entries.delete(key)
      return undefined
    }
    return entry
  }

  return {
    get: (key: string): string | null => live(key)?.value ?? null,

    set: (key: string, value: string, ttlSeconds: number | null): void => {
      entries.set(key, {
        value,
        expiresAt: ttlSeconds === null ? null : Date.now() + ttlSeconds * 1000,
      })
    },

    delete: (keys: readonly string[]): number => {
      let removed = 0
      for (const key of keys) {
        if (live(key) !== undefined && entries.delete(key)) removed += 1
      }
      return removed
    },

    /**
     * INCR on a missing key starts at 1, and on a non-numeric value it is an
     * error in Redis — reproduced here because the rate limiter's correctness
     * depends on INCR being an integer operation, not string concatenation.
     * Incrementing preserves the existing deadline, which is what makes
     * "EXPIRE only when current == 1" a fixed window rather than a sliding one.
     */
    increment: (key: string): number | null => {
      const entry = live(key)
      const current = entry === undefined ? 0 : Number(entry.value)
      if (!Number.isInteger(current)) return null
      const next = current + 1
      entries.set(key, { value: String(next), expiresAt: entry?.expiresAt ?? null })
      return next
    },

    expire: (key: string, ttlSeconds: number): boolean => {
      const entry = live(key)
      if (entry === undefined) return false
      entry.expiresAt = Date.now() + ttlSeconds * 1000
      return true
    },

    /** Redis's contract: -2 for a missing key, -1 for a key with no expiry. */
    ttl: (key: string): number => {
      const entry = live(key)
      if (entry === undefined) return -2
      if (entry.expiresAt === null) return -1
      return Math.ceil((entry.expiresAt - Date.now()) / 1000)
    },

    size: (): number => entries.size,
  }
}

export type Store = ReturnType<typeof createStore>

// ── Command parsing ────────────────────────────────────────────────────────

export type ParsedCommand = {
  readonly args: readonly string[]
  readonly consumed: number
}

/**
 * Pull one complete command off the front of the buffer, or return null if more
 * bytes are needed.
 *
 * TCP does not preserve message boundaries, so a `SET` can arrive split across two
 * packets and two commands can arrive in one. Returning null for "incomplete" and a
 * byte count for "consumed" is what lets the caller loop safely over both cases.
 *
 * Handles the inline form (a bare `PING\r\n`, which is what a `telnet` or a
 * healthcheck script sends) as well as the array form every real client uses.
 */
export const parseCommand = (buffer: Buffer): ParsedCommand | null => {
  if (buffer.length === 0) return null

  // 0x2a is '*', the RESP array marker. Anything else is an inline command.
  if (buffer[0] !== 0x2a) {
    const end = buffer.indexOf(CRLF)
    if (end === -1) return null
    const line = buffer.subarray(0, end).toString('utf8').trim()
    return { args: line === '' ? [] : line.split(/\s+/), consumed: end + 2 }
  }

  let offset = 0
  const readLine = (): string | null => {
    const end = buffer.indexOf(CRLF, offset)
    if (end === -1) return null
    const line = buffer.subarray(offset, end).toString('utf8')
    offset = end + 2
    return line
  }

  const header = readLine()
  if (header === null) return null

  const count = Number.parseInt(header.slice(1), 10)
  if (Number.isNaN(count)) return { args: [], consumed: offset }
  if (count <= 0) return { args: [], consumed: offset }

  const args: string[] = []
  for (let index = 0; index < count; index += 1) {
    const lengthLine = readLine()
    if (lengthLine === null) return null

    const length = Number.parseInt(lengthLine.slice(1), 10)
    if (Number.isNaN(length) || length < 0) {
      args.push('')
      continue
    }
    // The payload plus its trailing CRLF must both have arrived.
    if (buffer.length < offset + length + 2) return null

    args.push(buffer.subarray(offset, offset + length).toString('utf8'))
    offset += length + 2
  }

  return { args, consumed: offset }
}

// ── Command dispatch ───────────────────────────────────────────────────────

/**
 * What ioredis reads out of INFO.
 *
 * `enableReadyCheck` is on for the app client, so ioredis issues INFO and refuses
 * to report itself ready until it sees `loading:0`. The version is here because
 * clients compare it: BullMQ, for one, refuses anything below 5.0.0. Claiming 7.4.0
 * is honest in the only sense that matters — the commands this stand-in *does*
 * implement have behaved this way since well before then.
 */
const INFO_DOCUMENT = [
  '# Server',
  'redis_version:7.4.0',
  'redis_mode:standalone',
  'os:medikiosk-dev-store',
  '# Clients',
  'connected_clients:1',
  '# Persistence',
  'loading:0',
  'rdb_bgsave_in_progress:0',
  'aof_enabled:0',
  '# Memory',
  'maxmemory:0',
  'maxmemory_policy:noeviction',
  '',
].join(CRLF)

/**
 * Whitespace-insensitive comparison, so a reformat of the shared script constant
 * does not turn every rate-limit check into an error.
 */
const normalise = (script: string): string => script.replace(/\s+/g, ' ').trim()
const RATE_LIMIT_SCRIPT_NORMALISED = normalise(RATE_LIMIT_SCRIPT)

/**
 * The rate limiter's script, reimplemented natively.
 *
 * Mirrors the Lua statement for statement: INCR, EXPIRE only when the counter just
 * came into existence, then return the pair the caller destructures as
 * `[current, ttl]`.
 */
const evalRateLimitScript = (store: Store, key: string, windowSeconds: string): string => {
  const current = store.increment(key)
  if (current === null) return error('value is not an integer or out of range')
  if (current === 1) store.expire(key, Number.parseInt(windowSeconds, 10))
  return array([integer(current), integer(store.ttl(key))])
}

export type CommandResult = {
  readonly reply: string
  /** QUIT is the only command that answers and then hangs up. */
  readonly close?: boolean
}

export const execute = (store: Store, args: readonly string[]): CommandResult => {
  const [rawName, ...rest] = args
  if (rawName === undefined) return { reply: error('empty command') }
  const name = rawName.toUpperCase()

  switch (name) {
    case 'PING': {
      // A PING with an argument echoes it, which is how ioredis's heartbeat works.
      const message = rest[0]
      return { reply: message === undefined ? simpleString('PONG') : bulkString(message) }
    }

    case 'QUIT':
      return { reply: simpleString('OK'), close: true }

    case 'GET': {
      const key = rest[0]
      if (key === undefined) return { reply: error("wrong number of arguments for 'get'") }
      return { reply: bulkString(store.get(key)) }
    }

    case 'SET': {
      const [key, value, ...options] = rest
      if (key === undefined || value === undefined) {
        return { reply: error("wrong number of arguments for 'set'") }
      }

      /**
       * Only the expiry options are understood. NX/XX/GET would each change the
       * reply shape, and no caller in this codebase uses them — so they are
       * refused rather than ignored, because silently dropping an NX would turn a
       * conditional write into an unconditional one.
       */
      let ttlSeconds: number | null = null
      for (let index = 0; index < options.length; index += 1) {
        const option = options[index]?.toUpperCase()
        const operand = options[index + 1]
        if ((option === 'EX' || option === 'PX') && operand !== undefined) {
          const parsed = Number.parseInt(operand, 10)
          if (Number.isNaN(parsed)) return { reply: error('value is not an integer or out of range') }
          ttlSeconds = option === 'EX' ? parsed : parsed / 1000
          index += 1
          continue
        }
        return { reply: error(`SET option not supported by the dev store: ${String(option)}`) }
      }

      store.set(key, value, ttlSeconds)
      return { reply: simpleString('OK') }
    }

    case 'DEL':
    case 'UNLINK':
      return { reply: integer(store.delete(rest)) }

    case 'EXISTS': {
      const present = rest.filter((key) => store.get(key) !== null).length
      return { reply: integer(present) }
    }

    case 'INCR': {
      const key = rest[0]
      if (key === undefined) return { reply: error("wrong number of arguments for 'incr'") }
      const next = store.increment(key)
      return next === null
        ? { reply: error('value is not an integer or out of range') }
        : { reply: integer(next) }
    }

    case 'EXPIRE': {
      const [key, seconds] = rest
      if (key === undefined || seconds === undefined) {
        return { reply: error("wrong number of arguments for 'expire'") }
      }
      return { reply: integer(store.expire(key, Number.parseInt(seconds, 10)) ? 1 : 0) }
    }

    case 'TTL': {
      const key = rest[0]
      if (key === undefined) return { reply: error("wrong number of arguments for 'ttl'") }
      return { reply: integer(store.ttl(key)) }
    }

    case 'EVAL': {
      const [script, , key, arg] = rest
      if (script === undefined || key === undefined || arg === undefined) {
        return { reply: error("wrong number of arguments for 'eval'") }
      }
      if (normalise(script) !== RATE_LIMIT_SCRIPT_NORMALISED) {
        return {
          reply: error(
            'the MediKiosk dev store implements only the rate-limiter script from ' +
              'src/lib/rate-limit-script.ts; run a real Redis for anything else',
          ),
        }
      }
      return { reply: evalRateLimitScript(store, key, arg) }
    }

    case 'INFO':
      return { reply: bulkString(INFO_DOCUMENT) }

    case 'ECHO':
      return { reply: bulkString(rest[0] ?? '') }

    /**
     * Connection setup. ioredis sends SELECT when the URL names a database and
     * CLIENT SETNAME/SETINFO to label the connection; none of it changes behaviour
     * here, and answering OK is both true and the shortest path to a ready client.
     */
    case 'SELECT':
    case 'CLIENT':
    case 'AUTH':
      return { reply: simpleString('OK') }

    /**
     * HELLO negotiates RESP3. Refusing it is what a Redis 5 server does, and every
     * client — ioredis included — reads that error as "stay on RESP2", which is the
     * protocol this server speaks. Answering OK would promise RESP3 framing we do
     * not emit.
     */
    case 'HELLO':
      return { reply: error('unknown command \'HELLO\'') }

    case 'COMMAND':
      return { reply: array([]) }

    default:
      /**
       * The BullMQ path lands here — EVALSHA, BZPOPMIN, XADD and friends. Naming
       * the command and the reason keeps the resulting `enqueue` warning legible
       * instead of mysterious.
       */
      return {
        reply: error(
          `${name} is not implemented by the MediKiosk dev store (development ` +
            'fallback; start a real Redis for queue-backed features)',
        ),
      }
  }
}

// ── The server ─────────────────────────────────────────────────────────────

export type DevRedis = {
  readonly target: TcpTarget
  readonly stop: () => Promise<void>
}

const handleConnection = (store: Store, socket: Socket): void => {
  let buffer = Buffer.alloc(0)

  // A dev-store socket error is not interesting — a client going away mid-command
  // is normal — but an unhandled 'error' on a socket crashes the process.
  socket.on('error', () => socket.destroy())

  socket.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk])

    for (;;) {
      const parsed = parseCommand(buffer)
      if (parsed === null) break
      buffer = buffer.subarray(parsed.consumed)

      if (parsed.args.length === 0) continue

      const result = execute(store, parsed.args)
      socket.write(result.reply)
      if (result.close === true) {
        socket.end()
        return
      }
    }
  })
}

export const startDevRedis = async (): Promise<DevRedis | null> => {
  const target = parseTcpTarget(env.REDIS_URL, 6379)

  if (await isListening(target)) {
    logger.info('dev store: redis already listening, using it', {
      target: formatTarget(target),
    })
    return null
  }

  const store = createStore()
  const server: Server = createServer((socket) => {
    handleConnection(store, socket)
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(target.port, target.host, () => {
      server.removeListener('error', reject)
      resolve()
    })
  })

  logger.warn('dev store: started an in-process Redis stand-in — DEVELOPMENT ONLY', {
    target: formatTarget(target),
    reason: 'nothing was listening on REDIS_URL',
    implements: 'GET, SET EX, DEL, INCR, EXPIRE, TTL, EVAL (rate limiter only), PING',
    doesNotImplement:
      'BullMQ storage — background jobs (ASR, OCR, summary drafts, erasure) will stay pending',
    toUseTheRealThing: 'docker compose up redis',
  })

  return {
    target,
    stop: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
      })
    },
  }
}
