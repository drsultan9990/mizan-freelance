/**
 * «عقل ميزان» — Hybrid Offline + Gemini Flash / OpenAI Financial Analyst & Two-Way Chat Engine
 * Tailored specifically for an Egyptian anesthesiologist with dual income (fixed monthly salaries
 * + daily variable OR lists/cases/interventions) and exact 8 Google Sheet expense categories.
 *
 * Layer 1 (Always-on Offline Brain):
 *   - Real-time financial context (week/month/prevMonth/year, smart plan, separated El Safa salary vs interventions)
 *   - Proactive check-in that ASKS the doctor smart follow-up questions & remembers context across turns
 *   - Purchase affordability simulator, financial health audit, leak detector, category/source Q&A,
 *     month-over-month comparison, savings/list-split advisor, and 1-tap executable actions
 *
 * Layer 2 (Optional Cloud Brain — Google Gemini Flash / OpenAI):
 *   - Uses user's own free Google AI Studio key (or OpenAI key) with multi-turn memory & structured JSON output
 *   - Auto-falls back across active Dec 2026 models (gemini-3.5-flash-lite -> gemini-3.8-flash -> live /v1beta/models discovery)
 *     and gracefully falls back to Layer 1 offline on network/quota/timeout issues so the chat NEVER breaks.
 */

import {
  DEFAULT_EXPENSE_CATEGORIES,
  DEFAULT_INCOME_CATEGORIES,
  PAYMENT_METHODS,
  SHEET_CATEGORY_ID_TO_NAME,
  defaultBucketForCategory,
  detectSubCategory,
  resolveIncomeSource,
  toIsoDate,
  uid
} from './data.js';
import { computeAnalytics } from './analytics.js';
import { computeSmartPlan, splitIncomingPayout } from './planner.js';
import { parseNaturalText, normalizeArabic } from './parser.js';
import {
  DEFAULT_GEMINI_MODEL,
  cleanApiKey,
  callGeminiGenerate,
  formatGeminiErrorAr
} from './gemini.js';
import {
  computeInstallmentSchedule,
  summarizeInstallmentsPortfolio,
  parseEppScheduleText
} from './installments.js';
import { runLocalOcr, parseReceiptText } from './receipt.js';

export { DEFAULT_GEMINI_MODEL, cleanApiKey };
export const FALLBACK_GEMINI_MODEL = 'gemini-3.8-flash';
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function fmtNum(val) {
  const n = Number(val) || 0;
  const frac = Math.abs(n % 1) > 0.005;
  return n.toLocaleString('en-US', {
    minimumFractionDigits: frac ? 2 : 0,
    maximumFractionDigits: frac ? 2 : 0
  });
}

function fmtMoney(val, sym = 'ج.م') {
  const n = Number(val) || 0;
  const sign = n < 0 ? '-' : '';
  return `${sign}${fmtNum(Math.abs(n))} ${sym}`;
}

function sanitizeTextForCloud(str) {
  return String(str || '')
    .replace(/\b\d{11,}\b/g, '****')
    .replace(/\b01[0125]\d{8}\b/g, '****')
    .trim()
    .slice(0, 72);
}

/** Extract a positive EGP amount from Arabic/English text (supports 5000, 5,000, ٥٠٠٠, 5 آلاف, 2.5 الف) */
export function extractQueryAmount(rawText) {
  const txt = String(rawText || '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٬،]/g, ',')
    .replace(/٫/g, '.');

  // e.g. "12 الف" / "2.5 ألف" / "5 آلاف" / "5k"
  const kMatch = txt.match(/(\d+(?:[.,]\d+)?)\s*(?:[أاآ]لف|[أاآ]لاف|الاف|k\b)/i);
  if (kMatch) {
    const num = parseFloat(kMatch[1].replace(/,/g, ''));
    if (Number.isFinite(num) && num > 0) return r2(num * 1000);
  }
  if (/(?:^|\s)الفين(?=\s|$|[.,،؟!])/.test(normalizeArabic(txt))) return 2000;
  if (/(?:^|\s)تلت\s*تلاف|تلات\s*تلاف/.test(normalizeArabic(txt))) return 3000;

  // Strip dates (YYYY-MM-DD, DD/MM/YYYY) and 4-digit years like 2026 before picking number
  const cleaned = txt
    .replace(/\b20\d{2}[-/]\d{1,2}[-/]\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}[-/]\d{1,2}[-/](?:20)?\d{2}\b/g, ' ')
    .replace(/\b20[2-3]\d\b/g, ' ')
    .replace(/\b\d+\s*(?:شهور|شهر|ايام|أيام|يوم|اسابيع|أسابيع|ساعات|ساعة|%)\b/gi, ' ');

  const matches = [...cleaned.matchAll(/(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/g)];
  for (const m of matches) {
    const val = parseFloat(m[1].replace(/,/g, ''));
    if (Number.isFinite(val) && val > 0 && val < 5000000) return r2(val);
  }
  return 0;
}

/**
 * Compute comprehensive live financial snapshot + health score + privacy-safe cloud payload.
 */
export function buildFinancialContext(state, refDate = new Date()) {
  const sym = state?.settings?.currencySymbol || 'ج.م';
  const month = computeAnalytics(state, 'month', 0, refDate);
  const prevMonth = computeAnalytics(state, 'month', -1, refDate);
  const week = computeAnalytics(state, 'week', 0, refDate);
  const year = computeAnalytics(state, 'year', 0, refDate);
  const plan = computeSmartPlan(state, { refDate });

  const cur = month.cur;
  const budgets = state?.settings?.categoryBudgets || {};
  const homeDelCat = month.categoryBreakdown.find((c) => c.id === 'home_delivery');
  const fuelCat = month.categoryBreakdown.find((c) => c.id === 'fuel');
  const workCat = month.categoryBreakdown.find((c) => c.id === 'work');
  const basicsCat = month.categoryBreakdown.find((c) => c.id === 'basics');
  const instCat = month.categoryBreakdown.find((c) => c.id === 'installments');

  const homeDelAmt = homeDelCat?.amount || 0;
  const homeDelShare = cur.expense > 0 ? Math.round((homeDelAmt / cur.expense) * 100) : 0;
  const homeDelBudget = Number(budgets.home_delivery) || 0;
  const fuelAmt = fuelCat?.amount || 0;
  const workAmt = workCat?.amount || 0;
  const totalCreditAll = month.totalCreditAll || 0;

  // Compute transparent 0–100 Financial Health Score
  let score = 68;
  const factors = [];

  if (cur.netCash >= 0) {
    score += 10;
    if (cur.savingsRate >= 30) { score += 12; factors.push('معدل فائض شهري ممتاز'); }
    else if (cur.savingsRate >= 15) { score += 6; factors.push('فائض كاش إيجابي'); }
  } else {
    score -= 18;
    factors.push('عجز في الكاش هذا الشهر');
  }

  if (homeDelShare >= 18) { score -= 12; factors.push(`دليفري البيت مرتفع (${homeDelShare}%)`); }
  else if (homeDelShare >= 12) { score -= 5; factors.push(`دليفري البيت يحتاج متابعة (${homeDelShare}%)`); }
  else if (homeDelAmt > 0) { score += 4; }

  if (totalCreditAll > 0) {
    const creditRatio = cur.incomeCollected > 0 ? totalCreditAll / cur.incomeCollected : 1;
    if (creditRatio >= 0.4) { score -= 12; factors.push('التزام كريديت مؤجل مرتفع'); }
    else if (creditRatio >= 0.2) { score -= 6; factors.push('يوجد رصيد كريديت مؤجل'); }
    else { score -= 2; }
  } else {
    score += 6;
  }

  if (plan.monthOutlook.missingSalaries.length > 0) {
    factors.push('لسه مفيش دخل ثابت شهري مسجّل');
  }
  if (month.allPendingTotal > 0) {
    factors.push(`مستحقات آجلة ${fmtMoney(month.allPendingTotal, sym)}`);
  }

  score = Math.max(20, Math.min(98, Math.round(score)));
  const healthLabel = score >= 82 ? 'ممتاز' : (score >= 66 ? 'جيد جداً' : (score >= 48 ? 'يحتاج ضبط' : 'ضغط مالي'));

  const todayIso = toIsoDate(refDate);
  const todayTxs = (state.transactions || []).filter((t) => t.date === todayIso);
  const todayExpense = r2(todayTxs.filter((t) => t.type === 'expense').reduce((a, t) => a + (Number(t.amount) || 0), 0));
  const todayIncome = r2(todayTxs.filter((t) => t.type === 'income' && t.status !== 'pending').reduce((a, t) => a + (Number(t.amount) || 0), 0));

  const refYm = `${refDate.getFullYear()}-${String(refDate.getMonth() + 1).padStart(2, '0')}`;
  const instPort = plan.monthOutlook.installmentsPortfolio || summarizeInstallmentsPortfolio(state.creditInstallments || [], refDate);
  const instItemsAll = (instPort.items || []).map((it) => {
    const paidThisMonth = Array.isArray(it.paidMonths) && it.paidMonths.includes(refYm);
    return {
      id: it.id,
      name: it.name,
      monthlyAmount: it.monthlyAmount,
      tenorMonths: it.tenorMonths || 0,
      startDate: it.startDate || '',
      remainingMonths: it.remainingMonths,
      endMonthLabel: it.endMonthLabel || '',
      remainingTotal: it.remainingTotal || 0,
      cardLast4: it.cardLast4 || '',
      dueDay: it.dueDay || 25,
      paidThisMonth
    };
  });
  const paidInstallmentsThisMonth = r2(instItemsAll.filter((it) => it.paidThisMonth).reduce((a, it) => a + (Number(it.monthlyAmount) || 0), 0));
  const unpaidInstallmentsThisMonth = r2(instItemsAll.filter((it) => !it.paidThisMonth && (it.remainingMonths == null || it.remainingMonths > 0)).reduce((a, it) => a + (Number(it.monthlyAmount) || 0), 0));

  const activeRecurring = (state.recurring || []).filter((r) => r && r.active !== false && r.type === 'expense');
  const recurringMonthlyTotal = r2(activeRecurring.reduce((a, r) => a + (Number(r.amount) || 0), 0));
  const totalMonthlyCommitments = r2((instPort.monthlyTotal || 0) + recurringMonthlyTotal);

  const catNameById = new Map((state.expenseCategories || DEFAULT_EXPENSE_CATEGORIES).map((c) => [c.id, c.name]));
  const recentTxs = [...(state.transactions || [])]
    .filter(Boolean)
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, 15)
    .map((t) => ({
      date: t.date,
      type: t.type,
      amount: Number(t.amount) || 0,
      category: t.type === 'expense' ? (catNameById.get(t.category) || SHEET_CATEGORY_ID_TO_NAME[t.category] || t.category) : t.category,
      description: sanitizeTextForCloud(t.description),
      paymentMethod: t.paymentMethod,
      hospital: t.hospital || '',
      status: t.status || 'settled'
    }));

  const compactForLLM = {
    today: todayIso,
    doctorRole: 'فريلانسر / صاحب دخل متغير (عقود ثابتة + مشاريع ومهام يومية + مستحقات عند العملاء)',
    currency: sym,
    availableTabs: ['home', 'ledger', 'installments', 'analytics', 'income', 'settings'],
    health: { score, label: healthLabel, factors },
    todaySummary: { expense: todayExpense, income: todayIncome, count: todayTxs.length },
    month: {
      label: month.curRange.label,
      incomeCollected: cur.incomeCollected,
      fixedSalaryIncome: cur.fixedIncome,
      dailyVariableIncome: cur.dailyIncome,
      expenseCash: cur.expenseCash,
      expenseCredit: cur.expenseCredit,
      expenseTotal: cur.expense,
      cashLeft: cur.netCash,
      netAfterAll: cur.net,
      savingsRatePct: cur.savingsRate,
      monthlyBudget: Number(state?.settings?.monthlyBudget) || 0,
      remainingDays: plan.safeDaily.remainingDays,
      safePerDayCash: plan.safeDaily.safePerDayCash,
      safePerDayAfterCredit: plan.safeDaily.safePerDayAfterCredit
    },
    week: {
      label: week.curRange.label,
      incomeCollected: week.cur.incomeCollected,
      expenseCash: week.cur.expenseCash,
      expenseTotal: week.cur.expense,
      cashLeft: week.cur.netCash
    },
    prevMonth: {
      label: prevMonth.curRange.label,
      incomeCollected: prevMonth.cur.incomeCollected,
      expenseCash: prevMonth.cur.expenseCash,
      expenseTotal: prevMonth.cur.expense,
      cashLeft: prevMonth.cur.netCash
    },
    year: {
      label: year.curRange.label,
      incomeCollected: year.cur.incomeCollected,
      expenseTotal: year.cur.expense,
      cashLeft: year.cur.netCash
    },
    expenseCategoriesAll: (state.expenseCategories || DEFAULT_EXPENSE_CATEGORIES).map((c) => {
      const br = month.categoryBreakdown.find((x) => x.id === c.id);
      return {
        id: c.id,
        name: c.name,
        spentThisMonth: br?.amount || 0,
        sharePct: br?.share || 0,
        count: br?.count || 0,
        budget: Number(budgets[c.id]) || 0
      };
    }),
    categoriesMonth: month.categoryBreakdown.map((c) => ({
      id: c.id,
      name: c.name,
      amount: c.amount,
      sharePct: c.share,
      count: c.count,
      budget: Number(budgets[c.id]) || 0
    })),
    workVsHome: {
      homeDelivery: homeDelAmt,
      workFood: month.workVsHome?.workFoodTotal || 0,
      workDrinks: month.workVsHome?.workDrinkTotal || 0,
      workTotal: workAmt,
      fuel: fuelAmt
    },
    incomeSourcesMonth: month.hospitalRanking.map((h) => ({
      key: h.key,
      name: h.name,
      kind: h.kind,
      collected: h.collected,
      pending: h.pending,
      count: h.count
    })),
    incomeSourcesYear: year.hospitalRanking.map((h) => ({
      key: h.key,
      name: h.name,
      kind: h.kind,
      collected: h.collected,
      pending: h.pending,
      count: h.count
    })),
    hospitalsList: state.hospitals || [],
    pendingReceivables: {
      total: month.allPendingTotal,
      count: month.allPending.length,
      items: month.allPending.slice(0, 12).map((p) => ({ hospital: p.hospital, amount: p.amount, daysAgo: p.daysAgo }))
    },
    monthlySalariesConfig: (plan.monthOutlook.configuredSalaries || []).map((s) => ({
      id: s.id,
      source: s.source,
      amount: Number(s.amount) || 0,
      isLoggedThisMonth: Boolean(s.isLogged)
    })),
    creditAndInstallments: {
      deferredCreditTotal: totalCreditAll,
      ongoingCount: instPort.ongoingCount || 0,
      cards: instPort.cards || [],
      monthlyInstallmentsTotal: instPort.monthlyTotal || 0,
      paidInstallmentsThisMonth,
      unpaidInstallmentsThisMonth,
      totalRemainingInstallmentsBalance: instPort.remainingTotal || 0,
      longestInstallmentEnd: instPort.longestEndLabel || '',
      reliefWithin3Months: instPort.reliefWithin3Months || 0,
      monthlySchedule: (instPort.monthlySchedule || []).slice(0, 12).map((m) => ({
        month: m.label,
        totalMonthly: m.totalMonthly,
        activeCount: m.activeCount,
        ending: m.endingNames || []
      })),
      reliefTimeline: (instPort.reliefTimeline || []).slice(0, 6).map((m) => ({
        month: m.label,
        freedMonthly: m.freedMonthly,
        newMonthlyTotal: m.newMonthlyTotal,
        ending: m.endingItems.map((e) => e.name)
      })),
      activeInstallments: instItemsAll,
      pendingInstallmentsThisMonth: plan.monthOutlook.pendingInstallmentsTotal,
      pendingSalariesThisMonth: plan.monthOutlook.pendingSalaryTotal,
      projectedCashBeforeDeferred: plan.monthOutlook.projectedCashBeforeDeferred,
      projectedNetAfterAll: plan.monthOutlook.projectedNetAfterAll
    },
    recurringObligations: {
      totalMonthly: recurringMonthlyTotal,
      count: activeRecurring.length,
      totalCombinedMonthlyCommitments: totalMonthlyCommitments,
      items: activeRecurring.map((r) => ({
        id: r.id,
        description: sanitizeTextForCloud(r.description),
        amount: Number(r.amount) || 0,
        category: catNameById.get(r.category) || r.category,
        dayOfMonth: r.dayOfMonth || 1
      }))
    },
    smartPlan: {
      plannedMonthlyIncome: plan.income.plannedMonthly,
      avgPerList: plan.income.avgPerList,
      fixedMonthly: Math.round(plan.diagnosis.fixedMonthly),
      normalVarMonthly: Math.round(plan.diagnosis.normalVarMonthly),
      savingMonthly: plan.totalSavingMonthly,
      savingPct: plan.totalSavingPct,
      buckets: plan.buckets.map((b) => ({ id: b.id, name: b.shortName, pct: b.pct, monthlyTarget: b.monthlyApprox, actualMonthly: Math.round(b.actualMonthlyEst) }))
    },
    savingsGoals: (state.savingsGoals || []).map((g) => ({
      name: g.name,
      target: g.target,
      saved: g.saved,
      remaining: Math.max(0, r2((g.target || 0) - (g.saved || 0)))
    })),
    ledgerOverview: {
      totalTransactionsCount: (state.transactions || []).length,
      recentTransactions: recentTxs
    },
    topExpensesMonth: month.topExpenses.slice(0, 6).map((t) => ({
      date: t.date,
      amount: t.amount,
      category: catNameById.get(t.category) || SHEET_CATEGORY_ID_TO_NAME[t.category] || t.category,
      description: sanitizeTextForCloud(t.description),
      paymentMethod: t.paymentMethod
    })),
    settingsSummary: {
      balanceMode: state?.settings?.balanceMode || 'cash',
      monthlyBudget: Number(state?.settings?.monthlyBudget) || 0,
      weeklyBudget: Number(state?.settings?.weeklyBudget) || 0,
      planProfile: state?.settings?.planProfile || 'smart',
      goldPricePerGram: Number(state?.settings?.goldPricePerGram) || 0,
      sheetsConnected: Boolean(state?.settings?.sheetsUrl),
      lastSyncAt: state?.settings?.lastSyncAt || ''
    }
  };

  return {
    sym,
    todayIso,
    todayExpense,
    todayIncome,
    todayCount: todayTxs.length,
    month,
    prevMonth,
    week,
    year,
    plan,
    homeDelAmt,
    homeDelShare,
    homeDelBudget,
    fuelAmt,
    workAmt,
    basicsAmt: basicsCat?.amount || 0,
    instAmt: instCat?.amount || 0,
    totalCreditAll,
    health: { score, label: healthLabel, factors },
    compactForLLM
  };
}

