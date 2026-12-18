/**
 * Mizan — Multi-Year Periodic Final Reports (Monthly / Quarterly / Yearly)
 * Scales cleanly across decades of transactions (IndexedDB-backed).
 */

import {
  DEFAULT_EXPENSE_CATEGORIES,
  SHEET_CATEGORY_ID_TO_NAME,
  resolveIncomeSource
} from './data.js';
import { summarizeInstallmentsPortfolio } from './installments.js';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export const AR_MONTH_NAMES = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
];

export const AR_QUARTER_LABELS = [
  'الربع الأول (يناير – مارس)',
  'الربع الثاني (أبريل – يونيو)',
  'الربع الثالث (يوليو – سبتمبر)',
  'الربع الرابع (أكتوبر – ديسمبر)'
];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function lastDayOfMonth(year, month1) {
  return new Date(year, month1, 0).getDate();
}

export function getAvailableYears(transactions = [], refDate = new Date()) {
  const years = new Set([refDate.getFullYear()]);
  for (const t of transactions) {
    if (!t || !t.date || t.date.length < 4) continue;
    const y = Number(t.date.slice(0, 4));
    if (Number.isInteger(y) && y >= 2000 && y <= 2100) years.add(y);
  }
  return [...years].sort((a, b) => b - a);
}

export function getStorageStats(state) {
  const txs = Array.isArray(state?.transactions) ? state.transactions : [];
  const years = getAvailableYears(txs);
  let minDate = '';
  let maxDate = '';
  for (const t of txs) {
    if (!t?.date) continue;
    if (!minDate || t.date < minDate) minDate = t.date;
    if (!maxDate || t.date > maxDate) maxDate = t.date;
  }
  let approxBytes = 0;
  try {
    approxBytes = new Blob([JSON.stringify(state)]).size;
  } catch {
    approxBytes = JSON.stringify(state).length;
  }
  return {
    txCount: txs.length,
    yearCount: years.length,
    years,
    minDate,
    maxDate,
    approxKB: Math.max(1, Math.round(approxBytes / 1024)),
    approxMB: r2(approxBytes / (1024 * 1024))
  };
}

function getPeriodBounds(kind, year, periodIndex) {
  if (kind === 'month') {
    const m = Math.min(12, Math.max(1, Math.round(Number(periodIndex) || 1)));
    const start = `${year}-${pad2(m)}-01`;
    const end = `${year}-${pad2(m)}-${pad2(lastDayOfMonth(year, m))}`;
    const prevYear = m === 1 ? year - 1 : year;
    const prevM = m === 1 ? 12 : m - 1;
    const prevStart = `${prevYear}-${pad2(prevM)}-01`;
    const prevEnd = `${prevYear}-${pad2(prevM)}-${pad2(lastDayOfMonth(prevYear, prevM))}`;
    return {
      kind: 'month',
      year,
      periodIndex: m,
      start,
      end,
      prevStart,
      prevEnd,
      months: [m],
      label: `${AR_MONTH_NAMES[m - 1]} ${year}`,
      prevLabel: `${AR_MONTH_NAMES[prevM - 1]} ${prevYear}`,
      fileSlug: `mizan-report-${year}-${pad2(m)}`
    };
  }
  if (kind === 'quarter') {
    const q = Math.min(4, Math.max(1, Math.round(Number(periodIndex) || 1)));
    const m1 = (q - 1) * 3 + 1;
    const m3 = m1 + 2;
    const start = `${year}-${pad2(m1)}-01`;
    const end = `${year}-${pad2(m3)}-${pad2(lastDayOfMonth(year, m3))}`;
    const prevYear = q === 1 ? year - 1 : year;
    const prevQ = q === 1 ? 4 : q - 1;
    const pm1 = (prevQ - 1) * 3 + 1;
    const pm3 = pm1 + 2;
    const prevStart = `${prevYear}-${pad2(pm1)}-01`;
    const prevEnd = `${prevYear}-${pad2(pm3)}-${pad2(lastDayOfMonth(prevYear, pm3))}`;
    return {
      kind: 'quarter',
      year,
      periodIndex: q,
      start,
      end,
      prevStart,
      prevEnd,
      months: [m1, m1 + 1, m3],
      label: `${AR_QUARTER_LABELS[q - 1]} ${year}`,
      prevLabel: `الربع ${prevQ} ${prevYear}`,
      fileSlug: `mizan-report-${year}-Q${q}`
    };
  }
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  const prevYear = year - 1;
  return {
    kind: 'year',
    year,
    periodIndex: 1,
    start,
    end,
    prevStart: `${prevYear}-01-01`,
    prevEnd: `${prevYear}-12-31`,
    months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    label: `التقرير السنوي ${year}`,
    prevLabel: `سنة ${prevYear}`,
    fileSlug: `mizan-report-${year}`
  };
}

