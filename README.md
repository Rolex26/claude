# MediKiosk

Patient case-taking, moved out of the consultation and into the waiting room.

Smart India Hackathon 2026 · problem statement **SIH26047** · Ministry of Ayush / All India Institute of Ayurveda.

---

## What it is

An Ayurveda outpatient consultation is two to five minutes long, and most of it is spent
asking questions a patient could have answered while waiting. MediKiosk is a wall-mounted
touchscreen in the waiting room that takes the history first — in the patient's own
language, by tap or by voice — and hands the doctor a structured, provenance-tagged draft
to read in the seconds before the patient sits down.

The governing principle is one sentence, and every screen in this repository is built to
keep it true:

> **The machine collects. The doctor decides.**

MediKiosk never diagnoses. Every AI output — the summary, the suggested codes, the red-flag
notices — is a *draft* that a clinician accepts, edits, or rejects. Nothing it produces is
presented to a patient as fact, and nothing reaches a record without a human name attached
to the decision.

## What it is not

To keep the pitch honest, some things this project does **not** claim:

- It does **not** claim to be the first patient-facing clinical intake. Phreesia does this
  at scale in the US. The contribution here is different (see below).
- It does **not** claim audio-linked transcripts are new. What is novel is **provenance
  bound to a structured clinical field** — every answer carries how it was captured (tapped,
  typed, or spoken), by which model, at what confidence, and whether the patient confirmed
  the machine's transcription of their own words.
