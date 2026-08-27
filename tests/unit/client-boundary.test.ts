import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * The client/server boundary, checked by walking the import graph.
 *
 * ── Why this file exists ────────────────────────────────────────────────────
 * `src/lib/env.ts` throws at module-evaluation time when `window` is defined. That guard
 * is correct and it is also, on its own, useless: nothing in the toolchain reports the
 * mistake. `tsc` is happy — the import type-checks. ESLint is happy — there is no rule
 * that knows which modules are server-only. `next build` is happy, because a throwing
 * module is a perfectly valid module to put in a bundle.
 *
 * So the failure surfaced in the browser, at the worst possible layer. `scene-guard.tsx`
 * imported `@/lib/logger` for one `warn` call; the logger imports `lib/redact`, which
 * imports `lib/env`. The throw ran while the chunk was evaluating — before any React
 * error boundary existed to catch it — so every kiosk screen became the error page in
 * `app/kiosk/error.tsx`, in every browser, on every visit. The unit suite was fully green
 * throughout: 514 tests, none of which loaded a bundle. Only the end-to-end suite saw it,
 * and only as "the heading says This page couldn't load".
 *
 * This test is the cheap version of that discovery. It reads source, resolves imports and
 * fails with the exact chain, in milliseconds, inside `pnpm verify`.
 *
 * ── Value imports only ──────────────────────────────────────────────────────
 * `import type` is erased by the compiler, so a client component may freely name a server
 * type — `store/kiosk.ts` imports `PatientView`, `InterviewState` and `RenderedNotice`
 * that way, and must keep being allowed to. The graph below is built with the TypeScript
 * parser rather than a regular expression precisely so that distinction is made the same
 * way the compiler makes it: `isTypeOnly` on the clause, and the case where every named
 * binding carries its own inline `type`. A regex that got this wrong would either miss a
 * real leak or block a legal type import, and both failures are worse than no test.
 *
 * Re-export declarations count as edges too. Barrels like `components/kiosk/index.ts` are
 * how a leak travels furthest: one `export { … } from` in a barrel puts a module into
 * every bundle that touches any part of it.
 */

const ROOT = resolve(import.meta.dirname, '..', '..')
const SRC = join(ROOT, 'src')

const sourceFiles = (dir: string): readonly string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    return statSync(path).isDirectory()
      ? sourceFiles(path)
      : /\.tsx?$/.test(path)
        ? [path]
        : []
  })

const FILES = sourceFiles(SRC)
const TEXT = new Map(FILES.map((file) => [file, readFileSync(file, 'utf8')]))

/** Repo-relative, forward-slashed, so a failure message reads the same on every OS. */
const show = (file: string): string => relative(ROOT, file).split(sep).join('/')

/**
 * `@/x` and `./x` to a file on disk, mirroring the `paths` alias in tsconfig.json and the
 * extension order a bundler tries. Anything else — a bare package specifier — resolves to
 * `null` and is not an edge in this graph: `node_modules` cannot import `src`.
 */
const resolveSpecifier = (specifier: string, from: string): string | null => {
  const base = specifier.startsWith('@/')
    ? join(SRC, specifier.slice(2))
    : specifier.startsWith('.')
      ? resolve(dirname(from), specifier)
      : null
  if (base === null) return null

  const candidates = [
    `${base}.ts`,
    `${base}.tsx`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
  ]
  return candidates.find((candidate) => TEXT.has(candidate)) ?? null
}

/**
 * True when the declaration brings a runtime value in, and therefore puts the target
 * module in the importer's bundle.
 *
 * Three shapes are erased and so are not edges: `import type { X } from`,
 * `export type { X } from`, and a clause whose every named binding is individually
 * `type`-marked. Everything else survives compilation — including a bare
 * `import './globals.css'`, which has no clause at all and is a real edge.
 */
const isValueEdge = (node: ts.ImportDeclaration | ts.ExportDeclaration): boolean => {
  if (ts.isImportDeclaration(node)) {
    if (node.importClause === undefined) return true
    if (node.importClause.isTypeOnly) return false
    const bindings = node.importClause.namedBindings
    if (
      node.importClause.name === undefined &&
      bindings !== undefined &&
      ts.isNamedImports(bindings)
    ) {
      return !bindings.elements.every((element) => element.isTypeOnly)
    }
    return true
  }

  if (node.isTypeOnly) return false
  const clause = node.exportClause
  if (clause !== undefined && ts.isNamedExports(clause)) {
    return !clause.elements.every((element) => element.isTypeOnly)
  }
  return true
}

const valueImportsOf = (file: string): readonly string[] => {
  const parsed = ts.createSourceFile(
    file,
    TEXT.get(file) ?? '',
    ts.ScriptTarget.ESNext,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )

  const edges: string[] = []
  for (const statement of parsed.statements) {
    const isImport = ts.isImportDeclaration(statement)
    const isExport = ts.isExportDeclaration(statement)
    if (!isImport && !isExport) continue
    if (statement.moduleSpecifier === undefined) continue
    if (!ts.isStringLiteral(statement.moduleSpecifier)) continue
    if (!isValueEdge(statement)) continue

    const target = resolveSpecifier(statement.moduleSpecifier.text, file)
    if (target !== null) edges.push(target)
  }
  return edges
}

const GRAPH = new Map(FILES.map((file) => [file, valueImportsOf(file)]))

/**
 * Every module React will bundle for the browser, as React itself decides it: the
 * `'use client'` directive at the top of a file. Matched with the same tolerance the
 * compiler has for a leading comment block, since every file here opens with one.
 */
