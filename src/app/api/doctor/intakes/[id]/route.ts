/**
 * `GET /api/doctor/intakes/[id]` — one patient's chart.
 *
 * ── This read is the audited one ─────────────────────────────────────────────
 * `intake.viewed` is recorded here, with the staff id, and it is the only place that
 * happens. Every other doctor-side route acts on a chart already open; this is the moment
 * a clinician looks at a named person's history, and §2 requires that moment be on the
 * record. The audit row carries the intake reference and the staff id and nothing about
 * the content.
 *
 * ── Reading does not claim ───────────────────────────────────────────────────
 * Opening a chart does NOT assign it. A doctor covering a colleague's list, a registrar
 * checking a red flag, an admin verifying an erasure request — all of them read without
 * taking ownership. Claiming is a separate deliberate POST, because an assignment that
 * happens as a side effect of curiosity is an assignment nobody trusts.
 *
 * ── `?locale=` renders prompts, never the patient's words ────────────────────
 * The query parameter chooses the language the QUESTIONS and option labels come back in,
 * so a Marathi-speaking doctor and a Tamil-speaking patient meet in the middle. Free text
 * is returned in the patient's own script untranslated, and `patientLocale` on the response
 * says which script that is. `features/doctor/chart.ts` explains why translating it would
 * be putting a model's words in a patient's mouth.
 */

import { ok, parseQuery, route } from '@/lib/api'
import { AUDIT_ACTION, recordStaff } from '@/lib/audit'
import { isShippedLanguage } from '@/lib/i18n/languages'
import { clientIdentity, enforceRateLimit, RATE_BUCKET } from '@/lib/rate-limit'
import { requireStaff } from '@/lib/session'
import { z } from 'zod'

import { readChart, urgency } from '@/features/doctor/chart'

export const dynamic = 'force-dynamic'

type IntakeParams = { readonly params: Promise<{ readonly id: string }> }

/**
 * Defined here rather than in `validation/schemas.ts` because it is one optional display
 * preference on one route, and an unrecognised value falls back to English rather than
 * failing: a stale bookmark carrying `?locale=fr` should show the doctor a chart, not an
 * error about a language nobody promised.
 */
const chartQuerySchema = z
  .object({
    locale: z
      .string()
      .optional()
      .transform((value) => (isShippedLanguage(value) ? value : 'en')),
  })
  .strict()

export const GET = route<IntakeParams, Response>(async (request, { params }, { requestId }) => {
  const { session } = await requireStaff(request)
  await enforceRateLimit({ bucket: RATE_BUCKET.api, identity: clientIdentity(request) })

  const { id } = await params
  const query = parseQuery(request, chartQuerySchema)
  const chart = await readChart(id, { locale: query.locale })

  /**
   * Audited AFTER the read succeeds. Auditing first would record a view of an erased or
   * non-existent intake as though a doctor had seen something, and an audit log that
   * cannot be trusted about what was actually shown is worse than none.
   */
  await recordStaff(AUDIT_ACTION.intakeViewed, session.staffId, requestId, {
    intakeRef: id,
    details: {
      answers: chart.answers.length,
      documents: chart.documents.length,
      redFlags: chart.redFlags.length,
      status: chart.status,
    },
  })

  return ok(
    {
      intakeId: chart.intakeId,
      accessCode: chart.accessCode,
      status: chart.status,
      patientLocale: chart.patientLocale,
      renderedLocale: chart.renderedLocale,
      kioskId: chart.kioskId,
      assignedStaffId: chart.assignedStaffId,
      mine: chart.assignedStaffId === session.staffId,
      createdAtIso: chart.createdAt.toISOString(),
      acceptedAtIso: chart.acceptedAt?.toISOString() ?? null,
      urgency: urgency(chart),
      patient: chart.patient,
      progress: chart.progress,
      answers: chart.answers,
      redFlags: chart.redFlags,
      documents: chart.documents,
      summary: chart.summary,
      suggestions: chart.suggestions,
      acceptedCodes: chart.accepted,
      consent: chart.consent,
      unlinkedAudio: chart.unlinkedAudio,
      strandedAnswerKeys: chart.strandedAnswerKeys,
      /**
       * The residency block travels with the chart so the console footer can state, on the
       * page where a clinician is reading patient data, which ports send data off site.
       * §7's provenance requirement is not satisfied by a settings screen nobody opens.
       */
      residency: chart.residency,
    },
    requestId,
  )
})
