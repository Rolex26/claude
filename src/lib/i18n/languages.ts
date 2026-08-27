/**
 * The language registry.
 *
 * Two rules govern this file, and both are about not lying.
 *
 * 1. NEVER print a language count in the UI. Print the list. A count is a claim
 *    that ages badly and that nobody can check; a list is checkable by anyone
 *    looking at the screen. Every surface that mentions languages derives from
 *    `SHIPPED_LANGUAGES` below.
 *
 * 2. `status` is the whole point. Six languages are shipped and tested. The rest
 *    are declared with correct routing so that adding one is a config change —
 *    flip `status` to 'shipped', add the strings, done — but until then the UI
 *    must not offer them.
 *
 * ── On Bhashini model IDs ───────────────────────────────────────────────────
 * The `bhashini` block on each language holds real, published service IDs,
 * copied EXACTLY as published. The inconsistent casing and the mixed
 * slash/hyphen conventions are upstream's, not typos:
 *
 *   bhashini/iiith/ocr-hw-bhaasha   slashes, handwritten
 *   bhashini/iiith-bhasha-ocr       hyphen, printed
 *   Bhashini/IITM/TTS               capitalised
 *
 * Do not normalise them. A "tidied" ID is a 404.
 *
 * There is no such model as "IndicWhisper". The Whisper deployment on Bhashini
 * is `ai4bharat/whisper-medium-en--gpu--t4` and it is ENGLISH ONLY — it is
 * routed for `en` and for nothing else. If you find yourself reaching for a
 * Whisper ID for an Indian language, the answer is a conformer model.
 */

/** ISO 639-1 where one exists, ISO 639-3 for Bhojpuri and Maithili. */
export const LANGUAGE_CODES = [
  // shipped
  'hi',
  'en',
  'bn',
  'mr',
  'ta',
  'te',
  // declared, not shipped
  'kn',
  'ml',
  'gu',
  'pa',
  'or',
  'ur',
  'sa',
  'bho',
  'mai',
] as const

export type LanguageCode = (typeof LANGUAGE_CODES)[number]

/**
 * Bhashini ASR services, verbatim. Grouped so the routing table below reads as
 * a choice between real endpoints rather than a string per language.
 */
export const ASR_SERVICE = {
  /** hi bn mr ur or pa gu sa */
  indoAryan: 'ai4bharat/conformer-multilingual-indo_aryan-gpu--t4',
  /** kn ml ta te */
  dravidian: 'ai4bharat/conformer-multilingual-dravidian-gpu--t4',
  /** ENGLISH ONLY. Not for any Indian language. Not called "IndicWhisper". */
  englishWhisper: 'ai4bharat/whisper-medium-en--gpu--t4',
  /** bhojpuri */
  bhojpuri: 'bhashini/iisc/asr-bho-t4',
  /** maithili */
  maithili: 'bhashini/iisc/asr-mai-t4',
  /**
   * Alternates, kept for failover in Phase 4 rather than as the primary route.
   * iitm indoaryan: gu or hi mr pa bn — iitm misc: bhojpuri, urdu
   */
  iitmIndoAryan: 'bhashini/iitm/asr-indoaryan--gpu--t4',
  iitmMisc: 'bhashini/iitm/asr-misc--gpu--t4',
} as const

/**
 * Services that are not routed per language — one endpoint covers the set.
 * The per-language coverage of the last four is NOT published as a list, so
 * each language below carries an explicit `[CHECK]`-able boolean rather than an
 * assumption. Do not widen one of these without testing that language.
 */
export const SHARED_SERVICE = {
  /** 24 languages. Used for every shipped language's audio prompts. */
  tts: 'Bhashini/IITM/TTS',
  /** Includes bhojpuri, chhattisgarhi, magahi — the fallback when IITM lacks one. */
  ttsIisc: 'Bhashini/IISC/TTS',
  /** Includes bhojpuri, awadhi, magahi, tulu. */
  nmt: 'bhashini/iiith/nmt-all',
  /** Printed text, 22 languages. Note the HYPHEN, not a slash. */
  ocrPrinted: 'bhashini/iiith-bhasha-ocr',
  /** HANDWRITTEN, 8 languages. Note the SLASHES. Which 8 is not published. */
  ocrHandwritten: 'bhashini/iiith/ocr-hw-bhaasha',
  /** 11 languages. Which 11 is not published. */
  ner: 'bhashini/ai4bharat/indic-ner',
  /** 12 languages. Which 12 is not published. */
  audioLangDetect: 'bhashini/iitmandi/audio-lang-detection/gpu',
} as const