/**
 * Generates an opening financial pulse message that proactively ASKS the doctor a relevant question.
 */
export function buildProactiveBrief(state, refDate = new Date()) {
  const ctx = buildFinancialContext(state, refDate);
  const { sym, month, plan, health, homeDelAmt, homeDelShare, totalCreditAll } = ctx;
  const cur = month.cur;
  const outlook = plan.monthOutlook;
  const airMissing = (outlook.missingSalaries || []).find((s) => /الجوي|air/i.test(s.source || s.hospital || ''));
  const noInstallments = !(state.creditInstallments && state.creditInstallments.length);
  const hasGemini = state?.settings?.aiProvider !== 'local' && Boolean((state?.settings?.aiApiKey || '').trim());

  const lines = [
    `أهلاً يا دكتور! أنا **عقل ميزان** — محللك المالي الشخصي (${hasGemini ? 'الوضع الهجين: أوفلاين + ذكاء سحابي' : 'الوضع المحلي الأوفلاين — تقدر تفعّل Gemini Flash فوق في ثانية'}).`,
    `تقييم وضعك في **${month.curRange.label}**: **${health.score}/100 (${health.label})**.`,
    `• دخلك المحصّل: **${fmtMoney(cur.incomeCollected, sym)}** | مصروف الكاش: **${fmtMoney(cur.expenseCash, sym)}**`,
    `• المتاح كاش الآن: **${fmtMoney(cur.netCash, sym)}** (حد آمن يومي ≈ **${fmtMoney(plan.safeDaily.safePerDayCash, sym)}/يوم** لباقي ${plan.safeDaily.remainingDays} يوم)`
  ];
  if (totalCreditAll > 0) {
    lines.push(`• التزام كريديت كارد مؤجل: **${fmtMoney(totalCreditAll, sym)}** (متبقي بعد سداده: **${fmtMoney(cur.netCash - totalCreditAll, sym)}**)`);
  }

  let followUpQuestion = '';
  let followUpTopic = 'general';
  let followUpMeta = {};
  let quickReplies = [];

  if (airMissing) {
    followUpTopic = 'ask_air_salary';
    followUpMeta = { salaryId: airMissing.id, source: airMissing.source };
    followUpQuestion = `لاحظت إن مرتب **${airMissing.source}** لسه مش متسجل بقيمة — تقولي كام تقريباً عشان أضيفه لحسابات الشهر وخطة التحويش؟`;
    quickReplies = ['حلل مصاريفي بالكامل', 'باقي معايا كام؟', 'ملخص مصادر الدخل', 'أقدر أشتري بـ 3000؟'];
  } else if (noInstallments && totalCreditAll > 0) {
    followUpTopic = 'ask_credit_installment';
    followUpQuestion = `عندك أقساط كريديت شهرية ثابتة هتدفعها الشهر ده غير رصيد الكريديت المؤجل؟ لو آه اكتبلي اسم القسط وقيمته وأحجزهولك تلقائياً.`;
    quickReplies = ['لا مفيش أقساط تانية', 'حلل مصاريفي بالكامل', 'خطة سداد الكريديت', 'ملخص مصادر الدخل'];
  } else if (homeDelShare >= 14 && homeDelAmt > 0) {
    const suggestedCap = Math.max(1000, Math.round((homeDelAmt * 0.75) / 100) * 100);
    followUpTopic = 'ask_delivery_cap';
    followUpMeta = { suggestedCap };
    followUpQuestion = `بند **أكل دليفري في البيت** واخد ${fmtMoney(homeDelAmt, sym)} (${homeDelShare}% من مصاريفك) — تحب نحددله سقف شهري ${fmtMoney(suggestedCap, sym)} عشان تزوّد التحويش؟`;
    quickReplies = [`موافق (${fmtNum(suggestedCap)} ج.م)`, 'قارن الدليفري بمصاريف الشغل', 'خطة التحويش', 'باقي معايا كام؟'];
  } else if (month.allPendingTotal > 0) {
    followUpTopic = 'ask_pending';
    followUpQuestion = `عندك مستحقات آجلة بقيمة **${fmtMoney(month.allPendingTotal, sym)}** (${month.allPending.length} عمليات) — في حاجة منهم اتحصّلت؟`;
    quickReplies = ['حلل مصاريفي بالكامل', 'خطة التحويش', 'قارن بالشهر اللي فات', 'أقدر أشتري بـ 3000؟'];
  } else {
    followUpTopic = 'ask_goal';
    followUpQuestion = `تحب نبدأ بتحليل أين تذهب فلوسك الشهر ده، ولا نحسب خطة التحويش وتوزيع اللستات الجاية؟`;
    quickReplies = ['حلل مصاريفي بالكامل', 'خطة التحويش', 'باقي معايا كام؟', 'ملخص مصادر الدخل'];
  }

  return {
    id: uid('msg'),
    role: 'assistant',
    source: 'local',
    timestamp: new Date().toISOString(),
    text: lines.join('\n'),
    metrics: [
      { label: 'التقييم المالي', value: `${health.score}/100`, tone: health.score >= 66 ? 'good' : 'warn' },
      { label: 'المتاح كاش', value: fmtMoney(cur.netCash, sym), tone: cur.netCash >= 0 ? 'good' : 'bad' },
      { label: 'الآمن يومياً', value: `${fmtNum(plan.safeDaily.safePerDayCash)} ${sym}`, tone: 'info' }
    ],
    followUpQuestion,
    followUpTopic,
    followUpMeta,
    quickReplies,
    actions: []
  };
}

/** Pick time window referenced in user's Arabic/English question */
function detectPeriodFromQuery(norm) {
  if (/(?:النهارد[ةه]|اليوم|today)/.test(norm)) return 'today';
  if (/(?:الاسبوع|اسبوع|week)/.test(norm)) return 'week';
  if (/(?:الشهر\s+اللي\s+فات|الشهر\s+الماضي|نوفمبر|السابق|last\s*month|november)/.test(norm)) return 'prevMonth';
  if (/(?:السن[ةه]|سنو|الكل|الاجمالي\s+الكلي|2026|year|all\s*time)/.test(norm)) return 'year';
  return 'month';
}

function getBucketWindow(ctx, periodKey) {
  if (periodKey === 'week') return { label: ctx.week.curRange.label, data: ctx.week };
  if (periodKey === 'prevMonth') return { label: ctx.prevMonth.curRange.label, data: ctx.prevMonth };
  if (periodKey === 'year') return { label: ctx.year.curRange.label, data: ctx.year };
  return { label: ctx.month.curRange.label, data: ctx.month };
}

function isAffirmative(norm) {
  return /^(?:ايو[ةه]|اه|نعم|ماشي|تمام|موافق|اكيد|يلا|ابعت|اعملها|حفظ|احفظ|ok|yes|sure)(?:\s|$|[.,،!])/.test(norm);
}

function isNegative(norm) {
  return /^(?:لا|لأ|مفيش|بلاش|تخطي|بعدين|مش\s+عارف|لسه|no|nope|skip)(?:\s|$|[.,،!])/.test(norm);
}

/**
 * Layer 1 — Offline Egyptian Arabic Financial Analyst & Conversational Engine.
 * Instant, deterministic, zero network required, aware of last follow-up topic.
 */

// ----------------------------------------------------------------------
// v1.9.0 — «عقل ميزان» can EDIT categories (move expenses, rename, create)
// ----------------------------------------------------------------------
const CATEGORY_ALIASES = [
  ['health', /(?:صح[ةه]|علاج|دوا|ادوي|صيدلي|تحاليل|كشف|طبي)/],
  ['fuel', /(?:بنزين|تفويل|وقود)/],
  ['car_maint', /(?:صيان|غسيل\s*(?:ال)?(?:سيار|عربي))/],
  ['home_delivery', /(?:دليفري|اكل\s*(?:ال)?بيت|مطاعم)/],
  ['work', /(?:(?:ال)?شغل|مهني|تنقل|مواقف)/],
  ['installments', /(?:قسط|اقساط|التزام)/],
  ['leisure', /(?:ترفي|شخصي)/],
  ['charity', /(?:صدق|تبرع|زكا)/],
  ['basics', /(?:اساسيات|معيشه|بقال|فواتير)/]
];

export function resolveCategoryRef(text, categories) {
  const t = normalizeArabic(String(text || '')).replace(/^(?:ال)?بند\s+/, '').replace(/^ال/, '').trim();
  if (!t) return null;
  const cats = categories || [];
  const exact = cats.find((c) => c.id === t || normalizeArabic(c.name).replace(/^ال/, '') === t);
  if (exact) return exact;
  const partial = cats.find((c) => {
    const n = normalizeArabic(c.name);
    return t.length >= 3 && (n.includes(t) || t.includes(n));
  });
  if (partial) return partial;
  for (const [id, rx] of CATEGORY_ALIASES) {
    if (rx.test(t)) {
      const hit = cats.find((c) => c.id === id);
      if (hit) return hit;
    }
  }
  return null;
}

export function findTxsForTerm(term, txs, fromId = '') {
  const q = normalizeArabic(String(term || '')).replace(/^(?:كل|ال)\s+/, '').trim();
  if (!q || q.length < 2) return [];
  return (txs || []).filter((t) => {
    if (!t || t.type !== 'expense') return false;
    if (fromId && t.category !== fromId) return false;
    const hay = normalizeArabic(`${t.description || ''} ${t.subCategory || ''}`);
    return hay.includes(q);
  });
}

export function buildCategoryEditReply(raw, norm, state, { sym, makeReply }) {
  const cats = state.expenseCategories || DEFAULT_EXPENSE_CATEGORIES;

  // a) rename category
  let m = norm.match(/(?:غير|عدل|بدل)\s+اسم\s+(?:ال)?بند\s+(.+?)\s+(?:الي|الى|ل|لـ)\s+(.+)$/);
  if (m) {
    const cat = resolveCategoryRef(m[1], cats);
    const newName = raw.split(/\s+(?:إلى|الى|الي|إلي|ل|لـ)\s+/).pop().replace(/^بند\s+/, '').trim().slice(0, 40);
    if (cat && newName.length >= 2) {
      return makeReply({
        text: `تمام — هغيّر اسم بند **«${cat.name}»** إلى **«${newName}»** (العمليات والأرقام زي ما هي). اضغط تأكيد.`,
        actions: [{ id: uid('act'), type: 'rename_category', categoryId: cat.id, oldName: cat.name, newName, label: `✓ تغيير الاسم إلى «${newName}»` }],
        quickReplies: ['ملخص البنود', 'حلل مصاريفي بالكامل']
      });
    }
  }

  // b) move expenses between categories
  m = norm.match(/(?:انقل|حول|غير|صنف|خلي|اعتبر|رجع|حط)\s+(?:كل\s+)?(?:مصاريف\s+|عمليات\s+|معاملات\s+)?(.+?)\s+(?:(?:من|اللي\s+في)\s+(?:ال)?(?:بند\s+)?(.+?)\s+)?(?:الي|الى|ل|لـ|علي|على|جوه|جوا)\s+(?:ال)?(?:بند\s+)?(.+)$/);
  if (m && !/اسم/.test(norm)) {
    const toCat = resolveCategoryRef(m[3], cats);
    if (toCat) {
      const fromCat = m[2] ? resolveCategoryRef(m[2], cats) : null;
      const term = m[1].trim();
      const hits = findTxsForTerm(term, state.transactions, fromCat?.id || '').filter((t) => t.category !== toCat.id);
      if (!hits.length) {
        return makeReply({
          text: `ملقتش عمليات فيها «${term}»${fromCat ? ` في بند «${fromCat.name}»` : ''} محتاجة نقل لبند «${toCat.name}». جرّب كلمة أدق من وصف العملية.`,
          quickReplies: ['ملخص البنود']
        });
      }
      const total = r2(hits.reduce((a, t) => a + (Number(t.amount) || 0), 0));
      return makeReply({
        text: [
          `لقيت **${hits.length}** عملية فيها «${term}» بإجمالي **${fmtMoney(total, sym)}**.`,
          `هنقلهم لبند **«${toCat.name}»** وأحفظ الكلمة دي عشان أي مصروف جاي فيها يتسجّل في البند ده لوحده.`
        ].join('\n'),
        actions: [{
          id: uid('act'),
          type: 'recategorize',
          term,
          toCategoryId: toCat.id,
          toCategoryName: toCat.name,
          txIds: hits.map((t) => t.id),
          label: `✓ نقل ${hits.length} عملية إلى «${toCat.name}»`
        }],
        quickReplies: ['ملخص البنود', 'حلل مصاريفي بالكامل']
      });
    }
  }

  // c) create / separate a category
  m = norm.match(/(?:اعمل|انشئ|ضيف|اضف|افصل|فصل)\s+(?:لي\s+)?(?:ال)?بند\s+(?:جديد\s+)?(?:اسمه\s+)?(.+)$/)
    || norm.match(/(?:لم يتم|مفصل|ما\s*فصل|لسه)\S*\s+فصل\s+(?:ال)?بند\s+(.+)$/);
  if (m) {
    const existing = resolveCategoryRef(m[1], cats);
    if (existing) {
      const row = (buildFinancialContext(state).month.categoryBreakdown || []).find((c) => c.id === existing.id);
      return makeReply({
        text: `بند **«${existing.name}»** مفصول فعلاً كبند مستقل${row ? ` (الشهر ده: **${fmtMoney(row.amount, sym)}**)` : ''}. أي مصروف تكتبه فيه هيتحط فيه لوحده. لو في عمليات قديمة عايز تنقلها له قولي مثلاً: «انقل التحاليل إلى بند ${existing.name}».`,
        quickReplies: ['ملخص البنود', `انقل ... إلى بند ${existing.name}`]
      });
    }
    const name = raw.replace(/^.*?بند\s+(?:جديد\s+)?(?:اسمه\s+)?/, '').trim().slice(0, 40);
    if (name.length >= 2) {
      return makeReply({
        text: `تمام — هعمل بند جديد مستقل اسمه **«${name}»**. بعد التأكيد أي مصروف فيه الكلمة دي هيتسجّل فيه لوحده.`,
        actions: [{ id: uid('act'), type: 'create_category', name, label: `✓ إنشاء بند «${name}»` }],
        quickReplies: ['ملخص البنود']
      });
    }
  }

  // d) list categories
  if (/(?:ملخص|عرض|اعرض|قائم[ةه]|كل)\s*(?:ال)?بنود/.test(norm)) {
    const rows = buildFinancialContext(state).month.categoryBreakdown || [];
    return makeReply({
      text: ['بنود المصروفات عندك (الشهر الحالي):', ...cats.map((c) => {
        const r = rows.find((x) => x.id === c.id);
        return `• **${c.name}**: ${fmtMoney(r?.amount || 0, sym)}`;
      }), 'تقدر تقولي: «انقل ... إلى بند ...» أو «غيّر اسم بند ... إلى ...» أو «اعمل بند جديد ...».'].join('\n'),
      quickReplies: ['اعمل بند جديد', 'غيّر اسم بند']
    });
  }
  return null;
}

