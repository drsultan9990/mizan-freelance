/**
 * Google Sheets & Excel CSV/TSV Import, Export, Smart Column Auto-Mapping,
 * Duplicate Detection, and Two-Way Apps Script Live Sync.
 */

import { toIsoDate, uid, PAYMENT_METHODS } from './data.js';
import { normalizeArabic, normalizeDigits, classifyClause } from './parser.js';

/** Detect delimiter (tab vs comma vs semicolon) from sample text */
export function detectDelimiter(text) {
  const sample = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).slice(0, 5).join('\n');
  const tabs = (sample.match(/\t/g) || []).length;
  const commas = (sample.match(/,/g) || []).length;
  const semis = (sample.match(/;/g) || []).length;
  if (tabs >= commas && tabs >= semis && tabs > 0) return '\t';
  if (semis > commas && semis > 0) return ';';
  return ',';
}

/** RFC-4180 compliant CSV/TSV parser supporting quotes, escaped quotes, and multiline cells */
export function parseDelimitedText(raw, delimiter = null) {
  const text = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!text.trim()) return { headers: [], rows: [], delimiter: ',' };

  const sep = delimiter || detectDelimiter(text);
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((v) => v !== '')) rows.push(row);

  if (rows.length === 0) return { headers: [], rows: [], delimiter: sep };

  // Pad all rows to match header width
  const headers = rows[0].map((h, i) => h || `عمود ${i + 1}`);
  const dataRows = rows.slice(1).map((r) => {
    const out = [...r];
    while (out.length < headers.length) out.push('');
    return out;
  });

  return { headers, rows: dataRows, delimiter: sep };
}

/** Auto-detect mapping from arbitrary Arabic/English Google Sheet headers */
export function autoDetectColumns(headers) {
  const map = {
    date: -1,
    amount: -1,
    expenseAmount: -1,
    incomeAmount: -1,
    description: -1,
    subCategory: -1,
    category: -1,
    type: -1,
    paymentMethod: -1,
    hospital: -1,
    status: -1
  };

  const matchers = [
    ['date', ['تاريخ', 'التاريخ', 'يوم', 'اليوم', 'date', 'day', 'time', 'timestamp']],
    ['expenseAmount', ['مصروف', 'المصروف', 'مصاريف', 'منصرف', 'مدين', 'سحب', 'خارج', 'debit', 'expense', 'spent', 'out']],
    ['incomeAmount', ['دخل', 'الدخل', 'ايراد', 'الايراد', 'دائن', 'وارد', 'ايداع', 'قبض', 'credit', 'income', 'earned', 'in']],
    ['amount', ['مبلغ', 'المبلغ', 'قيمه', 'القيمه', 'سعر', 'السعر', 'تكلفه', 'التكلفه', 'اجمالي', 'الاجمالي', 'amount', 'price', 'cost', 'value', 'total']],
    ['description', ['وصف', 'الوصف', 'بيان', 'البيان', 'بند', 'البند', 'صنف', 'الصنف', 'تفاصيل', 'التفاصيل', 'ملاحظات', 'ملاحظه', 'اسم', 'description', 'desc', 'note', 'notes', 'item', 'title', 'memo', 'details']],
    ['subCategory', ['التصنيف الفرعي', 'تصنيف فرعي', 'فئه فرعيه', 'subcategory', 'sub category', 'sub_category']],
    ['category', ['فئه', 'الفئه', 'تصنيف', 'التصنيف', 'قسم', 'القسم', 'مجموعه', 'category', 'cat', 'group', 'tag']],
    ['type', ['نوع', 'النوع', 'حركه', 'نوع العمليه', 'type', 'kind', 'flow']],
    ['paymentMethod', ['دفع', 'طريقه الدفع', 'وسيله الدفع', 'محفظه', 'حساب', 'payment', 'method', 'wallet', 'account']],
    ['hospital', ['مستشفي', 'المستشفي', 'جهه', 'الجهه', 'مركز', 'المركز', 'مكان', 'المكان', 'عياده', 'hospital', 'clinic', 'source', 'place']],
    ['status', ['حاله', 'الحاله', 'تحصيل', 'status', 'state', 'paid']]
  ];

  headers.forEach((h, idx) => {
    const nh = normalizeArabic(h);
    if (!nh) return;
    // Skip technical ID columns
    if (nh === 'id' || nh === 'المعرف' || nh === 'المعرّف' || nh.includes('(id)')) return;
    if (nh === 'كود الفئه') return;

    for (const [field, kws] of matchers) {
      if (map[field] !== -1) continue;
      if (kws.some((k) => nh === k || nh.includes(k))) {
        // Disambiguate "نوع الشغل" from transaction "النوع"
        if (field === 'type' && nh.includes('تخدير')) continue;
        // Disambiguate "تاريخ التحصيل/الإنشاء" from primary date
        if (field === 'date' && (nh.includes('تحصيل') || nh.includes('انشاء') || nh.includes('تعديل'))) continue;
        map[field] = idx;
        break;
      }
    }
  });

  // If only one of expenseAmount/incomeAmount matched and amount didn't, keep it cleanly
  if (map.amount !== -1 && (map.expenseAmount === -1 || map.incomeAmount === -1)) {
    // Prefer single amount column if only one ambiguous column matched
    if (map.expenseAmount !== -1 && map.incomeAmount === -1) map.expenseAmount = -1;
    if (map.incomeAmount !== -1 && map.expenseAmount === -1) map.incomeAmount = -1;
  }

  return map;
}