const CLIENT_ENTRIES = FILES.filter((file) => {
  const parsed = ts.createSourceFile(
    file,
    TEXT.get(file) ?? '',
    ts.ScriptTarget.ESNext,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
  const first = parsed.statements[0]
  return (
    first !== undefined &&
    ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) &&
    first.expression.text === 'use client'
  )
})

/** The shortest chain from `entry` to `target`, or null. Breadth-first, so it is the shortest. */
const chainTo = (entry: string, target: string): readonly string[] | null => {
  const seen = new Set<string>([entry])
  const queue: string[][] = [[entry]]

  for (let index = 0; index < queue.length; index += 1) {
    const trail = queue[index]
    if (trail === undefined) continue
    const node = trail.at(-1)
    if (node === undefined) continue
    if (node === target) return trail

    for (const next of GRAPH.get(node) ?? []) {
      if (seen.has(next)) continue
      seen.add(next)
      queue.push([...trail, next])
    }
  }
  return null
}

const leaksInto = (target: string): readonly string[] =>
  CLIENT_ENTRIES.flatMap((entry) => {
    const chain = chainTo(entry, target)
    return chain === null ? [] : [chain.map(show).join('\n     -> ')]
  })

describe('the graph this test walks', () => {
  /**
   * A guard rail on the guard rail. If the parser or the alias resolution silently broke,
   * every assertion below would pass by finding nothing — the most dangerous way for a
   * test like this to fail. These three facts are true of the tree today and cheap to
   * check, and any one of them going false means the walk itself is broken.
   */
  it('found the source tree, the client entries and real edges', () => {
    expect(FILES.length).toBeGreaterThan(100)
    expect(CLIENT_ENTRIES.length).toBeGreaterThan(20)
    expect(CLIENT_ENTRIES.map(show)).toContain('src/components/three/scene-guard.tsx')
    expect(CLIENT_ENTRIES.map(show)).toContain('src/store/kiosk.ts')

    /** A barrel edge and an alias edge, both of which the resolver has to get right. */
    const flow = GRAPH.get(join(SRC, 'app', 'kiosk', 'page.tsx')) ?? []
    expect(flow.map(show)).toContain('src/components/kiosk/flow/index.ts')
  })

  it('does not count an erased type import as an edge', () => {
    const store = (GRAPH.get(join(SRC, 'store', 'kiosk.ts')) ?? []).map(show)
    /** All three are `import type` in that file and must stay legal. */
    expect(store).not.toContain('src/features/intake/repository.ts')
    expect(store).not.toContain('src/features/interview/state.ts')
    expect(store).not.toContain('src/features/consent/render.ts')
  })
})

describe('no client module reaches server-only code', () => {
  /**
   * The one that crashed the kiosk. `env.ts` throws on evaluation in a browser, so any
   * chain here is not a style complaint but a dead application.
   */
  it('never reaches src/lib/env.ts', () => {
    const leaks = leaksInto(join(SRC, 'lib', 'env.ts'))
    expect(
      leaks,
      `env.ts throws when it evaluates in a browser, so each chain below is a kiosk that ` +
        `renders app/kiosk/error.tsx on every visit:\n\n  ${leaks.join('\n\n  ')}\n`,
    ).toEqual([])
  })

  /**
   * The logger is the specific route the leak took, and it is an attractive one: a client
   * component wanting to record something reaches for the same `logger` the rest of the
   * codebase uses. It cannot have it — `lib/redact` pulls in `env` — and the browser has
   * no log pipeline to send to anyway. `scene-guard.tsx` uses `console.warn` and says why.
   */
  it('never reaches src/lib/logger.ts', () => {
    const leaks = leaksInto(join(SRC, 'lib', 'logger.ts'))
    expect(leaks, `the app logger is server-only:\n\n  ${leaks.join('\n\n  ')}\n`).toEqual([])
  })

  /**
   * Modules that would not crash a bundle but must never be in one. An adapter holds the
   * URLs and the credentials of every external service; `db/index.ts` holds the connection
   * string; `session.ts` and `crypto.ts` hold the keys that make a session cookie and PHI
   * encryption mean anything. A client bundle is a file the patient's browser downloads,
   * so a chain into any of these is a disclosure, not a bug report.
   */
  it('never reaches a module that holds a secret or a connection', () => {
    const forbidden = [
      join(SRC, 'db', 'index.ts'),
      join(SRC, 'lib', 'crypto.ts'),
      join(SRC, 'lib', 'redis.ts'),
      join(SRC, 'lib', 'session.ts'),
      join(SRC, 'lib', 'storage.ts'),
      join(SRC, 'adapters', 'registry.ts'),
    ]

    const found = forbidden.flatMap((target) =>
      leaksInto(target).map((chain) => `${show(target)}:\n     ${chain}`),
    )
    expect(found, `server-only modules reachable from the browser:\n\n  ${found.join('\n\n  ')}\n`).toEqual([])
  })
})

describe('the browser guard in env.ts', () => {
  /**
   * The test above proves nothing reaches `env.ts` today. This one proves that if
   * something does reach it tomorrow — through a path this graph cannot see, a dynamic
   * `import()`, a bundler alias — the failure is still immediate and named rather than a
   * process-wide `undefined`.
   */
  it('still throws, by name, when window exists', () => {
    const source = TEXT.get(join(SRC, 'lib', 'env.ts')) ?? ''
    expect(source).toContain("typeof window !== 'undefined'")
    expect(source).toContain('was imported in the browser')
  })
})
