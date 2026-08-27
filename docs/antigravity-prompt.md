# Antigravity build prompt — MediKiosk, remaining work

Paste everything below the line into Antigravity. It is written to be self-contained: it
assumes no knowledge of the conversation that produced the existing code.

---

You are working in an existing, working Next.js 16 application at `C:\Users\shabh\Desktop\SIH\medikiosk`.
It is **MediKiosk**, built for Smart India Hackathon 2026, problem statement **SIH26047**
(Patient Case-Taking Software, Ministry of Ayush / All India Institute of Ayurveda). It is a
waiting-room kiosk that takes a patient's history before the consultation, so the doctor's
2–5 minutes are spent on the patient rather than on data entry.

The build is substantially complete: the kiosk flow, the doctor console, the admin console,
the adapter registry, the offline service worker, a 529-test unit suite and a 51-test
Playwright suite all exist. **Your job is the specific remaining work listed in "Tasks"
below — not a rewrite, not a refactor, and not a redesign.**

**Run every command from the repository directory.** `cd C:\Users\shabh\Desktop\SIH\medikiosk`
first. A relative path resolved from the parent `SIH\` folder finds nothing, and it will look
to you like a missing artefact rather than a wrong working directory. This has already cost
one debugging session.

## Read these first, before writing any code

1. `AGENTS.md` — this is **not** the Next.js in your training data. It is Next **16.3.2**,
   where **Turbopack is the default bundler** and `--webpack` is the opt-out. Read the
   relevant guide in `node_modules/next/dist/docs/` before you write code that touches
   routing, caching, middleware/proxy, or the build.
2. `CLAUDE.md` — project rules, including the comment rule (below).
3. `README.md` — in particular `## The honesty ledger` and `## Phase status`, which record
   exactly what is true, what is claimed, and what is still open.
4. `src/lib/env.ts` — every adapter, flag and default.
5. `playwright.config.ts` — read the whole header before you run or change the e2e suite. It
   explains the worker cap, why the suite runs a production build under `NODE_ENV=test`, and
   why it cannot drive the standalone artefact. All three come up in the tasks below.

## The governing principle

**The machine collects, the doctor decides.** MediKiosk never diagnoses. Every AI output is
a *draft* a doctor accepts, edits or rejects. Do not add a feature that infers, scores or
suggests a diagnosis, and do not soften existing wording that says the software does not
diagnose.

## Two rules that override everything else in this prompt

1. **Never weaken a constraint, relax an assertion, raise a timeout or delete a test to make
   the suite pass.** If a test fails, the test is the messenger. Task 1 below is a worked
   example: what looked like a flaky test was a bug that throws real patients out of a real
   intake, and raising a timeout would have buried it permanently.
2. **When you are uncertain, stop and say so.** A sentence beginning "I could not determine
   whether…" is worth more here than a confident paragraph that turns out to be wrong. Do not
   guess at a root cause and then write a fix for the guess.

## Non-negotiable constraints

Violating any of these is a failed task, even if the feature works.

**Privacy and security**
- Never put a token, ABHA number, patient name, health data or OTP in `localStorage`,
  `sessionStorage`, IndexedDB, or a URL. This includes Cache Storage — it is as persistent
  as IndexedDB, which is why the service worker never caches anything under `/api/`.
- `dangerouslySetInnerHTML`, `innerHTML` and `document.write` are banned.
- Never store an Aadhaar number in the database. Store the resulting ABHA address only.
- No PHI in any log line. Logs are structured JSON via `src/lib/logger.ts`; log ids, counts
  and durations, never content.
- The CSP is strict and **nonce-based** (`src/proxy.ts`): `default-src 'self'`,
  `script-src` with a per-request nonce and `strict-dynamic`, no `unsafe-inline` and no
  `unsafe-eval` for scripts, `frame-ancestors 'none'`, `object-src 'none'`,
  `base-uri 'self'`. Do not add an inline `<script>`, and do not weaken the policy to make
  something work. `style-src` keeps `'unsafe-inline'`; `tests/e2e/csp.kiosk.spec.ts:211`
  proves that concession is still required, so leave it and leave that test alone.
