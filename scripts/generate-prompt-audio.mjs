#!/usr/bin/env node
/**
 * Generate the fixed kiosk prompt audio into public/audio/prompts/<lang>/<id>.wav.
 *
 *   node --env-file=.env scripts/generate-prompt-audio.mjs
 *   node --env-file=.env scripts/generate-prompt-audio.mjs --lang hi --force
 *   node --env-file=.env scripts/generate-prompt-audio.mjs --only welcome,done
 *
 * ── Why a cloud TTS is permitted here and nowhere else ──────────────────────
 * §8 Module D: clinical text does not leave the hospital. This script does not
 * violate that, because of *when* it runs and *what* it sends. It runs on a
 * developer machine, before deployment, and the only text it transmits is the
 * fixed courtesy copy in content/audio-prompts.json — no patient appears in it.
 * The output is committed, so a deployed kiosk reads local files and makes no
 * outbound call at all.
 *
 * The line this script must never cross: do not extend it to synthesise
 * patient-specific text (a summary read-back, a name, an answer). That would send
 * PHI to Google and is exactly what the on-prem default exists to prevent. A
 * runtime read-back goes through the `browser` or `bhashini` TTS adapter.
 *
 * Correspondingly GEMINI_API_KEY is deliberately NOT in src/lib/env.ts. That module
 * is the *application's* runtime contract, and a key that appears in it invites
 * someone to call this at request time. It is read from the process environment
 * here, by a build tool, and the app has no knowledge of it.
 *
 * ── Why the Live API and not the TTS model ──────────────────────────────────
 * `gemini-3.1-flash-tts-preview` is the purpose-built TTS model and it works, but
 * its free-tier quota allows roughly four calls before HTTP 429 with a ~25s
 * recovery — measured, not guessed. A 48-file run against it is a long series of
 * backoffs. `gemini-3.1-flash-live-preview` has no such cap.
 *
 * The catch, and the reason for the system instruction below: the Live model is a
 * DIALOG model. Handed a sentence it will by default *reply* to it rather than read
 * it. That would produce prompt audio which does not match the on-screen text — a
 * failure that is silent, because nothing crashes and the file is the right size.
 * So every response is transcribed back (`outputAudioTranscription`) and compared
 * against the input.
 *
 * ── The readback is lossy, and that shapes the comparison ────────────────────
 * `outputAudioTranscription` is best-effort, not a contract. On longer Indic
 * utterances the API stops emitting transcription fragments partway through while
 * the *audio* keeps streaming to completion — measured: a full 26-part, 6s Tamil
 * utterance whose readback was the single first word. The WAV on disk is complete;
 * only the transcript of it is truncated.
 *
 * So an exact transcript is not required. What the gate actually distinguishes is
 * a truncated readback of the RIGHT words from a divergence into WRONG ones. The
 * comparison is therefore word-level and prefix-tolerant:
 *   - transcript equals the manifest text          → exact, pass.
 *   - transcript is a leading run of manifest words → truncated readback, pass.
 *     A reply, a translation, or a paraphrase cannot be a prefix of the input —
 *     it would introduce a word that is not there — so a prefix proves the model
 *     read rather than answered.
 *   - transcript introduces a word not in sequence  → divergent, FAIL the build.
 *   - no transcript at all                          → unverifiable, warn (a human
 *     ear is the only check left), but do not fail on it.
 *
 * ── Measured facts (probed against the live API, not assumed) ────────────────
 *   transport   WebSocket, BidiGenerateContent. No REST equivalent.
 *   response    audio/pcm;rate=24000  — raw PCM, NOT a container, hence the
 *               RIFF header synthesised below. Nothing plays bare PCM.
 *   fidelity    read verbatim in all six languages with the instruction below; no
 *               reply, translation or paraphrase in any of 48 files. The dialog
 *               risk above did not materialise once the instruction was in place.
 *   all six shipped languages produce audio with the Zephyr voice.
 */

