/**
 * The offline ABHA adapter.
 *
 * It runs the full two-step flow — request an OTP, verify it — entirely in memory,
 * so the linkage screen can be demonstrated and tested without an ABDM sandbox
 * account. Nothing is sent anywhere and nothing is persisted here.
 *
 * Three rules this file obeys because the real one must:
 *
 * 1. The OTP is never returned to the caller. A mock that answers with the code it
 *    just generated would let the client skip the step entirely, and that shortcut
 *    has a way of surviving into the adapter that replaces it. It is logged at
 *    debug instead, which is where a developer running a demo can find it.
 * 2. `maskedTarget` is masked. Even a fake phone number is shaped like a real one.
 * 3. No Aadhaar number appears anywhere in this file, because there is nowhere in
 *    this system that one may be typed.
 */

import { randomInt, randomUUID } from 'node:crypto'

import { badRequest, notFound } from '@/lib/errors'
import { safeEqual } from '@/lib/crypto'
import { logger } from '@/lib/logger'
import type { AbhaOtpChallenge, AbhaPort, AbhaVerified, PortHealth } from '@/ports'
import { healthy } from '@/ports'

const NAME = 'mock'

const TTL_SECONDS = 300

/**
 * ABHA addresses look like `name@abdm`. Deliberately permissive on the local part
 * and strict about the shape, because a mock that accepts anything teaches the UI
 * to send anything.
 */
const ABHA_ADDRESS = /^[a-z0-9](?:[a-z0-9._-]{1,48})[a-z0-9]@[a-z]{3,10}$/i

type Challenge = {
  readonly abhaAddress: string
  readonly otp: string
  readonly expiresAt: number
  attempts: number
}

const challenges = new Map<string, Challenge>()

const MAX_ATTEMPTS = 5

const sweep = (now: number): void => {
  for (const [txnId, challenge] of challenges) {
    if (challenge.expiresAt <= now) challenges.delete(txnId)
  }
}

const maskAddress = (abhaAddress: string): string => {
  const [local = '', domain = 'abdm'] = abhaAddress.split('@')
  const head = local.slice(0, 2)
  const tail = local.length > 3 ? local.slice(-1) : ''
  return `${head}${'*'.repeat(Math.max(2, local.length - head.length - tail.length))}${tail}@${domain}`
}

export const mockAbha: AbhaPort = {
  name: NAME,
  leftPremises: false,

  async requestOtp(abhaAddress: string): Promise<AbhaOtpChallenge> {
    const now = Date.now()
    sweep(now)

    const trimmed = abhaAddress.trim()
    if (!ABHA_ADDRESS.test(trimmed)) {
      throw badRequest({
        message: `${NAME}: not a well-formed ABHA address`,
        details: { adapter: NAME },
      })
    }

    const txnId = randomUUID()
    const otp = String(randomInt(0, 1_000_000)).padStart(6, '0')
    challenges.set(txnId, {
      abhaAddress: trimmed,
      otp,
      expiresAt: now + TTL_SECONDS * 1_000,
      attempts: 0,
    })

    logger.debug('mock ABHA challenge issued', { adapter: NAME, txnId, otp })

    return {
      txnId,
      maskedTarget: maskAddress(trimmed),
      expiresInSeconds: TTL_SECONDS,
    }
  },

  async verifyOtp(txnId: string, otp: string): Promise<AbhaVerified> {
    const now = Date.now()
    sweep(now)

    const challenge = challenges.get(txnId)
    if (!challenge) {
      throw notFound({
        message: `${NAME}: no live challenge for that transaction`,
        details: { adapter: NAME, txnId },
      })
    }

    challenge.attempts += 1
    if (challenge.attempts > MAX_ATTEMPTS) {
      challenges.delete(txnId)
      throw badRequest({
        message: `${NAME}: too many attempts on this transaction`,
        details: { adapter: NAME, txnId },
      })
    }

    if (!safeEqual(challenge.otp, otp.trim())) {
      throw badRequest({ message: `${NAME}: OTP did not match`, details: { adapter: NAME, txnId } })
    }

    challenges.delete(txnId)
    return { abhaAddress: challenge.abhaAddress }
  },

  async health(): Promise<PortHealth> {
    return healthy(NAME, 0, 'in-memory challenges; no ABDM call is made')
  },
}

export const __clearAbhaChallengesForTests = (): void => {
  challenges.clear()
}