- **Never cache an HTML document in the service worker.** A replayed document carries a
  stale nonce and every script on it is blocked. Navigations are network-only, forever.
- Consent is opt-in only. Every toggle is off by default and nothing is pre-checked.
- Erasure uses two tables: `consent_receipts` (append-only, contains **no** personal data)
  and `patient_data` (erasable PHI). It is three-factor (intake id + access code + the typed
  word `ERASE`) and returns **202** — the console says *queued*, never *erased*.
- The kiosk session cookie is opaque and HMAC-signed, `HttpOnly; SameSite=Lax`, and carries
  no claims — no role, no intake id, nothing encoded in the value. The server-side Redis
  record is the security boundary. Task 1 changes when that cookie is re-issued; it must not
  change any of this.

**Honesty**
- Do not claim an official NAMASTE API exists. There is no public bulk download and no
  official machine-readable NAMASTE↔ICD-11 mapping. The app ships a hand-curated seed of
  34 terms (`content/namaste-seed.json`) plus a "load your own CSV" path. Never write code
  that assumes an API.
- There is no "IndicWhisper" model on Bhashini. If you type that string, you have made an
  error. The Whisper model on Bhashini is `ai4bharat/whisper-medium-en--gpu--t4` and it is
  **English only**.
- The Indic voice gap must be described exactly this way, and must not be "fixed" by
  pretending otherwise: **voice is English-only today, every language types, and no language
  gets a silently-degraded transcript.**
- Ship six languages only — `hi, en, bn, mr, ta, te` — each carrying
  `status: 'shipped' | 'planned'`. **Never print a language count; print the list.**
  Bhashini model IDs are copied exactly, including their inconsistent casing. Do not
  normalise them.
- `[CHECK]` markers in the code are *recorded judgements*, not TODOs for you to close. Read
  one before you touch the code near it. Do not delete one to make a file look finished.
- **Report failures honestly rather than tuning assertions to pass.** If a test fails, say
  so and show the output. Ten honest `[CHECK]` markers are better than one confident
  sentence that is wrong.

**Design**
- Never name a screen or scene after Nadi Pariksha or any Ayurvedic diagnostic procedure.
  MediKiosk records history; it does not perform diagnosis.
- **Marigold is reserved for clinical urgency.** Nothing decorative is ever marigold.
- The microphone level meter is `MicPulse`, labelled "I can hear you".
- Targets: the kiosk is a 1080×1920 portrait panel; touch targets hold an 88px floor and
  contrast holds AAA (7:1). `src/lib/design/tokens.ts` is the single source of colour.

**Code style**
- **Write new code with no comments.** Add one only where a line cannot be understood
  without it — a non-obvious security constraint, a library quirk, or a rule whose violation
  would be invisible in the code — and then one or two short lines, never a file-header
  rationale block. Put design rationale in the PR description, the README, or `docs/`.
- **Forward-only.** Do not strip or trim comments from code that already exists. Many older
  files carry long JSDoc headers; leave them alone and do not imitate them. The one edit you
  may make to an existing comment is correcting one that has become **false**.
- **Every file you create must run.** No placeholders, no pseudocode, no `throw new Error('not implemented')`.
- Tests use **no `data-testid`**. Locators are role + accessible name, and all copy is
  imported from `@/content/ui` via `copy(group, lang)`. Follow the conventions already in
  `tests/e2e/support/kiosk.ts`.

## The baseline you are inheriting

Report these numbers yourself before you change anything, and expect them to match.

- `pnpm verify` (typecheck + lint + **529** unit tests) — green.
- `pnpm test:e2e` (**51** Playwright tests) — **red.** The last full run was
  `1 failed, 50 passed (6.7m)`, exit code 1. The failure is
  `[kiosk] › tests\e2e\keyboard.kiosk.spec.ts:58:5 › a patient using only a keyboard can
  complete the whole intake`.
- An earlier full run of the same 51 tests was `51 passed (3.4m)`, exit 0. Both results are
  real. Task 1 explains why the same suite does both, and it is not machine load.

