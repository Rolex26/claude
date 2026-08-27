/**
 * The kiosk's component vocabulary, in one import.
 *
 * Every one of these is sized for a wall panel and none of them are usable in the
 * doctor console — the split is the point. `components/ui/*` is 32px shadcn for a
 * laptop; this directory is the 88px floor from `lib/a11y/targets.ts`. A page that
 * imports from both is a page that has confused its two audiences.
 *
 * No component here reaches into the store. They take strings and callbacks, which is
 * what makes them renderable in a test without a session, and what keeps the localized
 * copy resolution in one place — the page — rather than in nine of them.
 */

export { ConsentSwitch, type ConsentSwitchProps } from './consent-switch'
export { IdleWarning, type IdleWarningProps } from './idle-warning'
export { Keypad, type KeypadProps } from './keypad'
export {
  KioskButton,
  type KioskButtonProps,
  type KioskButtonSize,
  type KioskButtonVariant,
} from './kiosk-button'
export { KioskScreen, type KioskScreenProps } from './screen'
export { LanguageGrid, type LanguageGridProps } from './language-grid'
export { MicPulse, type MicPulseProps, type MicPulseState } from './mic-pulse'
export { OptionList, type OptionListProps } from './option-list'
export { ProgressRail, type ProgressRailProps } from './progress-rail'
export { ScaleInput, type ScaleInputProps } from './scale-input'
export { TextAnswer, type TextAnswerProps } from './text-answer'
export { TextField, type TextFieldProps } from './text-field'
export { TranslationMarker, type TranslationMarkerProps } from './translation-marker'
export { UrgencyNotice, type UrgencyNoticeProps } from './urgency-notice'
