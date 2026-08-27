/**
 * `GET /api/codes/search?q=…` — terminology lookup for the console's code box.
 *
 * ── Staff only, and not because the codes are secret ─────────────────────────
 * NAMASTE and ICD-11 terms are public. The session requirement is here because this route
 * is a search interface backed by an adapter that may be a remote terminology server, and
 * an unauthenticated one is a free proxy to it. Not under `/api/doctor/` because it is not
 * scoped to an intake and an admin reviewing a seed file has the same need.
 *
 * ── What it can and cannot find ──────────────────────────────────────────────
 * The default adapter is a lexical match against a hand-curated seed file, because §9 is
 * explicit that NAMASTE has no public bulk download and no official machine-readable
 * mapping. So a term that is not in the seed does not come back. An empty result means "not
 * in this deployment's terminology", never "no such term", and the console's answer to one
 * is the add-a-code-by-hand route rather than a retry.
 *
 * ── `mappedTo` travels with every match ──────────────────────────────────────
 * A NAMASTE match carries its ICD-11 pair when the seed has one, so the doctor sees the
 * dual coding BEFORE deciding rather than discovering it after. A match with an empty
 * `mappedTo` is a real gap and is shown as one.
 */

import { ok, parseQuery, route } from '@/lib/api'
import { clientIdentity, enforceRateLimit, RATE_BUCKET } from '@/lib/rate-limit'
import { requireStaff } from '@/lib/session'
import { codeSearchSchema } from '@/lib/validation/schemas'

import { search } from '@/features/codes'

export const dynamic = 'force-dynamic'

export const GET = route<unknown, Response>(async (request, _params, { requestId }) => {
  await requireStaff(request)
  await enforceRateLimit({ bucket: RATE_BUCKET.api, identity: clientIdentity(request) })

  const query = parseQuery(request, codeSearchSchema)
  const matches = await search(query.q, query.limit)

  return ok(
    {
      query: query.q,
      matches: matches.map((match) => ({
        system: match.system,
        code: match.code,
        display: match.display,
        confidence: match.confidence,
        mappedTo: match.mappedTo,
      })),
      /**
       * True when the result set is exactly the limit, so the console can offer "narrow
       * your search" instead of implying these are all the matches there are.
       */
      truncated: matches.length === query.limit,
    },
    requestId,
  )
})
