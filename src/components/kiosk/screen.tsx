'use client'

/**
 * The frame every kiosk screen sits in.
 *
 * One component owns the portrait layout — a fixed header, a scrolling middle, a
 * footer pinned above the bottom bezel — so that eight scenes cannot each invent their
 * own margins and leave the "next" button at a different height on every screen. On a
 * wall panel that inconsistency is not cosmetic: the patient's hand learns where the
 * button is by the third question.
 *
 * ── Why the footer is pinned and the middle scrolls ─────────────────────────
 * A 1080×1920 panel fits a question and four options without scrolling. It does not
 * fit a question, eight options and a consent paragraph. When something has to move it
 * must be the content, never the control — a "next" button that scrolls off the bottom
 * of a public kiosk is a dead end for anybody who does not think to swipe.
 *
 * ── The heading is an h1 on every screen, and that is deliberate ────────────
 * Each screen is a separate view of a single-purpose machine, not a section of one
 * long document. A screen reader user arriving at the consent screen should hear its
 * title as the page's heading, and `useFocusOnChange` moves focus to it when the
 * screen changes so the previous screen's position does not linger.
 *
 * ── Sizes other than the panel ──────────────────────────────────────────────
 * The panel is the product, but it is not the only thing this renders on: a reviewer
 * opens it on a laptop, a receptionist sends somebody the link on a phone. Two things
 * here handle that, and neither is a redesign.
 *
 * `kiosk-frame` (globals.css) replaced `min-h-dvh`, which was a real bug rather than a
 * preference — a flex column with only a MINIMUM height gives `flex-1 min-h-0
 * overflow-y-auto` nothing definite to resolve against, so at 375×812 the middle grew
 * instead of scrolling and the footer landed at y=1308, 500px below the fold, with the
 * primary button on it. That is precisely the dead end the paragraph above forbids, and
 * it was invisible on the panel because the content happened to fit.
 *
 * `max-w-6xl` (72rem, the nearest step above the panel's 1080px) caps the reading column
 * so a 1280px laptop shows the panel's layout centred rather than a 1184px line of text.
 * It is on the inner wrappers, so the footer's border and fill still reach the bezel.
 */

import type * as React from 'react'

import { Stage } from '@/components/three'
import { cn } from '@/lib/utils'
import { useFocusOnChange } from '@/lib/a11y'

/**
 * The reading column. Named once because the banner, the content and the footer must
 * agree on it — three slightly different caps is worse than none, since the eye reads
 * the disagreement as misalignment.
 */
const COLUMN = 'mx-auto w-full max-w-6xl'

export type KioskScreenProps = {
  /**
   * Distinguishes one screen from the next. When it changes, focus moves to the
   * heading — which is why it must change per screen and per question, not per render.
   */
  readonly screenKey: string
  readonly title: string
  readonly lead?: string | undefined
  /** Small line above the title: "Step 3 of 9", the section name. */
  readonly meta?: React.ReactNode
  /** The rail, the notice — anything that must sit above the title. */
  readonly banner?: React.ReactNode
  readonly footer?: React.ReactNode
  readonly children?: React.ReactNode
  readonly className?: string
}

export const KioskScreen = ({
  screenKey,
  title,
  lead,
  meta,
  banner,
  footer,
  children,
  className,
}: KioskScreenProps) => {
  const heading = useFocusOnChange<HTMLHeadingElement>(screenKey)

  return (
    <div className="kiosk-frame relative isolate bg-background text-foreground">
      {/**
       * The decorative background. `relative isolate` above is what it positions against,
       * and `isolate` is the load-bearing half: it creates a stacking context so the scene's
       * `-z-10` stays behind this screen's content and cannot slide behind the page's own
       * background, which is what makes a scene invisible on some browsers and not others.
       *
       * `Stage` renders nothing at all for a `screenKey` with no scene, so this line is safe
       * on every screen including ones added later.
       */}
      <Stage screenKey={screenKey} />
      {banner === undefined ? null : (
        <div className={cn(COLUMN, 'shrink-0 px-gutter pt-gutter')}>{banner}</div>
      )}

      <div
        className={cn(
          COLUMN,
          'flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto overscroll-contain md:gap-10',
          'px-gutter py-gutter-lg',
          className,
        )}
      >
        <header className="flex flex-col gap-3 md:gap-4">
          {meta === undefined ? null : (
            <p className="text-kiosk-meta text-muted-foreground">{meta}</p>
          )}
          {/**
           * `tabIndex={-1}` is what makes `useFocusOnChange` work. Without it the
           * heading is not focusable and the call silently does nothing — the most
           * common way this pattern is written and does not work.
           */}
          <h1 ref={heading} tabIndex={-1} className="text-kiosk-title outline-none">
            {title}
          </h1>
          {lead === undefined ? null : (
            <p className="text-kiosk-lead text-muted-foreground">{lead}</p>
          )}
        </header>

        {children}
      </div>

      {footer === undefined ? null : (
        <div className="shrink-0 border-t border-border bg-card">
          <div className={cn(COLUMN, 'px-gutter pt-6 pb-gutter md:pt-8')}>{footer}</div>
        </div>
      )}
    </div>
  )
}
