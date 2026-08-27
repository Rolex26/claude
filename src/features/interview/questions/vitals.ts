import { FRAMEWORK, QUESTION_TYPE, SECTION, type Question } from '../types'

export const VITALS_QUESTIONS: readonly Question[] = [
  {
    key: 'vitals.weightKg',
    section: SECTION.vitals,
    type: QUESTION_TYPE.number,
    framework: [FRAMEWORK.dashavidha, FRAMEWORK.modern],
    required: false,
    voice: false,
    prompt: {
      en: 'If you know your weight, what is it?',
      hi: 'अगर आपको अपना वजन पता है, तो कितना है?',
      bn: 'আপনার ওজন জানা থাকলে, কত?',
      mr: 'तुमचे वजन माहीत असेल तर किती आहे?',
      ta: 'உங்கள் எடை தெரிந்திருந்தால், எவ்வளவு?',
      te: 'మీ బరువు తెలిస్తే, ఎంత?',
    },
    help: {
      en: 'Leave it blank if you are not sure. A guess is worse than nothing here.',
      hi: 'पक्का न हो तो खाली छोड़ दें। यहाँ अंदाजा कुछ न लिखने से बुरा है।',
      bn: 'নিশ্চিত না হলে ফাঁকা রাখুন। এখানে অনুমান কিছু না লেখার চেয়ে খারাপ।',
      mr: 'खात्री नसेल तर रिकामे ठेवा. येथे अंदाज काहीच न लिहिण्यापेक्षा वाईट.',
      ta: 'உறுதியாக இல்லாவிட்டால் காலியாக விடுங்கள். இங்கே ஊகம் ஒன்றுமில்லாததை விட மோசம்.',
      te: 'ఖచ్చితంగా తెలియకపోతే ఖాళీగా వదిలేయండి. ఇక్కడ ఊహ ఏమీ లేకపోవడం కంటే హానికరం.',
    },
    range: {
      min: 2,
      max: 300,
      unit: {
        en: 'kg',
        hi: 'किलो',
        bn: 'কেজি',
        mr: 'किलो',
        ta: 'கிலோ',
        te: 'కిలో',
      },
    },
  },

  {
    key: 'vitals.heightCm',
    section: SECTION.vitals,
    type: QUESTION_TYPE.number,
    framework: [FRAMEWORK.modern],
    required: false,
    voice: false,
    prompt: {
      en: 'If you know your height, what is it?',
      hi: 'अगर आपको अपनी लंबाई पता है, तो कितनी है?',
      bn: 'আপনার উচ্চতা জানা থাকলে, কত?',
      mr: 'तुमची उंची माहीत असेल तर किती आहे?',
      ta: 'உங்கள் உயரம் தெரிந்திருந்தால், எவ்வளவு?',
      te: 'మీ ఎత్తు తెలిస్తే, ఎంత?',
    },
    range: {
      min: 40,
      max: 250,
      unit: {
        en: 'cm',
        hi: 'सेंटीमीटर',
        bn: 'সেন্টিমিটার',
        mr: 'सेंटीमीटर',
        ta: 'சென்டிமீட்டர்',
        te: 'సెంటీమీటర్',
      },
    },
  },

  {
    key: 'vitals.lastBp',
    section: SECTION.vitals,
    type: QUESTION_TYPE.text,
    framework: [FRAMEWORK.modern],
    required: false,
    voice: false,
    prompt: {
      en: 'Do you remember your last blood pressure reading?',
      hi: 'आपको अपना पिछला ब्लड प्रेशर याद है?',
      bn: 'আপনার শেষ রক্তচাপের মাপ মনে আছে?',
      mr: 'तुमचे शेवटचे रक्तदाब मोजमाप आठवते?',
      ta: 'உங்கள் கடைசி இரத்த அழுத்த அளவு நினைவிருக்கிறதா?',
      te: 'మీ చివరి రక్తపోటు కొలత గుర్తుందా?',
    },
    help: {
      en: 'Something like 130 over 80. Skip it if you do not remember.',
      hi: 'जैसे 130 बटा 80। याद न हो तो छोड़ दें।',
      bn: 'যেমন ১৩০ বাই ৮০। মনে না থাকলে বাদ দিন।',
      mr: 'उदाहरणार्थ १३० वर ८०. आठवत नसेल तर वगळा.',
      ta: '130 / 80 போன்று. நினைவில் இல்லாவிட்டால் தவிர்க்கவும்.',
      te: '130 / 80 లాగా. గుర్తు లేకపోతే వదిలేయండి.',
    },
  },
]
