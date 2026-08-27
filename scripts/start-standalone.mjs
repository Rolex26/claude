/**
 * Run the app the way the container runs it.
 *
 * `next.config.ts` sets `output: 'standalone'`, and `next start` is not the runner for that
 * output — Next 16 says so on every boot:
 *
 *     ⚠ "next start" does not work with "output: standalone" configuration.
 *       Use "node .next/standalone/server.js" instead.
 *
 * It is not an idle warning. `next start` serves out of the full `.next` tree with the whole
 * `next` package present, and the standalone bundle is a different artefact: a traced
 * `server.js` with its own minimal `node_modules`, which deliberately does NOT include
 * `.next/static` or `public/`. Those have to be copied in, and `Dockerfile` copies them in
 * three explicit `COPY` lines for exactly that reason. Miss one and the kiosk boots with no
 * icons and none of the 48 prompt WAVs — mute, and with nothing in the log to say so.
 *
 * ── This is a production-only runner, and that is not a choice ───────────────
 * Line 5 of the generated `server.js` is `process.env.NODE_ENV = 'production'`,
 * unconditionally, before anything else loads. So this cannot be pointed at a development or
 * test environment: `src/lib/env.ts` will refuse to start under production rules while the
 * local defaults are in place, which is env.ts working correctly. Give it a real environment
 * — a filled `.env.local`, or the compose file's — or expect the refusal.
 *
 * That is also why `playwright.config.ts` drives `next start` instead of this script, and it
 * is recorded there: the end-to-end suite depends on NODE_ENV=test being neither development
 * nor production, which this artefact cannot provide. The consequence is a real gap rather
 * than a solved problem — nothing automated proves the deployed artefact serves its own
 * assets, and this script is what makes checking it by hand a single command.
 *
 * ── HOSTNAME is left alone on purpose ───────────────────────────────────────
 * `server.js` binds `process.env.HOSTNAME || '0.0.0.0'`. The Dockerfile wants `0.0.0.0`, and
 * a local check usually wants the loopback. Setting a default here would quietly override
 * one of them. It is also not a variable that is reliably absent — Docker sets it to the
 * container id, and CI runners set it to the machine — so the value is read, reported on the
 * line below, and never invented. A server bound to whatever that resolves to fails as
 * "connection refused" with no clue as to the cause, which is why it is printed.
 */

import { spawn } from 'node:child_process'
import { cp, access } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const standalone = join(root, '.next', 'standalone')
const server = join(standalone, 'server.js')

const exists = async (path) => {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

if (!(await exists(server))) {
  console.error(
    `No standalone server at ${server}\n` +
      'Run `pnpm build` first — `output: standalone` writes it during the build.',
  )
  process.exit(1)
}

/**
 * Both copies, every time, because a stale one is indistinguishable from a correct one at a
 * glance. `recursive` with `force` overwrites in place rather than failing on the second run,
 * and `public/` is optional only in the sense that a repo without it should say so plainly
 * instead of booting a kiosk that cannot speak.
 */
await cp(join(root, '.next', 'static'), join(standalone, '.next', 'static'), {
  recursive: true,
  force: true,
})

if (await exists(join(root, 'public'))) {
  await cp(join(root, 'public'), join(standalone, 'public'), { recursive: true, force: true })
} else {
  console.warn('No public/ directory — the kiosk will boot without its prompt audio or icons.')
}

const host = process.env.HOSTNAME ?? '0.0.0.0'
console.log(`standalone server: ${server}\nbinding ${host}:${process.env.PORT ?? 3000}`)

/**
 * `cwd` is the standalone directory because `server.js` resolves `.next` and `public`
 * relative to itself; started from the repo root it would find the untraced originals and the
 * whole point of running the traced artefact would be lost.
 *
 * Signals are forwarded rather than left to the default, so Playwright's teardown and a
 * `docker stop` both actually stop the child instead of orphaning it on the port.
 */
const child = spawn(process.execPath, [server], {
  cwd: standalone,
  stdio: 'inherit',
  env: process.env,
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    child.kill(signal)
  })
}

child.on('exit', (code, signal) => {
  process.exit(signal === null ? (code ?? 0) : 1)
})