function summarizeSlice(txs) {
  let incomeCollected = 0;
  let incomeFixed = 0;
  let incomeDaily = 0;
  let incomePending = 0;
  let expenseCash = 0;
  let expenseCredit = 0;
  let incomeCount = 0;
  let expenseCount = 0;

  for (const t of txs) {
    const amt = Number(t.amount) || 0;
    if (t.type === 'income') {
      incomeCount++;
      if (t.status === 'pending') {
        incomePending += amt;
      } else {
        incomeCollected += amt;
        if (t.category === 'salary' || t.incomeFrequency === 'monthly') incomeFixed += amt;
        else incomeDaily += amt;
      }
    } else if (t.type === 'expense') {
      expenseCount++;
      if (t.paymentMethod === 'credit') expenseCredit += amt;
      else expenseCash += amt;
    }
  }
  const expenseTotal = r2(expenseCash + expenseCredit);
  incomeCollected = r2(incomeCollected);
  incomeFixed = r2(incomeFixed);
  incomeDaily = r2(incomeDaily);
  incomePending = r2(incomePending);
  expenseCash = r2(expenseCash);
  expenseCredit = r2(expenseCredit);
  const netCash = r2(incomeCollected - expenseCash);
  const netAfterAll = r2(incomeCollected - expenseTotal);
  const savingsRate = incomeCollected > 0 ? r2((netAfterAll / incomeCollected) * 100) : 0;

  return {
    incomeCollected,
    incomeFixed,
    incomeDaily,
    incomePending,
    expenseCash,
    expenseCredit,
    expenseTotal,
    netCash,
    netAfterAll,
    savingsRate,
    incomeCount,
    expenseCount,
    totalCount: txs.length
  };
}

