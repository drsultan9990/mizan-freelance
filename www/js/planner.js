/**
 * Mizan Smart Spending Diagnosis, Income Allocation Planner & Savings Toolkit.
 * 100% offline-first engine designed specifically for Egyptian anesthesiologists
 * with dual income (fixed monthly salary + variable daily OR lists / shifts).
 */

import { fromIsoDate, getPeriodRange, filterByRange, summarizeTransactions } from './analytics.js';
import {
  ARABIC_MONTHS,
  ARABIC_MONTHS_SHORT,
  toIsoDate,
  isSalaryLoggedInMonth,
  baseSubCategory,
  isWorkFoodSub,
  isWorkDrinkSub,
  detectSubCategory,
  defaultBucketForCategory
} from './data.js';
import { callGeminiGenerate, cleanApiKey } from './gemini.js';
import { computeInstallmentSchedule, summarizeInstallmentsPortfolio } from './installments.js';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const roundTo = (n, step = 50) => {
  const v = Number(n) || 0;
  if (v <= 0) return 0;
  return Math.max(step, Math.round(v / step) * step);
};
const roundNearest = (n, step = 50) => Math.round((Number(n) || 0) / step) * step;

export const PLAN_BUCKETS = [
  {
    id: 'needs',
    name: 'أساسيات ومعيشة والتزامات',
    shortName: 'أساسيات ومعيشة',
    color: '#2D8A68',
    isSaving: false,
    hint: 'أساسيات ومعيشة + أقساط والتزامات (شاملة أقساط الكريديت) + صدقات وتبرعات — بدون دليفري البيت'
  },
  {
    id: 'emergency',
    name: 'صندوق الطوارئ والرصيد الطبي',
    shortName: 'طوارئ وطبي',
    color: '#2B6CB0',
    isSaving: true,
    hint: 'سيولة يومية بالبنك للطوارئ أو تحاليل/أشعة مفاجئة بدل الكريديت'
  },
  {
    id: 'wealth',
    name: 'بناء الثروة والادخار (ذهب/أصول)',
    shortName: 'ثروة وذهب',
    color: '#C2820A',
    isSaving: true,
    hint: 'سبائك ذهب / صناديق استثمار / شهادات — لا يُمس للمصاريف اليومية'
  },
  {
    id: 'pro',
    name: 'مصاريف الشغل (مهنية وصيانة)',
    shortName: 'مصاريف الشغل',
    color: '#0D6E6E',
    isSaving: false,
    hint: 'مصاريف مهنية وتنقلات (وجبات ومشروبات عمل ومواقف) + صيانة سيارة — بدون البنزين'
  },
  {
    id: 'fuel',
    name: 'بنزين السيارة (بند مستقل)',
    shortName: 'بنزين',
    color: '#0284C7',
    isSaving: false,
    hint: 'تفويل وبنزين السيارة — مفصول تماماً عن مصاريف الشغل والأساسيات'
  },
  {
    id: 'leisure',
    name: 'رفاهية ودليفري البيت',
    shortName: 'رفاهية ودليفري',
    color: '#6D597A',
    isSaving: false,
    hint: 'أكل دليفري في البيت (بند مستقل) + مصاريف شخصية وترفيه'
  }
];

export const PRESET_PCTS = {
  balanced: { needs: 40, emergency: 20, wealth: 20, pro: 5, fuel: 5, leisure: 10 },
  aggressive: { needs: 35, emergency: 25, wealth: 25, pro: 4, fuel: 4, leisure: 7 }
};

const CARRY_OVER_RE = /مرحل|مرحّل|مُرحّل|تسوية افتتاحية|رصيد افتتاحي|رصيد سابق|carry\s*over|opening balance/i;
const FIXED_DESC_RE = /حضانة.*(اشتراك|شهر)|اشتراك.*حضانة|إيجار|ايجار|قسط|جمعية|جمعيه|فاتورة|باقة\s*الموبايل|الإنترنت|الانترنت|التليفون\s*الأرضي|كهرباء|مياه\s*حكوم|غاز\s*طبيعي|تأمين|صيانة\s*كمبوند|قرض|مصاريف\s*مدرس|rent|installment/i;
const EXCEPTIONAL_DESC_RE = /استثنائي|استثنائيه|استثنائية|طارئ|طارئة|عملية\s*جراحية|عمرة|حج|سفرية|جهاز\s*كهرب|أثاث|اثاث|one[- ]?off/i;
const DELIVERY_DESC_RE = /دليفري|دليفرى|طلبات|مطعم|شاورما|بيتزا|برجر|ماك|كنتاكي|مشويات|كريب|ساندوتش|كشري|عزومة|تسيباس|بلبن|talabat|elmenus|delivery/i;

export function isCarryOverIncome(tx) {
  if (!tx || tx.type !== 'income') return false;
  return CARRY_OVER_RE.test(String(tx.description || ''));
}

export function isFixedExpenseTx(tx, catMap) {
  if (!tx || tx.type !== 'expense') return false;
  if (tx.installmentId) return true;
  if (tx.category === 'installments' || tx.category === 'bills' || tx.category === 'housing') return true;
  const sub = baseSubCategory(tx.subCategory || '');
  if (sub === 'فواتير واتصالات' || sub === 'أقساط والتزامات شهرية') return true;
  if (catMap?.get(tx.category)?.fixed) return true;
  const amt = Number(tx.amount) || 0;
  return amt >= 250 && FIXED_DESC_RE.test(String(tx.description || ''));
}

/** Normalize bucket percentages to integer values summing cleanly to 100 (largest remainder). */
export function normalizePcts(rawMap) {
  const keys = PLAN_BUCKETS.map((b) => b.id);
  const cleaned = keys.map((k) => Math.max(0, Number(rawMap?.[k]) || 0));
  const sum = cleaned.reduce((a, b) => a + b, 0);
  if (sum <= 0) return { ...PRESET_PCTS.balanced };

  const scaled = cleaned.map((v) => (v / sum) * 100);
  const floors = scaled.map((v) => Math.floor(v));
  let rem = 100 - floors.reduce((a, b) => a + b, 0);

  const order = scaled
    .map((v, i) => ({ i, frac: v - floors[i], orig: cleaned[i] }))
    .sort((a, b) => b.frac - a.frac || b.orig - a.orig);

  for (let k = 0; k < rem; k++) {
    floors[order[k % order.length].i]++;
  }

  const out = {};
  keys.forEach((k, i) => { out[k] = floors[i]; });
  return out;
}

/** Format compact Arabic range label for two ISO dates. */
function formatIsoSpan(startIso, endIso) {
  if (!startIso || !endIso) return 'لا توجد بيانات';
  const s = fromIsoDate(startIso);
  const e = fromIsoDate(endIso);
  if (s.getFullYear() === e.getFullYear() && s.getMonth() === e.getMonth()) {
    return `${s.getDate()} – ${e.getDate()} ${ARABIC_MONTHS[s.getMonth()]}`;
  }
  return `${s.getDate()} ${ARABIC_MONTHS_SHORT[s.getMonth()]} – ${e.getDate()} ${ARABIC_MONTHS_SHORT[e.getMonth()]}`;
}

/**
 * Find the most recent continuous tracking window inside the last 120 days,
 * skipping isolated early sparse test days separated by >= 10 quiet days.
 */
