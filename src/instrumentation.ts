/**
 * Next's server startup hook.
 *
 * `register()` is called once per server instance, before the first request is
 * accepted. That ordering is the whole reason this file exists: the development
 * stand-in stores have to be listening before any module that opens a connection at
 * import time gets imported, and there is no other place in a Next app that runs
 * strictly earlier than the first request.
 *
 * ── The two guards ───────────────────────────────────────────────────────────
 * `NEXT_RUNTIME` is checked because this hook also runs in the edge runtime, where
 * `node:net` does not exist — an unguarded import would fail the edge bundle at
 * build time, not at runtime, which is a confusing way to find out.
 *
 * The import is dynamic so the edge bundle never traces the PGlite packages at all.
 * They are devDependencies; a static import would pull a WebAssembly PostgreSQL into
 * the `output: 'standalone'` production artefact.
 *
 * Everything else about whether to start anything — production, the
 * `DEV_STORE_FALLBACK` flag, whether a real service is already listening — is
 * decided inside `startDevStores`, so this file has no policy in it.
 */

export const register = async (): Promise<void> => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return

  const { startDevStores } = await import('@/lib/dev-store')
  await startDevStores()
}
