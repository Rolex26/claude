/**
 * Object storage.
 *
 * Scanned prescriptions, lab reports and recorded audio are bytes, and bytes do
 * not belong in Postgres. They live in MinIO on-prem (or a hospital's own S3 if
 * they have one — same adapter, one env var), and the database holds a key.
 *
 * ── The rule this module exists to enforce ───────────────────────────────────
 * A presigned URL is NEVER handed to a browser. `src/proxy.ts` sets
 * `connect-src 'self'` and its comment explains why: bytes are fetched through
 * `/api/documents/[id]`, which is a place where an access can be checked against
 * the session and written to an audit log. A presigned URL is a bearer token in a
 * URL — §10 forbids exactly that — and it is un-revocable for its whole TTL.
 *
 * So `presignedGetUrl` exists, is exported, and is documented as SERVER-SIDE ONLY:
 * the worker uses it to hand an OCR or ASR adapter a URL without streaming the
 * bytes through our process. If it ever appears in a value returned to a client,
 * that is the bug.
 *
 * ── Keys carry no PHI ────────────────────────────────────────────────────────
 * An object key is a path, and paths end up in logs, bucket listings, and MinIO's
 * own console. So a key is built from opaque ids only — never a patient name,
 * never an ABHA address, never the original filename. `objectKey()` is the only
 * way to make one and it takes ids.
 *
 * ── No public access, ever ───────────────────────────────────────────────────
 * `docker-compose.yml`'s minio-init runs `mc anonymous set none` on the bucket.
 * This module never sets an ACL, never writes `public-read`, and does not expose a
 * way to. Object-lock/versioning is enabled at the bucket level (also minio-init)
 * so an erasure is a deliberate delete rather than an accident.
 *
 * ── Encryption needs the deployment to cooperate ──────────────────────────────
 * `putObject` asks for SSE on every write and there is no way to turn that off. MinIO
 * refuses SSE — including SSE-S3 — unless a KMS is configured, so `docker-compose.yml`
 * gives it `MINIO_KMS_SECRET_KEY` and minio-init sets the bucket default. Skip either and
 * every upload in the system returns 500; `pingStorage` now says so instead of reporting
 * the bucket healthy.
 */

import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetBucketEncryptionCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

import { env } from '@/lib/env'
import { notFound, storageError } from '@/lib/errors'
import { logger } from '@/lib/logger'

const log = logger.child({ module: 'storage' })

/**
 * One client for the process.
 *
 * `forcePathStyle` is the MinIO/S3 fork in the road: MinIO addresses buckets as
 * `endpoint/bucket/key`, real S3 as `bucket.endpoint/key`. Getting it wrong
 * produces a DNS failure that looks like a network problem, so it is an explicit
 * env var (`S3_FORCE_PATH_STYLE`, default true because on-prem is the default).
 */
const clientConfig: S3ClientConfig = {
  region: env.S3_REGION,
  endpoint: env.S3_ENDPOINT,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
  credentials: {
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  },
}

export const s3 = new S3Client(clientConfig)

const BUCKET = env.S3_BUCKET

/**
 * The kinds of object this system stores. A closed list, because a new kind needs
 * a retention decision and a consent decision, and both are easier to notice when
 * adding a member here than when adding a string literal at a call site.
 */
export const OBJECT_KIND = {
  /** A photographed or scanned document: prescription, lab report, discharge note. */
  document: 'documents',
  /** Recorded patient audio, kept only while consent for it stands. */
  audio: 'audio',
  /** A rendered PDF summary the doctor accepted. Derived, regenerable. */
  export: 'exports',
} as const

export type ObjectKind = (typeof OBJECT_KIND)[keyof typeof OBJECT_KIND]

/**
 * Build an object key.
 *
 * Shape: `<kind>/<intakeId>/<objectId><ext>` — three opaque ids and an extension,
 * and nothing that identifies a person. Grouping under `intakeId` is what makes
 * erasure a prefix delete (§8 Module D) rather than a scan.
 *
 * The extension is preserved because MinIO's console and a downloaded file are
 * both nicer with one, and because it is derived from our own validated MIME
 * allowlist rather than from the filename the patient's phone produced.
 */
