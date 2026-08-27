/**
 * The erasure job.
 *
 * A thin wrapper over `features/erasure`, and deliberately thin: the logic belongs in
 * the feature so a route, a test, or a future scheduled purge can call it without going
 * through Redis. What this file adds is the queue's contract — a return value BullMQ can
 * store and a log line that names who asked.
 *
 * `requestedByStaffId` is on the job because an erasure is the one destructive action in
 * the system and "who asked for this" is the first question afterwards. It is a staff id,
 * not a name, and `reason` is free text the admin typed which is why it is logged but
 * never written to `mk_audit_events` — that table's promise is ids and enums only, and a
 * reason field is exactly where a careless admin would type a patient's name.
 */

import { erase } from '@/features/erasure'
import { logger } from '@/lib/logger'
import type { ErasureJob } from '@/lib/queue'

const log = logger.child({ module: 'worker.erasure' })

export const handleErasure = async (job: ErasureJob): Promise<void> => {
  log.info('erasure requested', {
    intakeId: job.intakeId,
    requestedByStaffId: job.requestedByStaffId,
    /**
     * The reason's LENGTH, not the reason. See the header: an admin typing "patient
     * Sunita asked at the desk" would otherwise put a name in a log file, and this job
     * is retried three times.
     */
    reasonLength: job.reason.length,
  })

  const result = await erase(job.intakeId)

  if (result.objectsDeleted === 0 && result.rowsDeleted === 0 && !result.alreadyErased) {
    /**
     * A first-run erasure that deleted nothing. Not thrown on — the intake may
     * genuinely have held no content — but logged at `warn`, because the alternative
     * explanation is that the sweep is broken and reporting success.
     */
    log.warn('erasure deleted nothing on a first run', { intakeId: job.intakeId })
  }
}
