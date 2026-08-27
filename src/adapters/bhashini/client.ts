/**
 * The shared Bhashini client.
 *
 * Bhashini is two services, not one. You authenticate to ULCA to discover a
 * pipeline for a (task, language) pair; ULCA answers with a Dhruva endpoint and a
 * short-lived inference key; you then call Dhruva. Both hops leave the hospital
 * network, which is why every adapter built on this file reports
 * `leftPremises: true` and why none of them is a default in `.env.example`.
 *
 * [CHECK] The request and response envelopes below match the published ULCA /
 * Dhruva pipeline contract, but Bhashini has changed field names before without
 * versioning the endpoint. Every response is parsed defensively and a shape we do
 * not recognise raises ADAPTER_CONTRACT_VIOLATION rather than returning ''.
 */

import { env } from '@/lib/env'
import { adapterContractViolation, misconfigured } from '@/lib/errors'
import type { LanguageCode } from '@/lib/i18n/languages'

import { httpJson } from '../http'

export const BHASHINI_TASK = {
  asr: 'asr',
  tts: 'tts',
  translation: 'translation',
  ocr: 'ocr',
} as const

export type BhashiniTask = (typeof BHASHINI_TASK)[keyof typeof BHASHINI_TASK]

export type BhashiniPipeline = {
  readonly task: BhashiniTask
  readonly language: LanguageCode
  readonly serviceId: string | null
  readonly inferenceUrl: string
  readonly authHeaderName: string
  readonly authHeaderValue: string
}

type PipelineConfigResponse = {
  pipelineResponseConfig?: readonly {
    taskType?: string
    config?: readonly {
      serviceId?: string
      modelId?: string
    }[]
  }[]
  pipelineInferenceAPIEndPoint?: {
    callbackUrl?: string
    inferenceApiKey?: { name?: string; value?: string }
  }
}

export type InferenceResponse = {
  pipelineResponse?: readonly {
    taskType?: string
    output?: readonly { source?: string; target?: string }[]
    audio?: readonly { audioContent?: string }[]
  }[]
}

type Credentials = {
  readonly userId: string
  readonly ulcaApiKey: string
}

const credentials = (adapter: string): Credentials => {
  const userId = env.BHASHINI_USER_ID
  const ulcaApiKey = env.BHASHINI_ULCA_API_KEY
  if (!userId || !ulcaApiKey) {
    throw misconfigured({
      message: `${adapter}: BHASHINI_USER_ID and BHASHINI_ULCA_API_KEY are both required`,
      details: { adapter },
    })
  }
  return { userId, ulcaApiKey }
}

export const hasBhashiniCredentials = (): boolean =>
  env.BHASHINI_USER_ID !== undefined && env.BHASHINI_ULCA_API_KEY !== undefined

/**
 * Bhashini keys languages by ISO 639-1, and by 639-3 for the two we declare but
 * do not ship. Our registry already uses exactly those codes, so this is identity
 * — it exists so that a future divergence has one place to live.
 */
export const bhashiniLanguage = (locale: LanguageCode): string => locale

const cache = new Map<string, BhashiniPipeline>()

export const resolvePipeline = async (
  adapter: string,
  task: BhashiniTask,
  language: LanguageCode,
  signal?: AbortSignal,
): Promise<BhashiniPipeline> => {
  const cacheKey = `${task}:${language}`
  const cached = cache.get(cacheKey)
  if (cached) return cached

  const { userId, ulcaApiKey } = credentials(adapter)

  const response = await httpJson<PipelineConfigResponse>({
    adapter,
    url: env.BHASHINI_CONFIG_URL,
    headers: { userID: userId, ulcaApiKey },
    body: {
      pipelineTasks: [
        { taskType: task, config: { language: { sourceLanguage: bhashiniLanguage(language) } } },
      ],
      pipelineRequestConfig: { pipelineId: env.BHASHINI_PIPELINE_ID },
    },
    timeoutMs: env.BHASHINI_TIMEOUT_MS,
    signal,
  })

  const endpoint = response.pipelineInferenceAPIEndPoint
  const headerName = endpoint?.inferenceApiKey?.name
  const headerValue = endpoint?.inferenceApiKey?.value
  if (!headerName || !headerValue) {
    throw adapterContractViolation({
      message: `${adapter}: ULCA returned no inference key`,
      details: { adapter, task, pipelineId: env.BHASHINI_PIPELINE_ID },
    })
  }

  const forTask = (response.pipelineResponseConfig ?? []).find(
    (entry) => entry.taskType === task,
  )
  const serviceId = forTask?.config?.[0]?.serviceId ?? null

  const pipeline: BhashiniPipeline = {
    task,
    language,
    serviceId,
    inferenceUrl: endpoint?.callbackUrl ?? env.BHASHINI_INFERENCE_URL,
    authHeaderName: headerName,
    authHeaderValue: headerValue,
  }
  cache.set(cacheKey, pipeline)
  return pipeline
}

export const infer = async (
  adapter: string,
  pipeline: BhashiniPipeline,
  body: unknown,
  signal?: AbortSignal,
): Promise<InferenceResponse> => {
  const headers: Record<string, string> = {
    [pipeline.authHeaderName]: pipeline.authHeaderValue,
  }
  const inferenceKey = env.BHASHINI_INFERENCE_API_KEY
  if (inferenceKey) headers.Authorization = inferenceKey

  return httpJson<InferenceResponse>({
    adapter,
    url: pipeline.inferenceUrl,
    headers,
    body,
    timeoutMs: env.BHASHINI_TIMEOUT_MS,
    signal,
  })
}

export const firstText = (response: InferenceResponse, task: BhashiniTask): string | null => {
  const entry =
    (response.pipelineResponse ?? []).find((candidate) => candidate.taskType === task) ??
    (response.pipelineResponse ?? [])[0]
  const output = entry?.output?.[0]
  const text = output?.source ?? output?.target ?? null
  return text === null ? null : text.trim()
}

export const firstAudio = (response: InferenceResponse, task: BhashiniTask): string | null => {
  const entry =
    (response.pipelineResponse ?? []).find((candidate) => candidate.taskType === task) ??
    (response.pipelineResponse ?? [])[0]
  return entry?.audio?.[0]?.audioContent ?? null
}

/**
 * A health probe that does not send anything a patient said.
 *
 * It resolves a pipeline and stops. That proves credentials, network path and
 * pipeline id, which is everything /api/health can honestly report without
 * putting words through a remote model to test it.
 */
export const probePipeline = async (
  adapter: string,
  task: BhashiniTask,
  language: LanguageCode,
  signal?: AbortSignal,
): Promise<{ serviceId: string | null }> => {
  const pipeline = await resolvePipeline(adapter, task, language, signal)
  return { serviceId: pipeline.serviceId }
}

export const __clearPipelineCacheForTests = (): void => {
  cache.clear()
}
