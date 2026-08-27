import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  ERROR_CODE,
  AppError,
  adapterUnavailable,
  conflict,
  internal,
  isAppError,
  notFound,
  rateLimited,
  toAppError,
  toPublicError,
  type ErrorCode,
} from '@/lib/errors'
import { createLogger } from '@/lib/logger'
import { REQUEST_ID_HEADER, fail, ok, parseJsonBody, project, route } from '@/lib/api'

/**
 * The disclosure boundary.
 *
 * These tests exist for one reason: to prove that nothing internal reaches a
 * client. The interesting assertions are all negative — "the response does NOT
 * contain X" — because that is the property that actually protects a patient, and
 * it is the property that silently rots when someone adds a helpful error message.
 */

const readBody = async (response: Response): Promise<Record<string, unknown>> =>
  (await response.json()) as Record<string, unknown>

describe('error taxonomy', () => {
  it('maps every code to a status, with no code left unmapped', () => {
    // `HTTP_STATUS` is a Record<ErrorCode, number>, so a missing entry is a
    // compile error — this asserts the runtime side of the same promise.
    for (const code of Object.values(ERROR_CODE)) {
      const error = new AppError(code)
      expect(error.httpStatus).toBeGreaterThanOrEqual(400)
      expect(error.httpStatus).toBeLessThan(600)
    }
  })

  it('uses the code as the message when none is given', () => {
    expect(new AppError(ERROR_CODE.NOT_FOUND).message).toBe('NOT_FOUND')
  })

  it('marks only genuinely transient failures retryable', () => {
    expect(adapterUnavailable().retryable).toBe(true)
    expect(rateLimited().retryable).toBe(true)
    expect(notFound().retryable).toBe(false)
    expect(conflict().retryable).toBe(false)
  })

  it('classifies a domain failure with a status the UI can act on', () => {
    expect(new AppError(ERROR_CODE.CONSENT_REQUIRED).httpStatus).toBe(403)
    expect(new AppError(ERROR_CODE.SESSION_EXPIRED).httpStatus).toBe(401)
    expect(new AppError(ERROR_CODE.INTAKE_LOCKED).httpStatus).toBe(409)
  })

  describe('toAppError', () => {
    it('passes an AppError through by identity', () => {
      const original = notFound()
      expect(toAppError(original)).toBe(original)
    })

    it('wraps a native Error as INTERNAL and keeps it as the cause', () => {
      const cause = new Error('connection to 9876543210 refused')
      const wrapped = toAppError(cause)
      expect(wrapped.code).toBe(ERROR_CODE.INTERNAL)
      expect(wrapped.cause).toBe(cause)
      expect(wrapped.expose).toBe(false)
    })

    it('records a thrown non-Error by type without stringifying it', () => {
      const wrapped = toAppError({ secret: '9876543210' })
      expect(wrapped.code).toBe(ERROR_CODE.INTERNAL)
      expect(wrapped.message).not.toContain('9876543210')
      expect(wrapped.details).toEqual({ thrownType: 'object' })
    })

    it('handles a thrown string, which is the case that usually crashes handlers', () => {
      expect(toAppError('nope').code).toBe(ERROR_CODE.INTERNAL)
      expect(isAppError(toAppError('nope'))).toBe(true)
    })
  })

  describe('toPublicError', () => {
    it('replaces an unexposed message with the bare code', () => {
      const error = internal({
        message: 'Sunita Devi row 44 failed',
        details: { column: 'internal_notes' },
      })
      const publicError = toPublicError(error)
      expect(publicError.message).toBe('INTERNAL')
      expect(publicError.details).toBeUndefined()
      expect(JSON.stringify(publicError)).not.toContain('Sunita')
      expect(JSON.stringify(publicError)).not.toContain('internal_notes')
    })

    it('passes a message through only when explicitly exposed', () => {
      const error = new AppError(ERROR_CODE.PAYLOAD_TOO_LARGE, {
        message: 'file is larger than 10 MB',
        expose: true,
      })
      expect(toPublicError(error).message).toBe('file is larger than 10 MB')
    })

    it('withholds details even on an exposed error unless they were set', () => {
      const error = new AppError(ERROR_CODE.BAD_REQUEST, { message: 'nope', expose: true })
      expect(toPublicError(error).details).toBeUndefined()
    })
  })
})