export function detectTrackingWindow(transactions, refDate = new Date()) {
  const today = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate(), 12, 0, 0);
  const cutoffDt = new Date(today);
  cutoffDt.setDate(today.getDate() - 120);
  const cutoffIso = toIsoDate(cutoffDt);
  const todayIso = toIsoDate(today);

  const recent = (transactions || [])
    .filter((t) => t && t.date && t.date >= cutoffIso && t.date <= todayIso)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (!recent.length) {
    return {
      startIso: '',
      endIso: '',
      label: 'لا توجد بيانات بعد',
      spanDays: 0,
      activeDays: 0,
      monthsCovered: 0,
      confidence: 'low',
      confidenceLabel: 'مبدئي — سجّل عملياتك أولاً',
      ignoredEarlyCount: 0,
      ignoredEarlyTotal: 0,
      txs: []
    };
  }

  const uniqueDates = [...new Set(recent.map((t) => t.date))].sort();
  // Walk backwards from most recent date to detect a gap >= 10 days separating a tiny early snippet
  let clusterStartIso = uniqueDates[0];
  for (let i = uniqueDates.length - 1; i > 0; i--) {
    const gap = Math.round((fromIsoDate(uniqueDates[i]) - fromIsoDate(uniqueDates[i - 1])) / 86400000);
    if (gap >= 10) {
      const rightSpan = Math.round((fromIsoDate(uniqueDates[uniqueDates.length - 1]) - fromIsoDate(uniqueDates[i])) / 86400000) + 1;
      const leftUniqueCount = i;
      if (rightSpan >= 10 && leftUniqueCount <= 6) {
        clusterStartIso = uniqueDates[i];
        break;
      }
    }
  }

  const kept = recent.filter((t) => t.date >= clusterStartIso);
  const ignored = recent.filter((t) => t.date < clusterStartIso);
  const startIso = kept[0].date;
  const endIso = kept[kept.length - 1].date;
  const spanDays = Math.max(1, Math.round((fromIsoDate(endIso) - fromIsoDate(startIso)) / 86400000) + 1);
  const activeDays = new Set(kept.map((t) => t.date)).size;
  const monthsCovered = r2(spanDays / 30);

  let confidence = 'low';
  let confidenceLabel = `مبدئي (${spanDays} يوم)`;
  if (spanDays >= 45 && activeDays >= 20) {
    confidence = 'high';
    confidenceLabel = `دقيق (${spanDays} يوم / ${Math.round(monthsCovered * 10) / 10} شهر)`;
  } else if (spanDays >= 14 && activeDays >= 8) {
    confidence = 'medium';
    confidenceLabel = `جيد (${spanDays} يوم متتالي)`;
  }

  return {
    startIso,
    endIso,
    label: formatIsoSpan(startIso, endIso),
    spanDays,
    activeDays,
    monthsCovered,
    confidence,
    confidenceLabel,
    ignoredEarlyCount: ignored.length,
    ignoredEarlyTotal: r2(ignored.filter((t) => t.type === 'expense').reduce((a, t) => a + (Number(t.amount) || 0), 0)),
    txs: kept
  };
}

/** Map expense category to allocation bucket (used for comparing actual spending to plan). */
function getBucketForTx(tx) {
  if (tx.allocBucket === 'pro' || tx.allocBucket === 'fuel' || tx.allocBucket === 'leisure' || tx.allocBucket === 'needs') {
    return tx.allocBucket;
  }
  return defaultBucketForCategory(tx.category, tx.description || '');
}

/**
 * Compute full smart spending diagnosis + recommended percentage & approximate-amount income plan
 * + daily list splitter helpers + interactive savings opportunities + safe daily spending cap
 * + monthly cashflow outlook (upcoming salaries & credit card installments).
 */