**Record the baseline and then proceed.** A pre-existing failure you have been handed a
diagnosis for is not a reason to stop. What *is* blocking: a failure you cannot explain, or a
*new* failure class your own change introduced. Stop on those and say so.

## Tasks

Do them in this order. After each one, run the checks in "Verifying" and report what
actually happened.

### 1. The kiosk throws out any patient who takes longer than two minutes

This is diagnosed, not a mystery. Do not re-investigate from scratch; verify the diagnosis,
then fix it.

**The symptom.** `tests/e2e/keyboard.kiosk.spec.ts:58` walks the whole intake with the
keyboard only. Partway through the interview the kiosk resets to the welcome screen and the
test fails with:

```
Error: No answer control on screen for: "डॉक्टर से मिलने से पहले"
  - heading "डॉक्टर से मिलने से पहले" [level=1] [ref=e12]
  - radio "हिन्दी Hindi" [checked] [ref=e19]
```

That is the attract screen with the house language selected — the kiosk cleared itself
mid-intake.

**The cause.** From the retained trace's network log, the request sequence was:

```
14:24:26.570  201 POST /api/intake
14:24:35.057  200 POST /api/consent
14:24:43 – 14:25:14   9 × 200 PATCH /api/intake/patient
14:25:19 – 14:26:26  43 × 200 PUT  /api/answers
14:26:27.027  401 PUT  /api/answers      ← 120.457s after the intake POST
```

`KIOSK_IDLE_TIMEOUT_SECONDS` defaults to **120** (`src/lib/env.ts:365`). The 401 lands
120.5 seconds after the session was minted, after 43 consecutive successes with never more
than a five-second gap between them. It is not load and it is not idleness.

`src/lib/session.ts` documents the kiosk session as sliding: *"A kiosk session slides on
every touch and dies `KIOSK_IDLE_TIMEOUT_SECONDS` after the last one."* Half of that is
implemented. `loadSession` re-`EXPIRE`s the Redis record on every successful read, so the
server-side record does slide. But the cookie's `Max-Age` is written **once**, by
`createSession`, and nothing ever re-issues it — `grep -rn "set-cookie" src/` finds exactly
four sites, and the only two that mint a kiosk cookie are `POST /api/intake` and
`POST /api/intake/resume`. So the browser drops `mk_kiosk` 120 seconds after the intake
begins, no matter how active the patient is. The next request arrives with no cookie,
`requireKiosk` throws `SESSION_EXPIRED`, and the kiosk resets.

**Why this matters more than the test.** The interview is roughly forty questions. A patient
who reads carefully, or uses the keyboard, or is elderly, or is in pain, takes longer than
two minutes — and loses the entire intake with no warning. The e2e suite sits right on the
boundary, which is why the tap walk passes and the slower keyboard walk fails: it is a race
against a fixed deadline, and that is what made it look like a flake.

**A dead end, recorded so you do not repeat it.** The obvious first guess is the client-side
idle store. It is wrong. `ACTIVITY_EVENTS` in `src/store/idle.ts:55` includes `keydown`, and
the keyboard driver presses keys every few hundred milliseconds, so the client store never
came close to firing. The 401 is a server decision, not a client reset.

**Do not "fix" this by adding `KIOSK_IDLE_TIMEOUT_SECONDS` to `webServer.env` in
`playwright.config.ts`.** A longer timeout in the test environment makes the suite green and
leaves every real patient exposed. The precedent for lifting a value in that env block is
`RATE_LIMIT_MAX_REQUESTS: '5000'`, and read the comment above it: that is defensible only
because the whole suite is one rate-limit client, which is an artefact of the test harness
and not a property of a real deployment. This is the opposite — the deadline is real and it
is wrong.

**Build.** Make the cookie slide with the record, so the documented behaviour becomes the
actual behaviour. `requireKiosk` already has everything needed: `loadSession` has just
re-`EXPIRE`d the key, and the returned `ActiveSession` carries both `id` and
`expiresInSeconds`. What is missing is a `Set-Cookie` on the way out.

