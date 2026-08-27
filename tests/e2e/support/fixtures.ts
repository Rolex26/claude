/**
 * Files the suite hands to the kiosk's own file inputs.
 *
 * ── Built in memory rather than committed ───────────────────────────────────
 * A binary fixture in a repository is a file nobody can review. Whoever comes to this
 * suite next can read the twenty lines below and know exactly what the "photograph" is —
 * four white pixels — where a committed `report.png` is a blob they have to take on trust.
 * It also means the bytes are deterministic, so the duplicate-detection path (which hashes
 * the content server-side) can be exercised by uploading the same fixture twice.
 *
 * PNG rather than JPEG because a valid JPEG cannot be hand-assembled in a readable twenty
 * lines, and the kiosk's file chooser accepts `image/png` (see `documents-screen.tsx`).
 * `[CHECK]` A phone camera produces JPEG, so the camera path's real content type is not
 * what this exercises — the route's accept list is, and OCR is pinned to the mock adapter
 * in this environment either way.
 */

import { deflateSync } from 'node:zlib'

const CRC_TABLE: readonly number[] = Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  }
  return value >>> 0
})

const crc32 = (bytes: Buffer): number => {
  let crc = 0xffffffff
  for (const byte of bytes) {
    const index = (crc ^ byte) & 0xff
    crc = ((CRC_TABLE[index] ?? 0) ^ (crc >>> 8)) >>> 0
  }
  return (crc ^ 0xffffffff) >>> 0
}

const chunk = (type: string, body: Buffer): Buffer => {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(body.length, 0)
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), body])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typed), 0)
  return Buffer.concat([length, typed, crc])
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * A greyscale PNG of `size × size` white pixels.
 *
 * `fill` varies the pixel value so two calls can produce two genuinely different files —
 * the "add a second, different paper" case, as opposed to the duplicate case.
 */
export const pngBytes = (size = 4, fill = 0xff): Buffer => {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.writeUInt8(8, 8) // bit depth
  header.writeUInt8(0, 9) // colour type: greyscale
  header.writeUInt8(0, 10) // compression
  header.writeUInt8(0, 11) // filter
  header.writeUInt8(0, 12) // interlace

  /** One filter byte per scanline, then `size` samples. Filter 0 is "no prediction". */
  const raw = Buffer.concat(
    Array.from({ length: size }, () =>
      Buffer.concat([Buffer.from([0]), Buffer.alloc(size, fill)]),
    ),
  )

  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

export type UploadFixture = {
  readonly name: string
  readonly mimeType: string
  readonly buffer: Buffer
}

export const prescriptionPng = (): UploadFixture => ({
  name: 'prescription.png',
  mimeType: 'image/png',
  buffer: pngBytes(4, 0xff),
})

export const labReportPng = (): UploadFixture => ({
  name: 'lab-report.png',
  mimeType: 'image/png',
  buffer: pngBytes(4, 0x40),
})

/**
 * A file the route must refuse: the right extension is not a claim about the bytes, and
 * `application/x-msdownload` is not on the accept list.
 */
export const notAnImage = (): UploadFixture => ({
  name: 'notes.exe',
  mimeType: 'application/x-msdownload',
  buffer: Buffer.from('MZ this is not a photograph of a prescription', 'ascii'),
})
