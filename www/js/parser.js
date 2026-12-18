/**
 * Egyptian Arabic / MSA / Franco-Arabic / English Natural Language Parser
 * tailored for daily expenses and anesthesiologist daily/monthly income.
 * Also supports optional Gemini / OpenAI API parsing with instant offline fallback.
 */

import {
  DEFAULT_EXPENSE_CATEGORIES,
  DEFAULT_INCOME_CATEGORIES,
  PAYMENT_METHODS,
  ANESTHESIA_TYPES,
  WORK_CONTEXT_RE,
  HOME_CONTEXT_RE,
  DELIVERY_CUE_RE,
  CREDIT_CARD_REPAYMENT_RE,
  AMBIGUOUS_LEARN_WORDS,
  SHEET_CATEGORY_ID_TO_NAME,
  defaultBucketForCategory,
  detectSubCategory,
  toIsoDate,
  uid
} from './data.js';
import { callGeminiGenerate, cleanApiKey } from './gemini.js';

/** Convert Eastern Arabic / Persian numerals to ASCII Western digits */
export function normalizeDigits(str) {
  return String(str || '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, ' ')
    .replace(/\u00A0/g, ' ')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/٬/g, ',');
}

/** Normalize Arabic text for robust keyword matching */
export function normalizeArabic(str) {
  return normalizeDigits(str)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // diacritics & tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

const EXPENSE_VERBS = [
  'صرفت', 'دفعت', 'جبت', 'اشتريت', 'شريت', 'حولت', 'بعت', 'اتغديت', 'تغديت', 'اتعشيت', 'تعشيت',
  'فطرت', 'اكلت', 'شربت', 'ركبت', 'فولت', 'شحنت', 'غسلت', 'صلحت', 'جددت', 'اشتركت', 'حجزت',
  'تبرعت', 'اتبرعت', 'طلعت', 'سلفت', 'سددت', 'سداد', 'تسديد', 'خصم', 'اتخصم', 'مصاريف', 'مصروف', 'فاتوره',
  'paid', 'spent', 'bought', 'cost'
];

const INCOME_VERBS = [
  'قبضت', 'استلمت', 'اخدت', 'خدت', 'اتحولي', 'تحولي', 'اتحول', 'نزل', 'نزلي', 'نزلني',
  'دخلتلي', 'دخلي', 'جالي', 'جالنا', 'كسبت', 'حصلت', 'اتحصل', 'اتحصلت', 'عملت', 'اشتغلت',
  'غطيت', 'خدرت', 'سهرت', 'earned', 'received', 'income', 'salary', 'got paid'
];

const PENDING_PATTERNS = [
  /(?:^|\s)(?:اجل|مؤجل|مؤجله|معلق|معلقه|مستحق|مستحقات|آجل)(?=\s|$|[.,،!])/,
  /لسه\s*(?:متحصل|ماتحصل|مدفع|مادفع|ما\s*اتحصل|مقبض|ماقبض|منزل|مانزل|مخد|ماخد|مأخد)/,
  /(?:متحصلش|متحصلتش|متحصلوش|ماتحصلش|ماتحصلتش|مدفعش|مقبضتش|مخدتش|على الحساب|علي الحساب|بالاجل|شكك)/,
  /\b(?:pending|unpaid|due|owed|later)\b/
];

const NON_AMOUNT_PATTERNS = [
  // Fuel octane 80 / 92 / 95 when immediately after بنزين
  /(?:بنزين|سولار|تفويل|فولت)\s+(80|92|95)(?=\s|$|[.,،!])/,
  // Charity hospital code 57357 / 500500
  /(?:^|\s)(57357|500500)(?=\s|$|[.,،!])/,
  // Card / account suffix numbers (Arabic & English): "المنتهيه ب 2019", "ending with 2019", "****9842"
  /(?:المنتهيه?|منتهيه?|تنتهي)\s*(?:ب|برقم)?\s*[*•xX\-]*(\d{2,6})(?=\s|$|[.,،!])/,
  /(?:ending\s*(?:with|in)?|last\s*4|card\s*(?:no\.?|#|ending)?|acct?\.?\s*(?:no\.?|#|ending)?)\s*[*•xX\-]*(\d{2,6})(?=\s|$|[.,،!])/i,
  /(?:بطاقه|بطاقتكم|بطاقتك|كارت|حساب|حسابكم|حسابك)\s*(?:الا[ئي]تمانيه|الخصم)?\s*(?:رقم|#)\s*[*•xX\-]*(\d{2,6})(?=\s|$|[.,،!])/,
  /[*•●▪◦·xX]{2,}\s*(\d{2,6})/,
  // Egyptian bank hotlines & phone/ref/OTP numbers
  /(?:اتصل|للاستفسار|خدمه\s*العملاء|call|hotline)[^\n]{0,20}\b(1\d{4})\b/i,
  /(?:مرجع|كود|رمز|رقم\s*(?:العمليه|المرجع|الفاتوره|الطلب)|ref|auth|otp)\s*[:.#\-]?\s*(\d{4,})/i,
  /(?:^|\s)(01[0125]\d{8})(?=\s|$|[.,،!])/,
  // Shift durations: 12 ساعة / 24 ساعة / 6 ساعات / 48 ساعة
  /(?:^|\s)(\d{1,2})\s*(?:ساعه|ساعات|س|hr|hrs|hour|hours)(?=\s|$|[.,،!])/,
  // Case counts: 3 حالات / 2 عملية / 5 عمليات
  /(?:^|\s)(\d{1,2})\s*(?:حاله|حالات|عمليه|عمليات|لسته|لستات|كشف|كشوفات|مريض|مرضي|شيفت|شيفتات|نبطشيه|نبطشيات|cases?|lists?|shifts?)(?=\s|$|[.,،!])/
];

/**
 * Replaces common Egyptian spoken Arabic number phrases with numeric literals
 * so the main amount extractor handles phrases like "ألف ونص ايجار" or "ميتين ونص اوبر".
 */
function replaceSpokenArabicNumbers(text) {
  let s = normalizeDigits(text);

  // Shorthand k notation: 2.5k -> 2500, 3k -> 3000
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*[kK]\b/g, (_, n) => String(Math.round(parseFloat(n) * 1000)));

  // Normalize variants only during spoken number detection using regexes covering alef/taa marbouta
  const rules = [
    // "3 ونص الف" / "2 ونص ألف"
    [/(\d+)\s*و\s*نص(?:ف)?\s*(?:ألف|الف|آلاف|الاف)/g, (_, n) => String(Math.round((parseFloat(n) + 0.5) * 1000))],
    // "3 الاف" / "5 آلاف" / "10 الف"
    [/(\d+(?:\.\d+)?)\s*(?:ألف|الف|آلاف|الاف)(?:\s*و\s*نص(?:ف)?)?/g, (m, n) => {
      const hasHalf = /نص/.test(m);
      return String(Math.round((parseFloat(n) + (hasHalf ? 0.5 : 0)) * 1000));
    }],
    // "ألفين ونص" / "الفين و نص"
    [/(?:^|\s)(?:ألفين|الفين)\s*و\s*نص(?:ف)?(?=\s|$|[،,.])/g, ' 2500'],
    [/(?:^|\s)(?:ألفين|الفين)(?=\s|$|[،,.])/g, ' 2000'],
    // "تلات/اربع/خمس/ست/سبع/تمن/تسع/عشر الاف"
    [/(?:^|\s)(?:تلات|تلاتة|ثلاث|ثلاثة)\s*(?:آلاف|الاف|ألف|الف)(?:\s*و\s*نص(?:ف)?)?(?=\s|$|[،,.])/g, (m) => /نص/.test(m) ? ' 3500' : ' 3000'],
    [/(?:^|\s)(?:أربع|اربع|أربعة|اربعة)\s*(?:آلاف|الاف|ألف|الف)(?:\s*و\s*نص(?:ف)?)?(?=\s|$|[،,.])/g, (m) => /نص/.test(m) ? ' 4500' : ' 4000'],
    [/(?:^|\s)(?:خمس|خمسة)\s*(?:آلاف|الاف|ألف|الف)(?:\s*و\s*نص(?:ف)?)?(?=\s|$|[،,.])/g, (m) => /نص/.test(m) ? ' 5500' : ' 5000'],
    [/(?:^|\s)(?:ست|ستة)\s*(?:آلاف|الاف|ألف|الف)(?:\s*و\s*نص(?:ف)?)?(?=\s|$|[،,.])/g, (m) => /نص/.test(m) ? ' 6500' : ' 6000'],
    [/(?:^|\s)(?:سبع|سبعة)\s*(?:آلاف|الاف|ألف|الف)(?:\s*و\s*نص(?:ف)?)?(?=\s|$|[،,.])/g, (m) => /نص/.test(m) ? ' 7500' : ' 7000'],
    [/(?:^|\s)(?:تمن|ثمان|تمانية|ثمانية)\s*(?:آلاف|الاف|ألف|الف)(?:\s*و\s*نص(?:ف)?)?(?=\s|$|[،,.])/g, (m) => /نص/.test(m) ? ' 8500' : ' 8000'],
    [/(?:^|\s)(?:تسع|تسعة)\s*(?:آلاف|الاف|ألف|الف)(?:\s*و\s*نص(?:ف)?)?(?=\s|$|[،,.])/g, (m) => /نص/.test(m) ? ' 9500' : ' 9000'],
    [/(?:^|\s)(?:عشر|عشرة)\s*(?:آلاف|الاف|ألف|الف)(?:\s*و\s*نص(?:ف)?)?(?=\s|$|[،,.])/g, (m) => /نص/.test(m) ? ' 10500' : ' 10000'],
    // "ألف و خمسمية" / "ألف وميتين" / "ألف ونص" / "نص ألف"
    [/(?:^|\s)نص(?:ف)?\s*(?:ألف|الف)(?=\s|$|[،,.])/g, ' 500'],
    [/(?:^|\s)ربع\s*(?:ألف|الف)(?=\s|$|[،,.])/g, ' 250'],
    [/(?:^|\s)(?:ألف|الف)\s*و\s*(?:نص(?:ف)?|خمسمي[ةه]|خمسمائ[ةه])(?=\s|$|[،,.])/g, ' 1500'],
    [/(?:^|\s)(?:ألف|الف)\s*و\s*(?:ربع|ميتين\s*وخمسين)(?=\s|$|[،,.])/g, ' 1250'],
    [/(?:^|\s)(?:ألف|الف)\s*و\s*(?:ميتين|مائتين)(?=\s|$|[،,.])/g, ' 1200'],
    [/(?:^|\s)(?:ألف|الف)\s*و\s*(?:تلتمي[ةه]|ثلاثمائ[ةه])(?=\s|$|[،,.])/g, ' 1300'],
    [/(?:^|\s)(?:ألف|الف)\s*و\s*(?:ربعمي[ةه]|اربعمائ[ةه])(?=\s|$|[،,.])/g, ' 1400'],
    [/(?:^|\s)(?:ألف|الف)\s*و\s*(?:ستمي[ةه]|ستمائ[ةه])(?=\s|$|[،,.])/g, ' 1600'],
    [/(?:^|\s)(?:ألف|الف)\s*و\s*(?:سبعمي[ةه]|سبعمائ[ةه])(?=\s|$|[،,.])/g, ' 1700'],
    [/(?:^|\s)(?:ألف|الف)\s*و\s*(?:تمنمي[ةه]|ثمانمائ[ةه])(?=\s|$|[،,.])/g, ' 1800'],
    [/(?:^|\s)(?:ألف|الف)\s*و\s*(?:تسعمي[ةه]|تسعمائ[ةه])(?=\s|$|[،,.])/g, ' 1900'],
    [/(?:^|\s)(?:ألف|الف)\s*و\s*(?:مي[ةه]|مائ[ةه])(?=\s|$|[،,.])/g, ' 1100'],
    [/(?:^|\s)(?:ألف|الف)(?=\s|$|[،,.])/g, ' 1000'],
    // Hundreds + optional "ونص" (+50)
    [/(?:^|\s)(?:تسعمي[ةه]|تسعمائ[ةه])(?:\s*و\s*نص(?:ف)?)?(?=\s|$|[،,.])/g, (m) => /نص/.test(m) ? ' 950' : ' 900'],
    [/(?:^|\s)(?:تمنمي[ةه]|ثمانمائ[ةه])(?:\s*و\s*نص(?:ف)?)?(?=\s|$|[،,.])/g, (m) => /نص/.test(m) ? ' 850' : ' 800'],
    [/(?:^|\s)(?:سبعمي[ةه]|سبعمائ[ةه])(?:\s*و\s*نص(?:ف)?)?(?=\s|$|[،,.])/g, (m) => /نص/.test(m) ? ' 750' : ' 700'],
    [/(?:^|\s)(?:ستمي[ةه]|ستمائ[ةه])(?:\s*و\s*نص(?:ف)?)?(?=\s|$|[،,.])/g, (m) => /نص/.test(m) ? ' 650' : ' 600'],
    [/(?:^|\s)(?:خمسمي[ةه]|خمسمائ[ةه])(?:\s*و\s*نص(?:ف)?)?(?=\s|$|[،,.])/g, (m) => /نص/.test(m) ? ' 550' : ' 500'],
    [/(?:^|\s)(?:ربعمي[ةه]|اربعمائ[ةه]|أربعمائ[ةه])(?:\s*و\s*نص(?:ف)?)?(?=\s|$|[،,.])/g, (m) => /نص/.test(m) ? ' 450' : ' 400'],
    [/(?:^|\s)(?:تلتمي[ةه]|ثلاثمي[ةه]|ثلاثمائ[ةه])(?:\s*و\s*نص(?:ف)?)?(?=\s|$|[،,.])/g, (m) => /نص/.test(m) ? ' 350' : ' 300'],
    [/(?:^|\s)(?:ميتين|متين|مائتين)(?:\s*و\s*نص(?:ف)?)?(?=\s|$|[،,.])/g, (m) => /نص/.test(m) ? ' 250' : ' 200'],
    [/(?:^|\s)(?:ميتين|متين)\s*و\s*(?:خمسين|50)(?=\s|$|[،,.])/g, ' 250'],
    [/(?:^|\s)(?:بـ?\s*)?(?:مي[ةه]|مائ[ةه])\s*و\s*(?:نص(?:ف)?|خمسين|50)(?=\s|$|[،,.])/g, ' 150'],
    [/(?:^|\s)(?:بـ?\s*)?(?:مي[ةه]|مائ[ةه])\s*و\s*(?:عشرين|20)(?=\s|$|[،,.])/g, ' 120'],
    [/(?:^|\s)(?:بـ?\s*)?(?:مي[ةه]|مائ[ةه])(?=\s|$|[،,.])/g, ' 100'],
    // "بـ خمسين" / standalone tens
    [/(?:^|\s)(?:بـ?\s*)?(?:تسعين)(?=\s|$|[،,.])/g, ' 90'],
    [/(?:^|\s)(?:بـ?\s*)?(?:تمانين|ثمانين)(?=\s|$|[،,.])/g, ' 80'],
    [/(?:^|\s)(?:بـ?\s*)?(?:سبعين)(?=\s|$|[،,.])/g, ' 70'],
    [/(?:^|\s)(?:بـ?\s*)?(?:ستين)(?=\s|$|[،,.])/g, ' 60'],
    [/(?:^|\s)(?:بـ?\s*)?(?:خمسين)(?=\s|$|[،,.])/g, ' 50'],
    [/(?:^|\s)(?:بـ?\s*)?(?:اربعين|أربعين)(?=\s|$|[،,.])/g, ' 40'],
    [/(?:^|\s)(?:بـ?\s*)?(?:تلاتين|ثلاثين)(?=\s|$|[،,.])/g, ' 30'],
    [/(?:^|\s)(?:بـ?\s*)?(?:عشرين)(?=\s|$|[،,.])/g, ' 20'],
    [/(?:^|\s)(?:بـ?\s*)?(?:خمستاشر|خمسطاشر|خمسة عشر)(?=\s|$|[،,.])/g, ' 15'],
    // Compound "<hundreds> و <tens>" when already converted: "200 و 50" -> "250", "1000 و 500" -> "1500"
    [/\b([1-9]000)\s*و\s*([1-9]00)\b/g, (_, a, b) => String(Number(a) + Number(b))],
    [/\b([1-9]00)\s*و\s*([1-9]0)\b/g, (_, a, b) => String(Number(a) + Number(b))]
  ];

  for (const [rx, repl] of rules) {
    s = s.replace(rx, repl);
  }
  return s.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
}

/**
 * Extracts explicit or relative Arabic/English dates from a clause
 * and returns { date: 'YYYY-MM-DD' | null, cleaned: string }.
 */
export function extractDate(text, refDate = new Date()) {
  const base = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
  const curYY = base.getFullYear() % 100;
  let s = normalizeDigits(text);
  let found = null;

  const shiftDays = (n) => {
    const d = new Date(base);
    d.setDate(d.getDate() + n);
    return toIsoDate(d);
  };

  // Explicit 4-digit-year ISO date: 2026-12-05 or 2026/12/05 or 2026.12.05
  const isoM = s.match(/(?:يوم\s+|بتاريخ\s+)?\b(20\d{2})[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])\b/);
  if (isoM) {
    found = `${isoM[1]}-${isoM[2].padStart(2, '0')}-${isoM[3].padStart(2, '0')}`;
    s = s.replace(isoM[0], ' ');
    return { date: found, cleaned: s.replace(/\s+/g, ' ').trim() };
  }

  // 3-part numeric date: DD/MM/YYYY, DD-MM-YY, or Egyptian bank YY-MM-DD (e.g. "26-12-09" -> 2026-12-09!)
  const triM = s.match(/(?:يوم\s+|بتاريخ\s+)?\b(\d{1,2})(?:\s*([-/])\s*(\d{1,2})\s*\2\s*|\.(\d{1,2})\.)(20\d{2}|\d{2})\b/);
  if (triM) {
    const a = Number(triM[1]);
    const b = Number(triM[3] || triM[4]);
    const rawC = triM[5];
    const c = Number(rawC);
    const isNearCurYY = (n) => n >= 20 && n <= 35 && Math.abs(n - curYY) <= 3;

    let yr = null, mon = null, day = null;
    if (rawC.length === 4) {
      yr = c;
      if (b >= 1 && b <= 12 && a >= 1 && a <= 31) { day = a; mon = b; }
      else if (a >= 1 && a <= 12 && b >= 1 && b <= 31) { mon = a; day = b; }
    } else if (c === curYY && b >= 1 && b <= 12 && a >= 1 && a <= 31) {
      // Explicit DD-MM-YY matching current year (e.g. 09-12-26 or 25-12-26)
      yr = 2000 + c;
      mon = b;
      day = a;
    } else if ((a === curYY || (isNearCurYY(a) && !isNearCurYY(c))) && b >= 1 && b <= 12 && c >= 1 && c <= 31) {
      // Egyptian bank SMS YY-MM-DD (e.g. 26-12-09 or 26-12-25 => 2026-12-09 / 2026-12-25)
      yr = 2000 + a;
      mon = b;
      day = c;
    } else if (b >= 1 && b <= 12 && a >= 1 && a <= 31) {
      yr = 2000 + c;
      mon = b;
      day = a;
    } else if (a >= 1 && a <= 12 && b >= 1 && b <= 31) {
      yr = 2000 + c;
      mon = a;
      day = b;
    }

    if (yr && mon && day) {
      found = `${yr}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      s = s.replace(triM[0], ' ');
      return { date: found, cleaned: s.replace(/\s+/g, ' ').trim() };
    }
  }

  // 2-part DD/MM or DD-MM without year (never '.' so decimal prices cannot match)
  const dmM = s.match(/(?:يوم\s+|بتاريخ\s+)?\b(0?[1-9]|[12]\d|3[01])[-/](0?[1-9]|1[0-2])\b/);
  if (dmM) {
    const day = dmM[1].padStart(2, '0');
    const mon = dmM[2].padStart(2, '0');
    found = `${base.getFullYear()}-${mon}-${day}`;
    s = s.replace(dmM[0], ' ');
    return { date: found, cleaned: s.replace(/\s+/g, ' ').trim() };
  }

  // Relative Arabic / English phrases (longest first!)
  const relRules = [
    [/(?:^|\s)(?:اول|أول)\s*(?:امبارح|امس|أمس|البارح|البارحه)(?=\s|$|[،,.])/, -2],
    [/(?:^|\s)(?:قبل)\s*(?:امبارح|امس|أمس)(?=\s|$|[،,.])/, -2],
    [/(?:^|\s)(?:امبارح|إمبارح|امس|أمس|البارح|البارحه|yesterday)(?=\s|$|[،,.])/i, -1],
    [/(?:^|\s)(?:النهارده|النهاردة|النهرده|انهارده|اليوم|today)(?=\s|$|[،,.])/i, 0],
    [/(?:^|\s)(?:من|قبل)\s*(\d{1,2})\s*(?:يوم|ايام|أيام)(?=\s|$|[،,.])/, 'back'],
    [/(?:^|\s)(?:من|قبل)\s*يومين(?=\s|$|[،,.])/, -2],
    [/(?:^|\s)(?:من|قبل)\s*اسبوع(?=\s|$|[،,.])/, -7]
  ];

  const norm = normalizeArabic(s);
  for (const [rx, delta] of relRules) {
    const m = norm.match(rx);
    if (m) {
      if (delta === 'back') found = shiftDays(-Math.min(60, Number(m[1]) || 0));
      else found = shiftDays(delta);
      // Strip matching word loosely from original text
      s = s
        .replace(/(?:أول|اول|قبل)\s*(?:إمبارح|امبارح|أمس|امس|البارح[ةه]?)/g, ' ')
        .replace(/(?:إمبارح|امبارح|أمس|امس|البارح[ةه]?|yesterday)/gi, ' ')
        .replace(/(?:النهارد[ةه]|النهرد[ةه]|انهارد[ةه]|اليوم|today)/gi, ' ')
        .replace(/(?:من|قبل)\s*(?:\d{1,2}\s*(?:يوم|أيام|ايام)|يومين|[أا]سبوع)/g, ' ');
      return { date: found, cleaned: s.replace(/\s+/g, ' ').trim() };
    }
  }

  // Weekday mention: "يوم الخميس" / "الخميس اللي فات"
  const weekdays = [
    ['الاحد', 0], ['احد', 0], ['الحد', 0],
    ['الاثنين', 1], ['الاتنين', 1],
    ['الثلاثاء', 2], ['التلات', 2],
    ['الاربعاء', 3], ['الاربع', 3],
    ['الخميس', 4],
    ['الجمعه', 5],
    ['السبت', 6]
  ];
  for (const [wd, idx] of weekdays) {
    const rx = new RegExp(`(?:^|\\s)(?:يوم\\s+)?${wd}(?:\\s+(?:اللي فات|الماضي))?(?=\\s|$|[،,.])`);
    if (rx.test(norm)) {
      let diff = base.getDay() - idx;
      if (diff <= 0) diff += 7;
      found = shiftDays(-diff);
      s = s.replace(
        new RegExp(`(?:يوم\\s+)?(?:ال[أاإ]?حد|الحد|ال[أاإ]?ثنين|الاتنين|الثلاثاء|التلات|ال[أاإ]?ربعاء|ال[أاإ]?ربع|الخميس|الجمع[ةه]|السبت)(?:\\s+(?:اللي\\s+فات|الماضي))?`, 'g'),
        ' '
      );
      return { date: found, cleaned: s.replace(/\s+/g, ' ').trim() };
    }
  }

  return { date: null, cleaned: s };
}

/** Extract payment method from a clause */
function extractPaymentMethod(text) {
  const norm = normalizeArabic(text);
  const isCreditRepay = CREDIT_CARD_REPAYMENT_RE.test(norm);
  // Check multi-word keywords first
  const candidates = [];
  for (const pm of PAYMENT_METHODS) {
    // For credit card repayments ("سداد بطاقة ائتمانية / سددت الكريديت"), the card is the TARGET being paid off, NOT deferred credit debt!
    if (isCreditRepay && (pm.id === 'credit' || pm.id === 'card')) continue;
    for (const kw of pm.keywords) {
      candidates.push({ id: pm.id, kw: normalizeArabic(kw) });
    }
  }
  candidates.sort((a, b) => b.kw.length - a.kw.length);

  for (const c of candidates) {
    const escaped = c.kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Require boundary so "بنك" doesn't match inside unrelated words, allow "بـ" prefix
    const rx = new RegExp(`(?:^|\\s|ب|بال)${escaped}(?=\\s|$|[.,،!])`);
    if (rx.test(norm)) {
      return { method: c.id, matched: c.kw };
    }
  }
  if (isCreditRepay) return { method: 'bank', matched: null };
  return { method: null, matched: null };
}

/** Extract case count (e.g., "3 حالات", "حالتين", "عملية") */
function extractCaseCount(text) {
  const norm = normalizeArabic(text);
  const numM = norm.match(/(?:^|\s)(\d{1,2})\s*(?:حاله|حالات|عمليه|عمليات|cases?|surgeries)(?=\s|$|[،,.!])/);
  if (numM) return Number(numM[1]);
  if (/(?:^|\s)(?:حالتين|عمليتين)(?=\s|$|[،,.])/.test(norm)) return 2;
  if (/(?:^|\s)(?:تلات|ثلاث)\s*(?:حالات|عمليات)/.test(norm)) return 3;
  if (/(?:^|\s)(?:اربع)\s*(?:حالات|عمليات)/.test(norm)) return 4;
  if (/(?:^|\s)(?:خمس)\s*(?:حالات|عمليات)/.test(norm)) return 5;
  if (/(?:^|\s)(?:ست)\s*(?:حالات|عمليات)/.test(norm)) return 6;
  if (/(?:^|\s)(?:حاله|عمليه)(?=\s|$|[،,.])/.test(norm)) return 1;
  return 0;
}

/** Extract anesthesia type */
function extractAnesthesiaType(text) {
  const norm = normalizeArabic(text);
  for (const at of ANESTHESIA_TYPES) {
    for (const kw of at.keywords) {
      const nkw = normalizeArabic(kw);
      const rx = new RegExp(`(?:^|\\s)${nkw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$|[،,.])`);
      if (rx.test(norm)) return at.id;
    }
  }
  return '';
}

/** Extract hospital / medical center name (separates تدخلات مستشفى الصفا from مرتب مستشفى الصفا) */
function extractHospital(text, knownHospitals = [], category = '') {
  const norm = normalizeArabic(text);
  const isSal = category === 'salary' || /مرتب|راتب|salary|payroll/.test(norm);

  // Shorthand aliases for frequent hospitals
  const aliases = [
    [['الاكاديميه المصريه للعيون', 'اكاديميه العيون', 'الاكاديميه'], 'الأكاديمية المصرية للعيون'],
  ];
  for (const [keys, canonical] of aliases) {
    if (keys.some((k) => norm.includes(k))) return canonical;
  }

  // 1. Direct match against user's known hospitals (longest first)
  const sorted = [...knownHospitals].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const h of sorted) {
    const nh = normalizeArabic(h);
    if (nh.length >= 3 && norm.includes(nh)) {
      return h;
    }
  }

  // 2. Pattern: مستشفى / مركز / عيادة <1-3 words> until price/keyword boundary
  const stopWords = '(?:بـ?\\s*\\d|\\d|جنيه|ج\\.م|ريال|درهم|دولار|كاش|انستاباي|إنستاباي|فيزا|كريديت|كريدت|تحويل|فودافون|آجل|اجل|معلق|مؤجل|لسه|متحصل|و(?:جبت|صرفت|دفعت)|$|[،,.;!])';
  const rx = new RegExp(`(?:مستشف[يى]|مركز|مجمع|عياد[ةه])\\s+([\\u0600-\\u06FFa-zA-Z]+(?:\\s+[\\u0600-\\u06FFa-zA-Z]+){0,2}?)(?=\\s+${stopWords}|${stopWords})`);
  const m = text.match(rx);
  if (m && m[1]) {
    const candidate = m[1].replace(/(?:^|\s)(?:في|من|على|علي|ب|بـ)(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
    if (candidate.length >= 2) {
      const prefix = m[0].startsWith('مركز') ? 'مركز ' : (m[0].startsWith('عياد') ? 'عيادة ' : '');
      return `${prefix}${candidate}`.trim();
    }
  }

  return '';
}

/** Mask non-amount numbers (case counts, shift hours, fuel octane, 57357) with spaces of same length */
function getAmountCandidates(text) {
  let work = normalizeDigits(text);
  // Normalize thousand-separator commas inside numbers: 1,500 -> 1500, 14,500.50 -> 14500.50
  work = work.replace(/(\d),(\d{3})(?!\d)/g, '$1$2');
  const norm = normalizeArabic(work);

  const ignoredValues = new Set();
  const maskedIndices = [];

  // Mask full numeric dates (2026-12-09, 26-12-09, 09/12/2026, 09.12.2026) & times so splitIntoClauses never mistakes them for amounts
  const dateMaskPatterns = [
    /\b(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\b/g,
    /\b(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})\b/g,
    /\b(\d{1,2}[-/]\d{1,2})\b/g,
    /\b(\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:am|pm|ص|م))?)\b/gi,
    /\b(\d{1,2}\.\d{2}\s*(?:am|pm|ص|م))\b/gi
  ];
  for (const drx of dateMaskPatterns) {
    let dm;
    while ((dm = drx.exec(norm)) !== null) {
      maskedIndices.push([dm.index, dm.index + dm[0].length]);
    }
  }

  for (const rx of NON_AMOUNT_PATTERNS) {
    const grx = new RegExp(rx.source, 'gi');
    let m;
    while ((m = grx.exec(norm)) !== null) {
      if (m[1]) {
        const subIdx = m[0].indexOf(m[1]);
        const start = m.index + subIdx;
        maskedIndices.push([start, start + m[1].length]);
        ignoredValues.add(`${m[1]}@${start}`);
      }
    }
  }

  const isMasked = (idx, len) => maskedIndices.some(([a, b]) => idx < b && idx + len > a);

  const candidates = [];
  const numRx = /(?:(بـ?|ب)\s*)?(\d+(?:\.\d{1,2})?)\s*(جنيه|ج\.م|جم|ج|ريال|ر\.س|درهم|د\.إ|دولار|\$|egp|sar|aed|usd|le)?/gi;
  let m;
  while ((m = numRx.exec(norm)) !== null) {
    const rawNum = m[2];
    const numStart = m.index + m[0].indexOf(rawNum);
    if (isMasked(numStart, rawNum.length)) continue;
    const val = parseFloat(rawNum);
    if (!Number.isFinite(val) || val <= 0) continue;

    // Score candidate likelihood of being the monetary amount
    let score = 1;
    if (m[1]) score += 4; // preceded by ب / بـ (e.g. "ب 250", "ب80")
    if (m[3]) score += 5; // followed by currency ("جنيه", "ج.م", "ريال")
    if (val >= 10) score += 1;
    if (val >= 50) score += 1;

    candidates.push({
      val,
      raw: rawNum,
      fullMatch: m[0],
      index: numStart,
      hasCurrency: Boolean(m[3]),
      hasBi: Boolean(m[1]),
      score
    });
  }

  return { candidates, normalized: norm, work };
}

/**
 * Smartly splits a multi-item Arabic message into individual transaction clauses
 * without breaking phrases like "خضار وفواكه ب 340" or "شاي وقهوة ب 80".
 */
function splitIntoClauses(rawText) {
  let text = replaceSpokenArabicNumbers(rawText);
  // First split on hard delimiters: newline, commas, semicolons, plus, pipe
  const rawHardParts = text
    .split(/[\n\r،,;؛+|]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  // Merge short amount-less context/modifier fragments (e.g. "200 غدا، في الشغل" or wrapped bank SMS lines)
  // onto their adjacent numbered clause instead of discarding them!
  const hardParts = [];
  for (let i = 0; i < rawHardParts.length; i++) {
    const part = rawHardParts[i];
    const hasAmt = getAmountCandidates(part).candidates.length > 0;
    if (!hasAmt && part.length <= 75) {
      const normPart = normalizeArabic(part);
      const wordCnt = normPart.split(/\s+/).filter(Boolean).length;
      const isSmsContinuation = wordCnt <= 10 && /(?:الا[ئي]تماني|المنتهي|تنتهي|بتاريخ|ending|credit\s*card|debit\s*card)/i.test(normPart);
      const isCtxTail = isSmsContinuation || (wordCnt <= 4 && (
        WORK_CONTEXT_RE.test(part)
        || HOME_CONTEXT_RE.test(part)
        || DELIVERY_CUE_RE.test(part)
        || Boolean(extractPaymentMethod(part).method)
        || PENDING_PATTERNS.some((rx) => rx.test(normPart))
        || wordCnt <= 2
      ));
      if (isCtxTail && hardParts.length > 0 && getAmountCandidates(hardParts[hardParts.length - 1]).candidates.length > 0) {
        hardParts[hardParts.length - 1] = `${hardParts[hardParts.length - 1]} ${part}`.trim();
        continue;
      }
      if (isCtxTail && i + 1 < rawHardParts.length && getAmountCandidates(rawHardParts[i + 1]).candidates.length > 0) {
        rawHardParts[i + 1] = `${part} ${rawHardParts[i + 1]}`.trim();
        continue;
      }
    }
    hardParts.push(part);
  }

  const verbAlternation = [...EXPENSE_VERBS, ...INCOME_VERBS]
    .filter((v) => v.length >= 3)
    .sort((a, b) => b.length - a.length)
    .join('|');

  const clauses = [];

  for (const part of hardParts) {
    // Split on explicit connector phrases ("وكمان", "وبعدين", "وغيره", "و برضو", "و" + action verb)
    let tmp = part
      .replace(/\s+و\s*(?:كمان|بعدين|بعدها|ايضا|أيضا|أيضاً|برضو|برضه|كذلك)\s+/g, ' ||| ')
      .replace(/\s+ث[مم]\s+/g, ' ||| ');

    // Split on "و<verb>" when there is already a number before it
    const verbSplitRx = new RegExp(`(\\d[^|]*?)\\s+و\\s*(?=(?:${verbAlternation})(?:\\s|$))`, 'gi');
    // Use normalized mirror to find positions safely? Handle alef/taa variants in regex directly:
    const looseVerbAlts = 'جبت|صرفت|دفعت|اشتريت|شريت|حولت|بعت|اتغديت|تغديت|اتعشيت|تعشيت|فطرت|[أا]كلت|شربت|ركبت|فولت|شحنت|غسلت|صلحت|جددت|اشتركت|حجزت|تبرعت|اتبرعت|طلعت|سلفت|سددت|قبضت|استلمت|[أا]خدت|خدت|اتحولي|عملت|اشتغلت|غطيت|حصلت|نزل(?:لي|ي)?';
    const looseRx = new RegExp(`(\\d+[^|]*?)\\s+و\\s*(?=(?:${looseVerbAlts})(?:\\s|$))`, 'g');
    let prev;
    do {
      prev = tmp;
      tmp = tmp.replace(looseRx, '$1 ||| ');
    } while (tmp !== prev);

    // Silence unused var warning
    void verbSplitRx;
    void verbAlternation;

    const midParts = tmp.split(' ||| ').map((s) => s.trim()).filter(Boolean);

    // Further split any sub-part that still contains 2+ amount candidates separated by "و"
    for (const mp of midParts) {
      const { candidates } = getAmountCandidates(mp);
      if (candidates.length <= 1) {
        clauses.push(mp);
        continue;
      }

      // Split on " و" or " و " between consecutive amount candidates
      const pieces = [];
      let cursor = 0;
      const normMp = normalizeArabic(mp);

      for (let i = 0; i < candidates.length - 1; i++) {
        const curC = candidates[i];
        const nextC = candidates[i + 1];
        const afterCur = curC.index + curC.raw.length;
        const between = normMp.slice(afterCur, nextC.index);

        // Find a standalone " و" / " و " inside `between` (including trailing " و " right before nextC!)
        // Prefer the LAST " و" when curC is amount-first ("250 بنزين وقهوة 80" or "200 غدا في الشغل و 400 بنزين")
        // or the FIRST " و" when curC is item-first ("غدا 190 وركنة 30")
        const wMatches = [...between.matchAll(/\s+و(?=\s*\S|\s*$)/g)];
        if (wMatches.length > 0) {
          // Heuristic: if text before curC has no descriptive word (amount-first like "1500 كهرباء ونت 450"), take last " و"
          const beforeCur = normMp.slice(cursor, curC.index).replace(/(?:صرفت|دفعت|جبت|اشتريت|قبضت|امبارح|اليوم|النهارده|ب|بـ)/g, '').trim();
          const chosen = beforeCur.length === 0 ? wMatches[wMatches.length - 1] : wMatches[0];
          const splitPos = afterCur + chosen.index;
          pieces.push(mp.slice(cursor, splitPos).trim());
          // Skip leading whitespace and the conjunction "و"
          let nextStart = splitPos;
          while (nextStart < mp.length && /\s/.test(mp[nextStart])) nextStart++;
          if (mp[nextStart] === 'و') nextStart++;
          while (nextStart < mp.length && /\s/.test(mp[nextStart])) nextStart++;
          cursor = nextStart;
        }
      }
      if (cursor < mp.length) {
        pieces.push(mp.slice(cursor).trim());
      }
      for (const pc of pieces) {
        if (pc) clauses.push(pc);
      }
    }
  }

  return clauses;
}

/** Score a clause against all categories (plus user-learned keywords) */
export function classifyClause(
  text,
  {
    expenseCategories = DEFAULT_EXPENSE_CATEGORIES,
    incomeCategories = DEFAULT_INCOME_CATEGORIES,
    learnedKeywords = {},
    hintType = null
  } = {}
) {
  const norm = normalizeArabic(text);
  const words = norm.split(/[\s،,.;:!?()\-_/\\]+/).filter(Boolean);

  const buildExpenseResult = (expCat, confidence = 0.9) => {
    const allocBucket = expCat === 'fuel'
      ? 'fuel'
      : (expCat === 'work' || expCat === 'car_maint')
        ? 'pro'
        : (expCat === 'home_delivery' || expCat === 'leisure')
          ? 'leisure'
          : defaultBucketForCategory(expCat, text);
    const subCategory = detectSubCategory(expCat, text);
    const sheetCategory = SHEET_CATEGORY_ID_TO_NAME[expCat] || expenseCategories.find((c) => c.id === expCat)?.name || '';
    return { type: 'expense', category: expCat, subCategory, sheetCategory, allocBucket, confidence };
  };

  // Explicit verb signals
  let incomeSignal = 0;
  let expenseSignal = 0;
  for (const v of INCOME_VERBS) {
    const nv = normalizeArabic(v);
    if (new RegExp(`(?:^|\\s)${nv}(?=\\s|$)`).test(norm)) incomeSignal += 4;
  }
  for (const v of EXPENSE_VERBS) {
    const nv = normalizeArabic(v);
    if (new RegExp(`(?:^|\\s)${nv}(?=\\s|$)`).test(norm)) expenseSignal += 4;
  }

  // Pending signal strongly implies anesthesiologist income (case/shift due) unless explicit expense verb like "سلفة/قسط"
  const isPending = PENDING_PATTERNS.some((rx) => rx.test(norm));
  if (isPending && expenseSignal === 0) incomeSignal += 2;

  // Check user-learned MULTI-WORD phrases FIRST (most specific, longest first)
  const multiLearned = Object.entries(learnedKeywords || {})
    .filter(([kw]) => kw && kw.includes(' ') && !kw.startsWith('ip:'))
    .sort((a, b) => b[0].length - a[0].length);
  for (const [kw, learned] of multiLearned) {
    if (norm.includes(kw)) {
      if ((learned.type || 'expense') === 'income') {
        return { type: 'income', category: learned.category, confidence: 0.98 };
      }
      return buildExpenseResult(learned.category, 0.98);
    }
  }

  // Credit card bill repayments ("سددت الكريديت 15405", "تم سداد مبلغ ... في بطاقتكم الائتمانية", "Payment received on Credit Card")
  // MUST always be classified as expense -> installments (NEVER income even when "received"/"إيداع" appears, and NEVER fuel/basics!)
  if (CREDIT_CARD_REPAYMENT_RE.test(norm) && expenseCategories.some((c) => c.id === 'installments')) {
    return buildExpenseResult('installments', 0.96);
  }

  // Then check single-word learned keywords ONLY for specific (non-ambiguous) words
  for (const w of words) {
    if (w.length >= 2 && !AMBIGUOUS_LEARN_WORDS.has(w) && learnedKeywords?.[w]) {
      const learned = learnedKeywords[w];
      if ((learned.type || 'expense') === 'income') {
        return { type: 'income', category: learned.category, confidence: 0.98 };
      }
      return buildExpenseResult(learned.category, 0.98);
    }
  }

  const scoreList = (cats) => {
    let best = { id: cats[cats.length - 1]?.id || 'other', score: 0 };
    for (const cat of cats) {
      let sc = 0;
      for (const kw of cat.keywords || []) {
        const nkw = normalizeArabic(kw);
        if (!nkw) continue;
        // Never match dairy "لبن" inside Egyptian dessert brand "بلبن"
        if (nkw === 'لبن' && /(?:^|\s)(?:ال|و)?بلبن(?=\s|$|[.,،!])/.test(norm)) continue;
        if (nkw.includes(' ')) {
          if (norm.includes(nkw)) sc += 6 + nkw.length * 0.1;
        } else {
          // Exact word match (or with Arabic الـ / بـ / لـ prefix)
          const esc = nkw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          if (new RegExp(`(?:^|\\s)(?:ال|وال|بال|لل|و|ب|ل)?${esc}(?=\\s|$|[.,،!])`).test(norm)) {
            sc += nkw.length >= 4 ? 5 : 3.5;
          }
        }
      }
      if (sc > best.score) best = { id: cat.id, score: sc };
    }
    return best;
  };

  const bestExp = scoreList(expenseCategories);
  const bestInc = scoreList(incomeCategories);

  // Special disambiguation: "غداء في الشيفت / دليفري في الشغل / قهوة قبل اللستة" is ALWAYS an expense unless explicit income verb!
  const FOOD_DRINK_CUE_RE = /(?:^|\s)(?:ال|و|ب)?(?:اكل|دليفري|طلبات|غدا|غداء|اتغديت|تغديت|فطار|فطور|افطار|فطرت|عشا|عشاء|اتعشيت|تعشيت|وجبه|وجبات|ساندوتش|ساندويتش|شاورما|بيتزا|برجر|فول|طعميه|كشري|كريب|فراخ|مشويات|كانتين|كافيتريا|توصيل|قهوه|شاي|نسكافيه|لاتيه|اسبريسو|كابتشينو|عصير|مشروب|سناك|talabat|food|lunch|dinner|breakfast|coffee|tea|delivery)(?=\s|$|[.,،!()\-])/i;
  const hasFoodDrink = FOOD_DRINK_CUE_RE.test(norm);
  const hasWorkCtx = WORK_CONTEXT_RE.test(norm);
  const hasHomeCtx = HOME_CONTEXT_RE.test(norm);

  const expTotal = bestExp.score + expenseSignal + (hasFoodDrink && incomeSignal === 0 ? 8 : 0);
  const incTotal = bestInc.score + incomeSignal;

  let chosenType = 'expense';
  if (incTotal > expTotal && (bestInc.score >= 3 || incomeSignal >= 4)) {
    chosenType = 'income';
  } else if (hintType === 'income' && expenseSignal === 0 && bestExp.score === 0 && !hasFoodDrink) {
    chosenType = 'income';
  }

  // Handle "كشف" ambiguity: "كشف دكتور/أسنان" = health expense; "عملت كشف عيادة / قبضت" = clinic income
  if (chosenType === 'income' && bestInc.score === 0) {
    return { type: 'income', category: 'bonus', confidence: 0.65 };
  }
  if (chosenType === 'income') {
    return {
      type: 'income',
      category: bestInc.id,
      confidence: Math.min(0.95, 0.55 + bestInc.score * 0.08)
    };
  }

  const defaultExpFallback = expenseCategories.some((c) => c.id === 'basics') ? 'basics' : (expenseCategories[0]?.id || 'other');
  let expCat = bestExp.score > 0 ? bestExp.id : defaultExpFallback;
  const hasWorkCat = expenseCategories.some((c) => c.id === 'work');
  const hasHomeDelivCat = expenseCategories.some((c) => c.id === 'home_delivery');
  const hasBasicsCat = expenseCategories.some((c) => c.id === 'basics');
  const hasDeliv = DELIVERY_CUE_RE.test(norm) || /(?:^|\s)(?:ال|و|ب)?دليفري(?=\s|$|[.,،!()\-])/i.test(norm);

  // Disambiguate delivery/food between home_delivery (أكل دليفري في البيت, leisure) and work (مصاريف مهنية وتنقلات, pro)
  if (hasWorkCat && expCat === 'home_delivery' && hasWorkCtx && !hasHomeCtx) {
    expCat = 'work';
  } else if (hasHomeDelivCat && expCat === 'work' && hasHomeCtx && !hasWorkCtx && (hasFoodDrink || hasDeliv)) {
    expCat = 'home_delivery';
  } else if (hasHomeDelivCat && expCat === 'basics' && hasDeliv && !hasWorkCtx && !/بقاله|سوبرماركت|خضار|فاكهه|لبن|جبنه|عيش|صيدليه|دواء|ادويه|grocery|supermarket|pharmacy/.test(norm)) {
    expCat = 'home_delivery';
  } else if (hasWorkCat && expCat === 'basics' && hasWorkCtx && !hasHomeCtx && hasFoodDrink && !/اشعه|تحليل|تحاليل|كشف|دواء|ادويه|صيدليه|مستشفي\s*الجوي.*اشع/.test(norm)) {
    expCat = 'work';
  } else if (hasBasicsCat && expCat === 'home_delivery' && /بقاله|سوبرماركت|خضار|فاكهه|جبنه|عيش|فول\s*وطعميه|طلبات\s*(?:البيت|للبيت)|احتياجات\s*البيت|breadfast|carrefour/.test(norm) && !hasDeliv) {
    expCat = 'basics';
  } else if (hasBasicsCat && expCat === 'home_delivery' && /(?:لحمه|لحوم|فراخ|دواجن|سمك|جمبري|بانيه|كبده|سجق|جزار|فرارجي)/.test(norm) && (hasHomeCtx || /السوق|سوق|جزار|فرارجي|بقاله|سوبرماركت/.test(norm)) && !/مشوي|مشويات|كنتاكي|مطعم|دليفري|ساندوتش|كريب|شاورما/.test(norm)) {
    expCat = 'basics';
  }

  // Dessert chains (بلبن / تسيباس / حلويات) -> home_delivery (حلويات ومقرمشات), unless عزومة -> leisure
  if (hasHomeDelivCat && /(?:^|\s)(?:ال|و)?(?:بلبن|تسيباس|حلويات|كنافه|بسبوسه|تورته|جاتوه|ايس\s*كريم|جيلاتي)(?=\s|$|[.,،!])/.test(norm) && !hasWorkCtx) {
    expCat = 'home_delivery';
  }

  // Disambiguate "عزومة أكل دليفري" -> مصاريف شخصية وترفيه (exact sheet rule for gs_exp_034!)
  if (expenseCategories.some((c) => c.id === 'leisure') && /(?:^|\s)(?:ال|و)?عزوم[هة](?=\s|$|[.,،!])/.test(norm)) {
    expCat = 'leisure';
  }

  // Disambiguate car fuel vs car wash/maintenance when both share words
  if (expenseCategories.some((c) => c.id === 'car_maint') && /غسيل\s*(?:ال)?(?:سيار|عربي)|غسلت\s*(?:ال)?عربي|صيان[هة]\s*(?:ال)?(?:سيار|عربي)|تغيير\s*زيت|غيار\s*زيت|ميكانيك|كاوتش|سمكر/.test(norm) && !/بنزين|تفويل|فولت/.test(norm)) {
    expCat = 'car_maint';
  }
  if (expenseCategories.some((c) => c.id === 'fuel') && /(?:^|\s)(?:ال|و|ب)?(?:بنزين|تفويل|فولت|سولار)(?=\s|$|[.,،!])/.test(norm)) {
    expCat = 'fuel';
  }

  // Explicit personal cafe hangout at home/with friends -> leisure; otherwise shift/work coffee -> work (matching sheet!)
  if (expCat === 'work' && hasHomeCtx && !hasWorkCtx && /قهوه|شاي|لاتيه|عصير|كافيه/.test(norm)) {
    expCat = expenseCategories.some((c) => c.id === 'leisure') ? 'leisure' : expCat;
  }

  return buildExpenseResult(expCat, bestExp.score > 0 ? Math.min(0.95, 0.55 + bestExp.score * 0.08) : 0.4);
}

/** Cleans display description by trimming boilerplate verbs, price token, currency, and payment tag */
function cleanDescription(rawClause, amountRaw, paymentMatched, fallbackCategoryName) {
  let d = normalizeDigits(rawClause);
  const normRaw = normalizeArabic(d);
  if (
    CREDIT_CARD_REPAYMENT_RE.test(normRaw)
    && /(?:تم\s*(?:سداد|تسديد|ايداع)|بطاقت(?:كم|ك)|payment\s+of|received\s+on\s+(?:your\s+)?credit\s*card|thank\s+you\s+for\s+your)/i.test(normRaw)
  ) {
    const last4M = normRaw.match(/(?:المنتهيه?|منتهيه?|تنتهي|ending\s*(?:with|in)?|رقم|#)\s*(?:ب|برقم)?\s*[*•xX\-]*(\d{4})\b|[*•xX]{2,}\s*(\d{4})\b/i);
    const last4 = last4M?.[1] || last4M?.[2] || '';
    return last4 ? `سداد بطاقة ائتمانية (****${last4})` : 'سداد بطاقة ائتمانية';
  }
  // Remove leading comma/conjunction
  d = d.replace(/^[\s،,.\-+و]+/, '').trim();
  // Remove leading verbs only when they don't carry the whole meaning (keep "تغديت/فطرت/غسلت العربية/نبطشية")
  d = d.replace(
    /^(?:صرفت|دفعت|جبت|اشتريت|شريت|حولت|قبضت|استلمت|[أا]خدت|خدت|اتحولي|نزلي|نزل|دخلتلي|جالي|كسبت|عملت|spent|paid|bought|received)\s+/i,
    ''
  );
  // Remove the amount token with optional ب/بـ and currency
  if (amountRaw) {
    const commaVariant = amountRaw.replace(/\B(?=(\d{3})+(?!\d))/g, ',?');
    const amtRx = new RegExp(`(?:^|\\s)(?:بـ?|ب)?\\s*${commaVariant}\\s*(?:جنيه|ج\\.م|جم|ج|ريال|ر\\.س|درهم|د\\.إ|دولار|\\$|egp|sar|aed|usd|le)?(?=\\s|$|[.,،!])`, 'i');
    d = d.replace(amtRx, ' ');
  }
  // Remove trailing/standalone payment keywords
  if (paymentMatched) {
    const esc = paymentMatched.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const variants = esc
      .replace(/ا/g, '[اأإآ]')
      .replace(/ه/g, '[هة]')
      .replace(/ي/g, '[يى]');
    d = d.replace(new RegExp(`(?:^|\\s)(?:بـ?|بال|عن طريق\\s+)?${variants}(?=\\s|$|[.,،!])`, 'gi'), ' ');
  }
  // Remove standalone status words
  d = d.replace(/(?:^|\s)(?:آجل|اجل|بالاجل|مؤجل[ةه]?|معلق[ةه]?|لسه\s*متحصل(?:ش|تش|وش)?|متحصل(?:ش|تش|وش)?|pending|unpaid)(?=\s|$|[.,،!])/gi, ' ');
  // Remove dangling prepositions
  d = d
    .replace(/^(?:على|علي|في|لـ|ل|بـ|ب|من|عن)\s+/, '')
    .replace(/\s+(?:على|علي|في|لـ|بـ|ب|من|و)$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  return d || fallbackCategoryName || 'عملية';
}

/**
 * Main offline natural-language entry point.
 * Returns an array of structured transaction draft objects ready for live preview & confirmation.
 */
export function parseNaturalText(input, options = {}) {
  const {
    refDate = new Date(),
    expenseCategories = DEFAULT_EXPENSE_CATEGORIES,
    incomeCategories = DEFAULT_INCOME_CATEGORIES,
    learnedKeywords = {},
    hospitals = []
  } = options;

  const trimmed = String(input || '').trim();
  if (!trimmed) return [];

  const defaultDate = toIsoDate(refDate);

  // Extract a global date prefix if present in the first chunk (e.g. "امبارح دفعت 500 كهرباء و 200 نت")
  const globalDateCheck = extractDate(trimmed.split(/[\n،,]/)[0], refDate);
  let inheritedDate = globalDateCheck.date || defaultDate;

  // Check if leading verb strongly implies a shared type across short clauses ("قبضت ...")
  const leadNorm = normalizeArabic(trimmed.slice(0, 35));
  let inheritedType = null;
  if (/^(?:امبارح\s+|اليوم\s+|النهارده\s+)?(?:قبضت|استلمت|حصلت|نزل|اتحولي)/.test(leadNorm)) {
    inheritedType = 'income';
  }

  const clauses = splitIntoClauses(trimmed);
  const allCats = [...expenseCategories, ...incomeCategories];
  const catName = (id) => allCats.find((c) => c.id === id)?.name || 'أخرى';

  const results = [];

  for (const rawClause of clauses) {
    const { date: clauseDate, cleaned: withoutDate } = extractDate(rawClause, refDate);
    if (clauseDate) inheritedDate = clauseDate;
    const txDate = clauseDate || inheritedDate;

    const { candidates } = getAmountCandidates(withoutDate);
    if (candidates.length === 0) continue;

    // Pick highest-scoring amount candidate (tie-break: last number in Arabic "اشتريت كذا 200" or largest)
    const sortedC = [...candidates].sort((a, b) => b.score - a.score || b.val - a.val);
    const chosen = sortedC[0];
    if (!chosen || chosen.val <= 0) continue;

    const { method: pm, matched: pmMatched } = extractPaymentMethod(withoutDate);
    const normClause = normalizeArabic(withoutDate);
    const isPending = PENDING_PATTERNS.some((rx) => rx.test(normClause));
    const classification = classifyClause(withoutDate, {
      expenseCategories,
      incomeCategories,
      learnedKeywords,
      hintType: inheritedType
    });

    const type = classification.type;
    const category = classification.category;
    const status = type === 'income' && isPending ? 'pending' : 'settled';
    const hospital = type === 'income' ? extractHospital(withoutDate, hospitals, category) : '';
    const anesthesiaType = type === 'income' && (category === 'cases' || category === 'shifts')
      ? extractAnesthesiaType(withoutDate)
      : '';
    const caseCount = type === 'income' && category === 'cases'
      ? extractCaseCount(withoutDate)
      : 0;
    const incomeFrequency = type === 'income'
      ? (category === 'salary' ? 'monthly' : (category === 'bonus' ? 'variable' : 'daily'))
      : '';

    const description = cleanDescription(withoutDate, chosen.raw, pmMatched, catName(category));

    results.push({
      id: uid('draft'),
      date: txDate,
      type,
      amount: Math.round(chosen.val * 100) / 100,
      category,
      subCategory: type === 'expense' ? (classification.subCategory || detectSubCategory(category, withoutDate)) : '',
      sheetCategory: type === 'expense' ? (classification.sheetCategory || SHEET_CATEGORY_ID_TO_NAME[category] || catName(category)) : '',
      allocBucket: type === 'expense' ? (classification.allocBucket || defaultBucketForCategory(category, withoutDate)) : '',
      description,
      paymentMethod: pm || 'cash',
      status,
      hospital,
      anesthesiaType,
      caseCount,
      incomeFrequency,
      collectedDate: status === 'pending' ? '' : txDate,
      rawInput: trimmed,
      confidence: classification.confidence,
      parserSource: 'local'
    });
  }

  return results;
}

/**
 * Optional AI parser (Gemini or OpenAI) when the user supplies their own API key.
 * Gracefully throws so the caller can fall back to `parseNaturalText`.
 */
export async function parseWithAI(input, settings, options = {}) {
  const { provider = settings.aiProvider, apiKey = settings.aiApiKey } = settings;
  if (!apiKey || provider === 'local') {
    return parseNaturalText(input, options);
  }

  const today = toIsoDate(options.refDate || new Date());
  const expIds = (options.expenseCategories || DEFAULT_EXPENSE_CATEGORIES).map((c) => `${c.id}:${c.name}`).join(', ');
  const incIds = (options.incomeCategories || DEFAULT_INCOME_CATEGORIES).map((c) => `${c.id}:${c.name}`).join(', ');

  const systemPrompt = `You parse Egyptian Arabic, MSA, and English expense & income notes for an anesthesiologist in Egypt.
Today's date is ${today}.
Return ONLY a JSON array of transaction objects. Each object must have:
- date: "YYYY-MM-DD"
- type: "expense" | "income"
- amount: positive number
- category: one of expense [${expIds}] or income [${incIds}]
- description: concise Arabic description
- paymentMethod: "cash" | "instapay" | "wallet" | "card" | "bank"
- status: "settled" | "pending" (use "pending" for آجل / لسه متحصلتش / مستحق)
- hospital: string (hospital/center name if income, else "")
- anesthesiaType: "" | "general" | "spinal" | "regional" | "icu" | "pain" | "list"
- caseCount: integer (0 if unknown)
- incomeFrequency: "" | "daily" | "monthly" | "variable"`;

  let rawJson = '';

  if (provider === 'gemini') {
    const gRes = await callGeminiGenerate(apiKey, {
      contents: [{ role: 'user', parts: [{ text: `${systemPrompt}\n\nInput:\n${input}` }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
    }, { configuredModel: settings.aiModel || '' });
    rawJson = gRes.text || '[]';
  } else if (provider === 'openai') {
    const model = settings.aiModel || 'gpt-4o-mini';
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: input }
        ]
      })
    });
    if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
    const data = await res.json();
    rawJson = data?.choices?.[0]?.message?.content || '[]';
  }

  const cleaned = rawJson.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(cleaned);
  if (!Array.isArray(parsed)) throw new Error('Invalid AI JSON array');

  return parsed
    .filter((x) => x && Number(x.amount) > 0)
    .map((x) => ({
      id: uid('ai'),
      date: /^\d{4}-\d{2}-\d{2}$/.test(x.date || '') ? x.date : today,
      type: x.type === 'income' ? 'income' : 'expense',
      amount: Math.round(Number(x.amount) * 100) / 100,
      category: String(x.category || (x.type === 'income' ? 'cases' : 'other')),
      description: String(x.description || 'عملية').trim(),
      paymentMethod: PAYMENT_METHODS.some((p) => p.id === x.paymentMethod) ? x.paymentMethod : 'cash',
      status: x.type === 'income' && x.status === 'pending' ? 'pending' : 'settled',
      hospital: String(x.hospital || '').trim(),
      anesthesiaType: String(x.anesthesiaType || '').trim(),
      caseCount: Math.max(0, Number(x.caseCount) || 0),
      incomeFrequency: x.type === 'income' ? (x.incomeFrequency || (x.category === 'salary' ? 'monthly' : 'daily')) : '',
      collectedDate: x.status === 'pending' ? '' : (x.date || today),
      rawInput: input,
      confidence: 0.94,
      parserSource: provider
    }));
}