export function buildPeriodReport(state, { kind = 'month', year = new Date().getFullYear(), periodIndex = 1 } = {}, refDate = new Date()) {
  const bounds = getPeriodBounds(kind, Number(year) || refDate.getFullYear(), periodIndex);
  const allTxs = Array.isArray(state?.transactions) ? state.transactions : [];
  const cats = state?.expenseCategories || DEFAULT_EXPENSE_CATEGORIES;
  const catMap = new Map(cats.map((c) => [c.id, c]));
  const sym = state?.settings?.currencySymbol || 'ج.م';

  const curTxs = allTxs.filter((t) => t && t.date && t.date >= bounds.start && t.date <= bounds.end);
  const prevTxs = allTxs.filter((t) => t && t.date && t.date >= bounds.prevStart && t.date <= bounds.prevEnd);

  const cur = summarizeSlice(curTxs);
  const prev = summarizeSlice(prevTxs);

  const pctDelta = (nowVal, prevVal) => (prevVal > 0 ? r2(((nowVal - prevVal) / prevVal) * 100) : null);
  const comparison = {
    hasPrev: prevTxs.length > 0,
    prevLabel: bounds.prevLabel,
    incomeDelta: r2(cur.incomeCollected - prev.incomeCollected),
    incomeDeltaPct: pctDelta(cur.incomeCollected, prev.incomeCollected),
    expenseDelta: r2(cur.expenseTotal - prev.expenseTotal),
    expenseDeltaPct: pctDelta(cur.expenseTotal, prev.expenseTotal),
    netDelta: r2(cur.netAfterAll - prev.netAfterAll)
  };

  // Category breakdown
  const catTotals = new Map();
  for (const t of curTxs) {
    if (t.type !== 'expense') continue;
    const cid = t.category || 'basics';
    const prevRow = catTotals.get(cid) || { id: cid, amount: 0, count: 0 };
    prevRow.amount = r2(prevRow.amount + (Number(t.amount) || 0));
    prevRow.count++;
    catTotals.set(cid, prevRow);
  }
  const categories = [...catTotals.values()]
    .map((row) => {
      const meta = catMap.get(row.id);
      return {
        id: row.id,
        name: meta?.name || SHEET_CATEGORY_ID_TO_NAME[row.id] || row.id,
        color: meta?.color || '#0D6E6E',
        amount: row.amount,
        count: row.count,
        share: cur.expenseTotal > 0 ? r2((row.amount / cur.expenseTotal) * 100) : 0
      };
    })
    .sort((a, b) => b.amount - a.amount);

  // Income sources / hospitals breakdown (preserving Safa salary vs Safa interventions split)
  const srcMap = new Map();
  for (const t of curTxs) {
    if (t.type !== 'income') continue;
    const src = resolveIncomeSource(t);
    const row = srcMap.get(src.key) || { key: src.key, name: src.label, kind: src.kind, collected: 0, pending: 0, count: 0 };
    const amt = Number(t.amount) || 0;
    if (t.status === 'pending') row.pending = r2(row.pending + amt);
    else row.collected = r2(row.collected + amt);
    row.count++;
    srcMap.set(src.key, row);
  }
  const incomeSources = [...srcMap.values()].sort((a, b) => (b.collected + b.pending) - (a.collected + a.pending));

  // Monthly breakdown inside quarter or year
  const monthlyBreakdown = bounds.months.map((m) => {
    const prefix = `${bounds.year}-${pad2(m)}`;
    const slice = curTxs.filter((t) => String(t.date || '').startsWith(prefix));
    const sum = summarizeSlice(slice);
    return {
      ym: prefix,
      monthNum: m,
      label: AR_MONTH_NAMES[m - 1],
      ...sum
    };
  });

  const activeMonths = monthlyBreakdown.filter((m) => m.totalCount > 0);
  const topIncomeMonth = activeMonths.length ? [...activeMonths].sort((a, b) => b.incomeCollected - a.incomeCollected)[0] : null;
  const topExpenseMonth = activeMonths.length ? [...activeMonths].sort((a, b) => b.expenseTotal - a.expenseTotal)[0] : null;

  const topExpenses = curTxs
    .filter((t) => t.type === 'expense')
    .sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0))
    .slice(0, 6)
    .map((t) => ({
      date: t.date,
      description: t.description || '',
      amount: r2(t.amount),
      category: catMap.get(t.category)?.name || SHEET_CATEGORY_ID_TO_NAME[t.category] || t.category,
      paymentMethod: t.paymentMethod || 'cash'
    }));

  const instPort = summarizeInstallmentsPortfolio(state?.creditInstallments || [], refDate);

  return {
    ...bounds,
    currencySymbol: sym,
    summary: cur,
    prevSummary: prev,
    comparison,
    categories,
    incomeSources,
    monthlyBreakdown,
    topIncomeMonth,
    topExpenseMonth,
    topExpenses,
    installmentsSnapshot: {
      ongoingCount: instPort.ongoingCount,
      monthlyTotal: instPort.monthlyTotal,
      remainingTotal: instPort.remainingTotal
    },
    transactions: curTxs
  };
}

