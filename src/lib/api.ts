/**
 * The API envelope.
 *
 * Two shapes, and nothing else crosses the wire:
 *
 *   success   { data, meta: { requestId, … } }
 *   failure   { error: { code, message, retryable, requestId, details? } }
 *
 * The envelope is not decoration. It buys three things that matter here:
 *
 *   1. A client can branch on `'error' in body` without inspecting the status, so
 *      a kiosk on a flaky hospital wifi never renders a 502 HTML page as JSON.
 *   2. `requestId` appears in both the response and every log line for that
 *      request, so a doctor saying "it failed at about ten past nine" is a
 *      tractable support request.
 *   3. There is exactly one function that decides what a failure discloses
 *      (`toPublicError`), rather than a decision made independently in
 *      thirteen route handlers.
 *
 * Every response carries `Cache-Control: no-store`. A shared kiosk browser, an
 * institutional proxy and a service worker are all caches, and a cached intake
 * response is a previous patient's history on the next patient's screen.
 */

import { randomUUID } from 'node:crypto'
import { logger, type Logger } from '@/lib/logger'
import {
  ERROR_CODE,
  badRequest,
  isAppError,
  toAppError,
  toPublicError,
  validationFailed,
  type ErrorCode,
  type ErrorDetails,
} from '@/lib/errors'
import { env } from '@/lib/env'
import type { z } from 'zod'

/** Set by src/proxy.ts on the way in, echoed on the way out. */
export const REQUEST_ID_HEADER = 'x-request-id'

export type ApiMeta = { readonly requestId: string } & Record<string, unknown>

export type ApiSuccess<T> = { readonly data: T; readonly meta: ApiMeta }

export type ApiFailure = {
  readonly error: {
    readonly code: ErrorCode
    readonly message: string
    readonly retryable: boolean
    readonly requestId: string
    readonly details?: ErrorDetails
  }
}

export type ApiResponseBody<T> = ApiSuccess<T> | ApiFailure

/**
 * Headers on every API response.
 *
 * `no-store` rather than `no-cache`: `no-cache` still permits storage and
 * revalidation, which leaves the bytes on the kiosk's disk.
 */
const baseHeaders = (requestId: string): Record<string, string> => ({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store, no-transform',
  'x-content-type-options': 'nosniff',
  [REQUEST_ID_HEADER]: requestId,
})

const json = (
  body: unknown,
  status: number,
  requestId: string,
  extraHeaders?: Record<string, string>,
): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...baseHeaders(requestId), ...extraHeaders },
  })

export const ok = <T>(data: T, requestId: string, meta?: Record<string, unknown>): Response =>
  json({ data, meta: { requestId, ...meta } } satisfies ApiSuccess<T>, 200, requestId)

export const created = <T>(
  data: T,
  requestId: string,
  meta?: Record<string, unknown>,
): Response =>
  json({ data, meta: { requestId, ...meta } } satisfies ApiSuccess<T>, 201, requestId)

/** 202: queued for the worker. The kiosk polls or listens rather than blocking. */
export const accepted = <T>(
  data: T,
  requestId: string,
  meta?: Record<string, unknown>,
): Response =>
  json({ data, meta: { requestId, ...meta } } satisfies ApiSuccess<T>, 202, requestId)

export const noContent = (requestId: string): Response =>
  new Response(null, { status: 204, headers: baseHeaders(requestId) })

export const fail = (error: unknown, requestId: string): Response => {
  const appError = toAppError(error)
  const publicError = toPublicError(appError)

  const headers: Record<string, string> = {}
  if (appError.code === ERROR_CODE.RATE_LIMITED) {
    headers['retry-after'] = String(env.RATE_LIMIT_WINDOW_SECONDS)
  } else if (appError.retryable) {
    headers['retry-after'] = '5'
  }
  if (appError.code === ERROR_CODE.UNAUTHENTICATED) {
    // Not a browser-auth realm; the kiosk and staff UI both use cookies. Named
    // so a client cannot mistake a 401 here for an invitation to pop a dialog.
    headers['www-authenticate'] = 'Cookie realm="medikiosk"'
  }

  return json(
    { error: { ...publicError, requestId } } satisfies ApiFailure,
    appError.httpStatus,
    requestId,
    headers,
  )
}

/**
 * Per-request context handed to a handler. Carries the bound logger so a handler
 * cannot accidentally log without the requestId attached.
 */
export type RouteContext = {
  readonly requestId: string
  readonly log: Logger
}