export function runLocalAnalyst(userText, state, history = [], { refDate = new Date(), ctx: prebuiltCtx = null } = {}) {
  const raw = String(userText || '').trim();
  const norm = normalizeArabic(raw);
  const ctx = prebuiltCtx || buildFinancialContext(state, refDate);
  const { sym, month, prevMonth, week, year, plan, health, totalCreditAll } = ctx;
  const cur = month.cur;
  const outlook = plan.monthOutlook;
  const lastAssistant = [...(history || [])].reverse().find((m) => m && m.role === 'assistant');
  const lastTopic = lastAssistant?.followUpTopic || '';
  const lastMeta = lastAssistant?.followUpMeta || {};
  const amount = extractQueryAmount(raw);

  const makeReply = ({
    text,
    metrics = [],
    followUpQuestion = '',
    followUpTopic = 'general',
    followUpMeta = {},
    quickReplies = [],
    actions = []
  }) => ({
    id: uid('msg'),
    role: 'assistant',
    source: 'local',
    timestamp: new Date().toISOString(),
    text,
    metrics,
    followUpQuestion,
    followUpTopic,
    followUpMeta,
    quickReplies,
    actions
  });

  // 0) CATEGORY EDITING (move / rename / create / list)
  if (/(?:انقل|حول|غير|عدل|بدل|صنف|خلي|اعتبر|رجع|حط|اعمل|انشئ|ضيف|اضف|افصل|فصل|ملخص|عرض|اعرض|قائم|كل|لم يتم|لسه|مفصل)/.test(norm) && /(?:بند|بنود|الي|الى)/.test(norm)) {
    const catEdit = buildCategoryEditReply(raw, norm, state, { sym, makeReply });
    if (catEdit) return catEdit;
  }

  // ------------------------------------------------------------------
  // 1) EXPLICIT OR CONTEXTUAL FOLLOW-UP COMMANDS (Air Salary / Installment / Category Cap)
  // ------------------------------------------------------------------
  const mentionsAirSalary = /(?:مرتب|راتب).*(?:الجو|air)|(?:الجو|air).*(?:مرتب|راتب)/.test(norm);
  if ((mentionsAirSalary && amount > 0) || (lastTopic === 'ask_air_salary' && amount >= 500 && !/اشتري|بنزين|دليفري|قسط|كريديت/.test(norm))) {
    const newPlanned = r2(plan.income.plannedMonthly + amount);
    const newProjectedCash = r2(outlook.projectedCashBeforeDeferred + amount);
    const airCfg = (state.monthlySalaries || []).find((s) => /الجوي|air/i.test(s.source || s.hospital || '')) || { id: 'sal_air', source: 'عقد شهري ثابت' };
    return makeReply({
      text: [
        `ممتاز يا دكتور! لو مرتب **${airCfg.source}** هو **${fmtMoney(amount, sym)}**:`,
        `• دخلك الشهري المتوقع هيرتفع إلى ≈ **${fmtMoney(newPlanned, sym)}**`,
        `• المتاح المتوقع للشهر (بعد إضافة المرتب) هيوصل إلى **${fmtMoney(newProjectedCash, sym)}**`,
        `اضغط على الزر تحت عشان أثبّته في مصادر دخلك فوراً:`
      ].join('\n'),
      metrics: [
        { label: 'العقد الشهري', value: fmtMoney(amount, sym), tone: 'good' },
        { label: 'الدخل المتوقع', value: fmtMoney(newPlanned, sym), tone: 'info' }
      ],
      actions: [
        {
          id: uid('act'),
          type: 'set_salary',
          label: `✓ حفظ العقد الشهري الثابت (${fmtMoney(amount, sym)})`,
          salaryId: airCfg.id,
          source: airCfg.source,
          amount
        }
      ],
      followUpTopic: 'ask_credit_installment',
      followUpQuestion: 'وبالنسبة لأقساط الكريديت الشهرية، هل عندك أي قسط هتدفعه الشهر ده عشان أحجزهولك من المتاح؟',
      quickReplies: ['لا مفيش أقساط', 'قسط كريديت 2500', 'خطة التحويش', 'حلل مصاريفي بالكامل']
    });
  }

  if (lastTopic === 'ask_air_salary' && isNegative(norm)) {
    return makeReply({
      text: 'ولا يهمك، أول ما تعرف قيمة العقد الشهري الثابت قولي بس «العقد الشهري كذا» وهحدّثلك الخطة فوراً.',
      followUpTopic: 'ask_credit_installment',
      followUpQuestion: 'طيب تحب نراجع أكبر نقاط تسريب المصاريف الشهر ده ولا نحسب المتاح بعد الكريديت؟',
      quickReplies: ['حلل مصاريفي بالكامل', 'باقي معايا كام؟', 'خطة التحويش', 'ملخص مصادر الدخل']
    });
  }

  const explicitInstallment = /(?:اضف|سجل|زود|عندي|في|فيه)?\s*قسط(?:\s+كريديت|\s+شهري)?/.test(norm) && amount > 0 && !/كام|كم|اجمالي/.test(norm);
  if (explicitInstallment || (lastTopic === 'ask_credit_installment' && amount >= 100 && !/اشتري|بنزين|دليفري|مرتب/.test(norm))) {
    const cleanName = raw
      .replace(/(?:أضف|اضف|سجل|زود|عندي|في|فيه|شهري|شهرياً|ج\.م|جنيه|جم)/gi, '')
      .replace(/[\d٠-٩.,،]+/g, '')
      .replace(/\s+/g, ' ')
      .trim() || 'قسط كريديت شهري';
    const afterInst = r2(outlook.projectedCashBeforeDeferred - amount);
    return makeReply({
      text: [
        `تمام! هحجز **${cleanName}** بقيمة **${fmtMoney(amount, sym)}/شهر** ضمن التزامات الشهر.`,
        `بعد خصم القسط ده، المتاح المتوقع للشهر هيبقى **${fmtMoney(afterInst, sym)}**.`
      ].join('\n'),
      metrics: [
        { label: 'القسط الشهري', value: fmtMoney(amount, sym), tone: 'warn' },
        { label: 'المتاح بعد القسط', value: fmtMoney(afterInst, sym), tone: afterInst >= 0 ? 'good' : 'bad' }
      ],
      actions: [
        {
          id: uid('act'),
          type: 'add_installment',
          label: `✓ إضافة القسط (${cleanName} — ${fmtMoney(amount, sym)})`,
          name: cleanName,
          monthlyAmount: amount
        }
      ],
      followUpTopic: 'ask_plan_confirm',
      followUpQuestion: 'تحب دلوقتي أعملك خطة توزيع الدخل والتحويش بعد حجز القسط؟',
      quickReplies: ['أيوة، خطة التحويش', 'حلل مصاريفي بالكامل', 'باقي معايا كام؟']
    });
  }

  if (lastTopic === 'ask_credit_installment' && isNegative(norm)) {
    return makeReply({
      text: 'ممتاز جداً! ده معناه إن السيولة عندك أخف بكتير ومفيش أقساط إضافية تضغط على الشهر.',
      followUpTopic: 'ask_plan_confirm',
      followUpQuestion: 'تحب أعملك فحص مالي كامل لمصاريفك ولا نركز على خطة التحويش وتقسيم اللستات؟',
      quickReplies: ['حلل مصاريفي بالكامل', 'خطة التحويش', 'قارن الدليفري بمصاريف الشغل']
    });
  }

  const explicitCap = /(?:سقف|حد|ميزاني[ةه])\s+(?:ال)?(دليفر|بنزين|الشغل|اساسيات|الترفي|صيان)/.test(norm) && amount > 0;
  if (explicitCap || (lastTopic === 'ask_delivery_cap' && (isAffirmative(norm) || (amount >= 300 && !/اشتري/.test(norm))))) {
    let targetCatId = 'home_delivery';
    if (/بنزين/.test(norm)) targetCatId = 'fuel';
    else if (/الشغل|مهني/.test(norm)) targetCatId = 'work';
    else if (/اساسيات/.test(norm)) targetCatId = 'basics';
    else if (/صيان/.test(norm)) targetCatId = 'car_maint';
    else if (/ترفي/.test(norm)) targetCatId = 'leisure';
    const targetAmt = amount > 0 ? amount : (lastMeta.suggestedCap || 2500);
    const catName = SHEET_CATEGORY_ID_TO_NAME[targetCatId] || 'أكل دليفري في البيت';
    const currentSpent = month.categoryBreakdown.find((c) => c.id === targetCatId)?.amount || 0;
    const estSave = Math.max(0, r2(currentSpent - targetAmt));
    return makeReply({
      text: [
        `قرار ممتاز! لو حددنا سقف شهري لبند **«${catName}»** عند **${fmtMoney(targetAmt, sym)}**:`,
        `• صرفك الحالي في الشهر: **${fmtMoney(currentSpent, sym)}**`,
        estSave > 0
          ? `• الالتزام بالسقف ده هيوفّرلك حوالي **${fmtMoney(estSave, sym)}/شهر** (≈ **${fmtMoney(estSave * 12, sym)}/سنة**)!`
          : `• إنت حالياً لسه تحت السقف بـ **${fmtMoney(targetAmt - currentSpent, sym)}** — ممتاز!`
      ].join('\n'),
      metrics: [
        { label: `سقف ${catName}`, value: fmtMoney(targetAmt, sym), tone: 'info' },
        { label: 'الصرف الحالي', value: fmtMoney(currentSpent, sym), tone: currentSpent > targetAmt ? 'warn' : 'good' }
      ],
      actions: [
        {
          id: uid('act'),
          type: 'set_budget',
          label: `✓ حفظ سقف «${catName}» (${fmtMoney(targetAmt, sym)})`,
          categoryId: targetCatId,
          categoryName: catName,
          amount: targetAmt
        }
      ],
      followUpTopic: 'ask_plan_confirm',
      followUpQuestion: 'تحب تشوف باقي بنود خطة التحويش وتوزيع دخلك الشهري؟',
      quickReplies: ['أيوة، خطة التحويش', 'باقي معايا كام؟', 'ملخص مصادر الدخل']
    });
  }

  // ------------------------------------------------------------------
  // 2) PURCHASE AFFORDABILITY / WHAT-IF SIMULATOR
  // ------------------------------------------------------------------
  if (/(?:اقدر\s+اشتري|ينفع\s+اشتري|هل\s+(?:اقدر|ينفع)\s+اشتري|لو\s+اشتريت|عايز\s+اشتري|بفكر\s+اشتري|ممكن\s+اشتري|afford|can\s+i\s+buy)/.test(norm)) {
    if (!amount) {
      return makeReply({
        text: 'قولي سعر الحاجة اللي بتفكر تشتريها كام (مثلاً: «أقدر أشتري موبايل بـ 8000؟») وهحسبلك فوراً تأثيرها على الكاش المتاح وحد الصرف اليومي والكريديت!',
        followUpTopic: 'ask_purchase_amt',
        followUpQuestion: 'الحاجة اللي بتفكر فيها سعرها كام تقريباً؟',
        quickReplies: ['أقدر أشتري بـ 2000؟', 'أقدر أشتري بـ 5000؟', 'أقدر أشتري بـ 10000؟']
      });
    }
    const cashAfter = r2(cur.netCash - amount);
    const afterAll = r2(outlook.projectedNetAfterAll - amount);
    const remDays = Math.max(1, plan.safeDaily.remainingDays);
    const newDaily = cashAfter > 0 ? Math.floor(cashAfter / remDays) : 0;
    const avgList = Math.max(1000, plan.income.avgPerList || 2500);
    const listsNeeded = r2(amount / avgList);
    const monthly3 = Math.ceil(amount / 3);

    let verdict = '';
    let tone = 'good';
    if (cashAfter >= 4000 && afterAll >= 0) {
      verdict = '✅ **ينفع تشتريها مرتاح كاش** من غير ضغط على الشهر أو الكريديت.';
      tone = 'good';
    } else if (cashAfter >= 1000) {
      verdict = '⚠️ **ينفع تشتريها كاش بس بحذر** — هتقلّل الأمان اليومي لباقي الشهر، خصوصاً مع وجود التزام الكريديت المؤجل.';
      tone = 'warn';
    } else {
      verdict = '🚫 **الأفضل تأجّلها أو تحوّش لها** — الشراء دلوقتي هيضغط الكاش المتاح لباقي الشهر.';
      tone = 'bad';
    }

    return makeReply({
      text: [
        `حسبة شراء بمبلغ **${fmtMoney(amount, sym)}**:`,
        verdict,
        `• المتاح كاش بعد الشراء: **${fmtMoney(cashAfter, sym)}** (حد الصرف اليومي هينزل من ${fmtNum(plan.safeDaily.safePerDayCash)} إلى **${fmtNum(newDaily)} ${sym}/يوم** لباقي ${remDays} يوم)`,
        totalCreditAll > 0 ? `• صافي الوضع بعد سداد الكريديت المؤجل (${fmtMoney(totalCreditAll, sym)}): **${fmtMoney(afterAll, sym)}**` : '',
        `• المبلغ ده يعادل تقريباً **${listsNeeded} لستة عمليات** (أو تحويش **${fmtMoney(monthly3, sym)}/شهر** لمدة 3 شهور).`
      ].filter(Boolean).join('\n'),
      metrics: [
        { label: 'الكاش بعد الشراء', value: fmtMoney(cashAfter, sym), tone },
        { label: 'اليومي الجديد', value: `${fmtNum(newDaily)} ${sym}`, tone: newDaily >= 300 ? 'info' : 'warn' },
        { label: 'يعادل لستات', value: `${listsNeeded} لستة`, tone: 'info' }
      ],
      followUpTopic: 'ask_goal',
      followUpQuestion: tone === 'bad'
        ? 'تحب نحط خطة تحويش سريعة للمبلغ ده من دخل اللستات الجاية؟'
        : 'هل الشراء ده ضروري الشهر ده ولا تحب نقارن لو استنينا لستة جديدة؟',
      quickReplies: ['خطة التحويش', 'باقي معايا كام؟', 'ملخص مصادر الدخل']
    });
  }

  // Handle direct reply to ask_purchase_amt
  if (lastTopic === 'ask_purchase_amt' && amount > 0) {
    return runLocalAnalyst(`أقدر أشتري بـ ${amount}`, state, [], { refDate, ctx });
  }

  // ------------------------------------------------------------------
  // 3) BALANCE / CASH LEFT / SAFE DAILY
  // ------------------------------------------------------------------
  if (/(?:باقي\s+(?:معايا|كام)|فاضل\s+(?:معايا|كام)|المتاح|رصيد|اصرف\s+كام|الحد\s+اليومي|حد\s+الصرف|فلوسي\s+الباقي)/.test(norm)) {
    const hasOutlookExtras = outlook.pendingSalaryTotal > 0 || outlook.pendingInstallmentsTotal > 0;
    return makeReply({
      text: [
        `وضع السيولة عندك في **${month.curRange.label}**:`,
        `• إجمالي الدخل المحصّل: **${fmtMoney(cur.incomeCollected, sym)}**`,
        `• مصروف الكاش والبنوك: **${fmtMoney(cur.expenseCash, sym)}**`,
        `• **الفلوس الباقية كاش الآن:** **${fmtMoney(cur.netCash, sym)}**`,
        totalCreditAll > 0 ? `• **التزام كريديت كارد مؤجل:** **${fmtMoney(totalCreditAll, sym)}** ← الباقي بعد الكريديت: **${fmtMoney(cur.netCash - totalCreditAll, sym)}**` : '',
        hasOutlookExtras ? `• التوقّع بعد الرواتب/الأقساط المنتظرة: **${fmtMoney(outlook.projectedCashBeforeDeferred, sym)}**` : '',
        `• **الحد الآمن للصرف اليومي:** **${fmtMoney(plan.safeDaily.safePerDayCash, sym)}/يوم** لباقي ${plan.safeDaily.remainingDays} يوم في الشهر.`
      ].filter(Boolean).join('\n'),
      metrics: [
        { label: 'الباقي كاش', value: fmtMoney(cur.netCash, sym), tone: cur.netCash >= 0 ? 'good' : 'bad' },
        { label: 'كريديت مؤجل', value: fmtMoney(totalCreditAll, sym), tone: totalCreditAll > 0 ? 'warn' : 'good' },
        { label: 'الآمن يومياً', value: `${fmtNum(plan.safeDaily.safePerDayCash)} ${sym}`, tone: 'info' }
      ],
      followUpTopic: 'ask_purchase_amt',
      followUpQuestion: 'في مصروف كبير أو مشتريات ناوي عليها الأيام الجاية أحسبلك تأثيرها على المتاح؟',
      quickReplies: ['أقدر أشتري بـ 3000؟', 'حلل مصاريفي بالكامل', 'خطة التحويش']
    });
  }

  // ------------------------------------------------------------------
  // 3b) CREDIT CARD EPP, INSTALLMENTS & RECURRING OBLIGATIONS ANALYST
  // ------------------------------------------------------------------
  if (/(?:اقساط|أقساط|التزامات|الالتزامات|مطلوب\s*كام|هدفع\s*كام|جدول\s*القسط|امتى.*(?:تخلص|هتخلص|هتخف)|امتي.*(?:تخلص|هتخلص|هتخف)|تخفيف\s*الاقساط|epp|شيت\s*الاقساط)/.test(norm) && !/(?:سجل|ضيف|اضف|أضف|دفعت|سددت)/.test(norm)) {
    const port = outlook.installmentsPortfolio || summarizeInstallmentsPortfolio(state.creditInstallments || [], refDate);
    const activeRec = (state.recurring || []).filter((r) => r && r.active !== false && r.type === 'expense');
    const recTotal = r2(activeRec.reduce((a, r) => a + (Number(r.amount) || 0), 0));
    const combinedMonthly = r2((port.monthlyTotal || 0) + recTotal);

    if (!port.ongoingCount && !activeRec.length) {
      return makeReply({
        text: [
          'لسه مفيش أقساط كريديت أو التزامات شهرية ثابتة مسجلة حالياً.',
          'تقدر تفتح تبويب **الأقساط** تحت أو تضغط **💳 إرسال شيت الأقساط** وتبعتلي صورة أو كذا صورة لجدول أقساط البنك (EPP) وهحسبلك مطلوب كام كل شهر بالظبط!'
        ].join('\n'),
        metrics: totalCreditAll > 0
          ? [{ label: 'كريديت مؤجل', value: fmtMoney(totalCreditAll, sym), tone: 'warn' }]
          : [],
        actions: [
          { id: uid('act'), type: 'open_tab', tab: 'installments', label: 'فتح تبويب الأقساط ←' }
        ],
        followUpTopic: 'ask_credit_installment',
        followUpQuestion: 'تحب ترفق صورة شيت أقساط الكريديت الآن، ولا تكتبلي قسط واحد سريع (مثلاً: قسط الموبايل 1800)؟',
        quickReplies: ['باقي معايا كام؟', 'حلل مصاريفي بالكامل', 'خطة التحويش']
      });
    }

    const refYm = `${refDate.getFullYear()}-${String(refDate.getMonth() + 1).padStart(2, '0')}`;
    const unpaidThisMonth = r2(
      (port.items || [])
        .filter((it) => !(Array.isArray(it.paidMonths) && it.paidMonths.includes(refYm)) && (it.remainingMonths == null || it.remainingMonths > 0))
        .reduce((a, it) => a + (Number(it.monthlyAmount) || 0), 0)
    );
    const cardTag = port.cards.length ? ` (كارت ${port.cards.map((c) => `****${c}`).join(' / ')})` : '';
    const lines = [
      `💳 **ملخص الأقساط والالتزامات الشهرية${cardTag}:**`,
      port.ongoingCount > 0 ? `• أقساط الكريديت: **${port.ongoingCount} أقساط** بإجمالي **${fmtMoney(port.monthlyTotal, sym)}/شهر** (متبقي للسداد الشهر ده: **${fmtMoney(unpaidThisMonth, sym)}**)` : '',
      recTotal > 0 ? `• التزامات شهرية ثابتة (${activeRec.length}): **${fmtMoney(recTotal, sym)}/شهر** — إجمالي الالتزامات والأقساط: **${fmtMoney(combinedMonthly, sym)}/شهر**` : '',
      port.remainingTotal > 0 ? `• إجمالي الرصيد المتبقي لكل الأقساط: **${fmtMoney(port.remainingTotal, sym)}**${port.longestEndLabel ? ` (آخر قسط ينتهي **${port.longestEndLabel}**)` : ''}` : ''
    ];
    if (port.monthlySchedule?.length) {
      lines.push('**📅 مطلوب كام كل شهر (الأقساط):**');
      for (const [idx, m] of port.monthlySchedule.slice(0, 5).entries()) {
        const endNote = m.endingNames?.length ? ` — ينتهي: ${m.endingNames.slice(0, 2).join('، ')}${m.endingNames.length > 2 ? '…' : ''}` : '';
        lines.push(`• ${idx === 0 ? '**الشهر ده**' : `**${m.label}**`}: **${fmtMoney(m.totalMonthly, sym)}** (${m.activeCount} قسط)${endNote}`);
      }
    }
    const topItems = [...port.items]
      .filter((it) => it.remainingMonths === null || it.remainingMonths > 0)
      .sort((a, b) => b.monthlyAmount - a.monthlyAmount)
      .slice(0, 4);
    if (topItems.length) {
      lines.push('**أكبر الأقساط الشهرية حالياً:**');
      for (const it of topItems) {
        const remBit = typeof it.remainingMonths === 'number'
          ? ` • متبقي ${it.remainingMonths} شهر${it.endMonthLabel ? ` (${it.endMonthLabel})` : ''}`
          : '';
        lines.push(`• ${it.name}: **${fmtMoney(it.monthlyAmount, sym)}/شهر**${remBit}`);
      }
    }
    return makeReply({
      text: lines.filter(Boolean).join('\n'),
      metrics: [
        { label: 'مطلوب الشهر ده', value: fmtMoney(combinedMonthly, sym), tone: 'warn' },
        ...(port.remainingTotal > 0 ? [{ label: 'إجمالي المتبقي', value: fmtMoney(port.remainingTotal, sym), tone: 'info' }] : []),
        ...(port.reliefWithin3Months > 0 ? [{ label: 'تخفيف خلال 3 شهور', value: `-${fmtMoney(port.reliefWithin3Months, sym)}/ش`, tone: 'good' }] : [])
      ],
      actions: [
        { id: uid('act'), type: 'open_tab', tab: 'installments', label: 'فتح تبويب الأقساط ←' }
      ],
      followUpTopic: 'ask_plan_confirm',
      followUpQuestion: port.reliefWithin3Months > 0
        ? `الوفر الشهري اللي هيتفك خلال 3 شهور (**${fmtMoney(port.reliefWithin3Months, sym)}/شهر**) تحب نوجّهه للذهب ولا صندوق الطوارئ؟`
        : 'تحب تبعت صور شيتات تانية لتحديث الأقساط، ولا نشوف تأثير الأقساط على صافي الشهر؟',
      quickReplies: ['باقي معايا كام؟', 'خطة التحويش', 'حلل مصاريفي بالكامل']
    });
  }

  // ------------------------------------------------------------------
  // 4) INCOME & HOSPITAL / EL SAFA SEPARATED BREAKDOWN
  // ------------------------------------------------------------------
  if (/(?:دخل[يى]?|ايراد|الصفا|تدخلات|مرتب|راتب|اي\s*سي|eye\s*see|الاكاديمي|الجو[يى]|العملاء والمشاريع|الشغل\s+جاب|مستحقات|اجل|آجل)/.test(norm) && !/(?:مصاريف\s+الشغل|اكل\s+في\s+الشغل|دليفري\s+الشغل|سجل|دفعت|صرفت)/.test(norm)) {
    const pKey = detectPeriodFromQuery(norm);
    const { label: pLabel, data: pData } = getBucketWindow(ctx, pKey);
    const ranking = pData.hospitalRanking || [];

    // Specific check for El Safa (always show BOTH separated!)
    if (/الصفا|تدخلات/.test(norm)) {
      const mSal = month.hospitalRanking.find((h) => h.key === 'sal:عميل شهري');
      const mInt = month.hospitalRanking.find((h) => h.key === 'daily:مشاريع يومية');
      const ySal = year.hospitalRanking.find((h) => h.key === 'sal:عميل شهري');
      const yInt = year.hospitalRanking.find((h) => h.key === 'daily:مشاريع يومية');
      return makeReply({
        text: [
          `تفصيل **عميل شهري** مفصول بالكامل بين المرتب والتدخلات:`,
          `• **مرتب عميل شهري (ثابت):** ${fmtMoney(mSal?.total || 0, sym)} في ${month.curRange.label} (${mSal?.count || 0} تسجيل)`,
          `• **مشاريع يومية (متغير):** ${fmtMoney(mInt?.total || 0, sym)} في ${month.curRange.label} (${mInt?.count || 0} تسجيل) — وإجمالي السنة: **${fmtMoney(yInt?.total || 0, sym)}** (${yInt?.count || 0} تسجيل)`,
          `• مجموع الدخل في السنة (${year.curRange.label}): المرتب **${fmtMoney(ySal?.total || 0, sym)}** + التدخلات **${fmtMoney(yInt?.total || 0, sym)}**.`
        ].join('\n'),
        metrics: [
          { label: 'العقد الشهري', value: fmtMoney(mSal?.total || 0, sym), tone: 'info' },
          { label: 'المشاريع اليومية (شهر)', value: fmtMoney(mInt?.total || 0, sym), tone: 'good' },
          { label: 'المشاريع اليومية (سنة)', value: fmtMoney(yInt?.total || 0, sym), tone: 'good' }
        ],
        actions: [
          { id: uid('act'), type: 'open_source', label: 'عرض سجل مشاريع يومية ←', sourceKey: 'daily:مشاريع يومية', sourceLabel: 'مشاريع يومية' },
          { id: uid('act'), type: 'open_source', label: 'عرض سجل مرتب عميل شهري ←', sourceKey: 'sal:عميل شهري', sourceLabel: 'مرتب عميل شهري' }
        ],
        followUpTopic: 'ask_goal',
        followUpQuestion: 'تحب نقسّم مبلغ المشاريع اليومية الجاية على خطة التحويش والذهب فوراً؟',
        quickReplies: ['قسّم لستة 3000', 'باقي معايا كام؟', 'إجمالي الدخل في السنة']
      });
    }

    // Specific check for pending receivables
    if (/مستحقات|اجل|آجل/.test(norm)) {
      if (!month.allPending.length) {
        return makeReply({
          text: 'ممتاز! مفيش أي مستحقات آجلة معلّقة حالياً — كل دخلك متحصّل بالكامل ✓',
          followUpTopic: 'general',
          followUpQuestion: 'تحب تشوف توزيع مصادر دخلك الشهر ده؟',
          quickReplies: ['مصادر دخلي الشهر ده', 'باقي معايا كام؟', 'خطة التحويش']
        });
      }
      return makeReply({
        text: [
          `عندك **${month.allPending.length} مستحقات آجلة** بإجمالي **${fmtMoney(month.allPendingTotal, sym)}**:`,
          ...month.allPending.slice(0, 5).map((p) => `• ${p.hospital || p.description}: **${fmtMoney(p.amount, sym)}** (منذ ${p.daysAgo} يوم)`)
        ].join('\n'),
        metrics: [{ label: 'إجمالي الآجل', value: fmtMoney(month.allPendingTotal, sym), tone: 'warn' }],
        actions: [{ id: uid('act'), type: 'open_tab', label: 'فتح تبويب الشغل لتحصيل المستحقات ←', tab: 'income' }],
        followUpQuestion: 'في حاجة منهم اتحصّلت وتحب تسجّلها؟',
        quickReplies: ['ملخص مصادر الدخل', 'باقي معايا كام؟']
      });
    }

    const topSources = ranking.slice(0, 6).map((h) => `• **${h.name}** (${h.kind === 'salary' ? 'راتب' : 'شغل'}): **${fmtMoney(h.total, sym)}** (${h.count} تسجيل)`);
    return makeReply({
      text: [
        `ملخص دخلك في **${pLabel}**:`,
        `• الإجمالي المحصّل: **${fmtMoney(pData.cur.incomeCollected, sym)}** (ثابت: ${fmtMoney(pData.cur.fixedIncome, sym)} | متغير/لستات: ${fmtMoney(pData.cur.dailyIncome, sym)})`,
        ...(topSources.length ? ['', ...topSources] : ['لا توجد عمليات دخل مسجلة في هذه الفترة.'])
      ].join('\n'),
      metrics: [
        { label: 'إجمالي الدخل', value: fmtMoney(pData.cur.incomeCollected, sym), tone: 'good' },
        { label: 'الراتب الثابت', value: fmtMoney(pData.cur.fixedIncome, sym), tone: 'info' },
        { label: 'لستات وتدخلات', value: fmtMoney(pData.cur.dailyIncome, sym), tone: 'good' }
      ],
      followUpTopic: 'general',
      followUpQuestion: 'تحب تشوف مقارنة دخلك ومصاريفك مع الشهر اللي فات ولا نوزّع الدخل على التحويش؟',
      quickReplies: ['قارن بالشهر اللي فات', 'خطة التحويش', 'ملخص مصادر الدخل']
    });
  }

  // ------------------------------------------------------------------
  // 5) SPECIFIC EXPENSE CATEGORY / WORK VS HOME DELIVERY / CREDIT QUERY
  // ------------------------------------------------------------------
  const isQuestion = /(?:كام|كم|قد\s*ايه|اجمالي|مجموع|تقرير|تفصيل|قارن|صرف|مصروف|مصاريف|اخبار|عامل\s+ايه|فين|ليه|؟|\?)/.test(norm);
  if (isQuestion && /(?:دليفر|بنزين|الشغل|مهني|اساسيات|بقال|صيان|عربي|اقساط|قسط|كريديت|ترفي|شخصي|صدق|تبرع|قهو|اكل)/.test(norm)) {
    const pKey = detectPeriodFromQuery(norm);
    const { label: pLabel, data: pData } = getBucketWindow(ctx, pKey);

    // Work vs Home Delivery comparison
    if (/دليفر/.test(norm) && /الشغل|العمل/.test(norm)) {
      const hd = pData.categoryBreakdown.find((c) => c.id === 'home_delivery')?.amount || 0;
      const wf = pData.workVsHome?.workFoodTotal || 0;
      const wd = pData.workVsHome?.workDrinkTotal || 0;
      const wt = pData.categoryBreakdown.find((c) => c.id === 'work')?.amount || 0;
      return makeReply({
        text: [
          `مقارنة **دليفري البيت** مقابل **مصاريف الشغل** في **${pLabel}**:`,
          `• **أكل دليفري في البيت (رفاهية):** **${fmtMoney(hd, sym)}**`,
          `• **مصاريف الشغل (مهنية وتنقلات):** **${fmtMoney(wt, sym)}** (منها وجبات عمل ${fmtMoney(wf, sym)} + مشروبات وقهوة ${fmtMoney(wd, sym)})`,
          hd > wt
            ? `💡 دليفري البيت أعلى من مصاريف الشغل بـ **${fmtMoney(hd - wt, sym)}** — ده أسهل بند تقدر توفّر منه من غير ما يأثر على يومك في العميل.`
            : `👍 ممتاز! دليفري البيت تحت السيطرة مقارنة بمصاريف شغلك.`
        ].join('\n'),
        metrics: [
          { label: 'دليفري البيت', value: fmtMoney(hd, sym), tone: hd > wt ? 'warn' : 'good' },
          { label: 'مصاريف الشغل', value: fmtMoney(wt, sym), tone: 'info' }
        ],
        followUpTopic: 'ask_delivery_cap',
        followUpMeta: { suggestedCap: Math.max(1000, Math.round((hd * 0.75) / 100) * 100) },
        followUpQuestion: hd > 1000
          ? `تحب أحدد سقف شهري لدليفري البيت عند ${fmtMoney(Math.max(1000, Math.round((hd * 0.75) / 100) * 100), sym)}؟`
          : 'تحب تراجع بند البنزين أو الأساسيات كمان؟',
        quickReplies: ['كام صرفت بنزين؟', 'حلل مصاريفي بالكامل', 'خطة التحويش']
      });
    }

    // Credit card & installments breakdown
    if (/كريديت|اقساط|قسط/.test(norm)) {
      const instSpent = pData.categoryBreakdown.find((c) => c.id === 'installments')?.amount || 0;
      const ccPlan = plan.creditPlan;
      return makeReply({
        text: [
          `ملخص **الكريديت والأقساط** (${pLabel}):`,
          `• **مشتريات الكريديت المؤجلة:** **${fmtMoney(totalCreditAll, sym)}**`,
          `• **المسدد في بند «أقساط والتزامات»:** **${fmtMoney(instSpent, sym)}**`,
          outlook.activeInstallments.length
            ? `• **أقساط شهرية مسجلة:** ${outlook.activeInstallments.map((x) => `${x.name} (${fmtMoney(x.monthlyAmount, sym)})`).join('، ')}`
            : '• لا توجد أقساط كريديت شهرية إضافية مسجلة في الخطة حالياً.',
          ccPlan
            ? `💡 **أسرع طريقة سداد:** لو خصصت **${fmtMoney(ccPlan.perList30, sym)}** من كل لستة عمليات (30%)، تخلصه في **${ccPlan.listsAt30} لستات**${ccPlan.canPayFromCashNow ? ' — أو تقدر تسدده كاش دلوقتي ويفضل معاك ' + fmtMoney(ccPlan.cashAfterFullPay, sym) : ''}.`
            : '✅ مفيش مديونية كريديت مؤجلة حالياً!'
        ].join('\n'),
        metrics: [
          { label: 'كريديت مؤجل', value: fmtMoney(totalCreditAll, sym), tone: totalCreditAll > 0 ? 'warn' : 'good' },
          { label: 'أقساط وسداد', value: fmtMoney(instSpent, sym), tone: 'info' }
        ],
        followUpTopic: 'ask_credit_installment',
        followUpQuestion: 'عندك قسط كريديت شهري جديد تحب نضيفه عشان أحجزهولك تلقائياً كل شهر؟',
        quickReplies: ['لا مفيش أقساط', 'باقي معايا كام؟', 'خطة التحويش']
      });
    }

    const catMatchers = [
      { id: 'home_delivery', rx: /دليفر|اكل\s+البيت|مطعم/ },
      { id: 'fuel', rx: /بنزين|تفويل/ },
      { id: 'work', rx: /الشغل|مهني|قهو|ركن|مواصلات/ },
      { id: 'basics', rx: /اساسيات|بقال|سوبرماركت|فواتير|صح[ةه]|دوا|تحاليل|حضان/ },
      { id: 'car_maint', rx: /صيان|عربي|غسيل\s*سيار/ },
      { id: 'leisure', rx: /ترفي|شخصي|عزوم|هدي/ },
      { id: 'charity', rx: /صدق|تبرع|زكا/ }
    ];
    const matched = catMatchers.find((m) => m.rx.test(norm));
    if (matched) {
      const catRow = pData.categoryBreakdown.find((c) => c.id === matched.id);
      const catName = SHEET_CATEGORY_ID_TO_NAME[matched.id] || matched.id;
      const spent = catRow?.amount || 0;
      const cnt = catRow?.count || 0;
      const share = catRow?.share || 0;
      const cap = Number(state?.settings?.categoryBudgets?.[matched.id]) || 0;
      const prevRow = prevMonth.categoryBreakdown.find((c) => c.id === matched.id);
      const prevAmt = prevRow?.amount || 0;

      const catLines = [
        `صرفك على **«${catName}»** في **${pLabel}**:`,
        `• الإجمالي: **${fmtMoney(spent, sym)}** (${cnt} عملية — **${share}%** من مصاريف الفترة)`
      ];
      if (pKey === 'month' && cap > 0) {
        const diff = r2(cap - spent);
        catLines.push(diff >= 0
          ? `• الميزانية الشهرية: ${fmtMoney(cap, sym)} ← فاضل تحت السقف **${fmtMoney(diff, sym)}** ✓`
          : `• الميزانية الشهرية: ${fmtMoney(cap, sym)} ← تجاوزت السقف بـ **${fmtMoney(Math.abs(diff), sym)}** ⚠️`);
      }
      if (pKey === 'month' && prevAmt > 0) {
        const delta = r2(spent - prevAmt);
        catLines.push(`• مقارنة بشهر ${prevMonth.curRange.label} (${fmtMoney(prevAmt, sym)}): ${delta >= 0 ? `زيادة +${fmtMoney(delta, sym)}` : `توفير ${fmtMoney(Math.abs(delta), sym)} 👍`}`);
      }

      return makeReply({
        text: catLines.join('\n'),
        metrics: [
          { label: catName, value: fmtMoney(spent, sym), tone: cap > 0 && spent > cap ? 'warn' : 'info' },
          { label: 'النسبة', value: `${share}%`, tone: 'info' },
          { label: 'العمليات', value: `${cnt}`, tone: 'info' }
        ],
        followUpTopic: matched.id === 'home_delivery' ? 'ask_delivery_cap' : 'general',
        followUpMeta: matched.id === 'home_delivery' ? { suggestedCap: Math.max(1000, Math.round((spent * 0.75) / 100) * 100) } : {},
        followUpQuestion: `تحب تحدد سقف جديد لبند «${catName}» أو تشوف باقي البنود؟`,
        quickReplies: ['حلل مصاريفي بالكامل', 'قارن الدليفري بمصاريف الشغل', 'خطة التحويش']
      });
    }
  }

  // ------------------------------------------------------------------
  // 6) MONTH-OVER-MONTH COMPARISON
  // ------------------------------------------------------------------
  if (/(?:قارن|مقارن|الشهر\s+اللي\s+فات|الشهر\s+الماضي|زادت\s+ولا\s+قلت|الفرق\s+عن)/.test(norm)) {
    const expDiff = r2(cur.expense - prevMonth.cur.expense);
    const incDiff = r2(cur.incomeCollected - prevMonth.cur.incomeCollected);
    const topCur = month.categoryBreakdown[0];
    const topPrev = prevMonth.categoryBreakdown[0];
    return makeReply({
      text: [
        `مقارنة **${month.curRange.label}** مقابل **${prevMonth.curRange.label}**:`,
        `• **الدخل المحصّل:** ${fmtMoney(cur.incomeCollected, sym)} مقابل ${fmtMoney(prevMonth.cur.incomeCollected, sym)} (${incDiff >= 0 ? `+${fmtMoney(incDiff, sym)}` : fmtMoney(incDiff, sym)})`,
        `• **إجمالي المصاريف:** ${fmtMoney(cur.expense, sym)} مقابل ${fmtMoney(prevMonth.cur.expense, sym)} (${expDiff >= 0 ? `زيادة +${fmtMoney(expDiff, sym)}` : `انخفاض ${fmtMoney(Math.abs(expDiff), sym)} 👍`})`,
        `• **الباقي كاش:** ${fmtMoney(cur.netCash, sym)} مقابل ${fmtMoney(prevMonth.cur.netCash, sym)}`,
        topCur ? `• أعلى بند هذا الشهر: **${topCur.name}** (${fmtMoney(topCur.amount, sym)})${topPrev ? ` — الشهر الماضي كان **${topPrev.name}** (${fmtMoney(topPrev.amount, sym)})` : ''}.` : ''
      ].filter(Boolean).join('\n'),
      metrics: [
        { label: month.curRange.label, value: fmtMoney(cur.expense, sym), tone: 'info' },
        { label: prevMonth.curRange.label, value: fmtMoney(prevMonth.cur.expense, sym), tone: 'info' },
        { label: 'الفرق', value: `${expDiff >= 0 ? '+' : '-'}${fmtNum(Math.abs(expDiff))} ${sym}`, tone: expDiff <= 0 ? 'good' : 'warn' }
      ],
      followUpTopic: 'general',
      followUpQuestion: 'تحب أعرفك فين بالظبط أكبر زيادة أو فرصة توفير الشهر ده؟',
      quickReplies: ['حلل مصاريفي بالكامل', 'خطة التحويش', 'باقي معايا كام؟']
    });
  }

  // ------------------------------------------------------------------
  // 7) SAVINGS PLAN / INCOME DISTRIBUTION / DAILY LIST SPLIT
  // ------------------------------------------------------------------
  if (/(?:تحويش|احوش|ادخار|خط[ةه]|توزيع\s+الدخل|اقسم\s+اللست|قس[ّ]?م\s+لست|تقييم\s+التحويش|ذهب|طوارئ|اهداف|هدف)/.test(norm)
    || ((lastTopic === 'ask_plan_confirm' || lastTopic === 'ask_goal') && isAffirmative(norm))) {
    const splitAmt = amount > 0 ? amount : Math.max(2000, Math.round((plan.income.avgPerList || 3000) / 500) * 500);
    const split = splitIncomingPayout(splitAmt, plan.buckets, {
      prioritizeCredit: totalCreditAll > 0,
      creditDue: totalCreditAll
    });

    const lines = [
      `خطة توزيع دخلك والتحويش (على دخل شهري متوقع ≈ **${fmtMoney(plan.income.plannedMonthly, sym)}**):`,
      ...plan.buckets.map((b) => `• **${b.shortName} (${b.pct}%):** ≈ ${fmtMoney(b.monthlyApprox, sym)}/شهر`),
      '',
      `**إجمالي التحويش المستهدف:** **${plan.totalSavingPct}%** (≈ **${fmtMoney(plan.totalSavingMonthly, sym)}/شهر** ← **${fmtMoney(plan.totalSavingYearly, sym)}/سنة**).`,
      '',
      `💡 **تطبيق عملي — أول ما تقبض لستة بـ ${fmtMoney(splitAmt, sym)}:**`,
      ...(split.creditSlice > 0 ? [`• احجز فوراً **${fmtMoney(split.creditSlice, sym)}** لسداد الكريديت المؤجل`] : []),
      ...split.lines.filter((l) => l.isSaving && l.amount > 0).map((l) => `• حوّل فوراً **${fmtMoney(l.amount, sym)}** إلى «${l.name}»`),
      `• الباقي (**${fmtMoney(split.gross - split.totalSavedNow, sym)}**) لمصاريفك اليومية بأمان.`
    ];

    return makeReply({
      text: lines.join('\n'),
      metrics: [
        { label: 'تحويش شهري', value: fmtMoney(plan.totalSavingMonthly, sym), tone: 'good' },
        { label: 'تحويش سنوي', value: fmtMoney(plan.totalSavingYearly, sym), tone: 'good' },
        { label: 'نسبة التحويش', value: `${plan.totalSavingPct}%`, tone: 'info' }
      ],
      actions: [{ id: uid('act'), type: 'open_tab', label: 'فتح شاشة الخطة الذكية الكاملة ←', tab: 'analytics' }],
      followUpTopic: 'ask_goal',
      followUpQuestion: 'تحب تجرّب تقسيم مبلغ لستة معين (زي «قسّم لستة 5000») أو نزوّد نسبة التحويش؟',
      quickReplies: ['قسّم لستة 5000', 'حلل مصاريفي بالكامل', 'باقي معايا كام؟']
    });
  }

  // ------------------------------------------------------------------
  // 8) FULL FINANCIAL HEALTH AUDIT & LEAK FINDER
  // ------------------------------------------------------------------
  if (/(?:حلل|تحليل|فحص|تقييم|ملخص|تسريب|فين\s+فلوسي|وضعي\s+المالي|شوف\s+مصاريفي|نصيح|رايك|رأيك|تقرير)/.test(norm)) {
    const top3 = month.categoryBreakdown.slice(0, 3);
    const topOpp = (plan.opportunities || [])[0];
    const lines = [
      `📊 **التحليل المالي الشامل — ${month.curRange.label}** (التقييم: **${health.score}/100 — ${health.label}**):`,
      `1) **السيولة:** دخلك المحصّل **${fmtMoney(cur.incomeCollected, sym)}** مقابل مصروف كاش **${fmtMoney(cur.expenseCash, sym)}** ← متبقي **${fmtMoney(cur.netCash, sym)}** (نسبة فائض **${cur.savingsRate}%**).`,
      top3.length ? `2) **أكبر 3 بنود صرف:** ${top3.map((c) => `**${c.name}** (${fmtMoney(c.amount, sym)} — ${c.share}%)`).join(' • ')}.` : '',
      `3) **الدليفري والبنزين والشغل:** دليفري البيت **${fmtMoney(ctx.homeDelAmt, sym)}** (${ctx.homeDelShare}%) | البنزين **${fmtMoney(ctx.fuelAmt, sym)}** | مصاريف الشغل **${fmtMoney(ctx.workAmt, sym)}**.`,
      totalCreditAll > 0 ? `4) **تنبيه الكريديت:** عليك **${fmtMoney(totalCreditAll, sym)}** مؤجل — يفضّل حجز جزء ثابت من كل لستة لحد ما يتصفّر قبل الفوائد.` : '4) **الكريديت:** ممتاز، مفيش رصيد مؤجل ضاغط عليك.',
      topOpp ? `5) **أقوى فرصة توفير حالياً:** ${topOpp.title} — توفّرلك ≈ **${fmtMoney(topOpp.monthlySaving, sym)}/شهر**.` : ''
    ].filter(Boolean);

    const airMissing = (outlook.missingSalaries || []).find((s) => /الجوي|air/i.test(s.source || s.hospital || ''));
    return makeReply({
      text: lines.join('\n'),
      metrics: [
        { label: 'التقييم', value: `${health.score}/100`, tone: health.score >= 66 ? 'good' : 'warn' },
        { label: 'فائض الكاش', value: fmtMoney(cur.netCash, sym), tone: cur.netCash >= 0 ? 'good' : 'bad' },
        { label: 'دليفري البيت', value: `${ctx.homeDelShare}%`, tone: ctx.homeDelShare >= 15 ? 'warn' : 'good' }
      ],
      followUpTopic: airMissing ? 'ask_air_salary' : 'ask_delivery_cap',
      followUpMeta: airMissing
        ? { salaryId: airMissing.id, source: airMissing.source }
        : { suggestedCap: Math.max(1000, Math.round((ctx.homeDelAmt * 0.75) / 100) * 100) },
      followUpQuestion: airMissing
        ? `عشان التحليل ده يبقى أدق 100%: تقولي مرتب **${airMissing.source}** كام تقريباً؟`
        : 'تحب نعمل سقف شهري لبند «أكل دليفري في البيت» ولا نشوف خطة التحويش؟',
      quickReplies: ['خطة التحويش', 'قارن الدليفري بمصاريف الشغل', 'قارن بالشهر اللي فات', 'ملخص مصادر الدخل']
    });
  }

  // ------------------------------------------------------------------
  // 9) DIRECT TRANSACTION LOGGING FROM CHAT (e.g. "سجل 250 بنزين" / "المشاريع اليومية 3000")
  // ------------------------------------------------------------------
  const looksLikeTxCommand = /^(?:سجل|ضيف|اضف|دفعت|صرفت|جبت|اشتريت|قبضت|استلمت|حولت|جالي|نزلي|اتحولي|فولت|سددت)/.test(norm)
    || (!isQuestion && amount > 0 && raw.split(/\s+/).length >= 2);
  if (looksLikeTxCommand && amount > 0) {
    const cleanedInput = raw.replace(/^(?:سجّل|سجل|ضيف|أضف|اضف|حط|اكتب)\s+(?:لي|عندك)?\s*/i, '').trim();
    const parsed = parseNaturalText(cleanedInput, {
      refDate,
      expenseCategories: state.expenseCategories || DEFAULT_EXPENSE_CATEGORIES,
      incomeCategories: state.incomeCategories || DEFAULT_INCOME_CATEGORIES,
      hospitals: state.hospitals || [],
      learnedKeywords: state.learnedKeywords || {}
    });
    if (parsed.length > 0) {
      const summaryLines = parsed.map((t) => {
        const catName = t.type === 'income'
          ? (DEFAULT_INCOME_CATEGORIES.find((c) => c.id === t.category)?.name || 'دخل')
          : (SHEET_CATEGORY_ID_TO_NAME[t.category] || t.category);
        const hospPart = t.hospital ? ` — ${t.hospital}` : '';
        return `• ${t.type === 'income' ? '🟢 دخل' : '🔴 مصروف'}: **${t.description}** | **${fmtMoney(t.amount, sym)}** | فئة «${catName}»${hospPart}`;
      });
      return makeReply({
        text: [`فهمت العملية ورتبتها في مكانها الصحيح:`, ...summaryLines, `اضغط تأكيد عشان أسجّلها في حساباتك فوراً:`].join('\n'),
        metrics: parsed.slice(0, 2).map((t) => ({
          label: t.type === 'income' ? 'دخل جديد' : (SHEET_CATEGORY_ID_TO_NAME[t.category] || 'مصروف'),
          value: fmtMoney(t.amount, sym),
          tone: t.type === 'income' ? 'good' : 'info'
        })),
        actions: [
          {
            id: uid('act'),
            type: 'add_tx',
            label: parsed.length === 1 ? `✓ تأكيد وتسجيل (${fmtMoney(parsed[0].amount, sym)})` : `✓ تأكيد وتسجيل ${parsed.length} عمليات`,
            transactions: parsed
          }
        ],
        followUpTopic: 'general',
        followUpQuestion: 'في أي عملية تانية تحب تسجلها، ولا تحب نشوف المتاح بعد التسجيل؟',
        quickReplies: ['باقي معايا كام؟', 'حلل مصاريفي بالكامل']
      });
    }
  }

  // ------------------------------------------------------------------
  // 10) FRIENDLY GREETING / GENERAL FALLBACK (WITH HELPFUL PULSE + QUESTION)
  // ------------------------------------------------------------------
  const isGreeting = /^(?:اهلا|أهلا|ازيك|إزيك|سلام|صباح|مساء|هاي|hello|hi|مساعد[ةه]|ساعدني)/.test(norm);
  const hasCloudKey = state?.settings?.aiProvider !== 'local' && Boolean((state?.settings?.aiApiKey || '').trim());

  if (isGreeting) {
    return makeReply({
      text: [
        `أهلاً بك يا دكتور! المتاح معاك كاش دلوقتي **${fmtMoney(cur.netCash, sym)}**، وتقييمك المالي للشهر **${health.score}/100**.`,
        `تقدر تسألني عن أي بند، تختبر قرار شراء («أقدر أشتري بـ 5000؟»)، تطلب خطة تحويش، أو تكتبلي عملية أسجلها لك فوراً.`
      ].join('\n'),
      metrics: [
        { label: 'المتاح كاش', value: fmtMoney(cur.netCash, sym), tone: cur.netCash >= 0 ? 'good' : 'bad' },
        { label: 'التقييم', value: `${health.score}/100`, tone: health.score >= 66 ? 'good' : 'warn' }
      ],
      followUpTopic: 'general',
      followUpQuestion: 'تحب نبدأ بإيه النهارده؟',
      quickReplies: ['حلل مصاريفي بالكامل', 'باقي معايا كام؟', 'خطة التحويش', 'ملخص مصادر الدخل']
    });
  }

  return makeReply({
    text: [
      `أرقامك السريعة دلوقتي في **${month.curRange.label}**: دخل **${fmtMoney(cur.incomeCollected, sym)}** | مصروف كاش **${fmtMoney(cur.expenseCash, sym)}** | متاح **${fmtMoney(cur.netCash, sym)}**.`,
      hasCloudKey
        ? 'تقدر تسألني بصيغة أوضح عن بند معين أو قرار شراء أو خطة تحويش.'
        : '💡 أنا شغّال حالياً على **العقل المحلي الأوفلاين** (سريع جداً في الأرقام والبنود والخطط). لو عايز إجابات حرة ومناقشة عميقة لأي سؤال مفتوح، فعّل **Google Gemini المجاني** من زر ⚙️ فوق!'
    ].join('\n'),
    metrics: [
      { label: 'المتاح كاش', value: fmtMoney(cur.netCash, sym), tone: cur.netCash >= 0 ? 'good' : 'bad' },
      { label: 'الآمن يومياً', value: `${fmtNum(plan.safeDaily.safePerDayCash)} ${sym}`, tone: 'info' }
    ],
    followUpTopic: 'general',
    followUpQuestion: 'هل قصدك تسأل عن بند صرف معين، ولا قرار شراء، ولا خطة التحويش؟',
    quickReplies: ['حلل مصاريفي بالكامل', 'أقدر أشتري بـ 3000؟', 'خطة التحويش', 'قارن الدليفري بمصاريف الشغل']
  });
}

