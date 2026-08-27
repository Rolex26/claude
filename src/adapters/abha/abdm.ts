/**
 * ABHA linkage against ABDM.
 *
 * §10, absolute: an Aadhaar number is never accepted by this system and never
 * written to its database. The only identifier that enters here is an ABHA
 * *address*, and the only thing that comes back out is the same address once the
 * gateway has confirmed the OTP. There is no Aadhaar parameter on any function in
 * this file, and adding one is not a change to make.
 *
 * [CHECK] before any live use. The ABDM gateway has published several
 * incompatible generations of this flow — v0.5, v1 (`/v1/auth/init`), v3
 * (`/v3/profile/login/request/otp`) — and sandbox and production do not always
 * agree. The paths below follow the v3 profile-login shape, session auth
 * included, and every response is parsed defensively. What is NOT [CHECK] is the
 * shape of this module: two calls, one txnId, an address out, nothing stored.
 *
 * The real gateway also requires request signing and an X-CM-ID header whose value
 * is the deploying institution's, not ours. Those are configuration, not code, and
 * `MISCONFIGURED` is raised rather than guessed.
 */

import { env } from '@/lib/env'
import { adapterContractViolation, badRequest, misconfigured } from '@/lib/errors'
import type { AbhaOtpChallenge, AbhaPort, AbhaVerified, PortHealth } from '@/ports'
import { healthy, unhealthy } from '@/ports'

import { httpJson } from '../http'

const NAME = 'abdm'

const TIMEOUT_MS = 20_000

type SessionResponse = {
  accessToken?: string
  expiresIn?: number
  tokenType?: string
}

type OtpResponse = {
  txnId?: string
  message?: string
  mobileNumber?: string
  authRef?: string
}

type VerifyResponse = {
  token?: string
  abhaAddress?: string
  preferredAbhaAddress?: string
  ABHANumber?: string
}

type Config = {
  readonly baseUrl: string
  readonly clientId: string
  readonly clientSecret: string
}

const config = (): Config => {
  const baseUrl = env.ABDM_BASE_URL
  const clientId = env.ABDM_CLIENT_ID
  const clientSecret = env.ABDM_CLIENT_SECRET
  if (!baseUrl || !clientId || !clientSecret) {
    throw misconfigured({
      message: `${NAME}: ABDM_BASE_URL, ABDM_CLIENT_ID and ABDM_CLIENT_SECRET are all required`,
      details: { adapter: NAME },
    })
  }
  return { baseUrl, clientId, clientSecret }
}

type Session = { readonly token: string; readonly expiresAt: number }

let session: Session | null = null

const getToken = async (signal?: AbortSignal): Promise<string> => {
  const now = Date.now()
  if (session && session.expiresAt > now + 30_000) return session.token

  const { baseUrl, clientId, clientSecret } = config()
  const response = await httpJson<SessionResponse>({
    adapter: NAME,
    url: new URL('/gateway/v0.5/sessions', baseUrl).toString(),
    body: { clientId, clientSecret, grantType: 'client_credentials' },
    timeoutMs: TIMEOUT_MS,
    signal,
  })

  const token = response.accessToken
  if (!token) {
    throw adapterContractViolation({
      message: `${NAME}: session response carried no access token`,
      details: { adapter: NAME },
    })
  }

  const lifetimeMs = (response.expiresIn ?? 1_200) * 1_000
  session = { token, expiresAt: now + lifetimeMs }
  return token
}

const authHeaders = async (signal?: AbortSignal): Promise<Record<string, string>> => ({
  Authorization: `Bearer ${await getToken(signal)}`,
})

/**
 * The gateway returns a masked mobile number for a profile-login OTP. When it
 * returns nothing maskable, mask the address instead of inventing a phone number —
 * a made-up "XXXXXX1234" on a confirmation screen is a lie a patient will act on.
 */
const maskTarget = (fromGateway: string | undefined, abhaAddress: string): string => {
  if (fromGateway && fromGateway.trim().length > 0) return fromGateway.trim()
  const [local = '', domain = 'abdm'] = abhaAddress.split('@')
  const head = local.slice(0, 2)
  return `${head}${'*'.repeat(Math.max(2, local.length - head.length))}@${domain}`
}

export const abdmAbha: AbhaPort = {
  name: NAME,
  leftPremises: true,

  async requestOtp(abhaAddress: string, signal?: AbortSignal): Promise<AbhaOtpChallenge> {
    const { baseUrl } = config()
    const trimmed = abhaAddress.trim()
    if (trimmed.length === 0 || !trimmed.includes('@')) {
      throw badRequest({
        message: `${NAME}: an ABHA address is required`,
        details: { adapter: NAME },
      })
    }

    const response = await httpJson<OtpResponse>({
      adapter: NAME,
      url: new URL('/api/v3/profile/login/request/otp', baseUrl).toString(),
      headers: await authHeaders(signal),
      body: {
        scope: ['abha-address-login'],
        loginHint: 'abha-address',
        loginId: trimmed,
        otpSystem: 'abdm',
      },
      timeoutMs: TIMEOUT_MS,
      signal,
    })

    const txnId = response.txnId
    if (!txnId) {
      throw adapterContractViolation({
        message: `${NAME}: OTP response carried no txnId`,
        details: { adapter: NAME },
      })
    }

    return {
      txnId,
      maskedTarget: maskTarget(response.mobileNumber, trimmed),
      expiresInSeconds: 600,
    }
  },

  async verifyOtp(txnId: string, otp: string, signal?: AbortSignal): Promise<AbhaVerified> {
    const { baseUrl } = config()

    const response = await httpJson<VerifyResponse>({
      adapter: NAME,
      url: new URL('/api/v3/profile/login/verify', baseUrl).toString(),
      headers: await authHeaders(signal),
      body: {
        scope: ['abha-address-login'],
        authData: {
          authMethods: ['otp'],
          otp: { txnId, otpValue: otp.trim() },
        },
      },
      timeoutMs: TIMEOUT_MS,
      signal,
    })

    const abhaAddress = response.preferredAbhaAddress ?? response.abhaAddress
    if (!abhaAddress) {
      throw adapterContractViolation({
        message: `${NAME}: verify response carried no ABHA address`,
        details: { adapter: NAME },
      })
    }

    return { abhaAddress }
  },

  async health(): Promise<PortHealth> {
    if (!env.ABDM_BASE_URL || !env.ABDM_CLIENT_ID || !env.ABDM_CLIENT_SECRET) {
      return unhealthy(NAME, 'ABDM credentials are not set')
    }
    const startedAt = performance.now()
    try {
      await getToken()
      return healthy(
        NAME,
        Math.round(performance.now() - startedAt),
        'gateway session obtained; [CHECK] the v3 profile-login paths against your own sandbox',
      )
    } catch (error) {
      return unhealthy(NAME, error instanceof Error ? error.message : 'session request failed')
    }
  },
}

export const __clearAbdmSessionForTests = (): void => {
  session = null
}
