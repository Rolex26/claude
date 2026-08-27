/**
 * The rate limiter's Lua script, on its own so there can only ever be one copy.
 *
 * It lives apart from `src/lib/rate-limit.ts` for a specific reason: the
 * development stand-in Redis in `src/lib/dev-store/` has to recognise this exact
 * script to answer an `EVAL` for it, and it must do so without importing
 * `rate-limit.ts` — that module pulls in `src/lib/redis.ts`, which opens a TCP
 * connection at module scope, and the stand-in has to finish starting *before*
 * anything tries to connect to it.
 *
 * The alternative was a second copy of the Lua in the dev-store plus a drift test
 * to keep them equal. A shared constant makes the drift impossible instead of
 * detectable, which is the better of the two.
 *
 * This file must stay import-free. That is the whole point of it.
 */

/**
 * INCR, then EXPIRE only on the first increment, then report the TTL.
 *
 * Setting the TTL unconditionally would slide the window forever under sustained
 * load and the counter would never reset. `pcall` is not needed: every command here
 * is valid on any type this key can hold, because only this script writes it.
 */
export const RATE_LIMIT_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return { current, redis.call('TTL', KEYS[1]) }
`
