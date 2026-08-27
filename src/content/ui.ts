/**
 * Every fixed string a patient can read, in the six languages we ship.
 *
 * ── This file, and the `content/` directory at the repo root ─────────────────
 * They are different things and the names are unfortunately similar:
 *
 *   content/            BUILD-TIME data. `audio-prompts.json` is the source a
 *                       script reads to generate WAVs; `namaste-seed.json` is
 *                       imported by the terminology adapter. Neither is a
 *                       component's business.
 *   src/content/        RUNTIME copy. Typed, imported by components, tree-shaken.
 *
 * The spoken prompts in `content/audio-prompts.json` are a SUBSET of the wording
 * here, and where a line exists in both — "I can hear you", the closing thank-you —
 * the two agree word for word. A kiosk whose voice says something slightly different
 * from its screen is a kiosk that sounds broken to anyone using both.
 *
 * ── Why `Localized` and not a JSON bundle per language ───────────────────────
 * `Localized` is `Record<ShippedLanguageCode, string>`, so a missing Tamil string is
 * a type error rather than a blank on a screen in a clinic. That is the whole reason
 * for the shape: the alternative — six JSON files and a runtime lookup — cannot fail
 * at build time, and the way it fails at runtime is by silently falling back to
 * English in front of somebody who does not read English.
 *
 * The cost is that adding a seventh language means every string in this file stops
 * compiling until it is written. That is the intended cost.
 *
 * ── TRANSLATION HONESTY (§2, §12) ───────────────────────────────────────────
 * English is the source. Hindi, Bengali, Marathi, Tamil and Telugu are
 * MACHINE-DRAFTED and have not been read by a native speaker.
 *
 * `TRANSLATION_STATUS` in `features/interview/ontology.ts` is the single source of
 * truth for that claim and is re-exported below rather than restated, so the two
 * cannot drift. The kiosk renders the marker; nobody may describe this as
 * "available in six languages" without the caveat attached.
 *
 * These are courtesy and instruction strings, not clinical content, so a bad
 * translation here causes confusion rather than harm. It is still a real risk, and
 * fluent-sounding wrong wording is worse than obviously wrong wording because
 * nobody questions it.
 *
 * ── What is deliberately NOT here ───────────────────────────────────────────
 * Questions, options, section titles and red-flag notices. Those live in
 * `features/interview/ontology.ts` and `red-flags.ts`, next to the clinical
 * decisions they belong to. A question is a clinical artefact that happens to be a
 * string; splitting it away from its visibility gates and its follow-ups so it could
 * sit in a copy file would be filing it under the wrong thing.
 *
 * Nothing staff-facing is here either. The doctor console and the admin screens are
 * English-only and their strings are inline: they are read by clinicians who share a
 * working language, and translating them would create five more surfaces to keep
 * honest for no patient benefit.
 */

import { localize, type LanguageCode, type Localized } from '@/lib/i18n/languages'
import { TRANSLATION_STATUS } from '@/features/interview/ontology'

export { TRANSLATION_STATUS }

