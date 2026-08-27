import type { Port } from './types'

export type AbhaOtpChallenge = {
  readonly txnId: string
  readonly maskedTarget: string
  readonly expiresInSeconds: number
}

export type AbhaVerified = {
  readonly abhaAddress: string
}

export type AbhaPort = Port & {
  requestOtp(abhaAddress: string, signal?: AbortSignal): Promise<AbhaOtpChallenge>
  verifyOtp(txnId: string, otp: string, signal?: AbortSignal): Promise<AbhaVerified>
}
