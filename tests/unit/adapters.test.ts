import { readFileSync } from 'node:fs'
import path from 'node:path'

import { beforeEach, describe, expect, it } from 'vitest'

import { mockAbha, __clearAbhaChallengesForTests } from '@/adapters/abha/mock'
import { bhashiniAsr } from '@/adapters/asr/bhashini'
import { mockAsr } from '@/adapters/asr/mock'
import { buildCsvIndex, parseCsv } from '@/adapters/codes/csv'
import { normalise, scoreTerm } from '@/adapters/codes/index-search'
import { seedCodes, seedIndex } from '@/adapters/codes/seed'
import { mockLlm } from '@/adapters/llm/mock'
import { looksLikeDraft } from '@/adapters/llm/prompt'
import { mockOcr } from '@/adapters/ocr/mock'
import { residency, selection } from '@/adapters/registry'
import { browserTts } from '@/adapters/tts/browser'
import { mockTts } from '@/adapters/tts/mock'
import { CODE_SYSTEM } from '@/db/schema'
import { ASR_SERVICE, LANGUAGES, SHIPPED_LANGUAGE_CODES } from '@/lib/i18n/languages'
import type { LlmDraftInput } from '@/ports'

/**
 * The adapter layer's tests.
 *
 * The assertions that matter here are about honesty, not throughput. An offline
 * adapter that returns plausible-looking clinical text is far more dangerous than
 * one that returns nothing, because the plausible one reaches a doctor with a real
 * patient's name on it. So most of what follows checks that the mocks announce
 * themselves, that nothing routes patient audio to a model that cannot understand
 * it, and that the default configuration keeps every byte inside the hospital.
 */

const draftInput = (overrides: Partial<LlmDraftInput> = {}): LlmDraftInput => ({
  locale: 'hi',
  ageYears: 41,
  sex: 'female',
  answers: [
    {
      questionKey: 'presenting.main',
      prompt: 'What brings you in today?',
      answer: 'सिर में दर्द है',
    },
    {
      questionKey: 'presenting.duration',
      prompt: 'How long has this been going on?',
      answer: 'four days',
    },
    { questionKey: 'past.conditions', prompt: 'Any long-standing illness?', answer: '   ' },
  ],
  documentTexts: [],
  ...overrides,
})

describe('mock llm', () => {
  it('satisfies the same draft contract the real adapters must', async () => {
    const output = await mockLlm.draftSummary(draftInput())
    expect(looksLikeDraft(output.text)).toBe(true)
  })

  it('quotes the patient and invents nothing', async () => {
    const output = await mockLlm.draftSummary(draftInput())
    expect(output.text).toContain('"सिर में दर्द है"')
    expect(output.text).toContain('four days')
  })

  it('names what it does not have instead of filling it in', async () => {
    const output = await mockLlm.draftSummary(
      draftInput({ answers: [], documentTexts: [] }),
    )
    expect(output.text).toContain('Not reported:')
    expect(output.text).toContain('Family history')
  })

  it('drops a blank answer rather than emitting an empty field', async () => {
    const output = await mockLlm.draftSummary(draftInput())
    expect(output.text).not.toContain('Any long-standing illness?')
  })

  it('labels itself as a mock so no surface can present it as a model output', async () => {
    const output = await mockLlm.draftSummary(draftInput())
    expect(output.provenance).toEqual({ adapter: 'mock', modelId: null, leftPremises: false })
  })

  it('marks OCR text as unverified when it repeats it', async () => {
    const output = await mockLlm.draftSummary(
      draftInput({ documentTexts: ['Tab. Amlodipine 5 mg at night'] }),
    )
    expect(output.text).toContain('unverified')
    expect(output.text).toContain('Amlodipine')
  })
})

describe('mock ocr', () => {
  it('says on every fixture that it did not read the image', async () => {
    for (const size of [1, 2, 3, 4, 5, 6]) {
      const output = await mockOcr.extract({
        bytes: Buffer.alloc(size),
        mimeType: 'image/jpeg',
        locale: 'hi',
      })
      expect(output.text).toContain('NOT READ FROM THIS IMAGE')
    }
  })

  it('is deterministic for the same upload', async () => {
    const image = { bytes: Buffer.alloc(11), mimeType: 'image/jpeg', locale: 'hi' } as const
    const first = await mockOcr.extract(image)
    const second = await mockOcr.extract(image)
    expect(second.text).toBe(first.text)
  })

  it('reports no confidence rather than a made-up one', async () => {
    const output = await mockOcr.extract({
      bytes: Buffer.alloc(3),
      mimeType: 'image/jpeg',
      locale: 'ta',
    })
    expect(output.confidence).toBeNull()
  })
})

