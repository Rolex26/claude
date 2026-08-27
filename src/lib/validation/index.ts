/**
 * The validation barrel.
 *
 * A route handler imports from `@/lib/validation` and gets the primitives, the upload
 * gate and the request-body schemas together. There is no re-export of `zod` itself:
 * a handler that reaches for `z.string()` directly has skipped the bounded-length
 * rule in `primitives.ts`, and making that import visible in the diff is the point.
 */

export * from './primitives'
export * from './uploads'
export * from './schemas'
