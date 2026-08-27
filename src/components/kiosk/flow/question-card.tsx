'use client'

/**
 * One question, in whatever form it takes.
 *
 * ── The draft is local and one press commits it ──────────────────────────────
 * Every control on this card writes to component state, not to the store. Nothing reaches
 * the server until the patient presses next. That is a deliberate uniform rule across all
 * seven question types, and the reason is `PUT /api/answers`: it answers with the
 * interview already advanced to the following question. So a save IS a navigation. If a
 * tap on a checkbox saved, the second checkbox in a multi-select would be tapped on the
 * next question's screen.
 *
 * Making the rule uniform rather than "single-choice advances on tap, multi-select waits"
 * costs one press per question and buys one code path, plus a patient who always sees
 * what they chose before it moves. On a scratched wall panel a mis-tap that commits and
 * jumps is the failure that loses answers.
 *
 * The one exception is a confirmed transcript, and it is not an exception to the rule so
 * much as a different rule: `useVoiceAnswer.confirm` writes the answer itself, with
 * `confirmedByPatient: true` and the audio clip attached. Pressing "yes, that is right"
 * is the commit, and the interview advances on the response.
 *
 * ── This component is remounted per question ────────────────────────────────
 * The parent renders it with `key={question.key}`, so the draft, the voice stage and the
 * textarea's uncontrolled value all reset. There is no effect resetting state here and
 * there must not be: an effect that clears a draft races with the patient typing into it.
 *
 * ── A boolean answer is stored as the code `true` or `false` ─────────────────
 * `features/interview/red-flags.ts` reads `chosen(context, key).has('true')`. Those two
 * strings are the contract between this screen and every screening rule — `yes` here
 * would silently stop seven red flags from ever firing, with no error anywhere.
 *
 * ── The body map is a list of named regions today ────────────────────────────
 * `presenting.site` is the ontology's one `bodyMap` question and it carries no options, so
 * the region vocabulary lives in `content/body-regions.ts`. The touchable figure renders
 * those same codes as hit areas when it ships; this is not a placeholder for it but the
 * list it will select from, and the form that works on a panel with no WebGL.
 *
 * ── Voice is offered alongside the keyboard, never instead of it ─────────────
 * When `canSpeak` is true the microphone appears above the answer control and both stay
 * usable. A patient who cannot make speech recognition work in a noisy corridor must not
 * have to find a way back to typing, and `voiceFailed` says to type in one sentence for
 * all four ways voice can fail.
 *
 * `[CHECK]` Tap-to-start/tap-to-stop was chosen over press-and-hold on the reasoning in
 * `content/ui.ts`'s `interview.speak`. It has not been watched in a real waiting room.
 * Patients may well tap once, start talking, and never tap again — in which case the
 * recorder's two-minute ceiling is doing the work, and that is worth knowing.
 */

import { useMemo, useRef, useState } from 'react'

import {
  KioskButton,
  MicPulse,
  OptionList,
  ScaleInput,
  TextAnswer,
  TextField,
  TranslationMarker,
} from '@/components/kiosk'
import { BODY_REGIONS } from '@/content/body-regions'
import { copy } from '@/content/ui'
import type { AnswerEcho, OptionView, QuestionView } from '@/features/interview/view'
import { localize, type LanguageCode } from '@/lib/i18n/languages'
import { useKiosk, VOICE_STAGE, useVoiceAnswer, type AnswerInput } from '@/store'

const TRUE_CODE = 'true'
const FALSE_CODE = 'false'

export type QuestionCardProps = {
  readonly question: QuestionView
  readonly existing: AnswerEcho | null
  readonly locale: LanguageCode
  readonly saving: boolean
  /** Set when the patient tried to pass a question the doctor needs. */
  readonly complaining: boolean
  readonly onCommit: (answer: AnswerInput | null, direction: 'next' | 'back') => void
}

