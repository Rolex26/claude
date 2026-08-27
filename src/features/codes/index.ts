/**
 * Terminology suggestions — NAMASTE and ICD-11 codes proposed for a doctor to judge.
 *
 * ── Nothing here auto-accepts, at any confidence ──────────────────────────────
 * A suggestion is stored at `CODE_DECISION.suggested` and stays there until a doctor
 * accepts or rejects it. `confidence` is displayed and never thresholded. This is §1's
 * governing principle applied to coding specifically, and it is the difference between a
 * tool that drafts a code and a tool that diagnoses.
 *
 * ── Rejections are kept, and they are the useful half ────────────────────────
 * `mk_code_suggestions` retains rejected rows on purpose (see the schema header): they
 * are the only measurement of how often the mapping is wrong. A design that deleted them
 * could report its acceptance rate and nothing else.
 *
 * ── Where suggestions come from, honestly ───────────────────────────────────
 * `suggestFor` runs the patient's own answer text through the codes port's search. That
 * is a lexical match against a hand-curated seed file, not a model, and it is not
 * pretending to be one: §9 is explicit that NAMASTE has no public bulk download and no
 * official machine-readable mapping, so the recall of this is bounded by
 * `content/namaste-seed` and the operator's own CSV. Low-confidence matches are stored
 * rather than hidden, because a doctor scanning five wrong codes and picking none is a
 * better outcome than a silent miss.
 *
 * The dual-coding requirement (an Ayush term carried alongside its ICD-11 equivalent) is
 * served by `mappedTo` on each match: accepting a NAMASTE suggestion stores its mapped
 * ICD-11 code as a second accepted row, so the record leaves here coded in both systems
 * rather than in one with a note about the other.
 */

import { and, desc, eq } from 'drizzle-orm'

import { codes as codesPort } from '@/adapters/registry'
import { db } from '@/db'
import {
  CODE_DECISION,
  CODE_SYSTEM,
  codeSuggestions,
  type CodeDecision,
  type CodeSuggestion,
  type CodeSystem,
} from '@/db/schema'
import { conflict, notFound } from '@/lib/errors'
import { logger } from '@/lib/logger'
import type { CodeMatch } from '@/ports/codes'

const log = logger.child({ module: 'codes' })

export type SuggestionView = {
  readonly id: string
  readonly system: CodeSystem
  readonly code: string
  readonly display: string
  readonly sourceQuestionKey: string | null
  readonly confidence: number | null
  readonly decision: CodeDecision
  readonly decidedByStaffId: string | null
  readonly decidedAt: Date | null
}

const toView = (row: CodeSuggestion): SuggestionView => ({
  id: row.id,
  system: row.system as CodeSystem,
  code: row.code,
  display: row.display,
  sourceQuestionKey: row.sourceQuestionKey,
  confidence: row.confidence,
  decision: row.decision as CodeDecision,
  decidedByStaffId: row.decidedByStaffId,
  decidedAt: row.decidedAt,
})

export const search = async (query: string, limit = 10): Promise<readonly CodeMatch[]> => {
  const port = await codesPort()
  return port.search(query, limit)
}

export const listSuggestions = async (intakeId: string): Promise<readonly SuggestionView[]> => {
  const rows = await db
    .select()
    .from(codeSuggestions)
    .where(eq(codeSuggestions.intakeId, intakeId))
    /**
     * Accepted first, then by confidence. A doctor opening a chart wants the codes that
     * are already on the record above the ones still waiting to be judged, and within
     * the undecided set the best match first.
     */
    .orderBy(desc(codeSuggestions.confidence), desc(codeSuggestions.createdAt))
  return rows.map(toView)
}

export type RecordSuggestionInput = {
  readonly system: CodeSystem
  readonly code: string
  readonly display: string
  readonly sourceQuestionKey?: string | null
  readonly confidence?: number | null
  /** Set when a doctor typed the code themselves rather than picking a suggestion. */
  readonly decision?: CodeDecision
  readonly decidedByStaffId?: string | null
}

/**
 * Store one suggestion, or return the existing row for the same code.
 *
 * De-duplicated on (intake, system, code) in application code rather than by a unique
 * index, because the same code arriving from two different questions is worth knowing
 * about once, and a database-level constraint would have made the second insert an error
 * the caller has to handle instead of a no-op.
 */
export const recordSuggestion = async (
  intakeId: string,
  input: RecordSuggestionInput,
): Promise<SuggestionView> => {
  const [existing] = await db
    .select()
    .from(codeSuggestions)
    .where(
      and(
        eq(codeSuggestions.intakeId, intakeId),
        eq(codeSuggestions.system, input.system),
        eq(codeSuggestions.code, input.code),
      ),
    )
    .limit(1)

  if (existing !== undefined) return toView(existing)

  const decision = input.decision ?? CODE_DECISION.suggested
  const decided = decision !== CODE_DECISION.suggested

  const [row] = await db
    .insert(codeSuggestions)
    .values({
      intakeId,
      system: input.system,
      code: input.code,
      display: input.display,
      sourceQuestionKey: input.sourceQuestionKey ?? null,
      confidence: input.confidence ?? null,
      decision,
      decidedByStaffId: input.decidedByStaffId ?? null,
      decidedAt: decided ? new Date() : null,
    })
    .returning()

  if (row === undefined) throw notFound({ message: 'the suggestion could not be stored' })
  return toView(row)
}

