/**
 * `GET /api/audio/[id]/stream` — the recording itself.
 *
 * Separate from the metadata route because the two have nothing in common: this one
 * returns bytes with a media content type, and the other returns JSON the kiosk polls.
 * Merging them behind a query parameter would put a code path that streams a biometric
 * behind the same handler a page hits every second.
 *
 * ── The bytes are proxied, never presigned ───────────────────────────────────
 * `presignedGetUrl` exists in `src/lib/storage.ts` and is deliberately not used here. A
 * presigned URL is a bearer credential for a voice recording that works without a
 * session, survives in browser history and in any log that records URLs, and cannot be
 * revoked before it expires. Proxying costs a hop through this process and means every
 * single playback is authorised against the session that owns the intake.
 *
 * ── Both audiences, one authorisation rule ──────────────────────────────────
 * A patient plays back their own clip; a doctor plays it back to check a transcript. A
 * kiosk session is scoped to its own intake, and a staff session may read any intake —
 * that is what a clinician's role is for — so the staff path resolves the owning intake
 * from the clip rather than from the URL, and records an audit row, because "who listened
 * to this patient's voice" is a question a hospital must be able to answer.
 *
 * `no-store` comes from `baseHeaders`, so a shared kiosk browser does not leave the clip
 * in its disk cache for the next patient.
 */

import { AUDIT_ACTION } from '@/db/schema'
import { clipIntakeId, clipObjectKey } from '@/features/audio/repository'
import { recordStaff } from '@/lib/audit'
import { notFound, sessionExpired } from '@/lib/errors'
import { SESSION_KIND, getSession } from '@/lib/session'
import { getObject } from '@/lib/storage'
import { fail, REQUEST_ID_HEADER } from '@/lib/api'
import { randomUUID } from 'node:crypto'

export const dynamic = 'force-dynamic'

type ClipParams = { readonly params: Promise<{ readonly id: string }> }

/**
 * Written without `route()` on purpose.
 *
 * `route()` wraps a JSON payload and is the right thing for every other handler. A body
 * of audio bytes is not a payload, and passing one through a helper whose job is to
 * serialise and envelope would either double-buffer it or need a special case in the
 * helper for the one route that streams.
 */
export const GET = async (request: Request, { params }: ClipParams): Promise<Response> => {
  const requestId = request.headers.get(REQUEST_ID_HEADER) ?? randomUUID()
  try {
    const { id } = await params

    /**
     * Kiosk first, then staff. `getSession` takes the kind because a cookie of the wrong
     * kind is destroyed rather than trusted, and this is the only route both audiences
     * reach — so it is the only place that has to ask twice.
     */
    const kiosk = await getSession(request, SESSION_KIND.kiosk)
    const staff = kiosk === null ? await getSession(request, SESSION_KIND.staff) : null
    const active = kiosk ?? staff
    if (active === null) {
      throw sessionExpired({ message: 'this session has ended', expose: true })
    }
    const session = active.session

    const intakeId = session.kind === SESSION_KIND.kiosk ? session.intakeId : await clipIntakeId(id)
    if (intakeId === null) {
      throw notFound({ message: 'we could not find that recording', expose: true })
    }

    const located = await clipObjectKey(intakeId, id)
    if (located === null) {
      throw notFound({ message: 'we could not find that recording', expose: true })
    }

    if (session.kind === SESSION_KIND.staff) {
      await recordStaff(AUDIT_ACTION.audioPlayed, session.staffId, requestId, {
        intakeRef: intakeId,
        details: { audioClipId: id },
      })
    }

    const bytes = await getObject(located.key)
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'content-type': located.mimeType,
        'content-length': String(bytes.byteLength),
        'cache-control': 'no-store, no-transform',
        'x-content-type-options': 'nosniff',
        [REQUEST_ID_HEADER]: requestId,
      },
    })
  } catch (error) {
    return fail(error, requestId)
  }
}
