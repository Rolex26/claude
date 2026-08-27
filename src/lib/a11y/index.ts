/**
 * The accessibility surface, in one import.
 *
 * A barrel here rather than deep imports at every call site, because these five
 * concerns — announcing, moving focus, trapping focus, arrow keys, reduced motion —
 * are the ones a component author has to remember to think about, and a single
 * `from '@/lib/a11y'` makes the list visible. Forgetting `announce` is much easier
 * when you have to know the file it lives in.
 *
 * `targets.ts` is separate on purpose: it is asserted by a test rather than
 * consumed by components, and re-exporting it here would invite somebody to read a
 * touch-target size in TypeScript and apply it as an inline style.
 */

export { announce, LiveRegion, useAnnounce, type Politeness } from './announce'
export {
  FOCUSABLE_SELECTOR,
  KEY,
  focusableWithin,
  useArrowNavigation,
  useFocusOnChange,
  useFocusTrap,
} from './focus'
export {
  REDUCED_MOTION_QUERY,
  prefersReducedMotion,
  useHighContrast,
  useReducedMotion,
} from './motion'
