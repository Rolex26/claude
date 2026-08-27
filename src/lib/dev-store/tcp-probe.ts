/**
 * "Is something already there?"
 *
 * The one question the dev-store fallback has to answer correctly. Everything
 * about `DEV_STORE_FALLBACK` being safe rests on real services winning: a
 * developer running `docker compose up` must get their actual Postgres, and the
 * stand-in must only ever fill a dead address.
 *
 * ── Why a TCP connect and not a protocol handshake ──────────────────────────
 * We could speak enough of the Postgres startup protocol to be sure the listener
 * is really Postgres. We deliberately do not. The question being asked is "is this
 * address mine to bind?", and the answer is no the moment anything accepts a
 * connection there — whether it is Postgres, a tunnel, or someone else's container.
 * Binding on top of that would either fail with EADDRINUSE or, worse on some
 * platforms, succeed and split traffic between two listeners. A connect probe
 * answers exactly the question that matters and no more.
 *
 * The cost of that choice is honest and bounded: if a non-Postgres process holds
 * 5432, MediKiosk will not start a stand-in and the app will fail against whatever
 * that process is. The caller logs which branch it took, so the failure is
 * traceable to a decision rather than a mystery.
 */

import { createConnection } from 'node:net'

export type TcpTarget = {
  readonly host: string
  readonly port: number
}

/**
 * Pull host and port out of a connection URL.
 *
 * `new URL()` handles `postgres://` and `redis://` fine — it is only the *path*
 * and credential semantics of non-http schemes that it declines to interpret, and
 * we want neither. A URL with no port falls back to the caller's default, which is
 * why the default is a parameter: 5432 and 6379 are not interchangeable and a
 * wrong guess here would probe the wrong address.
 */
export const parseTcpTarget = (url: string, defaultPort: number): TcpTarget => {
  const parsed = new URL(url)
  return {
    // An empty hostname is not reachable and not bindable; treat it as loopback,
    // which is what every local default in .env.example actually means.
    host: parsed.hostname === '' ? '127.0.0.1' : parsed.hostname,
    port: parsed.port === '' ? defaultPort : Number.parseInt(parsed.port, 10),
  }
}

export const formatTarget = ({ host, port }: TcpTarget): string => `${host}:${port}`

/**
 * Resolve true if something accepts a TCP connection at `target` within
 * `timeoutMs`.
 *
 * Never rejects. A probe that throws would have to be wrapped by every caller,
 * and the only sensible thing a caller could do with the exception is treat it as
 * "not listening" — so that answer is given directly.
 *
 * The timeout is short on purpose. This runs in `register()`, which Next blocks
 * the whole server on, so it is dead time before the first request can be served.
 * 400ms is generous for a loopback connect and still imperceptible; a remote
 * DATABASE_URL that is genuinely slow to accept will read as "not listening" and
 * the caller will try to bind its own listener, fail with EADDRINUSE, and log
 * that — which is the correct, visible outcome for a misconfigured address.
 */
export const isListening = async (target: TcpTarget, timeoutMs = 400): Promise<boolean> =>
  new Promise<boolean>((resolve) => {
    const socket = createConnection({ host: target.host, port: target.port })

    // `settle` guards against the double-resolve that a socket which both times
    // out and then errors would otherwise cause.
    let settled = false
    const settle = (listening: boolean) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(listening)
    }

    socket.setTimeout(timeoutMs)
    socket.once('connect', () => settle(true))
    socket.once('timeout', () => settle(false))
    socket.once('error', () => settle(false))
  })
