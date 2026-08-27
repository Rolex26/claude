/**
 * `POST /api/csp-report` — where the Content-Security-Policy sends its violations.
 *
 * `src/proxy.ts` ships the policy in report-only mode first (`CSP_REPORT_ONLY=true`)
 * precisely so this endpoint can be read before the policy is enforced. Without
 * somewhere for the reports to land, "ship report-only first, then tighten" is a
 * plan with no evidence step in it.
 *
 * ── Two body shapes, because browsers disagree ───────────────────────────────
 * `report-uri` (deprecated, still the only thing some browsers honour) posts a
 * single `{"csp-report": {...}}` object with hyphenated keys. `Reporting-Endpoints`
 * + `report-to` posts an ARRAY of `{"type":"csp-violation","body":{...}}` with
 * camelCase keys. Both are accepted and normalised. A strict schema would reject the
 * variants real browsers emit — and a rejected CSP report is a violation nobody ever
 * hears about, which is worse than a loosely-parsed one.
 *
 * ── The sample field is never logged, and that is a PHI decision ─────────────
 * `script-sample` / `sample` carries up to 40 characters of the blocked content. On
 * a page mid-interview that content can be a patient's own words. §10 says no PHI in
 * any log line, so the sample is reduced to a boolean (`hadSample`) and discarded.
 * The same reasoning strips the query string and fragment from every URL: §10
 * forbids PHI in a URL, but a violation report is exactly the wrong place to find
 * out that something put it there anyway.
 *
 * ── Why it deduplicates ──────────────────────────────────────────────────────
 * One broken third-party script on a kiosk left open all afternoon emits a report
 * per render. Counting by (directive, blocked-uri) in Redis and logging only the
 * first occurrence in a window turns ten thousand identical lines into one line and
 * a count. Dedup failure is not fatal — if Redis is unreachable the report is logged
 * anyway, because losing the signal is worse than repeating it.
 *
 * ── Always 204 ───────────────────────────────────────────────────────────────
 * A browser does not read the response and cannot retry usefully. Answering with an
 * error envelope would only tell a prober that the endpoint exists and what it
 * validates.
 */

import { route } from '@/lib/api'
import { logger } from '@/lib/logger'
import { RATE_BUCKET, checkRateLimit, clientIdentity } from '@/lib/rate-limit'
import { KEY_SPACE, key, redis } from '@/lib/redis'

export const dynamic = 'force-dynamic'

const log = logger.child({ module: 'csp' })

/**
 * A CSP report is a few hundred bytes. 16 KiB is generous for `original-policy`
 * plus a long URL and small enough that this endpoint cannot be used to push a
 * megabyte into the log pipeline.
 */
const MAX_BODY_BYTES = 16 * 1024

/** One log line per (directive, blocked-uri) per five minutes. */
const DEDUP_WINDOW_SECONDS = 300

/** A flood is dropped rather than queued; the policy is not going to change mid-flood. */
const REPORT_LIMIT_PER_WINDOW = 60

type Violation = {
  readonly documentUri: string | null
  readonly blockedUri: string | null
  readonly effectiveDirective: string | null
  readonly disposition: string | null
  readonly sourceFile: string | null
  readonly lineNumber: number | null
  readonly columnNumber: number | null
  readonly hadSample: boolean
}

const asString = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null

const asNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

/**
 * Keep origin and path, drop query and fragment.
 *
 * Non-URL values are passed through unchanged and truncated: `blocked-uri` is
 * frequently a bare scheme token (`inline`, `eval`, `data`, `blob`) rather than a
 * URL, and those are the most useful values in the whole report.
 */
const safeUrl = (value: string | null): string | null => {
  if (value === null) return null
  const trimmed = value.slice(0, 300)
  try {
    const url = new URL(trimmed)
    return `${url.origin}${url.pathname}`
  } catch {
    return trimmed
  }
}

/**
 * Normalise either body shape into one record.
 *
 * Reads both key spellings for every field rather than branching on the shape,
 * because at least one browser has shipped a hybrid and the merged read costs
 * nothing.
 */
