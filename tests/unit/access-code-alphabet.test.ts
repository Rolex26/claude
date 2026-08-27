import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  ACCESS_CODE_LENGTH,
  formatAccessCode,
  mintAccessCode,
} from '@/features/intake/access-code'
import { ACCESS_CODE_ALPHABET, accessCode } from '@/lib/validation/primitives'

/**
 * The access-code alphabet, asserted identical in the three places it is spelled out.
 *
 * `welcome-screen.tsx` duplicates the alphabet as a `CODE_KEYS` literal rather than
 * importing it, and says so in a comment: importing `primitives.ts` would pull zod into the
 * kiosk's keypad bundle, and the keypad is the one control that must render when a kiosk
 * browser has no touch keyboard configured. That duplication is a deliberate trade with a
 * failure mode — the two strings drift, and a patient keys a character the on-screen pad
 * offers that the validator then rejects, on the resume screen, which is the one screen
 * reached only by a patient who has already been interrupted once.
 *
 * This is the gate the comment promises. It reads the client component as text rather than
 * importing it, for the same reason the component does not import the validator: pulling a
 * `'use client'` zustand component into a node test is neither necessary nor clean when the
 * thing under test is a string literal.
 */

const welcomeSource = readFileSync(
  join(
    import.meta.dirname,
    '..',
    '..',
    'src',
    'components',
    'kiosk',
    'flow',
    'welcome-screen.tsx',
  ),
  'utf8',
)

describe('the access-code alphabet does not drift', () => {
  it('is exactly the unambiguous set, with none of the confusable characters', () => {
    expect(ACCESS_CODE_ALPHABET).toBe('ABCDEFGHJKMNPQRSTUVWXYZ23456789')
    for (const confusable of ['I', 'L', 'O', '0', '1']) {
      expect(ACCESS_CODE_ALPHABET).not.toContain(confusable)
    }
  })

  it('matches the CODE_KEYS literal in the welcome screen', () => {
    const match = welcomeSource.match(/const CODE_KEYS = '([^']*)'\.split\(''\)/)
    const literal = match?.[1]
    expect(literal, 'CODE_KEYS literal not found in welcome-screen.tsx').toBeDefined()
    expect(literal).toBe(ACCESS_CODE_ALPHABET)
  })

  it('matches the CODE_LENGTH constant in the welcome screen', () => {
    const match = welcomeSource.match(/const CODE_LENGTH = (\d+)/)
    const literal = match?.[1]
    expect(literal, 'CODE_LENGTH not found in welcome-screen.tsx').toBeDefined()
    expect(Number(literal)).toBe(ACCESS_CODE_LENGTH)
  })
})

/**
 * The property that actually matters: a minted code always parses. This is the whole reason
 * the alphabets must agree — a code the front desk reads out has to survive the validator
 * the resume endpoint runs. A thousand samples is cheap and covers the alphabet many times
 * over.
 */
describe('minted codes round-trip through the validator', () => {
  it('every minted code parses, at the right length, from the right alphabet', () => {
    for (let i = 0; i < 1_000; i += 1) {
      const code = mintAccessCode()
      expect(code).toHaveLength(ACCESS_CODE_LENGTH)
      const parsed = accessCode.safeParse(code)
      expect(parsed.success, `mintAccessCode produced an invalid code: ${code}`).toBe(true)
    }
  })

  /**
   * The validator upcases and strips its input, so the printed grouped form — `4F7-K2M` —
   * must parse to the same code the bare form does. If it did not, a patient copying the
   * slip exactly as printed would be told their own code is wrong.
   */
  it('accepts the printed grouped form and the lowercased form', () => {
    for (let i = 0; i < 200; i += 1) {
      const code = mintAccessCode()
      expect(accessCode.safeParse(formatAccessCode(code)).success).toBe(true)
      expect(accessCode.safeParse(code.toLowerCase()).success).toBe(true)
    }
  })

  it('rejects a code that contains a dropped character', () => {
    expect(accessCode.safeParse('ABCDE0').success).toBe(false)
    expect(accessCode.safeParse('ABCDEI').success).toBe(false)
    expect(accessCode.safeParse('ABCDEL').success).toBe(false)
  })
})