function fmtMoneyPlain(n, sym = 'ج.م') {
  const num = Number(n) || 0;
  const frac = Math.abs(num % 1) > 0.005;
  return `${num.toLocaleString('en-US', { minimumFractionDigits: frac ? 2 : 0, maximumFractionDigits: frac ? 2 : 0 })} ${sym}`;
}

export function buildReportPlainText(rep) {
  const sym = rep.currencySymbol || 'ج.م';
  const s = rep.summary;
  const lines = [
    `📊 تقرير ميزان النهائي — ${rep.label}`,
    `الفترة: ${rep.start} إلى ${rep.end}`,
    '────────────────────',
    `• إجمالي الدخل المحصّل: ${fmtMoneyPlain(s.incomeCollected, sym)} (رواتب: ${fmtMoneyPlain(s.incomeFixed, sym)} | حالات/لستات: ${fmtMoneyPlain(s.incomeDaily, sym)})`,
    s.incomePending > 0 ? `• مستحقات آجلة غير محصّلة: ${fmtMoneyPlain(s.incomePending, sym)}` : '',
    `• إجمالي المصروفات: ${fmtMoneyPlain(s.expenseTotal, sym)} (كاش وبنوك: ${fmtMoneyPlain(s.expenseCash, sym)} | كريديت: ${fmtMoneyPlain(s.expenseCredit, sym)})`,
    `• الصافي المتاح (كاش): ${fmtMoneyPlain(s.netCash, sym)}`,
    `• الصافي النهائي (بعد الكريديت): ${fmtMoneyPlain(s.netAfterAll, sym)} | معدل الادخار: ${s.savingsRate}%`,
    `• عدد العمليات: ${s.totalCount} (${s.incomeCount} دخل · ${s.expenseCount} مصروف)`
  ];

  if (rep.categories.length) {
    lines.push('', '📂 تفصيل المصروفات حسب البند:');
    for (const c of rep.categories) {
      lines.push(`- ${c.name}: ${fmtMoneyPlain(c.amount, sym)} (${c.share}% · ${c.count} عملية)`);
    }
  }

  if (rep.incomeSources.length) {
    lines.push('', '🏥 تفصيل مصادر الدخل:');
    for (const h of rep.incomeSources) {
      lines.push(`- ${h.name}: ${fmtMoneyPlain(h.collected, sym)}${h.pending > 0 ? ` (+ آجل ${fmtMoneyPlain(h.pending, sym)})` : ''}`);
    }
  }

  if (rep.kind !== 'month' && rep.monthlyBreakdown.some((m) => m.totalCount > 0)) {
    lines.push('', '📅 التفصيل الشهري:');
    for (const m of rep.monthlyBreakdown) {
      if (!m.totalCount) continue;
      lines.push(`- ${m.label}: دخل ${fmtMoneyPlain(m.incomeCollected, sym)} | مصروف ${fmtMoneyPlain(m.expenseTotal, sym)} | صافي ${fmtMoneyPlain(m.netAfterAll, sym)}`);
    }
  }

  return lines.filter((x) => x !== '').join('\n');
}