const normalise = (raw: unknown): Violation | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const body = raw as Record<string, unknown>

  const sample = asString(body['script-sample']) ?? asString(body['sample'])

  const violation: Violation = {
    documentUri: safeUrl(asString(body['document-uri']) ?? asString(body['documentURL'])),
    blockedUri: safeUrl(asString(body['blocked-uri']) ?? asString(body['blockedURL'])),
    effectiveDirective:
      asString(body['effective-directive']) ??
      asString(body['effectiveDirective']) ??
      asString(body['violated-directive']),
    disposition: asString(body['disposition']),
    sourceFile: safeUrl(asString(body['source-file']) ?? asString(body['sourceFile'])),
    lineNumber: asNumber(body['line-number']) ?? asNumber(body['lineNumber']),
    columnNumber: asNumber(body['column-number']) ?? asNumber(body['columnNumber']),
    hadSample: sample !== null,
  }

  // A report with neither a directive nor a blocked URI carries no information.
  if (violation.effectiveDirective === null && violation.blockedUri === null) return null
  return violation
}

/** Pull the violation bodies out of whichever envelope arrived. */
const extract = (payload: unknown): readonly Violation[] => {
  if (Array.isArray(payload)) {
    return payload
      .map((entry) => {
        if (typeof entry !== 'object' || entry === null) return null
        const report = entry as { type?: unknown; body?: unknown }
        if (report.type !== undefined && report.type !== 'csp-violation') return null
        return normalise(report.body ?? entry)
      })
      .filter((violation): violation is Violation => violation !== null)
  }

  if (typeof payload === 'object' && payload !== null) {
    const wrapper = payload as { 'csp-report'?: unknown }
    const violation = normalise(wrapper['csp-report'] ?? payload)
    return violation === null ? [] : [violation]
  }

  return []
}

/**
 * True the first time this (directive, blocked-uri) pair is seen in the window.
 *
 * Fails open — an unreachable Redis returns true and the line is logged. A duplicate
 * log line costs disk; a dropped one costs the reason the endpoint exists.
 */
const isFirstInWindow = async (violation: Violation): Promise<boolean> => {
  const fingerprint = `${violation.effectiveDirective ?? '-'}|${violation.blockedUri ?? '-'}`
  try {
    const count = await redis.incr(key(KEY_SPACE.csp, fingerprint))
    if (count === 1) await redis.expire(key(KEY_SPACE.csp, fingerprint), DEDUP_WINDOW_SECONDS)
    return count === 1
  } catch {
    return true
  }
}

/**
 * Content types browsers actually send. An unrecognised one is still parsed: some
 * proxies rewrite the header, and a report is worth more than a strict check here.
 */
const REPORT_CONTENT_TYPES = [
  'application/csp-report',
  'application/reports+json',
  'application/json',
] as const

export const POST = route<unknown, Response>(async (request, _params, { requestId }) => {
  const noContent = new Response(null, {
    status: 204,
    headers: { 'cache-control': 'no-store', 'x-request-id': requestId },
  })

  const limit = await checkRateLimit({
    bucket: RATE_BUCKET.cspReport,
    identity: clientIdentity(request),
    limit: REPORT_LIMIT_PER_WINDOW,
  })
  if (!limit.allowed) return noContent

  const declared = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''
  const recognised = REPORT_CONTENT_TYPES.some((type) => type === declared)

  const declaredLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) return noContent

  let text: string
  try {
    text = await request.text()
  } catch {
    return noContent
  }
  if (text.length === 0 || text.length > MAX_BODY_BYTES) return noContent

  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    log.debug('csp report was not json', { contentType: recognised ? declared : 'unrecognised' })
    return noContent
  }

  const violations = extract(payload)
  if (violations.length === 0) return noContent

  for (const violation of violations) {
    if (!(await isFirstInWindow(violation))) continue
    /**
     * `warn`, not `error`. In report-only mode a violation is expected output from a
     * policy that has not been tuned yet, and paging someone for it would teach them
     * to ignore the channel.
     */
    log.warn('csp violation', {
      directive: violation.effectiveDirective,
      blockedUri: violation.blockedUri,
      documentUri: violation.documentUri,
      sourceFile: violation.sourceFile,
      line: violation.lineNumber,
      column: violation.columnNumber,
      disposition: violation.disposition,
      hadSample: violation.hadSample,
    })
  }

  return noContent
})

/**
 * A GET here is a person or a scanner checking whether the path exists. 405 with an
 * `Allow` header is the honest answer and costs nothing.
 */
export const GET = (): Response =>
  new Response(null, { status: 405, headers: { allow: 'POST', 'cache-control': 'no-store' } })