/**
 * Wrap a route handler.
 *
 * The handler returns the payload — not a Response — and this wraps it. Returning
 * a `Response` directly is still allowed and passes through untouched, which is
 * what streaming and file downloads need.
 *
 * Every thrown value is caught, classified, logged at the severity its status
 * implies, and converted. A route handler in this codebase therefore never
 * contains a try/catch whose only job is to produce a 500.
 *
 * Generic over the second argument so Next 16's `RouteContext<'/api/…'>` (from
 * `typedRoutes`) flows through unchanged: pass it as `Params` at the call site.
 */
export const route =
  <Params, Payload>(
    handler: (request: Request, params: Params, ctx: RouteContext) => Promise<Payload | Response>,
  ) =>
  async (request: Request, params: Params): Promise<Response> => {
    const requestId = request.headers.get(REQUEST_ID_HEADER) ?? randomUUID()
    const url = new URL(request.url)
    const log = logger.child({
      requestId,
      method: request.method,
      // Pathname only. A query string is a place PHI ends up, and §10 forbids it
      // being there in the first place — logging it would launder the violation.
      route: url.pathname,
    })

    const startedAt = performance.now()
    try {
      const result = await handler(request, params, { requestId, log })
      const response = result instanceof Response ? result : ok(result, requestId)
      log.info('request completed', {
        statusCode: response.status,
        durationMs: Math.round(performance.now() - startedAt),
      })
      return response
    } catch (error) {
      /**
       * The ORIGINAL value goes to the logger, not the normalised one.
       * `logger.exception` classifies internally and records whether the throw
       * arrived already classified — hand it a `toAppError` result and that field
       * reads `true` for everything, which is worse than not having it.
       */
      log.exception('request failed', error, {
        durationMs: Math.round(performance.now() - startedAt),
      })
      return fail(error, requestId)
    }
  }

/**
 * Parse and validate a JSON body.
 *
 * Two failure modes, deliberately distinct: a body that is not JSON is a
 * BAD_REQUEST (the client is broken), a body that is JSON but wrong is a
 * VALIDATION_FAILED (the client is out of date, or a field is genuinely invalid).
 *
 * Zod's issues go into `details` for the log, but `expose` stays false, so the
 * client is told only the code. A field path can name a column that exists only
 * on the server, and enumerating a schema for an attacker is free reconnaissance.
 */
export const parseJsonBody = async <S extends z.ZodType>(
  request: Request,
  schema: S,
): Promise<z.output<S>> => {
  let raw: unknown
  try {
    raw = await request.json()
  } catch (cause) {
    throw badRequest({ message: 'request body is not valid JSON', cause })
  }

  const result = schema.safeParse(raw)
  if (!result.success) {
    throw validationFailed({
      message: 'request body failed validation',
      details: {
        issues: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          code: issue.code,
        })),
      },
    })
  }
  return result.data
}

/**
 * Parse and validate a query string.
 *
 * The same distinction as `parseJsonBody` cannot apply here — a query string always
 * parses — so every failure is VALIDATION_FAILED, and `expose` again stays false.
 *
 * Repeated keys collapse to the LAST value rather than an array. Every query schema in
 * this codebase describes scalars, and `?limit=10&limit=99999` silently becoming
 * `['10','99999']` would fail validation with a message about types that tells an operator
 * nothing about the duplicate. Last-wins matches what a URL builder appending a parameter
 * twice actually means.
 */
export const parseQuery = <S extends z.ZodType>(request: Request, schema: S): z.output<S> => {
  const params = new URL(request.url).searchParams
  const raw: Record<string, string> = {}
  for (const [key, value] of params) raw[key] = value

  const result = schema.safeParse(raw)
  if (!result.success) {
    throw validationFailed({
      message: 'query parameters failed validation',
      details: {
        issues: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          code: issue.code,
        })),
      },
    })
  }
  return result.data
}

/**
 * Project a database row onto an explicit allowlist of fields.
 *
 * §10: never serialise a whole row. The rule is easy to hold when a table has four
 * columns and impossible once a migration adds `internalNotes`, so the allowlist
 * is stated at the boundary and a new column is invisible until someone adds it
 * here on purpose.
 *
 * Returns a fresh object; keys whose value is `undefined` are dropped so an absent
 * column does not appear in JSON as `null`.
 */
export const project = <T extends object, K extends keyof T>(
  row: T,
  fields: readonly K[],
): Pick<T, K> => {
  const out = {} as Pick<T, K>
  for (const field of fields) {
    if (row[field] !== undefined) out[field] = row[field]
  }
  return out
}

/** Re-exported so a handler needs one import to throw a classified error. */
export { isAppError }
