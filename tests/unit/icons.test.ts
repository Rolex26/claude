/**
 * The icon gate.
 *
 * `scripts/generate-icons.mjs` hard-codes three sRGB triples because it runs under
 * plain Node with no TypeScript loader and so cannot import PRIMITIVE_HEX. That is
 * a duplicated constant, and a duplicated constant drifts. This file is the reason
 * it cannot: it parses the literal out of the script source and asserts it against
 * the token file, so changing a primitive without regenerating the icons fails
 * `pnpm test` rather than shipping an icon in last month's green.
 *
 * It then decodes the emitted PNGs. Asserting the files merely EXIST would pass
 * for a zero-byte file, and asserting their byte length would pass for a valid PNG
 * of the wrong colour — so the check goes all the way to a pixel. A full inflate
 * is nine lines here because the encoder writes filter 0 on every scanline, which
 * makes the decode a memcpy rather than a filter reconstruction.
 *
 * ── What the pixel probes prove ──────────────────────────────────────────────
 *   corner   the background: bone for `any`, drape-deep for `maskable`. A
 *            maskable icon whose corners are bone is the bug this catches — a
 *            circular launcher crop would cut a pale ring out of the mark.
 *   centre   the glyph. The stem passes through the exact centre in both
 *            variants, so a centre pixel that is not bone means the mark did not
 *            draw, or drew at the wrong scale.
 */

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'

import { describe, expect, it } from 'vitest'

import { PRIMITIVE_HEX } from '@/lib/design/tokens'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const SCRIPT = join(ROOT, 'scripts', 'generate-icons.mjs')
const ICON_DIR = join(ROOT, 'public', 'icons')

// ── A minimal PNG reader ───────────────────────────────────────────────────

type DecodedPng = {
  readonly width: number
  readonly height: number
  readonly pixel: (x: number, y: number) => string
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * Walk the chunk list, concatenate every IDAT, inflate, and index the result.
 *
 * Deliberately strict: it throws on a missing IHDR or a bit depth / colour type
 * the encoder does not emit, rather than returning plausible garbage. A decoder
 * that silently tolerates a malformed file cannot be used as a gate.
 */
const decodePng = (bytes: Buffer): DecodedPng => {
  expect(bytes.subarray(0, 8)).toEqual(PNG_SIGNATURE)

  let offset = 8
  let header: { width: number; height: number } | undefined
  const idat: Buffer[] = []

  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii')
    const data = bytes.subarray(offset + 8, offset + 8 + length)

    if (type === 'IHDR') {
      // 8-bit, colour type 6 (truecolour + alpha), no interlace. Anything else
      // means the encoder changed and this reader is no longer valid for it.
      expect(data[8], 'bit depth').toBe(8)
      expect(data[9], 'colour type').toBe(6)
      expect(data[12], 'interlace').toBe(0)
      header = { width: data.readUInt32BE(0), height: data.readUInt32BE(4) }
    } else if (type === 'IDAT') {
      idat.push(Buffer.from(data))
    } else if (type === 'IEND') {
      break
    }

    offset += 12 + length // length(4) + type(4) + data + crc(4)
  }

  if (!header) throw new Error('PNG has no IHDR chunk')

  const raw = inflateSync(Buffer.concat(idat))
  const stride = header.width * 4

  return {
    ...header,
    pixel: (x, y) => {
      // +1 skips the per-scanline filter byte. The encoder always writes 0
      // (None), so no reconstruction is needed; assert that rather than assume.
      const rowStart = y * (stride + 1)
      expect(raw[rowStart], `filter byte on row ${y}`).toBe(0)
      const i = rowStart + 1 + x * 4
      return `#${raw.subarray(i, i + 3).toString('hex')}`
    },
  }
}

// ── The expected output set ────────────────────────────────────────────────

