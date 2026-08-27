/**
 * Terminology from an operator's own CSV export.
 *
 * This is the honest answer to "how do we get real NAMASTE codes in". The portal
 * has no bulk download, so a hospital that holds a licensed export points
 * `CODES_CSV_PATH` at it and the file is read at startup. Nothing is fetched.
 *
 * The parser is written by hand rather than pulled in as a dependency because the
 * grammar we need is small (RFC 4180 quoting, CRLF, a BOM) and a malformed
 * clinical terminology file must fail loudly with a line number rather than
 * silently produce half a row.
 *
 * Expected header, in any order, case-insensitive:
 *
 *   code            required
 *   display         required
 *   system          optional, NAMASTE or ICD-11; defaults to NAMASTE
 *   tradition       optional  (Ayurveda | Siddha | Unani)
 *   synonyms        optional, pipe-separated
 *   icd11_code      optional, pipe-separated, positionally paired with...
 *   icd11_display   optional, pipe-separated
 *
 * A mapping row is accepted only when code and display are both present and the
 * two lists are the same length. A half-specified mapping is dropped and counted,
 * never guessed — an ICD-11 code with an invented display is exactly the artefact
 * a doctor would sign off on without noticing.
 */

import { readFile } from 'node:fs/promises'

import { CODE_SYSTEM, type CodeSystem } from '@/db/schema'
import { env } from '@/lib/env'
import { adapterContractViolation, misconfigured } from '@/lib/errors'
import { logger } from '@/lib/logger'
import type { CodeMatch, CodesPort, PortHealth, TerminologyCode } from '@/ports'
import { healthy, unhealthy } from '@/ports'

import { DEFAULT_LIMIT, lookupIndex, searchIndex, type IndexedTerm } from './index-search'

const NAME = 'csv'

export const parseCsv = (input: string): readonly (readonly string[])[] => {
  const text = input.replace(/^﻿/, '')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let index = 0

  const endField = (): void => {
    row.push(field)
    field = ''
  }
  const endRow = (): void => {
    endField()
    if (row.length > 1 || (row[0] ?? '').trim().length > 0) rows.push(row)
    row = []
  }

  while (index < text.length) {
    const char = text[index] ?? ''

    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"'
          index += 2
          continue
        }
        quoted = false
        index += 1
        continue
      }
      field += char
      index += 1
      continue
    }

    if (char === '"' && field.length === 0) {
      quoted = true
      index += 1
      continue
    }
    if (char === ',') {
      endField()
      index += 1
      continue
    }
    if (char === '\r') {
      index += 1
      continue
    }
    if (char === '\n') {
      endRow()
      index += 1
      continue
    }
    field += char
    index += 1
  }

  if (quoted) {
    throw adapterContractViolation({
      message: `${NAME}: the file ends inside an unclosed quoted field`,
      details: { adapter: NAME },
    })
  }
  if (field.length > 0 || row.length > 0) endRow()

  return rows
}

const splitList = (value: string | undefined): readonly string[] =>
  (value ?? '')
    .split('|')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)

const asSystem = (value: string | undefined): CodeSystem => {
  const normalised = (value ?? '').trim().toUpperCase()
  if (normalised === 'ICD-11' || normalised === 'ICD11') return CODE_SYSTEM.icd11
  return CODE_SYSTEM.namaste
}

export type CsvIndex = {
  readonly terms: readonly IndexedTerm[]
  readonly path: string
  readonly droppedMappings: number
}

