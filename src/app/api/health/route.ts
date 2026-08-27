/**
 * `GET /api/health` — the one endpoint an operator, a container orchestrator and a
 * test runner all read.
 *
 * Three callers already depend on it: `docker-compose.yml`'s app healthcheck
 * (`r.ok ? 0 : 1`), `playwright.config.ts`'s `webServer.url`, and a human with curl.
 * That fixes the contract: **200 means this process can serve patients**, and a
 * non-200 means it cannot.
 *
 * ── What is essential, and what is merely degraded ───────────────────────────
 * Postgres and Redis are essential: without them there is no session and no place
 * to put an answer, so either one down is a 503.
 *
 * Everything else is `degraded` with a 200. Object storage down means document
 * upload fails while the interview still works; Ollama down means the summary sits
 * in the queue until it comes back. Reporting those as 503 would make compose stop
 * routing to a container that is still doing most of its job, and would make
 * `pnpm test:e2e` unrunnable on a laptop with no local model. The trade is stated
 * here rather than discovered: **a monitor must read `status` and `checks`, not just
 * the HTTP code.**
 *
 * ── Why this endpoint is unauthenticated, and what that costs ────────────────
 * A healthcheck that needs a credential is a healthcheck compose cannot run. So it
 * is open, and two things follow:
 *
 *   1. It is CACHED for `CACHE_MS`. Without that, an open endpoint that fans out to
 *      two stores and six adapters is a free amplifier — one request in, nine out.
 *      With it, a flood collapses onto one probe every few seconds.
 *   2. It is TERSE unless the caller is trusted. `detail` strings carry driver
 *      messages ("connect ECONNREFUSED 127.0.0.1:11434") which name internal hosts
 *      and ports. Those appear for a staff session or outside production, and are
 *      replaced by a boolean elsewhere. No `detail` ever contains PHI: the probes
 *      are `select 1`, `PING` and `HeadBucket`, none of which touch a patient row.
 */

import { pingDatabase, type DatabasePing } from '@/db'
import { healthAll, residency, type PortStatus, type Residency } from '@/adapters/registry'
import { route } from '@/lib/api'
import { env, isProduction } from '@/lib/env'
import { queueDepths, type QueueDepth } from '@/lib/queue'
import { logger } from '@/lib/logger'
import { pingRedis, type RedisPing } from '@/lib/redis'
import { getSession, SESSION_KIND } from '@/lib/session'
import { pingStorage, type StoragePing } from '@/lib/storage'

export const dynamic = 'force-dynamic'

/**
 * Adapter probes get a shared deadline. A hospital firewall does not RST an
 * outbound connection, it drops the packet — so an unreachable Bhashini would hang
 * this endpoint until the platform's own timeout, and compose would mark a healthy
 * container dead. Two and a half seconds is longer than any local probe and shorter
 * than every healthcheck interval in the compose file.
 */
const PROBE_TIMEOUT_MS = 2_500

/** Long enough to absorb a healthcheck loop, short enough to be useful to a human. */
const CACHE_MS = 3_000

type Check = {
  readonly ok: boolean
  readonly latencyMs: number | null
  readonly detail?: string
}

type AdapterCheck = {
  readonly port: string
  readonly adapter: string
  readonly leftPremises: boolean
  readonly ok: boolean
  readonly latencyMs: number | null
  readonly detail?: string | null
}

type HealthPayload = {
  readonly status: 'ok' | 'degraded' | 'down'
  readonly demoMode: boolean
  readonly uptimeSeconds: number
  readonly checks: {
    readonly database: Check
    readonly redis: Check
    readonly storage: Check
  }
  readonly adapters: readonly AdapterCheck[]
  /**
   * Queue depths. Counts only — never a job's data, because an erasure job's payload
   * carries a free-text reason and this endpoint is unauthenticated.
   *
   * Not part of `status`. A backlog is not a reason to take a container out of rotation:
   * the web tier is serving patients fine and it is the worker that is behind, and a 503
   * here would stop compose routing to the half of the system that still works. What a
   * growing `waiting` with a zero `active` actually means is "no worker is running", which
   * is the single most likely thing to be wrong at a demo — so it is reported prominently
   * and deliberately does not change the HTTP code.
   */
  readonly queues: readonly QueueDepth[] | null
  readonly residency: {
    readonly fullyOnPremise: boolean
    readonly egress: readonly string[]
  }
}

type Probe = {
  readonly database: DatabasePing
  readonly redis: RedisPing
  readonly storage: StoragePing
  readonly adapters: readonly PortStatus[]
  readonly residency: Residency
  readonly queues: readonly QueueDepth[] | null
  readonly uptimeSeconds: number
}

