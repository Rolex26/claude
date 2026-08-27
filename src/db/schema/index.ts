/**
 * The schema barrel.
 *
 * `drizzle.config.ts` points at the DIRECTORY, so drizzle-kit picks up every file
 * here on its own; this re-export exists for the application and the query builder,
 * which want one import and the relations wired together.
 *
 * The files are split along the erasure boundary on purpose (§8 Module D), and the
 * split is meant to be felt when adding a column — you have to decide which file,
 * which is to say which side of the erasure line, a new piece of data lives on:
 *
 *   consent.ts    append-only receipts. NO personal data. Survives erasure.
 *   intake.ts     the spine + identity + answers. Erasable PHI.
 *   clinical.ts   documents, audio, summary, codes, red flags. Erasable PHI.
 *   staff.ts      accounts. Neither PHI nor a receipt; deactivated, not erased.
 *   audit.ts      who-did-what. IDs only, no PHI. Outlives the data it references.
 */

export * from './consent'
export * from './intake'
export * from './clinical'
export * from './staff'
export * from './audit'
