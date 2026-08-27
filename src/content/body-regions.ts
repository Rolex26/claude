/**
 * The named body regions a patient can point at, in the six languages we ship.
 *
 * `presenting.site` is the ontology's one `bodyMap` question and it carries no options —
 * a body map's answers are regions of a picture, not a list somebody wrote next to the
 * question. This is that list, and it is the answer vocabulary for the question in both
 * the touchable-picture form and the plain-buttons form.
 *
 * ── This list is the fallback AND the accessible name source ─────────────────
 * When the 3D figure ships, it renders these same codes as hit areas: the picture becomes
 * a second way to select from this list, never a second list. Two consequences, both
 * deliberate. A panel with no WebGL still asks the question. And every hit area on the
 * figure has a real name a screen reader can say, because the name came from here rather
 * than from a mesh id like `Torso_02`.
 *
 * ── Laterality is not asked ─────────────────────────────────────────────────
 * There is no `arm.left`. Sidedness matters clinically — but doubling the grid to
 * twenty-six tiles on a waiting-room panel costs the patient more than "which side?"
 * costs the doctor, and that question takes three seconds in the room. What the kiosk is
 * for is the part that does not fit in the room.
 *
 * ── `allOver` is exclusive ──────────────────────────────────────────────────
 * "All over" and "left knee" together is not a finding, it is a patient fighting a
 * checkbox. `exclusive` makes selecting it clear the rest, using the same mechanism the
 * ontology's own "none of these" options use.
 *
 * Codes are stable identifiers stored in `mk_answers.selected_codes`. They are OUR
 * vocabulary and are not claimed to be NAMASTE, SNOMED or ICD terms; the doctor console
 * maps nothing from them. Renaming one would orphan stored answers, so they do not change.
 */

import type { Localized } from '@/lib/i18n/languages'

export type BodyRegion = {
  readonly code: string
  readonly label: Localized
  /** Selecting this clears every other region. */
  readonly exclusive?: boolean
}

/**
 * Annotated rather than `as const satisfies`, because a literal array gives thirteen of
 * these entries a type with no `exclusive` property at all — so `region.exclusive` is a
 * compile error at the one place that has to read it, on the thirteen where the answer is
 * simply "no". The annotation says what the list is: fourteen `BodyRegion`s, one of which
 * happens to set the flag. It costs the literal `code` strings, which nothing consumes.
 */
export const BODY_REGIONS: readonly BodyRegion[] = [
  {
    code: 'head',
    label: {
      en: 'Head',
      hi: 'सिर',
      bn: 'মাথা',
      mr: 'डोके',
      ta: 'தலை',
      te: 'తల',
    },
  },
  {
    code: 'face',
    label: {
      en: 'Face, eyes or mouth',
      hi: 'चेहरा, आँखें या मुँह',
      bn: 'মুখ, চোখ বা মুখগহ্বর',
      mr: 'चेहरा, डोळे किंवा तोंड',
      ta: 'முகம், கண்கள் அல்லது வாய்',
      te: 'ముఖం, కళ్ళు లేదా నోరు',
    },
  },
  {
    code: 'neck',
    label: {
      en: 'Neck or throat',
      hi: 'गर्दन या गला',
      bn: 'ঘাড় বা গলা',
      mr: 'मान किंवा घसा',
      ta: 'கழுத்து அல்லது தொண்டை',
      te: 'మెడ లేదా గొంతు',
    },
  },
  {
    code: 'chest',
    label: {
      en: 'Chest',
      hi: 'छाती',
      bn: 'বুক',
      mr: 'छाती',
      ta: 'மார்பு',
      te: 'ఛాతీ',
    },
  },
  {
    code: 'upper-back',
    label: {
      en: 'Upper back or shoulders',
      hi: 'ऊपरी पीठ या कंधे',
      bn: 'পিঠের উপরের দিক বা কাঁধ',
      mr: 'पाठीचा वरचा भाग किंवा खांदे',
      ta: 'மேல் முதுகு அல்லது தோள்கள்',
      te: 'వెన్ను పైభాగం లేదా భుజాలు',
    },
  },
  {
    code: 'abdomen',
    label: {
      en: 'Stomach or belly',
      hi: 'पेट',
      bn: 'পেট',
      mr: 'पोट',
      ta: 'வயிறு',
      te: 'కడుపు',
    },
  },
  {
    code: 'lower-back',
    label: {
      en: 'Lower back',
      hi: 'कमर',
      bn: 'কোমর',
      mr: 'कंबर',
      ta: 'இடுப்பு முதுகு',
      te: 'నడుము',
    },
  },
  {
    code: 'hip-groin',
    label: {
      en: 'Hip or groin',
      hi: 'कूल्हा या जाँघ का जोड़',
      bn: 'নিতম্ব বা কুঁচকি',
      mr: 'नितंब किंवा जांघेचा सांधा',
      ta: 'இடுப்பு அல்லது அடிவயிற்று மூட்டு',
      te: 'తుంటి లేదా గజ్జ',
    },
  },
  {
    code: 'arm',
    label: {
      en: 'Arm or elbow',
      hi: 'बाँह या कोहनी',
      bn: 'হাত বা কনুই',
      mr: 'हात किंवा कोपर',
      ta: 'கை அல்லது முழங்கை',
      te: 'చేయి లేదా మోచేయి',
    },
  },
  {
    code: 'hand',
    label: {
      en: 'Hand or wrist',
      hi: 'हथेली या कलाई',
      bn: 'হাতের পাতা বা কবজি',
      mr: 'तळहात किंवा मनगट',
      ta: 'கைப்பிடி அல்லது மணிக்கட்டு',
      te: 'చేతి అరచేయి లేదా మణికట్టు',
    },
  },
  {
    code: 'leg',
    label: {
      en: 'Leg or knee',
      hi: 'टाँग या घुटना',
      bn: 'পা বা হাঁটু',
      mr: 'पाय किंवा गुडघा',
      ta: 'கால் அல்லது முழங்கால்',
      te: 'కాలు లేదా మోకాలు',
    },
  },
  {
    code: 'foot',
    label: {
      en: 'Foot or ankle',
      hi: 'पैर या टखना',
      bn: 'পায়ের পাতা বা গোড়ালি',
      mr: 'पावले किंवा घोटा',
      ta: 'பாதம் அல்லது கணுக்கால்',
      te: 'పాదం లేదా చీలమండ',
    },
  },
  {
    code: 'skin',
    label: {
      en: 'Skin, anywhere',
      hi: 'त्वचा, कहीं भी',
      bn: 'ত্বক, যে কোনও জায়গায়',
      mr: 'त्वचा, कुठेही',
      ta: 'தோல், எங்கும்',
      te: 'చర్మం, ఎక్కడైనా',
    },
  },
  {
    code: 'all-over',
    exclusive: true,
    label: {
      en: 'All over my body',
      hi: 'पूरे शरीर में',
      bn: 'সারা শরীরে',
      mr: 'संपूर्ण शरीरात',
      ta: 'உடல் முழுவதும்',
      te: 'శరీరం అంతటా',
    },
  },
]

export const BODY_REGION_CODES: readonly string[] = BODY_REGIONS.map((region) => region.code)