import { readFile, mkdir, writeFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MANIFEST = path.join(ROOT, 'content', 'audio-prompts.json')
const REPORT = path.join(ROOT, 'content', 'audio-prompts.fidelity.json')
const OUT_ROOT = path.join(ROOT, 'public', 'audio', 'prompts')

const MODEL = 'models/gemini-3.1-flash-live-preview'
const WS_ENDPOINT =
  'wss://generativelanguage.googleapis.com/ws/' +
  'google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'

/**
 * Turns a dialog model into a reader. Every clause here is load-bearing: without
 * "do not translate" it renders Tamil input in English, and without "do not answer"
 * it greets the user back.
 */
const SYSTEM_INSTRUCTION =
  'You are a speech synthesiser, not an assistant. Read the user text aloud ' +
  'VERBATIM in the language it is written in. Do not translate it. Do not answer ' +
  'it, greet, summarise, comment, or add or remove any word. Speak exactly the ' +
  'text given, calmly and clearly, then stop.'

/**
 * Must stay in step with the `shipped` entries of src/lib/i18n/languages.ts. Six,
 * per §9 — a seventh is a config change there and one line here.
 */
const SHIPPED = ['hi', 'en', 'bn', 'mr', 'ta', 'te']

const TURN_TIMEOUT_MS = 90_000
const MAX_ATTEMPTS = 4
const RETRY_BACKOFF_MS = 5_000
/** Small gap between sessions. Not quota — just avoids hammering the socket endpoint. */
const PACE_MS = 750

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const fatal = (message) => {
  process.stderr.write(`error: ${message}\n`)
  process.exit(1)
}

const parseArgs = (argv) => {
  const args = { langs: SHIPPED, force: false, only: null }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--force') args.force = true
    else if (arg === '--lang' || arg === '--only') {
      const value = argv[i + 1]
      i += 1
      if (!value) fatal(`${arg} needs a value`)
      if (arg === '--lang') {
        const langs = value.split(',')
        const unknown = langs.filter((lang) => !SHIPPED.includes(lang))
        if (unknown.length > 0) fatal(`unknown language(s): ${unknown.join(', ')}`)
        args.langs = langs
      } else args.only = value.split(',')
    } else fatal(`unrecognised argument: ${arg}`)
  }
  return args
}

/**
 * Build a RIFF/WAVE header for raw PCM.
 *
 * Rate, depth and channel count are read out of the API's own mime type where it
 * states them, so this adapts instead of producing a file that plays at the wrong
 * pitch. The Live API reports `audio/pcm;rate=24000` — no depth, so 16-bit is the
 * documented default; the TTS model reports `audio/l16;rate=24000;channels=1`, and
 * both shapes are handled.
 * Reference: http://soundfile.sapp.org/doc/WaveFormat/
 */
const convertToWav = (pcm, mimeType) => {
  const rate = /rate=(\d+)/i.exec(mimeType)
  const depth = /audio\/l(\d+)/i.exec(mimeType)
  const channels = /channels=(\d+)/i.exec(mimeType)

  const sampleRate = rate ? Number(rate[1]) : 24_000
  const bitsPerSample = depth ? Number(depth[1]) : 16
  const numChannels = channels ? Number(channels[1]) : 1

  const blockAlign = numChannels * (bitsPerSample / 8)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + pcm.length, 4) // file size minus the first 8 bytes
  header.write('WAVE', 8, 'ascii')
  header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16) // PCM fmt chunk size
  header.writeUInt16LE(1, 20) // format 1 = PCM
  header.writeUInt16LE(numChannels, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * blockAlign, 28) // byte rate
  header.writeUInt16LE(blockAlign, 32)
  header.writeUInt16LE(bitsPerSample, 34)
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(pcm.length, 40)

  return { wav: Buffer.concat([header, pcm]), sampleRate, bitsPerSample, numChannels }
}

