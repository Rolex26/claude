import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { PRIMITIVE_HEX } from '@/lib/design/tokens'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OFFLINE = readFileSync(join(ROOT, 'public', 'offline.html'), 'utf8')

// Comments stripped: the file's own header discusses `<script>` and would otherwise
// fail the inertness check below by describing it.
const MARKUP = OFFLINE.replace(/<!--[\s\S]*?-->/g, '')

// A static file cannot import tokens.ts, so its three primitives are duplicated by
// necessity. This is the gate the file's own header asked for.
describe('the offline page and the tokens agree', () => {
  const declared = new Map<string, string>()
  for (const match of MARKUP.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6});/gi)) {
    const [, name, hex] = match
    if (name === undefined || hex === undefined) continue
    declared.set(name, hex.toLowerCase())
  }

  it('parses three custom properties out of the style block', () => {
    expect([...declared.keys()].sort()).toEqual(['bone', 'drape-deep', 'ink'])
  })

  it.each(['bone', 'ink', 'drape-deep'] as const)('--%s matches PRIMITIVE_HEX', (name) => {
    expect(declared.get(name)).toBe(PRIMITIVE_HEX[name].toLowerCase())
  })

  it('the inline SVG stroke is drape-deep', () => {
    // The SVG cannot use var() — a presentation attribute takes a literal.
    const stroke = /stroke="(#[0-9a-f]{6})"/i.exec(MARKUP)?.[1]?.toLowerCase()
    expect(stroke).toBe(PRIMITIVE_HEX['drape-deep'].toLowerCase())
  })

  it('uses no hex colour that is not a primitive', () => {
    const primitives = new Set(Object.values(PRIMITIVE_HEX).map((hex) => hex.toLowerCase()))
    for (const match of MARKUP.matchAll(/#[0-9a-f]{6}/gi)) {
      expect(primitives, `${match[0]} is not in PRIMITIVE_HEX`).toContain(
        match[0].toLowerCase(),
      )
    }
  })
})

describe('the offline page stays servable from cache', () => {
  it('carries no script', () => {
    // It is served with the CSP header it was cached under, whose nonce is stale, so
    // any script would be blocked. Inertness is the requirement.
    expect(MARKUP).not.toMatch(/<script/i)
    expect(MARKUP).not.toMatch(/\son(click|load|error|focus|input|change)\s*=/i)
    expect(MARKUP).not.toContain('javascript:')
  })

  it('recovers by meta refresh, which is its only mechanism', () => {
    expect(MARKUP).toMatch(/<meta\s+http-equiv="refresh"\s+content="20"\s*\/>/i)
  })

  it('fetches nothing, because offline means offline', () => {
    expect(MARKUP).not.toMatch(/<link[^>]+rel="stylesheet"/i)
    expect(MARKUP).not.toMatch(/<img\b/i)
    expect(MARKUP).not.toMatch(/url\(/i)
  })
})