/** Sanitize cloud LLM actions so external output can never corrupt app state */
function sanitizeCloudActions(rawActions, state, refDate) {
  if (!Array.isArray(rawActions)) return [];
  const validExpIds = new Set((state.expenseCategories || DEFAULT_EXPENSE_CATEGORIES).map((c) => c.id));
  const validIncIds = new Set((state.incomeCategories || DEFAULT_INCOME_CATEGORIES).map((c) => c.id));
  const validPmIds = new Set(PAYMENT_METHODS.map((p) => p.id));
  const today = toIsoDate(refDate);
  const sym = state?.settings?.currencySymbol || 'ج.م';
  const out = [];

  for (const a of rawActions.slice(0, 3)) {
    if (!a || typeof a !== 'object') continue;
    if (a.type === 'set_salary' && Number(a.amount) > 0) {
      const amt = r2(a.amount);
      const salId = String(a.salaryId || 'sal_air');
      const cfg = (state.monthlySalaries || []).find((s) => s.id === salId);
      const src = cfg?.source || String(a.source || 'عقد شهري ثابت').slice(0, 48);
      out.push({
        id: uid('act'),
        type: 'set_salary',
        salaryId: salId,
        source: src,
        amount: amt,
        label: `✓ حفظ مرتب ${src} (${fmtMoney(amt, sym)})`
      });
    } else if (a.type === 'set_budget' && validExpIds.has(a.categoryId) && Number(a.amount) > 0) {
      const amt = r2(a.amount);
      const catName = SHEET_CATEGORY_ID_TO_NAME[a.categoryId] || a.categoryId;
      out.push({
        id: uid('act'),
        type: 'set_budget',
        categoryId: a.categoryId,
        categoryName: catName,
        amount: amt,
        label: `✓ تحديد سقف «${catName}» (${fmtMoney(amt, sym)})`
      });
    } else if (a.type === 'recategorize' && a.term && validExpIds.has(a.toCategoryId)) {
      const term = String(a.term).slice(0, 40);
      const hits = findTxsForTerm(term, state.transactions, validExpIds.has(a.fromCategoryId) ? a.fromCategoryId : '').filter((t) => t.category !== a.toCategoryId);
      if (!hits.length) continue;
      const toName = (state.expenseCategories || []).find((c) => c.id === a.toCategoryId)?.name || a.toCategoryId;
      out.push({
        id: uid('act'),
        type: 'recategorize',
        term,
        toCategoryId: a.toCategoryId,
        toCategoryName: toName,
        txIds: hits.map((t) => t.id),
        label: `✓ نقل ${hits.length} عملية («${term}») إلى «${toName}»`
      });
    } else if (a.type === 'rename_category' && validExpIds.has(a.categoryId) && String(a.newName || '').trim().length >= 2) {
      const newName = String(a.newName).trim().slice(0, 40);
      out.push({ id: uid('act'), type: 'rename_category', categoryId: a.categoryId, newName, label: `✓ تغيير اسم البند إلى «${newName}»` });
    } else if (a.type === 'create_category' && String(a.name || '').trim().length >= 2) {
      const name = String(a.name).trim().slice(0, 40);
      if (!(state.expenseCategories || []).some((c) => c.name === name)) {
        out.push({ id: uid('act'), type: 'create_category', name, label: `✓ إنشاء بند «${name}»` });
      }
    } else if (a.type === 'add_installment' && Number(a.monthlyAmount) > 0) {
      const amt = r2(a.monthlyAmount);
      const name = String(a.name || 'قسط كريديت شهري').trim().slice(0, 48);
      const tenorMonths = Math.max(0, Math.round(Number(a.tenorMonths) || 0));
      const startDate = /^\d{4}-\d{2}-\d{2}$/.test(a.startDate || '') ? a.startDate : '';
      const cardLast4 = String(a.cardLast4 || '').replace(/\D/g, '').slice(-4);
      const dueDay = Math.min(28, Math.max(1, Math.round(Number(a.dueDay) || 25)));
      out.push({
        id: uid('act'),
        type: 'add_installment',
        name,
        monthlyAmount: amt,
        tenorMonths,
        startDate,
        cardLast4,
        dueDay,
        label: `✓ إضافة قسط (${name} — ${fmtMoney(amt, sym)})`
      });
    } else if (a.type === 'mark_installment_paid' && (a.installmentId || a.name)) {
      const inst = (state.creditInstallments || []).find((x) =>
        (a.installmentId && x.id === a.installmentId)
        || (a.name && normalizeArabic(x.name || '').includes(normalizeArabic(String(a.name))))
      );
      if (inst) {
        out.push({
          id: uid('act'),
          type: 'mark_installment_paid',
          installmentId: inst.id,
          name: inst.name,
          label: `✓ تأكيد سداد قسط «${inst.name}» للشهر ده`
        });
      }
    } else if (a.type === 'delete_installment' && (a.installmentId || a.name)) {
      const inst = (state.creditInstallments || []).find((x) =>
        (a.installmentId && x.id === a.installmentId)
        || (a.name && normalizeArabic(x.name || '').includes(normalizeArabic(String(a.name))))
      );
      if (inst) {
        out.push({
          id: uid('act'),
          type: 'delete_installment',
          installmentId: inst.id,
          name: inst.name,
          label: `✓ حذف قسط «${inst.name}»`
        });
      }
    } else if (a.type === 'add_recurring' && Number(a.amount) > 0 && String(a.description || '').trim()) {
      const amt = r2(a.amount);
      const desc = String(a.description).trim().slice(0, 60);
      const cat = validExpIds.has(a.category) ? a.category : 'installments';
      const dayOfMonth = Math.min(28, Math.max(1, Math.round(Number(a.dayOfMonth) || 1)));
      out.push({
        id: uid('act'),
        type: 'add_recurring',
        description: desc,
        amount: amt,
        category: cat,
        dayOfMonth,
        label: `✓ إضافة التزام شهري «${desc}» (${fmtMoney(amt, sym)})`
      });
    } else if (a.type === 'open_tab' && ['home', 'ledger', 'installments', 'analytics', 'income', 'settings'].includes(a.tab)) {
      const tabLabels = {
        home: 'فتح الرئيسية ←',
        ledger: 'فتح السجل ←',
        installments: 'فتح تبويب الأقساط ←',
        analytics: 'فتح التحليلات والخطة ←',
        income: 'فتح تبويب الشغل ←',
        settings: 'فتح الشيت والإعدادات ←'
      };
      out.push({
        id: uid('act'),
        type: 'open_tab',
        tab: a.tab,
        label: String(a.label || tabLabels[a.tab] || 'فتح التبويب ←').slice(0, 48)
      });
    } else if (a.type === 'add_tx' && a.tx && Number(a.tx.amount) > 0) {
      const t = a.tx;
      const type = t.type === 'income' ? 'income' : 'expense';
      const cat = type === 'income'
        ? (validIncIds.has(t.category) ? t.category : 'cases')
        : (validExpIds.has(t.category) ? t.category : 'basics');
      const amt = r2(t.amount);
      const desc = String(t.description || 'عملية').trim().slice(0, 80);
      let hosp = type === 'income' ? String(t.hospital || '').trim().slice(0, 50) : '';
      if (type === 'income' && cat !== 'salary' && hosp === 'عميل شهري') {
        hosp = 'مشاريع يومية';
      }
      const normalizedTx = {
        id: uid('ai'),
        date: /^\d{4}-\d{2}-\d{2}$/.test(t.date || '') ? t.date : today,
        type,
        amount: amt,
        category: cat,
        subCategory: type === 'expense' ? detectSubCategory(cat, desc) : '',
        sheetCategory: type === 'expense' ? (SHEET_CATEGORY_ID_TO_NAME[cat] || '') : '',
        allocBucket: type === 'expense' ? defaultBucketForCategory(cat, desc) : '',
        description: desc,
        paymentMethod: validPmIds.has(t.paymentMethod) ? t.paymentMethod : 'cash',
        status: type === 'income' && t.status === 'pending' ? 'pending' : 'settled',
        hospital: hosp,
        incomeFrequency: type === 'income' ? (cat === 'salary' ? 'monthly' : 'daily') : '',
        collectedDate: t.status === 'pending' ? '' : (/^\d{4}-\d{2}-\d{2}$/.test(t.date || '') ? t.date : today)
      };
      out.push({
        id: uid('act'),
        type: 'add_tx',
        transactions: [normalizedTx],
        label: `✓ تأكيد وتسجيل «${desc}» (${fmtMoney(amt, sym)})`
      });
    }
  }
  return out;
}

