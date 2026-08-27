/**
 * Icon generator.
 *
 * Writes the PWA icon set as real PNG files, with no image library. The whole
 * thing is `zlib.deflateSync` plus four chunk headers, because a PNG is a much
 * simpler container than its reputation suggests and pulling in `sharp` — a
 * native binary, several megabytes, a platform-specific install step — to draw
 * eleven flat rectangles would be a bad trade in a project whose Docker image is
 * deliberately Alpine.
 *
 *   node scripts/generate-icons.mjs
 *
 * Idempotent: same input, byte-identical output, so re-running it produces no
 * diff. There is no randomness and no timestamp anywhere in the encoder.
 *
 * ── What it draws ────────────────────────────────────────────────────────────
 * A bone field, a drape-green rounded square, and a white glyph: a vertical stem
 * crossed by a horizontal bar, offset below centre. It reads as a clinic mark at
 * 512px and as a shape at 48px, which is the only size test that matters for a
 * launcher icon.
 *
 * It is deliberately NOT a caduceus, a rod of Asclepius, a mortar and pestle, or
 * any Ayurvedic instrument. §5's naming rule — do not borrow the vocabulary of a
 * diagnostic procedure for a piece of chrome — applies to pictures as well as
 * words. An app icon that depicts a clinical instrument is making a claim about
 * what the app does, and what this app does is take a history.
 *
 * ── The maskable variant ─────────────────────────────────────────────────────
 * Android crops an adaptive icon to whatever shape the launcher wants, and the
 * guaranteed-visible region is the centre 80% (the "safe zone", 40% radius from
 * centre). The maskable file therefore draws the same glyph at 60% scale on a
 * full-bleed background, so a circular crop takes only background. Shipping one
 * icon marked `any maskable` is the common bug: it gets its corners cut off.
 *
 * ── Colours ──────────────────────────────────────────────────────────────────
 * Taken from PRIMITIVE_HEX in src/lib/design/tokens.ts, hard-coded here as the
 * sRGB values because this script runs under plain Node with no TS loader. If a
 * primitive changes, this list changes with it — they are asserted equal by
 * tests/unit/icons.test.ts so the two cannot drift silently.
 */

import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = join(ROOT, 'public', 'icons')

/** sRGB of the primitives this mark uses. Mirrors PRIMITIVE_HEX. */
const COLOR = {
  bone: [0xf7, 0xf5, 0xef],
  drapeDeep: [0x00, 0x5b, 0x4b],
  slateDeep: [0x12, 0x20, 0x2f],
}

// ── PNG encoding ───────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c
  }
  return table
})()

const crc32 = (buffer) => {
  let c = 0xffffffff
  for (const byte of buffer) {
     
    c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

/** length | type | data | crc(type+data) — the PNG chunk layout. */
const chunk = (type, data) => {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typeAndData), 0)
  return Buffer.concat([length, typeAndData, crc])
}

/**
 * Encode RGBA pixels as a PNG.
 *
 * Filter byte 0 (None) on every scanline. A real encoder would try all five
 * filters per row and keep the smallest; for flat colour fields the gain is
 * negligible and the added code is where bugs would live.
 */
const encodePng = (width, height, rgba) => {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // colour type: truecolour with alpha
  ihdr[10] = 0 // compression: deflate
  ihdr[11] = 0 // filter method: adaptive
  ihdr[12] = 0 // interlace: none

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// ── Drawing ────────────────────────────────────────────────────────────────

const createCanvas = (size, [r, g, b]) => {
  const rgba = Buffer.alloc(size * size * 4)
  for (let i = 0; i < size * size; i += 1) {
    rgba[i * 4] = r
    rgba[i * 4 + 1] = g
    rgba[i * 4 + 2] = b
    rgba[i * 4 + 3] = 0xff
  }
  return rgba
}

const setPixel = (rgba, size, x, y, [r, g, b], alpha = 255) => {
  if (x < 0 || y < 0 || x >= size || y >= size) return
  const i = (y * size + x) * 4
  // Source-over composite. Needed because the rounded-rect and glyph edges are
  // antialiased, and a hard write would produce the stair-stepping that makes a
  // hand-rolled icon look hand-rolled.
  const a = alpha / 255
  rgba[i] = Math.round(rgba[i] * (1 - a) + r * a)
  rgba[i + 1] = Math.round(rgba[i + 1] * (1 - a) + g * a)
  rgba[i + 2] = Math.round(rgba[i + 2] * (1 - a) + b * a)
  rgba[i + 3] = 0xff
}

/**
 * Coverage of a pixel by a rounded rectangle, sampled 4×4.
 *
 * Supersampling rather than an analytic coverage calculation: at 4×4 the error
 * is invisible at every size we emit, and the analytic version for a rounded
 * corner is where an off-by-one would hide.
 */
const roundedRectCoverage = (px, py, x0, y0, x1, y1, radius) => {
  let hits = 0
  for (let sy = 0; sy < 4; sy += 1) {
    for (let sx = 0; sx < 4; sx += 1) {
      const x = px + (sx + 0.5) / 4
      const y = py + (sy + 0.5) / 4
      if (x < x0 || x > x1 || y < y0 || y > y1) continue

      // Distance to the nearest corner centre, clamped into the corner boxes.
      const cx = Math.min(Math.max(x, x0 + radius), x1 - radius)
      const cy = Math.min(Math.max(y, y0 + radius), y1 - radius)
      const dx = x - cx
      const dy = y - cy
      if (dx * dx + dy * dy <= radius * radius) hits += 1
    }
  }
  return hits / 16
}

const fillRoundedRect = (rgba, size, x0, y0, x1, y1, radius, color) => {
  const from = Math.max(0, Math.floor(y0))
  const to = Math.min(size - 1, Math.ceil(y1))
  for (let y = from; y <= to; y += 1) {
    for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(size - 1, Math.ceil(x1)); x += 1) {
      const coverage = roundedRectCoverage(x, y, x0, y0, x1, y1, radius)
      if (coverage > 0) setPixel(rgba, size, x, y, color, Math.round(coverage * 255))
    }
  }
}