/**
 * Compare what was asked for with what was spoken.
 *
 * Punctuation and whitespace are stripped before comparing, because a transcriber
 * is entitled to disagree about a full stop. Word content is not: if the model
 * paraphrased or answered, that survives normalisation and shows up as a mismatch.
 */
const normaliseForCompare = (value) =>
  value
    .normalize('NFC')
    .replace(/[.,!?;:।॥…"'`()\[\]{}—–-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

const wordsOf = (value) => normaliseForCompare(value).split(' ').filter(Boolean)

/**
 * Classify a readback against the text it was meant to be.
 *
 * Compared as WORDS rather than characters so a truncated readback cannot be
 * mistaken for a match on a half-finished word: "नमस्" is a character prefix of
 * "नमस्ते" but not a word prefix, and only the second is evidence of anything.
 *
 * Returns 'exact' | 'truncated' | 'divergent' | 'unverifiable'. Only 'divergent'
 * means the audio is wrong — see the header for why a prefix is trustworthy.
 */
const classifyReadback = (expected, spoken) => {
  const want = wordsOf(expected)
  const got = wordsOf(spoken)
  if (got.length === 0) return 'unverifiable'
  if (got.length === want.length && got.every((word, i) => word === want[i])) return 'exact'
  if (got.length < want.length && got.every((word, i) => word === want[i])) return 'truncated'
  return 'divergent'
}

/**
 * One Live API session, one prompt, one WAV's worth of PCM.
 *
 * A session per prompt rather than one session for all 48: a dialog model
 * accumulates context, and prompt seven read in the shadow of prompts one to six
 * is a prompt that might reference them. Statelessness is worth the reconnect.
 */
const synthesise = ({ apiKey, text, voice }) =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(`${WS_ENDPOINT}?key=${encodeURIComponent(apiKey)}`)
    const chunks = []
    let mimeType = ''
    let transcript = ''
    let sideText = ''
    let settled = false

    const settle = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        socket.close()
      } catch {
        // A close failure on an already-dead socket is not interesting.
      }
      fn(value)
    }

    const timer = setTimeout(
      () => settle(reject, new Error(`timed out after ${TURN_TIMEOUT_MS / 1000}s`)),
      TURN_TIMEOUT_MS,
    )

    socket.addEventListener('open', () => {
      socket.send(
        JSON.stringify({
          setup: {
            model: MODEL,
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
            },
            systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
            // The fidelity gate. Without this there is no way to know the model
            // read the text rather than replied to it.
            outputAudioTranscription: {},
          },
        }),
      )
    })

    socket.addEventListener('message', async (event) => {
      let raw
      try {
        raw =
          typeof event.data === 'string'
            ? event.data
            : Buffer.from(await event.data.arrayBuffer()).toString('utf8')
      } catch (cause) {
        return settle(reject, new Error('unreadable frame', { cause }))
      }

      let message
      try {
        message = JSON.parse(raw)
      } catch {
        return // Non-JSON keepalive frames are not an error.
      }

      if (message.error) {
        const detail = message.error.message ?? JSON.stringify(message.error)
        return settle(reject, new Error(String(detail).slice(0, 300)))
      }

      if (message.setupComplete) {
        socket.send(
          JSON.stringify({
            clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true },
          }),
        )
        return
      }

      const content = message.serverContent
      if (!content) return

      if (content.outputTranscription?.text) transcript += content.outputTranscription.text
      for (const part of content.modelTurn?.parts ?? []) {
        if (part.inlineData?.data) {
          chunks.push(Buffer.from(part.inlineData.data, 'base64'))
          mimeType = part.inlineData.mimeType ?? mimeType
        }
        if (part.text) sideText += part.text
      }

      if (content.turnComplete) {
        if (chunks.length === 0) {
          return settle(reject, new Error('turn completed with no audio'))
        }
        settle(resolve, {
          pcm: Buffer.concat(chunks),
          mimeType,
          transcript: transcript.trim(),
          sideText: sideText.trim(),
        })
      }
    })

    socket.addEventListener('error', () =>
      settle(reject, new Error('websocket error')),
    )
    socket.addEventListener('close', (event) => {
      if (chunks.length === 0) {
        settle(reject, new Error(`closed before audio (code ${event.code}) ${event.reason ?? ''}`.trim()))
      }
    })
  })

