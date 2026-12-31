/**
 * Spending pattern & anesthesiologist income analytics engine
 * supporting Weekly, Monthly, and Yearly windows with period-over-period comparison.
 */

import {
  ARABIC_MONTHS,
  ARABIC_MONTHS_SHORT,
  ARABIC_WEEKDAYS,
  ARABIC_WEEKDAYS_SHORT,
  PAYMENT_METHODS,
  baseSubCategory,
  isWorkFoodSub,
  isWorkDrinkSub,
  detectSubCategory,
  defaultBucketForCategory,
  isWorkExpenseTx,
  resolveIncomeSource,
  toIsoDate
} from './data.js';

/** Convert YYYY-MM-DD to local Date at noon (immune to DST shifts) */
export function fromIsoDate(iso) {
  const [y, m, d] = String(iso || '').split('-').map(Number);
  if (!y || !m || !d) return new Date();
  return new Date(y, m - 1, d, 12, 0, 0);
}

/** Get exact start/end Date bounds for a period ('week' | 'month' | 'year') with offset (0 = current, -1 = previous) */
export function getPeriodRange(period, offset = 0, { weekStart = 6, refDate = new Date(), activeMonthCycle = null, closedMonths = [] } = {}) {
  const base = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate(), 12, 0, 0);

  if (period === 'week') {
    const diff = (base.getDay() - weekStart + 7) % 7;
    const start = new Date(base);
    start.setDate(base.getDate() - diff + offset * 7);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);

    const sameMonth = start.getMonth() === end.getMonth();
    const label = sameMonth
      ? `${start.getDate()} – ${end.getDate()} ${ARABIC_MONTHS[start.getMonth()]}`
      : `${start.getDate()} ${ARABIC_MONTHS_SHORT[start.getMonth()]} – ${end.getDate()} ${ARABIC_MONTHS_SHORT[end.getMonth()]}`;

    return {
      period,
      start,
      end,
      startIso: toIsoDate(start),
      endIso: toIsoDate(end),
      totalDays: 7,
      label,
      shortTitle: offset === 0 ? 'هذا الأسبوع' : (offset === -1 ? 'الأسبوع الماضي' : label)
    };
  }

  if (period === 'year') {
    const yr = base.getFullYear() + offset;
    const start = new Date(yr, 0, 1, 12, 0, 0);
    const end = new Date(yr, 11, 31, 12, 0, 0);
    const isLeap = (yr % 4 === 0 && yr % 100 !== 0) || yr % 400 === 0;
    return {
      period,
      start,
      end,
      startIso: toIsoDate(start),
      endIso: toIsoDate(end),
      totalDays: isLeap ? 366 : 365,
      label: `سنة ${yr}`,
      shortTitle: offset === 0 ? `سنة ${yr}` : `${yr}`
    };
  }

  // Month: custom active billing cycle / closed months archive if configured
  if (activeMonthCycle && activeMonthCycle.startIso) {
    if (offset === 0) {
      const start = fromIsoDate(activeMonthCycle.startIso);
      const nominalEnd = new Date(start.getFullYear(), start.getMonth() + 1, start.getDate() - 1, 12, 0, 0);
      const end = base > nominalEnd ? new Date(base) : nominalEnd;
      const totalDays = Math.max(1, Math.floor((end - start) / 86400000) + 1);
      const defaultLabel = `دورة من ${start.getDate()} ${ARABIC_MONTHS_SHORT[start.getMonth()]}`;
      const label = (activeMonthCycle.label || '').trim() || defaultLabel;
      return {
        period: 'month',
        start,
        end,
        startIso: toIsoDate(start),
        endIso: toIsoDate(end),
        startedAt: activeMonthCycle.startedAt || '',
        endedAt: '',
        totalDays,
        label,
        shortTitle: 'الشهر الحالي',
        isCustomCycle: true
      };
    }
    if (offset < 0 && Array.isArray(closedMonths) && closedMonths.length > 0) {
      const closed = closedMonths[Math.abs(offset) - 1];
      if (closed && closed.startIso && closed.endIso) {
        const start = fromIsoDate(closed.startIso);
        const end = fromIsoDate(closed.endIso);
        const totalDays = Math.max(1, Math.floor((end - start) / 86400000) + 1);
        return {
          period: 'month',
          start,
          end,
          startIso: closed.startIso,
          endIso: closed.endIso,
          startedAt: closed.startedAt || '',
          endedAt: closed.closedAt || '',
          totalDays,
          label: closed.label || `${closed.startIso} – ${closed.endIso}`,
          shortTitle: offset === -1 ? 'الشهر السابق' : (closed.label || ''),
          isCustomCycle: true,
          closedRecord: closed
        };
      }
    }
  }

  // Default: calendar month
  const start = new Date(base.getFullYear(), base.getMonth() + offset, 1, 12, 0, 0);
  const end = new Date(start.getFullYear(), start.getMonth() + 1, 0, 12, 0, 0);
  const label = `${ARABIC_MONTHS[start.getMonth()]} ${start.getFullYear()}`;
  return {
    period: 'month',
    start,
    end,
    startIso: toIsoDate(start),
    endIso: toIsoDate(end),
    startedAt: '',
    endedAt: '',
    totalDays: end.getDate(),
    label,
    shortTitle: offset === 0 ? 'هذا الشهر' : (offset === -1 ? 'الشهر الماضي' : label),
    isCustomCycle: false
  };
}