export const UI = {
  /** Controls that appear on more than one screen. */
  common: {
    next: {
      en: 'Next',
      hi: 'आगे',
      bn: 'পরবর্তী',
      mr: 'पुढे',
      ta: 'அடுத்து',
      te: 'తదుపరి',
    },
    back: {
      en: 'Back',
      hi: 'पीछे',
      bn: 'পিছনে',
      mr: 'मागे',
      ta: 'பின்',
      te: 'వెనుకకు',
    },
    skip: {
      en: 'Skip this',
      hi: 'इसे छोड़ें',
      bn: 'এটি এড়িয়ে যান',
      mr: 'हे वगळा',
      ta: 'இதைத் தவிர்',
      te: 'ఇది వదిలివేయండి',
    },
    cancel: {
      en: 'Cancel',
      hi: 'रद्द करें',
      bn: 'বাতিল করুন',
      mr: 'रद्द करा',
      ta: 'ரத்து செய்',
      te: 'రద్దు చేయండి',
    },
    close: {
      en: 'Close',
      hi: 'बंद करें',
      bn: 'বন্ধ করুন',
      mr: 'बंद करा',
      ta: 'மூடு',
      te: 'మూసివేయండి',
    },
    yes: {
      en: 'Yes',
      hi: 'हाँ',
      bn: 'হ্যাঁ',
      mr: 'होय',
      ta: 'ஆம்',
      te: 'అవును',
    },
    no: {
      en: 'No',
      hi: 'नहीं',
      bn: 'না',
      mr: 'नाही',
      ta: 'இல்லை',
      te: 'కాదు',
    },
    saving: {
      en: 'Saving',
      hi: 'सहेजा जा रहा है',
      bn: 'সংরক্ষণ হচ্ছে',
      mr: 'जतन करत आहे',
      ta: 'சேமிக்கிறது',
      te: 'సేవ్ చేస్తోంది',
    },
    saved: {
      en: 'Saved',
      hi: 'सहेजा गया',
      bn: 'সংরক্ষিত হয়েছে',
      mr: 'जतन झाले',
      ta: 'சேமிக்கப்பட்டது',
      te: 'సేవ్ అయింది',
    },
    /**
     * Never "Error". A patient reading "Error 500" learns nothing they can act on;
     * "not saved, try again" tells them the one thing that matters — the answer is
     * not recorded yet.
     */
    saveFailed: {
      en: 'That did not save. Please try again.',
      hi: 'यह सहेजा नहीं गया। कृपया फिर कोशिश करें।',
      bn: 'এটি সংরক্ষণ হয়নি। অনুগ্রহ করে আবার চেষ্টা করুন।',
      mr: 'हे जतन झाले नाही. कृपया पुन्हा प्रयत्न करा.',
      ta: 'இது சேமிக்கப்படவில்லை. மீண்டும் முயற்சி செய்யுங்கள்.',
      te: 'ఇది సేవ్ కాలేదు. దయచేసి మళ్లీ ప్రయత్నించండి.',
    },
    retry: {
      en: 'Try again',
      hi: 'फिर कोशिश करें',
      bn: 'আবার চেষ্টা করুন',
      mr: 'पुन्हा प्रयत्न करा',
      ta: 'மீண்டும் முயற்சி',
      te: 'మళ్లీ ప్రయత్నించండి',
    },
    loading: {
      en: 'Please wait',
      hi: 'कृपया प्रतीक्षा करें',
      bn: 'অনুগ্রহ করে অপেক্ষা করুন',
      mr: 'कृपया थांबा',
      ta: 'தயவுசெய்து காத்திருங்கள்',
      te: 'దయచేసి వేచి ఉండండి',
    },
    /** Word for word the same as the `attendant-help` spoken prompt. */
    helpDesk: {
      en: 'If you would like help, ask the staff at the desk.',
      hi: 'अगर आपको मदद चाहिए, तो डेस्क पर स्टाफ़ से कहें।',
      bn: 'সাহায্য দরকার হলে ডেস্কের কর্মীকে বলুন।',
      mr: 'मदत हवी असल्यास, डेस्कवरील कर्मचाऱ्यांना सांगा.',
      ta: 'உதவி தேவைப்பட்டால், மேசையில் இருக்கும் ஊழியரிடம் கேளுங்கள்.',
      te: 'సహాయం కావాలంటే, డెస్క్ వద్ద ఉన్న సిబ్బందిని అడగండి.',
    },
    required: {
      en: 'Needed',
      hi: 'आवश्यक',
      bn: 'প্রয়োজন',
      mr: 'आवश्यक',
      ta: 'தேவை',
      te: 'అవసరం',
    },
    optional: {
      en: 'You may leave this out',
      hi: 'आप इसे छोड़ सकते हैं',
      bn: 'আপনি এটি বাদ দিতে পারেন',
      mr: 'तुम्ही हे वगळू शकता',
      ta: 'இதை விட்டுவிடலாம்',
      te: 'ఇది వదిలివేయవచ్చు',
    },
    changeLanguage: {
      en: 'Change language',
      hi: 'भाषा बदलें',
      bn: 'ভাষা বদলান',
      mr: 'भाषा बदला',
      ta: 'மொழியை மாற்று',
      te: 'భాషను మార్చండి',
    },
    /**
     * The on-screen keypad's delete key. Spelled out rather than an arrow glyph: a
     * backspace symbol is a convention learned from physical keyboards and not
     * everybody standing at this panel has used one.
     */
    backspace: {
      en: 'Delete',
      hi: 'मिटाएँ',
      bn: 'মুছুন',
      mr: 'पुसा',
      ta: 'நீக்கு',
      te: 'తొలగించు',
    },
    /**
     * The marker rendered next to machine-drafted wording. Short, because it sits
     * beside a control rather than in a paragraph, and honest, because the
     * alternative is presenting unreviewed translation as finished.
     */
    machineDrafted: {
      en: 'Machine translation, not yet checked',
      hi: 'मशीन अनुवाद, अभी जाँचा नहीं गया',
      bn: 'যন্ত্র-অনুবাদ, এখনও যাচাই করা হয়নি',
      mr: 'यंत्र-भाषांतर, अद्याप तपासले नाही',
      ta: 'இயந்திர மொழிபெயர்ப்பு, இன்னும் சரிபார்க்கப்படவில்லை',
      te: 'యంత్ర అనువాదం, ఇంకా తనిఖీ చేయలేదు',
    },
  },

  /** The attract screen. The first thing anybody sees. */
  welcome: {
    title: {
      en: 'Before you see the doctor',
      hi: 'डॉक्टर से मिलने से पहले',
      bn: 'ডাক্তারের সঙ্গে দেখা করার আগে',
      mr: 'डॉक्टरांना भेटण्यापूर्वी',
      ta: 'மருத்துவரைப் பார்ப்பதற்கு முன்',
      te: 'వైద్యుడిని కలవడానికి ముందు',
    },
    /** Word for word the same as the `welcome` spoken prompt. */
    lead: {
      en: 'Welcome. This kiosk will ask you a few questions before you see the doctor.',
      hi: 'नमस्ते। डॉक्टर से मिलने से पहले यह मशीन आपसे कुछ सवाल पूछेगी।',
      bn: 'নমস্কার। ডাক্তারের সঙ্গে দেখা করার আগে এই যন্ত্র আপনাকে কয়েকটি প্রশ্ন করবে।',
      mr: 'नमस्कार। डॉक्टरांना भेटण्यापूर्वी हे यंत्र तुम्हाला काही प्रश्न विचारेल.',
      ta: 'வணக்கம். மருத்துவரைப் பார்ப்பதற்கு முன், இந்த கருவி உங்களிடம் சில கேள்விகளைக் கேட்கும்.',
      te: 'నమస్కారం. వైద్యుడిని కలవడానికి ముందు ఈ యంత్రం మిమ్మల్ని కొన్ని ప్రశ్నలు అడుగుతుంది.',
    },
    /**
     * §1's governing principle, said to the patient in their own language, on the
     * first screen. Not in a footer, not in the privacy notice — here, because a
     * machine that asks about your symptoms will be read as a machine that is
     * working out what is wrong with you unless it says otherwise.
     */
    notDiagnosis: {
      en: 'This machine does not decide what is wrong. It only writes down what you say, for your doctor to read.',
      hi: 'यह मशीन यह तय नहीं करती कि आपको क्या हुआ है। यह सिर्फ़ आपकी बात लिखती है, जिसे आपके डॉक्टर पढ़ेंगे।',
      bn: 'এই যন্ত্র কী হয়েছে তা ঠিক করে না। এটি কেবল আপনার কথা লিখে রাখে, যা আপনার ডাক্তার পড়বেন।',
      mr: 'हे यंत्र काय झाले आहे हे ठरवत नाही. ते फक्त तुमचे बोलणे लिहून ठेवते, जे तुमचे डॉक्टर वाचतील.',
      ta: 'என்ன பிரச்சினை என்பதை இந்த கருவி தீர்மானிக்காது. நீங்கள் சொல்வதை மட்டும் எழுதி வைக்கும், அதை உங்கள் மருத்துவர் படிப்பார்.',
      te: 'ఏమి సమస్య అని ఈ యంత్రం నిర్ణయించదు. మీరు చెప్పేది మాత్రమే రాసి ఉంచుతుంది, దానిని మీ వైద్యుడు చదువుతారు.',
    },
    begin: {
      en: 'Begin',
      hi: 'शुरू करें',
      bn: 'শুরু করুন',
      mr: 'सुरू करा',
      ta: 'தொடங்கு',
      te: 'ప్రారంభించండి',
    },
    resume: {
      en: 'I already have a code',
      hi: 'मेरे पास पहले से कोड है',
      bn: 'আমার কাছে আগেই কোড আছে',
      mr: 'माझ्याकडे आधीच कोड आहे',
      ta: 'என்னிடம் ஏற்கனவே குறியீடு உள்ளது',
      te: 'నా వద్ద ఇప్పటికే కోడ్ ఉంది',
    },
    /** The escape hatch, on the first screen. A kiosk that cannot be refused is a queue. */
    orSeeTheDesk: {
      en: 'You do not have to use this. You can go straight to the desk instead.',
      hi: 'इसका उपयोग करना ज़रूरी नहीं है। आप सीधे डेस्क पर भी जा सकते हैं।',
      bn: 'এটি ব্যবহার করা বাধ্যতামূলক নয়। আপনি সরাসরি ডেস্কেও যেতে পারেন।',
      mr: 'हे वापरणे बंधनकारक नाही. तुम्ही थेट डेस्कवरही जाऊ शकता.',
      ta: 'இதைப் பயன்படுத்த வேண்டிய கட்டாயம் இல்லை. நேராக மேசைக்கும் செல்லலாம்.',
      te: 'ఇది ఉపయోగించాల్సిన అవసరం లేదు. నేరుగా డెస్క్‌కు కూడా వెళ్లవచ్చు.',
    },
  },

  /** The language picker. */
  language: {
    title: {
      en: 'Choose your language',
      hi: 'अपनी भाषा चुनें',
      bn: 'আপনার ভাষা বেছে নিন',
      mr: 'तुमची भाषा निवडा',
      ta: 'உங்கள் மொழியைத் தேர்ந்தெடுங்கள்',
      te: 'మీ భాషను ఎంచుకోండి',
    },
    lead: {
      en: 'Touch the language you would like to use.',
      hi: 'जिस भाषा में आप बात करना चाहते हैं, उसे छुएँ।',
      bn: 'যে ভাষায় আপনি কথা বলতে চান, সেটি স্পর্শ করুন।',
      mr: 'तुम्हाला जी भाषा वापरायची आहे तिला स्पर्श करा.',
      ta: 'நீங்கள் பயன்படுத்த விரும்பும் மொழியைத் தொடுங்கள்.',
      te: 'మీరు ఉపయోగించాలనుకున్న భాషను తాకండి.',
    },
    /** Word for word the same as the `language-confirm` spoken prompt. */
    confirmed: {
      en: 'Good. We will continue in this language.',
      hi: 'ठीक है। हम इसी भाषा में आगे बढ़ेंगे।',
      bn: 'ঠিক আছে। আমরা এই ভাষাতেই এগিয়ে যাব।',
      mr: 'ठीक आहे। आपण याच भाषेत पुढे जाऊ.',
      ta: 'சரி. இதே மொழியில் தொடர்வோம்.',
      te: 'సరే. ఇదే భాషలో కొనసాగుతాము.',
    },
    /**
     * Shown under the list, and it names the languages rather than counting them
     * (§2). The count would be a claim nobody on the screen can check; the list is
     * checkable by looking up.
     */
    othersAtDesk: {
      en: 'If your language is not here, please ask at the desk.',
      hi: 'अगर आपकी भाषा यहाँ नहीं है, तो कृपया डेस्क पर पूछें।',
      bn: 'আপনার ভাষা এখানে না থাকলে ডেস্কে জিজ্ঞাসা করুন।',
      mr: 'तुमची भाषा येथे नसेल, तर कृपया डेस्कवर विचारा.',
      ta: 'உங்கள் மொழி இங்கு இல்லை என்றால், மேசையில் கேளுங்கள்.',
      te: 'మీ భాష ఇక్కడ లేకపోతే, డెస్క్ వద్ద అడగండి.',
    },
  },

  /** Resuming an interview from the printed slip. */
  resume: {
    title: {
      en: 'Enter your code',
      hi: 'अपना कोड डालें',
      bn: 'আপনার কোড লিখুন',
      mr: 'तुमचा कोड टाका',
      ta: 'உங்கள் குறியீட்டை உள்ளிடுங்கள்',
      te: 'మీ కోడ్‌ను నమోదు చేయండి',
    },
    lead: {
      en: 'The code is on the slip you were given.',
      hi: 'कोड आपको दी गई पर्ची पर लिखा है।',
      bn: 'কোডটি আপনাকে দেওয়া কাগজে লেখা আছে।',
      mr: 'कोड तुम्हाला दिलेल्या चिठ्ठीवर लिहिला आहे.',
      ta: 'உங்களுக்குக் கொடுக்கப்பட்ட சீட்டில் குறியீடு உள்ளது.',
      te: 'మీకు ఇచ్చిన స్లిప్‌పై కోడ్ ఉంది.',
    },
    codeLabel: {
      en: 'Your code',
      hi: 'आपका कोड',
      bn: 'আপনার কোড',
      mr: 'तुमचा कोड',
      ta: 'உங்கள் குறியீடு',
      te: 'మీ కోడ్',
    },
    notFound: {
      en: 'We could not find that code. Please check it, or ask at the desk.',
      hi: 'हमें वह कोड नहीं मिला। कृपया जाँच लें, या डेस्क पर पूछें।',
      bn: 'আমরা সেই কোড খুঁজে পাইনি। অনুগ্রহ করে দেখে নিন, বা ডেস্কে জিজ্ঞাসা করুন।',
      mr: 'आम्हाला तो कोड सापडला नाही. कृपया तपासा, किंवा डेस्कवर विचारा.',
      ta: 'அந்தக் குறியீடு கிடைக்கவில்லை. சரிபார்க்கவும், அல்லது மேசையில் கேளுங்கள்.',
      te: 'ఆ కోడ్ కనబడలేదు. దయచేసి సరిచూసుకోండి, లేదా డెస్క్ వద్ద అడగండి.',
    },
    /**
     * What an erased record says. Deliberately not "no such code" — a patient who
     * asked for their record to be deleted and then sees "not found" would think the
     * kiosk was broken and go and queue at the desk to fix it.
     */
    erased: {
      en: 'This record was deleted at your request. Nothing of it is left here.',
      hi: 'यह रिकॉर्ड आपके कहने पर मिटा दिया गया था। इसका कुछ भी यहाँ नहीं बचा है।',
      bn: 'আপনার অনুরোধে এই নথি মুছে ফেলা হয়েছে। এর কিছুই এখানে নেই।',
      mr: 'तुमच्या विनंतीवरून ही नोंद मिटवली गेली. त्याचे काहीही येथे शिल्लक नाही.',
      ta: 'உங்கள் கோரிக்கையின்படி இந்தப் பதிவு அழிக்கப்பட்டது. அதில் எதுவும் இங்கு இல்லை.',
      te: 'మీ అభ్యర్థనపై ఈ రికార్డు తొలగించబడింది. దానిలో ఏదీ ఇక్కడ లేదు.',
    },
  },

  /**
   * Consent. Every string here is phrased so that declining is a normal thing to
   * do, because §8 makes every one of these scopes optional and a screen that
   * shames a patient for saying no is a screen that collects consent it did not get.
   */
  consent: {
    title: {
      en: 'You decide what you share',
      hi: 'आप तय करते हैं कि आप क्या बताएँगे',
      bn: 'আপনি ঠিক করবেন কী জানাবেন',
      mr: 'तुम्ही काय सांगायचे हे तुम्ही ठरवा',
      ta: 'நீங்கள் என்ன பகிர்வது என்பதை நீங்களே முடிவு செய்யுங்கள்',
      te: 'మీరు ఏమి పంచుకుంటారో మీరే నిర్ణయించుకోండి',
    },
    /** Word for word the same as the `consent-intro` spoken prompt. */
    lead: {
      en: 'Before we begin, you decide what you share. You can skip any question.',
      hi: 'शुरू करने से पहले, आप तय करते हैं कि आप क्या बताएँगे। आप कोई भी सवाल छोड़ सकते हैं।',
      bn: 'শুরু করার আগে, আপনি ঠিক করবেন কী জানাবেন। আপনি যে কোনো প্রশ্ন এড়িয়ে যেতে পারেন।',
      mr: 'सुरू करण्यापूर्वी, तुम्ही काय सांगायचे हे तुम्ही ठरवा. तुम्ही कोणताही प्रश्न वगळू शकता.',
      ta: 'தொடங்குவதற்கு முன், நீங்கள் என்ன பகிர்வது என்பதை நீங்களே முடிவு செய்யுங்கள். எந்தக் கேள்வியையும் தவிர்க்கலாம்.',
      te: 'ప్రారంభించే ముందు, మీరు ఏమి పంచుకుంటారో మీరే నిర్ణయించుకోండి. ఏ ప్రశ్ననైనా వదిలివేయవచ్చు.',
    },
    allOff: {
      en: 'Everything below is off. Turn on only what you want to.',
      hi: 'नीचे सब कुछ बंद है। सिर्फ़ वही चालू करें जो आप चाहते हैं।',
      bn: 'নিচের সব বন্ধ আছে। আপনি যা চান শুধু সেটাই চালু করুন।',
      mr: 'खालील सर्व बंद आहे. तुम्हाला हवे तेवढेच सुरू करा.',
      ta: 'கீழே உள்ள அனைத்தும் அணைக்கப்பட்டுள்ளது. நீங்கள் விரும்புவதை மட்டும் இயக்குங்கள்.',
      te: 'కింద ఉన్నవన్నీ ఆఫ్‌లో ఉన్నాయి. మీకు కావలసినవి మాత్రమే ఆన్ చేయండి.',
    },
    /**
     * The sentence that makes the whole screen honest. If declining changed whether
     * you are seen, none of the toggles would be consent.
     */
    noPenalty: {
      en: 'The doctor will see you either way. Saying no to any of these changes nothing about your care.',
      hi: 'डॉक्टर आपको किसी भी हाल में देखेंगे। इनमें से किसी को मना करने से आपके इलाज पर कोई असर नहीं पड़ेगा।',
      bn: 'ডাক্তার যে কোনো ভাবেই আপনাকে দেখবেন। এগুলির কোনোটিতে না বললে আপনার চিকিৎসায় কিছু বদলাবে না।',
      mr: 'डॉक्टर तुम्हाला कोणत्याही परिस्थितीत पाहतील. यांपैकी कशालाही नकार दिल्याने तुमच्या उपचारात काहीही बदलणार नाही.',
      ta: 'எப்படியிருந்தாலும் மருத்துவர் உங்களைப் பார்ப்பார். இவற்றில் எதற்கும் இல்லை என்று சொல்வதால் உங்கள் சிகிச்சையில் எதுவும் மாறாது.',
      te: 'ఎలాగైనా వైద్యుడు మిమ్మల్ని చూస్తారు. వీటిలో ఏదైనా వద్దు అన్నందుకు మీ చికిత్సలో ఏమీ మారదు.',
    },
    voiceInput: {
      en: 'Let me answer by speaking',
      hi: 'मुझे बोलकर जवाब देने दें',
      bn: 'আমাকে বলে উত্তর দিতে দিন',
      mr: 'मला बोलून उत्तर देऊ द्या',
      ta: 'பேசி பதில் சொல்ல அனுமதிக்கவும்',
      te: 'మాట్లాడి సమాధానం చెప్పడానికి అనుమతించండి',
    },
    voiceInputWhy: {
      en: 'The microphone turns on only while you hold the speak button.',
      hi: 'माइक सिर्फ़ तब चालू होता है जब आप बोलने का बटन दबाकर रखते हैं।',
      bn: 'আপনি বলার বোতাম চেপে ধরে রাখলেই মাইক চালু হয়।',
      mr: 'तुम्ही बोलण्याचे बटण दाबून धरल्यावरच माइक सुरू होतो.',
      ta: 'பேசும் பொத்தானை அழுத்திப் பிடித்திருக்கும் போது மட்டுமே ஒலிவாங்கி இயங்கும்.',
      te: 'మాట్లాడే బటన్‌ను నొక్కి పట్టుకున్నప్పుడే మైక్ ఆన్ అవుతుంది.',
    },
    audioRetention: {
      en: 'Keep the recording for the doctor to hear',
      hi: 'रिकॉर्डिंग डॉक्टर के सुनने के लिए रखें',
      bn: 'ডাক্তার শোনার জন্য রেকর্ডিং রাখুন',
      mr: 'डॉक्टरांना ऐकण्यासाठी रेकॉर्डिंग ठेवा',
      ta: 'மருத்துவர் கேட்பதற்காக ஒலிப்பதிவை வைத்திருங்கள்',
      te: 'వైద్యుడు వినడానికి రికార్డింగ్‌ను ఉంచండి',
    },
    audioRetentionWhy: {
      en: 'If you say no, the words are still written down — only the sound is thrown away.',
      hi: 'अगर आप मना करते हैं, तो शब्द फिर भी लिखे जाएँगे — सिर्फ़ आवाज़ मिटा दी जाएगी।',
      bn: 'আপনি না বললেও কথাগুলি লেখা থাকবে — শুধু শব্দটি মুছে ফেলা হবে।',
      mr: 'तुम्ही नकार दिल्यास शब्द तरीही लिहिले जातील — फक्त आवाज मिटवला जाईल.',
      ta: 'இல்லை என்று சொன்னாலும் வார்த்தைகள் எழுதப்படும் — ஒலி மட்டும் அழிக்கப்படும்.',
      te: 'వద్దు అన్నా మాటలు రాయబడతాయి — ధ్వని మాత్రమే తొలగించబడుతుంది.',
    },
    documentUpload: {
      en: 'Let me add photos of old reports',
      hi: 'मुझे पुरानी रिपोर्ट की फ़ोटो जोड़ने दें',
      bn: 'পুরনো রিপোর্টের ছবি যোগ করতে দিন',
      mr: 'मला जुन्या अहवालांचे फोटो जोडू द्या',
      ta: 'பழைய அறிக்கைகளின் படங்களைச் சேர்க்க அனுமதிக்கவும்',
      te: 'పాత రిపోర్టుల ఫోటోలు జోడించడానికి అనుమతించండి',
    },
    documentUploadWhy: {
      en: 'Photos stay in this hospital and are shown only to your doctor.',
      hi: 'फ़ोटो इसी अस्पताल में रहती हैं और सिर्फ़ आपके डॉक्टर को दिखाई जाती हैं।',
      bn: 'ছবি এই হাসপাতালেই থাকে এবং কেবল আপনার ডাক্তারকে দেখানো হয়।',
      mr: 'फोटो या रुग्णालयातच राहतात आणि फक्त तुमच्या डॉक्टरांना दाखवले जातात.',
      ta: 'படங்கள் இந்த மருத்துவமனையிலேயே இருக்கும், உங்கள் மருத்துவருக்கு மட்டுமே காட்டப்படும்.',
      te: 'ఫోటోలు ఈ ఆసుపత్రిలోనే ఉంటాయి, మీ వైద్యుడికి మాత్రమే చూపబడతాయి.',
    },
    abhaLinkage: {
      en: 'Link my ABHA address',
      hi: 'मेरा ABHA पता जोड़ें',
      bn: 'আমার ABHA ঠিকানা যুক্ত করুন',
      mr: 'माझा ABHA पत्ता जोडा',
      ta: 'எனது ABHA முகவரியை இணைக்கவும்',
      te: 'నా ABHA చిరునామాను లింక్ చేయండి',
    },
    abhaLinkageWhy: {
      en: 'We never ask for your Aadhaar number and never store one.',
      hi: 'हम आपका आधार नंबर कभी नहीं पूछते और कभी नहीं रखते।',
      bn: 'আমরা কখনও আপনার আধার নম্বর চাই না এবং কখনও রাখি না।',
      mr: 'आम्ही तुमचा आधार क्रमांक कधीही विचारत नाही आणि कधीही ठेवत नाही.',
      ta: 'உங்கள் ஆதார் எண்ணை நாங்கள் ஒருபோதும் கேட்பதில்லை, சேமிப்பதில்லை.',
      te: 'మీ ఆధార్ నంబర్‌ను మేము ఎప్పుడూ అడగము, ఎప్పుడూ నిల్వ చేయము.',
    },
    aiSummary: {
      en: 'Let the computer draft a summary for the doctor',
      hi: 'कंप्यूटर को डॉक्टर के लिए सारांश तैयार करने दें',
      bn: 'ডাক্তারের জন্য কম্পিউটারকে সারসংক্ষেপ তৈরি করতে দিন',
      mr: 'डॉक्टरांसाठी संगणकाला सारांश तयार करू द्या',
      ta: 'மருத்துவருக்காக கணினி சுருக்கம் தயாரிக்க அனுமதிக்கவும்',
      te: 'వైద్యుని కోసం కంప్యూటర్ సారాంశం రాయడానికి అనుమతించండి',
    },
    /**
     * The one sentence that must appear next to the AI toggle. A patient who thinks
     * the computer is writing their diagnosis is consenting to something that is not
     * happening, which is not consent.
     */
    aiSummaryWhy: {
      en: 'The doctor reads your own answers as well, and corrects anything the computer got wrong.',
      hi: 'डॉक्टर आपके अपने जवाब भी पढ़ते हैं, और कंप्यूटर की कोई भी गलती सुधारते हैं।',
      bn: 'ডাক্তার আপনার নিজের উত্তরও পড়েন, এবং কম্পিউটারের কোনো ভুল থাকলে সংশোধন করেন।',
      mr: 'डॉक्टर तुमची स्वतःची उत्तरेही वाचतात, आणि संगणकाची चूक असल्यास ती दुरुस्त करतात.',
      ta: 'மருத்துவர் உங்கள் சொந்த பதில்களையும் படிப்பார், கணினி தவறாகச் சொன்னதைத் திருத்துவார்.',
      te: 'వైద్యుడు మీ స్వంత సమాధానాలను కూడా చదువుతారు, కంప్యూటర్ తప్పు చేసినది సరిదిద్దుతారు.',
    },
    withdrawAnytime: {
      en: 'You can change any of these later, or ask for everything to be deleted.',
      hi: 'आप इनमें से कुछ भी बाद में बदल सकते हैं, या सब कुछ मिटाने के लिए कह सकते हैं।',
      bn: 'আপনি পরে এগুলির যে কোনোটি বদলাতে পারেন, বা সবকিছু মুছে ফেলতে বলতে পারেন।',
      mr: 'तुम्ही यांपैकी काहीही नंतर बदलू शकता, किंवा सर्व काही मिटवण्यास सांगू शकता.',
      ta: 'இவற்றில் எதையும் பிறகு மாற்றலாம், அல்லது எல்லாவற்றையும் அழிக்கக் கேட்கலாம்.',
      te: 'వీటిలో ఏదైనా తర్వాత మార్చవచ్చు, లేదా అన్నీ తొలగించమని అడగవచ్చు.',
    },
    readNotice: {
      en: 'Read what happens to your information',
      hi: 'पढ़ें कि आपकी जानकारी का क्या होता है',
      bn: 'আপনার তথ্যের কী হয় তা পড়ুন',
      mr: 'तुमच्या माहितीचे काय होते ते वाचा',
      ta: 'உங்கள் தகவலுக்கு என்ன நடக்கிறது என்பதைப் படியுங்கள்',
      te: 'మీ సమాచారానికి ఏమి జరుగుతుందో చదవండి',
    },
    /**
     * Shown on a switch that depends on another one, followed by the parent's own label.
     * A prefix plus a label rather than a written-out sentence per scope, so the reason
     * cannot fall out of step with the label it names.
     */
    needsFirst: {
      en: 'Turn this on first:',
      hi: 'पहले यह चालू करें:',
      bn: 'আগে এটি চালু করুন:',
      mr: 'आधी हे चालू करा:',
      ta: 'முதலில் இதை இயக்குங்கள்:',
      te: 'ముందు ఇది ఆన్ చేయండి:',
    },
    /**
     * Rendered when the server reports `fullyOnPremise: false` — some configured adapter
     * sends data outside the hospital. The patient is told before they decide, not in a
     * footnote afterwards, and a demo cannot claim on-premise processing while wired to a
     * cloud service.
     */
    leavesPremises: {
      en: 'On this machine, some of this is sent to a service outside the hospital.',
      hi: 'इस मशीन पर, इसमें से कुछ अस्पताल के बाहर की सेवा को भेजा जाता है।',
      bn: 'এই যন্ত্রে, এর কিছু অংশ হাসপাতালের বাইরের একটি পরিষেবায় পাঠানো হয়।',
      mr: 'या यंत्रावर, यातील काही भाग रुग्णालयाबाहेरील सेवेकडे पाठवला जातो.',
      ta: 'இந்தக் கருவியில், இதில் சில மருத்துவமனைக்கு வெளியே உள்ள சேவைக்கு அனுப்பப்படுகிறது.',
      te: 'ఈ యంత్రంలో, ఇందులో కొంత ఆసుపత్రి వెలుపలి సేవకు పంపబడుతుంది.',
    },
    /** Rendered when the server reports `fullyOnPremise: true`. */
    staysHere: {
      en: 'On this machine, everything stays inside the hospital.',
      hi: 'इस मशीन पर, सब कुछ अस्पताल के अंदर ही रहता है।',
      bn: 'এই যন্ত্রে, সবকিছু হাসপাতালের ভিতরেই থাকে।',
      mr: 'या यंत्रावर, सर्व काही रुग्णालयाच्या आतच राहते.',
      ta: 'இந்தக் கருவியில், அனைத்தும் மருத்துவமனைக்கு உள்ளேயே இருக்கும்.',
      te: 'ఈ యంత్రంలో, అన్నీ ఆసుపత్రి లోపలే ఉంటాయి.',
    },
    continue: {
      en: 'Continue',
      hi: 'आगे बढ़ें',
      bn: 'এগিয়ে যান',
      mr: 'पुढे जा',
      ta: 'தொடரவும்',
      te: 'కొనసాగించండి',
    },
  },

  /** Name, age, sex, phone. */
  identity: {
    title: {
      en: 'A few details about you',
      hi: 'आपके बारे में कुछ जानकारी',
      bn: 'আপনার সম্পর্কে কয়েকটি তথ্য',
      mr: 'तुमच्याबद्दल थोडी माहिती',
      ta: 'உங்களைப் பற்றி சில விவரங்கள்',
      te: 'మీ గురించి కొన్ని వివరాలు',
    },
    lead: {
      en: 'This is so the doctor knows whose answers these are.',
      hi: 'यह इसलिए, ताकि डॉक्टर जान सकें कि ये जवाब किसके हैं।',
      bn: 'এটি যাতে ডাক্তার জানতে পারেন এই উত্তরগুলি কার।',
      mr: 'हे यासाठी, की डॉक्टरांना कळावे ही उत्तरे कोणाची आहेत.',
      ta: 'இந்தப் பதில்கள் யாருடையது என்று மருத்துவர் அறிவதற்காக.',
      te: 'ఈ సమాధానాలు ఎవరివో వైద్యుడు తెలుసుకోవడానికి.',
    },
    name: {
      en: 'Your name',
      hi: 'आपका नाम',
      bn: 'আপনার নাম',
      mr: 'तुमचे नाव',
      ta: 'உங்கள் பெயர்',
      te: 'మీ పేరు',
    },
    ageYears: {
      en: 'Your age in years',
      hi: 'आपकी उम्र, सालों में',
      bn: 'আপনার বয়স, বছরে',
      mr: 'तुमचे वय, वर्षांत',
      ta: 'உங்கள் வயது, ஆண்டுகளில்',
      te: 'మీ వయస్సు, సంవత్సరాలలో',
    },
    /**
     * "Sex" rather than "gender", because two questions in the ontology gate on
     * it clinically. The undisclosed option is a real answer, not a blank.
     */
    sex: {
      en: 'Sex',
      hi: 'लिंग',
      bn: 'লিঙ্গ',
      mr: 'लिंग',
      ta: 'பாலினம்',
      te: 'లింగం',
    },
    sexFemale: {
      en: 'Female',
      hi: 'महिला',
      bn: 'মহিলা',
      mr: 'स्त्री',
      ta: 'பெண்',
      te: 'స్త్రీ',
    },
    sexMale: {
      en: 'Male',
      hi: 'पुरुष',
      bn: 'পুরুষ',
      mr: 'पुरुष',
      ta: 'ஆண்',
      te: 'పురుషుడు',
    },
    sexOther: {
      en: 'Another answer',
      hi: 'अन्य',
      bn: 'অন্য',
      mr: 'इतर',
      ta: 'வேறு',
      te: 'ఇతర',
    },
    sexUndisclosed: {
      en: 'I would rather not say',
      hi: 'मैं नहीं बताना चाहता/चाहती',
      bn: 'আমি বলতে চাই না',
      mr: 'मला सांगायचे नाही',
      ta: 'சொல்ல விரும்பவில்லை',
      te: 'చెప్పడం ఇష్టం లేదు',
    },
    phone: {
      en: 'Phone number',
      hi: 'फ़ोन नंबर',
      bn: 'ফোন নম্বর',
      mr: 'फोन क्रमांक',
      ta: 'தொலைபேசி எண்',
      te: 'ఫోన్ నంబర్',
    },
    phoneWhy: {
      en: 'Only so the hospital can reach you. You may leave it out.',
      hi: 'सिर्फ़ इसलिए कि अस्पताल आपसे संपर्क कर सके। आप इसे छोड़ सकते हैं।',
      bn: 'শুধু যাতে হাসপাতাল আপনার সঙ্গে যোগাযোগ করতে পারে। আপনি এটি বাদ দিতে পারেন।',
      mr: 'फक्त यासाठी की रुग्णालय तुमच्याशी संपर्क करू शकेल. तुम्ही हे वगळू शकता.',
      ta: 'மருத்துவமனை உங்களைத் தொடர்பு கொள்வதற்கு மட்டுமே. இதை விட்டுவிடலாம்.',
      te: 'ఆసుపత్రి మిమ్మల్ని సంప్రదించడానికి మాత్రమే. ఇది వదిలివేయవచ్చు.',
    },
    abhaAddress: {
      en: 'ABHA address',
      hi: 'ABHA पता',
      bn: 'ABHA ঠিকানা',
      mr: 'ABHA पत्ता',
      ta: 'ABHA முகவரி',
      te: 'ABHA చిరునామా',
    },
    /** The button that asks ABDM to send a one-time code. */
    abhaSendOtp: {
      en: 'Send me a code',
      hi: 'मुझे कोड भेजें',
      bn: 'আমাকে একটি কোড পাঠান',
      mr: 'मला कोड पाठवा',
      ta: 'எனக்கு ஒரு குறியீட்டை அனுப்புங்கள்',
      te: 'నాకు ఒక కోడ్ పంపండి',
    },
    abhaOtpSent: {
      en: 'We sent a code to the number registered with that ABHA address.',
      hi: 'हमने उस ABHA पते से जुड़े नंबर पर एक कोड भेजा है।',
      bn: 'সেই ABHA ঠিকানার সঙ্গে নিবন্ধিত নম্বরে আমরা একটি কোড পাঠিয়েছি।',
      mr: 'त्या ABHA पत्त्याशी नोंदणीकृत क्रमांकावर आम्ही एक कोड पाठवला आहे.',
      ta: 'அந்த ABHA முகவரியுடன் பதிவு செய்யப்பட்ட எண்ணுக்கு ஒரு குறியீட்டை அனுப்பியுள்ளோம்.',
      te: 'ఆ ABHA చిరునామాతో నమోదైన నంబర్‌కు ఒక కోడ్ పంపాము.',
    },
    /** The button that submits the code the patient typed. */
    abhaVerifyOtp: {
      en: 'Check this code',
      hi: 'यह कोड जाँचें',
      bn: 'এই কোড যাচাই করুন',
      mr: 'हा कोड तपासा',
      ta: 'இந்தக் குறியீட்டைச் சரிபார்க்கவும்',
      te: 'ఈ కోడ్‌ను తనిఖీ చేయండి',
    },
    /**
     * Shown when the address could not be linked. Deliberately one sentence for every
     * cause — a wrong address, a rate limit, an ABDM outage — because they mean the same
     * thing to the patient and the intake carries on without the linkage either way.
     */
    abhaFailed: {
      en: 'We could not link that ABHA address. You can carry on without it.',
      hi: 'हम वह ABHA पता नहीं जोड़ सके। आप इसके बिना आगे बढ़ सकते हैं।',
      bn: 'আমরা সেই ABHA ঠিকানা যুক্ত করতে পারিনি। আপনি এটি ছাড়াই এগিয়ে যেতে পারেন।',
      mr: 'आम्ही तो ABHA पत्ता जोडू शकलो नाही. तुम्ही त्याशिवाय पुढे जाऊ शकता.',
      ta: 'அந்த ABHA முகவரியை இணைக்க முடியவில்லை. அது இல்லாமல் தொடரலாம்.',
      te: 'ఆ ABHA చిరునామాను లింక్ చేయలేకపోయాము. అది లేకుండా కొనసాగవచ్చు.',
    },
    abhaOtpLabel: {
      en: 'The code from your phone',
      hi: 'आपके फ़ोन पर आया कोड',
      bn: 'আপনার ফোনে আসা কোড',
      mr: 'तुमच्या फोनवर आलेला कोड',
      ta: 'உங்கள் தொலைபேசியில் வந்த குறியீடு',
      te: 'మీ ఫోన్‌కు వచ్చిన కోడ్',
    },
    abhaVerified: {
      en: 'Your ABHA address is linked.',
      hi: 'आपका ABHA पता जुड़ गया है।',
      bn: 'আপনার ABHA ঠিকানা যুক্ত হয়েছে।',
      mr: 'तुमचा ABHA पत्ता जोडला गेला आहे.',
      ta: 'உங்கள் ABHA முகவரி இணைக்கப்பட்டது.',
      te: 'మీ ABHA చిరునామా లింక్ చేయబడింది.',
    },
  },

  /** The interview itself. */
  interview: {
    /** Word for word the same as the `question-intro` spoken prompt. */
    intro: {
      en: 'Please answer in your own words. Take as long as you need.',
      hi: 'अपने शब्दों में जवाब दें। जितना समय चाहिए, लें।',
      bn: 'নিজের কথায় উত্তর দিন। যত সময় দরকার, নিন।',
      mr: 'तुमच्या शब्दांत उत्तर द्या. जितका वेळ हवा तितका घ्या.',
      ta: 'உங்கள் சொந்த வார்த்தைகளில் பதில் சொல்லுங்கள். தேவையான நேரம் எடுத்துக்கொள்ளுங்கள்.',
      te: 'మీ సొంత మాటలలో సమాధానం చెప్పండి. కావలసినంత సమయం తీసుకోండి.',
    },
    chooseOne: {
      en: 'Choose one',
      hi: 'एक चुनें',
      bn: 'একটি বেছে নিন',
      mr: 'एक निवडा',
      ta: 'ஒன்றைத் தேர்ந்தெடுங்கள்',
      te: 'ఒకటి ఎంచుకోండి',
    },
    chooseAny: {
      en: 'Choose as many as apply',
      hi: 'जितने लागू हों, उतने चुनें',
      bn: 'যতগুলি প্রযোজ্য, বেছে নিন',
      mr: 'जितके लागू असतील तितके निवडा',
      ta: 'பொருந்தும் அனைத்தையும் தேர்ந்தெடுங்கள்',
      te: 'వర్తించే అన్నీ ఎంచుకోండి',
    },
    typeHere: {
      en: 'Type your answer',
      hi: 'अपना जवाब लिखें',
      bn: 'আপনার উত্তর লিখুন',
      mr: 'तुमचे उत्तर लिहा',
      ta: 'உங்கள் பதிலை எழுதுங்கள்',
      te: 'మీ సమాధానం రాయండి',
    },
    /**
     * Tap, not hold.
     *
     * A press-and-hold gesture is familiar from messaging apps, and it is wrong here: the
     * answers this kiosk wants are ninety seconds of somebody describing a pain, and a
     * finger that slips off a wall panel at second forty ends the recording. Tap-to-start
     * and tap-to-stop is also a plain button, which means it works from a keyboard and
     * from a switch device without a second interaction model bolted on.
     */
    speak: {
      en: 'Tap to speak',
      hi: 'बोलने के लिए छुएँ',
      bn: 'বলতে স্পর্শ করুন',
      mr: 'बोलण्यासाठी स्पर्श करा',
      ta: 'பேசுவதற்குத் தொடுங்கள்',
      te: 'మాట్లాడటానికి తాకండి',
    },
    stopSpeaking: {
      en: 'I have finished speaking',
      hi: 'मेरी बात पूरी हो गई',
      bn: 'আমার বলা শেষ',
      mr: 'माझे बोलणे पूर्ण झाले',
      ta: 'நான் பேசி முடித்தேன்',
      te: 'నేను మాట్లాడటం పూర్తయింది',
    },
    sending: {
      en: 'Sending your recording',
      hi: 'आपकी रिकॉर्डिंग भेजी जा रही है',
      bn: 'আপনার রেকর্ডিং পাঠানো হচ্ছে',
      mr: 'तुमची रेकॉर्डिंग पाठवत आहे',
      ta: 'உங்கள் ஒலிப்பதிவு அனுப்பப்படுகிறது',
      te: 'మీ రికార్డింగ్ పంపబడుతోంది',
    },
    /**
     * One sentence for every voice failure — the microphone, the network, the worker, an
     * empty transcript. They differ to us and not to the patient, and the action is the
     * same in all four cases: the keyboard is right there.
     */
    voiceFailed: {
      en: 'We could not write down what you said. Please type it instead.',
      hi: 'हम आपकी कही बात लिख नहीं सके। कृपया इसे लिखकर बताएँ।',
      bn: 'আপনি যা বলেছেন তা আমরা লিখতে পারিনি। অনুগ্রহ করে লিখে জানান।',
      mr: 'तुम्ही सांगितलेले आम्ही लिहू शकलो नाही. कृपया ते लिहून सांगा.',
      ta: 'நீங்கள் சொன்னதை எழுத முடியவில்லை. தயவுசெய்து எழுதுங்கள்.',
      te: 'మీరు చెప్పినది రాయలేకపోయాము. దయచేసి రాసి తెలియజేయండి.',
    },
    /**
     * Shown above a transcript, always, before the patient is asked to confirm it. The
     * words on that line are not theirs until they say so, and they are entitled to know
     * a machine produced them — which is also why the adapter and model are printed.
     */
    machineHeard: {
      en: 'A machine wrote this down from your voice. Please check it.',
      hi: 'यह आपकी आवाज़ से मशीन ने लिखा है। कृपया इसे जाँच लें।',
      bn: 'এটি আপনার কথা থেকে যন্ত্র লিখেছে। অনুগ্রহ করে যাচাই করুন।',
      mr: 'हे तुमच्या आवाजावरून यंत्राने लिहिले आहे. कृपया तपासा.',
      ta: 'இதை உங்கள் குரலிலிருந்து ஒரு கருவி எழுதியது. சரிபார்க்கவும்.',
      te: 'ఇది మీ స్వరం నుండి ఒక యంత్రం రాసింది. దయచేసి తనిఖీ చేయండి.',
    },
    /** The MicPulse label. Never a procedure name (§5). */
    listening: {
      en: 'I can hear you.',
      hi: 'मैं आपको सुन सकता हूँ।',
      bn: 'আমি আপনাকে শুনতে পাচ্ছি।',
      mr: 'मी तुम्हाला ऐकू शकतो.',
      ta: 'நான் உங்கள் குரலைக் கேட்கிறேன்.',
      te: 'నేను మీ మాట వినగలుగుతున్నాను.',
    },
    transcribing: {
      en: 'Writing down what you said',
      hi: 'आपकी कही बात लिखी जा रही है',
      bn: 'আপনি যা বলেছেন তা লেখা হচ্ছে',
      mr: 'तुम्ही सांगितलेले लिहीत आहे',
      ta: 'நீங்கள் சொன்னதை எழுதுகிறது',
      te: 'మీరు చెప్పినది రాస్తోంది',
    },
    /**
     * The confirmation step. This is the difference between a transcript and a
     * clinical record: the patient says whether the machine heard them right, and
     * that answer is stored as `confirmedByPatient`.
     */
    transcriptCheck: {
      en: 'Is this what you said?',
      hi: 'क्या आपने यही कहा था?',
      bn: 'আপনি কি এটাই বলেছিলেন?',
      mr: 'तुम्ही हेच सांगितले होते का?',
      ta: 'நீங்கள் சொன்னது இதுவா?',
      te: 'మీరు చెప్పింది ఇదేనా?',
    },
    transcriptYes: {
      en: 'Yes, that is right',
      hi: 'हाँ, यही सही है',
      bn: 'হ্যাঁ, এটাই ঠিক',
      mr: 'होय, हेच बरोबर आहे',
      ta: 'ஆம், அது சரி',
      te: 'అవును, అది సరైనది',
    },
    transcriptNo: {
      en: 'No, let me say it again',
      hi: 'नहीं, मैं फिर से कहता/कहती हूँ',
      bn: 'না, আমি আবার বলি',
      mr: 'नाही, मी पुन्हा सांगतो',
      ta: 'இல்லை, மீண்டும் சொல்கிறேன்',
      te: 'కాదు, మళ్లీ చెప్తాను',
    },
    transcriptEdit: {
      en: 'Fix it by typing',
      hi: 'लिखकर सुधारें',
      bn: 'লিখে ঠিক করুন',
      mr: 'लिहून दुरुस्त करा',
      ta: 'எழுதி சரிசெய்யுங்கள்',
      te: 'రాసి సరిదిద్దండి',
    },
    playBack: {
      en: 'Listen to your recording',
      hi: 'अपनी रिकॉर्डिंग सुनें',
      bn: 'আপনার রেকর্ডিং শুনুন',
      mr: 'तुमची रेकॉर्डिंग ऐका',
      ta: 'உங்கள் ஒலிப்பதிவைக் கேளுங்கள்',
      te: 'మీ రికార్డింగ్ వినండి',
    },
    mustAnswer: {
      en: 'The doctor needs this one. Please answer it before going on.',
      hi: 'डॉक्टर को यह जानना ज़रूरी है। कृपया आगे बढ़ने से पहले इसका जवाब दें।',
      bn: 'ডাক্তারের এটি জানা দরকার। এগিয়ে যাওয়ার আগে উত্তর দিন।',
      mr: 'डॉक्टरांना हे जाणून घेणे आवश्यक आहे. कृपया पुढे जाण्यापूर्वी उत्तर द्या.',
      ta: 'மருத்துவருக்கு இது தேவை. தொடர்வதற்கு முன் பதில் சொல்லுங்கள்.',
      te: 'వైద్యుడికి ఇది అవసరం. కొనసాగే ముందు సమాధానం చెప్పండి.',
    },
    finish: {
      en: 'I have finished answering',
      hi: 'मेरे जवाब पूरे हो गए',
      bn: 'আমার উত্তর দেওয়া শেষ',
      mr: 'माझी उत्तरे पूर्ण झाली',
      ta: 'பதில் சொல்லி முடித்தேன்',
      te: 'నా సమాధానాలు పూర్తయ్యాయి',
    },
    stillToAnswer: {
      en: 'Some questions still need an answer.',
      hi: 'कुछ सवालों के जवाब बाकी हैं।',
      bn: 'কিছু প্রশ্নের উত্তর এখনও বাকি।',
      mr: 'काही प्रश्नांची उत्तरे बाकी आहेत.',
      ta: 'சில கேள்விகளுக்கு இன்னும் பதில் தேவை.',
      te: 'కొన్ని ప్రశ్నలకు ఇంకా సమాధానం కావాలి.',
    },
    /** The screen with no question left on it. Not "well done" — nothing was won. */
    allAnswered: {
      en: 'That is everything we needed to ask.',
      hi: 'हमें जो पूछना था, वह पूरा हो गया।',
      bn: 'আমাদের যা জিজ্ঞাসা করার ছিল, তা শেষ।',
      mr: 'आम्हाला जे विचारायचे होते ते पूर्ण झाले.',
      ta: 'நாங்கள் கேட்க வேண்டியது முடிந்தது.',
      te: 'మేము అడగవలసినది పూర్తయింది.',
    },
    /** Word for word the same as the `paused` spoken prompt. */
    paused: {
      en: 'Paused. Touch the screen when you are ready.',
      hi: 'रुका हुआ है। जब आप तैयार हों, स्क्रीन को छुएँ।',
      bn: 'থামানো আছে। আপনি তৈরি হলে পর্দা স্পর্শ করুন।',
      mr: 'थांबवले आहे. तुम्ही तयार असाल तेव्हा स्क्रीनला स्पर्श करा.',
      ta: 'இடைநிறுத்தப்பட்டது. நீங்கள் தயாராகும்போது திரையைத் தொடுங்கள்.',
      te: 'నిలిపివేయబడింది. మీరు సిద్ధంగా ఉన్నప్పుడు స్క్రీన్‌ను తాకండి.',
    },
  },

  /** Photographs of prescriptions and old reports. */
  documents: {
    title: {
      en: 'Old reports or prescriptions',
      hi: 'पुरानी रिपोर्ट या पर्चे',
      bn: 'পুরনো রিপোর্ট বা প্রেসক্রিপশন',
      mr: 'जुने अहवाल किंवा चिठ्ठ्या',
      ta: 'பழைய அறிக்கைகள் அல்லது மருந்துச் சீட்டுகள்',
      te: 'పాత రిపోర్టులు లేదా ప్రిస్క్రిప్షన్లు',
    },
    lead: {
      en: 'If you brought any papers, you can photograph them here. This is not needed.',
      hi: 'अगर आप कोई काग़ज़ लाए हैं, तो उनकी फ़ोटो यहाँ ले सकते हैं। यह ज़रूरी नहीं है।',
      bn: 'কোনো কাগজ এনে থাকলে এখানে ছবি তুলতে পারেন। এটি বাধ্যতামূলক নয়।',
      mr: 'तुम्ही काही कागद आणले असतील, तर त्यांचे फोटो येथे घेऊ शकता. हे आवश्यक नाही.',
      ta: 'ஏதேனும் காகிதங்கள் கொண்டு வந்திருந்தால், இங்கே படம் எடுக்கலாம். இது அவசியமில்லை.',
      te: 'ఏవైనా కాగితాలు తెచ్చినట్లయితే, ఇక్కడ ఫోటో తీయవచ్చు. ఇది అవసరం లేదు.',
    },
    useCamera: {
      en: 'Take a photograph',
      hi: 'फ़ोटो लें',
      bn: 'ছবি তুলুন',
      mr: 'फोटो घ्या',
      ta: 'படம் எடுங்கள்',
      te: 'ఫోటో తీయండి',
    },
    chooseFile: {
      en: 'Choose a file',
      hi: 'फ़ाइल चुनें',
      bn: 'ফাইল বেছে নিন',
      mr: 'फाइल निवडा',
      ta: 'கோப்பைத் தேர்ந்தெடுங்கள்',
      te: 'ఫైల్‌ను ఎంచుకోండి',
    },
    uploading: {
      en: 'Sending',
      hi: 'भेजा जा रहा है',
      bn: 'পাঠানো হচ্ছে',
      mr: 'पाठवत आहे',
      ta: 'அனுப்புகிறது',
      te: 'పంపుతోంది',
    },
    added: {
      en: 'Added',
      hi: 'जोड़ा गया',
      bn: 'যোগ হয়েছে',
      mr: 'जोडले',
      ta: 'சேர்க்கப்பட்டது',
      te: 'జోడించబడింది',
    },
    remove: {
      en: 'Remove this',
      hi: 'इसे हटाएँ',
      bn: 'এটি সরান',
      mr: 'हे काढा',
      ta: 'இதை நீக்கு',
      te: 'ఇది తీసివేయండి',
    },
    none: {
      en: 'Nothing added yet.',
      hi: 'अभी कुछ नहीं जोड़ा गया।',
      bn: 'এখনও কিছু যোগ করা হয়নি।',
      mr: 'अजून काही जोडले नाही.',
      ta: 'இன்னும் எதுவும் சேர்க்கப்படவில்லை.',
      te: 'ఇంకా ఏమీ జోడించలేదు.',
    },
    tooBig: {
      en: 'That file is too large. Please take a photograph instead.',
      hi: 'यह फ़ाइल बहुत बड़ी है। कृपया इसकी फ़ोटो लें।',
      bn: 'ফাইলটি অনেক বড়। বরং একটি ছবি তুলুন।',
      mr: 'ही फाइल खूप मोठी आहे. कृपया त्याचा फोटो घ्या.',
      ta: 'இந்தக் கோப்பு மிகப் பெரியது. பதிலாக ஒரு படம் எடுங்கள்.',
      te: 'ఈ ఫైల్ చాలా పెద్దది. దానికి బదులు ఫోటో తీయండి.',
    },
    wrongType: {
      en: 'We can only take photographs and PDF files.',
      hi: 'हम सिर्फ़ फ़ोटो और PDF फ़ाइल ले सकते हैं।',
      bn: 'আমরা কেবল ছবি ও PDF ফাইল নিতে পারি।',
      mr: 'आम्ही फक्त फोटो आणि PDF फाइल घेऊ शकतो.',
      ta: 'நாங்கள் படங்கள் மற்றும் PDF கோப்புகளை மட்டுமே ஏற்க முடியும்.',
      te: 'మేము ఫోటోలు మరియు PDF ఫైళ్లను మాత్రమే తీసుకోగలము.',
    },
    /**
     * Not an error. `POST /api/documents` answers 200 with `duplicate: true` when the
     * content hash is already on this intake, and a patient unsure the first photograph
     * worked taking a second one is the most ordinary thing that happens at this step.
     */
    duplicate: {
      en: 'You already added that one.',
      hi: 'यह आपने पहले ही जोड़ दिया है।',
      bn: 'এটি আপনি আগেই যোগ করেছেন।',
      mr: 'हे तुम्ही आधीच जोडले आहे.',
      ta: 'இதை நீங்கள் ஏற்கனவே சேர்த்துவிட்டீர்கள்.',
      te: 'దీన్ని మీరు ఇప్పటికే జోడించారు.',
    },
    kind: {
      en: 'What is this paper?',
      hi: 'यह काग़ज़ क्या है?',
      bn: 'এই কাগজটি কী?',
      mr: 'हा कागद काय आहे?',
      ta: 'இந்தக் காகிதம் என்ன?',
      te: 'ఈ కాగితం ఏమిటి?',
    },
    kindPrescription: {
      en: 'A prescription',
      hi: 'पर्चा',
      bn: 'প্রেসক্রিপশন',
      mr: 'औषधाची चिठ्ठी',
      ta: 'மருந்துச் சீட்டு',
      te: 'ప్రిస్క్రిప్షన్',
    },
    kindLabReport: {
      en: 'A test report',
      hi: 'जाँच की रिपोर्ट',
      bn: 'পরীক্ষার রিপোর্ট',
      mr: 'तपासणीचा अहवाल',
      ta: 'பரிசோதனை அறிக்கை',
      te: 'పరీక్ష రిపోర్టు',
    },
    kindDischargeSummary: {
      en: 'Hospital discharge papers',
      hi: 'अस्पताल से छुट्टी के काग़ज़',
      bn: 'হাসপাতাল থেকে ছাড়ার কাগজ',
      mr: 'रुग्णालयातून सुटीचे कागद',
      ta: 'மருத்துவமனை விடுப்பு ஆவணம்',
      te: 'ఆసుపత్రి డిశ్చార్జ్ కాగితాలు',
    },
    kindOther: {
      en: 'Something else',
      hi: 'कुछ और',
      bn: 'অন্য কিছু',
      mr: 'दुसरे काही',
      ta: 'வேறு ஏதோ',
      te: 'మరేదైనా',
    },
    reading: {
      en: 'Being read',
      hi: 'पढ़ा जा रहा है',
      bn: 'পড়া হচ্ছে',
      mr: 'वाचले जात आहे',
      ta: 'படிக்கப்படுகிறது',
      te: 'చదవబడుతోంది',
    },
    /**
     * OCR failing is not the patient's problem to solve. The photograph is stored either
     * way and the doctor opens it on their own screen, so this says what happened and
     * explicitly does not ask for a better photograph.
     */
    notRead: {
      en: 'We could not read the words on this one. The doctor can still see it.',
      hi: 'हम इसके शब्द नहीं पढ़ सके। डॉक्टर इसे फिर भी देख सकेंगे।',
      bn: 'এটির লেখা আমরা পড়তে পারিনি। ডাক্তার তবুও এটি দেখতে পারবেন।',
      mr: 'यातील शब्द आम्ही वाचू शकलो नाही. डॉक्टर हे तरीही पाहू शकतील.',
      ta: 'இதில் உள்ள வார்த்தைகளை எங்களால் படிக்க முடியவில்லை. மருத்துவர் இதைப் பார்க்க முடியும்.',
      te: 'ఇందులోని పదాలను మేము చదవలేకపోయాము. వైద్యుడు దీన్ని చూడగలరు.',
    },
  },

  /** The read-back screen, before anything is sent to the doctor. */
  review: {
    title: {
      en: 'Please check your answers',
      hi: 'कृपया अपने जवाब जाँच लें',
      bn: 'অনুগ্রহ করে আপনার উত্তরগুলি দেখে নিন',
      mr: 'कृपया तुमची उत्तरे तपासा',
      ta: 'உங்கள் பதில்களைச் சரிபார்க்கவும்',
      te: 'దయచేసి మీ సమాధానాలను సరిచూసుకోండి',
    },
    lead: {
      en: 'This is what the doctor will read. Touch any answer to change it.',
      hi: 'डॉक्टर यही पढ़ेंगे। किसी भी जवाब को बदलने के लिए उसे छुएँ।',
      bn: 'ডাক্তার এটিই পড়বেন। কোনো উত্তর বদলাতে সেটি স্পর্শ করুন।',
      mr: 'डॉक्टर हेच वाचतील. कोणतेही उत्तर बदलण्यासाठी त्याला स्पर्श करा.',
      ta: 'மருத்துவர் இதைப் படிப்பார். ஏதேனும் பதிலை மாற்ற அதைத் தொடுங்கள்.',
      te: 'వైద్యుడు ఇదే చదువుతారు. ఏదైనా సమాధానం మార్చడానికి దానిని తాకండి.',
    },
    notAnswered: {
      en: 'Not answered',
      hi: 'जवाब नहीं दिया',
      bn: 'উত্তর দেওয়া হয়নি',
      mr: 'उत्तर दिले नाही',
      ta: 'பதில் சொல்லப்படவில்லை',
      te: 'సమాధానం ఇవ్వలేదు',
    },
    hasRecording: {
      en: 'Your voice is saved with this answer',
      hi: 'इस जवाब के साथ आपकी आवाज़ सहेजी गई है',
      bn: 'এই উত্তরের সঙ্গে আপনার কণ্ঠ সংরক্ষিত আছে',
      mr: 'या उत्तरासोबत तुमचा आवाज जतन झाला आहे',
      ta: 'இந்தப் பதிலுடன் உங்கள் குரல் சேமிக்கப்பட்டுள்ளது',
      te: 'ఈ సమాధానంతో మీ స్వరం సేవ్ చేయబడింది',
    },
    edit: {
      en: 'Change this answer',
      hi: 'यह जवाब बदलें',
      bn: 'এই উত্তর বদলান',
      mr: 'हे उत्तर बदला',
      ta: 'இந்தப் பதிலை மாற்று',
      te: 'ఈ సమాధానం మార్చండి',
    },
    /** The heading above the list of photographed papers, if there are any. */
    papers: {
      en: 'Papers you added',
      hi: 'आपके जोड़े हुए काग़ज़',
      bn: 'আপনি যোগ করা কাগজ',
      mr: 'तुम्ही जोडलेले कागद',
      ta: 'நீங்கள் சேர்த்த காகிதங்கள்',
      te: 'మీరు జోడించిన కాగితాలు',
    },
    submit: {
      en: 'Send these to the doctor',
      hi: 'इन्हें डॉक्टर को भेजें',
      bn: 'এগুলি ডাক্তারের কাছে পাঠান',
      mr: 'ही डॉक्टरांना पाठवा',
      ta: 'இவற்றை மருத்துவருக்கு அனுப்பு',
      te: 'ఇవి వైద్యునికి పంపండి',
    },
  },

  /** The last screen. Holds the code the patient walks away with. */
  done: {
    title: {
      en: 'Thank you',
      hi: 'धन्यवाद',
      bn: 'ধন্যবাদ',
      mr: 'धन्यवाद',
      ta: 'நன்றி',
      te: 'ధన్యవాదాలు',
    },
    /** Word for word the same as the `done` spoken prompt. */
    lead: {
      en: 'Thank you. Your answers are ready for the doctor. Please wait to be called.',
      hi: 'धन्यवाद। आपके जवाब डॉक्टर के लिए तैयार हैं। कृपया अपने नाम की पुकार का इंतज़ार करें।',
      bn: 'ধন্যবাদ। আপনার উত্তরগুলি ডাক্তারের জন্য তৈরি। অনুগ্রহ করে ডাক পাওয়ার জন্য অপেক্ষা করুন।',
      mr: 'धन्यवाद. तुमची उत्तरे डॉक्टरांसाठी तयार आहेत. कृपया बोलावण्याची वाट पाहा.',
      ta: 'நன்றி. உங்கள் பதில்கள் மருத்துவருக்குத் தயாராக உள்ளன. அழைக்கப்படும் வரை காத்திருங்கள்.',
      te: 'ధన్యవాదాలు. మీ సమాధానాలు వైద్యుని కోసం సిద్ధంగా ఉన్నాయి. పిలిచే వరకు వేచి ఉండండి.',
    },
    codeLabel: {
      en: 'Your code',
      hi: 'आपका कोड',
      bn: 'আপনার কোড',
      mr: 'तुमचा कोड',
      ta: 'உங்கள் குறியீடு',
      te: 'మీ కోడ్',
    },
    keepCode: {
      en: 'Keep this code. You will need it if you want to change or delete your answers.',
      hi: 'यह कोड रखें। जवाब बदलने या मिटाने के लिए आपको इसकी ज़रूरत होगी।',
      bn: 'এই কোডটি রাখুন। উত্তর বদলাতে বা মুছতে এটি দরকার হবে।',
      mr: 'हा कोड ठेवा. उत्तरे बदलण्यासाठी किंवा मिटवण्यासाठी याची गरज पडेल.',
      ta: 'இந்தக் குறியீட்டை வைத்திருங்கள். பதில்களை மாற்ற அல்லது அழிக்க இது தேவைப்படும்.',
      te: 'ఈ కోడ్‌ను ఉంచుకోండి. సమాధానాలు మార్చడానికి లేదా తొలగించడానికి ఇది కావాలి.',
    },
    /**
     * The erasure right, stated to the patient rather than only in a policy. §8's
     * two-table design exists so that this sentence is true.
     */
    erasureRight: {
      en: 'You can ask the desk to delete everything you told this machine, at any time.',
      hi: 'आप डेस्क से कभी भी कह सकते हैं कि इस मशीन को बताई गई हर बात मिटा दी जाए।',
      bn: 'এই যন্ত্রকে বলা সবকিছু মুছে ফেলতে আপনি যে কোনো সময় ডেস্কে বলতে পারেন।',
      mr: 'या यंत्राला सांगितलेले सर्व काही मिटवण्यास तुम्ही डेस्कला कधीही सांगू शकता.',
      ta: 'இந்த கருவியில் சொன்ன அனைத்தையும் அழிக்க எப்போது வேண்டுமானாலும் மேசையில் கேட்கலாம்.',
      te: 'ఈ యంత్రానికి చెప్పినదంతా తొలగించమని ఎప్పుడైనా డెస్క్ వద్ద అడగవచ్చు.',
    },
    /**
     * Shown when the patient declined the AI summary. Worded as the choice it was, not as
     * a failure — `POST /api/summary` answered `CONSENT_REQUIRED`, the intake is ready
     * regardless, and the doctor reads the answers themselves. A patient who exercised a
     * right the consent screen offered them must not be shown an apology for it.
     */
    summaryDeclined: {
      en: 'You asked us not to let a computer write a draft. The doctor will read your answers as you gave them.',
      hi: 'आपने कहा था कि कंप्यूटर सारांश न लिखे। डॉक्टर आपके जवाब जैसे हैं वैसे ही पढ़ेंगे।',
      bn: 'আপনি বলেছিলেন যেন কম্পিউটার খসড়া না লেখে। ডাক্তার আপনার উত্তরগুলি যেমন দিয়েছেন তেমনই পড়বেন।',
      mr: 'संगणकाने मसुदा लिहू नये असे तुम्ही सांगितले होते. डॉक्टर तुमची उत्तरे जशी आहेत तशीच वाचतील.',
      ta: 'கணினி வரைவு எழுத வேண்டாம் என்று நீங்கள் கேட்டீர்கள். மருத்துவர் உங்கள் பதில்களை நீங்கள் சொன்னபடியே படிப்பார்.',
      te: 'కంప్యూటర్ ముసాయిదా రాయవద్దని మీరు కోరారు. వైద్యుడు మీ సమాధానాలను మీరు ఇచ్చినట్టే చదువుతారు.',
    },
    /**
     * Shown after a resume, where there is no code to print. `POST /api/intake/resume`
     * deliberately does not return one — the patient already has it on paper, and
     * re-displaying a credential typed on a shared panel adds a shoulder-surfing surface
     * for no benefit.
     */
    keepYourSlip: {
      en: 'Keep the slip you were given. You will need that code if you want to change or delete your answers.',
      hi: 'आपको दी गई पर्ची रखें। जवाब बदलने या मिटाने के लिए उस कोड की ज़रूरत होगी।',
      bn: 'আপনাকে দেওয়া কাগজের টুকরোটি রাখুন। উত্তর বদলাতে বা মুছতে সেই কোড দরকার হবে।',
      mr: 'तुम्हाला दिलेली चिठ्ठी ठेवा. उत्तरे बदलण्यासाठी किंवा मिटवण्यासाठी त्या कोडची गरज पडेल.',
      ta: 'உங்களுக்கு வழங்கப்பட்ட சீட்டை வைத்திருங்கள். பதில்களை மாற்ற அல்லது அழிக்க அந்தக் குறியீடு தேவைப்படும்.',
      te: 'మీకు ఇచ్చిన స్లిప్‌ను ఉంచుకోండి. సమాధానాలు మార్చడానికి లేదా తొలగించడానికి ఆ కోడ్ కావాలి.',
    },
    /**
     * The drafting job could not be queued. Distinct from `summaryDeclined`: the patient
     * asked for nothing here, a machine failed. It says what was lost (a draft the doctor
     * does not depend on) and what was not (anything the patient said), because a patient
     * reading "something went wrong" on the last screen will assume the worst.
     */
    summaryUnavailable: {
      en: 'A draft could not be prepared this time. The doctor will read your answers themselves. Nothing you told us was lost.',
      hi: 'इस बार सारांश तैयार नहीं हो सका। डॉक्टर आपके जवाब खुद पढ़ेंगे। आपकी बताई कोई बात खोई नहीं है।',
      bn: 'এবার খসড়া তৈরি করা গেল না। ডাক্তার নিজেই আপনার উত্তর পড়বেন। আপনি যা বলেছেন কিছুই হারায়নি।',
      mr: 'यावेळी मसुदा तयार होऊ शकला नाही. डॉक्टर तुमची उत्तरे स्वतः वाचतील. तुम्ही सांगितलेले काहीही हरवले नाही.',
      ta: 'இந்த முறை வரைவு தயாரிக்க முடியவில்லை. மருத்துவரே உங்கள் பதில்களைப் படிப்பார். நீங்கள் சொன்ன எதுவும் தொலையவில்லை.',
      te: 'ఈసారి ముసాయిదా సిద్ధం చేయలేకపోయాము. వైద్యుడే మీ సమాధానాలు చదువుతారు. మీరు చెప్పినది ఏదీ పోలేదు.',
    },
    startAnother: {
      en: 'Finish and clear the screen',
      hi: 'खत्म करें और स्क्रीन साफ़ करें',
      bn: 'শেষ করুন এবং পর্দা মুছুন',
      mr: 'संपवा आणि स्क्रीन साफ करा',
      ta: 'முடித்து திரையை அழி',
      te: 'ముగించి స్క్రీన్‌ను ఖాళీ చేయండి',
    },
  },

  /**
   * Red-flag presentation. The NOTICE text itself comes from the rule
   * (`red-flags.ts` → `patientNotice`); these are only the wrapper.
   *
   * Never a symptom name, never a rule id, never the word "urgent" as a diagnosis.
   * A red flag is a statement about queue order.
   */
  urgency: {
    heading: {
      en: 'Please read this',
      hi: 'कृपया यह पढ़ें',
      bn: 'অনুগ্রহ করে এটি পড়ুন',
      mr: 'कृपया हे वाचा',
      ta: 'இதைப் படியுங்கள்',
      te: 'దయచేసి ఇది చదవండి',
    },
    acknowledge: {
      en: 'I have read this',
      hi: 'मैंने यह पढ़ लिया',
      bn: 'আমি এটি পড়েছি',
      mr: 'मी हे वाचले',
      ta: 'நான் இதைப் படித்தேன்',
      te: 'నేను ఇది చదివాను',
    },
    keepGoing: {
      en: 'You can carry on answering while you wait.',
      hi: 'इंतज़ार करते हुए आप जवाब देते रह सकते हैं।',
      bn: 'অপেক্ষা করার সময় আপনি উত্তর দিয়ে যেতে পারেন।',
      mr: 'वाट पाहत असताना तुम्ही उत्तरे देत राहू शकता.',
      ta: 'காத்திருக்கும் போது பதில் சொல்லத் தொடரலாம்.',
      te: 'వేచి ఉన్నప్పుడు సమాధానాలు చెప్పడం కొనసాగించవచ్చు.',
    },
  },

  /**
   * The idle warning, shown before the screen clears itself.
   *
   * The warning names the consequence rather than the mechanism: a patient does not
   * need to know about session cookies, they need to know that walking away now loses
   * what they have typed and that touching the screen stops it.
   *
   * There is no interpolated countdown sentence. Every string in this file is a whole
   * sentence in six languages, and "clearing in {n} seconds" would need a plural rule
   * per language that nobody here has reviewed. The number is rendered on its own,
   * beside the sentence.
   */
  idle: {
    title: {
      en: 'Are you still here?',
      hi: 'क्या आप अभी भी यहाँ हैं?',
      bn: 'আপনি এখনও আছেন?',
      mr: 'तुम्ही अजूनही येथे आहात?',
      ta: 'நீங்கள் இன்னும் இருக்கிறீர்களா?',
      te: 'మీరు ఇంకా ఇక్కడ ఉన్నారా?',
    },
    lead: {
      en: 'This screen will clear itself so the next person cannot read your answers.',
      hi: 'यह स्क्रीन खुद साफ़ हो जाएगी, ताकि अगला व्यक्ति आपके जवाब न पढ़ सके।',
      bn: 'এই পর্দা নিজেই মুছে যাবে, যাতে পরের ব্যক্তি আপনার উত্তর পড়তে না পারে।',
      mr: 'ही स्क्रीन स्वतःच साफ होईल, जेणेकरून पुढची व्यक्ती तुमची उत्तरे वाचू शकणार नाही.',
      ta: 'அடுத்தவர் உங்கள் பதில்களைப் படிக்க முடியாதபடி இந்தத் திரை தானாக அழியும்.',
      te: 'తర్వాతి వ్యక్తి మీ సమాధానాలు చదవలేకుండా ఈ స్క్రీన్ తనంతట తానే ఖాళీ అవుతుంది.',
    },
    stay: {
      en: 'I am still here',
      hi: 'मैं अभी यहीं हूँ',
      bn: 'আমি এখনও আছি',
      mr: 'मी अजून येथेच आहे',
      ta: 'நான் இன்னும் இருக்கிறேன்',
      te: 'నేను ఇంకా ఇక్కడే ఉన్నాను',
    },
    secondsLeft: {
      en: 'seconds left',
      hi: 'सेकंड बाकी',
      bn: 'সেকেন্ড বাকি',
      mr: 'सेकंद शिल्लक',
      ta: 'விநாடிகள் மீதம்',
      te: 'సెకన్లు మిగిలాయి',
    },
  },

  /**
   * The progress rail's accessible names.
   *
   * The rail shows a fraction and no numbers in words, because a screen reader reads
   * `aria-valuenow` against `aria-valuemax` in its own conventions and a duplicated
   * "3 of 9" in our wording would be read twice, in two different orders.
   */
  progress: {
    label: {
      en: 'How far you have got',
      hi: 'आप कहाँ तक पहुँचे हैं',
      bn: 'আপনি কতদূর এসেছেন',
      mr: 'तुम्ही कुठपर्यंत आलात',
      ta: 'நீங்கள் எவ்வளவு முடித்திருக்கிறீர்கள்',
      te: 'మీరు ఎంత వరకు వచ్చారు',
    },
    remaining: {
      en: 'Questions the doctor still needs',
      hi: 'डॉक्टर को जिन सवालों के जवाब अभी चाहिए',
      bn: 'ডাক্তারের যে প্রশ্নগুলি এখনও দরকার',
      mr: 'डॉक्टरांना अजून आवश्यक असलेले प्रश्न',
      ta: 'மருத்துவருக்கு இன்னும் தேவையான கேள்விகள்',
      te: 'వైద్యుడికి ఇంకా అవసరమైన ప్రశ్నలు',
    },
  },

  /** Failures, in words a patient can act on. */
  errors: {
    generic: {
      en: 'Something went wrong here. Please tell the staff at the desk.',
      hi: 'यहाँ कुछ गड़बड़ हो गई। कृपया डेस्क पर स्टाफ़ को बताएँ।',
      bn: 'এখানে কিছু সমস্যা হয়েছে। অনুগ্রহ করে ডেস্কের কর্মীকে জানান।',
      mr: 'येथे काहीतरी बिघडले. कृपया डेस्कवरील कर्मचाऱ्यांना सांगा.',
      ta: 'இங்கே ஏதோ தவறு நடந்தது. மேசையில் இருக்கும் ஊழியரிடம் சொல்லுங்கள்.',
      te: 'ఇక్కడ ఏదో తప్పు జరిగింది. దయచేసి డెస్క్ వద్ద సిబ్బందికి చెప్పండి.',
    },
    offline: {
      en: 'This machine has lost its connection. Your answers so far are safe.',
      hi: 'इस मशीन का कनेक्शन टूट गया है। अब तक के आपके जवाब सुरक्षित हैं।',
      bn: 'এই যন্ত্রের সংযোগ চলে গেছে। এখন পর্যন্ত আপনার উত্তর সুরক্ষিত।',
      mr: 'या यंत्राचे कनेक्शन तुटले आहे. आतापर्यंतची तुमची उत्तरे सुरक्षित आहेत.',
      ta: 'இந்த கருவியின் இணைப்பு துண்டிக்கப்பட்டது. இதுவரையான உங்கள் பதில்கள் பாதுகாப்பாக உள்ளன.',
      te: 'ఈ యంత్రం కనెక్షన్ పోయింది. ఇప్పటివరకు మీ సమాధానాలు సురక్షితంగా ఉన్నాయి.',
    },
    sessionExpired: {
      en: 'This screen has been waiting a long time and has cleared itself. Please start again with your code.',
      hi: 'यह स्क्रीन बहुत देर से इंतज़ार कर रही थी और खुद साफ़ हो गई। कृपया अपने कोड से फिर शुरू करें।',
      bn: 'এই পর্দা দীর্ঘক্ষণ অপেক্ষা করছিল এবং নিজেই মুছে গেছে। অনুগ্রহ করে আপনার কোড দিয়ে আবার শুরু করুন।',
      mr: 'ही स्क्रीन बराच वेळ वाट पाहत होती आणि स्वतःच साफ झाली. कृपया तुमच्या कोडने पुन्हा सुरू करा.',
      ta: 'இந்தத் திரை நீண்ட நேரம் காத்திருந்து தானாக அழிந்தது. உங்கள் குறியீட்டால் மீண்டும் தொடங்குங்கள்.',
      te: 'ఈ స్క్రీన్ చాలా సేపు వేచి ఉండి తనంతట తానే ఖాళీ అయింది. మీ కోడ్‌తో మళ్లీ ప్రారంభించండి.',
    },
    /**
     * The way off an error screen that keeps failing. "Try again" repeats the thing
     * that just broke, which is right for a network blip and useless for a screen that
     * crashes every time it renders — without a second button that patient is stuck on
     * a wall panel with nowhere to go.
     */
    startAgain: {
      en: 'Start again',
      hi: 'फिर से शुरू करें',
      bn: 'আবার শুরু করুন',
      mr: 'पुन्हा सुरू करा',
      ta: 'மீண்டும் தொடங்குங்கள்',
      te: 'మళ్లీ ప్రారంభించండి',
    },
    micDenied: {
      en: 'This machine cannot use its microphone. You can still type your answers.',
      hi: 'यह मशीन अपना माइक इस्तेमाल नहीं कर सकती। आप जवाब लिखकर दे सकते हैं।',
      bn: 'এই যন্ত্র মাইক ব্যবহার করতে পারছে না। আপনি লিখে উত্তর দিতে পারেন।',
      mr: 'हे यंत्र माइक वापरू शकत नाही. तुम्ही उत्तरे लिहून देऊ शकता.',
      ta: 'இந்த கருவி ஒலிவாங்கியைப் பயன்படுத்த முடியவில்லை. நீங்கள் எழுதிப் பதில் சொல்லலாம்.',
      te: 'ఈ యంత్రం మైక్‌ను ఉపయోగించలేదు. మీరు రాసి సమాధానం చెప్పవచ్చు.',
    },
    tooQuiet: {
      en: 'I could not hear that. Please speak a little louder.',
      hi: 'मैं वह सुन नहीं पाया। कृपया थोड़ा ज़ोर से बोलें।',
      bn: 'আমি সেটি শুনতে পাইনি। অনুগ্রহ করে একটু জোরে বলুন।',
      mr: 'मला ते ऐकू आले नाही. कृपया थोडे मोठ्याने बोला.',
      ta: 'அது கேட்கவில்லை. கொஞ்சம் சத்தமாகப் பேசுங்கள்.',
      te: 'అది వినిపించలేదు. కొంచెం గట్టిగా మాట్లాడండి.',
    },
    tooLoud: {
      en: 'That is a little loud. Please speak normally.',
      hi: 'यह थोड़ा ज़्यादा ज़ोर है। कृपया सामान्य आवाज़ में बोलें।',
      bn: 'এটি একটু বেশি জোরে। স্বাভাবিক ভাবে বলুন।',
      mr: 'हे थोडे जास्त मोठे आहे. कृपया सामान्य आवाजात बोला.',
      ta: 'இது கொஞ்சம் அதிக சத்தம். சாதாரணமாகப் பேசுங்கள்.',
      te: 'ఇది కొంచెం ఎక్కువ గట్టిగా ఉంది. సాధారణంగా మాట్లాడండి.',
    },
  },
} as const satisfies Record<string, Readonly<Record<string, Localized>>>

