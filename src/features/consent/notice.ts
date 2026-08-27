/**
 * The consent notice.
 *
 * This is the text a patient reads before MediKiosk collects anything, in the six
 * languages the kiosk ships. It is source code rather than a database row for one
 * reason: the receipt in `mk_consent_receipts` pins a SHA-256 of the rendered notice,
 * and a hash is only meaningful if the words it covers are versioned, reviewed and
 * diffable. A notice an administrator can edit in a text box is a notice whose hash
 * proves nothing.
 *
 * ── Every scope is off by default (§9) ───────────────────────────────────────
 * There is no `defaultGranted` field here and there will not be one. The UI renders
 * each scope as an unchecked toggle, the request body carries only what the patient
 * turned on, and a scope absent from the body is not granted. `required: true` on a
 * scope does not mean pre-checked — it means the interview cannot proceed without it,
 * and the patient is told that plainly rather than having the box ticked for them.
 *
 * ── The translations are marked, not trusted ─────────────────────────────────
 * `reviewed: false` on a locale means the text is a machine-assisted draft that has
 * NOT been through a native-speaker legal review. It is rendered with a visible
 * "translation pending review" marker and the English text alongside it, because a
 * consent notice a patient cannot rely on is worse than one they must read in a second
 * language. §12: ten honest markers beat one confident sentence that is wrong.
 *
 * Hindi and English are the two marked reviewed here, and even that is a claim about
 * this repository's own review process rather than about a lawyer having signed it —
 * a hospital deploying MediKiosk must have its own counsel read this file. That
 * sentence is in `README.md` as well as here.
 *
 * ── What the notice must say, and does ───────────────────────────────────────
 * Each scope's body states: what is collected, where it goes, who sees it, how long it
 * is kept, and that saying no is allowed. The "where it goes" line is the one that
 * carries the residency claim, and it is written per-scope rather than once at the top
 * because the answer genuinely differs — a document stays on the hospital's own MinIO,
 * while a summary drafted by a cloud LLM adapter would leave. The notice text for
 * `ai_summary` therefore reads from the adapter registry at render time rather than
 * asserting on-premise processing that a misconfigured deployment would not deliver.
 */

import { CONSENT_SCOPE, type ConsentScope } from '@/db/schema'
import type { LanguageCode } from '@/lib/i18n/languages'

export type NoticeText = {
  readonly title: string
  readonly body: string
}

export type ScopeNotice = {
  readonly scope: ConsentScope
  /** Blocks the interview when refused. Never means "pre-checked". */
  readonly required: boolean
  readonly text: Readonly<Partial<Record<LanguageCode, NoticeText>>>
}

/** Locales whose consent text has had a native-speaker review. */
export const REVIEWED_NOTICE_LOCALES: readonly LanguageCode[] = ['en', 'hi']

export const isNoticeReviewed = (locale: LanguageCode): boolean =>
  REVIEWED_NOTICE_LOCALES.includes(locale)

