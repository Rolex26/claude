/**
 * Structured logging.
 *
 * One JSON object per line, on stdout for informational levels and stderr for
 * problems, because that is what every log shipper a hospital IT department
 * already owns knows how to read. No pretty-printing, no colour, no second format
 * for development — a log line that looks different in production is a log line
 * nobody has actually tested.
 *
 * The non-negotiable part (§10): every field passes through `redact()` before it
 * is serialised. Not "callers should redact" — callers forget, and the cost of
 * forgetting is a patient's history in a log aggregator. The redaction is the
 * logger's job precisely so that `logger.info('intake saved', { intake })` is safe
 * to write without thinking, which is the only way it stays safe at scale.
 *
 * `LOG_UNREDACTED_DANGEROUS=true` turns that pass off for local debugging. It is
 * refused in production by src/lib/env.ts, and every logger built with it on emits
 * a warning line on construction so it cannot be left on quietly.
 */

import { env } from '@/lib/env'
import { isAppError, toAppError, type AppError } from '@/lib/errors'
import { redact } from '@/lib/redact'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/** `silent` is a configured level, never an emitted one, hence the split types. */
type ConfiguredLevel = LogLevel | 'silent'

const LEVEL_WEIGHT: Record<ConfiguredLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: Number.POSITIVE_INFINITY,
}

export type LogFields = Record<string, unknown>

export type Logger = {
  debug(message: string, fields?: LogFields): void
  info(message: string, fields?: LogFields): void
  warn(message: string, fields?: LogFields): void
  error(message: string, fields?: LogFields): void
  /**
   * Log a thrown value at the severity its status implies: a 4xx is the client's
   * problem and belongs at `warn`, a 5xx is ours and belongs at `error`. Getting
   * this wrong is how an alert channel becomes noise nobody reads.
   */
  exception(message: string, error: unknown, fields?: LogFields): void
  /** Bind fields onto every subsequent line. Used to attach requestId per request. */
  child(fields: LogFields): Logger
}

export type LoggerOptions = {
  readonly level: ConfiguredLevel
  /** False only via LOG_UNREDACTED_DANGEROUS. */
  readonly redactFields: boolean
  /** Injected so tests can capture output without touching process streams. */
  readonly write?: (line: string, level: LogLevel) => void
  /** Injected so tests can assert an exact line. */
  readonly now?: () => string
}

const defaultWrite = (line: string, level: LogLevel) => {
  const stream = level === 'warn' || level === 'error' ? process.stderr : process.stdout
  stream.write(`${line}\n`)
}

/**
 * Serialise without throwing. `redact()` already flattens cycles and exotic types,
 * so this is a belt-and-braces guard: a logger that throws while reporting a
 * failure converts a handled error into a crash, which is the worst possible
 * trade.
 */
const serialise = (record: Record<string, unknown>): string => {
  try {
    return JSON.stringify(record)
  } catch {
    return JSON.stringify({
      ts: record['ts'],
      level: record['level'],
      msg: record['msg'],
      logError: 'payload could not be serialised',
    })
  }
}

export const createLogger = (options: LoggerOptions): Logger => {
  const { level, redactFields } = options
  const write = options.write ?? defaultWrite
  const now = options.now ?? (() => new Date().toISOString())
  const threshold = LEVEL_WEIGHT[level]

  const build = (bound: LogFields): Logger => {
    const emit = (logLevel: LogLevel, message: string, fields?: LogFields) => {
      if (LEVEL_WEIGHT[logLevel] < threshold) return

      const merged: LogFields = fields === undefined ? bound : { ...bound, ...fields }
      const payload = redactFields ? redact(merged) : merged

      write(
        serialise({
          ts: now(),
          level: logLevel,
          // The message is a literal we wrote, but it still goes through the
          // scrubber: `logger.info(\`saved ${phone}\`)` is a template away.
          msg: redactFields ? redact(message) : message,
          ...(typeof payload === 'object' && payload !== null && !Array.isArray(payload)
            ? (payload as Record<string, unknown>)
            : { fields: payload }),
        }),
        logLevel,
      )
    }

    return {
      debug: (message, fields) => emit('debug', message, fields),
      info: (message, fields) => emit('info', message, fields),
      warn: (message, fields) => emit('warn', message, fields),
      error: (message, fields) => emit('error', message, fields),

      exception: (message, error, fields) => {
        const appError: AppError = toAppError(error)
        const severity: LogLevel = appError.httpStatus >= 500 ? 'error' : 'warn'
        emit(severity, message, {
          ...fields,
          code: appError.code,
          statusCode: appError.httpStatus,
          retryable: appError.retryable,
          /**
           * The original is passed as an object, not a string, so `redact()` walks
           * its message, stack and cause chain. `toAppError` wraps an unknown
           * throw with the original as `cause`, so nothing is lost by not
           * stringifying it here.
           */
          err: appError,
          // Distinguishes "we classified this" from "this arrived unrecognised".
          classified: isAppError(error),
        })
      },

      child: (fields) => build({ ...bound, ...fields }),
    }
  }

  const logger = build({})

  if (!redactFields) {
    logger.warn('log redaction is DISABLED (LOG_UNREDACTED_DANGEROUS)', {
      reason: 'PHI may appear in log output — never use this outside local debugging',
    })
  }

  return logger
}

/**
 * The process logger. Request handlers should use `logger.child({ requestId })`
 * rather than this directly, so every line of a request can be pulled together
 * later — that correlation is what makes a log worth keeping.
 */
export const logger: Logger = createLogger({
  level: env.LOG_LEVEL,
  redactFields: !env.LOG_UNREDACTED_DANGEROUS,
})
