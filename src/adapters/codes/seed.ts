/**
 * Terminology from the hand-curated seed in `content/namaste-seed.json`.
 *
 * This is the default because there is nothing else it could honestly be. NAMASTE
 * has no public bulk download and no official machine-readable mapping file, so
 * the alternatives are a curated seed that says so or a fabricated API client.
 *
 * `health()` reports `codesVerified: false` in its detail line for as long as that
 * flag is false in the seed file. That is not decoration — /api/health is where an
 * operator finds out that the terminology in front of their doctors was typed in by
 * hand and never checked against an official export.
 */

import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { CODE_SYSTEM, type CodeSystem } from '@/db/schema'
import { adapterContractViolation } from '@/lib/errors'
import type { CodeMatch, CodesPort, PortHealth } from '@/ports'
import { healthy, unhealthy } from '@/ports'

import { DEFAULT_LIMIT, lookupIndex, searchIndex, type IndexedTerm } from './index-search'

const NAME = 'seed'

const SEED_PATH = path.join(process.cwd(), 'content', 'namaste-seed.json')

type SeedFile = {
  readonly $verification?: {
    readonly codesVerified?: boolean
    readonly mappingsVerified?: boolean
    readonly curatedOn?: string
  }
  readonly terms?: readonly {
    readonly code?: string
    readonly display?: string
    readonly tradition?: string
    readonly synonyms?: readonly string[]
    readonly mappedTo?: readonly { readonly system?: string; readonly code?: string; readonly display?: string }[]
  }[]
}

export type SeedIndex = {
  readonly terms: readonly IndexedTerm[]
  readonly codesVerified: boolean
  readonly mappingsVerified: boolean
  readonly curatedOn: string | null
}

const asSystem = (value: string | undefined): CodeSystem | null => {
  if (value === CODE_SYSTEM.namaste) return CODE_SYSTEM.namaste
  if (value === CODE_SYSTEM.icd11) return CODE_SYSTEM.icd11
  return null
}

let loaded: Promise<SeedIndex> | null = null

const load = (): Promise<SeedIndex> => {
  loaded ??= (async () => {
    let parsed: SeedFile
    try {
      parsed = JSON.parse(await readFile(SEED_PATH, 'utf8')) as SeedFile
    } catch (cause) {
      throw adapterContractViolation({
        message: `${NAME}: content/namaste-seed.json could not be read`,
        cause,
        details: { adapter: NAME },
      })
    }

    const terms: IndexedTerm[] = []
    const seen = new Set<string>()

    for (const raw of parsed.terms ?? []) {
      const code = raw.code?.trim()
      const display = raw.display?.trim()
      if (!code || !display) {
        throw adapterContractViolation({
          message: `${NAME}: a seed term is missing its code or display`,
          details: { adapter: NAME },
        })
      }
      if (seen.has(code)) {
        throw adapterContractViolation({
          message: `${NAME}: duplicate seed code ${code}`,
          details: { adapter: NAME, code },
        })
      }
      seen.add(code)

      const mappedTo = (raw.mappedTo ?? []).flatMap((mapping) => {
        const system = asSystem(mapping.system)
        const mappedCode = mapping.code?.trim()
        const mappedDisplay = mapping.display?.trim()
        if (!system || !mappedCode || !mappedDisplay) return []
        return [{ system, code: mappedCode, display: mappedDisplay }]
      })

      terms.push({
        system: CODE_SYSTEM.namaste,
        code,
        display,
        tradition: raw.tradition?.trim() ?? null,
        synonyms: (raw.synonyms ?? []).map((synonym) => synonym.trim()).filter((s) => s.length > 0),
        mappedTo,
      })
    }

    if (terms.length === 0) {
      throw adapterContractViolation({
        message: `${NAME}: the seed file contains no terms`,
        details: { adapter: NAME },
      })
    }

    return {
      terms,
      codesVerified: parsed.$verification?.codesVerified === true,
      mappingsVerified: parsed.$verification?.mappingsVerified === true,
      curatedOn: parsed.$verification?.curatedOn ?? null,
    }
  })()
  return loaded
}

export const seedIndex = load

export const seedCodes: CodesPort = {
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
      const caveats: string[] = []
      if (!index.codesVerified) caveats.push('[CHECK] codes are hand-transcribed and unverified')
      if (!index.mappingsVerified) caveats.push('no ICD-11 mapping ships in the seed')
      return healthy(
        NAME,
        Math.round(performance.now() - startedAt),
        `${index.terms.length} curated NAMASTE terms${caveats.length === 0 ? '' : ` — ${caveats.join('; ')}`}`,
      )
    } catch (error) {
      return unhealthy(NAME, error instanceof Error ? error.message : 'seed file unreadable')
    }
  },
}

export const __clearSeedCacheForTests = (): void => {
  loaded = null
}
