/**
 * Drafting the summary — the one place a model reads a whole patient record.
 *
 * ── The intake reaches the doctor's queue whatever happens here ───────────────
 * `ready` is set on success, on a consent withdrawal, and on failure. That is the most
 * important line in this file. A patient who answered forty questions is waiting to be
 * seen, and a model that timed out is not a reason to leave them invisible to the
 * console. The doctor gets the structured answers either way; the draft was always the
 * convenience, not the record.
 *
 * ── Consent is re-checked here ───────────────────────────────────────────────
 * `POST /api/summary` refused without `ai_summary`. A queued job can outlive that
 * grant, so it is checked again immediately before the record is handed to a model.
 * This is the check that has to hold: after this point the answers are in a model's
 * input, and no later deletion can un-send them.
 *
 * ── Provenance is written from the port, per record ───────────────────────────
 * `adapter`, `modelId` and `leftPremises` come from the output rather than from `env`,
 * so a hospital that switches adapters next month cannot make this record misreport
 * what happened to it. `leftPremises: true` on a MediKiosk deployment means somebody
 * chose the Anthropic adapter deliberately, and the doctor's console shows it.
 *
 * [CHECK] before demo: watch the wall-clock on a real Ollama box with a full forty
 * answer record. `DEFAULT_JOB_OPTIONS` allows three attempts with exponential backoff,
 * so a model that is merely slow rather than broken will be retried into a queue
 * backlog. If the p95 is over a minute, the fix is a per-job timeout here, not more
 * attempts.
 */

import { llm } from '@/adapters/registry'
import { CONSENT_SCOPE, INTAKE_STATUS } from '@/db/schema'
import { hasConsent } from '@/features/consent'
import { advanceStatus } from '@/features/intake/repository'
import { buildDraftInput, markDraftFailed, saveDraft } from '@/features/summary/repository'
import { AUDIT_ACTION, recordWorker } from '@/lib/audit'
import { resolveLanguage } from '@/lib/i18n/languages'
import { logger } from '@/lib/logger'
import type { SummaryJob } from '@/lib/queue'

const log = logger.child({ module: 'worker.summary' })

export type SummaryHandlerResult = {
  readonly drafted: boolean
  readonly reason?: string
}

/**
 * Move the intake into the queue, swallowing a conflict.
 *
 * `advanceStatus` throws on a backwards move, and by the time this runs the doctor may
 * already have accepted a draft from an earlier attempt. That is not an error worth
 * failing a job over — the intake is further along than `ready`, which is the outcome
 * this call wanted.
 */
const makeReady = async (intakeId: string): Promise<void> => {
  try {
    await advanceStatus(intakeId, INTAKE_STATUS.ready)
  } catch (error) {
    log.warn('intake was already past ready', {
      intakeId,
      err: error instanceof Error ? error.message : 'unknown',
    })
  }
}

export const handleSummary = async (job: SummaryJob): Promise<SummaryHandlerResult> => {
  const { intakeId } = job

  if (!(await hasConsent(intakeId, CONSENT_SCOPE.aiSummary))) {
    await markDraftFailed(intakeId, null)
    await makeReady(intakeId)
    log.warn('AI summary consent withdrawn before drafting', { intakeId })
    return { drafted: false, reason: 'consent-withdrawn' }
  }

  const port = await llm()

  try {
    const input = await buildDraftInput(intakeId, resolveLanguage(job.locale))

    if (input.answers.length === 0) {
      /**
       * Nothing to summarise. Recorded as a failure rather than drafted-from-nothing,
       * because a model given an empty record will still produce fluent paragraphs and
       * those paragraphs would be the system inventing a history.
       */
      await markDraftFailed(intakeId, port.name)
      await makeReady(intakeId)
      log.warn('no answers to summarise', { intakeId })
      return { drafted: false, reason: 'no-answers' }
    }

    const output = await port.draftSummary(input)

    await saveDraft(intakeId, {
      text: output.text,
      adapter: output.provenance.adapter,
      model: output.provenance.modelId,
      leftPremises: output.provenance.leftPremises,
      durationMs: output.durationMs,
    })

    await makeReady(intakeId)

    /**
     * Audited with the adapter and the egress answer, never the text. The audit table
     * is retained past erasure, so a single line of drafted summary in `details` would
     * outlive the patient data it came from — which is the exact failure `sanitiseDetails`
     * cannot protect against, because a sentence is short.
     */
    await recordWorker(AUDIT_ACTION.summaryDrafted, intakeId, {
      details: {
        adapter: output.provenance.adapter,
        leftPremises: output.provenance.leftPremises,
        durationMs: output.durationMs,
        answers: input.answers.length,
        documents: input.documentTexts.length,
      },
    })

    log.info('summary drafted', {
      intakeId,
      adapter: output.provenance.adapter,
      modelId: output.provenance.modelId,
      leftPremises: output.provenance.leftPremises,
      durationMs: output.durationMs,
      answers: input.answers.length,
      characters: output.text.length,
    })
    return { drafted: true }
  } catch (error) {
    await markDraftFailed(intakeId, port.name)
    await makeReady(intakeId)
    log.error('drafting failed', {
      intakeId,
      adapter: port.name,
      err: error instanceof Error ? error.message : 'unknown',
    })
    throw error
  }
}