Do it in **one** place, not in fourteen. `grep -rln requireKiosk src/app/api/` lists fourteen
routes; a fix applied route-by-route is a fix the fifteenth route forgets. The
`route()` wrapper in `src/lib/api.ts` already sees both the `Request` object that
`requireKiosk` was handed and the `Response` on its way out, and every response in these
routes is built by the helpers in that file with `new Response`, so appending a header is
safe. A request-scoped channel between the two — for example a `WeakMap` keyed on the
`Request`, staged in `session.ts` and drained in `route()` — gives you exactly one
enforcement point. `src/app/api/intake/route.ts:84` shows the append pattern that already
works in this runtime.

Whatever you choose, hold these:
- The cookie value must be re-signed through `signSessionId`, never reconstructed by hand.
- All the flags stay: `Path=/`, `HttpOnly`, `SameSite=Lax`, `Secure` under the existing
  `isProduction || APP_URL.startsWith('https://')` rule. Use `serializeCookie`; do not
  assemble the string yourself.
- The refresh must not fire for a **staff** session. A staff session has a fixed lifetime on
  purpose — `STAFF_SESSION_TTL_SECONDS`, about one shift — so that a console left logged in
  overnight is signed out by morning. Sliding it would quietly remove that control.
- A 401 must still be a 401. Do not refresh a cookie on a request whose session check failed.
- The privacy property must survive: an **abandoned** kiosk must still clear itself
  `KIOSK_IDLE_TIMEOUT_SECONDS` after the last interaction, before the next patient sits
  down. Sliding on activity is the fix; extending the deadline is not.

**Tests.** There is no `tests/unit/session.test.ts` at all — create it. Cover at least: a
kiosk session read past the original mint window still authenticates and re-issues a cookie
with a full `Max-Age`; a staff session read does **not** get a refreshed cookie; the re-issued
value verifies through `verifySignedSessionId` and carries no claims; and a session whose
Redis record is genuinely gone still 401s. `src/lib/session.ts` deliberately imports no
`next/headers`, so it is testable off a plain `Request` — mock `@/lib/redis` (it exports
`redis`, `withRedis`, `key`, `KEY_SPACE`) with an in-memory store. `tests/unit/api.test.ts`
shows how `route()` is driven directly with no server.

Then re-run `pnpm test:e2e` and report the real numbers.

**Reading a trace, since you will need to.** `playwright.config.ts` sets
`trace: 'retain-on-failure'` locally, so any local failure leaves
`test-results/<test-name>/trace.zip`. Open it with
`npx playwright show-trace test-results/<dir>/trace.zip`, or unzip it and read
`0-trace.network` — it is JSON lines, one `resource-snapshot` per request, each with
`startedDateTime`, method, URL and status. That file is how the timeline above was
established. **Read the trace rather than guessing.**

### 2. A reconciler for jobs that never finish

**Infrastructure first.** This task cannot be exercised under the e2e suite's `DEMO_MODE`
fixtures — a BullMQ sweep needs a real queue and real rows. Before you start:

```bash
docker compose up -d
```

```bash
pnpm db:migrate
```

Then `pnpm dev` and `pnpm worker:dev` in separate terminals. If Postgres and Redis are down,
`DEV_STORE_FALLBACK=true` boots an in-process PGlite and a **stub queue** so the kiosk still
runs — which is useful for the UI and useless for this task, because a stub queue has no
stalled jobs to reconcile. Production refuses that fallback.

**The gap.** Heavy work runs in a BullMQ worker process (`src/worker/index.ts`, four queues
in `src/lib/queue.ts`: `asr`, `ocr`, `summary`, `erasure`). A row is set to a non-terminal
status and a job is enqueued. If the enqueue fails — Redis briefly down — or the job is
lost, the row sits in that status forever and nothing ever notices. Concretely:

- `SUMMARY_STATUS.drafting` (`src/db/schema/clinical.ts`) — a draft that never arrives. The
  doctor's console shows a permanent spinner.
- `OCR_STATUS.pending` / `ASR_STATUS.pending` — same shape.
- A document whose sha256 duplicates an earlier upload **never leaves `pending`** today.
  That one is a genuine bug in the dedup path, not just a missing sweep: find where the
  duplicate is acknowledged and give it a terminal status.