/** Filter transactions inside [startIso, endIso] with optional exact ISO timestamp bounds for mid-day month closing */
export function filterByRange(transactions, startIso, endIso, { startedAt = '', endedAt = '' } = {}) {
  return transactions.filter((t) => {
    if (!t || !t.date || t.date < startIso || t.date > endIso) return false;
    if (startedAt && t.date === startIso && (t.createdAt || '') < startedAt) return false;
    if (endedAt && t.date === endIso && (t.createdAt || '') >= endedAt) return false;
    return true;
  });
}

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Compute core financial totals for a transaction slice (preserves exact piasters) */
export function summarizeTransactions(txs) {
  let expense = 0;
  let expenseCash = 0;
  let expenseCredit = 0;
  let incomeCollected = 0;
  let incomePending = 0;
  let fixedIncome = 0;
  let dailyIncome = 0;
  let totalCases = 0;
  let expenseCount = 0;
  let incomeCount = 0;

  for (const t of txs) {
    const amt = Number(t.amount) || 0;
    if (t.type === 'expense') {
      expense += amt;
      if (t.paymentMethod === 'credit') expenseCredit += amt;
      else expenseCash += amt;
      expenseCount++;
    } else if (t.type === 'income') {
      incomeCount++;
      if (t.caseCount) totalCases += Number(t.caseCount) || 0;
      if (t.status === 'pending') {
        incomePending += amt;
      } else {
        incomeCollected += amt;
        if (t.category === 'salary' || t.incomeFrequency === 'monthly') {
          fixedIncome += amt;
        } else {
          dailyIncome += amt;
        }
      }
    }
  }

  expense = r2(expense);
  expenseCash = r2(expenseCash);
  expenseCredit = r2(expenseCredit);
  incomeCollected = r2(incomeCollected);
  incomePending = r2(incomePending);
  fixedIncome = r2(fixedIncome);
  dailyIncome = r2(dailyIncome);

  const totalIncomeAll = r2(incomeCollected + incomePending);
  const net = r2(incomeCollected - expense);
  const netCash = r2(incomeCollected - expenseCash);
  const savingsRate = incomeCollected > 0 ? Math.round((netCash / incomeCollected) * 100) : 0;
  const salaryCoverage = expenseCash > 0 ? Math.round((fixedIncome / expenseCash) * 100) : (fixedIncome > 0 ? 100 : 0);

  return {
    expense,
    expenseCash,
    expenseCredit,
    incomeCollected,
    incomePending,
    totalIncomeAll,
    fixedIncome,
    dailyIncome,
    net,
    netCash,
    savingsRate,
    salaryCoverage,
    totalCases,
    expenseCount,
    incomeCount,
    totalCount: txs.length
  };
}

