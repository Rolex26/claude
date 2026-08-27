/**
 * Vitest global setup.
 *
 * `@testing-library/jest-dom` extends `expect` with DOM matchers. It is imported
 * unconditionally but only *does* anything in files that opt into jsdom with a
 * `// @vitest-environment jsdom` docblock; in the default Node environment the
 * matchers are registered and simply never used.
 */
import '@testing-library/jest-dom/vitest'
