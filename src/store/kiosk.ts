'use client'

/**
 * The kiosk's whole client state, in one store.
 *
 * ── The rule this file exists to enforce ─────────────────────────────────────
 * There is NO persistence middleware, and there never can be. No `persist`, no
 * `localStorage`, no `sessionStorage`, no IndexedDB (§2). Everything below lives in a
 * JavaScript object that dies with the tab, and the only durable handle to an intake
 * is the access code the patient carries on paper plus the httpOnly cookie the server
 * set.
 *
 * That is a deliberate trade against convenience: a reload loses the screen position,
 * and the recovery path is the resume flow rather than a rehydrate. The alternative is
 * a shared wall panel with a previous patient's symptoms sitting in a storage key
 * that survives the browser being closed, which is the exact failure §2 was written
 * to prevent.
 *
 * ── The server owns the interview, this store caches its last answer ─────────
 * `interview` is whatever `stateFor()` last returned. Progress, which question is
 * next, which required questions are missing, whether the patient may finish — all of
 * it is computed server-side from the ontology's visibility gates. Nothing here
 * re-derives any of it.
 *
 * That means every answer costs a round trip, which is the right cost: a client-side
 * copy of the engine would be a second implementation of the rules that decide which
 * clinical questions a patient is asked, and the two would drift.
 *
 * ── Consent has two records, not one ────────────────────────────────────────
 * `consentDraft` is what the switches on screen currently show. `consentGranted` is
 * what the server has receipts for. They are separate because a patient flipping a
 * switch has not consented to anything yet — consent happens when they press
 * continue and the receipt is written — and because a failed submit must leave the
 * switches as the patient set them rather than snapping back to what the server knows.
 *
 * ── Errors are codes, not sentences ─────────────────────────────────────────
 * `error` carries the `ApiError` code. The component maps it to copy from
 * `content/ui.ts` in the patient's language. Storing the server's English message and
 * rendering it would put English on a Tamil screen at the exact moment the patient
 * most needs to understand what happened.
 */

import { create } from 'zustand'

import type { ConsentScope, InputMode, Sex } from '@/db/schema'
import type { PatientView } from '@/features/intake/repository'
import type { InterviewState } from '@/features/interview/state'
import type { RenderedNotice } from '@/features/consent/render'
import { DEFAULT_LANGUAGE, type LanguageCode } from '@/lib/i18n/languages'
import { ERROR_CODE } from '@/lib/errors'

import {
  CONSENT_SCOPES,
  NO_CONSENT,
  dependentsOf,
  type ConsentGrants,
} from '@/content/consent-scopes'
import { ApiError, api, isAborted, isApiError } from './client'

export const KIOSK_PHASE = {
  welcome: 'welcome',
  language: 'language',
  consent: 'consent',
  identity: 'identity',
  interview: 'interview',
  documents: 'documents',
  review: 'review',
  done: 'done',
} as const

export type KioskPhase = (typeof KIOSK_PHASE)[keyof typeof KIOSK_PHASE]

/**
 * What a component needs to know about a failure: which one, and whether trying again
 * is worth offering.
 */
export type KioskError = {
  readonly code: string
  readonly retryable: boolean
}

export type AnswerInput = {
  readonly questionKey: string
  readonly valueText?: string | null
  readonly selectedCodes?: readonly string[]
  readonly valueNumber?: number | null
  readonly inputMode: InputMode
  readonly audioClipId?: string | null
  readonly transcriptStart?: number | null
  readonly transcriptEnd?: number | null
  readonly confirmedByPatient?: boolean
}

export type PatientInput = {
  readonly fullName?: string | null
  readonly phone?: string | null
  readonly ageYears?: number | null
  readonly sex?: Sex | null
}

type SummaryState = {
  /** True once the draft job has been queued. */
  readonly queued: boolean
  /**
   * True when the patient declined the AI summary. Not a failure — the summary route
   * answers `CONSENT_REQUIRED` and marks the intake ready, and the doctor reads the
   * answers directly. The done screen says so rather than showing an error.
   */
  readonly declined: boolean
}

