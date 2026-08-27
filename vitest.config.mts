import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

/**
 * No `vite-tsconfig-paths` and no `@vitejs/plugin-react`.
 *
 * The alias is three lines, and the React plugin's peer graph in this version
 * range pulls vite 8 plus an oxc/babel transform chain. Vitest 4 already
 * transforms TSX through esbuild, and §4 requires `features/` to contain zero
 * React imports — so the logic that most needs testing needs no plugin at all.
 * Component tests use the `jsdom` environment set per-file via a docblock.
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    // Default to Node: the ontology, the FSM, the red-flag rules and the
    // contrast gate are all pure. Files that need a DOM opt in with
    // `// @vitest-environment jsdom`.
    environment: 'node',
    include: ['tests/unit/**/*.test.ts', 'tests/unit/**/*.test.tsx'],
    setupFiles: ['tests/unit/setup.ts'],
    // A hanging test in CI is indistinguishable from a broken one.
    testTimeout: 10_000,
  },
})