export const buildCsvIndex = (text: string, sourcePath: string): CsvIndex => {
  const rows = parseCsv(text)
  const header = rows[0]
  if (!header) {
    throw adapterContractViolation({
      message: `${NAME}: the file is empty`,
      details: { adapter: NAME, path: sourcePath },
    })
  }

  const column = new Map<string, number>()
  for (const [position, name] of header.entries()) {
    column.set(name.trim().toLowerCase(), position)
  }

  const required = ['code', 'display']
  for (const name of required) {
    if (!column.has(name)) {
      throw adapterContractViolation({
        message: `${NAME}: the header has no "${name}" column`,
        details: { adapter: NAME, path: sourcePath, header: header.length },
      })
    }
  }

  const at = (row: readonly string[], name: string): string | undefined => {
    const position = column.get(name)
    return position === undefined ? undefined : row[position]
  }

  const terms: IndexedTerm[] = []
  const seen = new Set<string>()
  let droppedMappings = 0

  for (const [position, row] of rows.slice(1).entries()) {
    const lineNumber = position + 2
    const code = at(row, 'code')?.trim()
    const display = at(row, 'display')?.trim()
    if (!code && !display) continue
    if (!code || !display) {
      throw adapterContractViolation({
        message: `${NAME}: line ${lineNumber} is missing a code or a display`,
        details: { adapter: NAME, path: sourcePath, line: lineNumber },
      })
    }

    const system = asSystem(at(row, 'system'))
    const key = `${system}:${code.toLowerCase()}`
    if (seen.has(key)) {
      throw adapterContractViolation({
        message: `${NAME}: line ${lineNumber} repeats code ${code}`,
        details: { adapter: NAME, path: sourcePath, line: lineNumber },
      })
    }
    seen.add(key)

    const mappedCodes = splitList(at(row, 'icd11_code'))
    const mappedDisplays = splitList(at(row, 'icd11_display'))
    let mappedTo: readonly TerminologyCode[] = []
    if (mappedCodes.length > 0 && mappedCodes.length === mappedDisplays.length) {
      mappedTo = mappedCodes.map((mappedCode, offset) => ({
        system: CODE_SYSTEM.icd11,
        code: mappedCode,
        display: mappedDisplays[offset] ?? mappedCode,
      }))
    } else if (mappedCodes.length > 0 || mappedDisplays.length > 0) {
      droppedMappings += 1
    }

    terms.push({
      system,
      code,
      display,
      tradition: at(row, 'tradition')?.trim() ?? null,
      synonyms: splitList(at(row, 'synonyms')),
      mappedTo,
    })
  }

  if (terms.length === 0) {
    throw adapterContractViolation({
      message: `${NAME}: the file has a header but no rows`,
      details: { adapter: NAME, path: sourcePath },
    })
  }

  return { terms, path: sourcePath, droppedMappings }
}

let loaded: Promise<CsvIndex> | null = null

const load = (): Promise<CsvIndex> => {
  loaded ??= (async () => {
    const sourcePath = env.CODES_CSV_PATH
    if (!sourcePath) {
      throw misconfigured({
        message: `${NAME}: CODES_CSV_PATH is required when CODES_ADAPTER=csv`,
        details: { adapter: NAME },
      })
    }

    let text: string
    try {
      text = await readFile(sourcePath, 'utf8')
    } catch (cause) {
      throw adapterContractViolation({
        message: `${NAME}: could not read the terminology CSV`,
        cause,
        details: { adapter: NAME, path: sourcePath },
      })
    }

    const index = buildCsvIndex(text, sourcePath)
    if (index.droppedMappings > 0) {
      logger.warn('terminology CSV had half-specified ICD-11 mappings; they were dropped', {
        adapter: NAME,
        droppedRows: index.droppedMappings,
        remedy: 'icd11_code and icd11_display must be pipe-separated lists of equal length',
      })
    }
    return index
  })()
  return loaded
}

export const csvCodes: CodesPort = {
  name: NAME,
  leftPremises: false,

  async search(query: string, limit: number = DEFAULT_LIMIT): Promise<readonly CodeMatch[]> {
    const { terms } = await load()
    return searchIndex(terms, query, limit)
  },

  async lookup(system: CodeSystem, code: string): Promise<CodeMatch | null> {
    const { terms } = await load()
    return lookupIndex(terms, system, code)
  },

  async health(): Promise<PortHealth> {
    const startedAt = performance.now()
    try {
      const index = await load()
      const mapped = index.terms.filter((term) => term.mappedTo.length > 0).length
      return healthy(
        NAME,
        Math.round(performance.now() - startedAt),
        `${index.terms.length} terms from the operator's export, ${mapped} carrying an ICD-11 mapping`,
      )
    } catch (error) {
      return unhealthy(NAME, error instanceof Error ? error.message : 'CSV unreadable')
    }
  },
}

export const __clearCsvCacheForTests = (): void => {
  loaded = null
}
