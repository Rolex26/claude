'use client'

/**
 * Keeps `<html lang>` and `<html dir>` on the language the patient chose.
 *
 * The root layout sets both from the `mk_locale` cookie, which is a per-deployment
 * default — the language a given clinic's panel opens in. The patient then picks their
 * own language on the attract screen, client-side, and from that moment the document's
 * declared language is wrong until something corrects it.
 *
 * That is not a cosmetic mismatch. `lang` is what a screen reader uses to choose its
 * pronunciation rules and its voice: Tamil text under `lang="hi"` is read out with
 * Devanagari phonetics, which is not a Tamil accent but unintelligible noise (WCAG
 * 3.1.1 and 3.1.2). It is also what the browser uses for hyphenation and for the
 * font fallback chain on scripts the loaded family does not cover.
 *
 * ── Why this mutates the DOM instead of rendering ───────────────────────────
 * `<html>` belongs to the root layout, which is a server component and rendered
 * before the patient has chosen anything. There is no React way for a child to
 * re-render an ancestor's attributes, and the alternative — writing the locale to a
 * cookie and reloading — would throw away the intake in memory to change an
 * attribute. Two `setAttribute` calls in an effect is the smaller thing.
 *
 * ── Why the cookie is not written back ─────────────────────────────────────
 * A kiosk is shared. A cookie remembering that the last patient chose Tamil would
 * survive `reset()`, which exists precisely to make the previous visit unreachable,
 * and would greet the next patient in a language they may not read. The cookie stays
 * what it is: something the deployment sets once, not something the flow edits.
 * `reset()` restores `DEFAULT_LANGUAGE`, so this effect puts the panel back to the
 * house language on its own.
 *
 * Renders nothing, and is mounted by the layout rather than by a screen so that a
 * phase change cannot drop it.
 */

import { useEffect } from 'react'

import { getLanguage, htmlLang } from '@/lib/i18n/languages'
import { useKiosk } from '@/store'

export const LocaleSync = () => {
  const locale = useKiosk((state) => state.locale)

  useEffect(() => {
    const root = document.documentElement
    root.lang = htmlLang(locale)
    root.dir = getLanguage(locale).dir
  }, [locale])

  return null
}
