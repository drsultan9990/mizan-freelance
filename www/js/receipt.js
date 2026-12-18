/**
 * Mizan Image-to-Transactions Scanner (Receipt, Bank SMS, InstaPay, List)
 * - Engine 1: Multimodal Vision AI (Gemini Flash / OpenAI Vision) when API key is configured.
 * - Engine 2: 100% Offline local Arabic + English OCR (bundled Tesseract.js LSTM v5).
 * - Smart Egyptian bank SMS / InstaPay / receipt / multi-line text parser (`parseReceiptText`).
 */

import {
  DEFAULT_EXPENSE_CATEGORIES,
  DEFAULT_INCOME_CATEGORIES,
  SHEET_CATEGORY_ID_TO_NAME,
  CREDIT_CARD_REPAYMENT_RE,
  defaultBucketForCategory,
  detectSubCategory,
  PAYMENT_METHODS,
  toIsoDate,
  uid
} from './data.js';
import {
  normalizeArabic,
  normalizeDigits,
  classifyClause,
  extractDate,
  parseNaturalText
} from './parser.js';
import { callGeminiGenerate, cleanApiKey } from './gemini.js';

let tesseractScriptPromise = null;
let cachedWorker = null;
let cachedLang = null;

/** Lazily loads bundled offline tesseract.min.js without impacting initial app startup */
function loadTesseractScript() {
  if (typeof window === 'undefined') return Promise.reject(new Error('No browser environment'));
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractScriptPromise) return tesseractScriptPromise;

  tesseractScriptPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = './vendor/ocr/tesseract.min.js';
    s.async = true;
    s.onload = () => {
      if (window.Tesseract) resolve(window.Tesseract);
      else reject(new Error('فشل تحميل محرك القراءة المحلي'));
    };
    s.onerror = () => {
      tesseractScriptPromise = null;
      reject(new Error('محرك القراءة المحلي غير متوفر في هذه النسخة'));
    };
    document.head.appendChild(s);
  });
  return tesseractScriptPromise;
}

/**
 * Resizes and prepares an image file on an offscreen canvas:
 * - `visionDataUrl`: clean color JPEG (max 1500px) for preview & Vision AI
 * - `ocrDataUrl`: grayscale + gentle contrast-enhanced PNG/JPEG for sharper OCR on thermal receipts
 * - `thumbDataUrl`: lightweight JPEG thumbnail (max 320px, ~12-18KB) for optional attachment
 */
export async function preprocessImage(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('صيغة الصورة غير صالحة'));
    im.src = dataUrl;
  });

  const w0 = img.naturalWidth || img.width;
  const h0 = img.naturalHeight || img.height;

  // Scale for Vision / preview (cap longest side at 1500px)
  const maxVis = 1500;
  const visScale = Math.min(1, maxVis / Math.max(w0, h0));
  const vw = Math.max(1, Math.round(w0 * visScale));
  const vh = Math.max(1, Math.round(h0 * visScale));

  const visCanvas = document.createElement('canvas');
  visCanvas.width = vw;
  visCanvas.height = vh;
  const vctx = visCanvas.getContext('2d');
  vctx.fillStyle = '#FFFFFF';
  vctx.fillRect(0, 0, vw, vh);
  vctx.drawImage(img, 0, 0, vw, vh);
  const visionDataUrl = visCanvas.toDataURL('image/jpeg', 0.86);

  // Scale for OCR (upscale small screenshots < 900px slightly, cap at 1800px)
  const targetOcrScale = w0 < 700 ? Math.min(2, 1100 / w0) : Math.min(1, 1800 / Math.max(w0, h0));
  const ow = Math.max(1, Math.round(w0 * targetOcrScale));
  const oh = Math.max(1, Math.round(h0 * targetOcrScale));

  const ocrCanvas = document.createElement('canvas');
  ocrCanvas.width = ow;
  ocrCanvas.height = oh;
  const octx = ocrCanvas.getContext('2d', { willReadFrequently: true });
  octx.fillStyle = '#FFFFFF';
  octx.fillRect(0, 0, ow, oh);
  octx.drawImage(img, 0, 0, ow, oh);

  // Subtle luminance grayscale + contrast enhancement (invert dark-mode screenshots automatically!)
  try {
    const imgData = octx.getImageData(0, 0, ow, oh);
    const d = imgData.data;
    let lumSum = 0;
    const totalPx = ow * oh;
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      lumSum += lum;
    }
    const isDarkScreenshot = (lumSum / totalPx) < 105;
    const contrast = 1.28;
    for (let i = 0; i < d.length; i += 4) {
      let lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (isDarkScreenshot) lum = 255 - lum;
      lum = Math.max(0, Math.min(255, (lum - 128) * contrast + 128));
      d[i] = d[i + 1] = d[i + 2] = lum;
    }
    octx.putImageData(imgData, 0, 0);
  } catch { /* ignore security errors */ }
  const ocrDataUrl = ocrCanvas.toDataURL('image/png');

  // Compact thumbnail for optional storage attachment
  const tScale = Math.min(1, 320 / Math.max(w0, h0));
  const tw = Math.max(1, Math.round(w0 * tScale));
  const th = Math.max(1, Math.round(h0 * tScale));
  const tCanvas = document.createElement('canvas');
  tCanvas.width = tw;
  tCanvas.height = th;
  const tctx = tCanvas.getContext('2d');
  tctx.drawImage(img, 0, 0, tw, th);
  const thumbDataUrl = tCanvas.toDataURL('image/jpeg', 0.62);

  return {
    name: file.name || 'صورة',
    width: w0,
    height: h0,
    visionDataUrl,
    ocrDataUrl,
    thumbDataUrl
  };
}

/** Probe local lang file so APK (uncompressed .traineddata) and any gzipped static host both work cleanly */
async function resolveLangGzip(langPath, lang) {
  const firstCode = String(lang || 'eng').split('+')[0].trim() || 'eng';
  const probe = async (url) => {
    try {
      const res = await fetch(url, { method: 'GET', cache: 'no-store' });
      if (!res.ok) return false;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      try { res.body?.cancel?.(); } catch { /* ignore */ }
      if (ct.includes('text/html')) return false;
      return true;
    } catch {
      return false;
    }
  };
  if (await probe(`${langPath}/${firstCode}.traineddata`)) return false;
  if (await probe(`${langPath}/${firstCode}.traineddata.gz`)) return true;
  throw new Error(`تعذر العثور على ملف قاموس القراءة (${firstCode}.traineddata)`);
}

/** Runs 100% offline bundled Tesseract.js LSTM OCR (Arabic + English) */
export async function runLocalOcr(imageSource, { lang = 'ara+eng', onProgress = null, timeoutMs = 60000 } = {}) {
  const Tesseract = await loadTesseractScript();
  const base = new URL('./vendor/ocr/', window.location.href).href;
  const workerPath = `${base}worker.min.js`;
  const corePath = `${base}tesseract-core-lstm.wasm.js`;
  const langPath = `${base}lang`;

  const resetWorker = async (w) => {
    const target = w || cachedWorker;
    cachedWorker = null;
    cachedLang = null;
    if (target) {
      try { await target.terminate(); } catch { /* ignore */ }
    }
  };

  const withTimeout = (promise, ms, label) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); }
    );
  });

  if (!cachedWorker || cachedLang !== lang) {
    await resetWorker();
    if (onProgress) onProgress(5, 'جاري تشغيل محرك القراءة المحلي...');
    const useGzip = await resolveLangGzip(langPath, lang);

    // Note: Tesseract.js v5 swallows loadLanguage/initialize rejections inside createWorker
    // unless `errorHandler` is wired to reject our wrapper promise directly!
    let rejectWorkerInit = null;
    const workerErrPromise = new Promise((_, reject) => {
      rejectWorkerInit = (err) => {
        const msg = typeof err === 'string' ? err : (err?.message || 'فشل تحميل قاموس القراءة المحلي');
        reject(new Error(`تعذر تحميل القاموس المحلي: ${msg}`));
      };
    });

    const langLabel = lang === 'eng'
      ? 'الإنجليزي'
      : (lang === 'ara' ? 'العربي' : 'العربي والإنجليزي');

    try {
      const createPromise = Tesseract.createWorker(lang, 1, {
        workerPath,
        corePath,
        langPath,
        gzip: useGzip,
        cacheMethod: 'none',
        workerBlobURL: false,
        errorHandler: (err) => {
          if (rejectWorkerInit) rejectWorkerInit(err);
        },
        logger: (m) => {
          if (!onProgress || !m) return;
          const pct = Math.round((m.progress || 0) * 100);
          if (m.status === 'loading tesseract core') {
            onProgress(8 + Math.round(pct * 0.06), 'جاري تشغيل محرك القراءة المحلي...');
          } else if (m.status === 'loading language traineddata') {
            onProgress(15 + Math.round(pct * 0.17), `جاري تحميل قاموس ${langLabel} (${pct}%)...`);
          } else if (m.status === 'initializing api') {
            onProgress(33, 'جاري تهيئة القراءة...');
          } else if (m.status === 'recognizing text') {
            onProgress(35 + Math.round(pct * 0.65), `جاري قراءة النص من الصورة (${pct}%)...`);
          }
        }
      });

      cachedWorker = await withTimeout(
        Promise.race([createPromise, workerErrPromise]),
        timeoutMs,
        'انتهت مهلة تحميل القاموس المحلي — اضغط «إعادة القراءة» أو جرّب لغة «إنجليزي فقط».'
      );
      cachedLang = lang;
    } catch (err) {
      await resetWorker();
      throw err;
    }
  } else if (onProgress) {
    onProgress(35, 'جاري قراءة النص من الصورة...');
  }

  try {
    const result = await withTimeout(
      cachedWorker.recognize(imageSource),
      timeoutMs,
      'استغرقت قراءة الصورة وقتاً طويلاً — جرّب قص الصورة أو اضغط «إعادة القراءة».'
    );
    if (onProgress) onProgress(100, 'تم استخراج النص');
    return {
      text: String(result?.data?.text || '').trim(),
      confidence: Math.round(result?.data?.confidence || 0)
    };
  } catch (err) {
    await resetWorker();
    throw err;
  }
}