/**
 * [CHECK] This ID appears in circulation as a single multilingual conformer
 * endpoint but we have not seen it resolve. It is NOT used for routing. If it
 * turns out to be live it would simplify Phase 4; if it 404s, the per-family
 * indo_aryan / dravidian routing below is already the correct answer and
 * nothing changes.
 */
export const UNVERIFIED_ASR_SERVICE =
  'bhashini/ai4bharat/conformer-multilingual-asr'

export type LanguageStatus = 'shipped' | 'planned'

export type Language = {
  readonly code: LanguageCode
  /** In English, for staff-facing and admin surfaces. */
  readonly englishName: string
  /** In its own script, for the patient-facing picker. Never transliterated. */
  readonly nativeName: string
  /** Unicode script, which determines which webfont must load. */
  readonly script:
    | 'Latin'
    | 'Devanagari'
    | 'Bengali'
    | 'Tamil'
    | 'Telugu'
    | 'Kannada'
    | 'Malayalam'
    | 'Gujarati'
    | 'Gurmukhi'
    | 'Odia'
    | 'Arabic'
  readonly dir: 'ltr' | 'rtl'
  readonly status: LanguageStatus
  /**
   * The state of the pre-rendered prompt audio in public/audio/prompts/<code>/.
   *
   * Two booleans, not one, because they fail differently. `promptsGenerated`
   * is a fact about the filesystem: 8 WAVs exist and passed the fidelity gate
   * in scripts/generate-prompt-audio.mjs, i.e. the voice says what the manifest
   * says. `translationVerified` is a fact about a human: someone who speaks the
   * language has read the strings in content/audio-prompts.json.
   *
   * Generated-but-unverified is the dangerous combination and the one we are
   * actually in for five of six. Fluent synthetic speech LAUNDERS a translation
   * error — a patient who cannot read the screen has no way to tell a good
   * Marathi sentence from a machine-drafted one, because both sound equally
   * confident. So the flag exists to stop us claiming "six languages, fully
   * voiced" when the truth is "six voiced, one verified".
   */
  readonly audio: {
    readonly promptsGenerated: boolean
    readonly translationVerified: boolean
  }
  readonly bhashini: {
    readonly asr: (typeof ASR_SERVICE)[keyof typeof ASR_SERVICE]
    /**
     * Whether this language is confirmed covered by the handwritten OCR model.
     * `false` does not mean unsupported — it means unverified, and the pipeline
     * falls back to printed OCR plus a human-review flag rather than guessing.
     */
    readonly handwrittenOcrConfirmed: boolean
    /** Whether NER coverage has been confirmed for this language. */
    readonly nerConfirmed: boolean
  }
}

/**
 * The registry. Adding a seventh shipped language means editing `status` and
 * adding a strings file — not touching a component.
 */