/** Retries transient transport failures. A rejected turn is cheap to redo. */
const synthesiseWithRetry = async ({ apiKey, text, voice, label }) => {
  let lastError
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      return await synthesise({ apiKey, text, voice })
    } catch (error) {
      lastError = error
      if (attempt === MAX_ATTEMPTS) break
      const wait = RETRY_BACKOFF_MS * attempt
      process.stdout.write(
        `    ${label}: ${error instanceof Error ? error.message : error} — retrying in ${wait / 1000}s\n`,
      )
      await sleep(wait)
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

const alreadyGenerated = async (file) => {
  try {
    const info = await stat(file)
    return info.size > 44 // a bare header means a failed write, not a hit
  } catch {
    return false
  }
}

const main = async () => {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    fatal(
      'GEMINI_API_KEY is not set.\n' +
        '  Put it in .env (gitignored) and run:\n' +
        '    node --env-file=.env scripts/generate-prompt-audio.mjs\n' +
        '  This key is for THIS SCRIPT ONLY. It is a build-time tool; the running\n' +
        '  application never calls Google (§8 Module D).',
    )
  }

  const args = parseArgs(process.argv.slice(2))
  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'))
  const voice = manifest.voice
  if (!voice) fatal('manifest has no "voice"')

  const prompts = args.only
    ? manifest.prompts.filter((prompt) => args.only.includes(prompt.id))
    : manifest.prompts
  if (prompts.length === 0) fatal('no prompts matched --only')

  const jobs = []
  for (const lang of args.langs) {
    for (const prompt of prompts) {
      const text = prompt.text?.[lang]
      if (!text) {
        process.stdout.write(`  ·  ${lang}/${prompt.id}: no text in manifest, skipping\n`)
        continue
      }
      jobs.push({ lang, id: prompt.id, text })
    }
  }

  process.stdout.write(
    `generating ${jobs.length} file(s)\n` +
      `model     ${MODEL}\n` +
      `voice     ${voice}\n` +
      `languages ${args.langs.join(' ')}\n\n`,
  )

  let written = 0
  let skipped = 0
  let bytesTotal = 0
  const failures = []
  const divergent = []
  const unverifiable = []
  let truncatedCount = 0
  const fidelity = []

  for (const job of jobs) {
    const dir = path.join(OUT_ROOT, job.lang)
    const outFile = path.join(dir, `${job.id}.wav`)
    const label = `${job.lang}/${job.id}`

    if (!args.force && (await alreadyGenerated(outFile))) {
      skipped += 1
      process.stdout.write(`  ·  ${label} (exists)\n`)
      continue
    }

    try {
      const result = await synthesiseWithRetry({ apiKey, text: job.text, voice, label })
      const { wav, sampleRate, bitsPerSample } = convertToWav(result.pcm, result.mimeType)

      await mkdir(dir, { recursive: true })
      await writeFile(outFile, wav)

      const seconds = result.pcm.length / ((sampleRate * bitsPerSample) / 8)
      const spoken = result.transcript
      const readback = classifyReadback(job.text, spoken)

      written += 1
      bytesTotal += wav.length
      fidelity.push({
        file: `${job.lang}/${job.id}.wav`,
        readback,
        seconds: Number(seconds.toFixed(2)),
        // A clean readback needs no evidence stored; anything else keeps the
        // words so the report can be judged by eye.
        ...(readback === 'exact' ? {} : { expected: job.text, spoken: spoken || '(none)' }),
      })

      // The marker in the console: ✓ read correctly (whole or truncated readback),
      // ? spoke but could not be verified, ! diverged from the text.
      const mark = readback === 'divergent' ? '!' : readback === 'unverifiable' ? '?' : '✓'
      if (readback === 'divergent') divergent.push(label)
      else if (readback === 'unverifiable') unverifiable.push(label)
      else if (readback === 'truncated') truncatedCount += 1

      process.stdout.write(
        `  ${mark}  ${label.padEnd(22)} ${seconds.toFixed(2)}s  ` +
          `${String(Math.round(wav.length / 1024)).padStart(4)} KiB` +
          `${readback === 'divergent' ? '   ← SPOKEN TEXT DIFFERS' : ''}` +
          `${readback === 'unverifiable' ? '   ← no readback, verify by ear' : ''}\n`,
      )
      if (result.sideText) {
        process.stdout.write(`       model also emitted text: ${result.sideText.slice(0, 120)}\n`)
      }
      await sleep(PACE_MS)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      failures.push({ label, message })
      process.stdout.write(`  ✗  ${label}: ${message}\n`)
    }
  }

  if (fidelity.length > 0) {
    await writeFile(
      REPORT,
      `${JSON.stringify(
        {
          $comment: [
            'Generated by scripts/generate-prompt-audio.mjs — do not edit by hand.',
            '',
            'Each entry records how the model\'s own readback of the audio compared',
            'to the manifest text it was given:',
            '  exact        readback matched word for word.',
            '  truncated    readback was a leading run of the right words and then',
            '               stopped. The API\'s transcription is lossy on longer',
            '               Indic utterances while the audio itself completes — a',
            '               prefix cannot be a reply or a translation, so the file',
            '               is trusted. Check `seconds` looks right for the line.',
            '  divergent    readback introduced words that are not in the text. The',
            '               file does not say what the screen says. Regenerate it.',
            '  unverifiable no readback came back at all. Only an ear can check it.',
            '',
            'This is a machine check of FIDELITY, not of TRANSLATION QUALITY — the',
            '[CHECK] in content/audio-prompts.json still needs a native speaker.',
          ],
          model: MODEL,
          voice,
          results: fidelity,
        },
        null,
        2,
      )}\n`,
    )
  }

  process.stdout.write(
    `\nwritten ${written} · skipped ${skipped} · failed ${failures.length}` +
      ` · divergent ${divergent.length} · truncated readback ${truncatedCount}` +
      ` · unverifiable ${unverifiable.length} · ${(bytesTotal / 1024 / 1024).toFixed(2)} MiB new\n`,
  )

  if (truncatedCount > 0) {
    process.stdout.write(
      `\n${truncatedCount} file(s) had a truncated readback — the right words, cut short by the\n` +
        `API's transcriber rather than by the model. Treated as read correctly; see the\n` +
        `note in content/audio-prompts.fidelity.json.\n`,
    )
  }

  if (unverifiable.length > 0) {
    process.stdout.write(
      `\nNo readback at all for: ${unverifiable.join(', ')}\n` +
        `Audio was produced but nothing verified it. Listen to these before a demo.\n`,
    )
  }

  if (divergent.length > 0) {
    process.stdout.write(
      `\nSPOKEN TEXT DIFFERS from the manifest for: ${divergent.join(', ')}\n` +
        `See content/audio-prompts.fidelity.json. Re-run those with --only <id> --force;\n` +
        `if it persists the dialog model is paraphrasing and the prompt wording needs\n` +
        `simplifying, or that file should come from the dedicated TTS model instead.\n`,
    )
    process.exitCode = 1
  }

  if (failures.length > 0) {
    process.stdout.write(
      '\nRe-run the same command to retry only what is missing — existing files are\n' +
        'skipped, so an interrupted run costs nothing.\n',
    )
    process.exitCode = 1
  }
}

await main()
