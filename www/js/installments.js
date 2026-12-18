/**
 * Credit Card EPP / Installment Schedule Parser, Timeline Forecaster & Multimodal Extractor
 * Supports:
 * - Egyptian Bank EPP statements (CIB, NBE, Banque Misr, QNB, HSBC, AAIB, valU, Souhoola)
 * - Multimodal Gemini Flash / OpenAI Vision extraction from Screenshots, Photos & PDFs
 * - 100% Offline Table Parser (`parseEppScheduleText`) for OCR text, CSV, TSV, or pasted sheets
 * - Dynamic month-by-month remaining-balance & cash-flow relief timeline forecasting
 */

import { ARABIC_MONTHS, toIsoDate, uid } from './data.js';
import { callGeminiGenerate, cleanApiKey } from './gemini.js';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function toWesternDigits(str) {
  return String(str || '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٬]/g, ',')
    .replace(/[٫]/g, '.');
}

export function formatMonthKeyAr(ym) {
  const m = String(ym || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return '';
  const yr = Number(m[1]);
  const mo = Number(m[2]) - 1;
  if (mo < 0 || mo > 11) return ym;
  return `${ARABIC_MONTHS[mo]} ${yr}`;
}

export function addMonthsToYm(ym, delta) {
  const m = String(ym || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return '';
  const total = Number(m[1]) * 12 + (Number(m[2]) - 1) + Number(delta || 0);
  const yr = Math.floor(total / 12);
  const mo = ((total % 12) + 12) % 12;
  return `${yr}-${String(mo + 1).padStart(2, '0')}`;
}

/** Parse DD/MM/YYYY, DD-MM-YYYY, or YYYY-MM-DD into strict ISO YYYY-MM-DD */
export function parseEppDateToIso(raw) {
  const s = toWesternDigits(String(raw || '')).trim();
  if (!s) return '';
  const iso = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (iso) {
    const y = Number(iso[1]);
    const mo = Number(iso[2]);
    const d = Number(iso[3]);
    if (y >= 2015 && y <= 2035 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (dmy) {
    let a = Number(dmy[1]);
    let b = Number(dmy[2]);
    let y = Number(dmy[3]);
    if (y < 100) y += 2000;
    // Egyptian banks use DD/MM/YYYY; swap only if b > 12 and a <= 12
    let d = a;
    let mo = b;
    if (mo > 12 && d <= 12) {
      mo = a;
      d = b;
    }
    if (y >= 2015 && y <= 2035 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return '';
}

/**
 * Compute dynamic remaining months, end month, and remaining balance for any credit installment.
 * - For EPP plans with `startDate` + `tenorMonths`, Egyptian bank EPPs bill their 1st installment
 *   on the statement cycle following the purchase month (`startMonth + 1`), so remaining months
 *   auto-update every month cleanly!
 * - For manual installments without `startDate`/`tenorMonths`, preserves explicit `remainingMonths`.
 */
export function computeInstallmentSchedule(item, refDate = new Date()) {
  if (!item || typeof item !== 'object') return null;
  const monthlyAmount = r2(Math.max(0, Number(item.monthlyAmount) || 0));
  const dueDay = Math.max(1, Math.min(31, Math.round(Number(item.dueDay || item.dayOfMonth) || 25)));
  const paidMonths = Array.isArray(item.paidMonths) ? item.paidMonths : [];
  const startDate = parseEppDateToIso(item.startDate || '');
  const tenorMonths = Math.max(0, Math.round(Number(item.tenorMonths) || 0));
  const totalAmount = r2(Math.max(0, Number(item.totalAmount) || (tenorMonths > 0 ? monthlyAmount * tenorMonths : 0)));
  const cardLast4 = String(item.cardLast4 || '').replace(/\D/g, '').slice(-4);

  const refYm = toIsoDate(refDate).slice(0, 7);
  const isPaidThisMonth = paidMonths.includes(refYm);

  let remainingMonths = null;
  let paidCount = 0;
  let endMonth = '';
  let endMonthLabel = '';

  if (startDate && tenorMonths > 0) {
    const startY = Number(startDate.slice(0, 4));
    const startM = Number(startDate.slice(5, 7));
    const refY = refDate.getFullYear();
    const refM = refDate.getMonth() + 1;
    const monthsDiff = (refY - startY) * 12 + (refM - startM);
    // 1st EPP billing cycle is startMonth + 1; cycles completed prior to refYm = max(0, monthsDiff - 1)
    const elapsedBeforeRef = Math.max(0, monthsDiff - 1);
    paidCount = Math.min(tenorMonths, elapsedBeforeRef + (isPaidThisMonth ? 1 : 0));
    remainingMonths = Math.max(0, tenorMonths - paidCount);
    const startYm = startDate.slice(0, 7);
    endMonth = addMonthsToYm(startYm, tenorMonths);
    endMonthLabel = formatMonthKeyAr(endMonth);
  } else if (item.remainingMonths !== null && item.remainingMonths !== undefined && item.remainingMonths !== '') {
    remainingMonths = Math.max(0, Math.round(Number(item.remainingMonths) || 0));
    if (remainingMonths > 0) {
      endMonth = addMonthsToYm(refYm, isPaidThisMonth ? remainingMonths : remainingMonths - 1);
      endMonthLabel = formatMonthKeyAr(endMonth);
    }
  }

  const remainingTotal = remainingMonths !== null ? r2(remainingMonths * monthlyAmount) : 0;

  return {
    ...item,
    id: item.id || uid('inst'),
    name: String(item.name || 'قسط كريديت').trim(),
    monthlyAmount,
    dueDay,
    paidMonths,
    startDate,
    tenorMonths,
    totalAmount,
    cardLast4,
    paidCount,
    remainingMonths,
    remainingTotal,
    endMonth,
    endMonthLabel,
    isPaidThisMonth
  };
}

/** Composite dedup key that preserves distinct purchases at the same merchant (e.g. multiple DUBAI PHONE plans!) */
export function installmentSignature(item) {
  const normName = String(item?.name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, ' ')
    .trim();
  const start = parseEppDateToIso(item?.startDate || '');
  const tenor = Math.max(0, Math.round(Number(item?.tenorMonths) || 0));
  const amtCents = Math.round((Number(item?.monthlyAmount) || 0) * 100);
  return `${normName}|${start}|${tenor}|${amtCents}`;
}

/**
 * Merge newly imported installments into existing `state.creditInstallments` without duplicating
 * identical plans while preserving distinct rows at the same merchant.
 */
export function mergeInstallmentsList(existingList = [], incomingList = [], { replaceCard = false } = {}) {
  const existing = Array.isArray(existingList) ? existingList.map((x) => ({ ...x })) : [];
  const incoming = Array.isArray(incomingList) ? incomingList : [];
  const incomingCards = new Set(incoming.map((x) => String(x?.cardLast4 || '').replace(/\D/g, '').slice(-4)).filter(Boolean));

  const base = replaceCard && incomingCards.size
    ? existing.filter((x) => !incomingCards.has(String(x?.cardLast4 || '').replace(/\D/g, '').slice(-4)))
    : existing;

  const seen = new Map();
  for (let i = 0; i < base.length; i++) {
    seen.set(installmentSignature(base[i]), i);
  }

  let added = 0;
  let updated = 0;
  for (const raw of incoming) {
    const monthlyAmount = r2(Math.max(0, Number(raw?.monthlyAmount) || 0));
    if (!(monthlyAmount > 0)) continue;
    const cleanItem = {
      id: raw.id || uid('inst'),
      name: String(raw.name || 'قسط كريديت').trim(),
      monthlyAmount,
      dueDay: Math.max(1, Math.min(31, Math.round(Number(raw.dueDay || raw.dayOfMonth) || 25))),
      startDate: parseEppDateToIso(raw.startDate || ''),
      tenorMonths: Math.max(0, Math.round(Number(raw.tenorMonths) || 0)),
      totalAmount: r2(Math.max(0, Number(raw.totalAmount) || 0)),
      remainingMonths: raw.remainingMonths === null || raw.remainingMonths === undefined || raw.remainingMonths === ''
        ? null
        : Math.max(0, Math.round(Number(raw.remainingMonths) || 0)),
      cardLast4: String(raw.cardLast4 || '').replace(/\D/g, '').slice(-4),
      paidMonths: Array.isArray(raw.paidMonths) ? [...raw.paidMonths] : [],
      paymentMethod: raw.paymentMethod || 'bank'
    };
    const sig = installmentSignature(cleanItem);
    if (seen.has(sig)) {
      const idx = seen.get(sig);
      base[idx] = {
        ...base[idx],
        ...cleanItem,
        id: base[idx].id,
        paidMonths: Array.isArray(base[idx].paidMonths) ? base[idx].paidMonths : []
      };
      updated++;
    } else {
      seen.set(sig, base.length);
      base.push(cleanItem);
      added++;
    }
  }
  return { list: base, added, updated };
}

/**
 * Summarize an installment portfolio + compute month-by-month cash-flow relief milestones!
 */
export function summarizeInstallmentsPortfolio(rawList, refDate = new Date()) {
  const refYm = toIsoDate(refDate).slice(0, 7);
  const scheduled = (Array.isArray(rawList) ? rawList : [])
    .map((it) => computeInstallmentSchedule(it, refDate))
    .filter((it) => it && it.monthlyAmount > 0 && (it.remainingMonths === null || it.remainingMonths > 0 || it.isPaidThisMonth));

  const ongoing = scheduled.filter((it) => it.remainingMonths === null || it.remainingMonths > 0);
  const monthlyTotal = r2(ongoing.reduce((a, it) => a + it.monthlyAmount, 0));
  const remainingTotal = r2(ongoing.reduce((a, it) => a + it.remainingTotal, 0));
  const totalOriginal = r2(ongoing.reduce((a, it) => a + (it.totalAmount || it.remainingTotal), 0));
  const cards = [...new Set(ongoing.map((it) => it.cardLast4).filter(Boolean))];

  // Group ending milestones (month AFTER endMonth is when cash flow drops!)
  const dropByMonth = new Map();
  let longestEndMonth = '';
  for (const it of ongoing) {
    if (!it.endMonth) continue;
    if (!longestEndMonth || it.endMonth > longestEndMonth) longestEndMonth = it.endMonth;
    const reliefYm = addMonthsToYm(it.endMonth, 1);
    if (reliefYm <= refYm) continue;
    if (!dropByMonth.has(reliefYm)) {
      dropByMonth.set(reliefYm, { ym: reliefYm, label: formatMonthKeyAr(reliefYm), freedMonthly: 0, endingItems: [] });
    }
    const bucket = dropByMonth.get(reliefYm);
    bucket.freedMonthly = r2(bucket.freedMonthly + it.monthlyAmount);
    bucket.endingItems.push({ name: it.name, monthlyAmount: it.monthlyAmount, endMonthLabel: it.endMonthLabel });
  }

  let runningMonthly = monthlyTotal;
  const reliefTimeline = [...dropByMonth.values()]
    .sort((a, b) => a.ym.localeCompare(b.ym))
    .map((m) => {
      runningMonthly = r2(Math.max(0, runningMonthly - m.freedMonthly));
      return { ...m, newMonthlyTotal: runningMonthly };
    });

  // 3-month relief summary (very actionable for financial planning!)
  const ymPlus3 = addMonthsToYm(refYm, 3);
  const reliefWithin3Months = r2(
    reliefTimeline.filter((m) => m.ym <= ymPlus3).reduce((a, m) => a + m.freedMonthly, 0)
  );

  const monthlySchedule = [];
  let prevTotal = null;
  for (let m = 0; m < 12; m++) {
    const ym = addMonthsToYm(refYm, m);
    const activeInMonth = ongoing.filter((it) => !it.endMonth || it.endMonth >= ym);
    const totalInMonth = r2(activeInMonth.reduce((a, it) => a + (Number(it.monthlyAmount) || 0), 0));
    const endingThisMonth = ongoing.filter((it) => it.endMonth === ym).map((it) => it.name);
    if (m === 0 || totalInMonth !== prevTotal || endingThisMonth.length > 0) {
      monthlySchedule.push({
        ym,
        label: formatMonthKeyAr(ym),
        totalMonthly: totalInMonth,
        activeCount: activeInMonth.length,
        endingNames: endingThisMonth
      });
    }
    prevTotal = totalInMonth;
    if (totalInMonth === 0) break;
  }

  return {
    items: scheduled,
    ongoingCount: ongoing.length,
    monthlyTotal,
    remainingTotal,
    totalOriginal,
    cards,
    longestEndMonth,
    longestEndLabel: formatMonthKeyAr(longestEndMonth),
    reliefTimeline,
    reliefWithin3Months,
    monthlySchedule
  };
}

/**
 * 100% Offline Parser for Bank Credit Card EPP / Installment Tables (OCR text, CSV, TSV, or pasted rows).
 * Handles CIB "CREDIT CARD EPP TRANSACTIONS" format:
 *   Date | Description | Tenor | Amount | Installment Amount | Currency
 *   10/11/2026  BEST BUY 2B - MADDI  6 Months  1749  291.5  EGP
 */
export function parseEppScheduleText(rawText, refDate = new Date()) {
  const txt = toWesternDigits(String(rawText || ''))
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!txt) return { isEppSchedule: false, cardLast4: '', extractionDate: '', items: [] };

  const headerCue = /(?:CREDIT\s*CARD\s*EPP|EPP\s*TRANSACTIONS|Eligible\s*Transaction|Installment\s*Program|Installment\s*Amount|Tenor|جدول\s*[أا]قساط|[أا]قساط\s*(?:الكريديت|البطاق[ةه]|الائتمان)|المد[ةه]\s*بالشهور|قيم[ةه]\s*القسط)/i.test(txt);

  // Extract card last 4 digits (e.g. "Card Number: 5201 **** **** 2019" or "****2019")
  let cardLast4 = '';
  const cardMatch = txt.match(/(?:Card\s*Number|بطاق[ةه]\s*رقم|منتهي[ةه]\s*بـ?)[^\n]{0,28}?(\d{4})(?![^\n]*\d{4})\b/i)
    || txt.match(/(?:\*{4}|•{4}|x{4,})[\s-]*(\d{3,4})\b/i);
  if (cardMatch) cardLast4 = cardMatch[1];

  let extractionDate = '';
  const extMatch = txt.match(/(?:Date\s*of\s*Extraction|تاريخ\s*الاستخراج)\s*[:\-]?\s*(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})/i);
  if (extMatch) extractionDate = parseEppDateToIso(extMatch[1]);

  const lines = txt.split('\n').map((l) => l.trim()).filter(Boolean);
  const items = [];

  // Mode A: Structured CSV / TSV / Pipe table with header row
  const firstDelimLine = lines.find((l) => (l.includes(',') || l.includes('\t') || l.includes('|')) && /(?:description|merchant|التاجر|البيان|الاسم)/i.test(l) && /(?:installment|tenor|قسط|المد[ةه]|شهور)/i.test(l));
  if (firstDelimLine) {
    const delim = firstDelimLine.includes('\t') ? '\t' : (firstDelimLine.includes('|') ? '|' : ',');
    const splitRow = (line) => line.split(delim).map((c) => c.replace(/^["'\s]+|["'\s]+$/g, '').trim());
    const hIdx = lines.indexOf(firstDelimLine);
    const headers = splitRow(firstDelimLine).map((h) => h.toLowerCase());
    const idxDate = headers.findIndex((h) => /date|تاريخ/.test(h));
    const idxDesc = headers.findIndex((h) => /desc|merchant|name|تاجر|بيان|اسم/.test(h));
    const idxTenor = headers.findIndex((h) => /tenor|months|period|مد[ةه]|شهور/.test(h));
    const idxTotal = headers.findIndex((h) => /^(?:total|amount|principal|المبلغ|الإجمال[يى]|الاجمال[يى])$/.test(h) || (/amount/.test(h) && !/installment|monthly/.test(h)));
    const idxInst = headers.findIndex((h) => /installment|monthly|قسط/.test(h));

    if (idxDesc >= 0 && idxInst >= 0) {
      for (let i = hIdx + 1; i < lines.length; i++) {
        const cols = splitRow(lines[i]);
        if (cols.length < 2) continue;
        const name = (cols[idxDesc] || '').trim();
        const monthly = parseFloat(String(cols[idxInst] || '').replace(/[^\d.]/g, ''));
        if (!name || !Number.isFinite(monthly) || monthly <= 0) continue;
        const startDate = idxDate >= 0 ? parseEppDateToIso(cols[idxDate] || '') : '';
        const tenorMatch = idxTenor >= 0 ? String(cols[idxTenor] || '').match(/(\d{1,3})/) : null;
        const tenorMonths = tenorMatch ? Number(tenorMatch[1]) : 0;
        const total = idxTotal >= 0 ? parseFloat(String(cols[idxTotal] || '').replace(/[^\d.]/g, '')) : 0;
        items.push(computeInstallmentSchedule({
          id: uid('inst'),
          name,
          startDate,
          tenorMonths,
          totalAmount: Number.isFinite(total) && total > 0 ? r2(total) : (tenorMonths > 0 ? r2(monthly * tenorMonths) : 0),
          monthlyAmount: r2(monthly),
          cardLast4,
          dueDay: 25,
          paidMonths: []
        }, refDate));
      }
    }
  }

  // Mode B: Line-by-line bank EPP OCR / text row matching (e.g. "10/11/2026 BEST BUY 2B - MADDI 6 Months 1749 291.5 EGP")
  if (!items.length) {
    const rowRx = /^(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\s+(.+?)\s+(\d{1,3})\s*(?:Months?|Mos?\.?|M\b|شهر|شهور|[أا]شهر)\s+(\d+(?:,\d{3})*(?:\.\d{1,2})?)\s+(\d+(?:,\d{3})*(?:\.\d{1,2})?)(?:\s*(?:EGP|LE|USD|ج\.م|جم|جنيه))?$/i;

    for (const line of lines) {
      const cleanLine = line.replace(/[|•]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
      const m = cleanLine.match(rowRx);
      if (m) {
        const startDate = parseEppDateToIso(m[1]);
        const name = m[2].replace(/\s+/g, ' ').trim();
        const tenorMonths = Math.max(1, Number(m[3]) || 0);
        const n1 = parseFloat(m[4].replace(/,/g, ''));
        const n2 = parseFloat(m[5].replace(/,/g, ''));
        if (!name || !Number.isFinite(n1) || !Number.isFinite(n2) || n2 <= 0) continue;
        // Total is always >= monthly installment (when tenor > 1); guard swapped columns gracefully
        const totalAmount = tenorMonths > 1 ? Math.max(n1, n2) : n1;
        const monthlyAmount = tenorMonths > 1 ? Math.min(n1, n2) : n2;
        items.push(computeInstallmentSchedule({
          id: uid('inst'),
          name,
          startDate,
          tenorMonths,
          totalAmount: r2(totalAmount),
          monthlyAmount: r2(monthlyAmount),
          cardLast4,
          dueDay: 25,
          paidMonths: []
        }, refDate));
      }
    }
  }

  // Mode C: Fuzzy OCR row recovery (handles OCR misreading "Months" as "Monlhs"/"Month5" or splitting a line)
  if (!items.length && headerCue) {
    const fuzzyRx = /(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})\s+([A-Za-z0-9\u0600-\u06FF&.,'/\-\s]{2,48}?)\s+(\d{1,2})\s*(?:M[o0]n[tl1i]h[s5]?|شهر|شهور)\s+([\d,]+(?:\.\d{1,2})?)\s+([\d,]+(?:\.\d{1,2})?)/gi;
    let fm;
    while ((fm = fuzzyRx.exec(txt.replace(/\n+/g, ' '))) !== null) {
      const startDate = parseEppDateToIso(fm[1]);
      const name = fm[2].replace(/\s+/g, ' ').trim();
      const tenorMonths = Math.max(1, Number(fm[3]) || 0);
      const n1 = parseFloat(fm[4].replace(/,/g, ''));
      const n2 = parseFloat(fm[5].replace(/,/g, ''));
      if (!name || !Number.isFinite(n1) || !Number.isFinite(n2) || n2 <= 0) continue;
      const totalAmount = tenorMonths > 1 ? Math.max(n1, n2) : n1;
      const monthlyAmount = tenorMonths > 1 ? Math.min(n1, n2) : n2;
      items.push(computeInstallmentSchedule({
        id: uid('inst'),
        name,
        startDate,
        tenorMonths,
        totalAmount: r2(totalAmount),
        monthlyAmount: r2(monthlyAmount),
        cardLast4,
        dueDay: 25,
        paidMonths: []
      }, refDate));
    }
  }


  // Mode D: Eligible Transaction Menu (e.g. "4341xxxxxxxx842 ... 30/11/2026 Purchase,DUBAI PHONE 18M, CAIRO, EG 1111.11 367359924")
  if (!items.length) {
    const eligRx = /(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})\s+([A-Za-z0-9\u0600-\u06FF&.,'/\-\s]{3,80}?)\s+(\d+(?:,\d{3})*(?:\.\d{1,2})?)(?:\s+\d{6,})?(?:\s|$)/g;
    let em;
    const flat = txt.replace(/\n+/g, ' ');
    while ((em = eligRx.exec(flat)) !== null) {
      const startDate = parseEppDateToIso(em[1]);
      const desc = em[2].replace(/\s+/g, ' ').trim();
      const tenorMatch = desc.match(/\b(\d{1,2})\s*M\b/i);
      const totalAmount = parseFloat(em[3].replace(/,/g, ''));
      if (!tenorMatch || !Number.isFinite(totalAmount) || totalAmount <= 0) continue;
      const tenorMonths = Math.max(1, Number(tenorMatch[1]));
      const monthlyAmount = r2(totalAmount / tenorMonths);
      const cleanName = desc.replace(/^Purchase\s*,\s*/i, '').trim();
      items.push(computeInstallmentSchedule({
        id: uid('inst'),
        name: cleanName || desc,
        startDate,
        tenorMonths,
        totalAmount: r2(totalAmount),
        monthlyAmount,
        cardLast4,
        dueDay: 25,
        paidMonths: []
      }, refDate));
    }
  }

  return {
    isEppSchedule: items.length > 0 && (headerCue || items.length >= 2),
    cardLast4,
    extractionDate,
    items
  };
}

/**
 * Extract Credit Card EPP Installments from an image (screenshot/photo) or PDF using Gemini Flash Vision / OpenAI.
 * Returns `{ cardLast4, extractionDate, items, model, rawSummary }`.
 */
export async function extractEppScheduleWithAI(attachmentOrList, settings, { refDate = new Date(), fetchImpl = globalThis.fetch } = {}) {
  const attList = (Array.isArray(attachmentOrList) ? attachmentOrList : [attachmentOrList]).filter((a) => a && a.base64 && a.mimeType);
  const provider = settings?.aiProvider;
  const apiKey = cleanApiKey(settings?.aiApiKey || '');
  if (!apiKey || (provider !== 'gemini' && provider !== 'openai')) {
    throw new Error('NO_CLOUD_KEY');
  }
  if (!attList.length) {
    throw new Error('الملف المرفق غير صالح');
  }
  const attachment = attList[0];

  const todayIso = toIsoDate(refDate);
  const prompt = `You are a precision Egyptian bank statement & Credit Card EPP (Easy Payment Plan) extractor.
Today's date is ${todayIso}.
Inspect this image/document carefully and extract EVERY SINGLE credit card installment / EPP row into strict JSON.
CRITICAL RULES:
1. Preserve EVERY row individually — NEVER merge two rows that have the same merchant name (e.g., two different "DUBAI PHONE - MAADI" rows with different amounts or dates MUST be two separate objects in "installments").
2. Egyptian bank dates like "10/11/2026" or "07/02/2026" are DD/MM/YYYY! Convert every date strictly to "YYYY-MM-DD" (so 10/11/2026 -> "2026-11-10", 07/02/2026 -> "2026-02-07", 12/07/2025 -> "2025-07-12").
3. Extract exact decimal values for "monthlyAmount" (Installment Amount column, e.g. 291.5, 209.83, 1412.72, 1923.61) and "totalAmount" (Amount column, e.g. 1749, 50858, 34625), and integer "tenorMonths" (e.g. 6, 3, 18, 12, 36).
4. Extract "cardLast4" (last 4 digits of card number if shown, e.g. "2019") and "extractionDate" ("YYYY-MM-DD" if shown).
5. Return ONLY valid JSON with this exact schema (no markdown outside JSON):
{
  "isEppSchedule": true,
  "cardLast4": "2019",
  "extractionDate": "2026-12-09",
  "installments": [
    {
      "name": "BEST BUY 2B - MADDI",
      "startDate": "2026-11-10",
      "tenorMonths": 6,
      "totalAmount": 1749,
      "monthlyAmount": 291.5
    }
  ]
}
If this document is NOT an installment schedule, set "isEppSchedule": false and "installments": [].`;

  let rawJson = '';
  let usedModel = '';

  if (provider === 'gemini') {
    const gRes = await callGeminiGenerate(apiKey, {
      contents: [{
        role: 'user',
        parts: [
          { text: prompt },
          ...attList.map((a) => ({ inline_data: { mime_type: a.mimeType, data: a.base64 } }))
        ]
      }],
      generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 2048 }
    }, { configuredModel: settings?.aiModel || '', fetchImpl });
    rawJson = gRes.text || '';
    usedModel = gRes.model;
  } else {
    if (!attachment.mimeType.startsWith('image/')) {
      throw new Error('OpenAI Vision يدعم الصور فقط — لملفات PDF استخدم Gemini Flash');
    }
    usedModel = (settings?.aiModel || 'gpt-4o-mini').trim();
    const res = await fetchImpl('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: usedModel,
        response_format: { type: 'json_object' },
        max_tokens: 1800,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: `data:${attachment.mimeType};base64,${attachment.base64}` } }
          ]
        }]
      })
    });
    if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
    rawJson = (await res.json())?.choices?.[0]?.message?.content || '';
  }

  const cleaned = rawJson.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(cleaned);
  const cardLast4 = String(parsed?.cardLast4 || '').replace(/\D/g, '').slice(-4);
  const extractionDate = parseEppDateToIso(parsed?.extractionDate || '');
  const rawArr = Array.isArray(parsed?.installments) ? parsed.installments : [];

  const items = rawArr
    .map((x) => {
      const monthly = r2(Math.max(0, Number(x?.monthlyAmount) || 0));
      if (!(monthly > 0)) return null;
      const tenor = Math.max(0, Math.round(Number(x?.tenorMonths) || 0));
      const total = r2(Math.max(0, Number(x?.totalAmount) || (tenor > 0 ? monthly * tenor : 0)));
      return computeInstallmentSchedule({
        id: uid('inst'),
        name: String(x?.name || 'قسط كريديت').trim(),
        startDate: parseEppDateToIso(x?.startDate || ''),
        tenorMonths: tenor,
        totalAmount: total,
        monthlyAmount: monthly,
        cardLast4: String(x?.cardLast4 || cardLast4).replace(/\D/g, '').slice(-4),
        dueDay: 25,
        paidMonths: []
      }, refDate);
    })
    .filter(Boolean);

  return {
    isEppSchedule: Boolean(parsed?.isEppSchedule) && items.length > 0,
    cardLast4,
    extractionDate,
    items,
    model: usedModel
  };
}

/**
 * What-If Purchase & Installment Decision Simulator.
 * Compares the next 12 months BEFORE vs AFTER a proposed purchase/installment
 * and automatically checks if delaying 1–6 months avoids a peak pressure month.
 */
export function simulatePurchaseDecision(existingInstallments = [], {
  name = 'مشتريات جديدة',
  totalAmount = 0,
  months = 6,
  startMonthOffset = 0,
  monthlyIncome = 0,
  recurringTotal = 0,
  refDate = new Date()
} = {}) {
  const total = r2(Math.max(0, Number(totalAmount) || 0));
  const tenor = Math.max(1, Math.min(60, Math.round(Number(months) || 1)));
  const offset = Math.max(0, Math.min(12, Math.round(Number(startMonthOffset) || 0)));
  const monthlyAdded = r2(total / tenor);
  const inc = Math.max(0, Number(monthlyIncome) || 0);
  const rec = Math.max(0, Number(recurringTotal) || 0);

  const port = summarizeInstallmentsPortfolio(existingInstallments, refDate);
  const ongoing = (port.items || []).filter((it) => it.remainingMonths === null || it.remainingMonths > 0);
  const refYm = `${refDate.getFullYear()}-${String(refDate.getMonth() + 1).padStart(2, '0')}`;

  const computeHorizon = (startOff) => {
    const rows = [];
    for (let m = 0; m < 12; m++) {
      const ym = addMonthsToYm(refYm, m);
      const activeInMonth = ongoing.filter((it) => !it.endMonth || it.endMonth >= ym);
      const before = r2(activeInMonth.reduce((a, it) => a + (Number(it.monthlyAmount) || 0), 0));
      const added = (m >= startOff && m < startOff + tenor) ? monthlyAdded : 0;
      const after = r2(before + added);
      const totalCommitAfter = r2(after + rec);
      const commitPct = inc > 0 ? r2((totalCommitAfter / inc) * 100) : 0;
      const endingNames = ongoing.filter((it) => it.endMonth === ym).map((it) => it.name);
      rows.push({
        monthOffset: m,
        ym,
        label: m === 0 ? 'الشهر ده' : formatMonthKeyAr(ym),
        before,
        added,
        after,
        totalCommitAfter,
        commitPct,
        endingNames
      });
    }
    return rows;
  };

  const horizon = computeHorizon(offset);
  const peakBefore = horizon.reduce((mx, r) => Math.max(mx, r.before), 0);
  let peakRow = horizon[0];
  for (const r of horizon) {
    if (r.after > peakRow.after) peakRow = r;
  }
  const peakAfter = peakRow.after;
  const peakCommitPct = peakRow.commitPct;

  // Scan delaying by 1..6 months to see if waiting reduces peak load significantly
  let bestDelay = null;
  if (total > 0 && ongoing.length > 0) {
    let bestPeak = peakAfter;
    let bestOff = offset;
    for (let d = 1; d <= 6; d++) {
      const candOff = offset + d;
      if (candOff > 10) break;
      const candRows = computeHorizon(candOff);
      const candPeak = candRows.reduce((mx, r) => Math.max(mx, r.after), 0);
      if (candPeak + 200 < bestPeak) {
        bestPeak = candPeak;
        bestOff = candOff;
      }
    }
    if (bestOff > offset) {
      const startYm = addMonthsToYm(refYm, bestOff);
      const freedBefore = ongoing
        .filter((it) => it.endMonth && it.endMonth < startYm && it.endMonth >= refYm)
        .map((it) => it.name);
      bestDelay = {
        delayMonths: bestOff - offset,
        startMonthOffset: bestOff,
        startMonthLabel: formatMonthKeyAr(startYm),
        newPeakAfter: bestPeak,
        savingsAtPeak: r2(peakAfter - bestPeak),
        freedItems: freedBefore.slice(0, 3)
      };
    }
  }

  let verdict = 'safe';
  let verdictTitle = 'آمن — في حدود السيولة ✓';
  if (inc > 0) {
    if (peakCommitPct > 38) {
      verdict = 'risky';
      verdictTitle = 'مضغوط — الأفضل التأجيل أو تقليل المبلغ ⛔';
    } else if (peakCommitPct > 25) {
      verdict = 'caution';
      verdictTitle = 'ممكن — بس بضغط متوسط على الشهر ⚠️';
    }
  } else if (monthlyAdded > 3000) {
    verdict = 'caution';
    verdictTitle = 'قسط ملحوظ — راجع السيولة المتاحة ⚠️';
  }

  let advice = '';
  if (bestDelay) {
    const endedNote = bestDelay.freedItems.length ? ` (بعد ما ${bestDelay.freedItems.join(' و ')} تخلص)` : '';
    advice = `لو استنيت ${bestDelay.delayMonths} ${bestDelay.delayMonths === 1 ? 'شهر' : 'شهور'} وبدأت في **${bestDelay.startMonthLabel}**${endedNote}، أعلى شهر أقساط هينزل بـ **${bestDelay.savingsAtPeak.toLocaleString('en-US')} ج.م**!`;
  } else if (verdict === 'safe') {
    advice = `القسط الإضافي (${monthlyAdded.toLocaleString('en-US')} ج.م/شهر) مريح ضمن دخلك المتوقع، وأعلى شهر التزامات هيكون ${peakCommitPct}% من الدخل.`;
  } else if (verdict === 'caution') {
    advice = `أعلى شهر التزامات هيوصل لـ ${peakCommitPct}% من الدخل (${peakRow.label}) — حاول تزود مدة التقسيط أو تستنى شهرين.`;
  } else {
    advice = `الالتزامات في ${peakRow.label} هتوصل لـ ${peakCommitPct}% من دخلك الشهري — ضغط عالي على الكاش، الأفضل التأجيل أو تقليل المبلغ.`;
  }

  return {
    name: String(name || 'مشتريات جديدة').trim(),
    totalAmount: total,
    months: tenor,
    startMonthOffset: offset,
    monthlyAdded,
    peakBefore,
    peakAfter,
    peakMonthLabel: peakRow.label,
    peakCommitPct,
    verdict,
    verdictTitle,
    advice,
    bestDelay,
    horizon
  };
}