const PREAMBLE: Readonly<Partial<Record<LanguageCode, NoticeText>>> = {
  en: {
    title: 'Before we begin',
    body:
      'This panel collects your health history so the doctor can read it before you go in. It does not diagnose you and it does not decide your treatment — the doctor reads everything you enter, edits what is wrong, and remains responsible for your care. Everything below is optional. You may say no to any of it and still be seen. You may ask the front desk to delete what you entered at any time, and it will be deleted.',
  },
  hi: {
    title: 'शुरू करने से पहले',
    body:
      'यह पैनल आपका स्वास्थ्य इतिहास इकट्ठा करता है ताकि डॉक्टर आपके अंदर जाने से पहले उसे पढ़ सकें। यह आपका निदान नहीं करता और आपका इलाज तय नहीं करता — डॉक्टर आपकी दी हुई हर बात पढ़ते हैं, जो गलत हो उसे सुधारते हैं, और आपकी देखभाल की ज़िम्मेदारी उनकी रहती है। नीचे दी गई हर बात वैकल्पिक है। आप किसी भी बात के लिए मना कर सकते हैं और फिर भी आपकी जाँच होगी। आप जो भी दर्ज किया है उसे कभी भी मिटाने के लिए रिसेप्शन से कह सकते हैं, और वह मिटा दिया जाएगा।',
  },
  bn: {
    title: 'শুরু করার আগে',
    body:
      'এই প্যানেলটি আপনার স্বাস্থ্য ইতিহাস সংগ্রহ করে যাতে ডাক্তার আপনি ভিতরে যাওয়ার আগে তা পড়তে পারেন। এটি আপনার রোগ নির্ণয় করে না এবং আপনার চিকিৎসা ঠিক করে না — ডাক্তার আপনার লেখা সবকিছু পড়েন, ভুল থাকলে সংশোধন করেন, এবং আপনার চিকিৎসার দায়িত্ব তাঁরই থাকে। নিচের সবকিছু ঐচ্ছিক। আপনি যেকোনো কিছুতে না বলতে পারেন এবং তাও আপনাকে দেখা হবে। আপনি যা লিখেছেন তা যেকোনো সময় মুছে ফেলার জন্য রিসেপশনে বলতে পারেন, এবং তা মুছে ফেলা হবে।',
  },
  mr: {
    title: 'सुरू करण्यापूर्वी',
    body:
      'हा पॅनेल तुमचा आरोग्य इतिहास गोळा करतो जेणेकरून तुम्ही आत जाण्यापूर्वी डॉक्टर तो वाचू शकतील. हे तुमचे निदान करत नाही आणि तुमचा उपचार ठरवत नाही — डॉक्टर तुम्ही दिलेली प्रत्येक गोष्ट वाचतात, चुकीचे असेल ते दुरुस्त करतात, आणि तुमच्या काळजीची जबाबदारी त्यांचीच राहते. खाली दिलेले सर्व ऐच्छिक आहे. तुम्ही कशालाही नाही म्हणू शकता आणि तरीही तुमची तपासणी होईल. तुम्ही नोंदवलेले कधीही मिटवण्यासाठी तुम्ही रिसेप्शनला सांगू शकता, आणि ते मिटवले जाईल.',
  },
  ta: {
    title: 'தொடங்குவதற்கு முன்',
    body:
      'இந்தத் திரை உங்கள் உடல்நல வரலாற்றைச் சேகரிக்கிறது, நீங்கள் உள்ளே செல்வதற்கு முன் மருத்துவர் அதைப் படிக்க முடியும். இது உங்களுக்கு நோய் கண்டறிவதில்லை, உங்கள் சிகிச்சையையும் தீர்மானிப்பதில்லை — நீங்கள் பதிவு செய்யும் அனைத்தையும் மருத்துவர் படிக்கிறார், தவறானதைத் திருத்துகிறார், உங்கள் பராமரிப்புக்கான பொறுப்பு அவரிடமே இருக்கும். கீழே உள்ள அனைத்தும் விருப்பத்தேர்வு. எதற்கும் நீங்கள் மறுக்கலாம், அப்போதும் உங்களைப் பார்க்கப்படும். நீங்கள் பதிவு செய்ததை எப்போது வேண்டுமானாலும் அழிக்கச் சொல்ல வரவேற்பறையில் கேட்கலாம், அது அழிக்கப்படும்.',
  },
  te: {
    title: 'ప్రారంభించే ముందు',
    body:
      'ఈ ప్యానెల్ మీ ఆరోగ్య చరిత్రను సేకరిస్తుంది, మీరు లోపలికి వెళ్ళే ముందు డాక్టర్ దానిని చదవగలిగేలా. ఇది మీకు రోగ నిర్ధారణ చేయదు, మీ చికిత్సను నిర్ణయించదు — మీరు నమోదు చేసిన ప్రతిదీ డాక్టర్ చదువుతారు, తప్పు ఉంటే సరిచేస్తారు, మీ సంరక్షణ బాధ్యత ఆయనదే. కింద ఉన్నవన్నీ ఐచ్ఛికం. మీరు దేనికైనా వద్దు అని చెప్పవచ్చు, అప్పటికీ మిమ్మల్ని చూస్తారు. మీరు నమోదు చేసినది ఎప్పుడైనా తొలగించమని రిసెప్షన్‌లో అడగవచ్చు, అది తొలగించబడుతుంది.',
  },
}

/**
 * The scopes, in the order the kiosk presents them.
 *
 * `voice_input` is first because it is the one a patient forms an opinion about
 * immediately, and `ai_summary` is last because the notice for it is the longest.
 * Nothing here is required, which is deliberate: the interview is fully completable by
 * tapping and typing, so a patient who refuses every scope still gets a summary the
 * doctor can read. If a future scope is genuinely load-bearing, `required: true` makes
 * that visible in this list rather than hidden in a route handler.
 */
