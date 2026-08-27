/**
 * The kiosk flow: the switcher and the screens it chooses between.
 *
 * `kiosk-flow.tsx` is inside this directory rather than beside it, because
 * `components/kiosk/flow.tsx` and `components/kiosk/flow/` as siblings make
 * `@/components/kiosk/flow` mean two different modules depending on which
 * resolution rule you have in your head. The resolver is deterministic; a reader
 * scanning an import list is not.
 *
 * The switcher imports its screens by direct path, not through this index, so
 * nothing here is part of a cycle.
 */

export { ConsentScreen } from './consent-screen'
export { DocumentsScreen } from './documents-screen'
export { DoneScreen } from './done-screen'
export { IdentityScreen } from './identity-screen'
export { InterviewScreen } from './interview-screen'
export { KioskFlow } from './kiosk-flow'
export { QuestionCard, type QuestionCardProps } from './question-card'
export { ReviewScreen } from './review-screen'
export { WelcomeScreen } from './welcome-screen'
