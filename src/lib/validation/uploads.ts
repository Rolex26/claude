/**
 * Upload validation.
 *
 * §10 requires an upload to pass a magic-bytes / MIME / extension allowlist before it
 * is stored. This file is that check, and the order of the three matters:
 *
 *   1. **Magic bytes decide.** The bytes are the only part of an upload the client
 *      cannot lie about cheaply. A file whose content says PNG is a PNG regardless of
 *      what the multipart part or the filename claims.
 *   2. **The declared MIME type must agree.** Not because we trust it, but because a
 *      disagreement is interesting: a phone that says `image/jpeg` over PDF bytes is
 *      either broken or probing, and both are worth refusing.
 *   3. **The extension is derived, never read.** `objectKey()` in `src/lib/storage.ts`
 *      takes an extension, and it gets it from the SNIFFED type — never from the
 *      filename. A filename is attacker-controlled text; `x.jpg.svg`, `.htaccess` and
 *      a 300-character Unicode name all stop being interesting once the name is
 *      thrown away.
 *
 * ── What is NOT on the allowlist, and why ────────────────────────────────────
 * No SVG. An SVG is a document that can carry script, and `img-src 'self'` in the
 * CSP would happily render one served from our own origin. No HEIC, despite every
 * iPhone producing it: nothing in this stack decodes it, so accepting one would store
 * a document the doctor cannot open and OCR cannot read — a silent failure is worse
 * than an honest refusal at the kiosk, where the patient can retake the photo. No
 * TIFF, no BMP, no GIF: nothing produces them here and each is another decoder.
 *
 * ── Audio ────────────────────────────────────────────────────────────────────
 * Browser `MediaRecorder` produces WebM/Opus on Chromium and MP4/AAC on Safari, so
 * both are accepted, plus WAV because that is what the ASR adapters actually want and
 * what a desktop test fixture is. OGG is accepted for Firefox.
 */

import { payloadTooLarge, unsupportedMediaType } from '@/lib/errors'
import { env } from '@/lib/env'
import { OBJECT_KIND, type ObjectKind } from '@/lib/storage'

export type UploadCategory = 'document' | 'audio'

export type SniffedType = {
  readonly mimeType: string
  readonly extension: string
  readonly category: UploadCategory
  /** Additional MIME strings a browser may legitimately declare for these bytes. */
  readonly aliases: readonly string[]
}

/**
 * A signature test.
 *
 * `offset` exists for the container formats: an MP4's `ftyp` box starts at byte 4, and
 * checking from byte 0 would reject every real recording Safari produces.
 */
type Signature = {
  readonly type: SniffedType
  readonly offset: number
  readonly bytes: readonly number[]
  /** A second, non-contiguous check — RIFF/WAVE and WebM both need one. */
  readonly also?: { readonly offset: number; readonly bytes: readonly number[] }
}

const ascii = (text: string): readonly number[] => [...text].map((char) => char.charCodeAt(0))

const JPEG: SniffedType = {
  mimeType: 'image/jpeg',
  extension: '.jpg',
  category: 'document',
  aliases: ['image/jpg', 'image/pjpeg'],
}
const PNG: SniffedType = {
  mimeType: 'image/png',
  extension: '.png',
  category: 'document',
  aliases: [],
}
const WEBP: SniffedType = {
  mimeType: 'image/webp',
  extension: '.webp',
  category: 'document',
  aliases: [],
}
const PDF: SniffedType = {
  mimeType: 'application/pdf',
  extension: '.pdf',
  category: 'document',
  aliases: ['application/x-pdf'],
}
const WEBM: SniffedType = {
  mimeType: 'audio/webm',
  extension: '.webm',
  category: 'audio',
  /**
   * A WebM container is a WebM container: `MediaRecorder` labels an audio-only
   * recording `audio/webm` on Chromium, but the same bytes arrive as `video/webm`
   * from some Android builds. Both are the same EBML header.
   */
  aliases: ['video/webm', 'audio/webm;codecs=opus'],
}
const MP4_AUDIO: SniffedType = {
  mimeType: 'audio/mp4',
  extension: '.m4a',
  category: 'audio',
  aliases: ['audio/x-m4a', 'audio/aac', 'video/mp4', 'audio/mp4;codecs=mp4a.40.2'],
}
const WAV: SniffedType = {
  mimeType: 'audio/wav',
  extension: '.wav',
  category: 'audio',
  aliases: ['audio/wave', 'audio/x-wav', 'audio/vnd.wave'],
}
const OGG: SniffedType = {
  mimeType: 'audio/ogg',
  extension: '.ogg',
  category: 'audio',
  aliases: ['audio/ogg;codecs=opus', 'application/ogg', 'video/ogg'],
}

export const ALLOWED_TYPES: readonly SniffedType[] = [
  JPEG,
  PNG,
  WEBP,
  PDF,
  WEBM,
  MP4_AUDIO,
  WAV,
  OGG,
]

/**
 * Signatures, most specific first.
 *
 * WebP and WAV both begin `RIFF`, so each carries a second check at byte 8 and the
 * `RIFF` prefix alone matches nothing.
 */
