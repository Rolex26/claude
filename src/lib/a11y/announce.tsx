'use client'

/**
 * The live region, and the one function that speaks into it.
 *
 * A kiosk changes what is on screen without a page navigation: an answer saves, a
 * follow-up appears, the microphone starts listening, a red flag fires. A sighted
 * patient sees all of that. A screen-reader user is told none of it unless
 * something announces it, and `aria-live` is the only mechanism that does.
 *
 * ── One region, mounted for the whole session ────────────────────────────────
 * A live region has to exist in the DOM *before* text is put into it — a region
 * that is created and populated in the same tick is frequently not announced at
 * all, because the accessibility tree diff that triggers speech never sees an
 * empty-then-full transition. So `<LiveRegion/>` mounts once in the kiosk layout
 * and stays, and `announce()` writes into it through a subscription rather than
 * rendering a new element.
 *
 * ── Two regions, not one ────────────────────────────────────────────────────
 * `polite` waits for a pause; `assertive` interrupts. They are separate elements
 * because a single region whose `aria-live` value flips is unreliable across
 * screen readers — the change is read as a new region in some, ignored in others.
 *
 * `assertive` is for one thing only: a red-flag notice telling somebody to go and
 * speak to a person. Using it for a save confirmation would train the patient to
 * ignore the channel that matters.
 *
 * ── Identical consecutive messages ──────────────────────────────────────────
 * Setting the same string twice is a no-op to the accessibility tree, so "saved"
 * twice in a row is announced once. That is usually right and occasionally wrong,
 * so the payload carries a monotonic counter and the rendered text alternates a
 * trailing U+2060 WORD JOINER — an invisible, non-spoken character that makes the
 * two strings different to the DOM and identical to the ear.
 */

import { useEffect, useState } from 'react'

export type Politeness = 'polite' | 'assertive'

type Announcement = {
  readonly text: string
  readonly seq: number
}

type Listener = (announcement: Announcement) => void

const listeners: Record<Politeness, Set<Listener>> = {
  polite: new Set(),
  assertive: new Set(),
}

let sequence = 0

/**
 * Say something.
 *
 * Safe to call before `<LiveRegion/>` has mounted and safe to call on the server:
 * with no listener the message is dropped rather than queued. Queuing would mean a
 * patient hears the first screen's announcements after the second screen has
 * already replaced it, which is worse than silence.
 */
export const announce = (text: string, politeness: Politeness = 'polite'): void => {
  const trimmed = text.trim()
  if (trimmed === '') return
  sequence += 1
  const announcement: Announcement = { text: trimmed, seq: sequence }
  for (const listener of listeners[politeness]) listener(announcement)
}

const subscribe = (politeness: Politeness, listener: Listener): (() => void) => {
  listeners[politeness].add(listener)
  return () => {
    listeners[politeness].delete(listener)
  }
}

/** U+2060. Zero width, not a space, and no screen reader pronounces it. */
const WORD_JOINER = '⁠'

const Region = ({ politeness }: { readonly politeness: Politeness }) => {
  const [announcement, setAnnouncement] = useState<Announcement | null>(null)

  useEffect(() => subscribe(politeness, setAnnouncement), [politeness])

  const text =
    announcement === null
      ? ''
      : announcement.seq % 2 === 0
        ? announcement.text
        : announcement.text + WORD_JOINER

  return (
    <div
      aria-live={politeness}
      aria-atomic="true"
      /**
       * `role` as well as `aria-live`. Redundant on paper; in practice some
       * combinations of browser and screen reader only honour one of the two, and
       * a live region that works in the demo and not on the assessor's machine is
       * a live region that does not work.
       */
      role={politeness === 'assertive' ? 'alert' : 'status'}
      className="sr-only"
    >
      {text}
    </div>
  )
}

/**
 * Mount once, high in the tree, and never conditionally.
 *
 * It renders two empty `sr-only` divs and costs nothing. Putting it behind a
 * condition — "only on the interview screen" — would unmount the region between
 * screens and reintroduce the create-and-populate-in-one-tick failure above.
 */
export const LiveRegion = () => (
  <>
    <Region politeness="polite" />
    <Region politeness="assertive" />
  </>
)

/**
 * Announce a string whenever it changes.
 *
 * For the common case: a piece of derived state that a sighted patient reads off
 * the screen and everybody else needs told. Passing `null` announces nothing, so a
 * caller can express "there is no notice right now" without a branch.
 */
export const useAnnounce = (text: string | null, politeness: Politeness = 'polite'): void => {
  useEffect(() => {
    if (text !== null) announce(text, politeness)
  }, [text, politeness])
}
