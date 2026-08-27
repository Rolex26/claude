/**
 * Consent receipts — the append-only ledger.
 *
 * `mk_consent_receipts` has no `updatedAt` and this file issues no UPDATE and no
 * DELETE. A withdrawal is a new row with `decision = 'withdrawn'`; the current state of
 * a scope is the latest row for that scope, and the history is everything before it.
 * That is the schema's rule (`src/db/schema/consent.ts`) and this is the only module
 * that writes the table, so the rule holds by construction rather than by review.
 *
 * ── No personal data crosses this boundary ───────────────────────────────────
 * A receipt carries an intake ref, a scope, a decision, a notice version, a hash, a
 * locale and a channel. `RecordDecisionsInput` has no field for a name, a phone or an
 * IP and adding one would be the bug — these rows deliberately survive erasure, so
 * anything personal written here would survive it too and turn the compliance artefact
 * into the leak.
 *
 * ── Reading current state, and why it is a fold and not a window function ────
 * `currentGrants` reads every receipt for an intake and folds latest-wins in memory.
 * A `DISTINCT ON (scope)` would be tidier SQL, and it is not worth it: an intake has
 * five scopes and at most a handful of changes of mind, so this is a few dozen rows on
 * the covering index at worst, and the fold is readable enough that the latest-wins
 * rule is obvious to whoever audits it next.
 *
 * Two receipts for one scope with the same timestamp would make the fold's outcome
 * arbitrary. Within a request that cannot happen — `consentDecisionsSchema` rejects a
 * duplicated scope in one body — and across requests the column is microsecond
 * timestamptz from two different transactions.
 *
 * ── Enforcement lives in `requireConsent`, not in the caller ─────────────────
 * Every operation gated by consent — ASR, audio retention, upload, ABHA, summary —
 * calls `requireConsent`, which throws `CONSENT_REQUIRED`. Consent is never inferred
 * from a previous visit and never defaulted to granted: an intake with no receipt for a
 * scope has not granted it (§9).
 */

import { and, asc, eq } from 'drizzle-orm'

import { db } from '@/db'
import {
  CONSENT_DECISION,
  CONSENT_SCOPE,
  consentReceipts,
  type ConsentDecision,
  type ConsentScope,
} from '@/db/schema'
import { AUDIT_ACTION, recordPatient, recordStaff } from '@/lib/audit'
import { consentRequired, validationFailed } from '@/lib/errors'
import type { LanguageCode } from '@/lib/i18n/languages'

import { renderNotice, verifyNoticeHash } from './render'
import { scopeNoticeFor } from './notice'

export const CONSENT_CHANNEL = {
  kiosk: 'kiosk',
  console: 'console',
} as const

export type ConsentChannel = (typeof CONSENT_CHANNEL)[keyof typeof CONSENT_CHANNEL]

export type ScopeDecision = {
  readonly scope: ConsentScope
  readonly granted: boolean
}

export type RecordDecisionsInput = {
  readonly intakeId: string
  readonly locale: LanguageCode
  readonly channel: ConsentChannel
  readonly noticeSha256: string
  readonly decisions: readonly ScopeDecision[]
  readonly requestId: string
  /** Set when staff recorded the decision on the patient's behalf at the console. */
  readonly staffId?: string | null
}

export type GrantMap = Readonly<Record<ConsentScope, boolean>>

const ALL_SCOPES: readonly ConsentScope[] = Object.values(CONSENT_SCOPE)

const NO_GRANTS: GrantMap = Object.freeze(
  Object.fromEntries(ALL_SCOPES.map((scope) => [scope, false])) as Record<
    ConsentScope,
    boolean
  >,
)

/**
 * Write one row per decision, after checking the patient saw the notice we have.
 *
 * The hash check happens here rather than in the route so that no write path can skip
 * it. A mismatch is `VALIDATION_FAILED` with an exposed message, because the honest
 * thing to tell a patient whose tab is stale is that the wording changed and they
 * should read it again — not a generic failure that invites them to retry the same
 * stale submission.
 *
 * Every decision is written, including the refusals. A `granted: false` row is the
 * proof that the patient was asked and said no, which is the part a consent ledger that
 * only stores grants cannot demonstrate.
 */