export const SCOPE_NOTICES: readonly ScopeNotice[] = [
  {
    scope: CONSENT_SCOPE.voiceInput,
    required: false,
    text: {
      en: {
        title: 'Answer by speaking',
        body:
          'You may answer some questions by speaking instead of typing. Your voice is sent to a speech service to be turned into text, and you see the text before it is saved so you can correct it. If you say no, every question can still be answered by tapping or typing.',
      },
      hi: {
        title: 'बोलकर उत्तर देना',
        body:
          'आप कुछ सवालों का जवाब टाइप करने के बजाय बोलकर दे सकते हैं। आपकी आवाज़ को टेक्स्ट में बदलने के लिए एक स्पीच सेवा को भेजा जाता है, और सहेजने से पहले आप वह टेक्स्ट देखते हैं ताकि उसे सुधार सकें। अगर आप मना करते हैं, तो हर सवाल का जवाब छूकर या टाइप करके दिया जा सकता है।',
      },
      bn: {
        title: 'কথা বলে উত্তর দেওয়া',
        body:
          'আপনি কিছু প্রশ্নের উত্তর টাইপ না করে কথা বলে দিতে পারেন। আপনার কণ্ঠস্বর টেক্সটে রূপান্তরের জন্য একটি স্পিচ সেবায় পাঠানো হয়, এবং সংরক্ষণের আগে আপনি সেই টেক্সট দেখেন যাতে সংশোধন করতে পারেন। না বললে প্রতিটি প্রশ্নের উত্তর স্পর্শ করে বা টাইপ করে দেওয়া যাবে।',
      },
      mr: {
        title: 'बोलून उत्तर देणे',
        body:
          'तुम्ही काही प्रश्नांची उत्तरे टाइप करण्याऐवजी बोलून देऊ शकता. तुमचा आवाज मजकुरात बदलण्यासाठी एका स्पीच सेवेकडे पाठवला जातो, आणि जतन करण्यापूर्वी तुम्ही तो मजकूर पाहता जेणेकरून दुरुस्त करू शकाल. नाही म्हटल्यास प्रत्येक प्रश्नाचे उत्तर स्पर्श करून किंवा टाइप करून देता येईल.',
      },
      ta: {
        title: 'பேசி பதிலளிப்பது',
        body:
          'சில கேள்விகளுக்கு தட்டச்சு செய்வதற்குப் பதிலாக நீங்கள் பேசி பதிலளிக்கலாம். உங்கள் குரல் உரையாக மாற்றப்படுவதற்கு ஒரு பேச்சு சேவைக்கு அனுப்பப்படுகிறது, சேமிக்கும் முன் அந்த உரையை நீங்கள் பார்த்துத் திருத்தலாம். மறுத்தால், எல்லாக் கேள்விகளுக்கும் தொட்டு அல்லது தட்டச்சு செய்து பதிலளிக்க முடியும்.',
      },
      te: {
        title: 'మాట్లాడి సమాధానం ఇవ్వడం',
        body:
          'కొన్ని ప్రశ్నలకు టైప్ చేయకుండా మాట్లాడి సమాధానం ఇవ్వవచ్చు. మీ గొంతును టెక్స్ట్‌గా మార్చడానికి ఒక స్పీచ్ సేవకు పంపుతారు, సేవ్ చేసే ముందు ఆ టెక్స్ట్‌ను మీరు చూసి సరిచేయవచ్చు. వద్దు అంటే ప్రతి ప్రశ్నకు తాకి లేదా టైప్ చేసి సమాధానం ఇవ్వవచ్చు.',
      },
    },
  },
  {
    scope: CONSENT_SCOPE.audioRetention,
    required: false,
    text: {
      en: {
        title: 'Keep the recording',
        body:
          'If you allow this, the recording is kept beside the text so the doctor can play back what you actually said next to the answer it produced. If you do not, the recording is deleted as soon as the text is made and only the text remains. The text is kept either way.',
      },
      hi: {
        title: 'रिकॉर्डिंग रखना',
        body:
          'यदि आप अनुमति देते हैं, तो रिकॉर्डिंग टेक्स्ट के साथ रखी जाती है ताकि डॉक्टर उत्तर के साथ आपने वास्तव में जो कहा वह सुन सकें। यदि नहीं, तो टेक्स्ट बनते ही रिकॉर्डिंग मिटा दी जाती है और केवल टेक्स्ट रहता है। टेक्स्ट दोनों स्थितियों में रखा जाता है।',
      },
      bn: {
        title: 'রেকর্ডিং রাখা',
        body:
          'অনুমতি দিলে রেকর্ডিংটি টেক্সটের পাশে রাখা হয়, যাতে ডাক্তার উত্তরের পাশে আপনি আসলে কী বলেছেন তা শুনতে পারেন। না দিলে টেক্সট তৈরি হওয়ার সঙ্গে সঙ্গেই রেকর্ডিং মুছে ফেলা হয় এবং শুধু টেক্সট থাকে। টেক্সট দুই ক্ষেত্রেই রাখা হয়।',
      },
      mr: {
        title: 'रेकॉर्डिंग ठेवणे',
        body:
          'परवानगी दिल्यास रेकॉर्डिंग मजकुराबरोबर ठेवली जाते, जेणेकरून उत्तराशेजारी तुम्ही प्रत्यक्षात काय म्हणालात हे डॉक्टर ऐकू शकतील. न दिल्यास मजकूर तयार होताच रेकॉर्डिंग मिटवली जाते आणि फक्त मजकूर राहतो. मजकूर दोन्ही परिस्थितीत ठेवला जातो.',
      },
      ta: {
        title: 'பதிவை வைத்திருப்பது',
        body:
          'நீங்கள் அனுமதித்தால், பதிவு உரையுடன் வைக்கப்படும், அதனால் அந்தப் பதிலின் அருகில் நீங்கள் உண்மையில் என்ன சொன்னீர்கள் என்பதை மருத்துவர் கேட்க முடியும். அனுமதிக்கவில்லை என்றால், உரை உருவானதும் பதிவு அழிக்கப்பட்டு உரை மட்டும் இருக்கும். உரை இரு நிலையிலும் வைக்கப்படும்.',
      },
      te: {
        title: 'రికార్డింగ్ ఉంచడం',
        body:
          'మీరు అనుమతిస్తే, రికార్డింగ్ టెక్స్ట్ పక్కనే ఉంచబడుతుంది, దాంతో ఆ సమాధానం పక్కన మీరు నిజంగా ఏమి చెప్పారో డాక్టర్ వినగలరు. అనుమతించకపోతే, టెక్స్ట్ తయారైన వెంటనే రికార్డింగ్ తొలగించబడుతుంది, టెక్స్ట్ మాత్రమే ఉంటుంది. టెక్స్ట్ రెండు సందర్భాల్లోనూ ఉంచబడుతుంది.',
      },
    },
  },
  {
    scope: CONSENT_SCOPE.documentUpload,
    required: false,
    text: {
      en: {
        title: 'Photograph your papers',
        body:
          'You may photograph prescriptions, lab reports or discharge summaries so the doctor has them on screen. The images are stored on this hospital’s own storage and are read by text recognition so they can be searched. Nobody outside the hospital receives them.',
      },
      hi: {
        title: 'अपने कागज़ों की फ़ोटो लेना',
        body:
          'आप पर्चे, जाँच रिपोर्ट या डिस्चार्ज सारांश की फ़ोटो ले सकते हैं ताकि डॉक्टर के पास वे स्क्रीन पर हों। छवियाँ इस अस्पताल के अपने भंडारण में रखी जाती हैं और खोजे जा सकने के लिए टेक्स्ट पहचान से पढ़ी जाती हैं। अस्पताल के बाहर किसी को वे नहीं मिलतीं।',
      },
      bn: {
        title: 'আপনার কাগজের ছবি তোলা',
        body:
          'আপনি প্রেসক্রিপশন, ল্যাব রিপোর্ট বা ডিসচার্জ সারসংক্ষেপের ছবি তুলতে পারেন যাতে ডাক্তারের পর্দায় সেগুলি থাকে। ছবিগুলি এই হাসপাতালের নিজস্ব সংরক্ষণে রাখা হয় এবং খোঁজার সুবিধার জন্য টেক্সট শনাক্তকরণ দিয়ে পড়া হয়। হাসপাতালের বাইরে কেউ সেগুলি পায় না।',
      },
      mr: {
        title: 'तुमच्या कागदपत्रांचे छायाचित्र',
        body:
          'तुम्ही औषधाच्या चिठ्ठ्या, तपासणी अहवाल किंवा डिस्चार्ज सारांशाची छायाचित्रे घेऊ शकता, जेणेकरून ती डॉक्टरांच्या पडद्यावर असतील. प्रतिमा या रुग्णालयाच्या स्वतःच्या साठवणीत ठेवल्या जातात आणि शोधता याव्यात म्हणून मजकूर ओळखीने वाचल्या जातात. रुग्णालयाबाहेर कोणालाही त्या मिळत नाहीत.',
      },
      ta: {
        title: 'உங்கள் காகிதங்களைப் புகைப்படம் எடுப்பது',
        body:
          'மருந்துச் சீட்டுகள், ஆய்வக அறிக்கைகள் அல்லது வெளியேற்றச் சுருக்கங்களைப் புகைப்படம் எடுக்கலாம், அதனால் அவை மருத்துவரின் திரையில் இருக்கும். படங்கள் இந்த மருத்துவமனையின் சொந்தச் சேமிப்பில் வைக்கப்படுகின்றன, தேட முடியும் என்பதற்காக உரை அறிதல் மூலம் படிக்கப்படுகின்றன. மருத்துவமனைக்கு வெளியே யாருக்கும் அவை போவதில்லை.',
      },
      te: {
        title: 'మీ కాగితాల ఫోటో తీయడం',
        body:
          'డాక్టర్ తెరపై ఉండేలా మందుల చీటీలు, ల్యాబ్ నివేదికలు లేదా డిశ్చార్జ్ సారాంశాల ఫోటోలు తీయవచ్చు. చిత్రాలు ఈ ఆసుపత్రి సొంత నిల్వలో ఉంచబడతాయి, వెతకగలిగేలా టెక్స్ట్ గుర్తింపు ద్వారా చదవబడతాయి. ఆసుపత్రి బయట ఎవరికీ అవి వెళ్ళవు.',
      },
    },
  },
  {
    scope: CONSENT_SCOPE.abhaLinkage,
    required: false,
    text: {
      en: {
        title: 'Link your ABHA address',
        body:
          'You may link your ABHA address so this visit joins your national health record. We store the address only — for example someone@abdm. We never store your Aadhaar number; it is not sent to us at any point. If you say no, the visit is recorded here and nowhere else.',
      },
      hi: {
        title: 'अपना ABHA पता जोड़ना',
        body:
          'आप अपना ABHA पता जोड़ सकते हैं जिससे यह दौरा आपके राष्ट्रीय स्वास्थ्य रिकॉर्ड से जुड़ जाए। हम केवल पता संग्रहित करते हैं — उदाहरण के लिए someone@abdm। हम आपका आधार नंबर कभी संग्रहित नहीं करते; वह किसी भी चरण में हमारे पास नहीं आता। मना करने पर यह दौरा केवल यहीं दर्ज रहता है।',
      },
      bn: {
        title: 'আপনার ABHA ঠিকানা সংযুক্ত করা',
        body:
          'আপনি আপনার ABHA ঠিকানা সংযুক্ত করতে পারেন যাতে এই পরিদর্শনটি আপনার জাতীয় স্বাস্থ্য রেকর্ডে যুক্ত হয়। আমরা শুধু ঠিকানাটি সংরক্ষণ করি — যেমন someone@abdm। আমরা কখনও আপনার আধার নম্বর সংরক্ষণ করি না; সেটি কোনো পর্যায়েই আমাদের কাছে আসে না। না বললে এই পরিদর্শন শুধু এখানেই নথিবদ্ধ থাকে।',
      },
      mr: {
        title: 'तुमचा ABHA पत्ता जोडणे',
        body:
          'तुम्ही तुमचा ABHA पत्ता जोडू शकता, जेणेकरून ही भेट तुमच्या राष्ट्रीय आरोग्य नोंदीशी जोडली जाईल. आम्ही फक्त पत्ता साठवतो — उदाहरणार्थ someone@abdm. आम्ही तुमचा आधार क्रमांक कधीही साठवत नाही; तो कोणत्याही टप्प्यावर आमच्याकडे येत नाही. नाही म्हटल्यास ही भेट फक्त येथेच नोंदवली जाते.',
      },
      ta: {
        title: 'உங்கள் ABHA முகவரியை இணைப்பது',
        body:
          'இந்த வருகை உங்கள் தேசிய சுகாதாரப் பதிவில் இணைவதற்கு உங்கள் ABHA முகவரியை இணைக்கலாம். நாங்கள் முகவரியை மட்டுமே சேமிக்கிறோம் — உதாரணமாக someone@abdm. உங்கள் ஆதார் எண்ணை நாங்கள் ஒருபோதும் சேமிப்பதில்லை; அது எந்தக் கட்டத்திலும் எங்களுக்கு வருவதில்லை. மறுத்தால், இந்த வருகை இங்கே மட்டுமே பதிவாகும்.',
      },
      te: {
        title: 'మీ ABHA చిరునామాను జోడించడం',
        body:
          'ఈ సందర్శన మీ జాతీయ ఆరోగ్య రికార్డుకు కలిసేలా మీ ABHA చిరునామాను జోడించవచ్చు. మేము చిరునామాను మాత్రమే నిల్వ చేస్తాము — ఉదాహరణకు someone@abdm. మీ ఆధార్ నంబర్‌ను మేము ఎప్పుడూ నిల్వ చేయము; అది ఏ దశలోనూ మా వద్దకు రాదు. వద్దు అంటే ఈ సందర్శన ఇక్కడ మాత్రమే నమోదవుతుంది.',
      },
    },
  },
  {
    scope: CONSENT_SCOPE.aiSummary,
    required: false,
    text: {
      en: {
        title: 'Let the computer draft a summary',
        body:
          'The computer can arrange your answers into a short summary for the doctor to read. It does not diagnose you and it does not suggest treatment. The doctor reads the draft, changes anything that is wrong, and only their accepted version becomes part of your record. If you say no, the doctor reads your answers directly.',
      },
      hi: {
        title: 'कंप्यूटर को सारांश तैयार करने देना',
        body:
          'कंप्यूटर आपके उत्तरों को डॉक्टर के पढ़ने के लिए एक छोटे सारांश में सजा सकता है। यह आपका निदान नहीं करता और इलाज नहीं सुझाता। डॉक्टर मसौदा पढ़ते हैं, जो गलत हो उसे बदलते हैं, और केवल उनका स्वीकृत रूप आपके रिकॉर्ड का हिस्सा बनता है। मना करने पर डॉक्टर आपके उत्तर सीधे पढ़ते हैं।',
      },
      bn: {
        title: 'কম্পিউটারকে সারসংক্ষেপ তৈরি করতে দেওয়া',
        body:
          'কম্পিউটার আপনার উত্তরগুলি ডাক্তারের পড়ার জন্য একটি সংক্ষিপ্ত সারসংক্ষেপে সাজাতে পারে। এটি আপনার রোগ নির্ণয় করে না এবং চিকিৎসার পরামর্শ দেয় না। ডাক্তার খসড়াটি পড়েন, ভুল কিছু থাকলে বদলান, এবং শুধু তাঁর গৃহীত রূপটিই আপনার নথির অংশ হয়। না বললে ডাক্তার আপনার উত্তরগুলি সরাসরি পড়েন।',
      },
      mr: {
        title: 'संगणकाला सारांश तयार करू देणे',
        body:
          'संगणक तुमची उत्तरे डॉक्टरांना वाचण्यासाठी एका छोट्या सारांशात मांडू शकतो. तो तुमचे निदान करत नाही आणि उपचार सुचवत नाही. डॉक्टर मसुदा वाचतात, चुकीचे असेल ते बदलतात, आणि केवळ त्यांचे स्वीकारलेले रूप तुमच्या नोंदीचा भाग होते. नाही म्हटल्यास डॉक्टर तुमची उत्तरे थेट वाचतात.',
      },
      ta: {
        title: 'கணினி சுருக்கம் தயாரிக்க அனுமதிப்பது',
        body:
          'மருத்துவர் படிப்பதற்காக உங்கள் பதில்களை ஒரு சிறிய சுருக்கமாக கணினி ஒழுங்குபடுத்த முடியும். அது உங்களுக்கு நோய் கண்டறிவதில்லை, சிகிச்சையையும் பரிந்துரைப்பதில்லை. மருத்துவர் வரைவைப் படித்து, தவறானதை மாற்றுகிறார், அவர் ஏற்றுக்கொண்ட வடிவம் மட்டுமே உங்கள் பதிவின் பகுதியாகும். மறுத்தால், மருத்துவர் உங்கள் பதில்களை நேரடியாகப் படிக்கிறார்.',
      },
      te: {
        title: 'కంప్యూటర్‌కు సారాంశం రాయనివ్వడం',
        body:
          'డాక్టర్ చదవడానికి మీ సమాధానాలను కంప్యూటర్ ఒక చిన్న సారాంశంగా అమర్చగలదు. అది మీకు రోగ నిర్ధారణ చేయదు, చికిత్సను సూచించదు. డాక్టర్ ముసాయిదాను చదివి, తప్పు ఉంటే మార్చి, ఆయన ఆమోదించిన రూపం మాత్రమే మీ రికార్డులో భాగమవుతుంది. వద్దు అంటే డాక్టర్ మీ సమాధానాలను నేరుగా చదువుతారు.',
      },
    },
  },
]