/** Build full period analytics payload */
export function computeAnalytics(state, period, offset = 0, refDate = new Date()) {
  const weekStart = state.settings.weekStart ?? 6;
  const cycleOpts = {
    weekStart,
    refDate,
    activeMonthCycle: state.settings?.activeMonthCycle || null,
    closedMonths: state.closedMonths || []
  };
  const curRange = getPeriodRange(period, offset, cycleOpts);
  const prevRange = getPeriodRange(period, offset - 1, cycleOpts);

  const curTxs = filterByRange(state.transactions, curRange.startIso, curRange.endIso, {
    startedAt: curRange.startedAt,
    endedAt: curRange.endedAt
  });
  const prevTxs = filterByRange(state.transactions, prevRange.startIso, prevRange.endIso, {
    startedAt: prevRange.startedAt,
    endedAt: prevRange.endedAt
  });

  const cur = summarizeTransactions(curTxs);
  const prev = summarizeTransactions(prevTxs);

  // Elapsed days for run-rate forecasting
  const today = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate(), 12, 0, 0);
  let elapsedDays = curRange.totalDays;
  if (today >= curRange.start && today <= curRange.end) {
    elapsedDays = Math.max(1, Math.floor((today - curRange.start) / 86400000) + 1);
  } else if (today < curRange.start) {
    elapsedDays = 1;
  }

  const pctChange = (now, before) => {
    if (before <= 0) return now > 0 ? 100 : 0;
    return Math.round(((now - before) / before) * 100);
  };

  const expenseDeltaPct = pctChange(cur.expense, prev.expense);
  const incomeDeltaPct = pctChange(cur.incomeCollected, prev.incomeCollected);

  // Category breakdown (expenses)
  const expCatMap = new Map(state.expenseCategories.map((c) => [c.id, c]));
  const catTotals = new Map();
  const prevCatTotals = new Map();
  let fixedExpense = 0;
  let variableExpense = 0;

  for (const t of curTxs) {
    if (t.type !== 'expense') continue;
    const amt = Number(t.amount) || 0;
    const prevEntry = catTotals.get(t.category) || { amount: 0, count: 0, subs: new Map() };
    prevEntry.amount += amt;
    prevEntry.count += 1;
    const subName = baseSubCategory(t.subCategory || detectSubCategory(t.category, t.description || ''));
    if (subName) {
      const se = prevEntry.subs.get(subName) || { amount: 0, count: 0 };
      se.amount += amt;
      se.count += 1;
      prevEntry.subs.set(subName, se);
    }
    catTotals.set(t.category, prevEntry);

    const meta = expCatMap.get(t.category);
    const isFixedRow = Boolean(meta?.fixed || t.installmentId || subName === 'فواتير واتصالات' || subName === 'أقساط والتزامات شهرية');
    if (isFixedRow) fixedExpense += amt;
    else variableExpense += amt;
  }

  const dailyAvgExpense = elapsedDays > 0 ? cur.expense / elapsedDays : 0;
  // For monthly period, don't multiply once-a-month fixed bills (rent/utilities) by remaining days
  const projectedExpense = offset !== 0
    ? Math.round(cur.expense)
    : (period === 'month'
      ? Math.round(fixedExpense + (variableExpense / elapsedDays) * curRange.totalDays)
      : Math.round(dailyAvgExpense * curRange.totalDays));

  for (const t of prevTxs) {
    if (t.type !== 'expense') continue;
    prevCatTotals.set(t.category, (prevCatTotals.get(t.category) || 0) + (Number(t.amount) || 0));
  }

  const categoryBreakdown = [...catTotals.entries()]
    .map(([id, info]) => {
      const meta = expCatMap.get(id) || { id, name: id, color: '#6E7F7C', icon: 'cat_other', fixed: false };
      const prevAmt = prevCatTotals.get(id) || 0;
      const budget = period === 'month' ? (state.settings.categoryBudgets?.[id] || 0) : 0;
      const subBreakdown = [...info.subs.entries()]
        .map(([name, se]) => ({ name, amount: r2(se.amount), count: se.count }))
        .sort((a, b) => b.amount - a.amount);
      return {
        id,
        name: meta.name,
        color: meta.color,
        icon: meta.icon,
        fixed: Boolean(meta.fixed),
        defaultBucket: meta.defaultBucket || defaultBucketForCategory(id, ''),
        amount: r2(info.amount),
        count: info.count,
        share: cur.expense > 0 ? Math.round((info.amount / cur.expense) * 1000) / 10 : 0,
        prevAmount: r2(prevAmt),
        delta: r2(info.amount - prevAmt),
        deltaPct: pctChange(info.amount, prevAmt),
        budget,
        subBreakdown
      };
    })
    .sort((a, b) => b.amount - a.amount);

  // Income category breakdown
  const incCatMap = new Map(state.incomeCategories.map((c) => [c.id, c]));
  const incTotals = new Map();
  for (const t of curTxs) {
    if (t.type !== 'income') continue;
    const e = incTotals.get(t.category) || { collected: 0, pending: 0, count: 0, cases: 0 };
    if (t.status === 'pending') e.pending += Number(t.amount) || 0;
    else e.collected += Number(t.amount) || 0;
    e.count++;
    e.cases += Number(t.caseCount) || 0;
    incTotals.set(t.category, e);
  }
  const incomeBreakdown = [...incTotals.entries()]
    .map(([id, info]) => {
      const meta = incCatMap.get(id) || { id, name: id, color: '#0D6E6E', icon: 'cat_bonus' };
      const total = info.collected + info.pending;
      return {
        id,
        name: meta.name,
        color: meta.color,
        icon: meta.icon,
        collected: Math.round(info.collected),
        pending: Math.round(info.pending),
        total: Math.round(total),
        count: info.count,
        cases: info.cases,
        share: cur.totalIncomeAll > 0 ? Math.round((total / cur.totalIncomeAll) * 100) : 0
      };
    })
    .sort((a, b) => b.total - a.total);

  // Cashflow Trend Series
  const series = [];
  if (period === 'week') {
    for (let i = 0; i < 7; i++) {
      const dt = new Date(curRange.start);
      dt.setDate(curRange.start.getDate() + i);
      const iso = toIsoDate(dt);
      const dayTxs = curTxs.filter((t) => t.date === iso);
      const s = summarizeTransactions(dayTxs);
      series.push({
        label: ARABIC_WEEKDAYS_SHORT[dt.getDay()],
        fullLabel: `${ARABIC_WEEKDAYS[dt.getDay()]} ${dt.getDate()}/${dt.getMonth() + 1}`,
        expense: Math.round(s.expense),
        income: Math.round(s.incomeCollected),
        pending: Math.round(s.incomePending),
        net: Math.round(s.net)
      });
    }
  } else if (period === 'month') {
    // 5 weekly buckets inside the month
    const maxD = curRange.totalDays;
    const buckets = [
      [1, 7, 'أسبوع 1'],
      [8, 14, 'أسبوع 2'],
      [15, 21, 'أسبوع 3'],
      [22, Math.min(28, maxD), 'أسبوع 4']
    ];
    if (maxD > 28) buckets.push([29, maxD, 'أيام أخيرة']);

    let cumExp = 0;
    for (const [d1, d2, lbl] of buckets) {
      const bTxs = curTxs.filter((t) => {
        const d = Number(t.date.slice(8, 10));
        return d >= d1 && d <= d2;
      });
      const s = summarizeTransactions(bTxs);
      cumExp += s.expense;
      series.push({
        label: lbl,
        fullLabel: `${lbl} (${d1}–${d2} ${ARABIC_MONTHS_SHORT[curRange.start.getMonth()]})`,
        expense: Math.round(s.expense),
        income: Math.round(s.incomeCollected),
        pending: Math.round(s.incomePending),
        cumExpense: Math.round(cumExp),
        net: Math.round(s.net)
      });
    }
  } else {
    // Yearly: 12 months
    const yr = curRange.start.getFullYear();
    for (let m = 0; m < 12; m++) {
      const prefix = `${yr}-${String(m + 1).padStart(2, '0')}`;
      const mTxs = curTxs.filter((t) => t.date.startsWith(prefix));
      const s = summarizeTransactions(mTxs);
      series.push({
        label: ARABIC_MONTHS_SHORT[m],
        fullLabel: `${ARABIC_MONTHS[m]} ${yr}`,
        expense: Math.round(s.expense),
        income: Math.round(s.incomeCollected),
        pending: Math.round(s.incomePending),
        net: Math.round(s.net)
      });
    }
  }

  // Day-of-week spending pattern
  const wdTotals = Array.from({ length: 7 }, (_, i) => ({
    dayIdx: i,
    label: ARABIC_WEEKDAYS_SHORT[i],
    fullLabel: ARABIC_WEEKDAYS[i],
    amount: 0,
    count: 0
  }));
  for (const t of curTxs) {
    if (t.type !== 'expense') continue;
    const di = fromIsoDate(t.date).getDay();
    wdTotals[di].amount += Number(t.amount) || 0;
    wdTotals[di].count++;
  }
  // Order starting from weekStart (Saturday default)
  const weekdayPattern = [];
  for (let k = 0; k < 7; k++) {
    const item = wdTotals[(weekStart + k) % 7];
    weekdayPattern.push({ ...item, amount: Math.round(item.amount) });
  }
  const peakWeekday = [...weekdayPattern].sort((a, b) => b.amount - a.amount)[0];

  // Payment method distribution (expenses)
  const pmTotals = new Map();
  for (const t of curTxs) {
    if (t.type !== 'expense') continue;
    const pm = t.paymentMethod || 'cash';
    pmTotals.set(pm, (pmTotals.get(pm) || 0) + (Number(t.amount) || 0));
  }
  const paymentBreakdown = PAYMENT_METHODS.map((pm) => {
    const amount = Math.round(pmTotals.get(pm.id) || 0);
    return {
      id: pm.id,
      name: pm.name,
      amount,
      share: cur.expense > 0 ? Math.round((amount / cur.expense) * 100) : 0
    };
  }).filter((p) => p.amount > 0).sort((a, b) => b.amount - a.amount);

  // Small recurring expenses ("Latte factor" / النثريات <= 200)
  const smallThreshold = 200;
  const smallTxs = curTxs.filter((t) => t.type === 'expense' && Number(t.amount) <= smallThreshold);
  const smallTotal = Math.round(smallTxs.reduce((acc, t) => acc + (Number(t.amount) || 0), 0));
  const annualizedSmall = elapsedDays > 0 ? Math.round((smallTotal / elapsedDays) * 365) : 0;

  // Outliers (> mean + 1.5 * stdDev) & Top 5 expenses
  const expTxs = curTxs.filter((t) => t.type === 'expense');
  const topExpenses = [...expTxs].sort((a, b) => b.amount - a.amount).slice(0, 5);
  let outliers = [];
  if (expTxs.length >= 5) {
    const vals = expTxs.map((t) => Number(t.amount) || 0);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
    const std = Math.sqrt(variance);
    const cutoff = mean + 1.5 * std;
    outliers = expTxs
      .filter((t) => Number(t.amount) > cutoff && !expCatMap.get(t.category)?.fixed)
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 3);
  }

  // Hospital & Income source ranking (always separates monthly salaries from daily interventions/cases!)
  const hospMap = new Map();
  for (const t of curTxs) {
    if (t.type !== 'income') continue;
    const src = resolveIncomeSource(t);
    const entry = hospMap.get(src.key) || {
      key: src.key,
      name: src.label,
      kind: src.kind,
      collected: 0,
      pending: 0,
      count: 0,
      cases: 0
    };
    if (t.status === 'pending') entry.pending += Number(t.amount) || 0;
    else entry.collected += Number(t.amount) || 0;
    entry.count++;
    entry.cases += Number(t.caseCount) || 0;
    hospMap.set(src.key, entry);
  }
  const hospitalRanking = [...hospMap.values()]
    .map((h) => ({
      ...h,
      collected: Math.round(h.collected),
      pending: Math.round(h.pending),
      total: Math.round(h.collected + h.pending),
      avgEntry: h.count > 0 ? Math.round((h.collected + h.pending) / h.count) : 0
    }))
    .sort((a, b) => b.total - a.total);

  // All-time pending receivables (never miss an unpaid case from last month!)
  const allPending = state.transactions
    .filter((t) => t.type === 'income' && t.status === 'pending')
    .map((t) => {
      const daysAgo = Math.max(0, Math.floor((today - fromIsoDate(t.date)) / 86400000));
      return { ...t, daysAgo };
    })
    .sort((a, b) => b.daysAgo - a.daysAgo);
  const allPendingTotal = r2(allPending.reduce((acc, t) => acc + (Number(t.amount) || 0), 0));

  // All-time deferred credit card balance (reconciles independently from cash/bank)
  const totalCreditAll = r2(
    state.transactions
      .filter((t) => t.type === 'expense' && t.paymentMethod === 'credit')
      .reduce((acc, t) => acc + (Number(t.amount) || 0), 0)
  );

  // Anesthesiologist Income Allocation Plan (6 buckets: fuel standalone!) + Home Delivery vs Work Expenses Split
  let allocNeeds = 0;
  let allocPro = 0;
  let allocFuel = 0;
  let allocLeisure = 0;
  const wvh = {
    homeDelivery: 0, homeDeliveryCount: 0,
    homeDeliveryPure: 0, homeDeliveryPureCount: 0,
    restaurants: 0, restaurantsCount: 0,
    homeFood: 0, homeFoodCount: 0,
    workFood: 0, workFoodCount: 0,
    workCoffee: 0, workCoffeeCount: 0,
    workFuel: 0, workFuelCount: 0,
    workCarMaint: 0, workCarMaintCount: 0,
    workParking: 0, workParkingCount: 0,
    workTransport: 0, workTransportCount: 0,
    workGear: 0, workGearCount: 0,
    workOther: 0, workOtherCount: 0
  };
  for (const t of curTxs) {
    if (t.type !== 'expense') continue;
    const amt = Number(t.amount) || 0;
    const sub = baseSubCategory(t.subCategory || detectSubCategory(t.category, t.description || ''));
    const bk = t.allocBucket || defaultBucketForCategory(t.category, t.description || '');
    if (bk === 'fuel') allocFuel += amt;
    else if (bk === 'pro') allocPro += amt;
    else if (bk === 'leisure') allocLeisure += amt;
    else allocNeeds += amt;

    if (t.category === 'home_delivery') {
      wvh.homeDelivery += amt; wvh.homeDeliveryCount++;
      wvh.homeFood += amt; wvh.homeFoodCount++;
      if (sub === 'حلويات ومقرمشات') {
        wvh.restaurants += amt; wvh.restaurantsCount++;
      } else {
        wvh.homeDeliveryPure += amt; wvh.homeDeliveryPureCount++;
      }
    } else if (t.category === 'food') {
      wvh.restaurants += amt; wvh.restaurantsCount++;
      wvh.homeFood += amt; wvh.homeFoodCount++;
    } else if (t.category === 'fuel' || bk === 'fuel') {
      // Standalone fuel bucket — tracked separately, NOT added to workTotal!
      wvh.workFuel += amt; wvh.workFuelCount++;
    } else if (t.category === 'car_maint') {
      wvh.workCarMaint += amt; wvh.workCarMaintCount++;
      wvh.workTransport += amt; wvh.workTransportCount++;
    } else if (t.category === 'work') {
      if (isWorkFoodSub(sub)) { wvh.workFood += amt; wvh.workFoodCount++; }
      else if (isWorkDrinkSub(sub)) { wvh.workCoffee += amt; wvh.workCoffeeCount++; }
      else if (sub === 'مواقف وتنقلات') { wvh.workParking += amt; wvh.workParkingCount++; wvh.workTransport += amt; wvh.workTransportCount++; }
      else { wvh.workGear += amt; wvh.workGearCount++; }
    } else if (t.category === 'work_food') {
      wvh.workFood += amt; wvh.workFoodCount++;
    } else if (isWorkExpenseTx(t)) {
      if (t.category === 'coffee') { wvh.workCoffee += amt; wvh.workCoffeeCount++; }
      else if (t.category === 'transport') { wvh.workTransport += amt; wvh.workTransportCount++; }
      else { wvh.workOther += amt; wvh.workOtherCount++; }
    }
  }
  const workTotal = r2(wvh.workFood + wvh.workCoffee + wvh.workTransport + wvh.workGear + wvh.workOther);
  const workCount = wvh.workFoodCount + wvh.workCoffeeCount + wvh.workTransportCount + wvh.workGearCount + wvh.workOtherCount;
  const fuelTotal = r2(wvh.workFuel);
  const homeDelivAmt = r2(wvh.homeDelivery);
  const homeDelivPureAmt = r2(wvh.homeDeliveryPure);
  const restaurantsAmt = r2(wvh.restaurants);
  const homeFoodAmt = r2(wvh.homeFood);
  const workFoodAmt = r2(wvh.workFood);
  const foodCombined = r2(homeFoodAmt + workFoodAmt);
  const workVsHome = {
    homeDelivery: homeDelivAmt,
    homeDeliveryCount: wvh.homeDeliveryCount,
    homeDeliveryPure: homeDelivPureAmt,
    homeDeliveryPureCount: wvh.homeDeliveryPureCount,
    restaurants: restaurantsAmt,
    restaurantsCount: wvh.restaurantsCount,
    homeFood: homeFoodAmt,
    homeFoodCount: wvh.homeFoodCount,
    workFood: workFoodAmt,
    workFoodCount: wvh.workFoodCount,
    workCoffee: r2(wvh.workCoffee),
    workCoffeeCount: wvh.workCoffeeCount,
    workFuel: fuelTotal,
    workFuelCount: wvh.workFuelCount,
    fuelTotal,
    fuelCount: wvh.workFuelCount,
    fuelShareOfExpense: cur.expense > 0 ? Math.round((fuelTotal / cur.expense) * 100) : 0,
    workCarMaint: r2(wvh.workCarMaint),
    workCarMaintCount: wvh.workCarMaintCount,
    workParking: r2(wvh.workParking),
    workParkingCount: wvh.workParkingCount,
    workTransport: r2(wvh.workTransport),
    workTransportCount: wvh.workTransportCount,
    workGear: r2(wvh.workGear),
    workGearCount: wvh.workGearCount,
    workOther: r2(wvh.workOther),
    workOtherCount: wvh.workOtherCount,
    workTotal,
    workCount,
    foodCombined,
    homeFoodShare: foodCombined > 0 ? Math.round((homeFoodAmt / foodCombined) * 100) : 0,
    workFoodShare: foodCombined > 0 ? Math.round((workFoodAmt / foodCombined) * 100) : 0,
    workShareOfExpense: cur.expense > 0 ? Math.round((workTotal / cur.expense) * 100) : 0,
    workShareOfIncome: cur.incomeCollected > 0 ? Math.round((workTotal / cur.incomeCollected) * 100) : 0,
    netAfterWork: r2(cur.incomeCollected - workTotal),
    netAfterWorkAndFuel: r2(cur.incomeCollected - workTotal - fuelTotal)
  };
  const incBase = cur.incomeCollected;
  const allocationPlan = [
    { id: 'needs', name: 'أساسيات ومعيشة والتزامات', pct: 40, target: r2(incBase * 0.4), actual: r2(allocNeeds), color: '#2D8A68', hint: 'أساسيات ومعيشة + أقساط والتزامات + صدقات وتبرعات (بدون دليفري البيت)' },
    { id: 'emergency', name: 'صندوق الطوارئ (سيولة يومية)', pct: 20, target: r2(incBase * 0.2), actual: 0, color: '#2B6CB0', hint: 'حفظ في صندوق نقد يومي بالبنك' },
    { id: 'wealth', name: 'بناء الثروة والأصول (ذهب وصناديق)', pct: 20, target: r2(incBase * 0.2), actual: 0, color: '#C2820A', hint: 'سبائك ذهب عيار 24 / صناديق استثمار' },
    { id: 'pro', name: 'مصاريف الشغل (مهنية وصيانة)', pct: 5, target: r2(incBase * 0.05), actual: r2(allocPro), color: '#0D6E6E', hint: 'مصاريف مهنية وتنقلات (وجبات ومشروبات عمل ومواقف) + صيانة سيارة — بدون البنزين' },
    { id: 'fuel', name: 'بنزين (بند مستقل)', pct: 5, target: r2(incBase * 0.05), actual: r2(allocFuel), color: '#0284C7', hint: 'تفويل وبنزين السيارة — مفصول تماماً عن مصاريف الشغل' },
    { id: 'leisure', name: 'رفاهية ودليفري البيت', pct: 10, target: r2(incBase * 0.1), actual: r2(allocLeisure), color: '#6D597A', hint: 'أكل دليفري في البيت + مصاريف شخصية وترفيه' }
  ];

  // Automated Pattern Insights (plain-language Egyptian/Modern Arabic)
  const insights = buildInsights({
    period,
    offset,
    cur,
    prev,
    expenseDeltaPct,
    categoryBreakdown,
    peakWeekday,
    smallTxs,
    smallTotal,
    annualizedSmall,
    fixedExpense,
    variableExpense,
    projectedExpense,
    outliers,
    allPending,
    allPendingTotal,
    settings: state.settings
  });

  if (cur.expenseCredit > 0) {
    const sym = state.settings.currencySymbol || 'ج.م';
    const f2 = (v) => {
      const frac = Math.abs(v % 1) > 0.001;
      return v.toLocaleString('en-US', { minimumFractionDigits: frac ? 2 : 0, maximumFractionDigits: frac ? 2 : 0 });
    };
    insights.unshift({
      tone: 'warn',
      title: `التزام كريديت كارد مؤجل: ${f2(cur.expenseCredit)} ${sym}`,
      body: `مصروفات الكاش والبنوك الفعلية ${f2(cur.expenseCash)} ${sym} (صافي كاش متاح ${f2(cur.netCash)} ${sym})، مفصولاً عن فاتورة الكريديت.`
    });
  }

  return {
    period,
    offset,
    curRange,
    prevRange,
    cur,
    prev,
    elapsedDays,
    dailyAvgExpense: r2(dailyAvgExpense),
    projectedExpense: r2(projectedExpense),
    expenseDeltaPct,
    incomeDeltaPct,
    fixedExpense: r2(fixedExpense),
    variableExpense: r2(variableExpense),
    categoryBreakdown,
    incomeBreakdown,
    series,
    weekdayPattern,
    peakWeekday,
    paymentBreakdown,
    smallSpend: { count: smallTxs.length, total: smallTotal, annualized: annualizedSmall, threshold: smallThreshold },
    topExpenses,
    outliers,
    hospitalRanking,
    allPending,
    allPendingTotal,
    totalCreditAll,
    allocationPlan,
    workVsHome,
    insights,
    curTxs
  };
}