export const objectKey = (
  kind: ObjectKind,
  intakeId: string,
  objectId: string,
  extension: string,
): string => {
  const ext = extension.startsWith('.') ? extension : `.${extension}`
  // Ids are UUIDs by contract. Reject anything else outright rather than trust a
  // caller: a `..` or a `/` reaching a key is a path-traversal into another
  // patient's prefix, which is the worst bug this file could have.
  for (const [label, value] of [
    ['intakeId', intakeId],
    ['objectId', objectId],
  ] as const) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
      throw storageError({
        message: `objectKey: ${label} is not a UUID`,
        details: { label },
      })
    }
  }
  if (!/^\.[a-z0-9]{1,8}$/.test(ext)) {
    throw storageError({ message: 'objectKey: extension is not a safe suffix' })
  }
  return `${kind}/${intakeId}/${objectId}${ext}`
}

/** Every prefix belonging to one intake. The unit of erasure. */
export const intakePrefixes = (intakeId: string): readonly string[] =>
  Object.values(OBJECT_KIND).map((kind) => `${kind}/${intakeId}/`)

export type PutObjectInput = {
  readonly key: string
  readonly body: Buffer | Uint8Array
  readonly contentType: string
  /**
   * Small, non-identifying metadata only — a kind, a page number, a checksum.
   * S3 metadata is stored unencrypted alongside the object and is returned by
   * HEAD, so it is the wrong place for anything about a patient.
   */
  readonly metadata?: Record<string, string>
}

export const putObject = async ({
  key,
  body,
  contentType,
  metadata,
}: PutObjectInput): Promise<void> => {
  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        Body: body,
        ContentType: contentType,
        /**
         * Server-side encryption at the object level, on top of the field-level
         * AES-256-GCM in lib/crypto. They protect different things: SSE covers a
         * stolen disk, field encryption covers a stolen database dump. A scan of a
         * prescription has no field-level layer, so SSE is the only one it gets —
         * which is why it is set here rather than left to bucket policy.
         *
         * Unconditional, with no env var to switch it off. A deployment that has not
         * configured encryption must fail loudly rather than write patient documents in
         * the clear, and the failure it produces is now diagnosable — see below.
         */
        ServerSideEncryption: 'AES256',
        ...(metadata === undefined ? {} : { Metadata: metadata }),
      }),
    )
  } catch (cause) {
    // The key, not the body, and no filename. A key is opaque by construction.
    log.error('putObject failed', { key, contentType })
    throw storageError({
      message: encryptionUnsupported(cause)
        ? 'object storage refused the encrypted write: no KMS is configured'
        : 'could not write object',
      cause,
      details: { key },
    })
  }
}

/**
 * Did the store reject the request because it cannot do server-side encryption?
 *
 * MinIO answers `NotImplemented: Server side encryption specified but KMS is not
 * configured` to every write when `MINIO_KMS_SECRET_KEY` is unset — including SSE-S3
 * (`AES256`), which most S3 implementations treat as always available. That was live in
 * this repo: the compose file configured no KMS, so **every** document and audio upload
 * answered 500 while `/api/health` reported storage reachable, and the only place the
 * reason appeared was a `cause` chain in a server log line.
 *
 * Worth its own message because the remedy is nothing like the remedy for a network
 * failure or a missing bucket, and an operator reading "could not write object" has no
 * way to guess it. The compose file now sets a single-key KMS; this stays because a
 * hospital pointing `S3_ENDPOINT` at their own store can land here on day one.
 */
const encryptionUnsupported = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) return false
  const candidate = error as { name?: unknown; message?: unknown }
  if (candidate.name !== 'NotImplemented') return false
  return typeof candidate.message === 'string' && /encryption/i.test(candidate.message)
}

