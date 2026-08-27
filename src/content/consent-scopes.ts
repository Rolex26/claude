/**
 * The consent switches, in the order they appear, paired with their copy.
 *
 * One list drives the consent scene, the resume path's restore, and the initial
 * all-off state. A second list would eventually disagree with this one, and the way
 * that failure presents is a switch the patient never saw being sent as a decision.
 *
 * ── Why the scope strings are literals and not `CONSENT_SCOPE` ───────────────
 * `CONSENT_SCOPE` lives in `db/schema/consent.ts`, which imports
 * `drizzle-orm/pg-core`. Importing the value here would drag the Postgres schema
 * builder into the browser bundle for the sake of five short strings.
 *
 * So the strings are written out, and `satisfies readonly ConsentScopeCopy[]` with a
 * TYPE-only import of `ConsentScope` checks every one of them against the database
 * enum at compile time. Rename a scope in the schema and this file stops compiling.
 * The bundle stays clean and the drift is still caught — the check is the same one,
 * moved from runtime to the type system.
 *
 * ── Order is a consent decision, not a layout preference ─────────────────────
 * `voice_input` is first because `audio_retention` is meaningless without it, and a
 * patient who reads "keep the recording" before "let me speak" is being asked about
 * a thing that does not exist yet. `ai_summary` is last because it is the one that
 * needs the most reading, and burying it above four easier switches invites a
 * patient to tap through it.
 */

import type { ConsentScope } from '@/db/schema'
import type { UI } from './ui'

type ConsentCopyKey = keyof (typeof UI)['consent']

export type ConsentScopeCopy = {
  readonly scope: ConsentScope
  /** Key into `UI.consent` for the switch label. */
  readonly label: ConsentCopyKey
  /** Key into `UI.consent` for the one sentence under it. */
  readonly why: ConsentCopyKey
  /**
   * The scope this one is meaningless without.
   *
   * The UI disables a dependent switch while its parent is off, and turns it off when
   * the parent is turned off. It is not a server rule — the API accepts any
   * combination and records exactly what it is sent, because a receipt that says
   * "audio retention granted" for an intake with no voice consent is a true record of
   * a confused screen, and silently rewriting it would hide that.
   */
  readonly requires: ConsentScope | null
}

export const CONSENT_SCOPES = [
  { scope: 'voice_input', label: 'voiceInput', why: 'voiceInputWhy', requires: null },
  {
    scope: 'audio_retention',
    label: 'audioRetention',
    why: 'audioRetentionWhy',
    requires: 'voice_input',
  },
  {
    scope: 'document_upload',
    label: 'documentUpload',
    why: 'documentUploadWhy',
    requires: null,
  },
  { scope: 'abha_linkage', label: 'abhaLinkage', why: 'abhaLinkageWhy', requires: null },
  { scope: 'ai_summary', label: 'aiSummary', why: 'aiSummaryWhy', requires: null },
] as const satisfies readonly ConsentScopeCopy[]

export type ConsentGrants = Readonly<Record<ConsentScope, boolean>>

/**
 * The starting state: everything off (§8).
 *
 * Written out rather than derived from `CONSENT_SCOPES`, so the annotation makes a
 * missing scope a type error. A derived version would produce a record missing a key
 * and only fail where it was read, which under `noUncheckedIndexedAccess` reads as
 * `undefined` and renders as "off" — the right answer reached by accident, which is
 * not a thing to rely on for consent.
 */
export const NO_CONSENT: ConsentGrants = {
  voice_input: false,
  audio_retention: false,
  document_upload: false,
  abha_linkage: false,
  ai_summary: false,
}

/** The scopes a dependent switch turns off with it, resolved from `requires`. */
export const dependentsOf = (scope: ConsentScope): readonly ConsentScope[] =>
  CONSENT_SCOPES.filter((entry) => entry.requires === scope).map((entry) => entry.scope)