/** Optional high-accuracy Multimodal Vision AI extraction (Gemini Flash / OpenAI Vision) */
export async function scanImageWithVisionAI(visionDataUrl, settings, options = {}) {
  const provider = settings.aiProvider;
  const apiKey = settings.aiApiKey;
  if (!apiKey || provider === 'local') {
    throw new Error('لم يتم ضبط مفتاح AI');
  }

  const mode = options.mode || 'auto'; // 'auto' | 'total' | 'items'
  const today = toIsoDate(options.refDate || new Date());
  const expIds = (options.expenseCategories || DEFAULT_EXPENSE_CATEGORIES).map((c) => `${c.id}:${c.name}`).join(', ');
  const incIds = (options.incomeCategories || DEFAULT_INCOME_CATEGORIES).map((c) => `${c.id}:${c.name}`).join(', ');
  const knownHospitals = (options.hospitals || []).join('، ');

  const modeHint = mode === 'total'
    ? 'Treat this image as a SINGLE receipt/invoice and return ONLY ONE transaction representing the grand total paid (ignore subtotal/VAT/change).'
    : (mode === 'items'
      ? 'Extract EVERY individual line item / transaction with its price as a separate object (do NOT include the grand total row again).'
      : 'Auto mode: if the image is a SINGLE store/pharmacy/restaurant receipt, return ONLY ONE transaction for the grand total paid (do NOT duplicate sub-items + total). If the image is a bank statement, SMS list, InstaPay history, WhatsApp chat, spreadsheet, or handwritten multi-expense/income note, return EACH transaction as a separate object.');

  const prompt = `You are a financial OCR extractor for an Egyptian anesthesiologist using the "Mizan" app.
Today's date is ${today}. Default currency is EGP (ج.م).
${modeHint}

Known user hospitals/sources: ${knownHospitals || 'مستشفى Eye See، الأكاديمية المصرية للعيون، مستشفى الصفا'}.
Card hints for paymentMethod:
- Credit Card / كريديت -> "credit"
- Debit Card / خصم مباشر / CIB Pay / NFC / Visa -> "card"
- InstaPay / إنستاباي / تحويل لحظي / 5104 / 2908 -> "instapay"
- Vodafone Cash / Fawry / wallet / محفظة -> "wallet"
- Bank transfer / تحويل بنكي / salary -> "bank"
- Cash / كاش / unspecified -> "cash"

Return ONLY valid JSON: an array of transaction objects, each having:
{
  "date": "YYYY-MM-DD",
  "type": "expense" | "income",
  "amount": positive number (preserve exact decimals like 449.08 or 8601.30),
  "category": one of expense [${expIds}] or income [${incIds}],
  "description": "concise clear Arabic description including merchant name if helpful",
  "paymentMethod": "cash" | "instapay" | "wallet" | "card" | "credit" | "bank",
  "status": "settled" | "pending",
  "hospital": "hospital name if income else empty string",
  "caseCount": integer (0 if unknown)
}
If no financial amounts exist, return [].`;

  const base64 = String(visionDataUrl).replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  let rawJson = '[]';

  if (provider === 'gemini') {
    const gRes = await callGeminiGenerate(apiKey, {
      contents: [{
        role: 'user',
        parts: [
          { text: prompt },
          { inline_data: { mime_type: 'image/jpeg', data: base64 } }
        ]
      }],
      generationConfig: { responseMimeType: 'application/json' }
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
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: visionDataUrl, detail: 'high' } }
          ]
        }]
      })
    });
    if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
    const data = await res.json();
    rawJson = data?.choices?.[0]?.message?.content || '[]';
  }

  const cleaned = rawJson.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(cleaned);
  if (!Array.isArray(parsed)) throw new Error('استجابة غير صالحة من AI');

  return parsed
    .filter((x) => x && Number(x.amount) > 0)
    .map((x) => {
      const isInc = x.type === 'income';
      const cat = String(x.category || (isInc ? 'cases' : 'basics'));
      const desc = String(x.description || 'عملية من صورة').trim();
      const sub = isInc ? '' : String(x.subCategory || detectSubCategory(cat, desc));
      return {
        id: uid('img'),
        date: /^\d{4}-\d{2}-\d{2}$/.test(x.date || '') ? x.date : today,
        type: isInc ? 'income' : 'expense',
        amount: Math.round(Number(x.amount) * 100) / 100,
        category: cat,
        subCategory: sub,
        sheetCategory: isInc ? '' : (SHEET_CATEGORY_ID_TO_NAME[cat] || ''),
        description: desc,
        paymentMethod: PAYMENT_METHODS.some((p) => p.id === x.paymentMethod) ? x.paymentMethod : 'cash',
        status: isInc && x.status === 'pending' ? 'pending' : 'settled',
        hospital: isInc ? String(x.hospital || '').trim() : '',
        anesthesiaType: '',
        caseCount: Math.max(0, Number(x.caseCount) || 0),
        incomeFrequency: isInc ? (cat === 'salary' ? 'monthly' : 'daily') : '',
        collectedDate: x.status === 'pending' ? '' : (x.date || today),
        rawInput: '[من صورة — AI Vision]',
        parserSource: provider
      };
    });
}

// ============================================================================
// Smart Egyptian Bank SMS / InstaPay / Receipt / Statement Text Parser
// ============================================================================

const KNOWN_MERCHANTS = [
  [/almokhtabar|mokhtabar|المختبر/i, 'تحاليل طبية (المختبر)', 'health', 'كشوفات وتحاليل وأشعة'],
  [/alborg|borg\s*lab|البرج/i, 'تحاليل طبية (البرج)', 'health', 'كشوفات وتحاليل وأشعة'],
  [/alfa\s*lab|الفا\s*لاب|ألفا/i, 'تحاليل وأشعة (ألفا)', 'health', 'كشوفات وتحاليل وأشعة'],
  [/air\s*hospital|المستشف[يى]\s*الجو[يى]/i, 'المستشفى الجوي التخصصي', 'health', 'كشوفات وتحاليل وأشعة'],
  [/el\s*ezaby|elezaby|العزب[يى]/i, 'صيدلية العزبي', 'health', 'صيدلية وأدوية'],
  [/seif\s*ph|صيدلي[ةه]\s*سيف/i, 'صيدلية سيف', 'health', 'صيدلية وأدوية'],
  [/fasih|فصيح/i, 'صيدلية د. فصيح', 'health', 'صيدلية وأدوية'],
  [/roshdy|رشد[يى]/i, 'صيدلية رشدي', 'health', 'صيدلية وأدوية'],
  [/pharm|صيدلي/i, 'صيدلية', 'health', 'صيدلية وأدوية'],
  [/chillout|تشيل\s*اوت|شيل\s*اوت|totalenergies|mobil|emarat|wataniya|وطني[ةه]|موبيل/i, 'بنزين سيارة', 'fuel', 'بنزين سيارة'],
  [/uber|أوبر|اوبر/i, 'أوبر', 'work', 'مواقف وتنقلات'],
  [/careem|كريم/i, 'كريم', 'work', 'مواقف وتنقلات'],
  [/indrive|ان\s*درايف/i, 'إن درايف', 'work', 'مواقف وتنقلات'],
  [/tseppas|تسيباس/i, 'حلويات (Tseppas)', 'home_delivery', 'حلويات ومقرمشات'],
  [/el\s*abd|العبد/i, 'حلويات العبد', 'home_delivery', 'حلويات ومقرمشات'],
  [/b\.?laban|بلبن/i, 'بلبن', 'home_delivery', 'حلويات ومقرمشات'],
  [/talabat|طلبات/i, 'أوردر طلبات (Talabat)', 'basics', 'بقالة وطعام البيت - Talabat'],
  [/breadfast|بريدفاست/i, 'طلبات بريدفاست (Breadfast)', 'basics', 'بقالة وطعام البيت - Breadfast'],
  [/rabbit|رابيت/i, 'طلبات رابيت (Rabbit)', 'basics', 'بقالة وطعام البيت'],
  [/carrefour|كارفور/i, 'مشتريات كارفور', 'basics', 'بقالة وطعام البيت'],
  [/spinneys|سبينس/i, 'مشتريات سبينس', 'basics', 'بقالة وطعام البيت'],
  [/seoudi|سعود[يى]/i, 'سعودي ماركت', 'basics', 'بقالة وطعام البيت'],
  [/kazyon|كازيون/i, 'مشتريات كازيون', 'basics', 'بقالة وطعام البيت'],
  [/bim\b|بيم/i, 'مشتريات بيم', 'basics', 'بقالة وطعام البيت'],
  [/gourmet|جورميه/i, 'جورميه', 'basics', 'بقالة وطعام البيت'],
  [/starbucks|ستاربكس/i, 'ستاربكس', 'work', 'مشروبات وضيافة عمل'],
  [/cilantro|سيلانترو/i, 'سيلانترو', 'work', 'مشروبات وضيافة عمل'],
  [/costa|كوستا/i, 'كوستا كافيه', 'work', 'مشروبات وضيافة عمل'],
  [/dunkin|دانكن/i, 'دانكن دونتس', 'work', 'مشروبات وضيافة عمل'],
  [/vodafone|فودافون/i, 'فاتورة / باقة فودافون', 'basics', 'فواتير واتصالات'],
  [/telecom\s*egypt|\bwe\b|المصري[ةه]\s*للاتصالات/i, 'فاتورة WE (إنترنت / أرضي)', 'basics', 'فواتير واتصالات'],
  [/orange|اورانج|أورانج/i, 'فاتورة أورنج', 'basics', 'فواتير واتصالات'],
  [/etisalat|e&|اتصالات/i, 'فاتورة اتصالات', 'basics', 'فواتير واتصالات'],
  [/كهرباء|electricity|south\s*cairo/i, 'فاتورة كهرباء', 'basics', 'فواتير واتصالات'],
  [/petrotrade|natgas|غاز/i, 'فاتورة غاز', 'basics', 'فواتير واتصالات'],
  [/souhoola|سهول[ةه]/i, 'قسط سهولة (Souhoola)', 'installments', 'أقساط والتزامات شهرية'],
  [/valu|فاليو/i, 'قسط فاليو (valU)', 'installments', 'أقساط والتزامات شهرية'],
  [/amazon|امازون|أمازون/i, 'مشتريات Amazon', 'leisure', 'تحويلات ومجاملات عائلية'],
  [/noon\b|نون/i, 'مشتريات Noon', 'leisure', 'تحويلات ومجاملات عائلية']
];

