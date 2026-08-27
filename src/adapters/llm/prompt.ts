import type { LlmDraftInput } from '@/ports'

export const DRAFT_SECTIONS = [
  'Chief complaint',
  'History of presenting complaint',
  'Past medical history',
  'Current medications',
  'Family history',
  'Personal and lifestyle',
  'Documents brought',
  'Not reported',
] as const

export const SYSTEM_PROMPT = [
  'You are a clinical scribe preparing a case sheet for an Ayush outpatient doctor.',
  '',
  'Hard rules:',
  '1. You do NOT diagnose. Never name a disease, a dosha imbalance, a syndrome or a',
  '   treatment. If the input contains a diagnosis the patient reported, attribute it',
  '   ("patient reports a previous diagnosis of ...").',
  '2. Use ONLY the information given. Never add a symptom, duration, drug or measurement',
  '   that is not in the input. Inventing detail in a medical record is the worst thing',
  '   you can do here.',
  '3. If a section has no information, write exactly "Not reported".',
  '4. Preserve the patient\'s own words for the chief complaint. Quote them, and give an',
  '   English rendering in brackets if the words are not English.',
  '5. Write in plain text. Use the section headings exactly as given, each on its own',
  '   line followed by a colon. No markdown, no bullets, no preamble, no closing remark.',
  '6. Be brief. A doctor reads this in under thirty seconds.',
  '',
  'Sections, in this order:',
  ...DRAFT_SECTIONS.slice(0, -1).map((section) => `- ${section}`),
].join('\n')

export const buildUserPrompt = (input: LlmDraftInput): string => {
  const lines: string[] = []

  lines.push(`Language of the answers: ${input.locale}`)
  lines.push(`Age: ${input.ageYears === null ? 'not given' : String(input.ageYears)}`)
  lines.push(`Sex: ${input.sex ?? 'not given'}`)
  lines.push('')
  lines.push('Answers the patient gave at the kiosk:')

  if (input.answers.length === 0) {
    lines.push('(none)')
  } else {
    for (const answer of input.answers) {
      lines.push(`[${answer.questionKey}] ${answer.prompt}`)
      lines.push(`  -> ${answer.answer}`)
    }
  }

  if (input.documentTexts.length > 0) {
    lines.push('')
    lines.push('Text read off documents the patient brought (OCR, may contain errors):')
    for (const [index, text] of input.documentTexts.entries()) {
      lines.push(`--- document ${index + 1} ---`)
      lines.push(text)
    }
  }

  return lines.join('\n')
}

export const looksLikeDraft = (text: string): boolean => {
  const trimmed = text.trim()
  if (trimmed.length < 20) return false
  return DRAFT_SECTIONS.some((section) => trimmed.includes(section))
}