/** Parse numeric currency string ("1,250.50 ج.م", "٢٥٠", "(500)", "-120") */
export function parseAmountCell(raw) {
  if (typeof raw === 'number') return raw;
  let s = normalizeDigits(raw).trim();
  if (!s) return NaN;
  const isParenNeg = /^\(.*\)$/.test(s);
  s = s.replace(/[^\d.,\-]/g, '');
  if (!s) return NaN;
  // Handle European decimal comma ("120,50") vs thousands comma ("1,250")
  if (/^\-?\d+,\d{1,2}$/.test(s) && !s.includes('.')) {
    s = s.replace(',', '.');
  } else {
    s = s.replace(/,/g, '');
  }
  const n = parseFloat(s);
  if (!Number.isFinite(n)) return NaN;
  return isParenNeg ? -Math.abs(n) : n;
}

/** Parse flexible date string from Google Sheets / Excel into YYYY-MM-DD */
export function parseDateCell(raw, fallbackDate = toIsoDate(new Date())) {
  if (!raw) return fallbackDate;
  const s = normalizeDigits(String(raw)).trim();
  if (!s) return fallbackDate;

  // ISO YYYY-MM-DD (optionally with timestamp)
  const iso = s.match(/^(20\d{2}|19\d{2})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }

  // DD/MM/YYYY or MM/DD/YYYY (default DD/MM/YYYY for Egypt/Arab world unless middle > 12)
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2}|19\d{2}|\d{2})/);
  if (dmy) {
    let a = Number(dmy[1]);
    let b = Number(dmy[2]);
    let y = Number(dmy[3]);
    if (y < 100) y += 2000;
    let day = a;
    let mon = b;
    if (b > 12 && a <= 12) {
      mon = a;
      day = b;
    }
    if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // DD/MM (current year)
  const dm = s.match(/^(\d{1,2})[-/](\d{1,2})$/);
  if (dm) {
    const y = new Date().getFullYear();
    const d = Number(dm[1]);
    const m = Number(dm[2]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // Excel / Sheets serial date (e.g. 46000)
  if (/^\d{5}(?:\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial > 30000 && serial < 70000) {
      const epoch = new Date(Date.UTC(1899, 11, 30));
      epoch.setUTCDate(epoch.getUTCDate() + serial);
      return toIsoDate(epoch);
    }
  }

  // Arabic month name ("5 ديسمبر 2026")
  const arMonths = ['يناير','فبراير','مارس','ابريل','مايو','يونيو','يوليو','اغسطس','سبتمبر','اكتوبر','نوفمبر','ديسمبر'];
  const norm = normalizeArabic(s);
  for (let i = 0; i < arMonths.length; i++) {
    if (norm.includes(arMonths[i])) {
      const dMatch = norm.match(/\b(\d{1,2})\b/);
      const yMatch = norm.match(/\b(20\d{2})\b/);
      if (dMatch) {
        const y = yMatch ? yMatch[1] : new Date().getFullYear();
        return `${y}-${String(i + 1).padStart(2, '0')}-${dMatch[1].padStart(2, '0')}`;
      }
    }
  }

  // Native Date fallback
  const dt = new Date(s);
  if (!Number.isNaN(dt.getTime()) && dt.getFullYear() >= 2000 && dt.getFullYear() <= 2100) {
    return toIsoDate(dt);
  }

  return fallbackDate;
}

/** Fingerprint for duplicate detection when re-importing sheets */
export function txFingerprint(tx) {
  const desc = normalizeArabic(tx.description || '').slice(0, 40);
  const amt = Math.round((Number(tx.amount) || 0) * 100);
  return `${tx.date}|${tx.type}|${amt}|${desc}`;
}

/** Resolve category name/code from sheet to one of app's categories */
function matchCategoryCell(rawCat, type, description, state) {
  const cats = type === 'income' ? state.incomeCategories : state.expenseCategories;
  const n = normalizeArabic(rawCat || '');
  if (n) {
    const exact = cats.find((c) => normalizeArabic(c.id) === n || normalizeArabic(c.name) === n);
    if (exact) return exact.id;
    const partial = cats.find((c) => normalizeArabic(c.name).includes(n) || n.includes(normalizeArabic(c.name)));
    if (partial) return partial.id;
  }
  const auto = classifyClause(`${rawCat || ''} ${description || ''}`, {
    expenseCategories: state.expenseCategories,
    incomeCategories: state.incomeCategories,
    learnedKeywords: state.learnedKeywords,
    hintType: type
  });
  return auto.type === type ? auto.category : (type === 'income' ? 'bonus' : 'other');
}

function matchPaymentCell(raw) {
  const n = normalizeArabic(raw || '');
  if (!n) return 'cash';
  for (const pm of PAYMENT_METHODS) {
    if (pm.id === n || normalizeArabic(pm.name) === n) return pm.id;
    if (pm.keywords.some((k) => n.includes(normalizeArabic(k)))) return pm.id;
  }
  return 'cash';
}

/** Convert parsed CSV/TSV rows into Mizan transaction objects with duplicate marking */
export function mapRowsToTransactions(rows, mapping, state, options = {}) {
  const { defaultType = 'expense', skipDuplicates = true } = options;
  const existingPrints = new Set((state.transactions || []).map(txFingerprint));
  const seenInBatch = new Set();

  const imported = [];
  let duplicates = 0;
  let skipped = 0;

  for (const r of rows) {
    const get = (idx) => (idx >= 0 && idx < r.length ? String(r[idx] || '').trim() : '');

    let type = defaultType;
    let amount = NaN;

    const useDual = mapping.expenseAmount >= 0 && mapping.incomeAmount >= 0;
    if (useDual) {
      const expVal = parseAmountCell(get(mapping.expenseAmount));
      const incVal = parseAmountCell(get(mapping.incomeAmount));
      if (Number.isFinite(incVal) && Math.abs(incVal) > 0 && (!Number.isFinite(expVal) || expVal === 0)) {
        type = 'income';
        amount = Math.abs(incVal);
      } else if (Number.isFinite(expVal) && Math.abs(expVal) > 0) {
        type = 'expense';
        amount = Math.abs(expVal);
      }
    } else if (mapping.amount >= 0) {
      const val = parseAmountCell(get(mapping.amount));
      if (Number.isFinite(val) && val !== 0) {
        if (val < 0 && mapping.type < 0) {
          type = 'expense';
          amount = Math.abs(val);
        } else {
          amount = Math.abs(val);
        }
      }
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      skipped++;
      continue;
    }

    // Explicit type column check
    if (mapping.type >= 0) {
      const nt = normalizeArabic(get(mapping.type));
      if (/دخل|ايراد|قبض|وارد|راتب|حاله|حالات|نبطش|income|credit|in\b/.test(nt)) type = 'income';
      else if (/مصروف|مصاريف|صرف|مدين|خارج|expense|debit|out\b/.test(nt)) type = 'expense';
    } else if (!useDual && mapping.description >= 0) {
      // Soft auto-detect if user's sheet mixes income & expenses without a Type column
      const descProbe = `${get(mapping.category)} ${get(mapping.description)}`;
      const cls = classifyClause(descProbe, {
        expenseCategories: state.expenseCategories,
        incomeCategories: state.incomeCategories,
        learnedKeywords: state.learnedKeywords
      });
      if (cls.type === 'income' && cls.confidence >= 0.78) {
        type = 'income';
      }
    }

    const date = parseDateCell(get(mapping.date));
    const rawDesc = get(mapping.description);
    const rawCat = get(mapping.category);
    const category = matchCategoryCell(rawCat, type, rawDesc, state);
    const catObj = [...state.expenseCategories, ...state.incomeCategories].find((c) => c.id === category);
    const description = rawDesc || rawCat || catObj?.name || 'عملية مستوردة';
    const paymentMethod = matchPaymentCell(get(mapping.paymentMethod));
    const hospital = get(mapping.hospital);

    let status = 'settled';
    if (type === 'income' && mapping.status >= 0) {
      const ns = normalizeArabic(get(mapping.status));
      if (/اجل|مؤجل|معلق|مستحق|غير محصل|pending|unpaid|due/.test(ns)) status = 'pending';
    }

    const tx = {
      id: uid('imp'),
      date,
      type,
      amount: Math.round(amount * 100) / 100,
      category,
      sheetCategory: type === 'expense' ? (catObj?.name || '') : '',
      subCategory: type === 'expense' ? (mapping.subCategory >= 0 ? get(mapping.subCategory) : '') : '',
      description,
      paymentMethod,
      status,
      hospital: type === 'income' ? hospital : '',
      anesthesiaType: '',
      caseCount: 0,
      incomeFrequency: type === 'income' ? (category === 'salary' ? 'monthly' : 'daily') : '',
      collectedDate: status === 'pending' ? '' : date,
      rawInput: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const fp = txFingerprint(tx);
    if (skipDuplicates && (existingPrints.has(fp) || seenInBatch.has(fp))) {
      duplicates++;
      continue;
    }
    seenInBatch.add(fp);
    imported.push(tx);
  }

  return { imported, duplicates, skipped };
}

/** Escape a CSV cell according to RFC-4180 */
function csvCell(v) {
  const s = String(v ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** Export transactions to UTF-8 BOM CSV ready for Google Sheets & Excel */
export function transactionsToCSV(transactions, allCategories) {
  const catMap = new Map(allCategories.map((c) => [c.id, c.name]));
  const pmMap = new Map(PAYMENT_METHODS.map((p) => [p.id, p.name]));

  const headers = [
    'المعرّف (ID)',
    'التاريخ',
    'النوع',
    'المبلغ',
    'الفئة',
    'التصنيف الفرعي',
    'الوصف',
    'طريقة الدفع',
    'الحالة',
    'المستشفى / الجهة',
    'نوع الشغل',
    'عدد الحالات',
    'دورية الدخل',
    'تاريخ التحصيل'
  ];

  const lines = [headers.map(csvCell).join(',')];
  const sorted = [...transactions].sort((a, b) => b.date.localeCompare(a.date));

  for (const tx of sorted) {
    const row = [
      tx.id,
      tx.date,
      tx.type === 'income' ? 'دخل' : 'مصروف',
      tx.amount,
      catMap.get(tx.category) || tx.sheetCategory || tx.category,
      tx.subCategory || '',
      tx.description,
      pmMap.get(tx.paymentMethod) || tx.paymentMethod || 'كاش',
      tx.status === 'pending' ? 'آجل / مستحق' : 'محصّل / مدفوع',
      tx.hospital || '',
      tx.anesthesiaType || '',
      tx.caseCount || '',
      tx.incomeFrequency === 'monthly' ? 'شهري' : (tx.incomeFrequency === 'daily' ? 'يومي' : ''),
      tx.collectedDate || ''
    ];
    lines.push(row.map(csvCell).join(','));
  }

  return '\uFEFF' + lines.join('\r\n');
}

/** Generate a clean Arabic sample CSV template for Google Sheets */
export function buildSampleTemplateCSV() {
  const today = toIsoDate(new Date());
  const rows = [
    ['التاريخ', 'النوع', 'المبلغ', 'الفئة', 'الوصف', 'طريقة الدفع', 'المستشفى', 'الحالة'],
    [today, 'مصروف', '250', 'بنزين ومواصلات', 'تفويل بنزين 95', 'كاش', '', 'مدفوع'],
    [today, 'مصروف', '85', 'قهوة وكافيهات', 'لاتيه قبل العمليات', 'إنستاباي', '', 'مدفوع'],
    [today, 'دخل', '4500', 'مشاريع ومهام', 'تسليم مشروع تصميم', 'إنستاباي', 'شركة النيل', 'محصّل'],
    [today, 'دخل', '2800', 'نبطشيات وشيفتات', 'نبطشية عناية 24 ساعة', 'تحويل بنكي', 'السلام الدولي', 'آجل'],
    [today, 'دخل', '14500', 'راتب شهري', 'الراتب الشهري الأساسي', 'تحويل بنكي', 'المستشفى الجامعي', 'محصّل']
  ];
  return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}

/** Pull rows from deployed Google Apps Script Web App URL */
export async function pullFromGoogleSheets(url, token = '', state) {
  const cleanUrl = String(url || '').trim();
  if (!/^https:\/\/script\.google\.com\//.test(cleanUrl)) {
    throw new Error('الرابط غير صالح — يجب أن يبدأ بـ https://script.google.com/');
  }
  const u = new URL(cleanUrl);
  if (token) u.searchParams.set('token', token);

  const res = await fetch(u.toString(), { method: 'GET', redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'فشل السحب من Google Sheets');

  const existingById = new Map(state.transactions.map((t) => [t.id, t]));
  const existingPrints = new Set(state.transactions.map(txFingerprint));
  const added = [];
  let updated = 0;

  for (const r of data.rows || []) {
    const amt = Math.abs(Number(r.amount) || 0);
    if (!amt) continue;
    const type = r.type === 'income' || /دخل/.test(String(r.type)) ? 'income' : 'expense';
    const tx = {
      id: String(r.id || uid('gs')),
      date: parseDateCell(r.date),
      type,
      amount: amt,
      category: matchCategoryCell(r.category || r.categoryName, type, r.description, state),
      description: String(r.description || 'من Google Sheets').trim(),
      paymentMethod: matchPaymentCell(r.paymentMethod),
      status: type === 'income' && /pending|اجل|معلق/.test(normalizeArabic(r.status || '')) ? 'pending' : 'settled',
      hospital: String(r.hospital || '').trim(),
      anesthesiaType: String(r.anesthesiaType || '').trim(),
      caseCount: Number(r.caseCount) || 0,
      incomeFrequency: r.incomeFrequency || (type === 'income' ? (r.category === 'salary' ? 'monthly' : 'daily') : ''),
      collectedDate: r.collectedDate || (r.status === 'pending' ? '' : parseDateCell(r.date)),
      rawInput: String(r.rawInput || ''),
      createdAt: r.createdAt || new Date().toISOString(),
      updatedAt: r.updatedAt || new Date().toISOString()
    };

    if (existingById.has(tx.id)) {
      const cur = existingById.get(tx.id);
      if (tx.updatedAt > (cur.updatedAt || '')) {
        Object.assign(cur, tx);
        updated++;
      }
    } else if (!existingPrints.has(txFingerprint(tx))) {
      added.push(tx);
      existingPrints.add(txFingerprint(tx));
    }
  }

  return { added, updated, remoteTotal: (data.rows || []).length };
}

/** Push local transactions to deployed Google Apps Script Web App URL */
export async function pushToGoogleSheets(url, token = '', transactions, allCategories, deletedIds = []) {
  const cleanUrl = String(url || '').trim();
  if (!/^https:\/\/script\.google\.com\//.test(cleanUrl)) {
    throw new Error('الرابط غير صالح — يجب أن يبدأ بـ https://script.google.com/');
  }
  const catMap = new Map(allCategories.map((c) => [c.id, c.name]));
  const rows = transactions.map((t) => ({
    ...t,
    categoryName: catMap.get(t.category) || t.category
  }));

  // Note: using text/plain avoids CORS preflight issues with Google Apps Script Web Apps
  const res = await fetch(cleanUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ token, rows, deletedIds })
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'فشل الرفع إلى Google Sheets');
  return data;
}

/**
 * Fetch CSV directly from a public / "Anyone with the link: Viewer" Google Sheets URL.
 * Supports optional ?gid= or #gid= to import a specific tab.
 */
export async function fetchPublicGoogleSheetCsv(sheetUrl, gidOverride = '') {
  const s = String(sheetUrl || '').trim();
  const idMatch = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (!idMatch) {
    throw new Error('رابط Google Sheets غير صحيح — تأكد إنه يحتوي على /spreadsheets/d/...');
  }
  const sheetId = idMatch[1];
  const gidMatch = s.match(/[?&#]gid=(\d+)/);
  const gid = String(gidOverride || (gidMatch ? gidMatch[1] : '')).trim();
  const exportUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv${gid ? `&gid=${encodeURIComponent(gid)}` : ''}`;

  const res = await fetch(exportUrl, { method: 'GET', redirect: 'follow' });
  if (res.status === 401 || res.status === 403) {
    throw new Error('الملف خاص (Private) — افتحه مؤقتاً "أي شخص لديه الرابط: عارض" أو صدّره كملف CSV');
  }
  if (!res.ok) throw new Error(`تعذر تحميل الشيت (HTTP ${res.status})`);
  const text = await res.text();
  if (/^\s*<!doctype html|<html/i.test(text)) {
    throw new Error('الملف يطلب تسجيل دخول Google — غيّر المشاركة مؤقتاً لـ "عارض" أو استخدم زر رفع CSV');
  }
  return text;
}