export const recordDecisions = async (input: RecordDecisionsInput): Promise<GrantMap> => {
  const matches = await verifyNoticeHash(input.locale, input.noticeSha256)
  if (!matches) {
    throw validationFailed({
      message: 'the notice on screen is out of date — please read it again',
      expose: true,
      details: { field: 'noticeSha256' },
    })
  }

  const notice = await renderNotice(input.locale)

  const rows = input.decisions.map((decision) => ({
    intakeRef: input.intakeId,
    scope: decision.scope,
    decision: decision.granted ? CONSENT_DECISION.granted : CONSENT_DECISION.withdrawn,
    noticeVersion: notice.version,
    noticeSha256: notice.sha256,
    locale: input.locale,
    channel: input.channel,
  }))

  if (rows.length > 0) await db.insert(consentReceipts).values(rows)

  for (const decision of input.decisions) {
    const action = decision.granted
      ? AUDIT_ACTION.consentGranted
      : AUDIT_ACTION.consentWithdrawn
    const details = { scope: decision.scope, noticeVersion: notice.version }
    if (input.staffId !== undefined && input.staffId !== null) {
      await recordStaff(action, input.staffId, input.requestId, {
        intakeRef: input.intakeId,
        details,
      })
    } else {
      await recordPatient(action, input.intakeId, input.requestId, details)
    }
  }

  return currentGrants(input.intakeId)
}

/**
 * The current state of every scope for an intake. Unmentioned scopes are false.
 *
 * Returns a full map rather than a partial one so a caller cannot accidentally read
 * `undefined` as permissive. Every scope is present and every default is false.
 */
export const currentGrants = async (intakeId: string): Promise<GrantMap> => {
  const rows = await db
    .select({
      scope: consentReceipts.scope,
      decision: consentReceipts.decision,
    })
    .from(consentReceipts)
    .where(eq(consentReceipts.intakeRef, intakeId))
    .orderBy(asc(consentReceipts.createdAt))

  const grants: Record<ConsentScope, boolean> = { ...NO_GRANTS }
  for (const row of rows) {
    if (!ALL_SCOPES.includes(row.scope as ConsentScope)) continue
    grants[row.scope as ConsentScope] = row.decision === CONSENT_DECISION.granted
  }
  return grants
}

export const hasConsent = async (
  intakeId: string,
  scope: ConsentScope,
): Promise<boolean> => {
  const grants = await currentGrants(intakeId)
  return grants[scope]
}

/**
 * Throw unless the scope is currently granted.
 *
 * The message names the scope in English for the log; the client renders its own copy
 * from `CONSENT_REQUIRED` and `details.scope`, which is exposed precisely so the kiosk
 * can jump the patient back to the one toggle that is blocking them instead of showing
 * the whole notice again.
 */
export const requireConsent = async (
  intakeId: string,
  scope: ConsentScope,
): Promise<void> => {
  if (await hasConsent(intakeId, scope)) return
  throw consentRequired({
    message: `consent for ${scope} has not been granted`,
    details: { scope },
    expose: true,
  })
}

export type ReceiptHistoryRow = {
  readonly scope: ConsentScope
  readonly decision: ConsentDecision
  readonly noticeVersion: string
  readonly locale: string
  readonly channel: string
  readonly createdAt: Date
}

/**
 * The full history for one intake, oldest first. Feeds the console's consent panel.
 *
 * The hash is not returned. It is 64 characters of no use to a clinician, and the
 * version string is what a human checks; the hash is for the auditor reading the table.
 */
export const receiptHistory = async (
  intakeId: string,
): Promise<readonly ReceiptHistoryRow[]> => {
  const rows = await db
    .select({
      scope: consentReceipts.scope,
      decision: consentReceipts.decision,
      noticeVersion: consentReceipts.noticeVersion,
      locale: consentReceipts.locale,
      channel: consentReceipts.channel,
      createdAt: consentReceipts.createdAt,
    })
    .from(consentReceipts)
    .where(eq(consentReceipts.intakeRef, intakeId))
    .orderBy(asc(consentReceipts.createdAt))

  return rows.map((row) => ({
    scope: row.scope as ConsentScope,
    decision: row.decision as ConsentDecision,
    noticeVersion: row.noticeVersion,
    locale: row.locale,
    channel: row.channel,
    createdAt: row.createdAt,
  }))
}

/**
 * Whether the interview may begin.
 *
 * Today every scope is optional, so this always passes — the interview is completable
 * by tapping and typing with nothing granted. It exists so that a future
 * `required: true` scope becomes a real gate at one call site rather than a field
 * nobody reads, and it returns the offending scopes rather than a boolean so the kiosk
 * can say which toggle it needs.
 */
export const missingRequiredScopes = async (
  intakeId: string,
): Promise<readonly ConsentScope[]> => {
  const grants = await currentGrants(intakeId)
  return ALL_SCOPES.filter((scope) => scopeNoticeFor(scope).required && !grants[scope])
}

/** Whether this intake has been through the consent screen at all. */
export const hasAnyReceipt = async (intakeId: string): Promise<boolean> => {
  const [row] = await db
    .select({ id: consentReceipts.id })
    .from(consentReceipts)
    .where(and(eq(consentReceipts.intakeRef, intakeId)))
    .limit(1)
  return row !== undefined
}