export function computeSmartPlan(state, overrides = {}, refDate = new Date()) {
  const settings = state?.settings || {};
  const expCats = state?.expenseCategories || [];
  const catMap = new Map(expCats.map((c) => [c.id, c]));
  const allTxs = state?.transactions || [];

  const profile = overrides.profile || settings.planProfile || 'smart';
  const excludeExceptional = overrides.excludeExceptional !== undefined
    ? Boolean(overrides.excludeExceptional)
    : (settings.planExcludeExceptional !== false);
  const customPctsRaw = overrides.customPlanPcts || settings.customPlanPcts || { needs: 42, emergency: 20, wealth: 20, pro: 5, fuel: 6, leisure: 7 };
  const goldPrice = Math.max(0, Number(overrides.goldPricePerGram ?? settings.goldPricePerGram) || 0);

  // Active month cycle summary (for upcoming salaries, installments, safe-daily, and outlook)
  const curMonthRange = getPeriodRange('month', 0, {
    weekStart: settings.weekStart ?? 6,
    refDate,
    activeMonthCycle: settings.activeMonthCycle || null,
    closedMonths: state.closedMonths || []
  });
  const monthPrefix = curMonthRange.startIso.slice(0, 7);
  const curMonthTxs = filterByRange(allTxs, curMonthRange.startIso, curMonthRange.endIso, {
    startedAt: curMonthRange.startedAt,
    endedAt: curMonthRange.endedAt
  });
  const curMonthSummary = summarizeTransactions(curMonthTxs);

  const win = detectTrackingWindow(allTxs, refDate);
  const winExp = win.txs.filter((t) => t.type === 'expense');
  const winInc = win.txs.filter((t) => t.type === 'income' && t.status !== 'pending');

  // 1) Separate Fixed Monthly bills, Exceptional one-off spikes, and Normal Variable spending
  const fixedItems = [];
  const nonFixedExp = [];
  for (const t of winExp) {
    if (isFixedExpenseTx(t, catMap)) fixedItems.push(t);
    else nonFixedExp.push(t);
  }

  let outlierCutoff = 3500;
  if (nonFixedExp.length >= 8) {
    const vals = nonFixedExp.map((t) => Number(t.amount) || 0);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const std = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
    outlierCutoff = Math.max(3500, mean + 2 * std);
  }

  const exceptionalItems = [];
  const normalItems = [];
  for (const t of nonFixedExp) {
    const amt = Number(t.amount) || 0;
    if (EXCEPTIONAL_DESC_RE.test(String(t.description || '')) || amt >= outlierCutoff) {
      exceptionalItems.push(t);
    } else {
      normalItems.push(t);
    }
  }

  // Configured monthly credit card installments (avoid double-counting any already logged inside winExp)
  const rawInstallments = Array.isArray(state?.creditInstallments) ? state.creditInstallments : [];
  const installmentsPortfolio = summarizeInstallmentsPortfolio(rawInstallments, refDate);
  const activeInstallments = installmentsPortfolio.items;

  const ongoingInstallments = activeInstallments.filter((it) => it.remainingMonths === null || it.remainingMonths > 0);
  const upcomingInstallments = activeInstallments.filter((it) => !it.paidMonths.includes(monthPrefix) && (it.remainingMonths === null || it.remainingMonths > 0));
  const installmentsMonthlyTotal = r2(ongoingInstallments.reduce((a, it) => a + it.monthlyAmount, 0));
  const pendingInstallmentsTotal = r2(upcomingInstallments.reduce((a, it) => a + it.monthlyAmount, 0));
  const loggedInstIdsInWin = new Set(winExp.filter((t) => t.installmentId).map((t) => t.installmentId));
  const unloggedInstallments = ongoingInstallments.filter((it) => !loggedInstIdsInWin.has(it.id));
  const unloggedInstallmentsMonthly = r2(
    unloggedInstallments.reduce((a, it) => a + it.monthlyAmount, 0)
  );

  // Monthly normalization:
  // - Fixed bills occur once a month, so when spanDays <= 38 never inflate them by 30/spanDays!
  const fixedDivisor = win.spanDays > 38 ? (win.spanDays / 30) : 1;
  const fixedRawTotal = r2(fixedItems.reduce((a, t) => a + (Number(t.amount) || 0), 0));
  const fixedLoggedMonthly = win.spanDays > 0 ? r2(fixedRawTotal / fixedDivisor) : 0;
  const fixedMonthly = r2(fixedLoggedMonthly + unloggedInstallmentsMonthly);

  // - Normal daily/variable spending scales cleanly to a 30-day month
  //   (guard tiny windows < 7 days so a single lunch doesn't explode wildly)
  const effectiveSpan = win.spanDays > 0 ? Math.max(7, win.spanDays) : 30;
  const scaleFactor = win.spanDays > 0 ? (30 / effectiveSpan) : 1;
  const normalVarRaw = r2(normalItems.reduce((a, t) => a + (Number(t.amount) || 0), 0));
  const normalVarMonthly = win.spanDays > 0 ? r2(normalVarRaw * scaleFactor) : 0;

  // - Exceptional one-offs are spread across covered months (never inflated when < 1 month!)
  const excDivisor = win.spanDays > 38 ? (win.spanDays / 30) : 1;
  const exceptionalTotal = r2(exceptionalItems.reduce((a, t) => a + (Number(t.amount) || 0), 0));
  const exceptionalMonthly = win.spanDays > 0 ? r2(exceptionalTotal / excDivisor) : 0;

  const baselineMonthly = r2(fixedMonthly + normalVarMonthly + (excludeExceptional ? 0 : exceptionalMonthly));
  const baselineMonthlyNoExc = r2(fixedMonthly + normalVarMonthly);
  const baselineMonthlyAll = r2(fixedMonthly + normalVarMonthly + exceptionalMonthly);

  // Per-category & per-subcategory monthly actual estimate (exact verbatim Sheet categories)
  const catFixedMap = new Map();
  const catNormalMap = new Map();
  const catExcMap = new Map();
  const catCountMap = new Map();
  const catSubMap = new Map();

  const txSub = (t) => baseSubCategory(t.subCategory || detectSubCategory(t.category, t.description || ''));
  const addCatSub = (catId, subName, amt, incCount = 1) => {
    if (!subName || amt <= 0) return;
    let m = catSubMap.get(catId);
    if (!m) { m = new Map(); catSubMap.set(catId, m); }
    const e = m.get(subName) || { amount: 0, count: 0 };
    e.amount += amt;
    e.count += incCount;
    m.set(subName, e);
  };

  for (const t of fixedItems) {
    const amt = (Number(t.amount) || 0) / fixedDivisor;
    catFixedMap.set(t.category, (catFixedMap.get(t.category) || 0) + amt);
    catCountMap.set(t.category, (catCountMap.get(t.category) || 0) + 1);
    addCatSub(t.category, txSub(t), amt, 1);
  }
  if (unloggedInstallmentsMonthly > 0) {
    const instCatId = catMap.has('installments') ? 'installments' : 'basics';
    catFixedMap.set(instCatId, (catFixedMap.get(instCatId) || 0) + unloggedInstallmentsMonthly);
    catCountMap.set(instCatId, (catCountMap.get(instCatId) || 0) + unloggedInstallments.length);
    addCatSub(instCatId, 'أقساط والتزامات شهرية', unloggedInstallmentsMonthly, unloggedInstallments.length);
  }
  for (const t of normalItems) {
    const amt = (Number(t.amount) || 0) * scaleFactor;
    catNormalMap.set(t.category, (catNormalMap.get(t.category) || 0) + amt);
    catCountMap.set(t.category, (catCountMap.get(t.category) || 0) + 1);
    addCatSub(t.category, txSub(t), amt, 1);
  }
  for (const t of exceptionalItems) {
    const amt = (Number(t.amount) || 0) / excDivisor;
    catExcMap.set(t.category, (catExcMap.get(t.category) || 0) + amt);
    if (!excludeExceptional) {
      catCountMap.set(t.category, (catCountMap.get(t.category) || 0) + 1);
      addCatSub(t.category, txSub(t), amt, 1);
    }
  }

  // Bucket-level actual monthly spending estimate
  const bucketActual = { needs: unloggedInstallmentsMonthly, emergency: 0, wealth: 0, pro: 0, fuel: 0, leisure: 0 };
  for (const t of fixedItems) {
    bucketActual[getBucketForTx(t)] += (Number(t.amount) || 0) / fixedDivisor;
  }
  for (const t of normalItems) {
    bucketActual[getBucketForTx(t)] += (Number(t.amount) || 0) * scaleFactor;
  }
  if (!excludeExceptional) {
    for (const t of exceptionalItems) {
      bucketActual[getBucketForTx(t)] += (Number(t.amount) || 0) / excDivisor;
    }
  }

  // 2) Smart Expected Monthly Income Estimation (multi-salary sources + variable daily cases/shifts)
  const rawSalaries = Array.isArray(state?.monthlySalaries) ? state.monthlySalaries : [];
  const configuredSalaries = rawSalaries.map((sal) => {
    const amt = r2(Math.max(0, Number(sal?.amount) || 0));
    const isLogged = isSalaryLoggedInMonth(sal, allTxs, monthPrefix);
    return {
      ...sal,
      amount: amt,
      dayOfMonth: Math.max(1, Math.min(31, Number(sal?.dayOfMonth) || 1)),
      isLogged,
      needsAmount: amt <= 0
    };
  });
  const configuredSalarySum = r2(configuredSalaries.reduce((a, s) => a + s.amount, 0));
  const upcomingSalaries = configuredSalaries.filter((s) => s.amount > 0 && !s.isLogged);
  const missingSalaries = configuredSalaries.filter((s) => s.needsAmount);
  const pendingSalaryTotal = r2(upcomingSalaries.reduce((a, s) => a + s.amount, 0));

  const salaryEntries = allTxs
    .filter((t) => t.type === 'income' && t.category === 'salary' && t.status !== 'pending' && !isCarryOverIncome(t) && Number(t.amount) >= 5000)
    .sort((a, b) => b.date.localeCompare(a.date));
  // Prefer a clean full salary entry when no multi-salary sources are configured
  const fullSalary = salaryEntries.find((t) => !/رصيد حالي|تسوية/.test(String(t.description || '')));
  const fullSalaryAmt = r2(Number(fullSalary?.amount || settings.defaultMonthlySalary || 0));
  const fixedSalaryMonthly = configuredSalarySum > 0 ? configuredSalarySum : fullSalaryAmt;

  const dailyIncTxs = winInc.filter((t) => t.category !== 'salary' && t.incomeFrequency !== 'monthly' && !isCarryOverIncome(t));
  const dailyIncomeRaw = r2(dailyIncTxs.reduce((a, t) => a + (Number(t.amount) || 0), 0));
  const dailyIncomeCount = dailyIncTxs.length;
  const avgPerList = dailyIncomeCount > 0 ? Math.round(dailyIncomeRaw / dailyIncomeCount) : 2500;
  const dailyIncomeMonthlyRaw = win.spanDays > 0 ? r2(dailyIncomeRaw * scaleFactor) : 0;

  // Current calendar month collected income (excluding carry-over)
  const currentMonthCarryOver = r2(
    curMonthTxs.filter((t) => isCarryOverIncome(t) && t.status !== 'pending').reduce((a, t) => a + (Number(t.amount) || 0), 0)
  );
  const currentMonthNewIncome = r2(Math.max(0, curMonthSummary.incomeCollected - currentMonthCarryOver));

  // Build 3 realistic monthly income scenarios rounded to nearest 500
  const fallbackBase = Math.max(fixedSalaryMonthly, 20000);
  const hasDaily = dailyIncomeMonthlyRaw > 0;
  const scenConservative = hasDaily
    ? roundTo(fixedSalaryMonthly + dailyIncomeMonthlyRaw * 0.65, 500)
    : roundTo(fallbackBase, 500);
  const scenExpected = hasDaily
    ? roundTo(fixedSalaryMonthly + dailyIncomeMonthlyRaw * 0.85, 500)
    : roundTo(fallbackBase * 1.25, 500);
  const scenOptimistic = hasDaily
    ? roundTo(fixedSalaryMonthly + dailyIncomeMonthlyRaw * 1.05, 500)
    : roundTo(fallbackBase * 1.5, 500);

  const customIncomeInput = Number(overrides.plannedMonthlyIncome ?? settings.plannedMonthlyIncome) || 0;
  const plannedMonthly = customIncomeInput > 0 ? r2(customIncomeInput) : scenExpected;

  // 3) Compute "Smart" profile percentages dynamically from actual spending DNA
  //    using the exact 8 verbatim Google Sheet categories + subCategory resolution.
  //    «أكل دليفري في البيت» (home_delivery) belongs strictly to LEISURE, NOT needs!
  let groceryMonthly = 0;
  let healthRegularMonthly = 0;
  let kidsEduMonthly = 0;
  let groomingMonthly = 0;
  let otherNeedsNormal = 0;
  let homeDeliveryPureMonthly = 0;
  let restaurantsMonthly = 0;
  let workFoodMonthly = 0;
  let coffeeMonthly = 0;
  let workParkingMonthly = 0;
  let normalLeisureOther = 0;

  const accumulateVarRow = (t, mult, isExc) => {
    const amt = (Number(t.amount) || 0) * mult;
    const sub = txSub(t);
    const bk = getBucketForTx(t);
    if (t.category === 'home_delivery') {
      if (sub === 'حلويات ومقرمشات') restaurantsMonthly += amt;
      else homeDeliveryPureMonthly += amt;
    } else if (t.category === 'food') {
      restaurantsMonthly += amt;
    } else if (t.category === 'work') {
      if (isWorkFoodSub(sub)) workFoodMonthly += amt;
      else if (isWorkDrinkSub(sub)) coffeeMonthly += amt;
      else workParkingMonthly += amt;
    } else if (t.category === 'work_food') {
      workFoodMonthly += amt;
    } else if (t.category === 'coffee') {
      coffeeMonthly += amt;
    } else if (t.category === 'fuel' || t.category === 'car_maint' || t.category === 'transport') {
      // counted directly via fuelMonthly / carMaintMonthly / transportLegacy
    } else if (sub === 'بقالة وطعام البيت' || t.category === 'grocery') {
      groceryMonthly += amt;
    } else if (sub === 'صحة وأدوية' || t.category === 'health') {
      if (!isExc) healthRegularMonthly += amt;
    } else if (sub === 'مدرسة ومستلزمات الأبناء' || sub === 'مصاريف تعليمية وعلمية' || t.category === 'family') {
      kidsEduMonthly += amt;
    } else if (sub === 'عناية شخصية وحلاقة') {
      groomingMonthly += amt;
    } else if (bk === 'leisure') {
      normalLeisureOther += amt;
    } else if (bk === 'needs') {
      otherNeedsNormal += amt;
    }
  };

  for (const t of normalItems) accumulateVarRow(t, scaleFactor, false);
  if (!excludeExceptional) {
    for (const t of exceptionalItems) accumulateVarRow(t, 1 / excDivisor, true);
  }

  groceryMonthly = r2(groceryMonthly);
  healthRegularMonthly = r2(healthRegularMonthly);
  kidsEduMonthly = r2(kidsEduMonthly);
  groomingMonthly = r2(groomingMonthly);
  otherNeedsNormal = r2(otherNeedsNormal);
  homeDeliveryPureMonthly = r2(homeDeliveryPureMonthly);
  restaurantsMonthly = r2(restaurantsMonthly);
  const homeDeliveryMonthly = r2(homeDeliveryPureMonthly + restaurantsMonthly);
  const foodMonthly = homeDeliveryMonthly;
  workFoodMonthly = r2(workFoodMonthly);
  coffeeMonthly = r2(coffeeMonthly);
  workParkingMonthly = r2(workParkingMonthly);
  const fuelMonthly = r2((catNormalMap.get('fuel') || 0) + (catFixedMap.get('fuel') || 0) + (catNormalMap.get('transport') || 0));
  const carMaintMonthly = r2((catNormalMap.get('car_maint') || 0) + (catFixedMap.get('car_maint') || 0));
  const workTotalMonthly = r2(bucketActual.pro || (carMaintMonthly + workFoodMonthly + coffeeMonthly + workParkingMonthly));

  const deliveryTxs = normalItems.filter((t) => {
    const sub = txSub(t);
    return t.category === 'home_delivery' || (t.category === 'work' && isWorkFoodSub(sub)) || DELIVERY_DESC_RE.test(String(t.description || ''));
  });
  const deliveryMonthly = r2(deliveryTxs.reduce((a, t) => a + (Number(t.amount) || 0), 0) * scaleFactor);

  const smallTxs = normalItems.filter((t) => Number(t.amount) <= 200);
  const smallSpendRaw = r2(smallTxs.reduce((a, t) => a + (Number(t.amount) || 0), 0));
  const smallSpendMonthly = win.spanDays > 0 ? r2(smallSpendRaw * scaleFactor) : 0;

  let smartPcts = { ...PRESET_PCTS.balanced };
  const smartReasons = [];

  if (winExp.length >= 6 && plannedMonthly > 0) {
    // Realistic soft-trimmed target per expense layer («أكل دليفري في البيت» strictly in leisure, «بنزين» standalone!)
    const targetGrocery = groceryMonthly * 0.90;            // -10% via weekly shopping list
    const targetHomeDelivery = homeDeliveryPureMonthly * 0.65; // -35% home delivery (leisure!)
    const targetRestaurants = restaurantsMonthly * 0.75;       // -25% sweets/snacks (leisure!)
    const targetHealth = healthRegularMonthly > plannedMonthly * 0.14
      ? plannedMonthly * 0.11 // push spike headroom into dedicated Emergency/Medical buffer
      : healthRegularMonthly * 0.95;
    // Core living needs ONLY — ZERO home delivery & ZERO fuel!
    const desiredNeedsAmt = Math.max(
      fixedMonthly,
      fixedMonthly + kidsEduMonthly + groomingMonthly + otherNeedsNormal + targetGrocery + targetHealth
    );
    // Keep shift food, work drinks & car maintenance realistically funded (WITHOUT fuel)
    const desiredProAmt = Math.max(
      plannedMonthly * 0.03,
      carMaintMonthly + workParkingMonthly + workFoodMonthly * 0.90 + coffeeMonthly * 0.85
    );
    // Standalone fuel bucket
    const desiredFuelAmt = fuelMonthly > 0
      ? Math.max(plannedMonthly * 0.02, fuelMonthly * 0.95)
      : 0;
    // Leisure explicitly covers «أكل دليفري في البيت» + «مصاريف شخصية وترفيه»
    const desiredLeisureAmt = Math.max(
      plannedMonthly * 0.06,
      targetHomeDelivery + targetRestaurants + normalLeisureOther
    );

    let needsPct = Math.round((desiredNeedsAmt / plannedMonthly) * 100);
    let proPct = Math.round((desiredProAmt / plannedMonthly) * 100);
    let fuelPct = fuelMonthly > 0 ? Math.round((desiredFuelAmt / plannedMonthly) * 100) : 0;
    let leisurePct = Math.round((desiredLeisureAmt / plannedMonthly) * 100);

    // Keep percentages realistic & always guarantee at least 20% total savings (15% minimum if income is tight)
    const minFixedPct = Math.min(72, Math.ceil((fixedMonthly / plannedMonthly) * 100) + 10);
    proPct = Math.max(3, Math.min(12, proPct));
    fuelPct = fuelMonthly > 0 ? Math.max(2, Math.min(12, fuelPct)) : 0;
    leisurePct = Math.max(6, Math.min(14, leisurePct));
    const maxSpendPct = fixedMonthly / plannedMonthly > 0.55 ? 85 : 74;
    needsPct = Math.max(Math.max(30, minFixedPct), Math.min(maxSpendPct - proPct - fuelPct - leisurePct, needsPct));

    // If user naturally spends *less* than 60%, reward them with higher savings!
    const spendSum = needsPct + proPct + fuelPct + leisurePct;
    const savePool = Math.max(15, 100 - spendSum);

    // Split savings pool between Emergency/Medical buffer & Wealth/Gold:
    // If deferred credit exists or exceptional medical spikes occurred, tilt slightly toward Emergency/liquidity first!
    const hasMedSpike = exceptionalItems.some((t) => t.category === 'health' || txSub(t) === 'صحة وأدوية') || healthRegularMonthly > plannedMonthly * 0.12;
    const totalCreditDue = r2(
      allTxs.filter((t) => t.type === 'expense' && t.paymentMethod === 'credit').reduce((a, t) => a + (Number(t.amount) || 0), 0)
    );
    const emergencyShare = (totalCreditDue > 0 || hasMedSpike) ? 0.54 : 0.48;
    const emergencyPct = Math.round(savePool * emergencyShare);
    const wealthPct = savePool - emergencyPct;

    smartPcts = normalizePcts({
      needs: needsPct,
      emergency: emergencyPct,
      wealth: wealthPct,
      pro: proPct,
      fuel: fuelPct,
      leisure: leisurePct
    });

    if (homeDeliveryPureMonthly > plannedMonthly * 0.08) {
      smartReasons.push(`فصلنا «أكل دليفري في البيت» بالكامل كبند رفاهية مستقل (${Math.round(homeDeliveryMonthly).toLocaleString('en-US')} ج.م/شهر) وخفّضناه ~30% (وفر ≈ ${roundNearest(homeDeliveryPureMonthly * 0.30, 50).toLocaleString('en-US')} ج.م/شهر) خارج الأساسيات.`);
    }
    if (workFoodMonthly > 0 || workTotalMonthly > 0) {
      smartReasons.push(`فصلنا «مصاريف مهنية وتنقلات» + «صيانة سيارة» كبند شغل (${smartPcts.pro}% — بدون البنزين، شامل وجبات العمل ${Math.round(workFoodMonthly).toLocaleString('en-US')} ومشروبات العمل ${Math.round(coffeeMonthly).toLocaleString('en-US')}).`);
    }
    if (fuelMonthly > 0) {
      smartReasons.push(`أفردنا «بنزين» في بند مستقل تماماً (${smartPcts.fuel}% — معدلك الحالي ≈ ${Math.round(fuelMonthly).toLocaleString('en-US')} ج.م/شهر) مفصول عن مصاريف الشغل والأساسيات.`);
    }
    if (installmentsMonthlyTotal > 0) {
      smartReasons.push(`أقساط الكريديت الشهرية (${Math.round(installmentsMonthlyTotal).toLocaleString('en-US')} ج.م) مضافة ومحمية داخل فئة «أقساط والتزامات».`);
    }
    if (groceryMonthly > plannedMonthly * 0.18) {
      smartReasons.push(`ترشيد «بقالة وطعام البيت» 10% بقائمة أسبوعية يوفر ≈ ${roundNearest(groceryMonthly * 0.1, 50).toLocaleString('en-US')} ج.م/شهر بدون ضغط.`);
    }
    if (hasMedSpike) {
      smartReasons.push(`رفعنا نسبة «الطوارئ والرصيد الطبي» (${smartPcts.emergency}%) لتغطية أي تحاليل أو أشعة بدون اللجوء للكريديت كارد.`);
    }
    if (fixedMonthly > 0) {
      smartReasons.push(`إجمالي الالتزامات الشهرية الثابتة (${Math.round(fixedMonthly).toLocaleString('en-US')} ج.م) محمي بالكامل داخل بند الأساسيات.`);
    }
    if (missingSalaries.length > 0) {
      smartReasons.push(`أدخل قيمة مرتب «${missingSalaries[0].source}» لتحديث الدخل المتوقع وصافي نهاية الشهر تلقائياً.`);
    }
  } else {
    smartReasons.push('استخدمنا قاعدة 40-20-20-5-5-10 كنقطة بداية، ومع تسجيل عمليات أكتر هتتكيّف الخطة تلقائياً مع صرفك الفعلي.');
  }

  // Pick active percentages
  let activePcts;
  let customPctSum = 100;
  if (profile === 'balanced') activePcts = { ...PRESET_PCTS.balanced };
  else if (profile === 'aggressive') activePcts = { ...PRESET_PCTS.aggressive };
  else if (profile === 'custom') {
    const keys = PLAN_BUCKETS.map((b) => b.id);
    customPctSum = keys.reduce((a, k) => a + Math.max(0, Math.round(Number(customPctsRaw[k]) || 0)), 0);
    activePcts = {};
    keys.forEach((k) => { activePcts[k] = Math.max(0, Math.round(Number(customPctsRaw[k]) || 0)); });
  } else {
    activePcts = { ...smartPcts };
  }

  const buckets = PLAN_BUCKETS.map((b) => {
    const pct = Number(activePcts[b.id]) || 0;
    const monthlyTarget = r2((plannedMonthly * pct) / 100);
    const weeklyTarget = r2(monthlyTarget / 4.33);
    const monthlyApprox = pct > 0 ? roundNearest(monthlyTarget, 50) : 0;
    const weeklyApprox = pct > 0 ? roundNearest(weeklyTarget, 50) : 0;
    const actualMonthlyEst = r2(bucketActual[b.id] || 0);
    const actualPctOfIncome = plannedMonthly > 0 ? Math.round((actualMonthlyEst / plannedMonthly) * 100) : 0;
    return {
      ...b,
      pct,
      monthlyTarget,
      weeklyTarget,
      monthlyApprox,
      weeklyApprox,
      actualMonthlyEst,
      actualPctOfIncome,
      deltaMonthly: r2(monthlyTarget - actualMonthlyEst)
    };
  });

  const totalSavingPct = buckets.filter((b) => b.isSaving).reduce((a, b) => a + b.pct, 0);
  const totalSpendPct = buckets.filter((b) => !b.isSaving).reduce((a, b) => a + b.pct, 0);
  const totalSavingMonthly = roundNearest((plannedMonthly * totalSavingPct) / 100, 50);
  const totalSavingYearly = totalSavingMonthly * 12;
  const totalSpendMonthly = roundNearest((plannedMonthly * totalSpendPct) / 100, 50);
  const totalSpendWeekly = roundNearest(totalSpendMonthly / 4.33, 50);

  // 4) Detailed Category-Level Approximate Budget Table (exact 8 Sheet categories, protects fixed obligations!)
  const activeCatIds = new Set([...catFixedMap.keys(), ...catNormalMap.keys()]);
  if (!excludeExceptional) for (const k of catExcMap.keys()) activeCatIds.add(k);

  let categoryPlan = [];
  if (activeCatIds.size > 0 && totalSpendMonthly > 0) {
    // Elasticity weights for exact 8 verbatim Google Sheet categories
    const elasticity = {
      installments: 0.0,
      charity: 0.1,
      fuel: 0.2,
      car_maint: 0.25,
      work: 0.35,
      health: 0.4,
      basics: 0.48,
      leisure: 1.0,
      home_delivery: 1.15
    };

    const rows = [...activeCatIds].map((id) => {
      const meta = catMap.get(id) || { id, name: id, color: '#6E7F7C', fixed: false };
      const fx = catFixedMap.get(id) || 0;
      const nm = catNormalMap.get(id) || 0;
      const ex = excludeExceptional ? 0 : (catExcMap.get(id) || 0);
      const actualMonthly = r2(fx + nm + ex);
      const subsRaw = catSubMap.get(id);
      const subBreakdown = subsRaw && subsRaw.size > 1
        ? [...subsRaw.entries()]
            .map(([name, se]) => ({ name, amount: Math.round(se.amount), count: se.count }))
            .sort((a, b) => b.amount - a.amount)
        : [];
      return {
        id,
        name: meta.name,
        color: meta.color,
        bucket: getBucketForTx({ category: id, allocBucket: meta.defaultBucket }),
        fixed: Boolean(meta.fixed),
        fixedFloor: fx,
        varPart: nm + ex,
        actualMonthly,
        count: catCountMap.get(id) || 0,
        elast: elasticity[id] ?? 0.6,
        subBreakdown
      };
    }).filter((r) => r.actualMonthly > 0);

    const sumFixedFloor = rows.reduce((a, r) => a + r.fixedFloor, 0);
    const sumActual = rows.reduce((a, r) => a + r.actualMonthly, 0);
    const fixedWarning = sumFixedFloor > totalSpendMonthly;

    if (fixedWarning) {
      // Scale everything proportionally if user set a super low planned income
      for (const r of rows) {
        r.rawRec = (r.actualMonthly / sumActual) * totalSpendMonthly;
        r.note = r.fixedFloor > 0 ? 'التزام ثابت (الدخل ضيق)' : 'تقليص ضروري';
      }
    } else if (sumActual <= totalSpendMonthly) {
      // User already spends below plan budget — keep realistic actuals + tiny cushion on variable essentials
      const slack = totalSpendMonthly - sumActual;
      const varSum = rows.reduce((a, r) => a + r.varPart, 0) || 1;
      for (const r of rows) {
        const cushion = r.varPart > 0 ? Math.min(r.varPart * 0.2, slack * (r.varPart / varSum)) : 0;
        r.rawRec = r.actualMonthly + cushion;
        r.note = r.fixedFloor > 0 && r.varPart === 0 ? 'ثابت محمي' : 'ضمن الحد ✓';
      }
    } else {
      // Need to trim `gap = sumActual - totalSpendMonthly` using elasticity weights
      const gap = sumActual - totalSpendMonthly;
      const weightedVar = rows.map((r) => r.varPart * (0.25 + r.elast));
      const wSum = weightedVar.reduce((a, b) => a + b, 0) || 1;
      // First pass capped at max 58% cut on any single category (so recommendations stay realistic)
      let remainingGap = gap;
      const cuts = rows.map((r, i) => {
        const want = gap * (weightedVar[i] / wSum);
        const capCut = r.varPart * 0.58;
        const c = Math.min(want, capCut);
        remainingGap -= c;
        return c;
      });
      if (remainingGap > 1) {
        const extraCap = rows.map((r, i) => Math.max(0, r.varPart - cuts[i]));
        const eSum = extraCap.reduce((a, b) => a + b, 0) || 1;
        rows.forEach((r, i) => {
          cuts[i] += remainingGap * (extraCap[i] / eSum);
        });
      }
      rows.forEach((r, i) => {
        r.rawRec = Math.max(r.fixedFloor, r.actualMonthly - cuts[i]);
        const cutPct = r.actualMonthly > 0 ? Math.round((cuts[i] / r.actualMonthly) * 100) : 0;
        if (r.fixedFloor > 0 && r.varPart === 0) r.note = 'ثابت محمي';
        else if (cutPct >= 18) r.note = `ترشيد −${cutPct}%`;
        else if (cutPct >= 6) r.note = `ضبط خفيف −${cutPct}%`;
        else r.note = 'مستقر';
      });
    }

    // Round each category approximately to nearest 50 EGP (protecting fixed floor rounded up to 50)
    categoryPlan = rows.map((r) => {
      const rec = r.fixedFloor > 0 && r.varPart === 0
        ? Math.ceil(r.rawRec / 50) * 50
        : Math.max(50, roundNearest(r.rawRec, 50));
      return {
        id: r.id,
        name: r.name,
        color: r.color,
        bucket: r.bucket,
        fixed: r.fixed,
        isFixedProtected: r.fixedFloor > 0,
        actualMonthly: Math.round(r.actualMonthly),
        actualShareOfIncome: plannedMonthly > 0 ? Math.round((r.actualMonthly / plannedMonthly) * 1000) / 10 : 0,
        recommendedMonthly: rec,
        recommendedWeekly: roundNearest(rec / 4.33, 25),
        recommendedPct: plannedMonthly > 0 ? Math.round((rec / plannedMonthly) * 1000) / 10 : 0,
        deltaMonthly: Math.round(rec - r.actualMonthly),
        note: r.note,
        count: r.count,
        subBreakdown: r.subBreakdown
      };
    }).sort((a, b) => b.recommendedMonthly - a.recommendedMonthly);
  } else if (totalSpendMonthly > 0) {
    // Graceful starter category plan for empty accounts (exact 8 Google Sheet categories, sum = 1.00)
    const starter = [
      { id: 'basics', share: 0.40, note: 'تقدير مبدئي' },
      { id: 'health', share: 0.08, note: 'تقدير مبدئي' },
      { id: 'installments', share: 0.16, note: 'تقدير مبدئي' },
      { id: 'home_delivery', share: 0.10, note: 'تقدير مبدئي' },
      { id: 'fuel', share: 0.08, note: 'تقدير مبدئي' },
      { id: 'work', share: 0.08, note: 'تقدير مبدئي' },
      { id: 'leisure', share: 0.05, note: 'تقدير مبدئي' },
      { id: 'charity', share: 0.03, note: 'تقدير مبدئي' },
      { id: 'car_maint', share: 0.02, note: 'تقدير مبدئي' }
    ];
    categoryPlan = starter.map((s) => {
      const meta = catMap.get(s.id) || { id: s.id, name: s.id, color: '#6E7F7C', fixed: false };
      const rec = roundNearest(totalSpendMonthly * s.share, 50);
      return {
        id: s.id,
        name: meta.name,
        color: meta.color,
        bucket: getBucketForTx({ category: s.id, allocBucket: meta.defaultBucket }),
        fixed: Boolean(meta.fixed),
        isFixedProtected: Boolean(meta.fixed),
        actualMonthly: 0,
        actualShareOfIncome: 0,
        recommendedMonthly: rec,
        recommendedWeekly: roundNearest(rec / 4.33, 25),
        recommendedPct: plannedMonthly > 0 ? Math.round((rec / plannedMonthly) * 1000) / 10 : 0,
        deltaMonthly: 0,
        note: s.note,
        count: 0,
        subBreakdown: []
      };
    });
  }

  // 5) Concrete Interactive Savings Opportunities (Leakage Finder)
  const opportunities = [];
  if (homeDeliveryPureMonthly >= 800) {
    const save = roundNearest(homeDeliveryPureMonthly * 0.30, 50);
    opportunities.push({
      id: 'opp_home_delivery',
      category: 'home_delivery',
      title: 'خفض أكل دليفري في البيت 30% (رفاهية)',
      detail: `معدل «مطاعم ودليفري البيت» ≈ ${Math.round(homeDeliveryPureMonthly).toLocaleString('en-US')} ج.م/شهر كبند رفاهية مستقل (خارج الأساسيات ووجبات العمل) — تقليل طلبين أسبوعياً يوفر مبلغاً كبيراً فوراً.`,
      monthlySaving: save,
      yearlySaving: save * 12,
      badge: 'أعلى وفر · رفاهية',
      defaultChecked: true
    });
  }
  if (workFoodMonthly >= 600) {
    const save = roundNearest(workFoodMonthly * 0.15, 50);
    opportunities.push({
      id: 'opp_work_food',
      category: 'work',
      title: 'تنظيم وجبات وإفطار العمل (−15%)',
      detail: `معدل وجبات العمل في الشيفتات ≈ ${Math.round(workFoodMonthly).toLocaleString('en-US')} ج.م/شهر — تجهيز وجبة خفيفة أو سناكس لمشاريع الطويلة يقلل الأوردرات السريعة.`,
      monthlySaving: save,
      yearlySaving: save * 12,
      badge: 'مصاريف الشغل',
      defaultChecked: false
    });
  }
  if (groceryMonthly >= 3000) {
    const save = roundNearest(groceryMonthly * 0.10, 50);
    opportunities.push({
      id: 'opp_grocery',
      category: 'basics',
      title: 'قائمة مشتريات أسبوعية للبقالة (−10%)',
      detail: `معدل «بقالة وطعام البيت» ≈ ${Math.round(groceryMonthly).toLocaleString('en-US')} ج.م/شهر — الطلب المجمع أسبوعياً يقلل الأوردرات السريعة ورسوم التوصيل.`,
      monthlySaving: save,
      yearlySaving: save * 12,
      badge: 'سهل التطبيق',
      defaultChecked: true
    });
  }
  if (smallSpendMonthly >= 800 && smallTxs.length >= 5) {
    const save = roundNearest(smallSpendMonthly * 0.25, 50);
    opportunities.push({
      id: 'opp_small',
      category: 'basics',
      title: 'ضبط النثريات الصغيرة ≤ 200 ج.م (−25%)',
      detail: `سجّلت ${smallTxs.length} عملية صغيرة بمعدل ≈ ${Math.round(smallSpendMonthly).toLocaleString('en-US')} ج.م/شهر — تحديد مصروف جيب يومي يوقف التسريب الصامت.`,
      monthlySaving: save,
      yearlySaving: save * 12,
      badge: 'تسريب صامت',
      defaultChecked: true
    });
  }
  if (coffeeMonthly >= 300) {
    const save = roundNearest(coffeeMonthly * 0.30, 25);
    opportunities.push({
      id: 'opp_coffee',
      category: 'work',
      title: 'مشروبات وقهوة العمل من الترموس (−30%)',
      detail: `معدل «مشروبات وضيافة عمل» ≈ ${Math.round(coffeeMonthly).toLocaleString('en-US')} ج.م/شهر.`,
      monthlySaving: save,
      yearlySaving: save * 12,
      badge: 'عادة يومية',
      defaultChecked: false
    });
  }
  if (avgPerList >= 1000 && dailyIncomeCount >= 2) {
    // Micro-rule: tuck away 200-300 EGP automatically per OR list (invisible saving!)
    const perListAmt = avgPerList >= 2500 ? 300 : 200;
    const estListsPerMonth = Math.max(4, Math.round(dailyIncomeCount * scaleFactor));
    const save = roundNearest(perListAmt * estListsPerMonth, 100);
    opportunities.push({
      id: 'opp_rule',
      category: 'cases',
      title: `قاعدة «${perListAmt} ج.م من كل لستة»`,
      detail: `تحويل ${perListAmt} ج.م تلقائياً لحساب توفير/ذهب فور قبض كل لستة (~${estListsPerMonth} لستة/شهر) من غير ما تحس بيها.`,
      monthlySaving: save,
      yearlySaving: save * 12,
      badge: 'مخصوص للفريلانسرز',
      defaultChecked: false
    });
  }

  // 6) Safe-to-Spend-Today Calculation for Remaining Days of Active Month
  const today = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate(), 12, 0, 0);
  const remainingDays = Math.max(1, curMonthRange.totalDays - today.getDate() + 1);
  const currentCashLeft = curMonthSummary.netCash;
  const currentMonthCredit = curMonthSummary.expenseCredit;
  const totalCreditAll = r2(
    allTxs.filter((t) => t.type === 'expense' && t.paymentMethod === 'credit').reduce((a, t) => a + (Number(t.amount) || 0), 0)
  );
  const afterCreditLeft = curMonthSummary.net;

  const safeDaily = {
    monthLabel: curMonthRange.label,
    remainingDays,
    elapsedDays: today.getDate(),
    totalDays: curMonthRange.totalDays,
    currentCashLeft,
    currentMonthCredit,
    afterCreditLeft,
    safePerDayCash: currentCashLeft > 0 ? Math.floor(currentCashLeft / remainingDays) : 0,
    safePerDayAfterCredit: afterCreditLeft > 0 ? Math.floor(afterCreditLeft / remainingDays) : 0,
    safePerWeekCash: currentCashLeft > 0 ? Math.floor((currentCashLeft / remainingDays) * Math.min(7, remainingDays)) : 0,
    safePerWeekAfterCredit: afterCreditLeft > 0 ? Math.floor((afterCreditLeft / remainingDays) * Math.min(7, remainingDays)) : 0
  };

  // 6b) Active-Month Cashflow Outlook (pending salaries & monthly credit card installments)
  const deferredCreditTotal = totalCreditAll;
  const projectedCashBeforeDeferred = r2(currentCashLeft + pendingSalaryTotal - pendingInstallmentsTotal);
  const projectedNetAfterAll = r2(projectedCashBeforeDeferred - deferredCreditTotal);
  const monthOutlook = {
    monthPrefix,
    monthLabel: curMonthRange.label,
    currentCashLeft,
    pendingSalaryTotal,
    pendingInstallmentsTotal,
    installmentsMonthlyTotal,
    unloggedInstallmentsMonthly,
    deferredCreditTotal,
    projectedCashBeforeDeferred,
    projectedNetAfterAll,
    configuredSalaries,
    upcomingSalaries,
    missingSalaries,
    activeInstallments,
    upcomingInstallments,
    installmentsPortfolio
  };

  // 7) Credit Card Payoff Plan (if deferred credit exists)
  const creditPlan = totalCreditAll > 0 ? (() => {
    const slice30 = Math.max(250, roundNearest(avgPerList * 0.30, 50));
    const slice50 = Math.max(500, roundNearest(avgPerList * 0.50, 50));
    return {
      totalCredit: totalCreditAll,
      avgPerList,
      perList30: slice30,
      listsAt30: Math.ceil(totalCreditAll / slice30),
      perList50: slice50,
      listsAt50: Math.ceil(totalCreditAll / slice50),
      canPayFromCashNow: currentCashLeft >= totalCreditAll,
      cashAfterFullPay: r2(currentCashLeft - totalCreditAll)
    };
  })() : null;

  // 8) Plain-Arabic Behavioral Diagnosis Summary
  const patterns = [];
  if (fixedMonthly > 0) {
    const fp = plannedMonthly > 0 ? Math.round((fixedMonthly / plannedMonthly) * 100) : 0;
    const instNote = installmentsMonthlyTotal > 0 ? ` (تشمل ${Math.round(installmentsMonthlyTotal).toLocaleString('en-US')} أقساط كريديت)` : '';
    patterns.push({
      tone: fp <= 25 ? 'good' : (fp <= 45 ? 'info' : 'warn'),
      text: fp <= 25
        ? `التزاماتك الثابتة منخفضة ومريحة (${Math.round(fixedMonthly).toLocaleString('en-US')} ج.م/شهر${instNote} ≈ ${fp}% من الدخل المتوقع) — ده بيديك مرونة كبيرة للتحويش.`
        : `التزاماتك الثابتة الشهرية ${Math.round(fixedMonthly).toLocaleString('en-US')} ج.م/شهر${instNote} (≈ ${fp}% من الدخل المتوقع) ومحمية أولاً في بند الأساسيات.`
    });
  }
  if (homeDeliveryMonthly > 0 || workFoodMonthly > 0) {
    const hdShare = plannedMonthly > 0 ? Math.round((homeDeliveryMonthly / plannedMonthly) * 100) : 0;
    const sweetsBit = restaurantsMonthly > 0 ? ` (منها حلويات ومقرمشات ≈ ${Math.round(restaurantsMonthly).toLocaleString('en-US')})` : '';
    const fuelBit = fuelMonthly > 0 ? ` • والبنزين مستقل ${Math.round(fuelMonthly).toLocaleString('en-US')} ج.م/شهر` : '';
    patterns.push({
      tone: hdShare >= 14 ? 'warn' : 'info',
      text: `«أكل دليفري في البيت» الآن كبند رفاهية مستقل ≈ ${Math.round(homeDeliveryMonthly).toLocaleString('en-US')} ج.م/شهر (${hdShare}% من الدخل)${sweetsBit} — مفصول عن «بقالة وطعام البيت» (${Math.round(groceryMonthly).toLocaleString('en-US')}) وعن مصاريف الشغل (${Math.round(workTotalMonthly).toLocaleString('en-US')} ج.م/شهر، منها وجبات العمل ${Math.round(workFoodMonthly).toLocaleString('en-US')})${fuelBit}.`
    });
  }
  if (exceptionalItems.length > 0) {
    patterns.push({
      tone: 'warn',
      text: `رصدنا ${exceptionalItems.length} عملية استثنائية/طارئة بإجمالي ${Math.round(exceptionalTotal).toLocaleString('en-US')} ج.م — ${excludeExceptional ? 'استبعدناها مؤقتاً عشان ما تبوّظش متوسط خطتك الشهرية' : 'مُضمّنة حالياً في المتوسط'}.`
    });
  }
  if (fixedSalaryMonthly > 0 && dailyIncomeMonthlyRaw > 0) {
    const dailyShare = Math.round((dailyIncomeMonthlyRaw / (fixedSalaryMonthly + dailyIncomeMonthlyRaw)) * 100);
    patterns.push({
      tone: 'info',
      text: `حوالي ${dailyShare}% من دخلك متغير (مشاريع وحالات يومية بمتوسط ${avgPerList.toLocaleString('en-US')} ج.م/لستة) — أفضل طريقة للتحويش هي استقطاع نسبة فورية لحظة قبض كل لستة.`
    });
  }

  const headlineSummary = winExp.length < 4
    ? 'سجّل مصاريفك ودخلك لأسبوعين على الأقل عشان الخطة تتفصّل على نمط صرفك الفعلي.'
    : `صرفك الشهري العادي يُقدّر بحوالي ${roundNearest(baselineMonthly, 100).toLocaleString('en-US')} ج.م (منها ${roundNearest(fixedMonthly, 50).toLocaleString('en-US')} ثابت). على دخل متوقع ${Math.round(plannedMonthly).toLocaleString('en-US')} ج.م، الخطة الحالية بتحجزلك ${totalSavingPct}% للتحويش (≈ ${totalSavingMonthly.toLocaleString('en-US')} ج.م/شهر).`;

  const profilesMeta = {
    smart: { label: 'مقترح لك', sub: 'حسب صرفك', savePct: (smartPcts.emergency || 0) + (smartPcts.wealth || 0), pcts: smartPcts },
    balanced: { label: '40-20-20-5-5-10', sub: 'قاعدة متوازنة', savePct: 40, pcts: PRESET_PCTS.balanced },
    aggressive: { label: 'تحويش مكثّف', sub: 'أسرع ادخار', savePct: 50, pcts: PRESET_PCTS.aggressive },
    custom: { label: 'تعديل حر', sub: 'نسبك الخاصة', savePct: (Number(customPctsRaw.emergency) || 0) + (Number(customPctsRaw.wealth) || 0), pcts: customPctsRaw }
  };

  return {
    window: win,
    diagnosis: {
      fixedMonthly: r2(fixedMonthly),
      fixedLoggedMonthly: r2(fixedLoggedMonthly),
      installmentsMonthlyTotal: r2(installmentsMonthlyTotal),
      fixedRawTotal,
      fixedItems,
      exceptionalTotal,
      exceptionalMonthly: r2(exceptionalMonthly),
      exceptionalItems,
      normalVarRaw,
      normalVarMonthly: r2(normalVarMonthly),
      baselineMonthly,
      baselineMonthlyNoExc,
      baselineMonthlyAll,
      scaleFactor: r2(scaleFactor),
      excludeExceptional,
      homeDeliveryPureMonthly,
      homeDeliveryMonthly,
      restaurantsMonthly,
      foodMonthly,
      workFoodMonthly,
      workTotalMonthly,
      fuelMonthly,
      carMaintMonthly,
      groceryMonthly,
      deliveryMonthly,
      healthRegularMonthly,
      coffeeMonthly,
      smallSpendMonthly,
      smallSpendCount: smallTxs.length,
      headlineSummary,
      patterns
    },
    income: {
      fixedSalaryMonthly,
      configuredSalarySum,
      pendingSalaryTotal,
      dailyIncomeRaw,
      dailyIncomeCount,
      avgPerList,
      dailyIncomeMonthlyRaw,
      currentMonthNewIncome,
      currentMonthCarryOver,
      scenarios: {
        conservative: scenConservative,
        expected: scenExpected,
        optimistic: scenOptimistic
      },
      plannedMonthly,
      isCustomIncome: customIncomeInput > 0
    },
    profile,
    profilesMeta,
    smartPcts,
    smartReasons,
    customPctSum,
    buckets,
    totalSavingPct,
    totalSavingMonthly,
    totalSavingYearly,
    totalSpendPct,
    totalSpendMonthly,
    totalSpendWeekly,
    categoryPlan,
    opportunities,
    safeDaily,
    monthOutlook,
    creditPlan,
    goldPrice,
    goldGramsMonthly: goldPrice > 0 ? r2(((plannedMonthly * (activePcts.wealth || 0)) / 100) / goldPrice) : 0,
    goldGramsYearly: goldPrice > 0 ? r2((((plannedMonthly * (activePcts.wealth || 0)) / 100) * 12) / goldPrice) : 0
  };
}

