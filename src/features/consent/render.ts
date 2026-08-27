/**
 * Rendering the consent notice, and hashing what was rendered.
 *
 * The receipt in `mk_consent_receipts` pins a SHA-256 of the notice. This file is what
 * produces both the words the patient reads and the hash that proves it, from one
 * function, so the two cannot drift.
 *
 * ── The hash is over a canonical form, not over markup ───────────────────────
 * `canonicalise()` builds a newline-joined string of version, locale and every
 * title/body in scope order. It deliberately excludes anything presentational: if the
 * kiosk changes a heading's font or wraps a paragraph in a different element, the hash
 * must not change, because the patient agreed to the words. Equally, if a single word
 * of a single scope changes, the hash must change, and it does.
 *
 * ── The residency sentence is part of the hash ───────────────────────────────
 * `ai_summary`'s body has a sentence appended that depends on `LLM_ADAPTER` — whether
 * answers leave the hospital to be summarised. That sentence is inside the canonical
 * form, so a deployment that switches from an on-premise adapter to a cloud one gets a
 * different hash and the old receipts no longer match the current notice. That is the
 * correct outcome: those patients consented to something else.
 *
 * The separate top-level `fullyOnPremise` flag is NOT hashed and is a different claim —
 * see the comment inside `renderNotice`.
 *
 * ── Why the server recomputes instead of trusting the client ─────────────────
 * The kiosk sends the hash back with the decisions as proof of what was on screen. A
 * stored client-supplied hash would prove nothing at all — a client can send any 64
 * hex characters. `verifyNoticeHash` compares against a freshly rendered notice and the
 * route refuses a mismatch, which turns the field into a real check: it catches a stale
 * tab that is showing last week's wording after a notice update mid-clinic.
 *
 * ── Caching ──────────────────────────────────────────────────────────────────
 * A rendered notice is a pure function of (locale, notice version, adapter residency),
 * all of which are fixed for the life of the process, so the result is memoised per
 * locale. The cache is a plain Map rather than Redis because it is derived data, not
 * state.
 */

import { createHash } from 'node:crypto'

import { residency } from '@/adapters/registry'
import { CONSENT_SCOPE, type ConsentScope } from '@/db/schema'
import { env } from '@/lib/env'
import type { LanguageCode } from '@/lib/i18n/languages'

import {
  SCOPE_NOTICES,
  isNoticeReviewed,
  preambleFor,
  residencySentence,
  scopeTextFor,
} from './notice'

export type RenderedScope = {
  readonly scope: ConsentScope
  readonly required: boolean
  readonly title: string
  readonly body: string
}

export type RenderedNotice = {
  readonly version: string
  readonly locale: LanguageCode
  readonly sha256: string
  readonly preambleTitle: string
  readonly preambleBody: string
  readonly scopes: readonly RenderedScope[]
  /**
   * False means the text is a machine-assisted draft awaiting native-speaker review.
   *
   * `consent-screen.tsx` renders a visible marker saying so, above the switches, so
   * unreviewed legal wording is never presented as final. It does NOT offer the English
   * text beside it — an earlier version of this comment said it did, and that was wrong.
   * It cannot, either: this endpoint takes no `?locale=`, deliberately, because a hash
   * that depends on user input proves nothing about what the patient agreed to. Showing a
   * second language would mean either a second request the receipt does not cover or a
   * bundled pair whose hash no longer matches the words on screen.
   */
  readonly translationReviewed: boolean
  /**
   * True when NO selected adapter sends anything out of the hospital — the whole
   * deployment, from `residency()`, not just the summariser. `consent-screen.tsx`
   * renders it as a banner over the entire notice, so it has to mean what it says.
   */
  readonly fullyOnPremise: boolean
}

const cache = new Map<LanguageCode, RenderedNotice>()