/**
 * Call Gemini Flash (with auto-fallback 2.5-flash -> 2.0-flash) or OpenAI with live financial context.
 */
async function callCloudAnalyst(userText, ctx, state, history, fetchImpl) {
  const settings = state.settings || {};
  const provider = settings.aiProvider;
  const apiKey = cleanApiKey(settings.aiApiKey || '');
  if (!apiKey || (provider !== 'gemini' && provider !== 'openai')) {
    throw new Error('NO_CLOUD_KEY');
  }

  const systemInstruction = `أنت «عقل ميزان» — محلل مالي شخصي ذكي ومحادث متفاعل لفريلانسر وصاحب دخل متغير.
لديك صلاحية قراءة كاملة ومباشرة لكل تبويبات التطبيق الستة عبر FINANCIAL_SNAPSHOT:
• الرئيسية (home): الرصيد المتاح، ميزانية الشهر، المصروف اليومي والشهري.
• السجل (ledger): أحدث العمليات (ledgerOverview.recentTransactions) وكل البنود (expenseCategoriesAll) بما فيها «صحة وعلاج» والبنود المخصصة.
• الأقساط (installments): كل أقساط الكريديت (creditAndInstallments.activeInstallments) وحالة سداد كل قسط للشهر ده، وجدول «مطلوب كام كل شهر» (creditAndInstallments.monthlySchedule)، وخريطة التخفيف (reliefTimeline)، بالإضافة للالتزامات الشهرية الثابتة (recurringObligations).
• التحليلات والخطة (analytics): الخطة الذكية (smartPlan) وأهداف التحويش (savingsGoals).
• الشغل (income): الرواتب الشهرية (monthlySalariesConfig)، العملاء والمشاريع، والمستحقات الآجلة (pendingReceivables).
• الشيت والإعدادات (settings): إعدادات الميزانية والذهب وحالة مزامنة جوجل شيت (settingsSummary).

قواعدك الصارمة:
1. تحدث دائماً باللهجة المصرية الراقية والمباشرة، بدون تطويل ممل (يفضل 3 إلى 6 أسطر منظمة بنقاط وأرقام واضحة).
2. اعتمد فقط على الأرقام الحقيقية الموجودة في لقطة البيانات المرفقة (FINANCIAL_SNAPSHOT) — لا تخترع أرقاماً أبداً، ولا تقل أبداً "لا أستطيع رؤية الأقساط أو الالتزامات" لأنها موجودة بالكامل أمامك.
3. التزم بفصل الدخل الثابت عن المشاريع المتغيرة، وبفصل «صحة وعلاج» عن «أساسيات ومعيشة»، و«أكل دليفري في البيت» (رفاهية) عن «مصاريف مهنية وتنقلات» (شغل) وعن «بنزين» (مستقل).
4. اجعل الحوار ثنائي الاتجاه فعلاً: أجب على المستخدم بدقة، ثم اسأله سؤال متابعة ذكي واحد (followUpQuestion) يساعده يأخذ قرار مالي أفضل.
5. إذا طلب المستخدم تسجيل عملية أو تعديل بند أو إضافة/سداد/حذف قسط أو إضافة التزام شهري أو فتح أي تبويب، أضف الإجراء المقترح داخل actions (التطبيق سيطلب تأكيده بضغطة واحدة).
6. أرجع JSON صالح فقط بهذه البنية الدقيقة بدون أي نص خارج الـ JSON:
{
  "reply": "نص التحليل والرد...",
  "followUpQuestion": "سؤال ذكي واحد للمستخدم",
  "quickReplies": ["اقتراح رد 1", "اقتراح رد 2", "اقتراح رد 3"],
  "actions": []
}
أنواع actions المسموحة فقط:
- {"type":"add_tx","tx":{"type":"expense|income","amount":250,"category":"basics|health|home_delivery|work|fuel|car_maint|installments|leisure|charity|cases|shifts|salary|clinic|bonus","description":"...","paymentMethod":"cash|instapay|wallet|card|credit|bank","hospital":""}}
- {"type":"set_salary","salaryId":"sal_air","amount":12000}
- {"type":"set_budget","categoryId":"home_delivery","amount":2500}
- {"type":"add_installment","name":"قسط الموبايل","monthlyAmount":1800,"tenorMonths":12,"startDate":"2026-12-01","cardLast4":"2019","dueDay":25}
- {"type":"mark_installment_paid","installmentId":"","name":"ALARABY"}
- {"type":"delete_installment","installmentId":"","name":"قسط ..."}
- {"type":"add_recurring","description":"إيجار الشقة","amount":6000,"category":"installments","dayOfMonth":1}
- {"type":"recategorize","term":"تحاليل","toCategoryId":"health","fromCategoryId":""}
- {"type":"rename_category","categoryId":"health","newName":"صحة وعلاج"}
- {"type":"create_category","name":"اسم البند الجديد"}
- {"type":"open_tab","tab":"home|ledger|installments|analytics|income|settings","label":"فتح تبويب الأقساط ←"}

FINANCIAL_SNAPSHOT:
${JSON.stringify(ctx.compactForLLM)}`;

  const recentTurns = (history || [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && m.text)
    .slice(-10);

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 18000) : null;

  try {
    let rawJson = '';
    let usedModel = '';

    if (provider === 'gemini') {
      const contents = [
        ...recentTurns.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.role === 'assistant' && m.followUpQuestion ? `${m.text}\nسؤال المتابعة: ${m.followUpQuestion}` : m.text }]
        })),
        { role: 'user', parts: [{ text: userText }] }
      ];

      const gRes = await callGeminiGenerate(apiKey, {
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents,
        generationConfig: {
          responseMimeType: 'application/json',
          maxOutputTokens: 1024
        }
      }, {
        configuredModel: settings.aiModel || '',
        fetchImpl,
        signal: controller?.signal
      });
      rawJson = gRes.text || '';
      usedModel = gRes.model;
      if (!rawJson) throw new Error('Empty Gemini response');
    } else {
      usedModel = (settings.aiModel || DEFAULT_OPENAI_MODEL).trim();
      const messages = [
        { role: 'system', content: systemInstruction },
        ...recentTurns.map((m) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: m.role === 'assistant' && m.followUpQuestion ? `${m.text}\n${m.followUpQuestion}` : m.text
        })),
        { role: 'user', content: userText }
      ];
      const res = await fetchImpl('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        signal: controller?.signal,
        body: JSON.stringify({
          model: usedModel,
          temperature: 0.35,
          max_tokens: 700,
          response_format: { type: 'json_object' },
          messages
        })
      });
      if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
      const data = await res.json();
      rawJson = data?.choices?.[0]?.message?.content || '';
      if (!rawJson) throw new Error('Empty OpenAI response');
    }

    const cleaned = rawJson.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      parsed = { reply: cleaned, followUpQuestion: '', quickReplies: [], actions: [] };
    }

    const replyText = String(parsed.reply || parsed.text || '').trim();
    if (!replyText) throw new Error('Blank reply text');

    return {
      id: uid('msg'),
      role: 'assistant',
      source: provider,
      model: usedModel,
      timestamp: new Date().toISOString(),
      text: replyText,
      metrics: [
        { label: 'المتاح كاش', value: fmtMoney(ctx.month.cur.netCash, ctx.sym), tone: ctx.month.cur.netCash >= 0 ? 'good' : 'bad' },
        { label: 'التقييم', value: `${ctx.health.score}/100`, tone: ctx.health.score >= 66 ? 'good' : 'warn' }
      ],
      followUpQuestion: String(parsed.followUpQuestion || '').trim(),
      followUpTopic: 'cloud',
      followUpMeta: {},
      quickReplies: Array.isArray(parsed.quickReplies)
        ? parsed.quickReplies.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 4)
        : ['حلل مصاريفي بالكامل', 'خطة التحويش', 'باقي معايا كام؟'],
      actions: sanitizeCloudActions(parsed.actions, state, ctx.todayIso ? new Date(`${ctx.todayIso}T12:00:00`) : new Date())
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