export const LANGUAGES = {
  hi: {
    code: 'hi',
    englishName: 'Hindi',
    nativeName: 'हिन्दी',
    script: 'Devanagari',
    dir: 'ltr',
    status: 'shipped',
    audio: {
      promptsGenerated: true,
      translationVerified: false,
    },
    bhashini: {
      asr: ASR_SERVICE.indoAryan,
      // [CHECK] Devanagari is almost certainly among the handwritten model's 8
      // scripts, but "almost certainly" is not a test result. Confirm in Phase 3.
      handwrittenOcrConfirmed: false,
      nerConfirmed: false,
    },
  },
  en: {
    code: 'en',
    englishName: 'English',
    nativeName: 'English',
    script: 'Latin',
    dir: 'ltr',
    status: 'shipped',
    audio: {
      promptsGenerated: true,
      translationVerified: true,
    },
    bhashini: {
      // The only language this model may ever be used for.
      asr: ASR_SERVICE.englishWhisper,
      handwrittenOcrConfirmed: false,
      nerConfirmed: false,
    },
  },
  bn: {
    code: 'bn',
    englishName: 'Bengali',
    nativeName: 'বাংলা',
    script: 'Bengali',
    dir: 'ltr',
    status: 'shipped',
    audio: {
      promptsGenerated: true,
      translationVerified: false,
    },
    bhashini: {
      asr: ASR_SERVICE.indoAryan,
      handwrittenOcrConfirmed: false,
      nerConfirmed: false,
    },
  },
  mr: {
    code: 'mr',
    englishName: 'Marathi',
    nativeName: 'मराठी',
    script: 'Devanagari',
    dir: 'ltr',
    status: 'shipped',
    audio: {
      promptsGenerated: true,
      translationVerified: false,
    },
    bhashini: {
      asr: ASR_SERVICE.indoAryan,
      handwrittenOcrConfirmed: false,
      nerConfirmed: false,
    },
  },
  ta: {
    code: 'ta',
    englishName: 'Tamil',
    nativeName: 'தமிழ்',
    script: 'Tamil',
    dir: 'ltr',
    status: 'shipped',
    audio: {
      promptsGenerated: true,
      translationVerified: false,
    },
    bhashini: {
      asr: ASR_SERVICE.dravidian,
      handwrittenOcrConfirmed: false,
      nerConfirmed: false,
    },
  },
  te: {
    code: 'te',
    englishName: 'Telugu',
    nativeName: 'తెలుగు',
    script: 'Telugu',
    dir: 'ltr',
    status: 'shipped',
    audio: {
      promptsGenerated: true,
      translationVerified: false,
    },
    bhashini: {
      asr: ASR_SERVICE.dravidian,
      handwrittenOcrConfirmed: false,
      nerConfirmed: false,
    },
  },

  // ── Declared, not shipped. Routing is correct; strings and QA are not done. ──
  kn: {
    code: 'kn',
    englishName: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    script: 'Kannada',
    dir: 'ltr',
    status: 'planned',
    audio: {
      promptsGenerated: false,
      translationVerified: false,
    },
    bhashini: {
      asr: ASR_SERVICE.dravidian,
      handwrittenOcrConfirmed: false,
      nerConfirmed: false,
    },
  },
  ml: {
    code: 'ml',
    englishName: 'Malayalam',
    nativeName: 'മലയാളം',
    script: 'Malayalam',
    dir: 'ltr',
    status: 'planned',
    audio: {
      promptsGenerated: false,
      translationVerified: false,
    },
    bhashini: {
      asr: ASR_SERVICE.dravidian,
      handwrittenOcrConfirmed: false,
      nerConfirmed: false,
    },
  },
  gu: {
    code: 'gu',
    englishName: 'Gujarati',
    nativeName: 'ગુજરાતી',
    script: 'Gujarati',
    dir: 'ltr',
    status: 'planned',
    audio: {
      promptsGenerated: false,
      translationVerified: false,
    },
    bhashini: {
      asr: ASR_SERVICE.indoAryan,
      handwrittenOcrConfirmed: false,
      nerConfirmed: false,
    },
  },
  pa: {
    code: 'pa',
    englishName: 'Punjabi',
    nativeName: 'ਪੰਜਾਬੀ',
    script: 'Gurmukhi',
    dir: 'ltr',
    status: 'planned',
    audio: {
      promptsGenerated: false,
      translationVerified: false,
    },
    bhashini: {
      asr: ASR_SERVICE.indoAryan,
      handwrittenOcrConfirmed: false,
      nerConfirmed: false,
    },
  },
  or: {
    code: 'or',
    englishName: 'Odia',
    nativeName: 'ଓଡ଼ିଆ',
    script: 'Odia',
    dir: 'ltr',
    status: 'planned',
    audio: {
      promptsGenerated: false,
      translationVerified: false,
    },
    bhashini: {
      asr: ASR_SERVICE.indoAryan,
      handwrittenOcrConfirmed: false,
      nerConfirmed: false,
    },
  },
  ur: {
    code: 'ur',
    englishName: 'Urdu',
    nativeName: 'اردو',
    script: 'Arabic',
    // The one right-to-left language in the registry, and the reason the kiosk
    // layout is built with logical properties from Phase 1 rather than retrofitted.
    dir: 'rtl',
    status: 'planned',
    audio: {
      promptsGenerated: false,
      translationVerified: false,
    },
    bhashini: {
      asr: ASR_SERVICE.indoAryan,
      handwrittenOcrConfirmed: false,
      nerConfirmed: false,
    },
  },
  sa: {
    code: 'sa',
    englishName: 'Sanskrit',
    nativeName: 'संस्कृतम्',
    script: 'Devanagari',
    dir: 'ltr',
    status: 'planned',
    audio: {
      promptsGenerated: false,
      translationVerified: false,
    },
    bhashini: {
      asr: ASR_SERVICE.indoAryan,
      handwrittenOcrConfirmed: false,
      nerConfirmed: false,
    },
  },
  bho: {
    code: 'bho',
    englishName: 'Bhojpuri',
    nativeName: 'भोजपुरी',
    script: 'Devanagari',
    dir: 'ltr',
    status: 'planned',
    audio: {
      promptsGenerated: false,
      translationVerified: false,
    },
    bhashini: {
      asr: ASR_SERVICE.bhojpuri,
      handwrittenOcrConfirmed: false,
      nerConfirmed: false,
    },
  },
  mai: {
    code: 'mai',
    englishName: 'Maithili',
    nativeName: 'मैथिली',
    script: 'Devanagari',
    dir: 'ltr',
    status: 'planned',
    audio: {
      promptsGenerated: false,
      translationVerified: false,
    },
    bhashini: {
      asr: ASR_SERVICE.maithili,
      handwrittenOcrConfirmed: false,
      nerConfirmed: false,
    },
  },
} as const satisfies Record<LanguageCode, Language>