/**
 * Read an object into memory.
 *
 * Buffered rather than streamed on purpose: UPLOAD_MAX_BYTES caps an object at
 * 10 MiB by default, and a Buffer is what tesseract.js and the audio pipeline both
 * want anyway. Streaming would be the right call for large exports and is a
 * deliberate future change, not an oversight.
 */
export const getObject = async (key: string): Promise<Buffer> => {
  try {
    const result = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }))
    if (!result.Body) throw new Error('S3 returned no body')
    return Buffer.from(await result.Body.transformToByteArray())
  } catch (cause) {
    if (isNotFound(cause)) {
      throw notFound({ message: 'object does not exist', cause, details: { key } })
    }
    log.error('getObject failed', { key })
    throw storageError({ message: 'could not read object', cause, details: { key } })
  }
}

export const objectExists = async (key: string): Promise<boolean> => {
  try {
    await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }))
    return true
  } catch (cause) {
    if (isNotFound(cause)) return false
    throw storageError({ message: 'could not head object', cause, details: { key } })
  }
}

/**
 * Delete one object. Idempotent — S3 does not error on a missing key, and neither
 * does this, because erasure must be safe to retry.
 */
export const deleteObject = async (key: string): Promise<void> => {
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }))
  } catch (cause) {
    log.error('deleteObject failed', { key })
    throw storageError({ message: 'could not delete object', cause, details: { key } })
  }
}

/**
 * Delete everything under a prefix, and report how many objects went.
 *
 * This is the byte half of erasure (§8 Module D). `intakePrefixes()` produces the
 * three prefixes for one intake and this empties each of them, so an erasure does
 * not depend on the database still holding a row for every object — a document whose
 * row was lost to a failed upload is swept anyway.
 *
 * ── Why it lists rather than reading keys from the database ───────────────────
 * A row-driven delete can only remove bytes it knows about. The listing is the
 * authoritative answer to "what is still there", and after an erasure the honest
 * claim we want to be able to make is "the prefix is empty", not "we deleted the
 * rows we found".
 *
 * Paginated because `ListObjectsV2` caps at 1000 keys and `DeleteObjects` at 1000
 * per call. `Quiet: true` suppresses the per-key success list, which for a large
 * intake would otherwise be a response full of object keys we have no use for.
 *
 * Errors from individual keys are surfaced rather than swallowed: an erasure that
 * silently left bytes behind while reporting success is the one failure mode this
 * function must not have.
 */
export const deletePrefix = async (prefix: string): Promise<number> => {
  let deleted = 0
  let continuationToken: string | undefined

  try {
    do {
      const listed = await s3.send(
        new ListObjectsV2Command({
          Bucket: BUCKET,
          Prefix: prefix,
          ...(continuationToken === undefined ? {} : { ContinuationToken: continuationToken }),
        }),
      )

      const keys = (listed.Contents ?? [])
        .map((object) => object.Key)
        .filter((key): key is string => key !== undefined)

      if (keys.length > 0) {
        const result = await s3.send(
          new DeleteObjectsCommand({
            Bucket: BUCKET,
            Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
          }),
        )
        const errors = result.Errors ?? []
        if (errors.length > 0) {
          throw new Error(`${String(errors.length)} objects could not be deleted`)
        }
        deleted += keys.length
      }

      continuationToken = listed.IsTruncated === true ? listed.NextContinuationToken : undefined
    } while (continuationToken !== undefined)
  } catch (cause) {
    log.error('deletePrefix failed', { prefix, deleted })
    throw storageError({ message: 'could not empty prefix', cause, details: { prefix } })
  }

  return deleted
}

/**
 * A time-limited GET URL.
 *
 * ⚠ SERVER-SIDE ONLY. Read the module header before calling this. It exists so the
 * worker can pass a URL to an OCR or ASR adapter without proxying bytes through
 * our own process. It must never be returned from a route handler, embedded in
 * HTML, or logged — the URL *is* the credential for its whole lifetime, and it
 * cannot be revoked before the TTL expires.
 *
 * TTL comes from `S3_PRESIGN_TTL_SECONDS`, default 300 and capped at 3600 by
 * env.ts. Short on purpose: this URL only has to survive one adapter call.
 */
