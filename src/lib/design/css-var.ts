'use client'

/**
 * Setting a CSS custom property from React, without an inline `style` attribute.
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 * `react/forbid-dom-props` bans `style=` on DOM elements (§10, and the eslint
 * config enforces it). The ban is right: a nonce-based CSP with no `unsafe-inline`
 * makes a style attribute a thing that can be blocked by a header change, and
 * `style` is where per-render layout values get smuggled past the token system.
 *
 * But some values are genuinely dynamic and genuinely presentational: the width of
 * a microphone level bar, the fill of a progress arc. Those cannot be a Tailwind
 * class, because the value is a number that did not exist at build time and the
 * Tailwind v4 scanner cannot see a template literal.
 *
 * So they go through `element.style.setProperty` in an effect, which is a DOM
 * mutation rather than an attribute, is unaffected by CSP, and keeps the value out
 * of the markup. The element's className names the custom property; this hook only
 * ever changes its value.
 *
 * ── What must NOT go through here ───────────────────────────────────────────
 * Anything that carries meaning. A colour decided at runtime would bypass the three
 * tiers in `globals.css` and could put an unmeasured contrast pair on a patient's
 * screen; marigold in particular is reserved for clinical urgency (§5) and must be
 * reachable only through `--color-urgency`. This hook is for scalars — lengths,
 * fractions, counts.
 */

import { useEffect, useRef } from 'react'

/**
 * Write one custom property on one element whenever the value changes.
 *
 * Returns the ref to attach. The property name must start with `--`; a plain CSS
 * property name would be a `style` write by another route, which is the thing being
 * avoided.
 */
export const useCssVar = <T extends HTMLElement>(
  name: `--${string}`,
  value: string | number,
): React.RefObject<T | null> => {
  const ref = useRef<T | null>(null)

  useEffect(() => {
    ref.current?.style.setProperty(name, String(value))
  }, [name, value])

  return ref
}

/**
 * The same, for several properties at once.
 *
 * `vars` is read on every commit and diffed against the previous write, so a caller
 * may build the object inline without memoising it — which is what a caller will do
 * anyway, and a hook whose correctness depends on the caller remembering
 * `useMemo` is a hook that will be wrong.
 *
 * A property that disappears from `vars` between renders is REMOVED rather than
 * left at its last value: a stale level on a meter that has stopped reporting is a
 * lie about the microphone.
 */
export const useCssVars = <T extends HTMLElement>(
  vars: Readonly<Record<string, string | number>>,
): React.RefObject<T | null> => {
  const ref = useRef<T | null>(null)
  const written = useRef<readonly string[]>([])

  useEffect(() => {
    const element = ref.current
    if (element === null) return

    for (const name of written.current) {
      if (!(name in vars)) element.style.removeProperty(name)
    }
    for (const [name, value] of Object.entries(vars)) {
      element.style.setProperty(name, String(value))
    }
    written.current = Object.keys(vars)
  })

  return ref
}
