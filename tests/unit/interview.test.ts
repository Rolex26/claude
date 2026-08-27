import { describe, expect, it } from 'vitest'

import { BODY_REGIONS } from '@/content/body-regions'
import { ASHTAVIDHA, ASHTAVIDHA_KIOSK_COLLECTED } from '@/features/interview/ashtavidha'
import { CLINICIAN_ONLY, DASHAVIDHA, KIOSK_COLLECTED } from '@/features/interview/dashavidha'
import {
  canFinish,
  contextFrom,
  isVisible,
  missingRequired,
  nextQuestion,
  progress,
  sectionProgress,
  stranded,
  type AnswerValue,
} from '@/features/interview/engine'
import { NIDANA } from '@/features/interview/nidana'
import {
  QUESTIONS,
  QUESTION_BY_KEY,
  SECTIONS,
  SECTION_ORDER,
  helpFor,
  optionLabel,
  promptFor,
  requireQuestion,
  sectionTitle,
} from '@/features/interview/ontology'
import { RULES, evaluate, highestSeverity } from '@/features/interview/red-flags'
import { SOCRATES, SOCRATES_LETTERS } from '@/features/interview/socrates'
import { SHIPPED_LANGUAGE_CODES } from '@/lib/i18n/languages'
import { optionId, questionKey } from '@/lib/validation/primitives'

const answer = (questionKey: string, value: Partial<AnswerValue> = {}): AnswerValue => ({
  questionKey,
  text: null,
  codes: [],
  number: null,
  inputMode: 'tap',
  confirmedByPatient: false,
  ...value,
})

const choose = (questionKey: string, ...codes: string[]): AnswerValue =>
  answer(questionKey, { codes })

const say = (questionKey: string, text: string): AnswerValue =>
  answer(questionKey, { text, inputMode: 'voice' })

describe('ontology', () => {
  it('loads without tripping an invariant', () => {
    expect(QUESTIONS.length).toBeGreaterThan(0)
    expect(QUESTION_BY_KEY.size).toBe(QUESTIONS.length)
  })

  it('gives every question a prompt in every shipped language', () => {
    for (const question of QUESTIONS) {
      for (const code of SHIPPED_LANGUAGE_CODES) {
        expect(promptFor(question, code).trim(), `${question.key} in ${code}`).not.toBe('')
      }
    }
  })

  it('gives every section a title in every shipped language', () => {
    for (const section of SECTION_ORDER) {
      for (const code of SHIPPED_LANGUAGE_CODES) {
        expect(sectionTitle(section, code).trim(), `${section} in ${code}`).not.toBe('')
      }
    }
  })

  /**
   * The gate whose absence cost eight questions.
   *
   * `PUT /api/answers`, `DELETE /api/answers` and `POST /api/interview/advance` all
   * validate the key they are given against `questionKey`, and that pattern was
   * lowercase-only while the ontology has always spelled its keys `section.camelCase`.
   * The result was not a validation message anybody saw: `hpc.earlySigns`,
   * `screening.chestPain`, `screening.feverLong`, `screening.weightLoss`,
   * `closing.anythingElse`, `vitals.weightKg`, `vitals.heightCm` and `vitals.lastBp`
   * returned 422 for every possible answer, and the kiosk showed the patient the
   * "something went wrong, tell the desk" screen with no way forward.
   *
   * Neither side could see it alone — the ontology has no idea a validator exists, and
   * the validator has no idea what the vocabulary is. So the test crosses them.
   */
  it('spells every question key so the API will accept it', () => {
    for (const question of QUESTIONS) {
      const parsed = questionKey.safeParse(question.key)
      expect(parsed.success, `${question.key} is rejected by the questionKey schema`).toBe(true)
    }
  })

  it('spells every option value so the API will accept it', () => {
    const values = [
      ...QUESTIONS.flatMap((question) => (question.options ?? []).map((option) => option.value)),
      ...BODY_REGIONS.map((region) => region.code),
      // What `QuestionCard` sends for a boolean question, whose options are client-side.
      'true',
      'false',
    ]
    for (const value of values) {
      expect(optionId.safeParse(value).success, `${value} is rejected by the optionId schema`).toBe(
        true,
      )
    }
  })

  it('places every question in a declared section', () => {
    const declared = new Set(SECTIONS.map((section) => section.key))
    for (const question of QUESTIONS) {
      expect(declared.has(question.section), question.key).toBe(true)
    }
  })

  it('resolves every follow-up and every conditional target', () => {
    for (const question of QUESTIONS) {
      for (const followUp of question.followUps ?? []) {
        expect(() => requireQuestion(followUp)).not.toThrow()
      }
      const gate = question.visibleWhen?.answered
      if (gate) expect(() => requireQuestion(gate.key)).not.toThrow()
    }
  })

  it('never shows a patient a traditional diagnostic term', () => {
    const forbidden = ['nadi', 'pariksha', 'dosha', 'prakriti', 'samprapti', 'ashtavidha', 'dashavidha']
    for (const question of QUESTIONS) {
      for (const code of SHIPPED_LANGUAGE_CODES) {
        const surfaces = [
          promptFor(question, code),
          helpFor(question, code) ?? '',
          ...(question.options ?? []).map((option) => optionLabel(option, code)),
        ]
        for (const surface of surfaces) {
          for (const term of forbidden) {
            expect(
              surface.toLowerCase().includes(term),
              `${question.key} in ${code} mentions ${term}`,
            ).toBe(false)
          }
        }
      }
    }
  })
})