/**
 * Build a crystal-clear, mathematically verified Egyptian Arabic EPP Credit Card Installments
 * analysis reply with cash-flow relief timeline and 1-tap `import_installments` action.
 */
export function buildEppAnalysisReply(parsedEpp, ctx, state, {
  refDate = new Date(),
  source = 'local',
  model = '',
  cloudCommentary = '',
  cloudFollowUp = '',
  fallbackNotice = ''
} = {}) {
  const sym = ctx?.sym || state?.settings?.currencySymbol || 'ج.م';
  const rawItems = Array.isArray(parsedEpp?.items) ? parsedEpp.items : [];
  const cardLast4 = String(parsedEpp?.cardLast4 || rawItems.find((x) => x?.cardLast4)?.cardLast4 || '').replace(/\D/g, '').slice(-4);
  const scheduledItems = rawItems
    .map((it) => computeInstallmentSchedule({ ...it, cardLast4: it.cardLast4 || cardLast4 }, refDate))
    .filter((it) => it && it.monthlyAmount > 0);
  const port = summarizeInstallmentsPortfolio(scheduledItems, refDate);

  const cardTag = cardLast4 ? ` (كارت ****${cardLast4})` : '';
  const lines = [
    `💳 **تم قراءة شيت أقساط الكريديت${cardTag}** — **${port.ongoingCount} ${port.ongoingCount === 1 ? 'قسط نشط' : 'أقساط نشطة'}**:`,
    `• إجمالي القسط الشهري الحالي: **${fmtMoney(port.monthlyTotal, sym)}/شهر**`,
    port.remainingTotal > 0
      ? `• إجمالي المتبقي لكل الأقساط: **${fmtMoney(port.remainingTotal, sym)}**${port.longestEndLabel ? ` (آخر قسط ينتهي **${port.longestEndLabel}**)` : ''}`
      : ''
  ];

  if (port.items.length) {
    lines.push('**تفاصيل الأقساط المستخرجة:**');
    port.items.slice(0, 15).forEach((it, idx) => {
      const tenorBit = it.tenorMonths > 0 ? `${it.tenorMonths}ش` : '';
      const remBit = typeof it.remainingMonths === 'number'
        ? `متبقي ${it.remainingMonths}ش${it.endMonthLabel ? ` (${it.endMonthLabel})` : ''}`
        : '';
      const meta = [tenorBit, remBit].filter(Boolean).join(' • ');
      lines.push(`${idx + 1}. **${it.name}** — **${fmtMoney(it.monthlyAmount, sym)}/ش**${meta ? ` (${meta})` : ''}`);
    });
    if (port.items.length > 15) {
      lines.push(`... بالإضافة إلى ${port.items.length - 15} قسط إضافي.`);
    }
  }

  if (port.reliefTimeline.length) {
    lines.push('**📉 خريطة تخفيف الأقساط:**');
    for (const m of port.reliefTimeline.slice(0, 4)) {
      const ended = m.endingItems.map((e) => e.name).slice(0, 2).join(' + ') + (m.endingItems.length > 2 ? ` (+${m.endingItems.length - 2})` : '');
      lines.push(`• من **${m.label}**: ينخفض القسط بـ **${fmtMoney(m.freedMonthly, sym)}/ش** (انتهاء ${ended}) ← يصبح **${fmtMoney(m.newMonthlyTotal, sym)}/ش**`);
    }
  }

  if (cloudCommentary) {
    lines.push(`💡 **تحليل عقل ميزان:** ${cloudCommentary}`);
  }

  const existingSameCard = cardLast4 && (state?.creditInstallments || []).some((x) => String(x?.cardLast4 || '') === cardLast4);
  const actions = [];
  if (port.items.length) {
    actions.push({
      id: uid('act'),
      type: 'import_installments',
      items: port.items,
      cardLast4,
      replaceCard: false,
      label: `✓ اعتماد وحفظ ${port.items.length} أقساط في خطتك (${fmtMoney(port.monthlyTotal, sym)}/شهر)`
    });
    if (existingSameCard) {
      actions.push({
        id: uid('act'),
        type: 'import_installments',
        items: port.items,
        cardLast4,
        replaceCard: true,
        label: `🔄 تحديث جدول كارت ****${cardLast4} بالكامل`
      });
    }
  }

  const metrics = [
    { label: 'الأقساط شهرياً', value: fmtMoney(port.monthlyTotal, sym), tone: 'warn' },
    ...(port.remainingTotal > 0 ? [{ label: 'إجمالي المتبقي', value: fmtMoney(port.remainingTotal, sym), tone: 'info' }] : []),
    ...(port.reliefWithin3Months > 0 ? [{ label: 'تخفيف خلال 3 شهور', value: `+${fmtMoney(port.reliefWithin3Months, sym)}/ش`, tone: 'good' }] : [])
  ];

  const defaultFollowUp = port.reliefWithin3Months > 0
    ? `اضغط الزر فوق لحفظ الجدول في خطتك! وهل تحب نوجّه الوفر الشهري اللي هيتفك خلال 3 شهور (**${fmtMoney(port.reliefWithin3Months, sym)}/شهر**) للذهب ولا الطوارئ؟`
    : 'اضغط الزر فوق لحفظ جدول الأقساط في خطتك! وتحُب نراجع تأثير الأقساط دي على صافي الشهر؟';

  return {
    id: uid('msg'),
    role: 'assistant',
    source,
    model,
    timestamp: new Date().toISOString(),
    text: lines.filter(Boolean).join('\n'),
    metrics,
    followUpQuestion: String(cloudFollowUp || defaultFollowUp).trim(),
    followUpTopic: 'ask_plan_confirm',
    followUpMeta: { cardLast4 },
    quickReplies: ['ملخص أقساط الكريديت', 'باقي معايا كام؟', 'خطة التحويش', 'حلل مصاريفي بالكامل'],
    actions,
    ...(fallbackNotice ? { fallbackNotice } : {})
  };
}