type KioskData = {
  readonly phase: KioskPhase
  readonly locale: LanguageCode
  /** True once `POST /api/intake` has succeeded and a session cookie exists. */
  readonly hasSession: boolean
  /**
   * Held in memory only, for the duration of the visit, so the done screen can show
   * it and the review screen can reprint it. It is the resume credential, which is
   * precisely why it is not written anywhere that outlives the tab.
   */
  readonly accessCode: string | null
  readonly accessCodeDisplay: string | null
  /** The kiosk session lifetime the server reported, in seconds. Drives the idle reset. */
  readonly sessionSeconds: number | null
  readonly intakeStatus: string | null
  readonly consentDraft: ConsentGrants
  readonly consentGranted: ConsentGrants
  readonly notice: RenderedNotice | null
  readonly patient: PatientView | null
  readonly interview: InterviewState | null
  readonly summary: SummaryState
  /** A request that blocks the screen is in flight. */
  readonly busy: boolean
  /** Question keys with a save in flight, so each control can show its own spinner. */
  readonly savingKeys: readonly string[]
  /**
   * The red-flag notice text the patient has already read and dismissed.
   *
   * Compared by text rather than counted, because a second, different notice must
   * interrupt again — and the same notice re-firing on every answer must not.
   */
  readonly acknowledgedNotice: string | null
  readonly error: KioskError | null
  /** Monotonic; bumped on every touch. The idle watcher reads it. */
  readonly lastActivity: number
}

type KioskActions = {
  readonly setLocale: (locale: LanguageCode) => void
  readonly goTo: (phase: KioskPhase) => void
  readonly begin: (locale: LanguageCode) => Promise<boolean>
  readonly resume: (accessCode: string) => Promise<boolean>
  readonly loadNotice: () => Promise<void>
  readonly toggleConsent: (scope: ConsentScope, granted: boolean) => void
  readonly submitConsent: () => Promise<boolean>
  readonly loadPatient: () => Promise<void>
  readonly savePatient: (patch: PatientInput) => Promise<boolean>
  readonly loadInterview: () => Promise<void>
  readonly saveAnswer: (input: AnswerInput) => Promise<boolean>
  readonly clearAnswer: (questionKey: string) => Promise<void>
  readonly move: (
    direction: 'next' | 'back' | 'to',
    fromQuestionKey?: string,
  ) => Promise<void>
  readonly acknowledgeNotice: () => void
  readonly finish: () => Promise<void>
  readonly clearError: () => void
  readonly touch: () => void
  readonly reset: () => void
}

export type KioskStore = KioskData & KioskActions

/**
 * `performance.now()` rather than `Date.now()`, because the idle timer must not be
 * affected by the panel's clock being corrected by NTP mid-interview.
 */
const now = (): number =>
  typeof performance === 'undefined' ? 0 : Math.round(performance.now())

const EMPTY: KioskData = {
  phase: KIOSK_PHASE.welcome,
  locale: DEFAULT_LANGUAGE,
  hasSession: false,
  accessCode: null,
  accessCodeDisplay: null,
  sessionSeconds: null,
  intakeStatus: null,
  consentDraft: NO_CONSENT,
  consentGranted: NO_CONSENT,
  notice: null,
  patient: null,
  interview: null,
  summary: { queued: false, declined: false },
  busy: false,
  savingKeys: [],
  acknowledgedNotice: null,
  error: null,
  lastActivity: 0,
}

const asKioskError = (error: unknown): KioskError =>
  isApiError(error)
    ? { code: error.code, retryable: error.retryable }
    : { code: ERROR_CODE.INTERNAL, retryable: false }

type StartResponse = {
  readonly accessCode: string
  readonly accessCodeDisplay: string
  readonly locale: LanguageCode
  readonly status: string
  readonly expiresInSeconds: number
}

type ResumeResponse = {
  readonly locale: LanguageCode
  readonly status: string
  readonly consent: ConsentGrants
  readonly expiresInSeconds: number
}

type ConsentResponse = { readonly consent: ConsentGrants; readonly status: string }
type SummaryResponse = { readonly status: string; readonly queued: boolean }