describe('mock asr', () => {
  const clip = {
    bytes: Buffer.alloc(16),
    mimeType: 'audio/wav',
    durationMs: 4_000,
  } as const

  it('never fabricates a transcript', async () => {
    for (const locale of SHIPPED_LANGUAGE_CODES) {
      const output = await mockAsr.transcribe({ ...clip, locale })
      expect(output.transcript.trim().length).toBeGreaterThan(0)
      expect(output.confidence).toBeNull()
      expect(output.locale).toBe(locale)
    }
  })

  it('says in the patient’s own language that nothing was transcribed', async () => {
    const hindi = await mockAsr.transcribe({ ...clip, locale: 'hi' })
    const english = await mockAsr.transcribe({ ...clip, locale: 'en' })
    expect(hindi.transcript).not.toBe(english.transcript)
    expect(english.transcript.toLowerCase()).toContain('not')
  })

  it('keeps the recording on the premises', async () => {
    expect(mockAsr.leftPremises).toBe(false)
    const output = await mockAsr.transcribe({ ...clip, locale: 'hi' })
    expect(output.provenance.leftPremises).toBe(false)
  })
})

describe('bhashini asr routing', () => {
  it('routes the English-only Whisper model to English and nothing else', () => {
    for (const code of SHIPPED_LANGUAGE_CODES) {
      if (LANGUAGES[code].bhashini.asr === ASR_SERVICE.englishWhisper) {
        expect(code, 'whisper-medium-en is English only').toBe('en')
      }
    }
  })

  it('never points an Indian language at a Whisper deployment', () => {
    for (const language of Object.values(LANGUAGES)) {
      if (language.code === 'en') continue
      expect(language.bhashini.asr, language.code).not.toBe(ASR_SERVICE.englishWhisper)
    }
  })

  it('refuses a language the kiosk does not ship, before any network call', async () => {
    await expect(
      bhashiniAsr.transcribe({
        bytes: Buffer.alloc(8),
        mimeType: 'audio/wav',
        locale: 'kn',
        durationMs: 1_000,
      }),
    ).rejects.toMatchObject({ code: 'LANGUAGE_UNSUPPORTED' })
  })

  it('refuses an audio format it cannot name, before any network call', async () => {
    await expect(
      bhashiniAsr.transcribe({
        bytes: Buffer.alloc(8),
        mimeType: 'audio/aiff',
        locale: 'hi',
        durationMs: 1_000,
      }),
    ).rejects.toMatchObject({ code: 'ADAPTER_CONTRACT_VIOLATION' })
  })
})

describe('tts', () => {
  const manifest = JSON.parse(
    readFileSync(path.join(process.cwd(), 'content', 'audio-prompts.json'), 'utf8'),
  ) as { prompts: readonly { id: string; text: Record<string, string> }[] }

  it('plays a pre-rendered file for a fixed prompt', async () => {
    const first = manifest.prompts[0]
    expect(first).toBeDefined()
    const text = first?.text.hi ?? ''
    const output = await browserTts.speak({ text, locale: 'hi' })
    expect(output.mode).toBe('url')
    if (output.mode === 'url') {
      expect(output.url).toBe(`/audio/prompts/hi/${first?.id}.wav`)
    }
  })

  it('hands anything else to the device rather than synthesising on the server', async () => {
    const output = await browserTts.speak({ text: 'a line nobody pre-rendered', locale: 'hi' })
    expect(output.mode).toBe('client')
    expect(output.provenance.leftPremises).toBe(false)
  })

  it('matches a prompt regardless of surrounding whitespace', async () => {
    const first = manifest.prompts[0]
    const output = await browserTts.speak({ text: `  ${first?.text.en ?? ''}  `, locale: 'en' })
    expect(output.mode).toBe('url')
  })

  it('does not claim to have spoken when it is the silent adapter', async () => {
    const output = await mockTts.speak({ text: 'anything', locale: 'ta' })
    expect(output.mode).toBe('client')
  })
})

