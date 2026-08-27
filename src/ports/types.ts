import type { LanguageCode } from '@/lib/i18n/languages'

export type PortHealth = {
  readonly ok: boolean
  readonly adapter: string
  readonly latencyMs: number | null
  readonly detail: string | null
}

// Written to the database next to every derived artefact so a hospital can prove,
// per record, whether the text left its network.
export type Provenance = {
  readonly adapter: string
  readonly modelId: string | null
  readonly leftPremises: boolean
}

export type Port = {
  readonly name: string
  readonly leftPremises: boolean
  health(signal?: AbortSignal): Promise<PortHealth>
}

export type AudioInput = {
  readonly bytes: Buffer
  readonly mimeType: string
  readonly locale: LanguageCode
  readonly durationMs: number
}

export type ImageInput = {
  readonly bytes: Buffer
  readonly mimeType: string
  readonly locale: LanguageCode
}

export const healthy = (
  adapter: string,
  latencyMs: number | null = null,
  detail: string | null = null,
): PortHealth => ({ ok: true, adapter, latencyMs, detail })

export const unhealthy = (adapter: string, detail: string): PortHealth => ({
  ok: false,
  adapter,
  latencyMs: null,
  detail,
})