/** The six languages the kiosk actually offers. Derived, never hand-listed. */
export const SHIPPED_LANGUAGES: readonly Language[] = LANGUAGE_CODES.map(
  (code) => LANGUAGES[code],
).filter((language) => language.status === 'shipped')

/**
 * The shipped subset as a TYPE, derived from `status` in the table above.
 *
 * This is what makes `Localized` below a compile-time guarantee: a question or a
 * label that is missing Tamil does not build. Flipping a language to 'shipped'
 * therefore surfaces every string that still needs writing, as type errors.
 */
export type ShippedLanguageCode = {
  [K in LanguageCode]: (typeof LANGUAGES)[K]['status'] extends 'shipped' ? K : never
}[LanguageCode]

export const SHIPPED_LANGUAGE_CODES: readonly ShippedLanguageCode[] = SHIPPED_LANGUAGES.map(
  (language) => language.code as ShippedLanguageCode,
)

/** Text that must exist in every shipped language before it can be shown. */
export type Localized = Readonly<Record<ShippedLanguageCode, string>>

export const localize = (text: Localized, code: LanguageCode): string =>
  isShippedLanguage(code) ? text[code as ShippedLanguageCode] : text[DEFAULT_LANGUAGE as ShippedLanguageCode]

export const DEFAULT_LANGUAGE: LanguageCode = 'hi'

/**
 * The kiosk sits in an Ayush OPD in India; Hindi is a better default than
 * English for a walk-in patient, and the picker is the first screen regardless.
 */
export function isShippedLanguage(value: unknown): value is LanguageCode {
  return (
    typeof value === 'string' &&
    SHIPPED_LANGUAGES.some((language) => language.code === value)
  )
}

/**
 * Narrow an untrusted string (cookie, header, query) to a language we ship.
 * Falls back rather than throwing: a bad locale must never block a patient.
 */
export function resolveLanguage(value: unknown): LanguageCode {
  return isShippedLanguage(value) ? value : DEFAULT_LANGUAGE
}

export function getLanguage(code: LanguageCode): Language {
  return LANGUAGES[code]
}

/** BCP 47 tag for `<html lang>`. Script subtags are unnecessary for these six. */
export function htmlLang(code: LanguageCode): string {
  return code
}

// ── Audio coverage, derived ──────────────────────────────────────────────────

/**
 * Languages with prompt audio on disk. Not the same set as "languages whose
 * audio we trust" — see below.
 */
export const VOICED_LANGUAGES: readonly Language[] = SHIPPED_LANGUAGES.filter(
  (language) => language.audio.promptsGenerated,
)

/**
 * Languages whose spoken prompts a human speaker has actually checked. Today
 * this is English alone, and that is the honest number.
 */
export const VOICE_VERIFIED_LANGUAGES: readonly Language[] =
  VOICED_LANGUAGES.filter((language) => language.audio.translationVerified)

/**
 * True when audio may be played to a patient without a caveat on screen.
 *
 * The kiosk still plays unverified audio — silence is worse for someone who
 * cannot read, and the strings are courtesy copy, not clinical content. What
 * this gates is the CLAIM: an unverified language shows the machine-drafted
 * notice next to the play control, so nobody mistakes fluency for review.
 */
export function isVoiceVerified(code: LanguageCode): boolean {
  return LANGUAGES[code].audio.translationVerified
}

/**
 * The one sentence any surface may use about voice coverage. Centralised
 * because the failure mode is a hand-written "fully voiced in six languages"
 * appearing in a README or a pitch slide and then being true of nothing.
 *
 * Lists, never counts (§2) — the same rule that governs `SHIPPED_LANGUAGES`.
 */
export function voiceCoverageStatement(): string {
  const voiced = VOICED_LANGUAGES.map((language) => language.englishName)
  const verified = VOICE_VERIFIED_LANGUAGES.map((language) => language.englishName)
  const unverified = VOICED_LANGUAGES.filter(
    (language) => !language.audio.translationVerified,
  ).map((language) => language.englishName)

  if (unverified.length === 0) {
    return `Spoken prompts recorded and speaker-verified in ${voiced.join(', ')}.`
  }
  return (
    `Spoken prompts recorded in ${voiced.join(', ')}. ` +
    `Speaker-verified in ${verified.join(', ') || 'none'}; ` +
    `machine-drafted and awaiting review in ${unverified.join(', ')}.`
  )
}
