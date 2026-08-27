/**
 * The kiosk access code.
 *
 * Six characters a patient hears in a noisy OPD, writes on a slip, and keys back into
 * a panel an hour later. Every decision here follows from that sentence rather than
 * from cryptographic tidiness.
 *
 * ── The alphabet ─────────────────────────────────────────────────────────────
 * 31 characters: A–Z minus I, L and O, plus 2–9. Dropped because they collide when
 * spoken or read — O/0, I/1/l, and there is no 0 or 1 to collide with. `ACCESS_CODE_
 * ALPHABET` in `src/lib/validation/primitives.ts` is the same string and the
 * validator rejects anything outside it, so a code minted here always parses there.
 *
 * ── The entropy, stated honestly ─────────────────────────────────────────────
 * 31^6 ≈ 8.9 × 10^8, about 29.7 bits. That is NOT enough to be a bearer credential on
 * its own and this file does not pretend otherwise. What makes it safe is the
 * combination:
 *
 *   - The code is only valid while the intake is open. An accepted or erased intake
 *     refuses resumption, so the guessable window is one clinic session, not forever.
 *   - `/api/intake/resume` is rate-limited on a dedicated bucket with `onError:
 *     'deny'`, so an unreachable Redis means refusal rather than unlimited guesses.
 *   - Codes are drawn from the CSPRNG, never sequential. A sequential code would let
 *     anyone who saw one slip enumerate the day's patients, which is the actual threat
 *     in a waiting room — far more likely than a brute-force.
 *
 * A collision is possible and handled by retrying against the unique index rather than
 * by pre-checking: at a few hundred codes per day against 8.9 × 10^8 the birthday
 * probability is negligible, and a SELECT-then-INSERT would be a race anyway.
 *
 * ── Why not a longer code ────────────────────────────────────────────────────
 * Because the failure mode of eight characters is a patient who cannot read their own
 * slip back, and that failure costs a re-interview. §5's honesty rule applies to
 * security too: the right move is to state the 29.7 bits and defend it with the
 * throttle, not to inflate the number and call it solved.
 */

import { randomInt } from 'node:crypto'

import { ACCESS_CODE_ALPHABET } from '@/lib/validation/primitives'

export const ACCESS_CODE_LENGTH = 6

/**
 * `randomInt`, not `Math.random()` and not `randomBytes() % 31`.
 *
 * `randomBytes(1)[0] % 31` is biased: 256 is not a multiple of 31, so the first 8
 * letters of the alphabet come up slightly more often. Node's `randomInt` does the
 * rejection sampling to make the distribution uniform, which is exactly the sort of
 * detail that is invisible in testing and real in aggregate.
 */
export const mintAccessCode = (): string => {
  let code = ''
  for (let index = 0; index < ACCESS_CODE_LENGTH; index += 1) {
    code += ACCESS_CODE_ALPHABET[randomInt(ACCESS_CODE_ALPHABET.length)]
  }
  return code
}

/**
 * The code as printed on the slip: `4F7-K2M`.
 *
 * Grouped because a human copying six unbroken characters loses their place, and the
 * validator strips spaces and dashes before checking, so the printed form and the
 * typed form do not have to match.
 */
export const formatAccessCode = (code: string): string =>
  `${code.slice(0, 3)}-${code.slice(3)}`