export type CopyGroupName = keyof typeof UI

/**
 * Resolve one group of strings into the patient's language, once.
 *
 * Components take strings, not `Localized` objects. A component that received the
 * whole six-language record would have to call `localize` per string, which is one
 * more place a locale can be threaded wrongly and the reason a Tamil speaker ends
 * up looking at one Hindi label on an otherwise Tamil screen.
 *
 * The cast is to `string` values keyed by the same keys — provably true given the
 * `satisfies` above, and not expressible to the compiler through
 * `Object.fromEntries`, which erases key types.
 */
export const copy = <G extends CopyGroupName>(
  group: G,
  locale: LanguageCode,
): { readonly [K in keyof (typeof UI)[G]]: string } => {
  const strings = UI[group] as unknown as Readonly<Record<string, Localized>>
  const resolved: Record<string, string> = {}
  for (const [key, value] of Object.entries(strings)) resolved[key] = localize(value, locale)
  return resolved as { readonly [K in keyof (typeof UI)[G]]: string }
}

/**
 * The `[CHECK]` marker for a locale, or null when the wording is the source.
 *
 * Null rather than an empty string, so a caller has to decide what to render for
 * English instead of accidentally rendering a blank badge.
 */
export const translationCaveat = (locale: LanguageCode): string | null => {
  const status = TRANSLATION_STATUS[locale as keyof typeof TRANSLATION_STATUS]
  return status === undefined || status === 'source' ? null : status
}