- It does **not** claim AyuSoft or comparable Ayurveda software does not exist.
- It does **not** assume an official NAMASTE API exists, because none does. See
  [The honesty ledger](#the-honesty-ledger).

---

## Architecture

Three processes, one hospital VM, no patient data leaving the building.

| Surface | Who uses it | Route prefix |
| --- | --- | --- |
| **Kiosk** | Patients, in the waiting room | `/kiosk` |
| **Doctor console** | Clinicians, between patients | `/doctor`, `/doctor/[intakeId]` |
| **Admin console** | Deployment owner | `/admin` |
| **Worker** | Nobody — background jobs (OCR, ASR, summary drafting) | — |

Server Components read the database directly for the first paint; small client islands
handle the parts that mutate, and every mutation goes through an HTTP route so its audit
entry, rate limit, and consent checks all still apply. The kiosk is designed for a
1080×1920 portrait panel; the console for a laptop with a trackpad.

**Everything that touches a patient runs on-premise.** The adapter registry
(`src/adapters/registry.ts`) is the only place an environment variable becomes a running
service, and the defaults in `.env.example` are all local:

```
LLM_ADAPTER=ollama       # on-prem summary drafting
OCR_ADAPTER=tesseract    # on-prem document reading
ASR_ADAPTER=mock         # swap for a Bhashini deployment
TTS_ADAPTER=browser      # the browser's own speech synthesis
ABHA_ADAPTER=mock        # swap for the sandbox/prod ABHA gateway
CODES_ADAPTER=seed       # the hand-curated NAMASTE seed (see the ledger)
```

The Gemini API key some tooling uses is **build-time only** and must never run on patient
text. All PHI stays inside the deployment.

---

## Getting started

Requires Node 22+ (developed on v25) and pnpm. Postgres and Redis run in Docker; if they
are down, a development fallback (`DEV_STORE_FALLBACK=true`) starts an in-process Postgres
(PGlite) and stub queue so the kiosk still boots. **Production refuses that fallback.**

```bash
pnpm install
docker compose up -d          # postgres + redis + minio
pnpm db:migrate               # apply the schema
pnpm dev                      # the app
pnpm worker:dev               # the background worker, in a second terminal
```

Open the kiosk at `http://localhost:3000/kiosk` — Next's default port, since `pnpm dev` is
plain `next dev`. If 3000 is taken, `PORT=3100 pnpm dev` works and 3100 is also the port the
end-to-end suite drives, so nothing in the config has to change. The doctor console is at
`/login`.

### Checks

```bash
pnpm verify                   # typecheck + lint + unit tests, the CI gate
```

`pnpm typecheck`, `pnpm lint`, and `pnpm test` run the three independently. `typedRoutes`
is on, so run `pnpm typegen` after adding a route.

> **This is not the Next.js in your training data.** `AGENTS.md` is written by `next dev`
> and is correct: read the relevant guide under `node_modules/next/dist/docs/` before
> writing routing or data-fetching code.

---

## Security posture

The constraints below are requirements, not aspirations, and several have a test that fails
if they regress.

- **No PHI in the browser.** No token, ABHA number, patient name, health datum, or OTP ever
  reaches `localStorage`, `sessionStorage`, `IndexedDB`, or a URL.
- **No PHI in any log line.**
- **No raw HTML injection.** `dangerouslySetInnerHTML`, `innerHTML`, and `document.write`
  are banned; OCR text and transcripts render as text nodes only.
- **No Aadhaar at rest.** ABHA linkage stores the resulting ABHA *address*, never the
  Aadhaar number used to obtain it.
- **Consent is opt-in.** Every toggle is off by default, nothing is pre-checked, and there
  are exactly five scopes. Erasure spans two tables: `consent_receipts` is append-only and
  holds no personal data; `patient_data` is the erasable PHI. Erasure is three-factor
  (intake id + access code + the typed word `ERASE`) and returns `202` — the console says
  *queued*, never *erased*, until the worker confirms.
- **Strict CSP.** `default-src 'self'`, nonce-based `script-src` with `strict-dynamic`, no
  `unsafe-inline`, no `unsafe-eval`, plus `frame-ancestors 'none'`, `object-src 'none'`,
  `base-uri 'self'`, and a report endpoint. Shipped report-only first, then tightened.
- **Open-redirect defence.** The post-login `?next=` is revalidated against an allowlist
  before any navigation (`safeNext`, gated by `tests/unit/safe-next.test.ts`).
- **Auth is checked on the server, not the edge.** The proxy can only see cookie *presence*;
  a forged, expired, or wrong-kind cookie is rejected by `requireStaffPage`, not the proxy.

---

## The honesty ledger

> I would rather see ten honest `[CHECK]` markers than one confident sentence that is wrong.

This section is the single source of truth for what in MediKiosk is real, what is a
placeholder, and what is drafted by a machine and not yet reviewed by a person. These are
not bugs to hide before a demo — they are the parts a judge, a doctor, or a deploying
hospital is entitled to know about. The strings below are copied from the code that
enforces them, not paraphrased.

### Language coverage

Six languages ship — **Hindi, English, Bengali, Marathi, Tamil, Telugu** — each carrying a
`status` of `shipped` or `planned`. The UI never prints a count, only the list.

Voice coverage, from `voiceCoverageStatement()`:

> Spoken prompts recorded in Hindi, English, Bengali, Marathi, Tamil, Telugu.
> Speaker-verified in English; machine-drafted and awaiting review in Hindi, Bengali,
> Marathi, Tamil, Telugu.

Question wording, from `PROMPT_REVIEW_STATUS`:

> `[CHECK]` question wording in hi, bn, mr, ta, te is machine-drafted and has not been read
> by a native speaker.

The patient sees this claim **in their own language** next to the questions
(`TRANSLATION_STATUS`), not as a bracketed build marker — an earlier version leaked the raw
`[CHECK]` onto the kiosk screen under every clinical question, which is fixed. UI chrome and
the consent notice in bn/mr/ta/te are likewise machine-drafted; `REVIEWED_NOTICE_LOCALES`
records that only `en` and `hi` have been reviewed.

### Terminology (NAMASTE / ICD-11)

There is **no public bulk download and no official machine-readable mapping** for NAMASTE.
This repository ships a **hand-curated seed of 34 terms** (`content/namaste-seed.json`,
curated 2026-08-24) plus a clearly-marked "load your own CSV" path. From the seed's own
verification block:

> Codes were transcribed by hand from the browsable portal and NONE has been checked against
> an official export. The doctor's console shows an 'unverified terminology' badge while
> this is false, and a suggestion from this seed is never presented as authoritative.

No ICD-11 mapping ships. The console's code panel surfaces the "unverified terminology"
caveat **only when the codes adapter is actually the seed** — printing "hand-transcribed"
over codes from a published source would be a different lie about provenance.

### Speech recognition

**Voice is English-only today, every language types, and no language gets a
silently-degraded transcript.** That is the whole position, and it is enforced rather than
documented: `ASR_ADAPTER=whisper` runs a local whisper.cpp sidecar against an English model,
and the kiosk offers the microphone only for English. A patient in Hindi, Bengali, Marathi,
Tamil or Telugu gets the same interview with the keyboard, which works, instead of an English
transcription of their Hindi, which would be worse than nothing in a clinical record.

There is no "IndicWhisper" on Bhashini. The Whisper model is
`ai4bharat/whisper-medium-en--gpu--t4` and it is **English only**. Bhashini model IDs are
copied exactly, including their inconsistent casing — do not normalise them.

### Known gaps still open

- No `AUDIT_ACTION` member exists yet for a red-flag acknowledgement or for ABHA
  verification, so neither is audited.
- A summary draft that fails to enqueue can be left permanently in `drafting`; a document
  that is a sha256 duplicate of an earlier upload never leaves `pending`. No reconciler yet.
- Several `[CHECK]` markers remain in the design tokens (the 88px touch floor, the culori
  gamut-mapping note) and in `src/store/idle.ts`. Each is a recorded judgement, not an
  oversight; grep `[CHECK]` to find them all.
- The `MINIO_KMS_SECRET_KEY` dev default is committed by deliberate choice and **must** be
  replaced for a real deployment.

---

## Naming

Per the design brief, no screen is named after Nadi Pariksha or any Ayurvedic diagnostic
procedure — MediKiosk records history, it does not perform diagnosis. The microphone level
meter is `MicPulse`, labelled "I can hear you". **Marigold is reserved for clinical
urgency**; nothing decorative is ever marigold, so a doctor can trust the colour means the
same thing every time.

---

## Phase status

Built and running:

- The kiosk flow end to end — welcome, consent, identity, interview, documents, review, done.
- The doctor console and the admin console.
- The on-prem adapter registry, with the whisper.cpp ASR sidecar wired in.
- The security posture above, each item with a test behind it.
- The 3D scenes, per §5 — none of them named after a diagnostic procedure.
- The offline service worker: `public/sw.js`, registered by
  `src/app/kiosk/offline-support.tsx` and scoped to `/kiosk` so the doctor console is
  never controlled by it. Navigations are network-only forever — a nonce-based CSP means
  a replayed document carries a stale nonce and every script on it is blocked — and
  nothing under `/api/` is intercepted at all, because Cache Storage is as persistent as
  IndexedDB and §2 applies to it. `/_next/static/`, `/icons/` and `/audio/` are cached on
  use; a failed navigation gets `public/offline.html`, which is script-free and recovers
  by `<meta http-equiv="refresh">`. Serwist was removed: `@serwist/next` is a webpack
  plugin and Turbopack is Next 16's default bundler.
- `pnpm verify` (typecheck + lint + unit tests) and the Playwright end-to-end suite, which
  drives the kiosk by tap **and** by keyboard on a 1080×1920 portrait viewport.
- The three keyboard defects that suite found are fixed. The identity screen's sex control
  used `disabled` while a PATCH was in flight, and a focused button that becomes `disabled`
  is blurred by the browser, so a keyboard patient was thrown to the top of the document on
  every answer — it is `aria-disabled` now, which announces the same state and refuses in
  the handler instead. `ScaleInput` laid out horizontally while arrowing vertically and
  declared no `aria-orientation`. The language grid gave all six tiles their own tab stop
  rather than a roving one. All three groups now move the selection on both axes, per the
  WAI-ARIA radio pattern.

Still open:

- The gaps in [the honesty ledger](#the-honesty-ledger) above, which are the substantive
  ones: no reconciler for a stuck draft, no audit action for a red-flag acknowledgement, and
  a NAMASTE seed no official export has checked.
- The offline page is English-only, for the reason the language section gives, so a Tamil
  patient who loses the network reads one English sentence and a glyph.
- Nothing automated proves the standalone artefact serves its own icons and 48 prompt WAVs.
  `.next/standalone/server.js` pins `NODE_ENV=production` on line 5, so the Playwright
  suite cannot drive it; `pnpm start:standalone` makes it a one-command manual check.
- One test failed once and has not failed again: the consent screen's axe setup, timing out
  on "press Begin, consent title appears", during a 51-test run at 4 workers. Running that
  test alone, its whole spec, and the whole suite again all passed. `playwright.config.ts`
  had `trace: 'on-first-retry'` while local `retries` is 0, so that run captured no trace to
  read — the trace is now retained on any local failure, which is what makes the next
  occurrence diagnosable instead of a second lost run.