describe('engine visibility', () => {
  it('hides follow-ups until the parent has an answer', () => {
    const cold = contextFrom([])
    expect(isVisible(requireQuestion('presenting.duration'), cold)).toBe(false)

    const warm = contextFrom([say('presenting.main', 'my knee hurts')])
    expect(isVisible(requireQuestion('presenting.duration'), warm)).toBe(true)
    expect(isVisible(requireQuestion('presenting.severity'), warm)).toBe(true)
  })

  it('honours the answered-value gate', () => {
    const no = contextFrom([choose('medication.ayush', 'no')])
    expect(isVisible(requireQuestion('medication.adherence'), no)).toBe(false)

    const yes = contextFrom([choose('medication.ayush', 'yes')])
    expect(isVisible(requireQuestion('medication.adherence'), yes)).toBe(true)
  })

  it('gates the pregnancy question on sex and age', () => {
    const question = requireQuestion('screening.pregnancy')
    expect(isVisible(question, contextFrom([], { sex: 'male', ageYears: 30 }))).toBe(false)
    expect(isVisible(question, contextFrom([], { sex: 'female', ageYears: 8 }))).toBe(false)
    expect(isVisible(question, contextFrom([], { sex: 'female', ageYears: 30 }))).toBe(true)
    expect(isVisible(question, contextFrom([], { sex: null, ageYears: 30 }))).toBe(false)
  })

  it('gates the fever question on a specific associated symptom', () => {
    const question = requireQuestion('screening.feverLong')
    expect(isVisible(question, contextFrom([choose('hpc.associated', 'cough')]))).toBe(false)
    expect(isVisible(question, contextFrom([choose('hpc.associated', 'fever')]))).toBe(true)
  })

  it('treats a blank text answer as unanswered', () => {
    const blank = contextFrom([say('presenting.main', '   ')])
    expect(isVisible(requireQuestion('presenting.duration'), blank)).toBe(false)
  })
})

describe('engine progress', () => {
  it('starts on the first question and never returns an invisible one', () => {
    const first = nextQuestion(contextFrom([]))
    expect(first?.key).toBe('presenting.main')
  })

  it('counts an unanswered required screening question as blocking', () => {
    const empty = contextFrom([])
    expect(canFinish(empty)).toBe(false)
    expect(missingRequired(empty)).toContain('screening.chestPain')
  })

  it('lets the interview finish once every visible required question is answered', () => {
    let context = contextFrom([])
    let guard = 0
    while (guard < 200) {
      const missing = missingRequired(context)
      if (missing.length === 0) break
      const key = missing[0]
      if (key === undefined) break
      const question = requireQuestion(key)
      const filled =
        question.type === 'boolean'
          ? choose(key, 'false')
          : question.type === 'single' || question.type === 'multi'
            ? choose(key, question.options?.[0]?.value ?? 'unknown')
            : question.type === 'scale' || question.type === 'number'
              ? answer(key, { number: question.scale?.min ?? question.range?.min ?? 0 })
              : say(key, 'something')
      context = contextFrom([...context.answers.values(), filled])
      guard += 1
    }
    expect(canFinish(context)).toBe(true)
    expect(progress(context).requiredRemaining).toBe(0)
  })

  it('reports a ratio between zero and one', () => {
    const context = contextFrom([say('presenting.main', 'headache')])
    const state = progress(context)
    expect(state.ratio).toBeGreaterThan(0)
    expect(state.ratio).toBeLessThanOrEqual(1)
    expect(state.visible).toBeGreaterThanOrEqual(state.answered)
  })

  it('never reports a section as complete when nothing is answered', () => {
    for (const section of sectionProgress(contextFrom([]))) {
      expect(section.complete, section.section).toBe(false)
    }
  })

  it('flags an answer whose question is no longer visible', () => {
    const context = contextFrom([
      choose('medication.ayush', 'no'),
      choose('medication.adherence', 'stopped'),
    ])
    expect(stranded(context)).toContain('medication.adherence')
  })
})