/**
 * Split a single incoming payout (e.g., an OR list of 3,000 EGP or monthly salary of 14,800 EGP)
 * right at the moment it arrives ("Pay Yourself First").
 */
export function splitIncomingPayout(amount, buckets, { prioritizeCredit = false, creditDue = 0, creditRatio = 0.30 } = {}) {
  const gross = Math.max(0, Number(amount) || 0);
  if (gross <= 0) return { gross: 0, creditSlice: 0, distributable: 0, lines: [] };

  let creditSlice = 0;
  if (prioritizeCredit && creditDue > 0) {
    const rawSlice = gross * creditRatio;
    creditSlice = Math.min(r2(creditDue), Math.max(0, Math.round(rawSlice / 10) * 10));
    if (creditSlice > gross) creditSlice = gross;
  }

  const distributable = r2(gross - creditSlice);
  const pctSum = buckets.reduce((a, b) => a + (Number(b.pct) || 0), 0) || 100;

  let assigned = 0;
  const lines = buckets.map((b, idx) => {
    const share = (Number(b.pct) || 0) / pctSum;
    let amt = idx === buckets.length - 1
      ? Math.max(0, r2(distributable - assigned))
      : Math.round(distributable * share);
    assigned += amt;
    return {
      id: b.id,
      name: b.shortName || b.name,
      color: b.color,
      pct: b.pct,
      isSaving: b.isSaving,
      amount: amt
    };
  });

  const totalSavedNow = lines.filter((l) => l.isSaving).reduce((a, l) => a + l.amount, 0) + creditSlice;
  return {
    gross,
    creditSlice,
    distributable,
    totalSavedNow: r2(totalSavedNow),
    lines
  };
}