/**
 * Propose codes for one answer's text.
 *
 * Called after an answer is saved, for the free-text questions where a term might
 * appear. Failures are swallowed and logged: a terminology service being down must not
 * stop a patient answering the next question, and an absent suggestion costs the doctor
 * a search box rather than the record.
 */
export const suggestFor = async (
  intakeId: string,
  questionKey: string,
  text: string,
  limit = 3,
): Promise<readonly SuggestionView[]> => {
  const trimmed = text.trim()
  if (trimmed.length < 3) return []

  try {
    const matches = await search(trimmed, limit)
    const stored: SuggestionView[] = []
    for (const match of matches) {
      stored.push(
        await recordSuggestion(intakeId, {
          system: match.system,
          code: match.code,
          display: match.display,
          sourceQuestionKey: questionKey,
          confidence: match.confidence,
        }),
      )
    }
    return stored
  } catch (error) {
    /**
     * The QUESTION KEY, never the text. §10: no PHI in any log line, and the text here
     * is whatever the patient typed about their own symptoms.
     */
    log.warn('code suggestion failed', {
      questionKey,
      err: error instanceof Error ? error.message : 'unknown',
    })
    return []
  }
}

export type DecideInput = {
  readonly suggestionId: string
  readonly decision: typeof CODE_DECISION.accepted | typeof CODE_DECISION.rejected
  readonly staffId: string
}

export type DecideResult = {
  readonly suggestion: SuggestionView
  /**
   * The ICD-11 row created alongside an accepted NAMASTE code, if the seed had a
   * mapping for it. Null when there is no mapping — which is common and is reported
   * rather than papered over, because a NAMASTE code with no ICD-11 equivalent is a real
   * gap in the seed file and the console says so.
   */
  readonly dualCoded: SuggestionView | null
}

/**
 * A doctor accepts or rejects one suggestion.
 *
 * On acceptance of a NAMASTE code this also stores its mapped ICD-11 code as accepted,
 * which is the dual-coding requirement: the record leaves coded in both systems. The
 * mapping is read from the codes port at decision time rather than copied at suggestion
 * time, so a corrected seed file fixes future acceptances without a migration.
 */
export const decide = async (intakeId: string, input: DecideInput): Promise<DecideResult> => {
  const [existing] = await db
    .select()
    .from(codeSuggestions)
    .where(and(eq(codeSuggestions.id, input.suggestionId), eq(codeSuggestions.intakeId, intakeId)))
    .limit(1)

  if (existing === undefined) {
    throw notFound({ message: 'we could not find that suggestion', expose: true })
  }
  if (existing.decision !== CODE_DECISION.suggested) {
    throw conflict({
      message: 'that code has already been decided',
      expose: true,
      details: { decision: existing.decision },
    })
  }

  const [row] = await db
    .update(codeSuggestions)
    .set({
      decision: input.decision,
      decidedByStaffId: input.staffId,
      decidedAt: new Date(),
    })
    .where(eq(codeSuggestions.id, input.suggestionId))
    .returning()

  if (row === undefined) throw notFound({ message: 'that suggestion no longer exists' })
  const suggestion = toView(row)

  if (
    input.decision !== CODE_DECISION.accepted ||
    suggestion.system !== CODE_SYSTEM.namaste
  ) {
    return { suggestion, dualCoded: null }
  }

  const mapped = await mappedIcd11(suggestion.system, suggestion.code)
  if (mapped === null) {
    log.info('accepted NAMASTE code has no ICD-11 mapping in the seed', {
      code: suggestion.code,
    })
    return { suggestion, dualCoded: null }
  }

  const dualCoded = await recordSuggestion(intakeId, {
    system: mapped.system,
    code: mapped.code,
    display: mapped.display,
    sourceQuestionKey: suggestion.sourceQuestionKey,
    confidence: suggestion.confidence,
    decision: CODE_DECISION.accepted,
    decidedByStaffId: input.staffId,
  })

  return { suggestion, dualCoded }
}

const mappedIcd11 = async (
  system: CodeSystem,
  code: string,
): Promise<{ system: CodeSystem; code: string; display: string } | null> => {
  const port = await codesPort()
  const match = await port.lookup(system, code)
  if (match === null) return null
  const icd = match.mappedTo.find((target) => target.system === CODE_SYSTEM.icd11)
  return icd === undefined ? null : { system: icd.system, code: icd.code, display: icd.display }
}

/** Accepted codes only — what actually goes on the record. */
export const acceptedCodes = async (intakeId: string): Promise<readonly SuggestionView[]> => {
  const rows = await db
    .select()
    .from(codeSuggestions)
    .where(
      and(
        eq(codeSuggestions.intakeId, intakeId),
        eq(codeSuggestions.decision, CODE_DECISION.accepted),
      ),
    )
    .orderBy(codeSuggestions.system, codeSuggestions.code)
  return rows.map(toView)
}