const ICONS = [
  { file: 'icon-192.png', size: 192, purpose: 'any' },
  { file: 'icon-512.png', size: 512, purpose: 'any' },
  { file: 'icon-maskable-192.png', size: 192, purpose: 'maskable' },
  { file: 'icon-maskable-512.png', size: 512, purpose: 'maskable' },
  { file: 'apple-touch-icon.png', size: 180, purpose: 'any' },
  { file: 'icon-48.png', size: 48, purpose: 'any' },
  { file: 'icon-32.png', size: 32, purpose: 'any' },
] as const

describe('the generator and the tokens agree', () => {
  const source = readFileSync(SCRIPT, 'utf8')

  /**
   * Pull `name: [0x.., 0x.., 0x..]` out of the COLOR literal. Parsing source is
   * usually a smell, but the alternative — importing the script — would execute
   * it and write files as a side effect of a test run, and the alternative to
   * THAT is having no gate at all on the one constant that is duplicated by
   * necessity.
   */
  const declared = new Map<string, string>()
  const colorBlock = /const COLOR = \{([\s\S]*?)\n\}/.exec(source)
  for (const match of colorBlock?.[1]?.matchAll(
    /(\w+):\s*\[\s*0x([0-9a-f]{2}),\s*0x([0-9a-f]{2}),\s*0x([0-9a-f]{2})\s*\]/gi,
  ) ?? []) {
    const [, name, r, g, b] = match
    if (name === undefined) continue
    declared.set(name, `#${r}${g}${b}`.toLowerCase())
  }

  it('parses three colours out of the script', () => {
    // Guards the regex itself: if the literal is reformatted and this drops to
    // zero entries, every assertion below would vacuously pass.
    expect([...declared.keys()].sort()).toEqual(['bone', 'drapeDeep', 'slateDeep'])
  })

  it.each([
    ['bone', 'bone'],
    ['drapeDeep', 'drape-deep'],
    ['slateDeep', 'slate-deep'],
  ] as const)('%s matches PRIMITIVE_HEX[%s]', (scriptName, tokenName) => {
    expect(declared.get(scriptName)).toBe(PRIMITIVE_HEX[tokenName].toLowerCase())
  })
})

describe('the committed icons', () => {
  it.each(ICONS)('$file is a $size×$size PNG', ({ file, size }) => {
    const png = decodePng(readFileSync(join(ICON_DIR, file)))
    expect(png.width).toBe(size)
    expect(png.height).toBe(size)
  })

  it.each(ICONS)('$file has a $purpose background in its corner', ({ file, purpose }) => {
    const png = decodePng(readFileSync(join(ICON_DIR, file)))
    const expected = (
      purpose === 'maskable' ? PRIMITIVE_HEX['drape-deep'] : PRIMITIVE_HEX.bone
    ).toLowerCase()
    const last = png.width - 1
    expect(png.pixel(0, 0)).toBe(expected)
    expect(png.pixel(last, last)).toBe(expected)
  })

  it.each(ICONS)('$file draws the glyph through its centre', ({ file }) => {
    const png = decodePng(readFileSync(join(ICON_DIR, file)))
    const mid = Math.floor(png.width / 2)
    expect(png.pixel(mid, mid)).toBe(PRIMITIVE_HEX.bone.toLowerCase())
  })
})

describe('regeneration is deterministic', () => {
  /**
   * Byte-identical output is what makes the icons safe to commit: an operator can
   * re-run the generator to confirm the files match the source, and a diff on a
   * binary asset then means a real change rather than a timestamp. `deflateSync`
   * at a fixed level with no timestamp field is what buys this.
   */
  it('produces the same bytes as the committed files', () => {
    const before = ICONS.map(({ file }) => readFileSync(join(ICON_DIR, file)))
    execFileSync(process.execPath, [SCRIPT], { cwd: ROOT, stdio: 'ignore' })
    const after = ICONS.map(({ file }) => readFileSync(join(ICON_DIR, file)))
    for (const [index, icon] of ICONS.entries()) {
      expect(after[index], `${icon.file} changed on regeneration`).toEqual(before[index])
    }
  })
})