describe('mock abha', () => {
  /** Seven digits: the mock issues six, so this can never match by luck. */
  const UNMATCHABLE_OTP = '0000000'

  beforeEach(() => {
    __clearAbhaChallengesForTests()
  })

  it('never returns the OTP to the caller', async () => {
    const challenge = await mockAbha.requestOtp('someone@abdm')
    expect(Object.keys(challenge).sort()).toEqual(['expiresInSeconds', 'maskedTarget', 'txnId'])
    expect(JSON.stringify(challenge)).not.toMatch(/\b\d{6}\b/)
  })

  it('masks the address it echoes back', async () => {
    const challenge = await mockAbha.requestOtp('lakshmi.raman@abdm')
    expect(challenge.maskedTarget).not.toContain('lakshmi.raman')
    expect(challenge.maskedTarget.startsWith('la')).toBe(true)
    expect(challenge.maskedTarget.endsWith('@abdm')).toBe(true)
  })

  it('rejects an address that is not shaped like an ABHA address', async () => {
    await expect(mockAbha.requestOtp('not-an-address')).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    })
  })

  it('rejects an unknown transaction', async () => {
    await expect(mockAbha.verifyOtp('11111111-1111-1111-1111-111111111111', UNMATCHABLE_OTP))
      .rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('locks a transaction after repeated wrong codes', async () => {
    const { txnId } = await mockAbha.requestOtp('someone@abdm')
    const failures: string[] = []
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        await mockAbha.verifyOtp(txnId, UNMATCHABLE_OTP)
      } catch (error) {
        failures.push(error instanceof Error ? error.message : 'unknown')
      }
    }
    expect(failures).toHaveLength(6)
    expect(failures.at(-1)).toContain('too many attempts')
  })

  it('does not mention Aadhaar anywhere, because nothing may accept one', () => {
    const source = readFileSync(
      path.join(process.cwd(), 'src', 'adapters', 'abha', 'abdm.ts'),
      'utf8',
    )
    const code = source
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('*') && !line.trimStart().startsWith('/*'))
      .join('\n')
    expect(/aadhaar/i.test(code)).toBe(false)
  })
})

describe('terminology matching', () => {
  it('strips punctuation and case before comparing', () => {
    expect(normalise('  Amla-pitta!  ')).toBe('amla pitta')
  })

  it('ranks an exact display above a synonym above a partial', () => {
    const term = {
      system: CODE_SYSTEM.namaste,
      code: 'AAE-16',
      display: 'Amlapitta',
      tradition: 'Ayurveda',
      synonyms: ['hyperacidity', 'acid dyspepsia'],
      mappedTo: [],
    } as const
    expect(scoreTerm('amlapitta', term)).toBeGreaterThan(scoreTerm('hyperacidity', term))
    expect(scoreTerm('hyperacidity', term)).toBeGreaterThan(scoreTerm('acid', term))
    expect(scoreTerm('entirely unrelated words', term)).toBe(0)
  })
})

describe('seed codes', () => {
  it('finds a term through an English search word', async () => {
    const matches = await seedCodes.search('acidity')
    expect(matches.length).toBeGreaterThan(0)
    expect(matches[0]?.display).toBe('Amlapitta')
    expect(matches[0]?.system).toBe(CODE_SYSTEM.namaste)
  })

  it('finds a term through a multi-word complaint', async () => {
    const matches = await seedCodes.search('knee pain')
    expect(matches.map((match) => match.display)).toContain('Sandhivata')
  })

  it('returns nothing for an empty query rather than the whole list', async () => {
    expect(await seedCodes.search('   ')).toEqual([])
  })

  it('looks a code up exactly, and only in the right system', async () => {
    const found = await seedCodes.lookup(CODE_SYSTEM.namaste, 'AAE-16')
    expect(found?.display).toBe('Amlapitta')
    expect(await seedCodes.lookup(CODE_SYSTEM.icd11, 'AAE-16')).toBeNull()
    expect(await seedCodes.lookup(CODE_SYSTEM.namaste, 'NOT-A-CODE')).toBeNull()
  })

  it('respects the requested limit', async () => {
    const matches = await seedCodes.search('pain', 2)
    expect(matches.length).toBeLessThanOrEqual(2)
  })

  /**
   * The honesty gate on the seed. India's NAMASTE-to-ICD-11 mapping is not
   * published in a verifiable form, so while `mappingsVerified` is false the seed
   * must carry no mapping at all. A guessed TM2 code is exactly the artefact a
   * doctor would accept without noticing.
   */
  it('ships no ICD-11 mapping while mappings are unverified', async () => {
    const index = await seedIndex()
    if (index.mappingsVerified) return
    for (const term of index.terms) {
      expect(term.mappedTo, `${term.code} claims a mapping`).toHaveLength(0)
    }
  })

  it('says out loud that its codes are unverified', async () => {
    const health = await seedCodes.health()
    const index = await seedIndex()
    expect(health.ok).toBe(true)
    if (!index.codesVerified) {
      expect(health.detail).toContain('[CHECK]')
    }
  })
})