function buildInsights(ctx) {
  const {
    period, offset, cur, prev, expenseDeltaPct, categoryBreakdown,
    peakWeekday, smallTxs, smallTotal, annualizedSmall,
    fixedExpense, variableExpense, projectedExpense, outliers,
    allPending, allPendingTotal, settings
  } = ctx;

  const sym = settings.currencySymbol || 'ج.م';
  const fmt = (n) => `${Math.round(n).toLocaleString('en-US')} ${sym}`;
  const periodWord = period === 'week' ? 'الأسبوع' : (period === 'year' ? 'السنة' : 'الشهر');
  const prevWord = period === 'week' ? 'الأسبوع اللي فات' : (period === 'year' ? 'السنة اللي فاتت' : 'الشهر اللي فات');
  const list = [];

  if (cur.expense === 0 && cur.incomeCollected === 0) {
    list.push({
      tone: 'neutral',
      title: `لا توجد عمليات في ${periodWord}`,
      body: 'اكتب مصروفك أو حالتك اليومية في الرئيسية، أو استورد ملف Google Sheets من الإعدادات.'
    });
    return list;
  }

  // 1. Period-over-period comparison
  if (prev.expense > 0) {
    if (expenseDeltaPct <= -10) {
      list.push({
        tone: 'good',
        title: `توفير ممتاز: أقل بـ ${Math.abs(expenseDeltaPct)}%`,
        body: `مصاريفك ${periodWord} ده (${fmt(cur.expense)}) أقل من ${prevWord} (${fmt(prev.expense)}) بمقدار ${fmt(prev.expense - cur.expense)}.`
      });
    } else if (expenseDeltaPct >= 12) {
      const biggestSpike = [...categoryBreakdown].filter((c) => c.delta > 0).sort((a, b) => b.delta - a.delta)[0];
      const extra = biggestSpike ? ` وأكثر فئة زادت هي "${biggestSpike.name}" (+${fmt(biggestSpike.delta)}).` : '.';
      list.push({
        tone: 'warn',
        title: `ارتفاع الصرف بنسبة ${expenseDeltaPct}%`,
        body: `مصاريفك زادت عن ${prevWord} بمقدار ${fmt(cur.expense - prev.expense)}${extra}`
      });
    } else {
      list.push({
        tone: 'neutral',
        title: 'نمط صرف مستقر',
        body: `إجمالي مصاريفك قريب جداً من ${prevWord} (فارق ${expenseDeltaPct > 0 ? '+' : ''}${expenseDeltaPct}%).`
      });
    }
  }

  // 2. Top spending category
  if (categoryBreakdown.length > 0) {
    const top = categoryBreakdown[0];
    const second = categoryBreakdown[1];
    const combo = second ? Math.round(top.share + second.share) : Math.round(top.share);
    list.push({
      tone: top.share >= 45 ? 'warn' : 'info',
      title: `أكبر بند صرف: ${top.name} (${top.share}%)`,
      body: second
        ? `صرفت ${fmt(top.amount)} على ${top.name}، ومع "${second.name}" بيشكلوا ${combo}% من إجمالي مصاريفك.`
        : `صرفت ${fmt(top.amount)} في ${top.count} عملية.`
    });
  }

  // 3. Anesthesiologist-specific: Fixed Salary vs Daily Cases Coverage
  if (cur.expense > 0 && (cur.fixedIncome > 0 || cur.dailyIncome > 0)) {
    const cov = cur.salaryCoverage;
    if (cur.fixedIncome > 0) {
      list.push({
        tone: cov >= 65 ? 'good' : 'info',
        title: `الراتب الثابت يغطي ${Math.min(cov, 100)}% من مصاريفك`,
        body: cov >= 100
          ? `الراتب الشهري (${fmt(cur.fixedIncome)}) غطى مصاريفك بالكامل، ودخل الحالات اليومية (${fmt(cur.dailyIncome)}) متاح بالكامل للادخار والاستثمار.`
          : `الراتب الثابت (${fmt(cur.fixedIncome)}) غطى ${cov}%، وبتعتمد على دخل الحالات والنبطشيات اليومي (${fmt(cur.dailyIncome)}) في الباقي.`
      });
    }
  }

  // 4. Budget run-rate forecast (for active week/month)
  const cap = period === 'week' ? settings.weeklyBudget : (period === 'month' ? settings.monthlyBudget : 0);
  if (offset === 0 && cap > 0 && cur.expense > 0) {
    const ratio = Math.round((projectedExpense / cap) * 100);
    if (projectedExpense > cap * 1.05) {
      list.push({
        tone: 'warn',
        title: `توقع تجاوز الميزانية (${ratio}%)`,
        body: `بمعدل الصرف الحالي قد تصل إلى ${fmt(projectedExpense)} نهاية ${periodWord} مقابل ميزانية ${fmt(cap)}.`
      });
    } else {
      list.push({
        tone: 'good',
        title: `على المسار الصحيح للميزانية`,
        body: `المتوقع لنهاية ${periodWord} هو ${fmt(projectedExpense)} (ضمن الحد المحدد ${fmt(cap)}).`
      });
    }
  }

  // 5. Small recurring expenses ("Latte factor")
  if (smallTxs.length >= 3 && smallTotal > 0) {
    list.push({
      tone: 'info',
      title: `النثريات الصغيرة: ${fmt(smallTotal)} (${smallTxs.length} عمليات)`,
      body: `العمليات الأقل من ${fmt(200)} (مثل القهوة والركنة والسناكس) تعادل تقريباً ${fmt(annualizedSmall)} سنوياً بهذا المعدل.`
    });
  }

  // 6. Peak weekday
  if (peakWeekday && peakWeekday.amount > 0 && cur.expenseCount >= 4) {
    const share = cur.expense > 0 ? Math.round((peakWeekday.amount / cur.expense) * 100) : 0;
    list.push({
      tone: 'neutral',
      title: `أعلى يوم صرف: ${peakWeekday.fullLabel}`,
      body: `يمثل ${share}% من مصاريف ${periodWord} بإجمالي ${fmt(peakWeekday.amount)} (${peakWeekday.count} عملية).`
    });
  }

  // 7. Pending receivables alert
  if (allPending.length > 0) {
    const oldest = allPending[0];
    list.push({
      tone: oldest.daysAgo >= 14 ? 'warn' : 'info',
      title: `مستحقات مؤجلة: ${fmt(allPendingTotal)}`,
      body: `لديك ${allPending.length} حالة/نبطشية لم تُحصّل بعد — أقدمها في "${oldest.hospital || 'مستشفى'}" منذ ${oldest.daysAgo} يوم.`
    });
  }

  // 8. Fixed vs variable split
  if (fixedExpense > 0 && variableExpense > 0) {
    const fp = Math.round((fixedExpense / (fixedExpense + variableExpense)) * 100);
    list.push({
      tone: 'neutral',
      title: `التزامات ثابتة ${fp}% مقابل متغير ${100 - fp}%`,
      body: `الثابت (سكن/أقساط/فواتير): ${fmt(fixedExpense)} — المتغير القابل للتحكم: ${fmt(variableExpense)}.`
    });
  }

  // 9. Outliers
  if (outliers.length > 0) {
    const topO = outliers[0];
    list.push({
      tone: 'warn',
      title: `عملية أعلى من المعتاد: ${fmt(topO.amount)}`,
      body: `"${topO.description}" بتاريخ ${topO.date} أعلى بشكل ملحوظ من متوسط عملياتك اليومية.`
    });
  }

  return list;
}