const canonicalise = (notice: {
  version: string
  locale: string
  preambleTitle: string
  preambleBody: string
  scopes: readonly RenderedScope[]
}): string =>
  [
    `version:${notice.version}`,
    `locale:${notice.locale}`,
    `preamble:${notice.preambleTitle}`,
    notice.preambleBody,
    ...notice.scopes.flatMap((scope) => [
      `scope:${scope.scope}`,
      `required:${String(scope.required)}`,
      scope.title,
      scope.body,
    ]),
  ].join('\n')

export const sha256Hex = (input: string): string =>
  createHash('sha256').update(input, 'utf8').digest('hex')

/**
 * Render the notice for one language.
 *
 * Async only because the residency claims have to ask the adapters whether they leave
 * the premises, and that answer is the difference between a truthful notice and a false
 * one. After the first call per locale it resolves from the cache.
 */
export const renderNotice = async (locale: LanguageCode): Promise<RenderedNotice> => {
  const cached = cache.get(locale)
  if (cached !== undefined) return cached

  /**
   * Two different residency questions, deliberately answered by two different fields
   * of one call.
   *
   * `summaryOnPremise` is about the LLM ALONE, and it is what goes into the sentence
   * appended to the `ai_summary` scope — because that scope is about one thing: where
   * the patient's answers are turned into a summary. Widening it would put a claim
   * about the microphone into the paragraph about summaries, and would move the hash
   * on every deployment that changed an unrelated adapter.
   *
   * `fullyOnPremise` is the whole-deployment claim. The old code derived it from the
   * LLM adapter too, and `consent-screen.tsx` renders it as a banner covering the
   * entire notice — so a hospital running Ollama locally with `ASR_ADAPTER=bhashini`
   * told every patient nothing left the building while their recorded voice was posted
   * to a government endpoint. That is exactly the class of confident-but-wrong sentence
   * this project is not allowed to print.
   *
   * Read from `egress` rather than a second `await llm()`: `residency()` already loaded
   * every port, `egress` is a total list of the ports that leave, and asking twice would
   * re-emit the DEMO_MODE warning. `PORT_NAMES` contains 'llm', so absence from `egress`
   * means on-premise and nothing else.
   *
   * The hash is unaffected by any of this: `fullyOnPremise` is not part of `core`, and
   * the sentence that IS hashed still depends on the LLM answer alone, so receipts
   * already in `mk_consent_receipts` stay valid.
   */
  const deployment = await residency()
  const summaryOnPremise = !deployment.egress.includes('llm')
  const preamble = preambleFor(locale)

  const scopes: RenderedScope[] = SCOPE_NOTICES.map((notice) => {
    const text = scopeTextFor(notice.scope, locale)
    const body =
      notice.scope === CONSENT_SCOPE.aiSummary
        ? `${text.body} ${residencySentence(locale, summaryOnPremise)}`.trim()
        : text.body
    return { scope: notice.scope, required: notice.required, title: text.title, body }
  })

  const core = {
    version: env.CONSENT_NOTICE_VERSION,
    locale,
    preambleTitle: preamble.title,
    preambleBody: preamble.body,
    scopes,
  }

  const rendered: RenderedNotice = {
    ...core,
    sha256: sha256Hex(canonicalise(core)),
    translationReviewed: isNoticeReviewed(locale),
    fullyOnPremise: deployment.fullyOnPremise,
  }

  cache.set(locale, rendered)
  return rendered
}

/**
 * Whether a client-supplied hash matches the notice this server would render.
 *
 * Plain string comparison, not `safeEqual`: both sides are public values a client
 * already has, so there is no secret whose length or content a timing difference could
 * reveal. Using a constant-time compare here would imply this is a credential check,
 * and it is not.
 */
export const verifyNoticeHash = async (
  locale: LanguageCode,
  supplied: string,
): Promise<boolean> => {
  const notice = await renderNotice(locale)
  return notice.sha256 === supplied.toLowerCase()
}

/** Test seam. The cache is derived data, so clearing it is always safe. */
export const __clearNoticeCacheForTests = (): void => {
  cache.clear()
}