export const useKiosk = create<KioskStore>((set, get) => {
  /**
   * Run a request that owns the screen while it is in flight.
   *
   * Returns `null` on failure, having already recorded the error, so a caller reads
   * as `const result = await guarded(...); if (result === null) return false`. Aborts
   * are swallowed without becoming an error, because a patient who navigated away
   * from a screen has not hit a problem.
   */
  const guarded = async <T>(work: () => Promise<T>): Promise<T | null> => {
    set({ busy: true, error: null })
    try {
      return await work()
    } catch (error: unknown) {
      if (!isAborted(error)) set({ error: asKioskError(error) })
      return null
    } finally {
      set({ busy: false, lastActivity: now() })
    }
  }

  return {
    ...EMPTY,

    setLocale: (locale) => {
      set({ locale, lastActivity: now() })
    },

    goTo: (phase) => {
      set({ phase, error: null, lastActivity: now() })
    },

    begin: async (locale) => {
      const result = await guarded(() =>
        api<StartResponse>('/api/intake', { method: 'POST', body: { locale } }),
      )
      if (result === null) return false
      set({
        locale: result.locale,
        hasSession: true,
        accessCode: result.accessCode,
        accessCodeDisplay: result.accessCodeDisplay,
        sessionSeconds: result.expiresInSeconds,
        intakeStatus: result.status,
        phase: KIOSK_PHASE.consent,
      })
      return true
    },

    /**
     * The access code is NOT stored on a resume.
     *
     * `POST /api/intake/resume` does not return it, and it should not: the patient
     * already has it on paper, and re-displaying a credential that was typed on a
     * shared panel adds a shoulder-surfing surface for no benefit. The done screen
     * after a resumed interview tells them to keep the slip they already have.
     */
    resume: async (accessCode) => {
      const result = await guarded(() =>
        api<ResumeResponse>('/api/intake/resume', {
          method: 'POST',
          body: { accessCode },
        }),
      )
      if (result === null) return false
      set({
        locale: result.locale,
        hasSession: true,
        sessionSeconds: result.expiresInSeconds,
        intakeStatus: result.status,
        consentDraft: result.consent,
        consentGranted: result.consent,
        phase: KIOSK_PHASE.interview,
      })
      return true
    },

    loadNotice: async () => {
      const notice = await guarded(() => api<RenderedNotice>('/api/consent/notice'))
      if (notice !== null) set({ notice })
    },

    /**
     * Flip one switch, and turn off anything that depended on it.
     *
     * Local only — nothing is sent until `submitConsent`. Turning `voice_input` off
     * also clears `audio_retention`, because leaving a lit switch for "keep the
     * recording" under a disabled "let me speak" is a screen that says two
     * contradictory things.
     */
    toggleConsent: (scope, granted) => {
      const draft: Record<string, boolean> = { ...get().consentDraft, [scope]: granted }
      if (!granted) {
        for (const dependent of dependentsOf(scope)) draft[dependent] = false
      }
      set({ consentDraft: draft as ConsentGrants, lastActivity: now() })
    },

    /**
     * Send every switch, including the ones that are off.
     *
     * All five decisions go every time, so the ledger records that the patient was
     * asked about each one. Sending only the granted scopes would leave the refusals
     * unrecorded, and "we have no receipt" and "they said no" would become the same
     * row — which is the half of the record that matters when somebody asks why audio
     * was never captured.
     */
    submitConsent: async () => {
      const { notice, consentDraft } = get()
      if (notice === null) {
        set({ error: { code: ERROR_CODE.CONFLICT, retryable: true } })
        return false
      }

      const result = await guarded(() =>
        api<ConsentResponse>('/api/consent', {
          method: 'POST',
          body: {
            noticeSha256: notice.sha256,
            decisions: CONSENT_SCOPES.map((entry) => ({
              scope: entry.scope,
              granted: consentDraft[entry.scope],
            })),
          },
        }),
      )
      if (result === null) return false
      set({
        consentGranted: result.consent,
        consentDraft: result.consent,
        intakeStatus: result.status,
        phase: KIOSK_PHASE.identity,
      })
      return true
    },

    loadPatient: async () => {
      const patient = await guarded(() => api<PatientView>('/api/intake/patient'))
      if (patient !== null) set({ patient })
    },

    /**
     * One field at a time, absent-versus-null preserved.
     *
     * `PATCH` semantics mean a field the caller left out is untouched and a field sent
     * as `null` is cleared, which is what lets the identity screen save as the patient
     * types instead of losing four fields to one timeout.
     */
    savePatient: async (patch) => {
      const result = await guarded(() =>
        api<PatientView>('/api/intake/patient', { method: 'PATCH', body: patch }),
      )
      if (result === null) return false
      set({ patient: result })
      return true
    },

    loadInterview: async () => {
      const interview = await guarded(() => api<InterviewState>('/api/interview'))
      if (interview !== null) set({ interview, consentGranted: interview.consent })
    },

    /**
     * Save an answer and take the next question from the response.
     *
     * The server returns the state it computed AFTER the write, already advanced to
     * the next visible question. So there is no second request and no window in which
     * the panel shows a question the new answer just made invisible.
     *
     * `busy` is not used here. This one sets `savingKeys` instead, so the rest of the
     * screen stays live: a patient who taps an option and immediately taps "back"
     * should not be fighting a disabled interface.
     */
    saveAnswer: async (input) => {
      const key = input.questionKey
      set((state) => ({
        savingKeys: state.savingKeys.includes(key)
          ? state.savingKeys
          : [...state.savingKeys, key],
        error: null,
      }))

      try {
        const interview = await api<InterviewState>('/api/answers', {
          method: 'PUT',
          body: {
            questionKey: key,
            selectedCodes: input.selectedCodes ?? [],
            inputMode: input.inputMode,
            confirmedByPatient: input.confirmedByPatient ?? false,
            ...(input.valueText === undefined ? {} : { valueText: input.valueText }),
            ...(input.valueNumber === undefined ? {} : { valueNumber: input.valueNumber }),
            ...(input.audioClipId === undefined ? {} : { audioClipId: input.audioClipId }),
            ...(input.transcriptStart === undefined
              ? {}
              : { transcriptStart: input.transcriptStart }),
            ...(input.transcriptEnd === undefined ? {} : { transcriptEnd: input.transcriptEnd }),
          },
        })
        set({ interview, consentGranted: interview.consent })
        return true
      } catch (error: unknown) {
        if (!isAborted(error)) set({ error: asKioskError(error) })
        return false
      } finally {
        set((state) => ({
          savingKeys: state.savingKeys.filter((saving) => saving !== key),
          lastActivity: now(),
        }))
      }
    },

    clearAnswer: async (questionKey) => {
      const interview = await guarded(() =>
        api<InterviewState>(`/api/answers?questionKey=${encodeURIComponent(questionKey)}`, {
          method: 'DELETE',
        }),
      )
      if (interview !== null) set({ interview, consentGranted: interview.consent })
    },

    move: async (direction, fromQuestionKey) => {
      const interview = await guarded(() =>
        api<InterviewState>('/api/interview/advance', {
          method: 'POST',
          body: {
            direction,
            ...(fromQuestionKey === undefined ? {} : { fromQuestionKey }),
          },
        }),
      )
      if (interview !== null) set({ interview, consentGranted: interview.consent })
    },

    acknowledgeNotice: () => {
      const notice = get().interview?.notice ?? null
      set({ acknowledgedNotice: notice?.text ?? null, lastActivity: now() })
    },

    /**
     * Ask for the summary, then move to the done screen either way.
     *
     * `CONSENT_REQUIRED` here is an expected answer, not a failure: the patient
     * declined the AI summary, the route has already marked the intake ready, and the
     * doctor will read the answers directly. Recording it as an error would show
     * somebody a red screen for exercising a choice the consent screen offered them.
     *
     * A genuine failure — the queue is down, the intake is locked — does surface, and
     * the patient still lands on the done screen, because their answers are saved and
     * the thing that failed is a drafting job the doctor does not depend on.
     */
    finish: async () => {
      set({ busy: true, error: null })
      try {
        const result = await api<SummaryResponse>('/api/summary', { method: 'POST' })
        set({
          summary: { queued: result.queued, declined: false },
          intakeStatus: result.status,
        })
      } catch (error: unknown) {
        if (isApiError(error) && error.code === ERROR_CODE.CONSENT_REQUIRED) {
          set({ summary: { queued: false, declined: true } })
        } else if (!isAborted(error)) {
          set({ error: asKioskError(error) })
        }
      } finally {
        set({ busy: false, phase: KIOSK_PHASE.done, lastActivity: now() })
      }
    },

    clearError: () => {
      set({ error: null })
    },

    touch: () => {
      set({ lastActivity: now() })
    },

    /**
     * Wipe the store back to the attract screen.
     *
     * Called by the idle watcher and by the done screen's finish button. This is the
     * only thing standing between one patient's answers and the next patient's eyes,
     * so it replaces the whole data object rather than resetting fields — a field
     * added later is cleared by default instead of being forgotten here.
     *
     * The server-side session is not cleared, because it cannot be: the cookie is
     * httpOnly by design. It expires on its own after `sessionSeconds`, which is why
     * the idle timeout is derived from that same number.
     */
    reset: () => {
      set({ ...EMPTY, lastActivity: now() })
    },
  }
})

/**
 * Whether the red-flag notice on screen still needs acknowledging.
 *
 * A selector rather than stored state, because it is derived from two fields that
 * both change — storing it would make a third thing that can disagree with them.
 */
export const noticeNeedsAcknowledging = (state: KioskStore): boolean => {
  const notice = state.interview?.notice ?? null
  return notice !== null && notice.text !== state.acknowledgedNotice
}

export const isSaving = (state: KioskStore, questionKey: string): boolean =>
  state.savingKeys.includes(questionKey)

/** Errors that mean the session is gone, so the screen must go back to the start. */
export const isSessionLost = (error: KioskError | null): boolean =>
  error !== null &&
  (error.code === ERROR_CODE.UNAUTHENTICATED || error.code === ERROR_CODE.SESSION_EXPIRED)

export { ApiError, isApiError }