export const QuestionCard = ({
  question,
  existing,
  locale,
  saving,
  complaining,
  onCommit,
}: QuestionCardProps) => {
  const busy = useKiosk((state) => state.busy)
  const voice = useVoiceAnswer(question.key)

  const [codes, setCodes] = useState<readonly string[]>(existing?.codes ?? [])
  const [number, setNumber] = useState<number | null>(existing?.number ?? null)
  /**
   * The typed answer lives in a ref, and only the question "is it empty?" lives in state.
   * `TextAnswer` reports every keystroke, and putting the text itself through `useState`
   * would re-render this card — and the mic meter inside it — once per character on a kiosk
   * board that cannot afford it. The boolean flips at most once per question, because
   * setting a `useState` to the value it already holds re-renders nothing.
   *
   * The boolean has to be state rather than a read of `text.current`, because the next
   * button's label and the "the doctor needs this one" line both depend on it. Derived from
   * a ref they would be computed during a render the ref cannot trigger, and would sit
   * there saying "skip" while the patient looked at the sentence they had just typed.
   */
  const text = useRef(existing?.text ?? '')
  const [hasText, setHasText] = useState((existing?.text ?? '').trim() !== '')
  /**
   * What the patient did to the transcript, or `null` for "did not touch it".
   *
   * A ref rather than state because it is read once, in the confirm handler, and the
   * distinction from an empty string is what makes an unedited transcript confirmable:
   * `null` means send back exactly what the machine heard.
   */
  const editedTranscript = useRef<string | null>(null)
  /**
   * Whether the patient has emptied the transcript box.
   *
   * State beside the ref for the same reason `hasText` sits beside `text`: the confirm
   * button's `disabled` depends on it, and a value read from a ref would be computed
   * during a render the ref cannot trigger. It starts false because a transcript only
   * reaches this screen when it is non-empty — `store/voice.ts` treats an empty one as a
   * failed recognition and offers the keyboard instead.
   */
  const [transcriptEmpty, setTranscriptEmpty] = useState(false)


  const common = copy('common', locale)
  const interview = copy('interview', locale)

  const bodyOptions = useMemo<readonly OptionView[]>(
    () =>
      BODY_REGIONS.map((region) => ({
        value: region.code,
        label: localize(region.label, locale),
        exclusive: region.exclusive ?? false,
      })),
    [locale],
  )

  const booleanOptions = useMemo<readonly OptionView[]>(
    () => [
      { value: TRUE_CODE, label: common.yes, exclusive: false },
      { value: FALSE_CODE, label: common.no, exclusive: false },
    ],
    [common.yes, common.no],
  )

  const draft = (): AnswerInput | null => {
    switch (question.type) {
      case 'single':
      case 'multi':
      case 'boolean':
      case 'bodyMap':
        return codes.length === 0
          ? null
          : { questionKey: question.key, selectedCodes: codes, inputMode: 'tap' }
      case 'scale':
        return number === null
          ? null
          : { questionKey: question.key, valueNumber: number, inputMode: 'tap' }
      case 'number':
        return number === null
          ? null
          : { questionKey: question.key, valueNumber: number, inputMode: 'type' }
      case 'text':
        return text.current.trim() === ''
          ? null
          : { questionKey: question.key, valueText: text.current.trim(), inputMode: 'type' }
      default:
        return null
    }
  }

  /**
   * Read off the controls' own state rather than from `draft()`, which reads the text ref.
   * One question renders one control, so exactly one of these three can be true, and none
   * of them can be stale.
   */
  const answered = existing !== null || codes.length > 0 || number !== null || hasText
  const checking = voice.stage === VOICE_STAGE.checking && voice.transcript !== null

  const controls = () => {
    switch (question.type) {
      case 'single':
        return (
          <OptionList
            options={question.options}
            mode="single"
            value={codes}
            onChange={setCodes}
            label={interview.chooseOne}
            disabled={saving}
          />
        )
      case 'multi':
        return (
          <OptionList
            options={question.options}
            mode="multi"
            value={codes}
            onChange={setCodes}
            label={interview.chooseAny}
            disabled={saving}
          />
        )
      case 'boolean':
        return (
          <OptionList
            options={booleanOptions}
            mode="single"
            value={codes}
            onChange={setCodes}
            label={interview.chooseOne}
            disabled={saving}
          />
        )
      case 'bodyMap':
        return (
          <OptionList
            options={bodyOptions}
            mode="multi"
            value={codes}
            onChange={setCodes}
            label={interview.chooseAny}
            disabled={saving}
          />
        )
      case 'scale':
        return question.scale === null ? null : (
          <ScaleInput
            min={question.scale.min}
            max={question.scale.max}
            minLabel={question.scale.minLabel}
            maxLabel={question.scale.maxLabel}
            value={number}
            onChange={setNumber}
            label={question.prompt}
            disabled={saving}
          />
        )
      case 'number':
        return (
          <div className="flex flex-col gap-3">
            {/**
             * The field's label is the UNIT, not the prompt. The prompt is already the
             * screen's heading, and a field labelled with the same sentence is read twice
             * by a screen reader and reads as a mistake to everybody else. "kg" beside the
             * box is the thing the patient actually needs to know.
             */}
            <TextField
              label={question.range === null ? question.prompt : question.range.unit}
              defaultValue={number === null ? '' : String(number)}
              inputMode="numeric"
              maxLength={6}
              disabled={saving}
              onCommit={(value) => {
                const parsed = Number.parseInt(value, 10)
                setNumber(value === '' || Number.isNaN(parsed) ? null : parsed)
              }}
            />
            {/**
             * The bounds as digits, not a sentence. "Between 30 and 250 breaths a minute"
             * would be a translated string per numeric question whose numbers have to stay
             * in step with the ontology's own range, and would go stale silently.
             */}
            {question.range === null ? null : (
              <p className="text-kiosk-meta text-muted-foreground" dir="ltr">
                {question.range.min}–{question.range.max}
              </p>
            )}
          </div>
        )
      case 'text':
        return (
          <TextAnswer
            resetKey={question.key}
            defaultValue={existing?.text ?? ''}
            onChange={(value) => {
              text.current = value
              setHasText(value.trim() !== '')
            }}
            label={question.prompt}
            placeholder={interview.typeHere}
            disabled={saving}
          />
        )
      default:
        return null
    }
  }

  const microphone = () => {
    if (!question.canSpeak || checking) return null

    const listening = voice.stage === VOICE_STAGE.recording
    const working =
      voice.stage === VOICE_STAGE.uploading || voice.stage === VOICE_STAGE.transcribing

    return (
      <div className="flex flex-col gap-4">
        <KioskButton
          variant="quiet"
          size="large"
          block
          busy={working}
          onClick={() => {
            if (listening) void voice.stop()
            else void voice.start()
          }}
        >
          {listening ? interview.stopSpeaking : interview.speak}
        </KioskButton>

        {listening ? (
          <MicPulse
            level={voice.recorder.level}
            state={voice.recorder.clipping ? 'clipping' : 'listening'}
            label={interview.listening}
          />
        ) : null}

        {voice.stage === VOICE_STAGE.uploading ? (
          <p className="text-kiosk-meta text-muted-foreground">{interview.sending}</p>
        ) : null}
        {voice.stage === VOICE_STAGE.transcribing ? (
          <p className="text-kiosk-meta text-muted-foreground">{interview.transcribing}</p>
        ) : null}
        {voice.stage === VOICE_STAGE.failed ? (
          <p role="status" className="text-kiosk-body">
            {interview.voiceFailed}
          </p>
        ) : null}
      </div>
    )
  }

  const transcriptCheck = () => {
    if (!checking) return null
    const heard = voice.transcript
    if (heard === null) return null

    return (
      <div className="flex flex-col gap-6 rounded-2xl border-(length:--field-border-width) border-border bg-card p-5 md:p-8">
        <p className="text-kiosk-meta text-muted-foreground">{interview.machineHeard}</p>

        {/**
         * Editable before it is confirmed, and `confirm` is handed the edited text. What
         * is stored is what the patient read and agreed to, which is the only thing they
         * actually confirmed. An untouched box confirms `heard` verbatim — the buffer starts
         * at `null` rather than at the empty string precisely so that "did not edit it" and
         * "cleared it" are different answers.
         *
         * It is a separate buffer from the keyboard's. Sharing one would mean that a patient
         * who typed a sentence, tried the microphone, and rejected what it heard would find
         * their sentence gone.
         */}
        <TextAnswer
          resetKey={`${question.key}-transcript`}
          defaultValue={heard}
          onChange={(value) => {
            editedTranscript.current = value
            setTranscriptEmpty(value.trim() === '')
          }}
          label={interview.transcriptCheck}
          disabled={saving}
        />

        {voice.provenance === null ? null : (
          <p className="font-mono text-kiosk-meta text-muted-foreground" dir="ltr">
            {voice.provenance.adapter} · {voice.provenance.modelId}
          </p>
        )}

        <p className="text-kiosk-body">{interview.transcriptCheck}</p>

        <div className="flex flex-wrap gap-4">
          {/**
           * Disabled once the box is empty, because there is then nothing to confirm.
           * Pressing yes on an empty box used to send `valueText: ''`, which
           * `saveAnswerSchema` refuses — "nothing was answered" — so a patient who had
           * simply cleared the transcript got the "tell the desk" error screen and a
           * stalled interview. No explanatory line is added: they emptied the box a moment
           * ago, and "no, let me type it" is the button beside this one.
           */}
          <KioskButton
            variant="primary"
            busy={saving}
            disabled={transcriptEmpty}
            onClick={() => {
              void voice.confirm(editedTranscript.current ?? heard)
            }}
          >
            {interview.transcriptYes}
          </KioskButton>
          <KioskButton
            variant="quiet"
            onClick={() => {
              editedTranscript.current = null
              setTranscriptEmpty(false)
              void voice.reject()
            }}
          >
            {interview.transcriptNo}
          </KioskButton>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-8 md:gap-10">
      {question.help === null ? null : (
        <p className="text-kiosk-body leading-relaxed text-muted-foreground">{question.help}</p>
      )}

      <TranslationMarker
        text={question.translationStatus === 'source' ? null : question.translationStatus}
      />

      {microphone()}
      {transcriptCheck()}
      {checking ? null : controls()}

      {complaining && !answered ? (
        <p role="status" className="text-kiosk-body">
          {interview.mustAnswer}
        </p>
      ) : null}

      {/**
       * Hidden while a transcript is on screen. The only two answers to "is this what you
       * said?" are yes and no, and a next button beside them is a third door out of a
       * question the patient has not answered yet.
       */}
      {checking ? null : (
        <div className="flex flex-wrap gap-4">
          <KioskButton
            variant="quiet"
            disabled={busy || saving}
            onClick={() => {
              onCommit(draft(), 'back')
            }}
          >
            {common.back}
          </KioskButton>
          <KioskButton
            variant="primary"
            size="large"
            block
            busy={saving}
            disabled={busy}
            onClick={() => {
              onCommit(draft(), 'next')
            }}
          >
            {question.required || answered ? common.next : common.skip}
          </KioskButton>
        </div>
      )}
    </div>
  )
}