/**
 * Unified Multimodal Cloud Call (Image / PDF attachment inside «عقل ميزان» chat).
 * Extracts full Credit Card EPP schedules OR receipts/SMS/general financial docs in ONE request!
 */
async function callCloudWithAttachment(userText, attachment, ctx, state, fetchImpl, refDate) {
  const settings = state.settings || {};
  const provider = settings.aiProvider;
  const apiKey = cleanApiKey(settings.aiApiKey || '');
  if (!apiKey || (provider !== 'gemini' && provider !== 'openai')) {
    throw new Error('NO_CLOUD_KEY');
  }

  const prompt = `أنت «عقل ميزان» — محلل مالي خبير لفريلانسر وصاحب دخل متغير.
المستخدم أرسل لك هذا المرفق (${attachment.name || 'صورة/ملف'}) مع الرسالة: "${userText || 'اقرأ وحلّل هذا الملف المالي'}".
تاريخ اليوم: ${ctx.todayIso}.

مهمتك بدقة شديدة:
1. افحص المرفق أولاً:
   - لو كان **جدول أقساط كريديت / Credit Card EPP Transactions / فاليو / سهولة / جدول أقساط بنكية**، اجعل "docType": "epp_schedule" واستخرج **كل صف بالكامل بدون أي دمج** (مثلاً لو فيه 4 صفوف باسم DUBAI PHONE - MAADI بتواريخ أو مبالغ مختلفة، استخرجهم الـ 4 كعناصر منفصلة تماماً!).
   - تواريخ البنوك المصرية مثل "10/11/2026" أو "07/02/2026" أو "12/07/2025" بصيغة DD/MM/YYYY — حوّلها دائماً لصيغة ISO "YYYY-MM-DD" (مثلاً 10/11/2026 -> "2026-11-10"، 07/02/2026 -> "2026-02-07"، 12/07/2025 -> "2025-07-12").
   - احتفظ بالكسور العشرية الدقيقة في monthlyAmount (مثلاً 291.5، 209.83، 1412.72، 1923.61) و totalAmount و tenorMonths كرقم صحيح.
   - لو كان المرفق **فاتورة أو إيصال أو رسالة بنك أو تحويل إنستاباي**، اجعل "docType": "receipt_or_sms" وأضف العمليات داخل "actions" من نوع "add_tx".
   - لو كان أي مستند مالي آخر، اجعل "docType": "other" وقدّم تحليلاً عملياً ممتازاً باللهجة المصرية.
2. أرجع JSON صالح فقط بدون أي نص خارج الـ JSON:
{
  "docType": "epp_schedule" | "receipt_or_sms" | "other",
  "cardLast4": "2019",
  "extractionDate": "2026-12-09",
  "installments": [
    { "name": "BEST BUY 2B - MADDI", "startDate": "2026-11-10", "tenorMonths": 6, "totalAmount": 1749, "monthlyAmount": 291.5 }
  ],
  "reply": "تعليق مالي مختصر وذكي باللهجة المصرية مرتبط بوضع المستخدم الحالي...",
  "followUpQuestion": "سؤال متابعة ذكي واحد للمستخدم",
  "quickReplies": ["اقتراح 1", "اقتراح 2", "اقتراح 3"],
  "actions": []
}

أنواع actions المسموحة لغير الـ EPP:
- {"type":"add_tx","tx":{"type":"expense|income","amount":250,"category":"basics|health|home_delivery|work|fuel|car_maint|installments|leisure|charity|cases|shifts|salary|clinic|bonus","description":"...","paymentMethod":"cash|instapay|wallet|card|credit|bank","hospital":""}}
- {"type":"set_salary","salaryId":"sal_air","amount":12000}
- {"type":"set_budget","categoryId":"home_delivery","amount":2500}

FINANCIAL_SNAPSHOT:
${JSON.stringify(ctx.compactForLLM)}`;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 28000) : null;

  try {
    let rawJson = '';
    let usedModel = '';

    if (provider === 'gemini') {
      const gRes = await callGeminiGenerate(apiKey, {
        contents: [{
          role: 'user',
          parts: [
            { text: prompt },
            { inline_data: { mime_type: attachment.mimeType, data: attachment.base64 } }
          ]
        }],
        generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 2048 }
      }, { configuredModel: settings.aiModel || '', fetchImpl, signal: controller?.signal });
      rawJson = gRes.text || '';
      usedModel = gRes.model;
      if (!rawJson) throw new Error('Empty Gemini Vision response');
    } else {
      if (!attachment.mimeType.startsWith('image/')) {
        throw new Error('OpenAI يدعم الصور فقط — لملفات PDF استخدم Gemini Flash');
      }
      usedModel = (settings.aiModel || DEFAULT_OPENAI_MODEL).trim();
      const res = await fetchImpl('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        signal: controller?.signal,
        body: JSON.stringify({
          model: usedModel,
          max_tokens: 1800,
          response_format: { type: 'json_object' },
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
      if (!rawJson) throw new Error('Empty OpenAI Vision response');
    }

    const cleaned = rawJson.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned);
    const extractedInst = Array.isArray(parsed?.installments)
      ? parsed.installments.filter((x) => x && Number(x.monthlyAmount) > 0)
      : [];

    if ((parsed?.docType === 'epp_schedule' || extractedInst.length >= 2 || attachment.forceEpp) && extractedInst.length > 0) {
      return buildEppAnalysisReply(
        {
          cardLast4: parsed?.cardLast4 || '',
          extractionDate: parsed?.extractionDate || '',
          items: extractedInst
        },
        ctx,
        state,
        {
          refDate,
          source: provider,
          model: usedModel,
          cloudCommentary: String(parsed?.reply || '').trim(),
          cloudFollowUp: String(parsed?.followUpQuestion || '').trim()
        }
      );
    }

    const replyText = String(parsed?.reply || parsed?.text || '').trim() || 'تم فحص المرفق بنجاح.';
    return {
      id: uid('msg'),
      role: 'assistant',
      source: provider,
      model: usedModel,
      timestamp: new Date().toISOString(),
      text: replyText,
      metrics: [
        { label: 'المتاح كاش', value: fmtMoney(ctx.month.cur.netCash, ctx.sym), tone: ctx.month.cur.netCash >= 0 ? 'good' : 'bad' },
        { label: 'التقييم', value: `${ctx.health.score}/100`, tone: ctx.health.score >= 66 ? 'good' : 'warn' }
      ],
      followUpQuestion: String(parsed?.followUpQuestion || '').trim(),
      followUpTopic: 'cloud',
      followUpMeta: {},
      quickReplies: Array.isArray(parsed?.quickReplies) && parsed.quickReplies.length
        ? parsed.quickReplies.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 4)
        : ['ملخص أقساط الكريديت', 'حلل مصاريفي بالكامل', 'باقي معايا كام؟'],
      actions: sanitizeCloudActions(parsed?.actions, state, refDate)
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

/**
 * Offline fallback for attachments (CSV/TSV direct parsing OR bundled Tesseract.js OCR for images).
 */
async function handleAttachmentOffline(attachment, ctx, state, refDate, fallbackNotice = '') {
  const sym = ctx?.sym || state?.settings?.currencySymbol || 'ج.م';
  let extractedText = String(attachment?.textContent || '').trim();

  if (!extractedText && attachment?.mimeType?.startsWith('image/')) {
    const imgSrc = attachment.ocrDataUrl || (attachment.base64 ? `data:${attachment.mimeType};base64,${attachment.base64}` : '');
    if (imgSrc) {
      const ocrRes = await runLocalOcr(imgSrc, { lang: attachment.forceEpp ? 'eng' : 'ara+eng' });
      extractedText = String(ocrRes?.text || '').trim();
    }
  }

  if (extractedText) {
    const epp = parseEppScheduleText(extractedText, refDate);
    if (epp.items.length > 0) {
      return buildEppAnalysisReply(epp, ctx, state, {
        refDate,
        source: 'local',
        fallbackNotice
      });
    }
    const txs = parseReceiptText(extractedText, {
      mode: 'auto',
      refDate,
      expenseCategories: state.expenseCategories,
      incomeCategories: state.incomeCategories,
      learnedKeywords: state.learnedKeywords,
      hospitals: state.hospitals
    });
    if (txs.length > 0) {
      const sumAmt = r2(txs.reduce((a, t) => a + (Number(t.amount) || 0), 0));
      return {
        id: uid('msg'),
        role: 'assistant',
        source: 'local',
        timestamp: new Date().toISOString(),
        text: [
          `قرأت المرفق محلياً واستخرجت **${txs.length === 1 ? 'عملية واحدة' : `${txs.length} عمليات`}** بإجمالي **${fmtMoney(sumAmt, sym)}**:`,
          ...txs.slice(0, 6).map((t) => `• ${t.type === 'income' ? '🟢 دخل' : '🔴 مصروف'}: **${t.description}** — **${fmtMoney(t.amount, sym)}**`),
          'اضغط تأكيد للتسجيل الفوري في حساباتك:'
        ].join('\n'),
        metrics: [{ label: 'إجمالي المستخرج', value: fmtMoney(sumAmt, sym), tone: 'info' }],
        followUpQuestion: 'تحب تسجّل العمليات دي الآن ولا تراجعها أولاً؟',
        followUpTopic: 'general',
        followUpMeta: {},
        quickReplies: ['باقي معايا كام؟', 'ملخص أقساط الكريديت'],
        actions: [{
          id: uid('act'),
          type: 'add_tx',
          transactions: txs,
          label: `✓ تأكيد وتسجيل ${txs.length === 1 ? 'العملية' : `${txs.length} عمليات`} (${fmtMoney(sumAmt, sym)})`
        }],
        ...(fallbackNotice ? { fallbackNotice } : {})
      };
    }
  }

  const isPdf = attachment?.mimeType === 'application/pdf';
  return {
    id: uid('msg'),
    role: 'assistant',
    source: 'local',
    timestamp: new Date().toISOString(),
    text: isPdf
      ? 'ملفات PDF تحتاج اتصالاً بـ **Google Gemini Flash** لقراءتها مباشرة. لو بدون نت، خد **سكرين شوت** للجدول وابعته كصورة أو استورده كـ CSV وهقرأه حتى أوفلاين!'
      : 'لم أتمكن من قراءة جدول أقساط أو مبالغ واضحة من الملف ده محلياً. تأكد إن الصورة واضحة أو فعّل **Google Gemini Flash** لقراءة أي جدول بنكي بأعلى دقة.',
    metrics: [],
    followUpQuestion: 'تحب تجرّب صورة أوضح للشيت أو تفتح استيراد جدول الأقساط في الخطة الذكية؟',
    followUpTopic: 'general',
    followUpMeta: {},
    quickReplies: ['ملخص أقساط الكريديت', 'باقي معايا كام؟'],
    actions: [{ id: uid('act'), type: 'open_tab', tab: 'installments', label: 'فتح تبويب الأقساط ←' }],
    ...(fallbackNotice ? { fallbackNotice } : {})
  };
}

/**
 * Hybrid Entry Point:
 * Uses Gemini Flash / OpenAI when configured & online (supporting text + Image/PDF/CSV attachments),
 * and automatically falls back to the always-on Offline Financial Analyst + local OCR/EPP parser.
 */
export async function askHybridAssistant(userText, state, history = [], {
  refDate = new Date(),
  fetchImpl = globalThis.fetch,
  attachment = null
} = {}) {
  const ctx = buildFinancialContext(state, refDate);
  const provider = state?.settings?.aiProvider || 'local';
  const hasKey = (provider === 'gemini' || provider === 'openai') && Boolean(cleanApiKey(state?.settings?.aiApiKey || ''));
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  // Multimodal / Sheet Attachment Flow (EPP Screenshots, PDFs, CSVs, Bank SMS, Receipts)
  if (attachment) {
    // 1) CSV / TSV / Text sheet -> instant deterministic parse first!
    if (attachment.textContent) {
      const epp = parseEppScheduleText(attachment.textContent, refDate);
      if (epp.items.length > 0) {
        return buildEppAnalysisReply(epp, ctx, state, { refDate, source: 'local' });
      }
      if (hasKey && !isOffline && typeof fetchImpl === 'function') {
        try {
          const combined = `${userText || 'حلّل هذا الملف المالي'}\n\nمحتوى الملف (${attachment.name || 'ملف'}):\n${attachment.textContent.slice(0, 6000)}`;
          return await callCloudAnalyst(combined, ctx, state, history, fetchImpl);
        } catch (err) {
          return handleAttachmentOffline(attachment, ctx, state, refDate, `⚡ تحليل محلي أوفلاين (${err?.message || 'خطأ شبكة'})`);
        }
      }
      return handleAttachmentOffline(attachment, ctx, state, refDate);
    }

    // 2) Image or PDF -> Cloud Vision (Gemini Flash / OpenAI) with automatic offline OCR fallback!
    if (hasKey && !isOffline && typeof fetchImpl === 'function' && attachment.base64) {
      try {
        return await callCloudWithAttachment(userText, attachment, ctx, state, fetchImpl, refDate);
      } catch (err) {
        return handleAttachmentOffline(
          attachment,
          ctx,
          state,
          refDate,
          `⚡ تم القراءة محلياً أوفلاين (تعذّر الاتصال بـ ${provider === 'gemini' ? 'Gemini' : 'OpenAI'}: ${err?.message || 'خطأ شبكة'})`
        );
      }
    }
    return handleAttachmentOffline(attachment, ctx, state, refDate);
  }

  // Standard Text Flow
  if (hasKey && !isOffline && typeof fetchImpl === 'function') {
    try {
      return await callCloudAnalyst(userText, ctx, state, history, fetchImpl);
    } catch (err) {
      const localRes = runLocalAnalyst(userText, state, history, { refDate, ctx });
      localRes.fallbackNotice = `⚡ رد محلي أوفلاين (تعذّر الاتصال بـ ${provider === 'gemini' ? 'Gemini' : 'OpenAI'}: ${err?.message || 'خطأ شبكة'})`;
      return localRes;
    }
  }

  return runLocalAnalyst(userText, state, history, { refDate, ctx });
}

/**
 * 1-tap connection tester for Gemini (supports 2026 AQ. Auth Keys & AIza keys) / OpenAI.
 */
export async function testAiConnection(settings, fetchImpl = globalThis.fetch) {
  const provider = settings?.aiProvider;
  const apiKey = cleanApiKey(settings?.aiApiKey || '');
  if (!apiKey || (provider !== 'gemini' && provider !== 'openai')) {
    return { ok: false, error: 'أدخل مفتاح API أولاً واختر Gemini أو OpenAI' };
  }
  const t0 = Date.now();
  try {
    if (provider === 'gemini') {
      const gRes = await callGeminiGenerate(apiKey, {
        contents: [{ role: 'user', parts: [{ text: 'رد بكلمة واحدة: جاهز' }] }],
        generationConfig: { maxOutputTokens: 64 }
      }, {
        configuredModel: settings.aiModel || '',
        fetchImpl
      });
      return {
        ok: true,
        provider: 'gemini',
        model: gRes.model,
        endpoint: gRes.endpoint,
        cleanedKey: apiKey,
        latencyMs: Date.now() - t0
      };
    }

    const model = (settings.aiModel || DEFAULT_OPENAI_MODEL).trim();
    const res = await fetchImpl('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, max_tokens: 12, messages: [{ role: 'user', content: 'Say OK' }] })
    });
    if (res.ok) return { ok: true, provider: 'openai', model, cleanedKey: apiKey, latencyMs: Date.now() - t0 };
    return { ok: false, error: res.status === 401 ? 'مفتاح OpenAI غير صحيح' : `فشل الاتصال (HTTP ${res.status})` };
  } catch (err) {
    return {
      ok: false,
      error: provider === 'gemini'
        ? formatGeminiErrorAr(err)
        : `تأكد من الاتصال بالإنترنت (${err?.message || 'Network error'})`
    };
  }
}