/**
 * Optional AI financial coach summary (uses user's own Gemini or OpenAI key if configured in Settings).
 * Sends ONLY aggregated category totals (no raw descriptions, card numbers, or personal names).
 */
export async function generateAICoachAdvice(plan, settings) {
  const provider = settings?.aiProvider;
  const apiKey = (settings?.aiApiKey || '').trim();
  if (!apiKey || (provider !== 'gemini' && provider !== 'openai')) {
    throw new Error('لم يتم تفعيل مفتاح Gemini أو OpenAI في الإعدادات');
  }

  const sym = settings.currencySymbol || 'ج.م';
  const summaryPayload = {
    trackedDays: plan.window.spanDays,
    plannedMonthlyIncome: plan.income.plannedMonthly,
    fixedSalary: plan.income.fixedSalaryMonthly,
    avgDailyList: plan.income.avgPerList,
    fixedMonthlyBills: Math.round(plan.diagnosis.fixedMonthly),
    normalVariableMonthly: Math.round(plan.diagnosis.normalVarMonthly),
    exceptionalTotal: Math.round(plan.diagnosis.exceptionalTotal),
    creditCardDue: plan.creditPlan?.totalCredit || 0,
    activeProfile: plan.profile,
    buckets: plan.buckets.map((b) => ({ name: b.shortName, pct: b.pct, target: b.monthlyApprox, actual: Math.round(b.actualMonthlyEst) })),
    topCategories: plan.categoryPlan.slice(0, 7).map((c) => ({ name: c.name, actual: c.actualMonthly, recommended: c.recommendedMonthly }))
  };

  const prompt = `أنت مستشار مالي عملي لطبيب تخدير في مصر دخله مقسّم بين راتب شهري ثابت ومشاريع عمليات يومية.
العملة: ${sym}. هذه أرقام شهرية مجمّعة (بدون تفاصيل شخصية):
${JSON.stringify(summaryPayload)}

قدّم نصيحة مختصرة ومباشرة باللهجة المصرية الراقية في 4 نقاط عملية فقط (لا تزيد عن 130 كلمة إجمالاً):
1) أكبر نقطة تسريب فلوس والأثر الشهري لتعديلها.
2) أفضل تصرف مع دخل المشاريع اليومية.
3) نصيحة لسداد أي كريديت مؤجل وتأمين صندوق الطوارئ الطبي.
4) هدف ادخار واقعي للـ 3 شهور الجاية.`;

  if (provider === 'gemini') {
    const gRes = await callGeminiGenerate(apiKey, {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 450 }
    }, { configuredModel: settings.aiModel || '' });
    const txt = gRes.text || '';
    if (!txt) throw new Error('رد فارغ من Gemini');
    return txt.trim();
  }

  const model = (settings.aiModel || 'gpt-4o-mini').trim();
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.4,
      max_tokens: 450,
      messages: [{ role: 'user', content: prompt }]
    })
  });
  if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
  const data = await res.json();
  const txt = data?.choices?.[0]?.message?.content || '';
  if (!txt) throw new Error('رد فارغ من OpenAI');
  return txt.trim();
}
