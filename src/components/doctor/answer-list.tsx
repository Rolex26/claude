/**
 * The history, as the patient gave it.
 *
 * A Server Component: nothing here is interactive, so none of it needs to reach the
 * browser as JavaScript. That matters more than it usually would — this is the longest
 * part of the page and the part a doctor scrolls while a patient sits down.
 *
 * ── The patient's own words are never translated ─────────────────────────────
 * `answer.text` is rendered exactly as typed or spoken, in the patient's script, with
 * `lang` set so a screen reader pronounces it correctly and a browser picks the right
 * font. The option labels beside it ARE in the doctor's language, because those are
 * ontology lookups rather than the patient's sentences. `features/doctor/chart.ts` makes
 * the argument: machine-translating a patient's own words into a clinical record would be
 * putting a model's sentence in a patient's mouth.
 *
 * A `dir` attribute is set from the language table for the same reason. Urdu is not in the
 * shipped six, but it is in `LANGUAGES`, and a chart that renders a right-to-left script
 * left-to-right is unreadable rather than merely ugly.
 *
 * ── How each answer was given is part of the answer ──────────────────────────
 * Tapped, typed, or spoken — and if spoken, which model transcribed it, at what
 * confidence, and whether the patient confirmed the words. That is §7's provenance
 * requirement at the level it actually helps: not "this chart came from a kiosk" but "this
 * particular sentence is a machine's transcription of speech, at 62%, and the patient did
 * confirm it". A doctor reading a surprising sentence needs to know which of those it is.
 *
 * ── An unconfirmed transcript is called out ──────────────────────────────────
 * The kiosk asks the patient to confirm what was heard before it is saved. When
 * `confirmedByPatient` is false on a spoken answer, the words on screen are a machine's
 * guess that nobody agreed to, and the row says so.
 */

import type { ChartAnswer } from '@/features/doctor/chart'
import { LANGUAGES, type LanguageCode } from '@/lib/i18n/languages'

export type AnswerListProps = {
  readonly answers: readonly ChartAnswer[]
  /** The language the free text is in — the patient's, not the doctor's. */
  readonly patientLocale: LanguageCode
}

const INPUT_MODE_LABEL: Readonly<Record<string, string>> = {
  tap: 'tapped',
  type: 'typed',
  voice: 'spoken',
}

const ASR_STATUS_NOTE: Readonly<Record<string, string>> = {
  pending: 'transcription has not started',
  running: 'being transcribed now',
  failed: 'transcription failed — the recording is the only record',
  empty: 'transcribed, but nothing was recognised',
}

/**
 * Group answers into the sections they were asked in, preserving the order the engine
 * returned them in. A flat list of forty-three answers is technically the same information
 * and is not something anybody reads in two minutes.
 */
const bySection = (answers: readonly ChartAnswer[]) => {
  const groups: { title: string; key: string; items: ChartAnswer[] }[] = []
  for (const answer of answers) {
    const last = groups.at(-1)
    if (last?.key === answer.section) {
      last.items.push(answer)
      continue
    }
    groups.push({ key: answer.section, title: answer.sectionTitle, items: [answer] })
  }
  return groups
}

const Provenance = ({ answer }: { answer: ChartAnswer }) => {
  const parts: string[] = [INPUT_MODE_LABEL[answer.inputMode] ?? answer.inputMode]

  if (answer.audio !== null) {
    const { audio } = answer
    if (audio.adapter !== null) {
      parts.push(
        audio.modelId === null ? audio.adapter : `${audio.adapter} · ${audio.modelId}`,
      )
    }
    if (audio.confidence !== null) parts.push(`${Math.round(audio.confidence * 100)}% confident`)
    const note = ASR_STATUS_NOTE[audio.asrStatus]
    if (note !== undefined) parts.push(note)
    if (!audio.hasAudio) parts.push('recording deleted, transcript kept')
  }

  return (
    <p className="text-xs text-muted-foreground">
      {parts.join(' · ')}
      {answer.inputMode === 'voice' && !answer.confirmedByPatient ? (
        <span className="ms-2 font-medium text-destructive">
          the patient did not confirm these words
        </span>
      ) : null}
    </p>
  )
}

export const AnswerList = ({ answers, patientLocale }: AnswerListProps) => {
  if (answers.length === 0) {
    return (
      <section aria-labelledby="answers-heading" className="rounded-lg border border-border bg-card px-5 py-8">
        <h2 id="answers-heading" className="text-base font-semibold">
          History
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          This patient has not answered anything yet. Take the history as you normally would.
        </p>
      </section>
    )
  }

  const dir = LANGUAGES[patientLocale].dir

  return (
    <section aria-labelledby="answers-heading" className="flex flex-col gap-5">
      <h2 id="answers-heading" className="text-base font-semibold">
        History — {answers.length} {answers.length === 1 ? 'answer' : 'answers'}
      </h2>

      {bySection(answers).map((group) => (
        <div key={group.key} className="rounded-lg border border-border bg-card">
          <div className="border-b border-border px-5 py-2.5">
            <h3 className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">
              {group.title}
            </h3>
          </div>

          <dl className="divide-y divide-border">
            {group.items.map((answer) => (
              <div key={answer.id} className="grid gap-1 px-5 py-3.5 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:gap-6">
                <dt className="text-sm text-muted-foreground">{answer.prompt}</dt>

                <dd className="flex flex-col gap-1.5">
                  {answer.choices.length > 0 ? (
                    <p className="text-base">{answer.choices.join(', ')}</p>
                  ) : null}

                  {/*
                    The raw codes only when the ontology could not label them. A code the
                    ontology no longer defines would otherwise vanish from `choices` with
                    nothing on screen to show it was ever chosen.
                  */}
                  {answer.choices.length === 0 && answer.rawCodes.length > 0 ? (
                    <p className="font-mono text-sm">
                      {answer.rawCodes.join(', ')}
                      <span className="ms-2 font-sans text-xs text-muted-foreground">
                        no longer in the question set
                      </span>
                    </p>
                  ) : null}

                  {answer.number === null ? null : (
                    <p className="text-base tabular-nums">{answer.number}</p>
                  )}

                  {answer.text === null || answer.text.length === 0 ? null : (
                    <p lang={patientLocale} dir={dir} className="text-base leading-relaxed">
                      {answer.text}
                    </p>
                  )}

                  <Provenance answer={answer} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </section>
  )
}
