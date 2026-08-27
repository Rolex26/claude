'use client'

/**
 * The interview.
 *
 * ── This screen owns navigation; the card owns the answer ────────────────────
 * `QuestionCard` hands back a draft and a direction and does nothing else. Everything
 * that decides where the patient goes next lives here, in one place, because "save then
 * move" and "refuse to move" and "move without saving" are three outcomes of one press and
 * splitting them across two components is how a required question ends up skippable.
 *
 * ── A required question is enforced here, and honestly ───────────────────────
 * The server does not refuse an unanswered required question — `PUT /api/answers` has
 * nothing to refuse, since the patient sent nothing. So the gate is a client-side one and
 * it is soft on purpose: it blocks `next`, it never blocks `back`, and it never blocks
 * the finish button once `canFinish` is true. §2's rule is that a patient may decline
 * anything; `mustAnswer` tells them the doctor needs it, and `missingRequired` keeps the
 * server's count honest either way.
 *
 * ── Back never loses a draft ─────────────────────────────────────────────────
 * `PUT /api/answers` answers with the interview advanced FORWARD, so a back press with a
 * pending draft costs two requests: save, then move. That is the right price. A patient
 * who typed a sentence, realised the previous answer was wrong and pressed back has not
 * asked us to throw the sentence away.
 *
 * ── The red-flag notice interrupts but does not block ────────────────────────
 * `UrgencyNotice` renders above the question when `noticeNeedsAcknowledging`, and the
 * question stays on screen underneath. `features/interview/state.ts` is explicit that the
 * interview does not stop when a flag fires: a patient told to see the desk may still be
 * waiting, and the answers they give while waiting are the ones the doctor wants.
 *
 * ── Where finishing goes ─────────────────────────────────────────────────────
 * To the documents step only if `document_upload` consent exists, otherwise straight to
 * review. A screen offering to photograph prescriptions to somebody who declined document
 * upload is a screen asking them to reconsider a decision they already made.
 */

import { useEffect, useState } from 'react'

import { KioskButton, KioskScreen, ProgressRail, UrgencyNotice } from '@/components/kiosk'
import { copy } from '@/content/ui'
import {
  KIOSK_PHASE,
  isSaving,
  noticeNeedsAcknowledging,
  useKiosk,
  type AnswerInput,
} from '@/store'

import { QuestionCard } from './question-card'

export const InterviewScreen = () => {
  const locale = useKiosk((state) => state.locale)
  const busy = useKiosk((state) => state.busy)
  const interviewState = useKiosk((state) => state.interview)
  const consent = useKiosk((state) => state.consentGranted)
  const loadInterview = useKiosk((state) => state.loadInterview)
  const saveAnswer = useKiosk((state) => state.saveAnswer)
  const move = useKiosk((state) => state.move)
  const acknowledgeNotice = useKiosk((state) => state.acknowledgeNotice)
  const goTo = useKiosk((state) => state.goTo)
  const needsAcknowledging = useKiosk(noticeNeedsAcknowledging)
  const question = interviewState?.question ?? null
  const saving = useKiosk((state) => (question === null ? false : isSaving(state, question.key)))

  const [complaining, setComplaining] = useState(false)

  useEffect(() => {
    if (interviewState === null) void loadInterview()
  }, [interviewState, loadInterview])

  const common = copy('common', locale)
  const interview = copy('interview', locale)
  const progress = copy('progress', locale)
  const urgency = copy('urgency', locale)

  const finish = () => {
    goTo(consent.document_upload ? KIOSK_PHASE.documents : KIOSK_PHASE.review)
  }

  const commit = (answer: AnswerInput | null, direction: 'next' | 'back'): void => {
    if (question === null) return

    if (direction === 'next' && answer === null && question.required) {
      setComplaining(true)
      return
    }
    setComplaining(false)

    void (async () => {
      /**
       * A save already advances one question forward, so a `next` press with a draft needs
       * exactly one request. Everything else needs the explicit move.
       */
      if (answer !== null) {
        const saved = await saveAnswer(answer)
        if (!saved) return
        if (direction === 'next') return
      }
      await move(direction, question.key)
    })()
  }

  const pending = interviewState?.notice ?? null

  const notice =
    pending === null || !needsAcknowledging ? null : (
      <UrgencyNotice
        severity={pending.severity}
        text={pending.text}
        heading={urgency.heading}
        keepGoing={urgency.keepGoing}
        acknowledgeLabel={urgency.acknowledge}
        onAcknowledge={acknowledgeNotice}
      />
    )

  if (interviewState === null) {
    return (
      <KioskScreen screenKey="interview-loading" title={common.loading}>
        <p className="text-kiosk-body text-muted-foreground">{interview.intro}</p>
      </KioskScreen>
    )
  }

  const rail = (
    <div className="flex flex-col gap-6">
      <ProgressRail
        answered={interviewState.progress.answered}
        visible={interviewState.progress.visible}
        ratio={interviewState.progress.ratio}
        requiredRemaining={interviewState.progress.requiredRemaining}
        label={progress.label}
        remainingLabel={progress.remaining}
      />
      {notice}
    </div>
  )

  /**
   * No question left. Not congratulation — nothing was won, and the patient is still
   * waiting to see a doctor. The finish button is the only thing on the screen that
   * matters, and back exists because "that is everything" is exactly when somebody
   * remembers the thing they meant to say.
   */
  if (question === null) {
    return (
      <KioskScreen
        screenKey="interview-complete"
        title={interview.allAnswered}
        banner={rail}
        footer={
          <div className="flex flex-wrap gap-4">
            <KioskButton
              variant="quiet"
              disabled={busy}
              onClick={() => {
                void move('back')
              }}
            >
              {common.back}
            </KioskButton>
            <KioskButton variant="primary" size="large" block busy={busy} onClick={finish}>
              {interview.finish}
            </KioskButton>
          </div>
        }
      >
        {interviewState.canFinish ? null : (
          <p className="text-kiosk-body">{interview.stillToAnswer}</p>
        )}
      </KioskScreen>
    )
  }

  const existing =
    interviewState.answers.find((answer) => answer.questionKey === question.key) ?? null

  return (
    <KioskScreen
      screenKey={question.key}
      title={question.prompt}
      meta={question.sectionTitle}
      banner={rail}
      footer={
        /**
         * Finishing early is offered only once every required question is answered, and it
         * is a quiet button beside the question rather than a competing primary: the
         * default is to keep going, and the optional questions left are the ones that make
         * the difference between a bare complaint and a history.
         */
        interviewState.canFinish ? (
          <KioskButton variant="quiet" size="compact" disabled={busy} onClick={finish}>
            {interview.finish}
          </KioskButton>
        ) : null
      }
    >
      <QuestionCard
        key={question.key}
        question={question}
        existing={existing}
        locale={locale}
        saving={saving}
        complaining={complaining}
        onCommit={commit}
      />
    </KioskScreen>
  )
}