const RECEIPT_TOTAL_RX = [
  { rx: /(?:الاجمالي\s*النهائي|صافي\s*الفاتور[هة]|المبلغ\s*المطلوب|المطلوب\s*دفعه|اجمالي\s*المدفوع|grand\s*total|net\s*total|total\s*due|amount\s*paid|total\s*amount|total\s*egp|net\s*payable)/i, weight: 10 },
  { rx: /(?:^|[\s:])(?:total|الاجمالي|اجمالي|المجموع|الصافي|المدفوع|المبلغ\s*المستحق)(?:[\s:]|$)/i, weight: 7 }
];

const RECEIPT_IGNORE_LINE_RX = /(?:sub\s*total|قبل\s*الضريب|vat\b|tax\b|ضريب[ةه]|خدم[ةه]\s*\d|change\b|الباق[يى]|discount|خصم|saving|توفير|tel:|phone|هاتف|تليفون|موبايل|س\.ت|ب\.ض|ضريبي|tax\s*id|reg\s*no|invoice\s*#|رقم\s*الفاتور|auth\s*code|ref(?:erence)?\s*(?:no|#)|مرجع|شكراً|شكرا|thank\s*you|welcome|items?\s*count|qty|الكمي[ةه]|سعر\s*الوحد|available\s*bal|الرصيد\s*المتاح|رصيدك)/i;

const BANK_ALERT_RX = /(?:cib|cib\s*pay|cibpay|\bnfc\b|contactless|tap\s*to\s*pay|google\s*(?:pay|wallet)|samsung\s*pay|qnb|nbe|al\s*ahly|banque\s*misr|aaib|hsbc|alex\s*bank|adib|fab\s*misr|\bfab\b|mashreq|faisal|nbk|saib|eg\s*bank|instapay|إنستاباي|انستاباي|انستا\s*باي|kashier|fawry|فوري|vodafone\s*cash|فودافون\s*كاش|etisalat\s*cash|اتصالات\s*كاش|orange\s*cash|[أا]ورانج\s*كاش|we\s*pay|وي\s*باي|valu|فاليو|souhoola|سهول[ةه]|debited|credited|was\s*charged|has\s*been\s*charged|purchase\s*(?:of|at)|spent\s+egp|payment\s+(?:of|received|successful|approved)|paid\s+(?:egp|le)?\s*\d|thank\s+you\s+for\s+your\s+(?:credit\s*card\s+)?payment|atm\s*(?:cash\s*)?withdrawal|cash\s*withdrawal|refund\s*(?:of|from)?|you\s*(?:have\s*)?(?:received|sent|paid)|لاتلامس[يى]|دفع\s*بالموبايل|تم\s*(?:سداد|تسديد|خصم|سحب|شراء|استخدام|تحويل|ايداع|إيداع|استلام|استرداد|رد|دفع|الدفع|إضاف[ةه]|اضاف[ةه]|[إا]صدار\s*كشف|رفض)|تحويل\s*(?:ناجح|لحظي|وارد|صادر)|معامل[ةه]\s*(?:شراء|سحب|دفع|مرفوض[ةه])|بطاق(?:[ةه]|تكم|تك)\s*(?:خصم|الخصم|ائتمان|الائتمان|ائتماني[ةه]|الائتماني[ةه]|كريديت)|حساب(?:كم|ك)?\s*المنته[يى])/i;

/** Non-transaction alerts (OTPs, verification codes, declined/failed attempts) that must NEVER become transactions */
export const NON_TX_BANK_SMS_RX = /(?:one[- ]?time\s*(?:password|passcode|pin|code)|\botp\b|verification\s*code|security\s*code|do\s*not\s*share\s*(?:this|your)\s*(?:code|otp|pin)|كود\s*(?:الت[أا]كيد|التحقق|ال[أا]مان|سري)|رمز\s*(?:الت[أا]كيد|التحقق|ال[أا]مان|التفعيل)|كلمة\s*المرور\s*لمرة\s*واحدة|لا\s*تشارك\s*(?:هذا\s*)?(?:الكود|الرمز)|(?:was|has\s*been|is)\s*(?:declined|rejected|failed|unsuccessful|cancelled)|transaction\s*(?:declined|failed|rejected)|insufficient\s*(?:funds|balance|limit)|تم\s*رفض|عملي[ةه]\s*مرفوض[ةه]|معامل[ةه]\s*مرفوض[ةه]|فشل[ت]?\s*(?:العملي[ةه]|المعامل[ةه]|عملية)|الرصيد\s*غير\s*كاف|رصيد\s*غير\s*كاف|عدم\s*كفاي[ةه]\s*الرصيد|تجاوز\s*الحد\s*الائتمان)/i;

const BANK_SMS_FOOTER_RX = /(?:avail(?:able)?\s*(?:bal(?:ance)?|limit)|new\s*bal(?:ance)?|current\s*bal(?:ance)?|remaining\s*(?:bal(?:ance)?|limit)|credit\s*limit|bal(?:ance)?\s*is|min(?:imum)?\s*(?:due|payment)|service\s*fee|transfer\s*fee|fees?\s*(?:is|of|:)|for\s*(?:inquiries|assistance|help)|please\s*call|call\s+1\d{4}|الرصيد\s*(?:المتاح|الحالي|الجديد|المتبقي)|رصيدك\s*(?:الحالي|المتاح|المتبقي)|المبلغ\s*المتبقي|الحد\s*(?:الائتمان[يى]\s*)?(?:المتاح|المتبقي|ال[أا]دن[يى])|الحد\s*ال[أا]دن[يى]\s*للسداد|رسوم\s*(?:الخدم[ةه]|التحويل|العملي[ةه])|مصاري?ف\s*(?:الخدم[ةه]|التحويل)|للاستفسار|للمساعد[ةه]|اتصل\s*(?:بـ?|على|علي))[\s\S]*$/i;

function extractCardLast4(txt) {
  const s = normalizeDigits(String(txt || ''));
  const patterns = [
    /(?:المنتهي[ةه]?|منتهي[ةه]?|تنته[يى])\s*(?:بـ?|ب|برقم)?\s*[*•xX\-]*(\d{4})\b/,
    /(?:ending\s*(?:with|in)?|last\s*4)\s*[*•xX\-]*(\d{4})\b/i,
    /(?:بطاق[ةه]|بطاقت(?:كم|ك)|كارت|حساب(?:كم|ك)?|card|acct?\.?)\s*(?:الائتماني[ةه]|الخصم)?\s*(?:رقم|no\.?|#|[*•●▪◦·xX]{2,})\s*[*•xX\-]*(\d{4})\b/i,
    /[*•●▪◦·xX]{2,}\s*(\d{4})\b/
  ];
  for (const rx of patterns) {
    const m = s.match(rx);
    if (m?.[1]) return m[1];
  }
  return '';
}

function detectPaymentFromBlock(txt) {
  const n = normalizeArabic(txt);
  if (/كريديت|كريدت|ا[ئي]تمان|فيزا\s*مشتريات|credit\s*card|\bcredit\b/.test(n)) return 'credit';
  if (/خصم\s*مباشر|ديبت|cib\s*pay|cibpay|\bnfc\b|contactless|tap\s*to\s*pay|google\s*(?:pay|wallet)|samsung\s*pay|لاتلامس[يى]|دفع\s*بالموبايل|debit\s*card|\bdebit\b|visa|mastercard|فيزا|ماستر|بطاقه\s*(?:ال)?خصم/.test(n)) return 'card';
  if (/instapay|انستاباي|انستا\s*باي|تحويل\s*لحظي|ipn/.test(n)) return 'instapay';
  if (/vodafone\s*cash|فودافون\s*كاش|etisalat\s*cash|اتصالات\s*كاش|orange\s*cash|اورانج\s*كاش|we\s*pay|وي\s*باي|fawry|فوري|محفظه/.test(n)) return 'wallet';
  if (/تحويل\s*بنكي|bank\s*transfer|salary|مرتب|راتب|wire|حسابكم|حسابك|حساب\s*بنكي/.test(n)) return 'bank';
  return 'cash';
}

/** Extracts normalized sender `@instapay` key (`ip:user@instapay`) for automatic future sender recognition */
export function extractInstaPayHandle(txt) {
  const m = String(txt || '').match(/([a-z0-9][a-z0-9._-]{1,40})@(?:instapay|1nstapay|rnstapay|instapa[yv])/i);
  if (!m) return '';
  return `ip:${m[1].toLowerCase()}@instapay`;
}

function parseEnglishOrIsoDate(txt, fallback, refDate = new Date()) {
  const cleaned = normalizeDigits(txt);
  // Check standard extractDate first (supports ISO, DD/MM/YYYY, DD.MM.YYYY, DD-MM-YY, and Egyptian bank YY-MM-DD)
  const ex = extractDate(cleaned, refDate);
  if (ex.date) return ex.date;

  const baseYear = refDate instanceof Date && !Number.isNaN(refDate.getTime())
    ? refDate.getFullYear()
    : new Date().getFullYear();

  // "08 Dec 2026" / "09-Dec-26" / "09DEC2026" / OCR-fuzzy "08 Dee 2026" / "08 0ec 2026" / "Dec 08, 2026"
  const enMonths = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
    dee: 12, dcc: 12, '0ec': 12, oec: 12, n0v: 11, '0ct': 10
  };
  const m1 = cleaned.match(/\b(\d{1,2})[\s\-/]*(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?|Dee|Dcc|0ec|Oec|N0v|0ct)(?:[\s,\-/]*(20\d{2}|\d{2}))?\b/i);
  if (m1) {
    const mon = enMonths[m1[2].slice(0, 3).toLowerCase()];
    const day = Number(m1[1]);
    let yr = baseYear;
    if (m1[3]) yr = m1[3].length === 2 ? 2000 + Number(m1[3]) : Number(m1[3]);
    if (mon && day >= 1 && day <= 31) return `${yr}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const m2 = cleaned.match(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?|Dee|Dcc|0ec|Oec)[\s\-/]+(\d{1,2})[\s,]+(20\d{2}|\d{2})\b/i);
  if (m2) {
    const mon = enMonths[m2[1].slice(0, 3).toLowerCase()];
    const day = Number(m2[2]);
    const yr = m2[3].length === 2 ? 2000 + Number(m2[3]) : Number(m2[3]);
    if (mon && day >= 1 && day <= 31) return `${yr}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  // Arabic month dates: "9 ديسمبر 2026", "09 ديسمبر", "23 نوفمبر 2026"
  const arMonths = {
    'يناير': 1, 'فبراير': 2, 'مارس': 3, 'ابريل': 4, 'مايو': 5, 'يونيو': 6,
    'يوليو': 7, 'اغسطس': 8, 'سبتمبر': 9, 'اكتوبر': 10, 'نوفمبر': 11, 'ديسمبر': 12
  };
  const mAr = normalizeArabic(cleaned).match(/\b(0?[1-9]|[12]\d|3[01])\s+(يناير|فبراير|مارس|ابريل|مايو|يونيو|يوليو|اغسطس|سبتمبر|اكتوبر|نوفمبر|ديسمبر)(?:\s+(20\d{2}))?\b/);
  if (mAr) {
    const day = Number(mAr[1]);
    const mon = arMonths[mAr[2]];
    const yr = mAr[3] ? Number(mAr[3]) : baseYear;
    if (mon && day >= 1 && day <= 31) return `${yr}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return fallback;
}

function matchKnownMerchant(txt) {
  for (const [rx, label, cat, sub] of KNOWN_MERCHANTS) {
    if (rx.test(txt)) return { label, category: cat, subCategory: sub || detectSubCategory(cat, label) };
  }
  return null;
}

const CURR_INLINE_RX = /(?:EGP|SAR|AED|USD|EUR|LE|L\.E\.?|ج\s*\.?\s*م\.?|جم|جنيه)/i;
const META_ONLY_LINE_RX = /(?:^|\s)(?:التاريخ|تاريخ\s*(?:العملية|المعاملة|التحويل)|الوقت|الرقم\s*المرجع[يى]|رقم\s*المرجع|حال[ةه]\s*العملي[ةه]|reference\s*(?:no|num|number)|transaction\s*(?:id|date)|^date\s*:?|^time\s*:?)/i;

function extractMoneyNumbers(line) {
  // Drop pure metadata lines (e.g. "08 Dec 2026 11:02 PM  التاريخ" or "الرقم المرجعي 3612...") when they lack any currency marker
  const filteredLines = normalizeDigits(line)
    .split('\n')
    .filter((ln) => !(META_ONLY_LINE_RX.test(ln) && !CURR_INLINE_RX.test(ln)))
    .join('\n');

  const s = filteredLines
    // Remove ISO / numeric / dot / OCR-spaced dates (2026-12-08, 08/12/2026, 26-12-09, 26 - 12 - 09, 09.12.2026)
    .replace(/\b\d{4}\s*[-/]\s*\d{1,2}\s*[-/]\s*\d{1,2}\b/g, ' ')
    .replace(/\b\d{4}\.\d{1,2}\.\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}\s*[-/]\s*\d{1,2}\s*[-/]\s*\d{2,4}\b/g, ' ')
    .replace(/\b\d{1,2}\.\d{1,2}\.\d{2,4}\b/g, ' ')
    // Remove English month dates including compact ("09DEC2026", "09-Dec-26") and OCR-fuzzy typos ("08 Dee 2026")
    .replace(/\b\d{1,2}[\s\-/]*(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?|Dee|Dcc|0ec|Oec|N0v|0ct)(?:[\s,\-/]*\d{2,4})?\b/gi, ' ')
    .replace(/\b(?:0?[1-9]|[12]\d|3[01])\s+[A-Za-z0]{2,9}[.,]?\s+20\d{2}\b/g, ' ')
    .replace(/\b[A-Za-z0]{2,9}\s+(?:0?[1-9]|[12]\d|3[01])[.,]?\s+20\d{2}\b/g, ' ')
    // Remove Arabic month dates (e.g. "8 ديسمبر 2026", "08 ديس")
    .replace(/\b\d{1,2}\s+(?:يناير|فبراير|مارس|[أا]بريل|مايو|يونيو|يوليو|[أا]غسطس|سبتمبر|[أا]كتوبر|نوفمبر|ديسمبر|ينا|فبر|مار|[أا]بر|ماي|يون|يول|[أا]غس|سبت|[أا]كت|نوف|ديس)(?:\s+20\d{2})?\b/g, ' ')
    // Remove stray day immediately before a year (e.g. "08 2026")
    .replace(/\b(?:0?[1-9]|[12]\d|3[01])\s+(?=20\d{2}\b)/g, ' ')
    // Remove times ("11:02 PM", "11:02PM", "11.02 PM", "11:02 م", "1102PM")
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:[AP]M|ص|م))?\b/gi, ' ')
    .replace(/\b\d{1,2}\.\d{2}\s*(?:[AP]M|ص|م)\b/gi, ' ')
    .replace(/\b\d{3,4}\s*[AP]M\b/gi, ' ')
    // Remove battery/VAT percentages ("85%", "14%") & loyalty points ("5,000 points")
    .replace(/\b\d{1,3}(?:\.\d+)?\s*%/g, ' ')
    .replace(/\b\d[\d,]*\s*(?:points?|pts|نقط[ةه]|نقاط)\b/gi, ' ')
    // Remove Arabic & English card/account suffixes ("المنتهية بـ 2019", "تنتهي ب 9842", "ending with 2019", "****9842")
    .replace(/(?:المنتهي[ةه]?|منتهي[ةه]?|تنته[يى])\s*(?:بـ?|ب|برقم)?\s*[*•xX\-]*\d{2,6}\b/g, ' ')
    .replace(/(?:ending\s*(?:with|in)?|last\s*4)\s*[*•xX\-]*\d{2,6}\b/gi, ' ')
    .replace(/(?:بطاق[ةه]|بطاقت(?:كم|ك)|كارت|حساب(?:كم|ك)?|card|acct?\.?)\s*(?:الائتماني[ةه]|الخصم)?\s*(?:رقم|no\.?|#)\s*[*•xX\-]*\d{2,6}\b/gi, ' ')
    .replace(/[*•●▪◦·xX]{2,}\s*\d{2,6}/g, ' ')
    // Remove Egyptian bank hotlines ("اتصل ب 19666", "للاستفسار 19888", "call 19623")
    .replace(/(?:اتصل\s*(?:بـ?|على|علي)?|للاستفسار|خدم[ةه]\s*العملاء|call|hotline|support)[^\n]{0,24}\b1\d{4}\b/gi, ' ')
    // Remove reference / auth / OTP / invoice IDs
    .replace(/(?:ref(?:erence)?|auth(?:orization)?|approval|trx|tx|id|no\.?|otp|code|مرجع|رقم\s*(?:العملي[ةه]|المرجع|الفاتور[ةه]|الطلب|التفويض)|كود|رمز|#)\s*[:.#\-]?\s*[a-z0-9]{4,}/gi, ' ')
    // Remove Egyptian mobile numbers & 7+ digit IDs
    .replace(/(?:\+?2)?01[0125]\d{8}\b/g, ' ')
    .replace(/\b\d{7,}\b/g, ' ');

  const found = [];
  // Prefer explicit currency-tagged values first (incl. OCR-spaced "ج م")
  const rx = /(?:(EGP|SAR|AED|USD|EUR|LE|L\.E\.?|ج\s*\.?\s*م\.?|جم|جنيه)\s*)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?:\s*(EGP|SAR|AED|USD|EUR|LE|L\.E\.?|ج\s*\.?\s*م\.?|جم|جنيه))?/gi;
  let m;
  while ((m = rx.exec(s)) !== null) {
    const intPart = m[2].replace(/,/g, '');
    const decPart = m[3] ? `.${m[3]}` : '';
    const val = parseFloat(`${intPart}${decPart}`);
    if (!Number.isFinite(val) || val <= 0 || val > 2_000_000) continue;
    // Skip obvious years
    if (!m[1] && !m[4] && !m[3] && val >= 2020 && val <= 2035) continue;
    const hasCurr = Boolean(m[1] || m[4]);
    const hasDec = Boolean(m[3]);
    const hasComma = m[2].includes(',');
    found.push({ val: Math.round(val * 100) / 100, hasCurr, hasDec, hasComma, index: m.index });
  }
  return found;
}

function detectBankHospital(norm, isSalary = false) {
  if (/eye\s*see|اي\s*سي/.test(norm)) return 'مستشفى Eye See';
  if (/الاكاديميه/.test(norm)) return 'الأكاديمية المصرية للعيون';
  if (/الجوي|air\s*hospital/.test(norm)) return 'المستشفى الجوي التخصصي';
  if (/الصفا/.test(norm)) return isSalary ? 'مستشفى الصفا' : 'تدخلات مستشفى الصفا';
  return '';
}

function extractCleanMerchant(trimmed) {
  let merchant = '';
  const mEn = trimmed.match(/\bat\s+([A-Za-z0-9*._&'\-\u0600-\u06FF ]{2,42}?)(?=\s+(?:on|date|at|in|using|via|for|ref|egp|\d{1,2}[/-]\d{1,2})|[.,;\n]|$)/i);
  const mArStrong = trimmed.match(/(?:لد[يى]|عند|لصالح)\s+([\u0600-\u06FFA-Za-z0-9*._\- ]{2,38}?)(?=\s+(?:بتاريخ|يوم|بمبلغ|بقيم[ةه]|مرجع|برقم|بنجاح|من\s*حساب|والحد|والرصيد|\d{1,2}[/-]\d{1,2})|[.,،;\n]|$)/);
  const mArWeak = trimmed.match(/(?:إل[يى]|الي|لـ|في|فى)\s+([\u0600-\u06FFA-Za-z0-9*._\- ]{2,38}?)(?=\s+(?:بتاريخ|يوم|بمبلغ|بقيم[ةه]|مرجع|برقم|بنجاح|من\s*حساب|والحد|والرصيد|\d{1,2}[/-]\d{1,2})|[.,،;\n]|$)/);
  if (mEn?.[1]) merchant = mEn[1].trim();
  else if (mArStrong?.[1]) merchant = mArStrong[1].trim();
  else if (mArWeak?.[1]) merchant = mArWeak[1].trim();

  // Reject bogus non-merchant bank/account/card boilerplate
  if (merchant && /^(?:بطاق|كارت|حساب|رقم|بنك|مبلغ|your\s+(?:credit|debit|account|card)|account|credit\s*card|debit\s*card|atm\b)/i.test(merchant)) {
    merchant = '';
  }
  return merchant;
}

function parseBankSmsBlock(block, fallbackDate, options) {
  // Priority 0: Ignore OTPs, verification codes, declined/failed/insufficient-funds alerts!
  if (NON_TX_BANK_SMS_RX.test(block)) return null;

  const cardLast4 = extractCardLast4(block);

  // Strip trailing available balance / credit limit / minimum due / service fees / inquiry footers
  // only when the remaining prefix still has a monetary amount!
  const rawBlock = normalizeDigits(block).trim();
  const stripped = rawBlock.replace(BANK_SMS_FOOTER_RX, '').trim();
  const trimmed = extractMoneyNumbers(stripped).length > 0 ? stripped : rawBlock;

  const nums = extractMoneyNumbers(trimmed);
  if (!nums.length) return null;

  // Pick first currency-tagged number, else first decimal number, else first number
  const chosen = nums.find((n) => n.hasCurr) || nums.find((n) => n.hasDec) || nums[0];
  if (!chosen || chosen.val <= 0) return null;

  const date = parseEnglishOrIsoDate(block, fallbackDate, options.refDate);
  const norm = normalizeArabic(trimmed);
  const fullNorm = normalizeArabic(block);

  // Priority 1: Refund / Reversal / Cashback (evaluate BEFORE credit repayment so "Refund credited to Credit Card" stays income/bonus!)
  if (/(?:\brefund\b|\breversal\b|reversed|cashback|تم\s*(?:استرداد|رد\s*مبلغ|ارجاع|إرجاع|عكس\s*(?:عملي[ةه]|معامل[ةه])))/i.test(block)) {
    const merchant = extractCleanMerchant(trimmed);
    const detectedPm = detectPaymentFromBlock(block);
    return {
      id: uid('img'),
      date,
      type: 'income',
      amount: chosen.val,
      category: 'bonus',
      subCategory: '',
      sheetCategory: '',
      allocBucket: '',
      description: merchant ? `استرداد مبلغ (${merchant})` : 'استرداد مبلغ',
      paymentMethod: detectedPm === 'cash' ? 'bank' : detectedPm,
      status: 'settled',
      hospital: '',
      anesthesiaType: '',
      caseCount: 0,
      incomeFrequency: 'daily',
      collectedDate: date,
      _bankAlertKind: 'refund',
      _cardLast4: cardLast4,
      rawInput: trimmed.slice(0, 180),
      parserSource: 'ocr-bank'
    };
  }

  // Priority 2: Credit Card Bill Repayment ("تم سداد مبلغ 15405.51 جم فى بطاقتكم الائتمانية المنتهية ب 2019", "Payment received on Credit Card", "credited to your Credit Card")
  // NEVER classify as income (even for "received"/"credited"/"إيداع"), NEVER classify as fuel, and NEVER set paymentMethod = 'credit'!
  if (CREDIT_CARD_REPAYMENT_RE.test(fullNorm)) {
    let repayPm = 'bank';
    if (/instapay|انستاباي|انستا\s*باي|تحويل\s*لحظي|ipn/.test(fullNorm)) repayPm = 'instapay';
    else if (/vodafone\s*cash|فودافون\s*كاش|etisalat\s*cash|اتصالات\s*كاش|orange\s*cash|اورانج\s*كاش|وي\s*باي|we\s*pay|fawry|فوري|محفظه/.test(fullNorm)) repayPm = 'wallet';
    else if (/(?:^|\s)(?:كاش|نقدي|نقدا|cash|branch\s*cash)(?=\s|$|[.,،])/.test(fullNorm)) repayPm = 'cash';

    const desc = cardLast4 ? `سداد بطاقة ائتمانية (****${cardLast4})` : 'سداد بطاقة ائتمانية';
    return {
      id: uid('img'),
      date,
      type: 'expense',
      amount: chosen.val,
      category: 'installments',
      subCategory: 'أقساط والتزامات شهرية',
      sheetCategory: SHEET_CATEGORY_ID_TO_NAME.installments || 'أقساط والتزامات',
      allocBucket: 'needs',
      description: desc,
      paymentMethod: repayPm,
      status: 'settled',
      hospital: '',
      anesthesiaType: '',
      caseCount: 0,
      incomeFrequency: '',
      collectedDate: date,
      _bankAlertKind: 'credit_payment',
      _cardLast4: cardLast4,
      rawInput: trimmed.slice(0, 180),
      parserSource: 'ocr-bank'
    };
  }

  // Priority 3: ATM Cash Withdrawal
  if (/(?:atm\s*(?:cash\s*)?withdrawal|cash\s*withdrawal|سحب\s*نقدي|ماكين[ةه]\s*(?:atm|صراف)|صراف\s*[آا]ل[يى]|(?:تم\s*سحب|withdrawn)[^\n]{0,35}\batm\b)/i.test(block)) {
    const atmPm = /كريديت|كريدت|ا[ئي]تمان|credit/.test(fullNorm) ? 'credit' : 'card';
    return {
      id: uid('img'),
      date,
      type: 'expense',
      amount: chosen.val,
      category: 'basics',
      subCategory: 'بقالة وطعام البيت',
      sheetCategory: SHEET_CATEGORY_ID_TO_NAME.basics || 'أساسيات ومعيشة',
      allocBucket: 'needs',
      description: cardLast4 ? `سحب نقدي ATM (****${cardLast4})` : 'سحب نقدي ATM',
      paymentMethod: atmPm,
      status: 'settled',
      hospital: '',
      anesthesiaType: '',
      caseCount: 0,
      incomeFrequency: '',
      collectedDate: date,
      _bankAlertKind: 'atm',
      _cardLast4: cardLast4,
      rawInput: trimmed.slice(0, 180),
      parserSource: 'ocr-bank'
    };
  }

  // Priority 4: Credit Card Statement Summary SMS
  if (/(?:تم\s*[إا]صدار\s*كشف\s*(?:حساب)?|كشف\s*حساب\s*(?:ال)?بطاق|statement\s*(?:has\s*been\s*)?(?:issued|generated|ready))/i.test(block)) {
    return {
      id: uid('img'),
      date,
      type: 'expense',
      amount: chosen.val,
      category: 'installments',
      subCategory: 'أقساط والتزامات شهرية',
      sheetCategory: SHEET_CATEGORY_ID_TO_NAME.installments || 'أقساط والتزامات',
      allocBucket: 'needs',
      description: cardLast4 ? `كشف حساب كريديت (****${cardLast4})` : 'كشف حساب كريديت',
      paymentMethod: 'bank',
      status: 'settled',
      hospital: '',
      anesthesiaType: '',
      caseCount: 0,
      incomeFrequency: '',
      collectedDate: date,
      _bankAlertKind: 'statement',
      _cardLast4: cardLast4,
      rawInput: trimmed.slice(0, 180),
      parserSource: 'ocr-bank'
    };
  }

  // Priority 5: Incoming Salary / Deposit / Transfer
  const isIncome = /(?:credited|deposited|received\s+(?:egp|a\s+transfer|transfer|money)|you\s*(?:have\s*)?received|salary|payroll|incoming|تم\s*(?:ايداع|استلام|اضافه)|تحويل\s*وارد|استلمت|نزل\s*مرتب|راتب|مرتب)/.test(norm)
    && !/(?:debited|charged|spent|purchase|paid|withdrawn|withdrawal|تم\s*(?:خصم|سحب|شراء|دفع|سداد|تسديد|استخدام)|تحويل\s*صادر)/.test(norm);

  let pm = detectPaymentFromBlock(block);
  const merchant = extractCleanMerchant(trimmed);

  // Guard: Vodafone/Orange/Etisalat Cash / WE Pay wallet transfers must NOT be mislabeled as telecom phone bills!
  const isWalletService = /(?:فودافون\s*كاش|vodafone\s*cash|اتصالات\s*كاش|etisalat\s*cash|[أا]ورانج\s*كاش|orange\s*cash|وي\s*باي|we\s*pay)/i.test(block)
    && !/(?:فاتور[ةه]|باق[ةه]|شحن\s*(?:رصيد|خط)|bill|recharge|bundle)/i.test(block);
  const rawKnown = matchKnownMerchant(`${merchant} ${trimmed}`);
  const known = (isWalletService && rawKnown && rawKnown.subCategory === 'فواتير واتصالات') ? null : rawKnown;

  let description;
  if (known) {
    description = known.label;
  } else if (merchant) {
    description = merchant;
  } else if (isWalletService) {
    const walletBrand = /فودافون|vodafone/i.test(block)
      ? 'فودافون كاش'
      : (/اتصالات|etisalat/i.test(block)
        ? 'اتصالات كاش'
        : (/اورانج|أورانج|orange/i.test(block) ? 'أورانج كاش' : 'وي باي'));
    description = isIncome ? `تحويل وارد (${walletBrand})` : `تحويل ${walletBrand}`;
  } else {
    description = isIncome ? 'تحويل وارد / إيداع' : 'عملية بنكية';
  }
  if (known && merchant && /kashier\*/i.test(merchant)) {
    description = known.label;
  }

  let category = known ? known.category : (isIncome ? 'bonus' : 'basics');
  let subCategory = known ? known.subCategory : '';
  if (!known) {
    const cls = classifyClause(`${description} ${trimmed}`, {
      expenseCategories: options.expenseCategories || DEFAULT_EXPENSE_CATEGORIES,
      incomeCategories: options.incomeCategories || DEFAULT_INCOME_CATEGORIES,
      learnedKeywords: options.learnedKeywords || {},
      hintType: isIncome ? 'income' : 'expense'
    });
    if (cls.type === (isIncome ? 'income' : 'expense')) {
      category = cls.category;
      subCategory = cls.subCategory || '';
    }
  }
  if (!isIncome && !subCategory) subCategory = detectSubCategory(category, `${description} ${trimmed}`);

  let hospital = '';
  if (isIncome) {
    const isSalSms = /مرتب|راتب|salary|payroll/.test(fullNorm);
    hospital = detectBankHospital(fullNorm, isSalSms);
    if (isSalSms) {
      category = 'salary';
      if (!/instapay|انستاباي|انستا\s*باي/.test(fullNorm)) pm = 'bank';
      if (!hospital) hospital = 'مستشفى الصفا';
      if (description === 'تحويل وارد / إيداع') {
        description = hospital ? `مرتب ${hospital}` : 'راتب شهري';
      }
    }
  }

  return {
    id: uid('img'),
    date,
    type: isIncome ? 'income' : 'expense',
    amount: chosen.val,
    category,
    subCategory: isIncome ? '' : subCategory,
    sheetCategory: isIncome ? '' : (SHEET_CATEGORY_ID_TO_NAME[category] || ''),
    allocBucket: isIncome ? '' : defaultBucketForCategory(category, `${description} ${trimmed}`),
    description,
    paymentMethod: pm,
    status: 'settled',
    hospital,
    anesthesiaType: '',
    caseCount: 0,
    incomeFrequency: isIncome ? (category === 'salary' ? 'monthly' : 'daily') : '',
    collectedDate: date,
    _cardLast4: cardLast4,
    rawInput: trimmed.slice(0, 180),
    parserSource: 'ocr-bank'
  };
}

function guessReceiptMerchant(lines) {
  const full = lines.slice(0, 12).join(' ');
  const known = matchKnownMerchant(full);
  if (known) return known;

  for (const line of lines.slice(0, 6)) {
    const s = line.trim();
    if (s.length < 3 || s.length > 48) continue;
    if (/^\d+[\d\s\-/:.,*]*$/.test(s)) continue;
    if (/(?:فاتور[ةه]\s*ضريبي|tax\s*invoice|receipt|welcome|أهلا|اهلا|بسم\s*الله|branch|فرع|س\.ت|ب\.ض|tel|phone|date|التاريخ)/i.test(s)) continue;
    return { label: s, category: null };
  }
  return { label: 'فاتورة / إيصال', category: null };
}

/**
 * Main OCR / screenshot text parser supporting:
 * - Multiple bank SMS / InstaPay / wallet alerts in one screenshot
 * - Credit card bill repayments, credit/debit purchases, ATM withdrawals, refunds, salary deposits
 * - Clean filtering of OTP codes & declined/insufficient-funds alerts
 * - Single store / pharmacy / lab / restaurant receipt (extracts grand total)
 * - Itemized multi-line receipts & WhatsApp / handwritten expense lists
 */
export function parseReceiptText(rawText, options = {}) {
  const {
    mode = 'auto', // 'auto' | 'total' | 'items'
    refDate = new Date(),
    expenseCategories = DEFAULT_EXPENSE_CATEGORIES,
    incomeCategories = DEFAULT_INCOME_CATEGORIES,
    learnedKeywords = {},
    hospitals = []
  } = options;

  const text = normalizeDigits(String(rawText || ''))
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!text) return [];

  const fallbackDate = toIsoDate(refDate);
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const fullOpts = { ...options, refDate, expenseCategories, incomeCategories, learnedKeywords, hospitals };

  // 1. Detect Bank SMS / InstaPay / Wallet notification blocks (works for 1 or multiple alerts!)
  // OCR frequently inserts blank lines (\n\n) between wrapped lines of the SAME SMS,
  // so split on explicit alert headers first and merge wrapped continuation paragraphs safely.
  if (mode !== 'items') {
    const alertStartRx = /(?=^(?:(?:CIB|QNB|NBE|Al\s*Ahly|Banque\s*Misr|AAIB|HSBC|Alex\s*Bank|ADIB|FAB(?:\s*Misr)?|Mashreq|Faisal|NBK|SAIB|EG\s*Bank|InstaPay|إنستاباي|انستاباي|Vodafone\s*Cash|فودافون\s*كاش|Etisalat\s*Cash|اتصالات\s*كاش|Orange\s*Cash|[أا]ورانج\s*كاش|WE\s*Pay|وي\s*باي|Fawry|فوري|valU|فاليو|Souhoola|سهول[ةه])\s*:|(?:Dear\s+Customer|Your\s+(?:Credit|Debit|Account|Card|OTP)|OTP\b|Payment\s+of|Thank\s+you\s+for\s+your|Purchase\s+of|ATM\s*(?:cash\s*)?withdrawal|Cash\s*withdrawal|Refund\s+of|Transaction\s+declined|تم\s*(?:سداد|تسديد|خصم|شراء|استخدام|تحويل|سحب|إيداع|ايداع|استلام|استرداد|رد|دفع|إضافة|اضافة|إصدار|اصدار|رفض)|معامل[ةه]\s*(?:شراء|سحب|دفع|مرفوض[ةه])|كود\s*(?:الت[أا]كيد|التحقق)|رمز\s*(?:الت[أا]كيد|التحقق))(?:[\s:,\-]|$)))/gim;
    const isNewAlertLine = (s) => /^(?:(?:CIB|QNB|NBE|Al\s*Ahly|Banque\s*Misr|AAIB|HSBC|Alex\s*Bank|ADIB|FAB(?:\s*Misr)?|Mashreq|Faisal|NBK|SAIB|EG\s*Bank|InstaPay|إنستاباي|انستاباي|Vodafone\s*Cash|فودافون\s*كاش|Etisalat\s*Cash|اتصالات\s*كاش|Orange\s*Cash|[أا]ورانج\s*كاش|WE\s*Pay|وي\s*باي|Fawry|فوري|valU|فاليو|Souhoola|سهول[ةه])\s*:|(?:Dear\s+Customer|Your\s+(?:Credit|Debit|Account|Card|OTP)|OTP\b|Payment\s+of|Thank\s+you\s+for\s+your|Purchase\s+of|ATM\s*(?:cash\s*)?withdrawal|Cash\s*withdrawal|Refund\s+of|Transaction\s+declined|تم\s*(?:سداد|تسديد|خصم|شراء|استخدام|تحويل|سحب|إيداع|ايداع|استلام|استرداد|رد|دفع|إضافة|اضافة|إصدار|اصدار|رفض)|معامل[ةه]\s*(?:شراء|سحب|دفع|مرفوض[ةه])|كود\s*(?:الت[أا]كيد|التحقق)|رمز\s*(?:الت[أا]كيد|التحقق))(?:[\s:,\-]|$))/i.test(s.trim());
    const headerStarts = text.split(alertStartRx).map((b) => b.trim()).filter((b) => b.length >= 10);
    const looksMultiSms = headerStarts.filter((b) => (BANK_ALERT_RX.test(b) && /\d/.test(b)) || NON_TX_BANK_SMS_RX.test(b)).length >= 2;

    // 1a. Single InstaPay transfer receipt screenshot (incl. Arabic UI: مبلغ التحويل / معاملة ناجحة / حالة العملية / الرقم المرجعي / @instapay)
    const senderHandle = extractInstaPayHandle(text);
    const hasInstaBrand = Boolean(senderHandle) || /(?:instapay|1nstapay|rnstapay|إنستاباي|انستاباي|انستا\s*باي)/i.test(text);
    const hasTransferUi = /(?:الرقم\s*المرجع[يى]|رقم\s*المرجع|reference\s*(?:num|no|number)|مبلغ\s*التحويل|تفاصيل\s*(?:التحويل|المعامل[ةه])|مشارك[ةه]\s*ال[إا]يصال|حال[ةه]\s*العملي[ةه]|معامل[ةه]\s*ناجح[ةه]|عملي[ةه]\s*ناجح[ةه]|successful\s*transaction|تمت\s*العملي[ةه]\s*بنجاح|تحويل\s*ناجح|تم\s*(?:التحويل|استلام\s*التحويل)\s*بنجاح)/i.test(text);
    const allNumsAll = extractMoneyNumbers(text);
    const currNumsAll = allNumsAll.filter((n) => n.hasCurr);
    const singleFallbackAmt = (currNumsAll.length === 0 && hasInstaBrand && hasTransferUi && !looksMultiSms)
      ? (allNumsAll.find((n) => n.hasComma && n.val >= 20)
        || allNumsAll.filter((n) => n.val >= 20 && n.val !== 12 && n.val !== 24).sort((a, b) => a.index - b.index)[0]
        || null)
      : null;
    const isSingleInstaReceipt = !looksMultiSms && !NON_TX_BANK_SMS_RX.test(text) && (
      (hasInstaBrand && currNumsAll.length === 1)
      || (hasTransferUi && currNumsAll.length === 1 && !/فاتور[ةه]\s*ضريبي|tax\s*invoice|sub\s*total/i.test(text))
      || Boolean(singleFallbackAmt)
    );

    if (isSingleInstaReceipt) {
      const chosenAmt = currNumsAll[0] || singleFallbackAmt;
      const normAll = normalizeArabic(text);
      const learned = senderHandle && learnedKeywords ? learnedKeywords[senderHandle] : null;
      const explicitInc = /(?:تم\s*استلام|استلمت|تحويل\s*وارد|received\s+(?:egp|transfer|money)|incoming)/i.test(normAll);
      const isCreditRepay = CREDIT_CARD_REPAYMENT_RE.test(normAll);
      const isInc = isCreditRepay
        ? false
        : (options.defaultType === 'income'
          ? true
          : (options.defaultType === 'expense'
            ? false
            : (learned ? learned.type === 'income' : explicitInc)));
      const dt = parseEnglishOrIsoDate(text, fallbackDate, refDate);
      const pickAfter = (labelRx) => {
        for (let i = 0; i < lines.length; i++) {
          if (labelRx.test(lines[i])) {
            const inline = lines[i].replace(labelRx, '').trim();
            const cand = inline.length >= 2 ? inline : (lines[i + 1] || '').trim();
            if (cand && cand.length >= 2 && !/^(?:الرقم|التاريخ|date|ref|cib\s*bank|حساب|مبلغ|حال[ةه]|معامل[ةه]|المستفيد$)/i.test(cand)) {
              return cand.slice(0, 42);
            }
          }
        }
        return '';
      };
      const party = isInc
        ? pickAfter(/^(?:من|from)\s*[:\-]?\s*/i)
        : pickAfter(/^(?:إل[يى]|الي|to)\s*[:\-]?\s*/i);
      const cleanParty = party && !/^[@\s•*.\d-]+$/.test(party) ? party : '';
      const defaultDesc = isCreditRepay
        ? 'سداد بطاقة ائتمانية (إنستاباي)'
        : (isInc
          ? (cleanParty ? `تحويل إنستاباي من ${cleanParty}` : 'تحويل إنستاباي وارد')
          : (cleanParty ? `تحويل إنستاباي إلى ${cleanParty}` : 'تحويل إنستاباي'));
      const desc = (learned?.description && learned.type === (isInc ? 'income' : 'expense'))
        ? learned.description
        : defaultDesc;
      const known = !learned ? matchKnownMerchant(`${cleanParty} ${text}`) : null;
      // Do NOT treat "محفظة فودافون كاش" wallet destination on an InstaPay transfer as a Vodafone phone bill!
      const isWalletLine = known && /vodafone|فودافون/i.test(known.label) && /فودافون\s*كاش|vodafone\s*cash|محفظ[ةه]/i.test(text);
      const safeKnown = isWalletLine ? null : known;
      const cls = (!learned && !safeKnown)
        ? classifyClause(isCreditRepay ? text : (cleanParty || desc), {
            expenseCategories,
            incomeCategories,
            learnedKeywords,
            hintType: isInc ? 'income' : 'expense'
          })
        : null;
      const cat = isCreditRepay
        ? 'installments'
        : (learned && learned.type === (isInc ? 'income' : 'expense') && learned.category
          ? learned.category
          : (safeKnown && !isInc
            ? safeKnown.category
            : (isInc
              ? (cls?.type === 'income' ? cls.category : 'cases')
              : (cls?.type === 'expense' ? cls.category : 'basics'))));
      const sub = isInc
        ? ''
        : (isCreditRepay
          ? 'أقساط والتزامات شهرية'
          : (learned?.subCategory || safeKnown?.subCategory || cls?.subCategory || detectSubCategory(cat, cleanParty || desc)));
      let hosp = isInc && learned?.hospital ? learned.hospital : '';
      if (isInc && !hosp) {
        hosp = detectBankHospital(normAll, cat === 'salary');
      }
      return [{
        id: uid('img'),
        date: dt,
        type: isInc ? 'income' : 'expense',
        amount: chosenAmt.val,
        category: cat,
        subCategory: sub,
        sheetCategory: isInc ? '' : (SHEET_CATEGORY_ID_TO_NAME[cat] || ''),
        allocBucket: isInc ? '' : defaultBucketForCategory(cat, desc),
        description: desc,
        paymentMethod: 'instapay',
        status: 'settled',
        hospital: hosp,
        anesthesiaType: '',
        caseCount: 0,
        incomeFrequency: isInc ? (cat === 'salary' ? 'monthly' : 'daily') : '',
        collectedDate: dt,
        senderHandle,
        _bankAlertKind: isCreditRepay ? 'credit_payment' : '',
        _learnedMatch: Boolean(learned),
        rawInput: text.slice(0, 180),
        parserSource: 'ocr-instapay'
      }];
    }

    let blocks;
    if (looksMultiSms) {
      blocks = headerStarts;
    } else {
      // Fallback to paragraph split, merging wrapped continuation lines & trailing balance/limit footers into their parent SMS block
      const rawParas = text.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
      const isFooterPara = (p) => /^(?:avail(?:able)?\s*(?:bal|limit)|credit\s*limit|min(?:imum)?\s*(?:due|payment)|service\s*fee|for\s*(?:inquiries|assistance)|please\s*call|call\s+1\d{4}|الرصيد|رصيدك|الحد\s*(?:الائتمان|المتاح|المتبقي|ال[أا]دن)|رسوم\s*(?:الخدم|التحويل)|للاستفسار|اتصل)/i.test(p.trim());
      blocks = [];
      for (let i = 0; i < rawParas.length; i++) {
        const cur = rawParas[i];
        const curNums = extractMoneyNumbers(cur);
        const curHasCurr = curNums.some((n) => n.hasCurr);
        if (BANK_ALERT_RX.test(cur) && curNums.length === 0 && rawParas[i + 1]) {
          blocks.push(`${cur}\n${rawParas[i + 1]}`);
          i++;
        } else if (
          blocks.length > 0
          && (BANK_ALERT_RX.test(blocks[blocks.length - 1]) || NON_TX_BANK_SMS_RX.test(blocks[blocks.length - 1]))
          && !isNewAlertLine(cur)
          && (!curHasCurr || isFooterPara(cur))
        ) {
          blocks[blocks.length - 1] += `\n${cur}`;
        } else if (blocks.length > 0 && /^(?:at|in|on|لد[يى]|في|فى|عند|إل[يى]|الي|بتاريخ)\s+/i.test(cur) && !isNewAlertLine(cur)) {
          blocks[blocks.length - 1] += `\n${cur}`;
        } else {
          blocks.push(cur);
        }
      }
      blocks = blocks.filter((b) => b.length >= 12);
    }

    const bankBlocks = blocks.filter((b) => BANK_ALERT_RX.test(b) || NON_TX_BANK_SMS_RX.test(b));
    if (bankBlocks.length >= 1 && (bankBlocks.length >= 2 || mode === 'auto')) {
      let ignoredNonTxCount = 0;
      const rawSms = bankBlocks
        .map((b) => {
          if (NON_TX_BANK_SMS_RX.test(b)) {
            ignoredNonTxCount++;
            return null;
          }
          const parsed = parseBankSmsBlock(b, fallbackDate, fullOpts);
          if (!parsed) return null;
          const hadCurr = extractMoneyNumbers(b).some((n) => n.hasCurr);
          return { parsed, hadCurr };
        })
        .filter(Boolean);
      // If EVERY detected bank alert was an OTP or declined/failed SMS, return [] immediately (do NOT fall through to Step 2/3!)
      if (ignoredNonTxCount > 0 && rawSms.length === 0) {
        return [];
      }
      const anyHadCurr = rawSms.some((x) => x.hadCurr);
      // Drop stray day-of-month (1..31) or hour numbers leaked from split date/footer paragraphs when a real currency amount exists
      const smsParsed = rawSms
        .filter((x) => !(anyHadCurr && !x.hadCurr && x.parsed.amount <= 31))
        .map((x) => x.parsed);
      if (smsParsed.length > 0) {
        const hasReceiptTotalWord = lines.some((l) => RECEIPT_TOTAL_RX.some((r) => r.rx.test(normalizeArabic(l))));
        if (smsParsed.length >= 2 || !hasReceiptTotalWord) {
          return smsParsed;
        }
      }
    }
  }

  // 2. Single Store Receipt Total mode (or auto when receipt total keywords exist)
  const docDate = parseEnglishOrIsoDate(text, fallbackDate, refDate);
  const docPm = detectPaymentFromBlock(text);

  const totalCandidates = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const normL = normalizeArabic(line);
    if (/sub\s*total|قبل\s*الضريب|غير\s*شامل|الباق[يى]|change\b|discount|خصم/i.test(normL)) continue;
    for (const rule of RECEIPT_TOTAL_RX) {
      if (rule.rx.test(normL)) {
        // Number could be on same line OR immediately next line (thermal OCR wrap)
        let nums = extractMoneyNumbers(line);
        if (!nums.length && lines[i + 1]) nums = extractMoneyNumbers(lines[i + 1]);
        if (nums.length) {
          const picked = nums[nums.length - 1];
          totalCandidates.push({ val: picked.val, score: rule.weight + (picked.hasDec ? 2 : 0) + (picked.hasCurr ? 2 : 0) + (i / lines.length) * 2 });
        }
      }
    }
  }

  if (mode === 'total' || (mode === 'auto' && totalCandidates.length > 0)) {
    let bestAmt = 0;
    if (totalCandidates.length > 0) {
      totalCandidates.sort((a, b) => b.score - a.score || b.val - a.val);
      bestAmt = totalCandidates[0].val;
    } else {
      // Fallback in explicit 'total' mode: largest reasonable monetary amount in image
      const allNums = lines
        .filter((l) => !RECEIPT_IGNORE_LINE_RX.test(l))
        .flatMap((l) => extractMoneyNumbers(l));
      if (allNums.length) {
        allNums.sort((a, b) => (b.hasCurr ? 1 : 0) - (a.hasCurr ? 1 : 0) || b.val - a.val);
        bestAmt = allNums[0].val;
      }
    }

    if (bestAmt > 0) {
      const mInfo = guessReceiptMerchant(lines);
      const cls = mInfo.category
        ? { type: 'expense', category: mInfo.category, subCategory: mInfo.subCategory || detectSubCategory(mInfo.category, mInfo.label) }
        : classifyClause(`${mInfo.label} ${text.slice(0, 350)}`, {
            expenseCategories,
            incomeCategories,
            learnedKeywords
          });
      const subCat = cls.type === 'income' ? '' : (cls.subCategory || detectSubCategory(cls.category, mInfo.label));
      return [{
        id: uid('img'),
        date: docDate,
        type: cls.type,
        amount: bestAmt,
        category: cls.category,
        subCategory: subCat,
        sheetCategory: cls.type === 'income' ? '' : (SHEET_CATEGORY_ID_TO_NAME[cls.category] || ''),
        allocBucket: cls.type === 'income' ? '' : defaultBucketForCategory(cls.category, mInfo.label),
        description: mInfo.label,
        paymentMethod: docPm,
        status: 'settled',
        hospital: '',
        anesthesiaType: '',
        caseCount: 0,
        incomeFrequency: cls.type === 'income' ? (cls.category === 'salary' ? 'monthly' : 'daily') : '',
        collectedDate: docDate,
        rawInput: text.slice(0, 180),
        parserSource: 'ocr-receipt'
      }];
    }
  }

  // 3. Multi-line / Itemized List mode (handwritten notes, WhatsApp list, table, itemized receipt)
  const itemHeaderIgnore = /^(?:date|time|التاريخ|الوقت|cash|visa|card|mastercard|debit|credit|tendered|paid|كاش|نقدي|نقدا|فيزا|المدفوع|تم الدفع)(?:[\s:]|$)/i;
  const itemLines = lines.filter((l) => {
    const nl = normalizeArabic(l);
    if (RECEIPT_IGNORE_LINE_RX.test(nl)) return false;
    if (RECEIPT_TOTAL_RX.some((r) => r.rx.test(nl))) return false;
    if (itemHeaderIgnore.test(nl)) return false;
    // Skip pure date/time lines like "06/12/2026 19:40"
    if (/^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/.test(nl)) return false;
    return /\d/.test(nl);
  });

  const out = [];
  for (const line of itemLines) {
    // Strip timestamps and weight/volume units (500g, 1L, 250ml, 2kg, 500جم) only when checking price
    const trailingM = line.match(/^(.+?)\s{2,}(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*(?:EGP|LE|ج\.م\.?|جم|جنيه)?$/i);
    if (trailingM) {
      const desc = trailingM[1].replace(/^\d+\s*[xX×*]\s*/, '').trim();
      const val = parseFloat(`${trailingM[2].replace(/,/g, '')}${trailingM[3] ? `.${trailingM[3]}` : ''}`);
      if (desc && Number.isFinite(val) && val > 0 && val < 1_000_000) {
        const cls = classifyClause(desc, { expenseCategories, incomeCategories, learnedKeywords });
        out.push({
          id: uid('img'),
          date: docDate,
          type: cls.type,
          amount: Math.round(val * 100) / 100,
          category: cls.category,
          subCategory: cls.type === 'income' ? '' : (cls.subCategory || detectSubCategory(cls.category, desc)),
          sheetCategory: cls.type === 'income' ? '' : (SHEET_CATEGORY_ID_TO_NAME[cls.category] || ''),
          allocBucket: cls.type === 'income' ? '' : defaultBucketForCategory(cls.category, desc),
          description: desc,
          paymentMethod: docPm,
          status: 'settled',
          hospital: '',
          anesthesiaType: '',
          caseCount: 0,
          incomeFrequency: cls.type === 'income' ? (cls.category === 'salary' ? 'monthly' : 'daily') : '',
          collectedDate: docDate,
          rawInput: line,
          parserSource: 'ocr-list'
        });
        continue;
      }
    }

    const sanitized = line
      .replace(/(?:المنتهي[ةه]?|منتهي[ةه]?|تنته[يى])\s*(?:بـ?|ب|برقم)?\s*[*•xX\-]*\d{2,6}\b/g, ' ')
      .replace(/(?:ending\s*(?:with|in)?|last\s*4)\s*[*•xX\-]*\d{2,6}\b/gi, ' ')
      .replace(/[*•●▪◦·xX]{2,}\s*\d{2,6}/g, ' ')
      .replace(/(?:اتصل\s*(?:بـ?|على|علي)?|للاستفسار|call|hotline)[^\n]{0,24}\b1\d{4}\b/gi, ' ')
      .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
      .replace(/\b\d+(?:\.\d+)?\s*(?:ml|l|g|gm|gr|kg|mg|oz|pcs|مل|لتر|جرام|كجم|كيلو)\b/gi, ' ');
    const parsedLine = parseNaturalText(sanitized, {
      refDate: new Date(`${docDate}T12:00:00`),
      expenseCategories,
      incomeCategories,
      learnedKeywords,
      hospitals
    });
    for (const d of parsedLine) {
      if (d.amount > 0 && d.amount < 1_000_000) {
        if (d.paymentMethod === 'cash' && docPm !== 'cash') d.paymentMethod = docPm;
        d.parserSource = 'ocr-list';
        out.push(d);
      }
    }
  }

  return out;
}