**Build.** A repeatable sweep that finds rows in a non-terminal status older than a
threshold and either re-enqueues the job or moves the row to a terminal failed state, with a
bounded number of attempts so a poison row cannot loop forever. BullMQ supports repeatable
jobs; add it as a fifth queue or as a repeatable job on an existing one, following the
patterns already in `src/lib/queue.ts` and `src/worker/index.ts` (note `lockDuration` is
300s on purpose — a 90-second Ollama draft must not be declared stalled).

**Constraints.** The threshold and the attempt cap are configured in `src/lib/env.ts` with
sane defaults, like every other tunable. The sweep logs counts, never content. A row that
has been failed must be visible to the doctor as *failed*, not as *still working* — check
`src/features/doctor/chart.ts` and the console's rendering of summary status, and make the
failed state say something true and useful to a clinician.

**Tests.** Unit tests for the sweep's selection logic (which rows it picks, which it leaves,
what happens on the last attempt). Follow `tests/unit/` conventions.

### 3. The two missing audit actions

**The gap.** `AUDIT_ACTION` in `src/db/schema/audit.ts` has no member for either of these,
so neither is audited:

- **Red-flag acknowledgement.** `src/app/api/doctor/intakes/[id]/red-flags/route.ts` lets a
  doctor mark a flag as seen and writes no audit event. Acknowledging is a record of
  *reading*, not of resolving — the flag stays on the chart, still marigold, still counted by
  `urgency()`. The audit event must record who read it and when, and must not imply the
  urgency was handled.
- **ABHA verification.** `src/app/api/abha/verify/route.ts` writes no audit event. Note its
  existing header: the OTP is not stored, not logged and not audited. Keep that true — audit
  the *fact* of a verification against an ABHA address, never the OTP and never an Aadhaar
  number.

**Build.** Add the two members (follow the naming already there: `red_flag.acknowledged`,
`abha.verified`), generate the migration with `pnpm db:generate` if the enum is a database
type, and write the events via `src/lib/audit.ts`. Pick the right `AUDIT_ACTOR` — `staff`
for the acknowledgement, and read the ABHA route to decide honestly which actor verified.
An idempotent second acknowledgement must not write a second event.

**Tests.** Extend the existing audit tests. Assert the event is written, that it carries the
acting staff id, and that no OTP or Aadhaar number appears in the row.

### 4. Prove the standalone artefact actually serves its own assets

**The gap.** `output: 'standalone'` does **not** trace `.next/static` or `public/`, so a
standalone deployment can boot and then 404 its own icons and all 48 TTS prompt WAVs
(`public/audio/prompts/`, `public/icons/` — 7 files). `scripts/start-standalone.mjs` copies
them and makes this a one-command *manual* check. Nothing automated proves it, because
`.next/standalone/server.js` sets `process.env.NODE_ENV = 'production'` unconditionally on
line 5, so a `NODE_ENV=test` Playwright suite cannot drive the artefact.

**Build.** A Node script (`scripts/verify-standalone.mjs`, wired to a `package.json` script)
that builds, boots the standalone server on a free port, and asserts every icon and all 48
WAVs return 200 with a sensible content type, then shuts down and exits non-zero on any
miss. It must not need Playwright and must not fight the pinned `NODE_ENV`. Count the WAVs
from the filesystem rather than hard-coding 48, so the check stays true when a prompt is
added — but fail loudly if the count is zero, which would make the check vacuous.

### 5. Responsive and dark-mode verification

The kiosk targets a 1080×1920 portrait panel; the consoles are used on ordinary screens.
Verify and fix layout at **768×1024**, **1280×800** and **1080×1920**, in both light and
dark, for the kiosk flow and both consoles. The language grid's breakpoints are deliberate
and documented in `src/components/kiosk/language-grid.tsx` — read that header before
changing any of them; the `min-[20rem]:grid-cols-2` bound is measured, not guessed.

Report with screenshots. Fix real overflow, clipping and contrast failures. Do not
restyle anything that is merely not to your taste.

## Two known gaps you may close if you have time, and must not paper over

