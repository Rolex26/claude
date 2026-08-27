/**
 * The offline LLM adapter.
 *
 * It is deterministic string assembly, not a model. Every line it emits is a line
 * the patient gave it, grouped under the same headings the real prompt asks for.
 * That makes it useful for a demo without a GPU and for tests, and it means the
 * failure mode of the mock is an ugly summary rather than an invented symptom.
 *
 * `provenance.adapter` is `mock`, so a summary drafted this way is labelled as
 * such everywhere it is shown. Nothing here should ever read as a model output.
 */

import type { AnswerForDraft, LlmDraftInput, LlmDraftOutput, LlmPort, PortHealth } from '@/ports'
import { healthy } from '@/ports'

import { DRAFT_SECTIONS } from './prompt'

const NAME = 'mock'

const NOT_REPORTED = 'Not reported'

type DraftSection = (typeof DRAFT_SECTIONS)[number]

const SECTION_FOR_PREFIX: Readonly<Record<string, DraftSection>> = {
  presenting: 'Chief complaint',
  hpc: 'History of presenting complaint',
  screening: 'History of presenting complaint',
  closing: 'History of presenting complaint',
  past: 'Past medical history',
  medication: 'Current medications',
  family: 'Family history',
  personal: 'Personal and lifestyle',
  vitals: 'Personal and lifestyle',
}

const sectionFor = (questionKey: string): DraftSection => {
  const prefix = questionKey.split('.')[0] ?? ''
  return SECTION_FOR_PREFIX[prefix] ?? 'History of presenting complaint'
}

const shortLabel = (prompt: string): string => {
  const trimmed = prompt.trim().replace(/[?.:]+$/, '')
  return trimmed.length === 0 ? 'Answer' : trimmed
}

const buildDraft = (input: LlmDraftInput): string => {
  const grouped = new Map<DraftSection, string[]>()
  for (const section of DRAFT_SECTIONS) grouped.set(section, [])

  const push = (section: DraftSection, line: string): void => {
    grouped.get(section)?.push(line)
  }

  const usable: AnswerForDraft[] = input.answers.filter(
    (answer) => answer.answer.trim().length > 0,
  )

  const main = usable.find((answer) => answer.questionKey === 'presenting.main')
  if (main) push('Chief complaint', `Patient's own words: "${main.answer.trim()}"`)

  for (const answer of usable) {
    if (answer.questionKey === 'presenting.main') continue
    push(sectionFor(answer.questionKey), `${shortLabel(answer.prompt)}: ${answer.answer.trim()}`)
  }

  for (const [index, text] of input.documentTexts.entries()) {
    const condensed = text.trim().replace(/\s+/g, ' ')
    if (condensed.length === 0) continue
    push(
      'Documents brought',
      `Document ${index + 1} (read by OCR, unverified): ${condensed.slice(0, 400)}`,
    )
  }

  const header = [
    `Age: ${input.ageYears === null ? NOT_REPORTED : String(input.ageYears)}`,
    `Sex: ${input.sex ?? NOT_REPORTED}`,
    `Interview language: ${input.locale}`,
  ].join(' | ')

  const body: string[] = [header, '']
  const empty: DraftSection[] = []

  for (const section of DRAFT_SECTIONS) {
    if (section === 'Not reported') continue
    const lines = grouped.get(section) ?? []
    if (lines.length === 0) {
      empty.push(section)
      continue
    }
    body.push(`${section}:`)
    for (const line of lines) body.push(`  ${line}`)
    body.push('')
  }

  body.push('Not reported:')
  body.push(empty.length === 0 ? '  (nothing omitted)' : `  ${empty.join('; ')}`)

  return body.join('\n')
}

export const mockLlm: LlmPort = {
  name: NAME,
  leftPremises: false,

  async draftSummary(input: LlmDraftInput): Promise<LlmDraftOutput> {
    const startedAt = performance.now()
    const text = buildDraft(input)
    return {
      text,
      provenance: { adapter: NAME, modelId: null, leftPremises: false },
      durationMs: Math.round(performance.now() - startedAt),
    }
  },

  async health(): Promise<PortHealth> {
    return healthy(NAME, 0, 'deterministic assembler; no model, no network')
  },
}

export const __buildMockDraftForTests = buildDraft
