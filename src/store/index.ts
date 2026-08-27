/**
 * Client state, in one import.
 *
 * The kiosk store and the API client are re-exported together because they are used
 * together: a component that reads `useKiosk` and needs to branch on a failure needs
 * `ApiError`'s codes too.
 *
 * There is no doctor store here. The console's pages are server-rendered and their
 * mutations are ordinary requests followed by a refresh — a client-side cache of a
 * patient queue would be a second copy of clinical state that can be stale, and stale
 * is the one thing a triage list must not be.
 */

export {
  ApiError,
  CLIENT_ERROR_CODE,
  api,
  isAborted,
  isApiError,
  type ApiMethod,
  type ApiRequest,
  type ClientErrorCode,
} from './client'

export {
  KIOSK_PHASE,
  isSaving,
  isSessionLost,
  noticeNeedsAcknowledging,
  useKiosk,
  type AnswerInput,
  type KioskError,
  type KioskPhase,
  type KioskStore,
  type PatientInput,
} from './kiosk'

export {
  VOICE_STAGE,
  useVoiceAnswer,
  type VoiceAnswer,
  type VoiceStage,
} from './voice'

export {
  useDocuments,
  type Documents,
  type KioskDocument,
  type UploadOutcome,
} from './documents'

export { useReview, type Review } from './review'

export { IDLE_WARNING_SECONDS, stayAwake, useIdleReset } from './idle'