describe('red flags', () => {
  it('fires nothing on an empty interview', () => {
    expect(evaluate(contextFrom([]))).toHaveLength(0)
    expect(highestSeverity([])).toBeNull()
  })

  it('escalates chest pain to urgent', () => {
    const firings = evaluate(contextFrom([choose('screening.chestPain', 'true')]))
    expect(firings.map((firing) => firing.ruleId)).toContain('chest-pain-now')
    expect(highestSeverity(firings)).toBe('urgent')
  })

  it('does not fire on an explicit no', () => {
    expect(evaluate(contextFrom([choose('screening.chestPain', 'false')]))).toHaveLength(0)
  })

  it('sorts urgent before expedite', () => {
    const firings = evaluate(
      contextFrom([
        choose('screening.weightLoss', 'true'),
        choose('screening.chestPain', 'true'),
      ]),
    )
    expect(firings[0]?.severity).toBe('urgent')
  })

  it('fires on severity nine', () => {
    const firings = evaluate(contextFrom([answer('presenting.severity', { number: 9 })]))
    expect(firings.map((firing) => firing.ruleId)).toContain('severe-pain')
  })

  it('fires on age alone at both ends', () => {
    expect(
      evaluate(contextFrom([], { ageYears: 1 })).map((firing) => firing.ruleId),
    ).toContain('infant')
    expect(
      evaluate(contextFrom([], { ageYears: 84 })).map((firing) => firing.ruleId),
    ).toContain('very-elderly')
  })

  it('records only answered keys as the trigger', () => {
    const firings = evaluate(
      contextFrom([choose('hpc.onset', 'sudden'), answer('presenting.severity', { number: 8 })]),
    )
    const sudden = firings.find((firing) => firing.ruleId === 'sudden-onset-severe')
    expect(sudden?.triggeredBy).toEqual(['hpc.onset', 'presenting.severity'])
  })

  it('keeps every rule pointed at a real question', () => {
    for (const rule of RULES) {
      for (const key of rule.watches) {
        expect(QUESTION_BY_KEY.has(key), `${rule.id} watches ${key}`).toBe(true)
      }
    }
  })

  it('gives every rule a patient notice in every shipped language', () => {
    for (const rule of RULES) {
      for (const code of SHIPPED_LANGUAGE_CODES) {
        expect(rule.patientNotice[code].trim(), `${rule.id} in ${code}`).not.toBe('')
      }
    }
  })
})

describe('framework coverage', () => {
  it('covers every SOCRATES letter with a real question', () => {
    expect(SOCRATES).toHaveLength(SOCRATES_LETTERS.length)
    for (const entry of SOCRATES) {
      expect(entry.questionKeys.length, entry.letter).toBeGreaterThan(0)
    }
  })

  it('never claims the kiosk collects a clinician assessment', () => {
    for (const entry of [...DASHAVIDHA, ...ASHTAVIDHA, ...NIDANA]) {
      if (entry.collectedBy === 'clinician') {
        expect(entry.questionKeys, entry.traditionalTerm).toHaveLength(0)
        expect(entry.note, entry.traditionalTerm).not.toBeNull()
      }
    }
  })

  it('keeps the pulse out of the kiosk', () => {
    const nadi = ASHTAVIDHA.find((entry) => entry.aspect === 'nadi')
    expect(nadi?.collectedBy).toBe('clinician')
    expect(ASHTAVIDHA_KIOSK_COLLECTED.map((entry) => entry.aspect)).toEqual(['mutra', 'mala'])
  })

  it('keeps pathogenesis out of the kiosk', () => {
    const samprapti = NIDANA.find((entry) => entry.aspect === 'samprapti')
    expect(samprapti?.collectedBy).toBe('clinician')
  })

  it('collects at least half of the ten-fold assessment', () => {
    expect(KIOSK_COLLECTED.length).toBeGreaterThanOrEqual(5)
    expect(CLINICIAN_ONLY.length).toBeGreaterThan(0)
  })
})
