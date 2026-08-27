/**
 * `POST /api/summary` — the patient has finished; draft the summary.
 * `GET  /api/summary` — has the draft landed?
 *
 * Requires `ai_summary` consent. Without it the interview is still worth everything it
 * cost: the doctor reads the structured answers directly, which is the same information
 * in a less convenient form. That is why declining this scope does not block finishing.
 *
 * ── Required questions gate the finish, red flags do not ─────────────────────
 * `canFinish` is false while a required question is unanswered, and this route refuses
 * with the list of keys so the kiosk can walk the patient back to them. An urgent red flag
 * does NOT block: a patient who has been told to see the desk may still complete their
 * history while they wait, and the doctor wants that history.
 *
 * ── The response is 202 and the kiosk polls ──────────────────────────────────
 * Drafting is a queued job. A local model on hospital hardware takes seconds to tens of
 * seconds, which is fine for a waiting room and fatal for an HTTP request. `GET` returns
 * the status, and the drafted text is NOT returned to the kiosk at all — the summary is
 * written for a clinician and putting it on a patient-facing screen would be the system
 * telling somebody about their own case, which is the doctor's job.
 */

import { accepted, ok, route } from '@/lib/api'
import { conflict, consentRequired } from '@/lib/errors'
import { resolveLanguage } from '@/lib/i18n/languages'
import { clientIdentity, enforceRateLimit, RATE_BUCKET } from '@/lib/rate-limit'
import { requireKiosk } from '@/lib/session'
import { QUEUE_NAME, enqueue } from '@/lib/queue'

import { CONSENT_SCOPE, INTAKE_STATUS, SUMMARY_STATUS } from '@/db/schema'
import { hasConsent } from '@/features/consent'
import { advanceStatus, requireWritableIntake } from '@/features/intake/repository'
import { canFinish, missingRequired } from '@/features/interview/engine'
import { load } from '@/features/interview/state'
import { beginDraft, findSummary } from '@/features/summary/repository'

export const dynamic = 'force-dynamic'

export const GET = route<unknown, Response>(async (request, _params, { requestId }) => {
  const { session } = await requireKiosk(request)
  const summary = await findSummary(session.intakeId)
  if (summary === null) {
    return ok({ status: null, ready: false }, requestId)
  }
  return ok(
    {
      status: summary.status,
      ready:
        summary.status === SUMMARY_STATUS.drafted ||
        summary.status === SUMMARY_STATUS.edited ||
        summary.status === SUMMARY_STATUS.accepted,
      /**
       * Provenance, on the patient's screen. `ollama` with `leftPremises: false` is the
       * sentence the consent notice promised, shown back to them as a fact about their own
       * record rather than a claim in a policy.
       */
      llmAdapter: summary.llmAdapter,
      leftPremises: summary.leftPremises,
      draftDurationMs: summary.draftDurationMs,
    },
    requestId,
  )
})

export const POST = route<unknown, Response>(async (request, _params, { requestId }) => {
  await enforceRateLimit({ bucket: RATE_BUCKET.summary, identity: clientIdentity(request) })
  const { session } = await requireKiosk(request)
  await requireWritableIntake(session.intakeId)

  const locale = resolveLanguage(session.locale)
  const loaded = await load(session.intakeId, locale)

  if (!canFinish(loaded.context)) {
    throw conflict({
      message: 'a few required questions are still unanswered',
      expose: true,
      details: { missingRequired: missingRequired(loaded.context).join(',') },
    })
  }

  if (!(await hasConsent(session.intakeId, CONSENT_SCOPE.aiSummary))) {
    /**
     * Not an error the patient should be nagged about, but it is a refusal and it is
     * reported as one. The kiosk shows the finish screen either way and tells them the
     * doctor will read their answers directly.
     */
    await advanceStatus(session.intakeId, INTAKE_STATUS.ready)
    throw consentRequired({
      message: 'consent for the AI summary has not been granted',
      expose: true,
      details: { scope: CONSENT_SCOPE.aiSummary },
    })
  }

  const started = await beginDraft(session.intakeId)
  if (started) {
    await advanceStatus(session.intakeId, INTAKE_STATUS.drafting)
    await enqueue(QUEUE_NAME.summary, { intakeId: session.intakeId, locale })
  }

  const summary = await findSummary(session.intakeId)
  return accepted(
    { status: summary?.status ?? SUMMARY_STATUS.drafting, queued: started },
    requestId,
  )
})
