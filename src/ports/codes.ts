import type { CodeSystem } from '@/db/schema'

import type { Port } from './types'

export type TerminologyCode = {
  readonly system: CodeSystem
  readonly code: string
  readonly display: string
}

export type CodeMatch = TerminologyCode & {
  readonly confidence: number
  readonly mappedTo: readonly TerminologyCode[]
}

export type CodesPort = Port & {
  search(query: string, limit?: number): Promise<readonly CodeMatch[]>
  lookup(system: CodeSystem, code: string): Promise<CodeMatch | null>
}