export function buildPrintableReportHtml(rep) {
  const escH = (v) => String(v ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const sym = rep.currencySymbol || 'ج.م';
  const s = rep.summary;
  const f = (n) => escH(fmtMoneyPlain(n, sym));

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>تقرير ميزان — ${escH(rep.label)}</title>
<style>
  body { font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif; background: #f8faf9; color: #162624; margin: 0; padding: 20px; }
  .wrap { max-width: 820px; margin: 0 auto; background: #fff; border-radius: 16px; padding: 24px; box-shadow: 0 4px 20px rgba(0,0,0,.06); }
  .head { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0D6E6E; padding-bottom: 12px; margin-bottom: 18px; }
  .head h1 { margin: 0; font-size: 1.35rem; color: #0D6E6E; }
  .sub { color: #5c706d; font-size: 0.86rem; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; margin-bottom: 20px; }
  .kpi { background: #f2f7f6; border-radius: 12px; padding: 12px; border: 1px solid #dce8e6; }
  .kpi span { display: block; font-size: 0.78rem; color: #5c706d; }
  .kpi strong { font-size: 1.1rem; color: #0f2623; }
  h2 { font-size: 1.02rem; color: #0D6E6E; margin: 20px 0 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
  th, td { text-align: right; padding: 8px 10px; border-bottom: 1px solid #e6eeec; }
  th { background: #f2f7f6; color: #2b4440; }
  .num { direction: ltr; unicode-bidi: embed; font-variant-numeric: tabular-nums; }
  .foot { margin-top: 22px; font-size: 0.78rem; color: #6e827f; text-align: center; }
  @media print { body { background: #fff; padding: 0; } .wrap { box-shadow: none; } }
</style>
</head>
<body>
<div class="wrap">
  <div class="head">
    <div>
      <h1>تقرير ميزان النهائي — ${escH(rep.label)}</h1>
      <div class="sub">الفترة من ${escH(rep.start)} إلى ${escH(rep.end)} · إجمالي العمليات: ${s.totalCount}</div>
    </div>
    <div class="sub">تطبيق ميزان المالي</div>
  </div>

  <div class="kpis">
    <div class="kpi"><span>إجمالي الدخل المحصّل</span><strong class="num">${f(s.incomeCollected)}</strong></div>
    <div class="kpi"><span>إجمالي المصروفات</span><strong class="num">${f(s.expenseTotal)}</strong></div>
    <div class="kpi"><span>الصافي المتاح (كاش)</span><strong class="num">${f(s.netCash)}</strong></div>
    <div class="kpi"><span>الصافي النهائي / الادخار</span><strong class="num">${f(s.netAfterAll)} (${s.savingsRate}%)</strong></div>
  </div>

  ${rep.categories.length ? `
    <h2>تفصيل المصروفات حسب البند</h2>
    <table>
      <thead><tr><th>البند</th><th>المبلغ</th><th>النسبة</th><th>العمليات</th></tr></thead>
      <tbody>
        ${rep.categories.map((c) => `<tr><td>${escH(c.name)}</td><td class="num">${f(c.amount)}</td><td class="num">${c.share}%</td><td class="num">${c.count}</td></tr>`).join('')}
      </tbody>
    </table>
  ` : ''}

  ${rep.incomeSources.length ? `
    <h2>مصادر الدخل والمستشفيات</h2>
    <table>
      <thead><tr><th>المصدر</th><th>المحصّل</th><th>آجل</th><th>العمليات</th></tr></thead>
      <tbody>
        ${rep.incomeSources.map((h) => `<tr><td>${escH(h.name)}</td><td class="num">${f(h.collected)}</td><td class="num">${f(h.pending)}</td><td class="num">${h.count}</td></tr>`).join('')}
      </tbody>
    </table>
  ` : ''}

  ${rep.kind !== 'month' ? `
    <h2>التفصيل الشهري داخل الفترة</h2>
    <table>
      <thead><tr><th>الشهر</th><th>الدخل</th><th>المصروفات</th><th>الصافي</th></tr></thead>
      <tbody>
        ${rep.monthlyBreakdown.filter((m) => m.totalCount > 0).map((m) => `<tr><td>${escH(m.label)}</td><td class="num">${f(m.incomeCollected)}</td><td class="num">${f(m.expenseTotal)}</td><td class="num">${f(m.netAfterAll)}</td></tr>`).join('')}
      </tbody>
    </table>
  ` : ''}

  <div class="foot">تم إنشاء التقرير تلقائياً من تطبيق ميزان — يمكنك طباعته أو حفظه كـ PDF من المتصفح.</div>
</div>
</body>
</html>`;
}