let cached: { readonly at: number; readonly probe: Probe } | null = null

/**
 * `Promise.all` rather than sequential awaits: an operator staring at a hung kiosk
 * wants every answer at once, and the slowest probe should set the latency of the
 * endpoint rather than the sum of them.
 *
 * `residency()` re-enters the same memoised loaders `healthAll()` used, so it costs
 * a map lookup rather than a second round of dynamic imports.
 */
/**
 * Queue depths, or null if BullMQ could not be reached.
 *
 * Swallows its own failure for the same reason `isTrustedCaller` does: the counts come from
 * Redis, and Redis being down is already reported by `checks.redis`. A second thrown error
 * from the same cause would turn "Redis is down" into "health check crashed", and null is
 * the honest rendering of "we could not ask" — distinguishable from `waiting: 0`, which
 * means we asked and the queue is empty.
 */
const probeQueues = async (): Promise<readonly QueueDepth[] | null> => {
  try {
    return await queueDepths()
  } catch (error) {
    logger.child({ module: 'health' }).warn('queue depths unavailable', {
      err: error instanceof Error ? error.message : 'unknown',
    })
    return null
  }
}

const probeAll = async (): Promise<Probe> => {
  const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS)
  const [database, redis, storage, adapters, residencyState, queues] = await Promise.all([
    pingDatabase(),
    pingRedis(),
    pingStorage(),
    healthAll(signal),
    residency(),
    probeQueues(),
  ])
  return {
    database,
    redis,
    storage,
    adapters,
    residency: residencyState,
    queues,
    uptimeSeconds: Math.round(process.uptime()),
  }
}

const probeCached = async (): Promise<Probe> => {
  const now = Date.now()
  if (cached !== null && now - cached.at < CACHE_MS) return cached.probe
  const probe = await probeAll()
  cached = { at: now, probe }
  return probe
}

/**
 * A caller is trusted if it holds a staff session, or if this is not production.
 *
 * Swallows its own failure on purpose: the session lookup reads Redis, and Redis
 * being down is precisely the case this endpoint exists to report. Throwing here
 * would turn "Redis is down" into "health check crashed".
 */
const isTrustedCaller = async (request: Request): Promise<boolean> => {
  if (!isProduction) return true
  try {
    return (await getSession(request, SESSION_KIND.staff)) !== null
  } catch {
    return false
  }
}

const asCheck = (
  ping: { readonly ok: boolean; readonly latencyMs: number | null; readonly detail: string },
  verbose: boolean,
): Check => (verbose ? ping : { ok: ping.ok, latencyMs: ping.latencyMs })

const statusOf = (probe: Probe): HealthPayload['status'] => {
  if (!probe.database.ok || !probe.redis.ok) return 'down'
  if (!probe.storage.ok) return 'degraded'
  if (probe.adapters.some((adapter) => !adapter.ok)) return 'degraded'
  return 'ok'
}

const render = (probe: Probe, verbose: boolean): HealthPayload => {
  const leftPremises = new Map(probe.residency.ports.map((entry) => [entry.port, entry.leftPremises]))

  return {
    status: statusOf(probe),
    demoMode: env.DEMO_MODE,
    uptimeSeconds: probe.uptimeSeconds,
    checks: {
      database: asCheck(probe.database, verbose),
      redis: asCheck(probe.redis, verbose),
      storage: asCheck(probe.storage, verbose),
    },
    adapters: probe.adapters.map((adapter): AdapterCheck => ({
      port: adapter.port,
      adapter: adapter.adapter,
      leftPremises: leftPremises.get(adapter.port) ?? false,
      ok: adapter.ok,
      latencyMs: adapter.latencyMs,
      ...(verbose ? { detail: adapter.detail } : {}),
    })),
    residency: {
      fullyOnPremise: probe.residency.fullyOnPremise,
      egress: probe.residency.egress,
    },
    queues: probe.queues,
  }
}

export const GET = route<unknown, Response>(async (request, _params, { requestId }) => {
  const [probe, verbose] = await Promise.all([probeCached(), isTrustedCaller(request)])
  const payload = render(probe, verbose)

  return new Response(JSON.stringify({ data: payload, meta: { requestId } }), {
    status: payload.status === 'down' ? 503 : 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      'x-content-type-options': 'nosniff',
      'x-request-id': requestId,
      ...(payload.status === 'down' ? { 'retry-after': '5' } : {}),
    },
  })
})