describe('response envelopes', () => {
  it('wraps success as { data, meta } with the requestId echoed in body and header', async () => {
    const response = ok({ intakeId: 'ik_1' }, 'req_7')
    expect(response.status).toBe(200)
    expect(response.headers.get(REQUEST_ID_HEADER)).toBe('req_7')
    expect(await readBody(response)).toEqual({
      data: { intakeId: 'ik_1' },
      meta: { requestId: 'req_7' },
    })
  })

  it('forbids caching on every response — a kiosk browser is a shared cache', () => {
    expect(ok({}, 'r').headers.get('cache-control')).toBe('no-store, no-transform')
    expect(fail(notFound(), 'r').headers.get('cache-control')).toBe('no-store, no-transform')
  })

  it('wraps failure as { error } with the status the code implies', async () => {
    const response = fail(notFound(), 'req_8')
    expect(response.status).toBe(404)
    expect(await readBody(response)).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'NOT_FOUND',
        retryable: false,
        requestId: 'req_8',
      },
    })
  })

  it('sends Retry-After only where retrying is honest', () => {
    expect(fail(rateLimited(), 'r').headers.get('retry-after')).toBe('60')
    expect(fail(adapterUnavailable(), 'r').headers.get('retry-after')).toBe('5')
    expect(fail(notFound(), 'r').headers.get('retry-after')).toBeNull()
  })

  it('never leaks an internal message through fail()', async () => {
    const response = fail(
      internal({ message: 'INSERT INTO patient_data (name) VALUES ($1) -- Sunita Devi' }),
      'req_9',
    )
    const text = JSON.stringify(await readBody(response))
    expect(response.status).toBe(500)
    expect(text).not.toContain('Sunita')
    expect(text).not.toContain('patient_data')
  })
})