/**
 * The mark: a green rounded square carrying a white cross-bar glyph.
 *
 * `scale` shrinks the whole mark toward the centre for the maskable variant. All
 * geometry is expressed as a fraction of `size`, so the same code emits 48px and
 * 512px without a second set of constants.
 */
const drawMark = (rgba, size, scale) => {
  const c = size / 2
  const half = (size * 0.78 * scale) / 2

  fillRoundedRect(
    rgba,
    size,
    c - half,
    c - half,
    c + half,
    c + half,
    half * 0.28,
    COLOR.drapeDeep,
  )

  // The glyph. A stem and a bar, both with rounded ends, the bar sitting below
  // centre so the shape has a top-heavy stability rather than reading as a plus.
  const unit = half * 2
  const stemW = unit * 0.14
  const barH = unit * 0.14
  const barW = unit * 0.52
  const stemTop = c - unit * 0.30
  const stemBottom = c + unit * 0.30
  const barY = c + unit * 0.06

  fillRoundedRect(
    rgba,
    size,
    c - stemW / 2,
    stemTop,
    c + stemW / 2,
    stemBottom,
    stemW / 2,
    COLOR.bone,
  )
  fillRoundedRect(
    rgba,
    size,
    c - barW / 2,
    barY - barH / 2,
    c + barW / 2,
    barY + barH / 2,
    barH / 2,
    COLOR.bone,
  )
}

// ── Output set ─────────────────────────────────────────────────────────────

/**
 * `purpose` decides both the background and the mark scale.
 *
 *   any        bone field, mark at full size. What a desktop launcher shows.
 *   maskable   green field bleeding to the edge, mark at 60%, so any crop shape
 *              a launcher applies lands entirely on background.
 *   monochrome a single-colour silhouette on transparent-equivalent slate, used
 *              by Android's themed-icon mode.
 */
const ICONS = [
  { size: 192, purpose: 'any', file: 'icon-192.png' },
  { size: 512, purpose: 'any', file: 'icon-512.png' },
  { size: 192, purpose: 'maskable', file: 'icon-maskable-192.png' },
  { size: 512, purpose: 'maskable', file: 'icon-maskable-512.png' },
  // Apple has no maskable concept and composites onto white, so the `any`
  // treatment with its own bone field is correct here.
  { size: 180, purpose: 'any', file: 'apple-touch-icon.png' },
  // The favicon sizes. 48 is the one that proves the glyph survives.
  { size: 48, purpose: 'any', file: 'icon-48.png' },
  { size: 32, purpose: 'any', file: 'icon-32.png' },
]

const main = () => {
  mkdirSync(OUT_DIR, { recursive: true })

  for (const { size, purpose, file } of ICONS) {
    const background = purpose === 'maskable' ? COLOR.drapeDeep : COLOR.bone
    const rgba = createCanvas(size, background)
    // A maskable icon draws its mark small on an already-green field, so the
    // rounded square would be invisible; drawing it anyway keeps one code path
    // and the overlap is exact.
    drawMark(rgba, size, purpose === 'maskable' ? 0.6 : 1)

    const png = encodePng(size, size, rgba)
    writeFileSync(join(OUT_DIR, file), png)
    process.stdout.write(`${file.padEnd(28)} ${size}×${size}  ${png.length} bytes\n`)
  }

  process.stdout.write(`\n${ICONS.length} icons written to public/icons/\n`)
}

main()