const SIGNATURES: readonly Signature[] = [
  { type: JPEG, offset: 0, bytes: [0xff, 0xd8, 0xff] },
  { type: PNG, offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  {
    type: WEBP,
    offset: 0,
    bytes: ascii('RIFF'),
    also: { offset: 8, bytes: ascii('WEBP') },
  },
  {
    type: WAV,
    offset: 0,
    bytes: ascii('RIFF'),
    also: { offset: 8, bytes: ascii('WAVE') },
  },
  { type: PDF, offset: 0, bytes: ascii('%PDF-') },
  // EBML header. Shared by every Matroska/WebM file.
  { type: WEBM, offset: 0, bytes: [0x1a, 0x45, 0xdf, 0xa3] },
  { type: OGG, offset: 0, bytes: ascii('OggS') },
  // ISO base media file format: a size field, then `ftyp` at byte 4.
  { type: MP4_AUDIO, offset: 4, bytes: ascii('ftyp') },
]

const startsWith = (bytes: Uint8Array, offset: number, expected: readonly number[]): boolean => {
  if (bytes.length < offset + expected.length) return false
  return expected.every((byte, index) => bytes[offset + index] === byte)
}

/**
 * What these bytes actually are, or null.
 *
 * Null means "not on the allowlist", not "unknown format". The distinction does not
 * matter to a caller: both are a refusal, and naming the format we detected but do
 * not accept would be free information for someone mapping the filter.
 */
export const sniff = (bytes: Uint8Array): SniffedType | null => {
  for (const signature of SIGNATURES) {
    if (!startsWith(bytes, signature.offset, signature.bytes)) continue
    if (signature.also && !startsWith(bytes, signature.also.offset, signature.also.bytes)) continue
    return signature.type
  }
  return null
}

/** Normalise `image/jpeg; charset=binary` down to `image/jpeg`. */
const bareMime = (value: string): string => value.split(';')[0]?.trim().toLowerCase() ?? ''

const declarationAgrees = (type: SniffedType, declared: string | null): boolean => {
  if (declared === null || declared.length === 0) return true
  const bare = bareMime(declared)
  if (bare === type.mimeType) return true
  return type.aliases.some((alias) => bareMime(alias) === bare)
}

export type UploadCheckInput = {
  readonly bytes: Uint8Array
  /** The `Content-Type` of the multipart part, if the browser sent one. */
  readonly declaredMimeType: string | null
  /** Which upload endpoint this is. A document endpoint must not accept audio. */
  readonly expect: UploadCategory
  /** Per-endpoint cap, defaulting to `UPLOAD_MAX_BYTES`. */
  readonly maxBytes?: number
}

export type AcceptedUpload = {
  readonly mimeType: string
  readonly extension: string
  readonly category: UploadCategory
  readonly objectKind: ObjectKind
  readonly byteLength: number
}

const OBJECT_KIND_FOR: Readonly<Record<UploadCategory, ObjectKind>> = {
  document: OBJECT_KIND.document,
  audio: OBJECT_KIND.audio,
}

/**
 * The gate. Throws a classified error or returns what to store.
 *
 * Size is checked FIRST and against the bytes we actually hold, not against
 * `Content-Length`. A route also checks the declared length before reading the body —
 * that check saves the bandwidth, this one is the one that is true.
 *
 * An empty upload is a `PAYLOAD_TOO_LARGE`'s opposite and gets `BAD_REQUEST`-shaped
 * treatment through `unsupportedMediaType`: zero bytes cannot be sniffed, and telling
 * the patient "we could not read that file, please try again" is the same remedy.
 */
export const checkUpload = ({
  bytes,
  declaredMimeType,
  expect,
  maxBytes = env.UPLOAD_MAX_BYTES,
}: UploadCheckInput): AcceptedUpload => {
  if (bytes.byteLength > maxBytes) {
    throw payloadTooLarge({
      message: 'that file is larger than we can accept',
      expose: true,
      details: { byteLength: bytes.byteLength, maxBytes },
    })
  }
  if (bytes.byteLength === 0) {
    throw unsupportedMediaType({
      message: 'that file was empty',
      expose: true,
    })
  }

  const type = sniff(bytes)
  if (type === null) {
    throw unsupportedMediaType({
      message: 'we can accept a photo, a PDF or a voice recording',
      expose: true,
      // The declared type is safe to record: it is a MIME string, never a filename.
      details: { declared: declaredMimeType === null ? null : bareMime(declaredMimeType) },
    })
  }

  if (type.category !== expect) {
    throw unsupportedMediaType({
      message: expect === 'document' ? 'that is not a document' : 'that is not a recording',
      expose: true,
      details: { sniffed: type.mimeType, expected: expect },
    })
  }

  if (!declarationAgrees(type, declaredMimeType)) {
    /**
     * Not exposed. A patient cannot act on "your browser mislabelled the file", and
     * the mismatch is more interesting to an operator reading the log than to whoever
     * produced it.
     */
    throw unsupportedMediaType({
      message: 'the file type does not match its contents',
      details: {
        sniffed: type.mimeType,
        declared: declaredMimeType === null ? null : bareMime(declaredMimeType),
      },
    })
  }

  return {
    mimeType: type.mimeType,
    extension: type.extension,
    category: type.category,
    objectKind: OBJECT_KIND_FOR[type.category],
    byteLength: bytes.byteLength,
  }
}

/**
 * The extension we would store for a category, for building a key before the bytes
 * arrive. Callers that have the bytes use `checkUpload().extension` instead.
 */
export const allowedMimeTypes = (category: UploadCategory): readonly string[] =>
  ALLOWED_TYPES.filter((type) => type.category === category).map((type) => type.mimeType)