- **Nothing tests the idle reset.** `grep -rln "idle\|Idle" tests/` matches only
  `tests/e2e/load.k6.js` and `tests/e2e/support/kiosk.ts` — there is no unit or e2e coverage
  of `src/store/idle.ts` or of the privacy control it implements, which is precisely why the
  session bug in task 1 reached a 51-test suite as an intermittent-looking failure. Dedicated
  coverage — a short `KIOSK_IDLE_TIMEOUT_SECONDS` in a scoped test, asserting the kiosk *does*
  clear an abandoned intake and *does not* clear an active one — would be a genuine addition.
  Note that this is the one circumstance under which touching that value in a test env is
  legitimate: as the subject of a test, never as a workaround for one.
- **A second, separate flake, still undiagnosed.** One 51-test run at 4 workers failed the
  consent screen's axe setup (`tests/e2e/a11y.kiosk.spec.ts`), timing out on "press Begin,
  consent title appears". Running that test alone, its whole spec, and the whole suite again
  all passed. That run captured no trace, because `trace` was `'on-first-retry'` while local
  `retries` is 0 — now fixed to `'retain-on-failure'`, so a recurrence is diagnosable. This is
  **not** the same failure as task 1: different spec, different screen, and it has not
  recurred. If you see it, read the trace and report; do not assume it shares a cause.

## Explicitly out of scope

Do not "fix" these. Each is a deliberate, documented position:

- The English-only ASR gap. See the wording above; it is the honest state of Bhashini's
  Whisper model.
- The English-only offline page (`public/offline.html`). There is no translation layer
  available offline and a machine-translated line would violate the audio-verification
  discipline. It is script-free by design and recovers with `<meta http-equiv="refresh">`;
  `tests/unit/offline-page.test.ts` gates that. Do not add JavaScript to it.
- The 34-term NAMASTE seed being unverified against an official export. You cannot close
  this — there is no official export to check it against. Do not fabricate codes and do not
  relax the `[CHECK]` string the seed reports.
- The committed `MINIO_KMS_SECRET_KEY` dev default. It is deliberate and documented as
  requiring replacement for a real deployment.
- Serwist. Both `@serwist/next` and `serwist` were removed on purpose: `@serwist/next` is a
  webpack plugin and Turbopack is Next 16's default bundler. The service worker is
  hand-written at `public/sw.js` and registered by `src/app/kiosk/offline-support.tsx`,
  scoped to `/kiosk` — no trailing slash, because `/kiosk/` would exclude the kiosk page
  itself. Do not reintroduce a service-worker library.
- The `[CHECK]` markers listed in the README's honesty ledger.
- The `cores / 5` worker cap in `playwright.config.ts`. It is measured, the table is in the
  file, and task 1 shows that the failure previously blamed on load was not load. Leave it.

## Verifying

```bash
pnpm verify
```

```bash
pnpm test:e2e
```

`pnpm verify` is `typecheck && lint && test`. `typedRoutes` is on, so run `pnpm typegen`
after adding a route. The e2e suite needs a build; the Playwright config runs
`pnpm build && pnpm start` on port 3100 with all adapters set to `mock`.

## Definition of done

- `pnpm verify` and `pnpm test:e2e` both green, with the real counts reported. For the e2e
  suite that means 51 passed and exit 0 — and after task 1, the keyboard walk passing because
  the session no longer expires under it, not because anything about the test changed.
- New behaviour has tests that would fail without it. For task 1 specifically: a test that
  fails against the current `session.ts` and passes against yours.
- `README.md` updated: move what you finished out of "Still open" and into "Built and
  running", and correct anything the ledger now states falsely. Two entries are affected by
  task 1 — the "One test failed once and has not failed again" bullet, which now describes
  only the consent flake, and the honesty ledger's list of known gaps. The ledger's value is
  that it is accurate, so an entry you closed must be moved rather than left to rot.
- No new comment blocks in new code, and no existing comments trimmed. If a comment became
  false because of your change, correct it — the sliding-expiry paragraph in
  `src/lib/session.ts` is the one to check.
- Anything you could not finish is stated plainly, with the reason.
