import { env } from '@/lib/env'
import { adapterContractViolation } from '@/lib/errors'
import type { LlmDraftInput, LlmDraftOutput, LlmPort, PortHealth } from '@/ports'
import { healthy, unhealthy } from '@/ports'

import { httpJson } from '../http'
import { SYSTEM_PROMPT, buildUserPrompt, looksLikeDraft } from './prompt'

const NAME = 'ollama'

type ChatResponse = {
  message?: { content?: string }
  done?: boolean
}

type TagsResponse = {
  models?: readonly { name?: string }[]
}

export const ollamaLlm: LlmPort = {
  name: NAME,
  leftPremises: false,

  async draftSummary(input: LlmDraftInput, signal?: AbortSignal): Promise<LlmDraftOutput> {
    const startedAt = performance.now()

    const response = await httpJson<ChatResponse>({
      adapter: NAME,
      url: new URL('/api/chat', env.OLLAMA_BASE_URL).toString(),
      body: {
        model: env.OLLAMA_MODEL,
        stream: false,
        keep_alive: '10m',
        options: { temperature: 0.2, num_ctx: 8192 },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: buildUserPrompt(input) },
        ],
      },
      timeoutMs: env.OLLAMA_TIMEOUT_MS,
      signal,
    })

    const text = response.message?.content?.trim() ?? ''
    if (!looksLikeDraft(text)) {
      throw adapterContractViolation({
        message: `${NAME}: model returned no usable draft`,
        details: { adapter: NAME, model: env.OLLAMA_MODEL, length: text.length },
      })
    }

    return {
      text,
      provenance: { adapter: NAME, modelId: env.OLLAMA_MODEL, leftPremises: false },
      durationMs: Math.round(performance.now() - startedAt),
    }
  },

  async health(signal?: AbortSignal): Promise<PortHealth> {
    const startedAt = performance.now()
    try {
      const tags = await httpJson<TagsResponse>({
        adapter: NAME,
        url: new URL('/api/tags', env.OLLAMA_BASE_URL).toString(),
        method: 'GET',
        timeoutMs: 5_000,
        signal,
      })
      const names = (tags.models ?? []).map((model) => model.name).filter((n): n is string => !!n)
      const latencyMs = Math.round(performance.now() - startedAt)
      if (!names.includes(env.OLLAMA_MODEL)) {
        return unhealthy(NAME, `model ${env.OLLAMA_MODEL} is not pulled on this host`)
      }
      return healthy(NAME, latencyMs)
    } catch (error) {
      return unhealthy(NAME, error instanceof Error ? error.message : 'unreachable')
    }
  },
}
