import type { ImageInput, Port, Provenance } from './types'

export type OcrOutput = {
  readonly text: string
  readonly confidence: number | null
  readonly provenance: Provenance
}

export type OcrPort = Port & {
  extract(input: ImageInput, signal?: AbortSignal): Promise<OcrOutput>
}