/** Suggest a clean Arabic label for the new month cycle starting on refDate */
export function suggestNextMonthLabel(refDate = new Date()) {
  const d = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate(), 12, 0, 0);
  if (d.getDate() >= 20) {
    const next = new Date(d.getFullYear(), d.getMonth() + 1, 1, 12, 0, 0);
    return `${ARABIC_MONTHS[next.getMonth()]} ${next.getFullYear()}`;
  }
  return `دورة من ${d.getDate()} ${ARABIC_MONTHS[d.getMonth()]}`;
}

/**
 * Close the current month as-is and start a brand-new financial month cycle.
 * Preserves all historical transactions and archives a snapshot in state.closedMonths.
 */
export function closeCurrentMonthInState(state, { label = '', carryOver = false, carryOverAmount = null, now = new Date() } = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowIso = nowDate.toISOString();
  const todayIso = toIsoDate(nowDate);

  const snap = computeAnalytics(state, 'month', 0, nowDate);
  const prevCycle = state.settings?.activeMonthCycle ? { ...state.settings.activeMonthCycle } : null;
  const closedEndIso = todayIso < snap.curRange.startIso ? snap.curRange.startIso : todayIso;

  const carryVal = carryOver
    ? r2(Math.max(0, carryOverAmount !== null && carryOverAmount !== undefined ? Number(carryOverAmount) || 0 : snap.cur.netCash))
    : 0;

  let carryOverTx = null;
  if (carryVal > 0) {
    const carryCreatedAt = new Date(nowDate.getTime() + 1).toISOString();
    carryOverTx = {
      id: `tx_carry_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      date: todayIso,
      type: 'income',
      amount: carryVal,
      category: 'bonus',
      categoryName: 'دخل إضافي',
      description: `رصيد مرحل من ${snap.curRange.label}`,
      paymentMethod: 'cash',
      status: 'settled',
      incomeFrequency: 'variable',
      hospital: '',
      anesthesiaType: '',
      caseCount: 0,
      collectedDate: todayIso,
      rawInput: 'رصيد مرحّل عند إغلاق الشهر',
      createdAt: carryCreatedAt,
      updatedAt: carryCreatedAt
    };
    state.transactions.unshift(carryOverTx);
  }

  const closedRecord = {
    id: `mc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    label: snap.curRange.label,
    startIso: snap.curRange.startIso,
    endIso: closedEndIso,
    startedAt: prevCycle?.startedAt || '',
    closedAt: nowIso,
    wasCustomCycle: Boolean(prevCycle),
    incomeCollected: snap.cur.incomeCollected,
    expense: snap.cur.expense,
    expenseCash: snap.cur.expenseCash,
    expenseCredit: snap.cur.expenseCredit,
    netCash: snap.cur.netCash,
    net: snap.cur.net,
    txCount: snap.cur.totalCount,
    carryOverAmount: carryVal,
    carryOverTxId: carryOverTx?.id || ''
  };

  if (!Array.isArray(state.closedMonths)) state.closedMonths = [];
  state.closedMonths.unshift(closedRecord);

  const nextLabel = String(label || '').trim() || suggestNextMonthLabel(nowDate);
  const activeMonthCycle = {
    startIso: todayIso,
    startedAt: nowIso,
    label: nextLabel
  };
  state.settings.activeMonthCycle = activeMonthCycle;

  return { closedRecord, activeMonthCycle, carryOverTx };
}

/** Undo the most recent month close, restoring the previous cycle and removing its auto-created carry-over entry */
export function reopenLastClosedMonthInState(state) {
  if (!Array.isArray(state.closedMonths) || !state.closedMonths.length) return null;
  const last = state.closedMonths.shift();
  if (last.carryOverTxId && Array.isArray(state.transactions)) {
    state.transactions = state.transactions.filter((t) => t.id !== last.carryOverTxId);
  }
  if (last.wasCustomCycle) {
    state.settings.activeMonthCycle = {
      startIso: last.startIso,
      startedAt: last.startedAt || '',
      label: last.label || ''
    };
  } else {
    state.settings.activeMonthCycle = null;
  }
  return last;
}