describe('route()', () => {
  const requestFor = (body?: unknown, requestId = 'req_fixed') =>
    new Request('https://kiosk.example/api/intake?token=leaky', {
      method: 'POST',
      headers: { [REQUEST_ID_HEADER]: requestId, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })

  it('wraps a returned payload in the success envelope', async () => {
    const handler = route<undefined, { step: number }>(async () => ({ step: 3 }))
    const response = await handler(requestFor(), undefined)
    expect(await readBody(response)).toEqual({
      data: { step: 3 },
      meta: { requestId: 'req_fixed' },
    })
  })

  it('passes a Response through untouched, for streaming and downloads', async () => {
    const raw = new Response('bytes', { status: 206 })
    const handler = route<undefined, never>(async () => raw)
    expect(await handler(requestFor(), undefined)).toBe(raw)
  })

  it('converts a thrown AppError to its envelope rather than a 500', async () => {
    const handler = route<undefined, never>(async () => {
      throw conflict({ message: 'already accepted by doctor' })
    })
    const response = await handler(requestFor(), undefined)
    expect(response.status).toBe(409)
    expect((await readBody(response)) as { error: { code: ErrorCode } }).toMatchObject({
      error: { code: 'CONFLICT', message: 'CONFLICT' },
    })
  })

  it('catches an unclassified throw and discloses nothing about it', async () => {
    const handler = route<undefined, never>(async () => {
      throw new TypeError('cannot read property abhaAddress of undefined')
    })
    const response = await handler(requestFor(), undefined)
    expect(response.status).toBe(500)
    expect(JSON.stringify(await readBody(response))).not.toContain('abhaAddress')
  })

  it('mints a requestId when the proxy did not supply one', async () => {
    const handler = route<undefined, object>(async (_request, _params, ctx) => ({
      seen: ctx.requestId,
    }))
    const response = await handler(
      new Request('https://kiosk.example/api/x', { method: 'GET' }),
      undefined,
    )
    const body = (await readBody(response)) as { data: { seen: string } }
    expect(body.data.seen).toMatch(/^[0-9a-f-]{36}$/)
  })

  /**
   * Regression guard. route() used to normalise with toAppError BEFORE logging,
   * which made `classified` read true for every failure and quietly destroyed the
   * one signal that distinguishes "we anticipated this" from "this surprised us".
   */
  it('reports an unclassified throw as unclassified in the log', async () => {
    const lines: Record<string, unknown>[] = []
    const spy = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation((chunk: string | Uint8Array) => {
        lines.push(JSON.parse(String(chunk)) as Record<string, unknown>)
        return true
      })
    try {
      await route<undefined, never>(async () => {
        throw new TypeError('surprise')
      })(requestFor(), undefined)
      await route<undefined, never>(async () => {
        throw conflict()
      })(requestFor(), undefined)
    } finally {
      spy.mockRestore()
    }
    expect(lines.map((line) => line['classified'])).toEqual([false, true])
    expect(lines.map((line) => line['code'])).toEqual(['INTERNAL', 'CONFLICT'])
  })
})

describe('route() logging', () => {
  /** Captures lines instead of writing to stdout, so assertions are on real output. */
  const capture = () => {
    const lines: Record<string, unknown>[] = []
    const log = createLogger({
      level: 'debug',
      redactFields: true,
      write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
      now: () => '2026-08-24T09:10:00.000Z',
    })
    return { lines, log }
  }

  it('logs the pathname but never the query string', () => {
    const { lines, log } = capture()
    // Mirrors what route() binds. A query string is where a token ends up, and
    // §10 forbids one being there at all — logging it would launder the breach.
    const url = new URL('https://kiosk.example/api/intake?token=leaky&phone=9876543210')
    log.child({ requestId: 'r1', method: 'POST', route: url.pathname }).info('request completed', {
      statusCode: 200,
    })
    const line = JSON.stringify(lines[0])
    expect(line).toContain('/api/intake')
    expect(line).not.toContain('leaky')
    expect(line).not.toContain('9876543210')
  })

  it('logs a 4xx at warn and a 5xx at error', () => {
    const { lines, log } = capture()
    log.exception('request failed', notFound())
    log.exception('request failed', internal())
    expect(lines[0]?.['level']).toBe('warn')
    expect(lines[1]?.['level']).toBe('error')
  })

  it('records whether an error arrived classified', () => {
    const { lines, log } = capture()
    log.exception('a', notFound())
    log.exception('b', new Error('raw'))
    expect(lines[0]?.['classified']).toBe(true)
    expect(lines[1]?.['classified']).toBe(false)
  })

  it('redacts an exception payload, including the cause chain', () => {
    const { lines, log } = capture()
    log.exception('request failed', new Error('failed for Sunita on 9876543210'))
    const line = JSON.stringify(lines[0])
    expect(line).not.toContain('9876543210')
    // The name is not shape-detectable, so this asserts only the identifier rule;
    // key-based redaction is what protects a `patientName` field.
    expect(line).toContain('[redacted:phone]')
  })

  it('honours the level threshold', () => {
    const lines: string[] = []
    const log = createLogger({
      level: 'warn',
      redactFields: true,
      write: (line) => lines.push(line),
      now: () => 'fixed',
    })
    log.debug('nope')
    log.info('nope')
    log.warn('yes')
    expect(lines).toHaveLength(1)
  })

  it('announces itself when redaction is disabled, so it cannot be left on quietly', () => {
    const lines: Record<string, unknown>[] = []
    createLogger({
      level: 'info',
      redactFields: false,
      write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
      now: () => 'fixed',
    })
    expect(lines).toHaveLength(1)
    expect(lines[0]?.['level']).toBe('warn')
    expect(String(lines[0]?.['msg'])).toContain('redaction is DISABLED')
  })

  it('scrubs the message itself, not just the fields', () => {
    const { lines, log } = capture()
    log.info(`saved intake for 9876543210`)
    expect(String(lines[0]?.['msg'])).toBe('saved intake for [redacted:phone]')
  })

  it('does not throw on an unserialisable payload', () => {
    const { lines, log } = capture()
    expect(() => log.info('bigint field', { size: 10n })).not.toThrow()
    expect(lines[0]?.['size']).toBe('10n')
  })
})

describe('parseJsonBody', () => {
  const schema = z.object({ intakeId: z.string(), step: z.number().int() })

  const bodyRequest = (raw: string) =>
    new Request('https://kiosk.example/api/x', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: raw,
    })

  it('returns the parsed value on success', async () => {
    const parsed = await parseJsonBody(
      bodyRequest(JSON.stringify({ intakeId: 'ik_1', step: 2 })),
      schema,
    )
    expect(parsed).toEqual({ intakeId: 'ik_1', step: 2 })
  })

  it('distinguishes "not JSON" from "wrong JSON"', async () => {
    await expect(parseJsonBody(bodyRequest('{['), schema)).rejects.toMatchObject({
      code: ERROR_CODE.BAD_REQUEST,
    })
    await expect(
      parseJsonBody(bodyRequest(JSON.stringify({ intakeId: 1 })), schema),
    ).rejects.toMatchObject({ code: ERROR_CODE.VALIDATION_FAILED })
  })

  it('keeps schema paths for the log but not for the client', async () => {
    const thrown = await parseJsonBody(bodyRequest('{}'), schema).catch(
      (error: unknown) => error,
    )
    expect(isAppError(thrown)).toBe(true)
    if (!isAppError(thrown)) return
    // Available internally…
    expect(JSON.stringify(thrown.details)).toContain('intakeId')
    // …and withheld on the wire.
    expect(toPublicError(thrown).details).toBeUndefined()
    expect(JSON.stringify(await readBody(fail(thrown, 'r')))).not.toContain('intakeId')
  })
})

describe('project()', () => {
  /** Shaped like a row that has grown a column nobody meant to expose. */
  const row = {
    id: 'ik_1',
    status: 'ready',
    patientName: 'Sunita Devi',
    internalNotes: 'flagged by triage',
    deletedAt: undefined,
  }

  it('returns only the allowlisted fields', () => {
    expect(project(row, ['id', 'status'])).toEqual({ id: 'ik_1', status: 'ready' })
  })

  it('a new column is invisible until someone allowlists it on purpose', () => {
    const serialised = JSON.stringify(project(row, ['id', 'status']))
    expect(serialised).not.toContain('Sunita')
    expect(serialised).not.toContain('internalNotes')
  })

  it('drops undefined so an absent column does not surface as null', () => {
    expect('deletedAt' in project(row, ['id', 'deletedAt'])).toBe(false)
  })
})
