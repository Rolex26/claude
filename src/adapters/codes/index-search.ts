/**
 * The shared terminology index.
 *
 * Both codes adapters — the hand-curated seed and an operator's CSV — reduce to
 * the same in-memory list, so the matching logic lives here once.
 *
 * The scorer is deliberately plain: normalise, then rank exact match above prefix
 * above token-containment above nothing. No fuzzy distance, no embeddings, no
 * learned ranking. A terminology suggestion in this system is a candidate a doctor
 * accepts or rejects with one tap, and a clever matcher that returns a confident
 * near-miss is worse for that workflow than a dumb one that returns nothing —
 * because the near-miss is the one that gets accepted by a tired thumb.
 *
 * `confidence` is therefore a MATCH STRENGTH, not a probability that the code is
 * clinically right. Nothing in this file knows anything about a patient.
 */

import type { CodeSystem } from '@/db/schema'
import type { CodeMatch, TerminologyCode } from '@/ports'

export type IndexedTerm = {
  readonly system: CodeSystem
  readonly code: string
  readonly display: string
  readonly tradition: string | null
  readonly synonyms: readonly string[]
  readonly mappedTo: readonly TerminologyCode[]
}

export const DEFAULT_LIMIT = 8

export const normalise = (value: string): string =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const tokens = (value: string): readonly string[] =>
  normalise(value)
    .split(' ')
    .filter((token) => token.length > 1)

const CONFIDENCE = {
  exact: 1,
  synonymExact: 0.9,
  prefix: 0.7,
  synonymPrefix: 0.6,
  allTokens: 0.5,
  someTokens: 0.3,
} as const

const scoreOne = (needle: string, needleTokens: readonly string[], haystack: string): number => {
  const candidate = normalise(haystack)
  if (candidate.length === 0) return 0
  if (candidate === needle) return CONFIDENCE.exact
  if (candidate.startsWith(needle) || needle.startsWith(candidate)) return CONFIDENCE.prefix

  const candidateTokens = new Set(tokens(candidate))
  if (needleTokens.length === 0) return 0
  const hits = needleTokens.filter((token) => {
    if (candidateTokens.has(token)) return true
    for (const candidateToken of candidateTokens) {
      if (candidateToken.startsWith(token) || token.startsWith(candidateToken)) return true
    }
    return false
  }).length

  if (hits === 0) return 0
  if (hits === needleTokens.length) return CONFIDENCE.allTokens
  return CONFIDENCE.someTokens * (hits / needleTokens.length)
}

export const scoreTerm = (query: string, term: IndexedTerm): number => {
  const needle = normalise(query)
  if (needle.length === 0) return 0
  const needleTokens = tokens(needle)

  let best = scoreOne(needle, needleTokens, term.display)

  for (const synonym of term.synonyms) {
    const raw = scoreOne(needle, needleTokens, synonym)
    if (raw === 0) continue
    const damped =
      raw === CONFIDENCE.exact
        ? CONFIDENCE.synonymExact
        : raw === CONFIDENCE.prefix
          ? CONFIDENCE.synonymPrefix
          : raw
    if (damped > best) best = damped
  }

  if (normalise(term.code) === needle) best = Math.max(best, CONFIDENCE.exact)

  return best
}

export const toMatch = (term: IndexedTerm, confidence: number): CodeMatch => ({
  system: term.system,
  code: term.code,
  display: term.display,
  confidence,
  mappedTo: term.mappedTo,
})

export const searchIndex = (
  terms: readonly IndexedTerm[],
  query: string,
  limit: number = DEFAULT_LIMIT,
): readonly CodeMatch[] => {
  if (normalise(query).length === 0) return []

  const scored: { term: IndexedTerm; confidence: number }[] = []
  for (const term of terms) {
    const confidence = scoreTerm(query, term)
    if (confidence > 0) scored.push({ term, confidence })
  }

  scored.sort((a, b) =>
    b.confidence === a.confidence
      ? a.term.display.localeCompare(b.term.display)
      : b.confidence - a.confidence,
  )

  return scored.slice(0, Math.max(0, limit)).map((entry) => toMatch(entry.term, entry.confidence))
}

export const lookupIndex = (
  terms: readonly IndexedTerm[],
  system: CodeSystem,
  code: string,
): CodeMatch | null => {
  const wanted = normalise(code)
  const found = terms.find(
    (term) => term.system === system && normalise(term.code) === wanted,
  )
  return found ? toMatch(found, 1) : null
}
