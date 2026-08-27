/**
 * The audit writer.
 *
 * `mk_audit_events` answers "who touched which patient record, and when". This file
 * is the only thing that writes to it, so the promise the table's header makes — ids
 * and enums, never a patient value — is enforced in one place rather than at fifteen
 * call sites.
 *
 * ── `details` is typed shut ──────────────────────────────────────────────────
 * The column is jsonb, which means nothing stops a caller putting a transcript in it.
 * So `AuditDetails` is a `Record<string, string | number | boolean>` and every value
 * a caller passes goes through `sanitiseDetails`, which drops anything longer than
 * 120 characters. That is not a PHI filter and does not pretend to be one — a name is
 * short. It is a guard against the accident that actually happens: someone passes a
 * whole answer or an error body through and it lands in the audit log. The real
 * control is review, which is why both this file and the schema say so out loud.
 *
 * ── Writing never fails the request ──────────────────────────────────────────
 * `record()` catches its own errors and logs them. This is a deliberate direction and
 * it is the arguable one, so the reasoning: an intake that cannot be audited is worse
 * than one that is not, in a compliance sense — but a patient standing at a kiosk
 * whose consent submission 500s because an index is bloated is worse in every other
 * sense. The compromise is that a failed audit write is logged at `error` with the
 * action and the request id, so the gap is visible rather than silent. A deployment
 * that needs hard-fail auditing changes this function, and the fact that there is one
 * function to change is the point.
 *
 * ── Actor, and why `patient` has no id ───────────────────────────────────────
 * A patient at the kiosk is anonymous to the audit log by design. There is no
 * `actorPatientId` because there is no patient account; the intake id is the subject,
 * not the actor. `intakeRef` is enough to answer every audit question that concerns
 * them, and adding an actor id would create a per-person handle in a table explicitly
 * retained past erasure.
 */

import { AUDIT_ACTION, AUDIT_ACTOR, auditEvents, type AuditAction, type AuditActor } from '@/db/schema'
import { db } from '@/db'
import { logger } from '@/lib/logger'

const log = logger.child({ module: 'audit' })

export { AUDIT_ACTION, AUDIT_ACTOR }
export type { AuditAction, AuditActor }

export type AuditDetails = Readonly<Record<string, string | number | boolean>>

export type AuditInput = {
  readonly action: AuditAction
  readonly actorType: AuditActor
  readonly actorStaffId?: string | null
  readonly intakeRef?: string | null
  readonly subjectRef?: string | null
  readonly requestId?: string | null
  readonly details?: AuditDetails
}

/** The longest value that can plausibly be an id, a status or a rule name. */
const MAX_DETAIL_LENGTH = 120

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const sanitiseDetails = (
  details: AuditDetails | undefined,
): Record<string, string | number | boolean> | null => {
  if (details === undefined) return null
  const out: Record<string, string | number | boolean> = {}
  for (const [field, value] of Object.entries(details)) {
    if (typeof value === 'string' && value.length > MAX_DETAIL_LENGTH) {
      log.warn('audit detail dropped for length', { field, length: value.length })
      continue
    }
    out[field] = value
  }
  return Object.keys(out).length === 0 ? null : out
}

/**
 * Record one audit event. Resolves whether or not the write succeeded.
 *
 * A request id is a UUID from `src/proxy.ts`; the column is `uuid`, so a caller that
 * synthesised a non-UUID id would make Postgres reject the whole insert. Rather than
 * lose the audit row over a malformed correlation id, an unparseable one is dropped
 * and the row is written without it.
 */
export const record = async (input: AuditInput): Promise<void> => {
  const requestId =
    input.requestId !== undefined && input.requestId !== null && UUID_PATTERN.test(input.requestId)
      ? input.requestId
      : null

  try {
    await db.insert(auditEvents).values({
      action: input.action,
      actorType: input.actorType,
      actorStaffId: input.actorStaffId ?? null,
      intakeRef: input.intakeRef ?? null,
      subjectRef: input.subjectRef ?? null,
      requestId,
      details: sanitiseDetails(input.details),
    })
  } catch (error) {
    log.error('audit write failed', {
      action: input.action,
      requestId: requestId ?? 'none',
      err: error instanceof Error ? error.message : 'unknown',
    })
  }
}

/** The patient acted. No actor id exists; see the header. */
export const recordPatient = (
  action: AuditAction,
  intakeRef: string,
  requestId: string,
  details?: AuditDetails,
): Promise<void> =>
  record({
    action,
    actorType: AUDIT_ACTOR.patient,
    intakeRef,
    requestId,
    ...(details === undefined ? {} : { details }),
  })

export const recordStaff = (
  action: AuditAction,
  staffId: string,
  requestId: string,
  extra?: {
    readonly intakeRef?: string
    readonly subjectRef?: string
    readonly details?: AuditDetails
  },
): Promise<void> =>
  record({
    action,
    actorType: AUDIT_ACTOR.staff,
    actorStaffId: staffId,
    requestId,
    ...(extra?.intakeRef === undefined ? {} : { intakeRef: extra.intakeRef }),
    ...(extra?.subjectRef === undefined ? {} : { subjectRef: extra.subjectRef }),
    ...(extra?.details === undefined ? {} : { details: extra.details }),
  })

export const recordWorker = (
  action: AuditAction,
  intakeRef: string,
  extra?: { readonly subjectRef?: string; readonly details?: AuditDetails },
): Promise<void> =>
  record({
    action,
    actorType: AUDIT_ACTOR.worker,
    intakeRef,
    ...(extra?.subjectRef === undefined ? {} : { subjectRef: extra.subjectRef }),
    ...(extra?.details === undefined ? {} : { details: extra.details }),
  })