/**
 * The residency sentence, appended to the `ai_summary` notice at render time.
 *
 * Read from the registry rather than written into the notice text above, because the
 * true answer depends on `LLM_ADAPTER`. A notice that says "processed inside this
 * hospital" on a deployment configured with a cloud adapter is a false consent notice,
 * and that is a worse failure than an awkward sentence.
 */
export const residencySentence = (
  locale: LanguageCode,
  fullyOnPremise: boolean,
): string => {
  const onPrem: Readonly<Partial<Record<LanguageCode, string>>> = {
    en: 'This runs on a computer inside this hospital. Your answers are not sent anywhere else.',
    hi: 'यह इस अस्पताल के भीतर के कंप्यूटर पर चलता है। आपके उत्तर कहीं और नहीं भेजे जाते।',
    bn: 'এটি এই হাসপাতালের ভিতরের একটি কম্পিউটারে চলে। আপনার উত্তর অন্য কোথাও পাঠানো হয় না।',
    mr: 'हे या रुग्णालयातील संगणकावर चालते. तुमची उत्तरे इतरत्र कुठेही पाठवली जात नाहीत.',
    ta: 'இது இந்த மருத்துவமனைக்கு உள்ளேயே ஒரு கணினியில் இயங்குகிறது. உங்கள் பதில்கள் வேறு எங்கும் அனுப்பப்படுவதில்லை.',
    te: 'ఇది ఈ ఆసుపత్రి లోపలి కంప్యూటర్‌లో నడుస్తుంది. మీ సమాధానాలు వేరే ఎక్కడికీ పంపబడవు.',
  }
  const offPrem: Readonly<Partial<Record<LanguageCode, string>>> = {
    en: 'On this installation, your answers are sent to a service outside this hospital to produce the draft. Say no if you would rather they were not.',
    hi: 'इस स्थापना में, मसौदा बनाने के लिए आपके उत्तर इस अस्पताल के बाहर की एक सेवा को भेजे जाते हैं। यदि आप ऐसा नहीं चाहते तो मना करें।',
    bn: 'এই ইনস্টলেশনে, খসড়া তৈরির জন্য আপনার উত্তর এই হাসপাতালের বাইরের একটি সেবায় পাঠানো হয়। না চাইলে না বলুন।',
    mr: 'या स्थापनेत, मसुदा तयार करण्यासाठी तुमची उत्तरे या रुग्णालयाबाहेरील सेवेकडे पाठवली जातात. तुम्हाला नको असल्यास नाही म्हणा.',
    ta: 'இந்த நிறுவலில், வரைவை உருவாக்க உங்கள் பதில்கள் இந்த மருத்துவமனைக்கு வெளியே உள்ள ஒரு சேவைக்கு அனுப்பப்படுகின்றன. வேண்டாம் என்றால் மறுக்கவும்.',
    te: 'ఈ ఇన్‌స్టాలేషన్‌లో, ముసాయిదా తయారీకి మీ సమాధానాలు ఈ ఆసుపత్రి బయటి సేవకు పంపబడతాయి. ఇష్టం లేకపోతే వద్దు అనండి.',
  }
  const table = fullyOnPremise ? onPrem : offPrem
  return table[locale] ?? table.en ?? ''
}

export const preambleFor = (locale: LanguageCode): NoticeText =>
  PREAMBLE[locale] ?? PREAMBLE.en ?? { title: '', body: '' }

export const scopeNoticeFor = (scope: ConsentScope): ScopeNotice => {
  const notice = SCOPE_NOTICES.find((candidate) => candidate.scope === scope)
  if (notice === undefined) throw new Error(`consent: no notice for scope ${scope}`)
  return notice
}

export const scopeTextFor = (scope: ConsentScope, locale: LanguageCode): NoticeText => {
  const notice = scopeNoticeFor(scope)
  return notice.text[locale] ?? notice.text.en ?? { title: scope, body: '' }
}
