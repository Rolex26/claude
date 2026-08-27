/**
 * The load profile for a waiting room, not for a benchmark.
 *
 * `k6 run tests/e2e/load.k6.js`
 *
 * ── The number this answers ─────────────────────────────────────────────────
 * An Ayush OPD opens at 8am and thirty people are already there. If four kiosks are installed,
 * the honest question is whether four simultaneous intakes stay responsive on the hospital's own
 * hardware — not how many requests per second the app can theoretically serve. So the default
 * profile is small and the thresholds are written in the units a patient feels: the p95 of an
 * answer save is what determines whether the next question appears while their finger is still
 * moving.
 *
 * ── Every virtual user is a whole intake ────────────────────────────────────
 * Hammering one endpoint would produce a number that flatters us. `POST /api/answers` is cheap
 * on its own and expensive in context, because the gate engine re-evaluates the whole visible
 * question set against every prior answer on each save. A VU here therefore starts an intake,
 * records consent, and walks the interview in sequence — the same order and the same session
 * cookie a kiosk uses.
 *
 * ── This writes real rows ───────────────────────────────────────────────────
 * Every run leaves intakes in the database. Point `BASE_URL` at a disposable instance, never at
 * a hospital's. There is no cleanup step here on purpose: a load script that deletes data is one
 * `BASE_URL` typo away from being the worst tool in the repository.
 *
 * `[CHECK]` The thresholds below are targets, not measurements. Nobody has run this against
 * clinic hardware yet, and the numbers were chosen from what a kiosk interaction can absorb
 * (roughly: 500ms is unnoticed, 1s is noticed, 2s makes a patient press the button again). Once
 * there is a real deployment, replace them with what that deployment actually does.
 *
 * Excluded from `tsconfig.json` and from eslint: k6 runs its own runtime with its own module
 * resolution, and `import http from 'k6/http'` does not resolve under Node.
 */

import { check, group, sleep } from 'k6'
import http from 'k6/http'
import { Trend } from 'k6/metrics'

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:3100'

/** Timed separately, because it is the one a patient is actually waiting on. */
const answerSave = new Trend('medikiosk_answer_save_ms', true)
const interviewLoad = new Trend('medikiosk_interview_load_ms', true)

export const options = {
  scenarios: {
    /**
     * Four panels, arriving over half a minute rather than all at once — a simultaneous
     * cold start of four kiosks is a deployment event, not a morning.
     */
    waiting_room: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: '30s', target: 4 },
        { duration: '2m', target: 4 },
        { duration: '20s', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    checks: ['rate>0.99'],
    http_req_failed: ['rate<0.01'],
    /** A save that takes longer than this is a patient pressing the button twice. */
    medikiosk_answer_save_ms: ['p(95)<1200'],
    medikiosk_interview_load_ms: ['p(95)<1500'],
    'http_req_duration{name:health}': ['p(95)<300'],
  },
}

const JSON_HEADERS = { 'content-type': 'application/json' }

/** `ok()` nests every success under `data`. Reading the top level yields undefined. */
const dataOf = (response) => {
  try {
    return response.json('data')
  } catch {
    return null
  }
}

/**
 * Answer whatever the current question happens to be.
 *
 * The question set is driven by clinical gates, so a VU cannot know in advance which type it
 * will be handed. Building the body from the question's own shape is the only way this stays
 * correct when a question is added — and `saveAnswerSchema` is `.strict()` and refuses a body
 * carrying more than one kind of value, so each branch sends exactly one.
 */
const bodyFor = (question) => {
  const base = { questionKey: question.key, confirmedByPatient: false }

  if (question.type === 'number' && question.range !== null) {
    const mid = Math.round((question.range.min + question.range.max) / 2)
    return { ...base, valueNumber: mid, inputMode: 'tap' }
  }

  if (question.type === 'scale' && question.scale !== null) {
    return { ...base, valueNumber: question.scale.min, inputMode: 'tap' }
  }

  if (question.options !== null && question.options.length > 0) {
    /**
     * The first non-exclusive option, or the first one. An exclusive option ("none of these")
     * is a legitimate answer but it withdraws follow-up questions, so a run that always picked
     * it would measure the shortest possible interview and report it as the interview.
     */
    const chosen =
      question.options.find((option) => option.exclusive === false) ?? question.options[0]
    return { ...base, selectedCodes: [chosen.value], inputMode: 'tap' }
  }

  return {
    ...base,
    valueText: 'Load test answer, not from a person.',
    inputMode: 'type',
  }
}

