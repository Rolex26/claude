'use client'

/**
 * Focus management — where the keyboard is, and where it goes next.
 *
 * Two different problems live here and they are easy to confuse:
 *
 *   MOVING focus       When the kiosk replaces a question with the next one, no
 *                      navigation happened, so a screen reader is still sitting on
 *                      whatever it was reading and a keyboard user's tab position
 *                      is now inside a subtree that no longer exists. Focus has to
 *                      be moved deliberately, to the new heading.
 *   TRAPPING focus     A modal that does not trap focus lets Tab walk out of it
 *                      into the page behind, where a keyboard user cannot see the
 *                      thing they are now interacting with.
 *
 * Radix's own dialog primitives handle the second for anything built on them; the
 * trap below is for the hand-rolled overlays where pulling in a dialog would be
 * heavier than the thing it wraps.
 */

import { useCallback, useEffect, useRef } from 'react'

/**
 * Everything a browser will focus with Tab.
 *
 * `[tabindex]:not([tabindex="-1"])` rather than `[tabindex]`: a `-1` element is
 * programmatically focusable and deliberately *not* in the tab order, and
 * including it would make Tab visit a heading we only focus by script.
 */
export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

const isVisible = (element: HTMLElement): boolean =>
  element.offsetWidth > 0 || element.offsetHeight > 0 || element.getClientRects().length > 0

export const focusableWithin = (container: HTMLElement): readonly HTMLElement[] =>
  Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => isVisible(element) && element.getAttribute('aria-hidden') !== 'true',
  )

/**
 * Move focus to an element when a value changes.
 *
 * The returned ref goes on the new screen's heading, and `key` is whatever
 * identifies "this is a different screen now" — a question key, a scene name. On
 * the first render focus is NOT moved, because stealing focus on page load takes it
 * off the skip link, which is the one thing a keyboard user wants first.
 *
 * The target needs `tabIndex={-1}`. A heading is not focusable otherwise, and
 * calling `.focus()` on it silently does nothing — the single most common way this
 * pattern is written and does not work.
 */
export const useFocusOnChange = <T extends HTMLElement>(key: string | null): React.RefObject<T | null> => {
  const ref = useRef<T | null>(null)
  const previous = useRef<string | null>(null)

  useEffect(() => {
    if (key === null) return
    if (previous.current === null) {
      previous.current = key
      return
    }
    if (previous.current === key) return
    previous.current = key
    ref.current?.focus()
  }, [key])

  return ref
}

/**
 * Keep Tab inside a container while it is open, and give focus back on close.
 *
 * `active` rather than mount/unmount, so a caller can keep the overlay in the tree
 * and toggle the trap. Escape is deliberately NOT handled here: whether Escape
 * dismisses is a decision about that specific overlay — a consent sheet should not
 * be dismissible by a stray keypress — and burying it in a focus helper would make
 * every overlay inherit the same answer.
 */
export const useFocusTrap = <T extends HTMLElement>(active: boolean): React.RefObject<T | null> => {
  const ref = useRef<T | null>(null)
  const restoreTo = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const container = ref.current
    if (!active || container === null) return

    restoreTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null

    const initial = focusableWithin(container)[0] ?? container
    initial.focus()

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab') return
      const focusable = focusableWithin(container)
      if (focusable.length === 0) {
        event.preventDefault()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (first === undefined || last === undefined) return

      /**
       * `document.activeElement` rather than `event.target`: when focus is on the
       * container itself (because it had no focusable children at open time) the
       * event target is the container and neither branch below would fire.
       */
      const current = document.activeElement
      if (event.shiftKey && (current === first || current === container)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && current === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      /**
       * Restore only if focus is still inside the container. If the patient has
       * already tapped something else, yanking focus back to where the overlay was
       * opened from would be the second surprise in a row.
       */
      if (container.contains(document.activeElement)) restoreTo.current?.focus()
    }
  }, [active])

  return ref
}

export const KEY = {
  enter: 'Enter',
  space: ' ',
  escape: 'Escape',
  tab: 'Tab',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  home: 'Home',
  end: 'End',
} as const

/**
 * Arrow-key movement across a group of controls — a scale from 1 to 10, a set of
 * radio-like answer cards.
 *
 * Returns a keydown handler rather than attaching one, so the caller decides which
 * element owns it. `orientation` matters for screen readers as much as for the
 * keyboard: a horizontal group that responds to Up/Down is announced as a
 * vertical list by some readers, so a caller passing 'horizontal' should also set
 * `aria-orientation`.
 *
 * 'both' accepts either axis, which is what the WAI-ARIA radio group pattern
 * specifies — Right/Down move forward, Left/Up move back. A `radiogroup` should
 * pass 'both' AND set `aria-orientation` to whichever way it actually lays out.
 *
 * Home and End are included because a pain scale has ten options and "the worst it
 * has ever been" should be one keypress away, not nine.
 */
export const useArrowNavigation = (
  count: number,
  index: number,
  onIndex: (next: number) => void,
  orientation: 'horizontal' | 'vertical' | 'both' = 'vertical',
): ((event: React.KeyboardEvent) => void) =>
  useCallback(
    (event: React.KeyboardEvent): void => {
      const forward: readonly string[] =
        orientation === 'horizontal'
          ? [KEY.right]
          : orientation === 'vertical'
            ? [KEY.down]
            : [KEY.right, KEY.down]
      const backward: readonly string[] =
        orientation === 'horizontal'
          ? [KEY.left]
          : orientation === 'vertical'
            ? [KEY.up]
            : [KEY.left, KEY.up]

      let next: number | null = null
      if (forward.includes(event.key)) next = (index + 1) % count
      else if (backward.includes(event.key)) next = (index - 1 + count) % count
      else if (event.key === KEY.home) next = 0
      else if (event.key === KEY.end) next = count - 1

      if (next === null) return
      event.preventDefault()
      onIndex(next)
    },
    [count, index, onIndex, orientation],
  )
