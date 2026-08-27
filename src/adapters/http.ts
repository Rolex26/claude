import { adapterContractViolation, adapterUnavailable, isAppError } from '@/lib/errors'

export type HttpRequest = {
  readonly adapter: string
  readonly url: string
  readonly method?: 'GET' | 'POST'
  readonly headers?: Record<string, string>
  readonly body?: unknown
  readonly timeoutMs: number
  readonly signal?: AbortSignal | undefined
}

const withTimeout = (timeoutMs: number, outer?: AbortSignal | undefined): [AbortSignal, () => void] => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs)
  const onOuterAbort = (): void => controller.abort(outer?.reason)
  outer?.addEventListener('abort', onOuterAbort, { once: true })
  return [
    controller.signal,
    () => {
      clearTimeout(timer)
      outer?.removeEventListener('abort', onOuterAbort)
    },
  ]
}

export const httpJson = async <T>(request: HttpRequest): Promise<T> => {
  const { adapter, url, method = 'POST', headers = {}, body, timeoutMs, signal } = request
  const [aborted, cleanup] = withTimeout(timeoutMs, signal)

  let response: Response
  try {
    response = await fetch(url, {
      method,
      headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: aborted,
      cache: 'no-store',
    })
  } catch (cause) {
    throw adapterUnavailable({
      message: `${adapter}: request failed`,
      cause,
      details: { adapter, timeoutMs },
    })
  } finally {
    cleanup()
  }

  if (!response.ok) {
    throw adapterUnavailable({
      message: `${adapter}: HTTP ${response.status}`,
      details: { adapter, statusCode: response.status },
    })
  }

  try {
    return (await response.json()) as T
  } catch (cause) {
    throw adapterContractViolation({
      message: `${adapter}: response was not JSON`,
      cause,
      details: { adapter },
    })
  }
}

/**
 * The same contract as `httpJson`, with a multipart body.
 *
 * Separate from `httpJson` rather than a flag on it, because the two disagree about
 * a header. `httpJson` sets `content-type: application/json`; a multipart request
 * must NOT set `content-type` at all — `fetch` derives it from the FormData and
 * appends the boundary it generated, and a hand-written `multipart/form-data`
 * header replaces that with one carrying no boundary. The server then reads a body
 * it cannot split and answers 400 for a request that looks correct in a log.
 *
 * Used by the whisper.cpp adapter, whose `/inference` endpoint takes a file part.
 */
export type HttpFormRequest = {
  readonly adapter: string
  readonly url: string
  readonly form: FormData
  readonly headers?: Record<string, string>
  readonly timeoutMs: number
  readonly signal?: AbortSignal | undefined
}

export const httpForm = async <T>(request: HttpFormRequest): Promise<T> => {
  const { adapter, url, form, headers = {}, timeoutMs, signal } = request
  const [aborted, cleanup] = withTimeout(timeoutMs, signal)

  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { accept: 'application/json', ...headers },
      body: form,
      signal: aborted,
      cache: 'no-store',
    })
  } catch (cause) {
    throw adapterUnavailable({
      message: `${adapter}: request failed`,
      cause,
      details: { adapter, timeoutMs },
    })
  } finally {
    cleanup()
  }

  if (!response.ok) {
    throw adapterUnavailable({
      message: `${adapter}: HTTP ${response.status}`,
      details: { adapter, statusCode: response.status },
    })
  }

  try {
    return (await response.json()) as T
  } catch (cause) {
    throw adapterContractViolation({
      message: `${adapter}: response was not JSON`,
      cause,
      details: { adapter },
    })
  }
}

export const httpBytes = async (request: HttpRequest): Promise<Buffer> => {
  const { adapter, url, method = 'GET', headers = {}, body, timeoutMs, signal } = request
  const [aborted, cleanup] = withTimeout(timeoutMs, signal)

  try {
    const response = await fetch(url, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: aborted,
      cache: 'no-store',
    })
    if (!response.ok) {
      throw adapterUnavailable({
        message: `${adapter}: HTTP ${response.status}`,
        details: { adapter, statusCode: response.status },
      })
    }
    return Buffer.from(await response.arrayBuffer())
  } catch (cause) {
    if (isAppError(cause)) throw cause
    throw adapterUnavailable({ message: `${adapter}: request failed`, cause, details: { adapter } })
  } finally {
    cleanup()
  }
}
