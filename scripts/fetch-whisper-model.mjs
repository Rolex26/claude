/**
 * Fetch the local speech-to-text weights.
 *
 *   pnpm fetch:whisper-model
 *
 * One file, ~148 MB, into `./models/` — which `docker-compose.yml` bind-mounts into
 * the `whisper` service at `/models`. Nothing else in the repository needs it, and
 * nothing in the repository ships it: 148 MB of binary weights in git history is a
 * clone every contributor pays for forever, and the file is byte-identical for
 * everyone, so a download script is strictly better than a commit. `.gitignore`
 * refuses the directory's contents as a backstop.
 *
 * ── Why this model and not a bigger one ──────────────────────────────────────
 * `base.en` is the smallest checkpoint that produces a usable clinical transcript on
 * CPU. `small.en` is ~466 MB and roughly 3× the compute for a difference a patient
 * re-reading their own answer would rarely notice; `tiny.en` is 75 MB and starts
 * dropping drug names. A kiosk in an OPD is a mid-range PC with no GPU, and this
 * runs there.
 *
 * ── ENGLISH ONLY, and the `.en` in the filename is the whole reason ──────────
 * This is an English-only checkpoint. Handed Hindi or Tamil speech it does not
 * error — it emits confident English-looking words, which is worse than an error
 * because it reaches a doctor looking like a transcript. So the adapter refuses
 * every locale but `en` and the kiosk draws no microphone for the other five: voice
 * is English-only today, every language types, and no language gets a
 * silently-degraded transcript.
 *
 * Do NOT "fix" that by pointing this script at `ggml-base.bin` (the multilingual
 * checkpoint). Base-size multilingual accuracy on Indian-language clinical speech is
 * not something this project has measured, and shipping it unmeasured is the same
 * mistake with a different filename. The gate lives in `asrLanguages()` in
 * `src/adapters/registry.ts`.
 *
 * ── Verified, not just downloaded ────────────────────────────────────────────
 * Size and SHA-256 are pinned below and checked before the file is put in place. A
 * truncated download of a model file does not announce itself: whisper.cpp fails to
 * load it with a message about tensor shapes, several layers away from the actual
 * cause. Verifying here turns that into one sentence.
 */

import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { open } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const MODELS_DIR = resolve(HERE, '..', 'models')

/**
 * `ggerganov/whisper.cpp` on Hugging Face, verified live at the time of writing:
 * a HEAD returns 302 to the CDN with `x-linked-size: 147964211`.
 *
 * [CHECK] Note the org: the CODE moved to `ggml-org/whisper.cpp` on GitHub, and the
 * Docker images did too, but the Hugging Face WEIGHTS repo is still `ggerganov` —
 * `huggingface.co/ggml-org/whisper.cpp` answers 401, i.e. it does not exist
 * publicly. If this URL ever starts 404ing, that migration is the first thing to
 * check, and `models/download-ggml-model.sh` upstream is where the current host
 * is written down.
 */
const MODEL = {
  name: 'ggml-base.en.bin',
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin',
  bytes: 147_964_211,
  /**
   * The git-lfs object id from Hugging Face's own tree API, which for this repo is
   * the SHA-256 of the file content. If upstream re-uploads the checkpoint this will
   * mismatch and the script will refuse — deliberately. A silently different set of
   * weights is a silently different transcript.
   */
  sha256: 'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002',
}

const MiB = 1024 * 1024

const say = (message) => {
  process.stdout.write(`${message}\n`)
}

const digestOf = async (path) => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

/** `null` when the path does not exist — every other error is real and rethrown. */
const sizeOf = async (path) => {
  try {
    return (await stat(path)).size
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'ENOENT') return null
    throw error
  }
}

/**
 * Stream to a `.part` file, then rename.
 *
 * The rename is the point: an interrupted run leaves `ggml-base.en.bin.part`, which
 * matches nothing and gets overwritten next time, rather than a half-written
 * `ggml-base.en.bin` that the container will happily try to load.
 */
const download = async (url, destination, expectedBytes) => {
  const partial = `${destination}.part`
  await rm(partial, { force: true })

  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok) {
    throw new Error(`${url} answered HTTP ${response.status}`)
  }
  if (response.body === null) {
    throw new Error(`${url} answered with no body`)
  }

  const declared = Number(response.headers.get('content-length') ?? '0')
  const total = declared > 0 ? declared : expectedBytes

  const handle = await open(partial, 'w')
  let written = 0
  let lastReport = 0
  try {
    for await (const chunk of response.body) {
      await handle.write(chunk)
      written += chunk.length
      /**
       * Every 8 MiB rather than every chunk. A progress line per chunk is tens of
       * thousands of lines in a CI log, and the whole point of printing progress is
       * that a 148 MB download on clinic wifi looks like a hang otherwise.
       */
      if (written - lastReport >= 8 * MiB) {
        lastReport = written
        const percent = total > 0 ? Math.round((written / total) * 100) : 0
        say(`  ${(written / MiB).toFixed(0)} MiB (${percent}%)`)
      }
    }
  } finally {
    await handle.close()
  }

  return { partial, written }
}

const main = async () => {
  await mkdir(MODELS_DIR, { recursive: true })
  const destination = join(MODELS_DIR, MODEL.name)

  const existing = await sizeOf(destination)
  if (existing === MODEL.bytes) {
    say(`Verifying the ${MODEL.name} already in models/ …`)
    const digest = await digestOf(destination)
    if (digest === MODEL.sha256) {
      say(`${MODEL.name} is present and verified. Nothing to do.`)
      return
    }
    say(`  checksum mismatch (${digest}); re-downloading`)
  } else if (existing !== null) {
    say(`models/${MODEL.name} is ${existing} bytes, expected ${MODEL.bytes}; re-downloading`)
  }

  say(`Fetching ${MODEL.name} (~${Math.round(MODEL.bytes / MiB)} MiB)`)
  say(`  from ${MODEL.url}`)
  const { partial, written } = await download(MODEL.url, destination, MODEL.bytes)

  if (written !== MODEL.bytes) {
    await rm(partial, { force: true })
    throw new Error(
      `downloaded ${written} bytes, expected ${MODEL.bytes}. The file was NOT installed.`,
    )
  }

  const digest = await digestOf(partial)
  if (digest !== MODEL.sha256) {
    await rm(partial, { force: true })
    throw new Error(
      `SHA-256 mismatch. The file was NOT installed.\n` +
        `  expected ${MODEL.sha256}\n` +
        `  received ${digest}\n` +
        `If upstream legitimately re-published the checkpoint, update MODEL.sha256 in ` +
        `scripts/fetch-whisper-model.mjs in the same commit that says why.`,
    )
  }

  await rename(partial, destination)
  say(`\nInstalled models/${MODEL.name} (${written} bytes, sha256 verified).`)
  say('')
  say('Next:')
  say('  docker compose --profile voice up -d whisper')
  say('  # then set ASR_ADAPTER=whisper in .env  (English only — see .env.example)')
}

await main().catch((error) => {
  process.exitCode = 1
  process.stderr.write(`\nfetch-whisper-model failed: ${error.message}\n`)
})
