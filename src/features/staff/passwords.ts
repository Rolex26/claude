/**
 * Staff password hashing — scrypt, from the Node standard library.
 *
 * ── Read this before using it ────────────────────────────────────────────────
 * The intended authentication path for a real deployment is the hospital's own identity
 * provider (§8 assumes existing infrastructure), with `mk_staff.passwordHash` left NULL
 * and the row holding only the mapping from that identity to a MediKiosk role. This file
 * exists for the demo and for small clinics that have no IdP. It is not the recommended
 * configuration and the schema header says so too.
 *
 * ── Why scrypt and not Argon2id ──────────────────────────────────────────────
 * Argon2id is the better choice on the merits and it is what a hospital with a security
 * team should use. scrypt is used here because it ships in `node:crypto`: adding a native
 * dependency for the fallback path of an optional feature means every deployment — including
 * every IdP-backed one that will never store a password — needs a compiler in its build
 * image. scrypt with these parameters is a memory-hard KDF and is a genuinely acceptable
 * answer, not a shortcut. Swapping in Argon2id is a change to two functions in this file,
 * and the stored format carries its own algorithm tag so old hashes keep verifying.
 *
 * ── Parameters ──────────────────────────────────────────────────────────────
 * N=2^15, r=8, p=1 — roughly 32 MiB and ~100ms per hash on ordinary hardware. `maxmem`
 * has to be raised explicitly because Node's default 32 MiB limit is *below* what these
 * parameters need, and the failure is a thrown error rather than a silently weaker hash.
 *
 * ── Format ──────────────────────────────────────────────────────────────────
 * `scrypt$N$r$p$<salt-b64>$<hash-b64>`. Self-describing, so the parameters can be raised
 * later without invalidating existing hashes, and greppable in a database dump. Not
 * `Encrypted`-branded: a password hash is not decryptable data and encrypting it would be
 * a category error.
 */

import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>

const ALGORITHM = 'scrypt'
const COST = 2 ** 15
const BLOCK_SIZE = 8
const PARALLELISM = 1
const KEY_BYTES = 32
const SALT_BYTES = 16

/** 128 × N × r bytes is the documented requirement; doubled for headroom. */
const MAX_MEM = 256 * COST * BLOCK_SIZE

const derive = (password: string, salt: Buffer): Promise<Buffer> =>
  scrypt(password.normalize('NFKC'), salt, KEY_BYTES, {
    N: COST,
    r: BLOCK_SIZE,
    p: PARALLELISM,
    maxmem: MAX_MEM,
  })

/**
 * `NFKC` normalisation before hashing.
 *
 * A password typed with a Devanagari or Tamil keyboard can arrive in more than one
 * Unicode encoding of the same visible characters, and a byte comparison would reject a
 * correct password. Applied identically in `hashPassword` and `verifyPassword`, which is
 * the only way it is safe.
 */
export const hashPassword = async (password: string): Promise<string> => {
  const salt = randomBytes(SALT_BYTES)
  const key = await derive(password, salt)
  return [
    ALGORITHM,
    String(COST),
    String(BLOCK_SIZE),
    String(PARALLELISM),
    salt.toString('base64'),
    key.toString('base64'),
  ].join('$')
}

/**
 * Verify a password against a stored hash.
 *
 * Returns false for a malformed or unknown-algorithm hash rather than throwing: a corrupt
 * row is a failed login, not a 500, and a login endpoint that behaves differently for a
 * corrupt row than for a wrong password is an account enumeration oracle.
 */
export const verifyPassword = async (password: string, stored: string): Promise<boolean> => {
  const parts = stored.split('$')
  if (parts.length !== 6) return false

  const [algorithm, cost, blockSize, parallelism, saltB64, hashB64] = parts
  if (algorithm !== ALGORITHM) return false
  if (saltB64 === undefined || hashB64 === undefined) return false

  const N = Number(cost)
  const r = Number(blockSize)
  const p = Number(parallelism)
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false
  /**
   * An upper bound on the stored cost, checked before the KDF runs. Without it a row
   * carrying `N=2^40` — from a corrupted dump or a hostile restore — would make one login
   * attempt exhaust the process's memory. The parameters come from the database, so they
   * are input.
   */
  if (N < 2 ** 12 || N > 2 ** 20 || r < 1 || r > 32 || p < 1 || p > 16) return false

  const salt = Buffer.from(saltB64, 'base64')
  const expected = Buffer.from(hashB64, 'base64')
  if (salt.length === 0 || expected.length === 0) return false

  try {
    const actual = await scrypt(password.normalize('NFKC'), salt, expected.length, {
      N,
      r,
      p,
      maxmem: Math.max(MAX_MEM, 256 * N * r),
    })
    return actual.length === expected.length && timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

/**
 * Should this hash be re-computed on the next successful login?
 *
 * True when the stored parameters are weaker than the current ones. The caller decides
 * whether to act on it; `authenticate` in the repository does, transparently, because a
 * password upgrade the user has to be told about is a password upgrade that never happens.
 */
export const needsRehash = (stored: string): boolean => {
  const parts = stored.split('$')
  if (parts.length !== 6) return true
  const [algorithm, cost, blockSize, parallelism] = parts
  if (algorithm !== ALGORITHM) return true
  return (
    Number(cost) < COST || Number(blockSize) < BLOCK_SIZE || Number(parallelism) < PARALLELISM
  )
}