export const presignedGetUrl = async (key: string): Promise<string> => {
  try {
    return await getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key }), {
      expiresIn: env.S3_PRESIGN_TTL_SECONDS,
    })
  } catch (cause) {
    throw storageError({ message: 'could not presign object', cause, details: { key } })
  }
}

export type StoragePing = {
  readonly ok: boolean
  readonly latencyMs: number | null
  readonly detail: string
}

/**
 * Probe object storage for `/api/health`.
 *
 * Two calls, because "reachable" and "able to store a patient's document" turned out to be
 * different facts. `HeadBucket` alone reported this stack healthy for the entire time that
 * every single upload was failing with 500 — it proves MinIO is up, the bucket exists and
 * the credentials work, and proves nothing about whether a write would be accepted.
 *
 * `GetBucketEncryption` is the cheap read-only stand-in for that second fact. It needs no
 * cleanup and writes nothing, which a test write cannot claim: `putObject` sets versioning
 * aside, so a write-then-delete on every 15-second compose healthcheck would leave a
 * delete marker and a version behind each time, and a health check that fills a bucket is
 * its own outage.
 *
 * A 404 from `HeadBucket` means the bucket is missing — a different remedy from a
 * connection failure, so the two are reported separately.
 *
 * Resolves rather than throws, for the same reason as `pingRedis`.
 */
export const pingStorage = async (): Promise<StoragePing> => {
  const startedAt = performance.now()
  try {
    await s3.send(new HeadBucketCommand({ Bucket: BUCKET }))
  } catch (error) {
    const latencyMs = Math.round(performance.now() - startedAt)
    if (isNotFound(error)) {
      return {
        ok: false,
        latencyMs,
        detail: `bucket "${BUCKET}" does not exist; run docker compose up to create it`,
      }
    }
    return {
      ok: false,
      latencyMs: null,
      detail: error instanceof Error ? error.message : 'HeadBucket failed',
    }
  }

  /**
   * Whether the bucket has a default encryption configuration.
   *
   * Reported as unhealthy when it does not, which is a judgement worth being explicit
   * about. In exchange for catching the failure this endpoint missed, it can cry wolf on a
   * third-party S3-compatible store that honours the `AES256` header per-request without
   * ever advertising a bucket default — so the detail names that possibility instead of
   * asserting the deployment is broken. It does not fire on the two stores this app
   * targets: compose's minio-init runs `mc encrypt set sse-s3`, and AWS S3 has returned a
   * default SSE-S3 configuration for every bucket since January 2023.
   *
   * `degraded`, never 503. The route's header sets out why: uploads failing while the
   * interview still works is not a reason to stop routing to the container.
   */
  const latencyMs = Math.round(performance.now() - startedAt)
  try {
    await s3.send(new GetBucketEncryptionCommand({ Bucket: BUCKET }))
    return { ok: true, latencyMs, detail: 'bucket reachable, encryption configured' }
  } catch {
    return {
      ok: false,
      latencyMs,
      detail:
        `bucket "${BUCKET}" is reachable but declares no default encryption; ` +
        'uploads will fail if the store also refuses the per-request AES256 header ' +
        '(MinIO does, unless MINIO_KMS_SECRET_KEY is set)',
    }
  }
}

/**
 * Recognise a 404 across the several shapes the AWS SDK reports it in.
 *
 * `NoSuchKey` from GET, `NotFound` from HEAD, and a bare 404 status from MinIO in
 * some versions. Checking only one of the three is how "file missing" becomes a
 * 500 in production.
 */
const isNotFound = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) return false
  const candidate = error as {
    name?: unknown
    Code?: unknown
    $metadata?: { httpStatusCode?: unknown }
  }
  return (
    candidate.name === 'NoSuchKey' ||
    candidate.name === 'NotFound' ||
    candidate.Code === 'NoSuchKey' ||
    candidate.$metadata?.httpStatusCode === 404
  )
}
