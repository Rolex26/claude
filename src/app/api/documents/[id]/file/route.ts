/**
 * `GET /api/documents/[id]/file` — the image or PDF itself.
 *
 * Proxied through this handler rather than presigned, for the reason spelled out in
 * `api/audio/[id]/stream/route.ts`: a presigned URL is a session-less bearer credential
 * for a page of somebody's medical history that cannot be revoked before it expires.
 *
 * Both a patient (checking the photo is legible) and a doctor (reading the prescription)
 * fetch this. The kiosk session is bound to one intake; a staff session may read any, and
 * that read is audited.
 *
 * `content-disposition: inline` with `x-content-type-options: nosniff` and a content type
 * from our own magic-byte allowlist. A filename is deliberately absent from the header:
 * §2 keeps it encrypted in the database, and echoing it here would put a patient's name
 * into a download dialog and a browser's history.
 */

import { randomUUID } from 'node:crypto'

import { AUDIT_ACTION } from '@/db/schema'
import { documentIntakeId, documentObjectKey } from '@/features/documents/repository'
import { fail, REQUEST_ID_HEADER } from '@/lib/api'
import { recordStaff } from '@/lib/audit'
import { notFound, sessionExpired } from '@/lib/errors'
import { SESSION_KIND, getSession } from '@/lib/session'
import { getObject } from '@/lib/storage'

export const dynamic = 'force-dynamic'

type DocumentParams = { readonly params: Promise<{ readonly id: string }> }

export const GET = async (request: Request, { params }: DocumentParams): Promise<Response> => {
  const requestId = request.headers.get(REQUEST_ID_HEADER) ?? randomUUID()
  try {
    const { id } = await params

    const kiosk = await getSession(request, SESSION_KIND.kiosk)
    const staff = kiosk === null ? await getSession(request, SESSION_KIND.staff) : null
    const active = kiosk ?? staff
    if (active === null) {
      throw sessionExpired({ message: 'this session has ended', expose: true })
    }
    const session = active.session

    const intakeId =
      session.kind === SESSION_KIND.kiosk ? session.intakeId : await documentIntakeId(id)
    if (intakeId === null) {
      throw notFound({ message: 'we could not find that document', expose: true })
    }

    const located = await documentObjectKey(intakeId, id)
    if (located === null) {
      throw notFound({ message: 'we could not find that document', expose: true })
    }

    if (session.kind === SESSION_KIND.staff) {
      await recordStaff(AUDIT_ACTION.documentViewed, session.staffId, requestId, {
        intakeRef: intakeId,
        details: { documentId: id },
      })
    }

    const bytes = await getObject(located.key)
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'content-type': located.mimeType,
        'content-length': String(bytes.byteLength),
        'content-disposition': 'inline',
        'cache-control': 'no-store, no-transform',
        'x-content-type-options': 'nosniff',
        [REQUEST_ID_HEADER]: requestId,
      },
    })
  } catch (error) {
    return fail(error, requestId)
  }
}
