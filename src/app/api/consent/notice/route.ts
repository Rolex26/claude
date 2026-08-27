/**
 * `GET /api/consent/notice` — the words the patient is about to agree to.
 *
 * Returns the rendered notice for the session's language along with its SHA-256. The
 * kiosk displays the text and sends the hash back with the decisions, and
 * `recordDecisions` refuses a mismatch — so this endpoint is one half of a check, not a
 * content feed.
 *
 * ── Why it needs a session ───────────────────────────────────────────────────
 * The notice itself is public text, but the locale comes from the kiosk session, which
 * means the patient reads the notice in the language they chose without a query
 * parameter that a stale link could pin to the wrong one. A `?locale=` would also make
 * the hash depend on user input, which is the opposite of what a proof should do.
 *
 * ── `fullyOnPremise` is reported, not assumed ────────────────────────────────
 * The payload carries it so the kiosk can show the residency line and so a demo cannot
 * quietly claim on-premise processing while configured against a cloud adapter. It is
 * the same value that goes into the hash.
 */

import { ok, route } from '@/lib/api'
import { resolveLanguage } from '@/lib/i18n/languages'
import { requireKiosk } from '@/lib/session'
import { renderNotice } from '@/features/consent'

export const dynamic = 'force-dynamic'

export const GET = route<unknown, Response>(async (request, _params, { requestId }) => {
  const { session } = await requireKiosk(request)
  const notice = await renderNotice(resolveLanguage(session.locale))
  return ok(notice, requestId)
})