export default function () {
  let notice = null

  group('start', () => {
    const started = http.post(
      `${BASE_URL}/api/intake`,
      JSON.stringify({ locale: 'en' }),
      { headers: JSON_HEADERS, tags: { name: 'intake' } },
    )
    check(started, { 'intake created': (r) => r.status === 200 || r.status === 201 })
  })

  group('consent', () => {
    const rendered = http.get(`${BASE_URL}/api/consent/notice`, {
      tags: { name: 'notice' },
    })
    check(rendered, { 'notice rendered': (r) => r.status === 200 })
    notice = dataOf(rendered)

    /**
     * The digest is required and must match the notice the server just rendered — a hardcoded
     * hash here would start failing the day the wording changes, which is exactly the property
     * `consent_receipts` exists to have. Every scope is refused, because refusing everything is
     * the path that must stay fast: it is the default, and §2 says it costs the patient nothing.
     */
    if (notice === null || typeof notice.sha256 !== 'string') return

    const recorded = http.post(
      `${BASE_URL}/api/consent`,
      JSON.stringify({
        noticeSha256: notice.sha256,
        decisions: [
          { scope: 'voice_input', granted: false },
          { scope: 'audio_retention', granted: false },
          { scope: 'document_upload', granted: false },
          { scope: 'abha_linkage', granted: false },
          { scope: 'ai_summary', granted: false },
        ],
      }),
      { headers: JSON_HEADERS, tags: { name: 'consent' } },
    )
    check(recorded, { 'decisions recorded': (r) => r.status === 200 || r.status === 201 })
  })

  group('interview', () => {
    const loaded = http.get(`${BASE_URL}/api/interview`, {
      tags: { name: 'interview' },
    })
    interviewLoad.add(loaded.timings.duration)
    check(loaded, { 'interview loaded': (r) => r.status === 200 })

    let state = dataOf(loaded)

    /**
     * Twenty-five, not the whole set. A load run is a sample of the shape of the work, and the
     * cost per save does not change after the first few — where a longer run does change things
     * is the size of the database, and that is a separate question from latency.
     *
     * `PUT /api/answers` returns the interview ALREADY ADVANCED, so the response is the next
     * question and no second request is needed. That is the kiosk's real request pattern; a
     * save-then-reload loop here would double the measured traffic against a system that does
     * not make those requests.
     */
    for (let step = 0; step < 25; step += 1) {
      if (state === null || state.question === null || state.question === undefined) break

      const saved = http.put(
        `${BASE_URL}/api/answers`,
        JSON.stringify(bodyFor(state.question)),
        { headers: JSON_HEADERS, tags: { name: 'answer' } },
      )
      answerSave.add(saved.timings.duration)
      check(saved, { 'answer saved': (r) => r.status === 200 })

      if (saved.status !== 200) break
      state = dataOf(saved)

      /**
       * Reading a question and pressing a button takes a person several seconds. Without this
       * the run measures a machine typing, which produces a request rate no waiting room will
       * ever generate and hides the fact that four patients are mostly idle.
       */
      sleep(1)
    }
  })

  group('health', () => {
    const health = http.get(`${BASE_URL}/api/health`, { tags: { name: 'health' } })
    check(health, {
      'health ok': (r) => r.status === 200,
      /**
       * Checked during load rather than only at rest. `/api/health` pings Postgres, Redis and
       * object storage, and a pool exhausted by four intakes is precisely the failure that
       * looks fine in an idle check.
       */
      'dependencies up': (r) => {
        const body = dataOf(r)
        return body !== null && body.status === 'ok'
      },
    })
  })

  sleep(2)
}