describe('terminology csv', () => {
  it('parses quoted fields, escaped quotes, CRLF and a BOM', () => {
    const rows = parseCsv('﻿code,display\r\n"A,1","He said ""ow"""\r\n')
    expect(rows).toEqual([
      ['code', 'display'],
      ['A,1', 'He said "ow"'],
    ])
  })

  it('ignores a trailing blank line', () => {
    expect(parseCsv('code,display\nA,B\n\n')).toHaveLength(2)
  })

  it('builds an index and keeps a complete mapping', () => {
    const index = buildCsvIndex(
      [
        'code,display,synonyms,icd11_code,icd11_display',
        'AAE-16,Amlapitta,acidity|heartburn,SM2A.0|SM2A.1,Sour belching disorder|Acid dyspepsia',
      ].join('\n'),
      '/tmp/terms.csv',
    )
    expect(index.terms).toHaveLength(1)
    expect(index.terms[0]?.synonyms).toEqual(['acidity', 'heartburn'])
    expect(index.terms[0]?.mappedTo).toHaveLength(2)
    expect(index.terms[0]?.mappedTo[0]?.system).toBe(CODE_SYSTEM.icd11)
    expect(index.droppedMappings).toBe(0)
  })

  it('drops a half-specified mapping instead of inventing the other half', () => {
    const index = buildCsvIndex(
      ['code,display,icd11_code,icd11_display', 'AAE-16,Amlapitta,SM2A.0|SM2A.1,Only one display'].join(
        '\n',
      ),
      '/tmp/terms.csv',
    )
    expect(index.terms[0]?.mappedTo).toHaveLength(0)
    expect(index.droppedMappings).toBe(1)
  })

  it('reads the system column and defaults it to NAMASTE', () => {
    const index = buildCsvIndex(
      ['code,display,system', 'A,Alpha,ICD-11', 'B,Beta,', 'C,Gamma,NAMASTE'].join('\n'),
      '/tmp/terms.csv',
    )
    expect(index.terms.map((term) => term.system)).toEqual([
      CODE_SYSTEM.icd11,
      CODE_SYSTEM.namaste,
      CODE_SYSTEM.namaste,
    ])
  })

  it('refuses a file with no code column', () => {
    expect(() => buildCsvIndex('term,label\nA,B', '/tmp/x.csv')).toThrow(/no "code" column/)
  })

  it('refuses a duplicated code, naming the line', () => {
    expect(() => buildCsvIndex('code,display\nA,Alpha\nA,Again', '/tmp/x.csv')).toThrow(/line 3/)
  })

  it('refuses a row missing half its identity, naming the line', () => {
    expect(() => buildCsvIndex('code,display\nA,Alpha\nB,', '/tmp/x.csv')).toThrow(/line 3/)
  })

  it('refuses a file that ends mid-quote', () => {
    expect(() => parseCsv('code,display\n"unclosed,B')).toThrow(/unclosed quoted field/)
  })

  it('refuses a header with no rows', () => {
    expect(() => buildCsvIndex('code,display\n', '/tmp/x.csv')).toThrow(/no rows/)
  })
})

describe('registry', () => {
  it('reports the selected adapter for every port', () => {
    const selected = selection()
    expect(Object.keys(selected).sort()).toEqual([
      'abha',
      'asr',
      'codes',
      'llm',
      'ocr',
      'tts',
    ])
  })

  /**
   * §8 Module D in one assertion. With no `.env` at all, every port resolves to an
   * adapter that keeps its data inside the hospital — that is the claim the README
   * and the pitch both make, and this is what makes it checkable.
   */
  it('keeps every byte on the premises under the default configuration', async () => {
    const state = await residency()
    expect(state.ports).toHaveLength(6)
    expect(state.egress).toEqual([])
    expect(state.fullyOnPremise).toBe(true)
  })

  it('derives residency from the adapters themselves', async () => {
    const state = await residency()
    for (const entry of state.ports) {
      expect(entry.adapter.length).toBeGreaterThan(0)
      expect(typeof entry.leftPremises).toBe('boolean')
    }
  })
})
