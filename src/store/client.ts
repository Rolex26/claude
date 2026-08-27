'use client'

/**
 * The kiosk's one door to the API.
 *
 * Every request the browser makes goes through `api()`. That is not tidiness — it is
 * where four rules are enforced once instead of at thirty call sites:
 *
 *   1. The session travels in the cookie, never in a body or a URL (§2). Nothing here
 *      takes an intake id, because there is no code path that could send one.
 *   2. `cache: 'no-store'` on every request. A cached intake response is a previous
 *      patient's answers waiting in a disk cache on a shared panel.
 *   3. The `{ data, meta }` / `{ error }` envelope is unwrapped in one place, so a
 *      component never touches `payload.data.data`.
 *   4. A failure becomes an `ApiError` with a machine-readable `code`, so the caller
 *      branches on `GONE` versus `NOT_FOUND` rather than on a message string that
 *      changes the next time the copy is edited.
 *
 * ── Failures the network gives you that the server never sent ────────────────
 * `fetch` rejects when the panel's cable is out, and a proxy in front of Next can
 * return an HTML error page with no envelope at all. Both are real on a hospital LAN
 * and neither has a server error code, so this file adds three of its own —
 * `OFFLINE`, `MALFORMED_RESPONSE`, `ABORTED` — kept distinct from `ERROR_CODE` so
 * that reading `error.code === 'OFFLINE'` tells you the request never landed.
 *
 * ── No retries here ─────────────────────────────────────────────────────────
 * `retryable` is passed through, and the decision is the caller's. A blind retry
 * layer would re-`PUT` an answer the patient has since changed, and would turn one
 * rate-limited request into five.
 */

import { ERROR_CODE } from '@/lib/errors'

/** Codes for failures that happened in the browser, not on the server. */
export const CLIENT_ERROR_CODE = {
  /** `fetch` itself rejected. The request never reached Next. */
  offline: 'OFFLINE',
  /** A response arrived, but not in the envelope — usually a proxy error page. */
  malformed: 'MALFORMED_RESPONSE',
  /** The caller's `AbortSignal` fired. Not an error to show anybody. */
  aborted: 'ABORTED',
} as const

export type ClientErrorCode = (typeof CLIENT_ERROR_CODE)[keyof typeof CLIENT_ERROR_CODE]

export class ApiError extends Error {
  readonly code: string
  /** 0 for the client-side codes above, since no response was received. */
  readonly status: number
  readonly retryable: boolean
  readonly requestId: string | null
  readonly details: Readonly<Record<string, unknown>> | null

  constructor(init: {
    readonly code: string
    readonly message: string
    readonly status: number
    readonly retryable: boolean
    readonly requestId?: string | null
    readonly details?: Readonly<Record<string, unknown>> | null
  }) {
    super(init.message)
    this.name = 'ApiError'
    this.code = init.code
    this.status = init.status
    this.retryable = init.retryable
    this.requestId = init.requestId ?? null
    this.details = init.details ?? null
  }
}

export const isApiError = (value: unknown): value is ApiError => value instanceof ApiError

/**
 * True when the caller aborted, so a store can drop the result silently.
 *
 * A patient who taps "back" mid-save has not encountered an error and must not see
 * one; the request that was in flight is simply no longer interesting.
 */
export const isAborted = (value: unknown): boolean =>
  isApiError(value) && value.code === CLIENT_ERROR_CODE.aborted

export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export type ApiRequest = {
  readonly method?: ApiMethod
  /** A plain object is sent as JSON; `FormData` is sent as multipart, untouched. */
  readonly body?: Readonly<Record<string, unknown>> | readonly unknown[] | FormData
  readonly signal?: AbortSignal
}

type ErrorEnvelope = {
  readonly error: {
    readonly code?: unknown
    readonly message?: unknown
    readonly retryable?: unknown
    readonly requestId?: unknown
    readonly details?: unknown
  }
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isErrorEnvelope = (value: unknown): value is ErrorEnvelope =>
  isRecord(value) && isRecord(value.error)

/**
 * Turn whatever came back into an `ApiError`.
 *
 * A response that is not an envelope still produces a usable error rather than a
 * `TypeError` three frames up, because the panel on the wall must show the patient a
 * sentence either way.
 */
const toError = (payload: unknown, status: number): ApiError => {
  if (!isErrorEnvelope(payload)) {
    return new ApiError({
      code: CLIENT_ERROR_CODE.malformed,
      message: 'the server sent something we could not read',
      status,
      retryable: status >= 500,
    })
  }

  const { error } = payload
  return new ApiError({
    code: typeof error.code === 'string' ? error.code : ERROR_CODE.INTERNAL,
    message: typeof error.message === 'string' ? error.message : 'something went wrong',
    status,
    retryable: error.retryable === true,
    requestId: typeof error.requestId === 'string' ? error.requestId : null,
    details: isRecord(error.details) ? error.details : null,
  })
}

/**
 * `T` is what the route's `ok()` was handed — the inside of `data`, not the envelope.
 *
 * There is no runtime validation of the response shape. The server is ours, its
 * handlers are typed, and a zod schema per response would be a second copy of every
 * route's return type that drifts from the first. What is validated is the envelope
 * itself, which is the part a proxy can replace.
 */
export const api = async <T>(path: string, request: ApiRequest = {}): Promise<T> => {
  const headers = new Headers({ accept: 'application/json' })
  const method = request.method ?? 'GET'

  let body: BodyInit | undefined
  if (request.body instanceof FormData) {
    body = request.body
  } else if (request.body !== undefined) {
    headers.set('content-type', 'application/json')
    body = JSON.stringify(request.body)
  }

  let response: Response
  try {
    response = await fetch(path, {
      method,
      headers,
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'error',
      ...(body === undefined ? {} : { body }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    })
  } catch {
    const aborted = request.signal?.aborted === true
    throw new ApiError({
      code: aborted ? CLIENT_ERROR_CODE.aborted : CLIENT_ERROR_CODE.offline,
      message: aborted
        ? 'the request was cancelled'
        : 'this machine could not reach the hospital system',
      status: 0,
      retryable: !aborted,
    })
  }

  /**
   * 204 has no body, so parsing it would throw. The cast is the one place in this
   * file where the type is asserted rather than checked: a caller who types a 204
   * route as returning something is wrong about the route, and no runtime check here
   * could tell them so more usefully than the route's own signature.
   */
  if (response.status === 204) return undefined as T

  const payload: unknown = await response.json().catch(() => null)

  if (!response.ok) throw toError(payload, response.status)

  if (!isRecord(payload) || !('data' in payload)) {
    throw new ApiError({
      code: CLIENT_ERROR_CODE.malformed,
      message: 'the server sent something we could not read',
      status: response.status,
      retryable: false,
    })
  }

  return payload.data as T
}
