import Anthropic from '@anthropic-ai/sdk'

import { env } from '@/lib/env'
import { adapterContractViolation, misconfigured } from '@/lib/errors'
import type { LlmDraftInput, LlmDraftOutput, LlmPort, PortHealth } from '@/ports'
import { healthy, unhealthy } from '@/ports'

import { SYSTEM_PROMPT, buildUserPrompt, looksLikeDraft } from './prompt'

const NAME = 'anthropic'

let client: Anthropic | null = null

const getClient = (): Anthropic => {
  const apiKey = env.ANTHROPIC_API_KEY
  if (!apiKey) {
    throw misconfigured({
      message: 'LLM_ADAPTER=anthropic requires ANTHROPIC_API_KEY',
      details: { adapter: NAME },
    })
  }
  client ??= new Anthropic({ apiKey, maxRetries: 1 })
  return client
}

export const anthropicLlm: LlmPort = {
  name: NAME,
  leftPremises: true,

  async draftSummary(input: LlmDraftInput, signal?: AbortSignal): Promise<LlmDraftOutput> {
    const startedAt = performance.now()

    const message = await getClient().messages.create(
      {
        model: env.ANTHROPIC_MODEL,
        max_tokens: 1_500,
        temperature: 0.2,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: buildUserPrompt(input) }],
      },
      signal ? { signal } : {},
    )

    const text = message.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n')
      .trim()

    if (!looksLikeDraft(text)) {
      throw adapterContractViolation({
        message: `${NAME}: model returned no usable draft`,
        details: { adapter: NAME, model: env.ANTHROPIC_MODEL, length: text.length },
      })
    }

    return {
      text,
      provenance: { adapter: NAME, modelId: message.model, leftPremises: true },
      durationMs: Math.round(performance.now() - startedAt),
    }
  },

  async health(): Promise<PortHealth> {
    if (!env.ANTHROPIC_API_KEY) return unhealthy(NAME, 'ANTHROPIC_API_KEY is not set')
    return healthy(NAME, null, 'configured; not probed, because a probe is a billable call')
  },
}
