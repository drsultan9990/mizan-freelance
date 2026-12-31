import test from 'node:test';
import assert from 'node:assert/strict';

import { parseNaturalText, normalizeArabic } from '../www/js/parser.js';
import {
  parseDelimitedText,
  autoDetectColumns,
  mapRowsToTransactions,
  transactionsToCSV,
  parseDateCell,
  parseAmountCell
} from '../www/js/sheets.js';
import { computeAnalytics } from '../www/js/analytics.js';
import {
  DEFAULT_EXPENSE_CATEGORIES,
  DEFAULT_INCOME_CATEGORIES,
  DEFAULT_SETTINGS,
  DEFAULT_MONTHLY_SALARIES,
  resolveIncomeSource,
  isSalaryLoggedInMonth,
  buildDemoTransactions
} from '../www/js/data.js';
import { hydrateState } from '../www/js/storage.js';

const REF = new Date(2026, 11, 7, 12, 0, 0); // 2026-12-07 (Monday)
const OPTS = {
  refDate: REF,
  expenseCategories: DEFAULT_EXPENSE_CATEGORIES,
  incomeCategories: DEFAULT_INCOME_CATEGORIES,
  hospitals: ['دار الفؤاد', 'السلام الدولي', 'النيل التخصصي', 'مركز الصفا الجراحي']
};

test('parses two expenses joined with Arabic و + verb', () => {
  const res = parseNaturalText('صرفت 250 بنزين وجبت قهوة ب 80', OPTS);
  assert.equal(res.length, 2);
  assert.equal(res[0].type, 'expense');
  assert.equal(res[0].amount, 250);
  assert.equal(res[0].category, 'fuel');
  assert.equal(res[0].subCategory, 'بنزين سيارة');
  assert.equal(res[1].type, 'expense');
  assert.equal(res[1].amount, 80);
  assert.equal(res[1].category, 'work');
  assert.equal(res[1].subCategory, 'مشروبات وضيافة عمل');
});

test('does NOT split compound item phrases like خضار وفواكه', () => {
  const res = parseNaturalText('جبت خضار وفواكه ب 340 من السوق وكمان 120 عيش وجبنة انستاباي', OPTS);
  assert.equal(res.length, 2);
  assert.equal(res[0].amount, 340);
  assert.equal(res[0].category, 'basics');
  assert.equal(res[0].subCategory, 'بقالة وطعام البيت');
  assert.equal(res[1].amount, 120);
  assert.equal(res[1].paymentMethod, 'instapay');
  assert.equal(res[1].category, 'basics');
  assert.equal(res[1].subCategory, 'بقالة وطعام البيت');
});

test('propagates relative date امبارح across multiple items', () => {
  const res = parseNaturalText('امبارح دفعت 1500 كهرباء ونت 450 فودافون كاش', OPTS);
  assert.equal(res.length, 2);
  assert.equal(res[0].date, '2026-12-06');
  assert.equal(res[0].amount, 1500);
  assert.equal(res[0].category, 'basics');
  assert.equal(res[0].subCategory, 'فواتير واتصالات');
  assert.equal(res[1].date, '2026-12-06');
  assert.equal(res[1].amount, 450);
  assert.equal(res[1].paymentMethod, 'wallet');
});

test('parses Eastern Arabic digits and spoken Egyptian number words', () => {
  const r1 = parseNaturalText('ألف ونص قسط سهولة', OPTS);
  assert.equal(r1.length, 1);
  assert.equal(r1[0].amount, 1500);
  assert.equal(r1[0].category, 'installments');
  assert.equal(r1[0].subCategory, 'أقساط والتزامات شهرية');

  const r2 = parseNaturalText('ميتين ونص اوبر', OPTS);
  assert.equal(r2.length, 1);
  assert.equal(r2[0].amount, 250);
  assert.equal(r2[0].category, 'work');
  assert.equal(r2[0].subCategory, 'مواقف وتنقلات');

  const r3 = parseNaturalText('صرفت ٢٨٠ سوبرماركت', OPTS);
  assert.equal(r3.length, 1);
  assert.equal(r3[0].amount, 280);
  assert.equal(r3[0].category, 'basics');
  assert.equal(r3[0].subCategory, 'بقالة وطعام البيت');

  const r4 = parseNaturalText('حالة قيصرية 2.5k انستاباي', OPTS);
  assert.equal(r4.length, 1);
  assert.equal(r4[0].type, 'income');
  assert.equal(r4[0].amount, 2500);
  assert.equal(r4[0].paymentMethod, 'instapay');
});

test('ignores non-amount numbers: octane 95, shift 24h, case count 3, charity 57357', () => {
  const fuel = parseNaturalText('فولت بنزين 95 ب 680 فيزا', OPTS);
  assert.equal(fuel.length, 1);
  assert.equal(fuel[0].amount, 680);
  assert.equal(fuel[0].paymentMethod, 'card');
  assert.equal(fuel[0].category, 'fuel');
  assert.equal(fuel[0].subCategory, 'بنزين سيارة');

  const shift = parseNaturalText('نبطشية 24 ساعة في السلام الدولي 2800 انستاباي', OPTS);
  assert.equal(shift.length, 1);
  assert.equal(shift[0].type, 'income');
  assert.equal(shift[0].category, 'shifts');
  assert.equal(shift[0].amount, 2800);
  assert.equal(shift[0].hospital, 'السلام الدولي');

  const cases = parseNaturalText('عملت 3 حالات في دار الفؤاد ب 6000', OPTS);
  assert.equal(cases.length, 1);
  assert.equal(cases[0].type, 'income');
  assert.equal(cases[0].category, 'cases');
  assert.equal(cases[0].amount, 6000);
  assert.equal(cases[0].caseCount, 3);
  assert.equal(cases[0].hospital, 'دار الفؤاد');

  const charity = parseNaturalText('اتبرعت ل 57357 ب 200', OPTS);
  assert.equal(charity.length, 1);
  assert.equal(charity[0].type, 'expense');
  assert.equal(charity[0].amount, 200);
  assert.equal(charity[0].category, 'charity');
});

test('detects pending receivable status & unknown hospital name', () => {
  const res = parseNaturalText('حالتين نصفي مستشفى الأمل 3800 لسه متحصلوش', OPTS);
  assert.equal(res.length, 1);
  assert.equal(res[0].type, 'income');
  assert.equal(res[0].status, 'pending');
  assert.equal(res[0].amount, 3800);
  assert.equal(res[0].caseCount, 2);
  assert.equal(res[0].anesthesiaType, 'spinal');
  assert.equal(res[0].hospital, 'الأمل');
});

test('handles fixed monthly salary and mixed WhatsApp multi-line note', () => {
  const note = [
    '250 بنزين',
    '65 لاتيه',
    'قبضت المرتب 14500 تحويل بنكي',
    'غدا في المستشفى 190'
  ].join('\n');
  const res = parseNaturalText(note, OPTS);
  assert.equal(res.length, 4);
  assert.equal(res[0].type, 'expense');
  assert.equal(res[1].category, 'work');
  assert.equal(res[1].subCategory, 'مشروبات وضيافة عمل');
  assert.equal(res[2].type, 'income');
  assert.equal(res[2].category, 'salary');
  assert.equal(res[2].incomeFrequency, 'monthly');
  assert.equal(res[2].paymentMethod, 'bank');
  assert.equal(res[3].type, 'expense');
  assert.equal(res[3].category, 'work');
  assert.equal(res[3].subCategory, 'وجبات وطعام عمل');
  assert.equal(res[3].allocBucket, 'pro');
});

test('respects mixed income + expense on one line and three-item و chain', () => {
  const mixed = parseNaturalText('عملت حالة ب 2000 في دار الفؤاد وجبت قهوة ب 85', OPTS);
  assert.equal(mixed.length, 2);
  assert.equal(mixed[0].type, 'income');
  assert.equal(mixed[0].amount, 2000);
  assert.equal(mixed[1].type, 'expense');
  assert.equal(mixed[1].amount, 85);

  const chain = parseNaturalText('غدا 190 وركنة 30 وكابتشينو 75', OPTS);
  assert.equal(chain.length, 3);
  assert.deepEqual(chain.map((x) => x.amount), [190, 30, 75]);
});

test('respects user-learned keyword override', () => {
  const res = parseNaturalText('دفعت 400 في بونابرت', {
    ...OPTS,
    learnedKeywords: { [normalizeArabic('بونابرت')]: { category: 'leisure', type: 'expense' } }
  });
  assert.equal(res.length, 1);
  assert.equal(res[0].category, 'leisure');
});

test('CSV/TSV Google Sheets auto-mapping, dual columns, dates, dedup & round-trip', () => {
  const tsv = [
    'التاريخ\tالبيان\tمصروف\tدخل\tالمستشفى',
    '01/12/2026\tتفويل بنزين 95\t650 ج.م\t\t',
    '2026-12-02\tحالتين قيصرية\t\t"4,500"\tدار الفؤاد',
    '46359\tقهوة لاتيه\t٨٥\t\t'
  ].join('\n');

  const parsed = parseDelimitedText(tsv);
  assert.equal(parsed.delimiter, '\t');
  assert.equal(parsed.rows.length, 3);

  const map = autoDetectColumns(parsed.headers);
  assert.equal(map.date, 0);
  assert.equal(map.description, 1);
  assert.equal(map.expenseAmount, 2);
  assert.equal(map.incomeAmount, 3);
  assert.equal(map.hospital, 4);

  const mockState = {
    transactions: [],
    expenseCategories: DEFAULT_EXPENSE_CATEGORIES,
    incomeCategories: DEFAULT_INCOME_CATEGORIES,
    learnedKeywords: {}
  };

  const first = mapRowsToTransactions(parsed.rows, map, mockState, { skipDuplicates: true });
  assert.equal(first.imported.length, 3);
  assert.equal(first.imported[0].type, 'expense');
  assert.equal(first.imported[0].amount, 650);
  assert.equal(first.imported[0].date, '2026-12-01');
  assert.equal(first.imported[0].category, 'fuel');
  assert.equal(first.imported[1].type, 'income');
  assert.equal(first.imported[1].amount, 4500);
  assert.equal(first.imported[1].hospital, 'دار الفؤاد');
  assert.equal(first.imported[2].amount, 85);
  assert.equal(first.imported[2].category, 'work');

  // Re-importing same rows skips duplicates cleanly
  mockState.transactions.push(...first.imported);
  const second = mapRowsToTransactions(parsed.rows, map, mockState, { skipDuplicates: true });
  assert.equal(second.imported.length, 0);
  assert.equal(second.duplicates, 3);

  // CSV export includes UTF-8 BOM and parses back cleanly
  const csvOut = transactionsToCSV(first.imported, [...DEFAULT_EXPENSE_CATEGORIES, ...DEFAULT_INCOME_CATEGORIES]);
  assert.ok(csvOut.startsWith('\uFEFF'));
  const reParsed = parseDelimitedText(csvOut);
  assert.equal(reParsed.rows.length, 3);
  assert.ok(reParsed.headers.includes('التصنيف الفرعي'), 'CSV export includes التصنيف الفرعي column');

  assert.equal(parseAmountCell('(1,250.50)'), -1250.5);
  assert.equal(parseDateCell('5 ديسمبر 2026'), '2026-12-05');
});

test('analytics computes weekly, monthly, and yearly breakdowns accurately', () => {
  const demo = buildDemoTransactions(REF);
  const st = {
    transactions: demo,
    expenseCategories: DEFAULT_EXPENSE_CATEGORIES,
    incomeCategories: DEFAULT_INCOME_CATEGORIES,
    settings: { ...DEFAULT_SETTINGS }
  };

  for (const period of ['week', 'month', 'year']) {
    const a = computeAnalytics(st, period, 0, REF);
    assert.ok(a.cur.expense > 0, `${period} expense > 0`);
    assert.ok(a.cur.incomeCollected > 0, `${period} income > 0`);
    assert.ok(a.categoryBreakdown.length > 0, `${period} has categories`);
    assert.ok(a.insights.length > 0, `${period} has insights`);
    assert.equal(a.series.length, period === 'week' ? 7 : (period === 'year' ? 12 : 5));
    assert.ok(a.allPendingTotal > 0, 'demo has pending receivables');
  }
});

test('parses user real hospital aliases and separate deferred credit card', () => {
  const eye = parseNaturalText('لستة Eye See ب 3500', OPTS);
  assert.equal(eye.length, 1);
  assert.equal(eye[0].type, 'income');
  assert.equal(eye[0].category, 'cases');
  assert.equal(eye[0].hospital, 'مستشفى Eye See');
  assert.equal(eye[0].amount, 3500);

  const safa = parseNaturalText('تدخلات الصفا 3000', OPTS);
  assert.equal(safa.length, 1);
  assert.equal(safa[0].type, 'income');
  assert.equal(safa[0].hospital, 'تدخلات مستشفى الصفا');

  const cc = parseNaturalText('تحاليل المختبر 1200 كريديت', OPTS);
  assert.equal(cc.length, 1);
  assert.equal(cc[0].type, 'expense');
  assert.equal(cc[0].paymentMethod, 'credit');
  assert.equal(cc[0].category, 'health');
  assert.equal(cc[0].subCategory, 'كشوفات وتحاليل وأشعة');
});

test('reconciles all 118 real Google Sheet transactions to exact piasters', async () => {
  const { USER_SEED_TRANSACTIONS } = await import('../www/js/user-seed.js');
  assert.equal(USER_SEED_TRANSACTIONS.length, 118);
  // Exact 8 verbatim Google Sheet expense categories
  assert.deepEqual(DEFAULT_EXPENSE_CATEGORIES.map((c) => c.name), [
    'أساسيات ومعيشة',
    'صحة وعلاج',
    'أكل دليفري في البيت',
    'مصاريف مهنية وتنقلات',
    'بنزين',
    'صيانة سيارة',
    'أقساط والتزامات',
    'مصاريف شخصية وترفيه',
    'صدقات وتبرعات'
  ]);

  const st = {
    transactions: USER_SEED_TRANSACTIONS,
    expenseCategories: DEFAULT_EXPENSE_CATEGORIES,
    incomeCategories: DEFAULT_INCOME_CATEGORIES,
    settings: { ...DEFAULT_SETTINGS }
  };

  const dec = computeAnalytics(st, 'month', 0, REF);
  assert.equal(dec.cur.incomeCollected, 32305.1);
  assert.equal(dec.cur.expenseCash, 16882.55);
  assert.equal(dec.cur.expenseCredit, 8601.3);
  assert.equal(dec.cur.expense, 25483.85);
  assert.equal(dec.cur.netCash, 15422.55);
  assert.equal(dec.allocationPlan.length, 6);
  const decFuelAlloc = dec.allocationPlan.find((b) => b.id === 'fuel');
  assert.ok(decFuelAlloc);
  assert.equal(decFuelAlloc.actual, 800);

  const yr = computeAnalytics(st, 'year', 0, REF);
  assert.equal(yr.cur.incomeCollected, 63172.71);
  assert.equal(yr.cur.expense, 52135.06);
});

test('parseReceiptText extracts multiple CIB/InstaPay SMS alerts accurately without picking available balance', async () => {
  const { parseReceiptText } = await import('../www/js/receipt.js');
  const multiSms = `
CIB: Your Credit Card ****9842 was charged EGP 8,601.30 at KASHIER*ALMOKHTABAR on 05/12/2026. Available balance is EGP 41,398.70.

CIB: Debit Card **4259 spent EGP 449.08 at TSEPPAS ZAHRAA ELMAADI on 23/11/2026. Bal: EGP 15,200.00.

إنستاباي: تم تحويل مبلغ 602.25 ج.م بنجاح إلى سهولة بتاريخ 03/12/2026 مرجع 1696677199

CIB: Your account **5104 has been credited with EGP 14,800.00 salary transfer on 01/12/2026.
  `;
  const rows = parseReceiptText(multiSms, { ...OPTS, mode: 'auto' });
  assert.equal(rows.length, 4);

  assert.equal(rows[0].amount, 8601.3);
  assert.equal(rows[0].paymentMethod, 'credit');
  assert.equal(rows[0].category, 'health');
  assert.equal(rows[0].subCategory, 'كشوفات وتحاليل وأشعة');
  assert.equal(rows[0].date, '2026-12-05');

  assert.equal(rows[1].amount, 449.08);
  assert.equal(rows[1].paymentMethod, 'card');
  assert.equal(rows[1].category, 'home_delivery');
  assert.equal(rows[1].subCategory, 'حلويات ومقرمشات');
  assert.equal(rows[1].date, '2026-11-23');

  assert.equal(rows[2].amount, 602.25);
  assert.equal(rows[2].paymentMethod, 'instapay');
  assert.equal(rows[2].category, 'installments');
  assert.equal(rows[2].subCategory, 'أقساط والتزامات شهرية');

  assert.equal(rows[3].type, 'income');
  assert.equal(rows[3].amount, 14800);
  assert.equal(rows[3].category, 'salary');
});

test('parseReceiptText extracts only Grand Total in auto/total mode, and individual lines in items mode', async () => {
  const { parseReceiptText } = await import('../www/js/receipt.js');
  const receipt = `
CARREFOUR MAADI
Date: 06/12/2026 19:40
Milk 1L        45.50
Cheese 500g   180.00
Bread          35.00
SUBTOTAL      260.50
VAT 14%        36.47
GRAND TOTAL   296.97 EGP
CASH          300.00
CHANGE          3.03
Thank you!
  `;
  const single = parseReceiptText(receipt, { ...OPTS, mode: 'auto' });
  assert.equal(single.length, 1);
  assert.equal(single[0].amount, 296.97);
  assert.equal(single[0].category, 'basics');
  assert.equal(single[0].subCategory, 'بقالة وطعام البيت');
  assert.equal(single[0].date, '2026-12-06');

  const items = parseReceiptText(receipt, { ...OPTS, mode: 'items' });
  assert.equal(items.length, 3);
  assert.deepEqual(items.map((x) => x.amount), [45.5, 180, 35]);
});



test('computeSmartPlan detects continuous tracking window, separates fixed & exceptional spikes, and excludes carry-over income', async () => {
  const { createUserSheetState } = await import('../www/js/storage.js');
  const { computeSmartPlan, normalizePcts, splitIncomingPayout } = await import('../www/js/planner.js');

  const st = createUserSheetState();
  const REF = new Date(2026, 11, 8, 12, 0, 0);
  const plan = computeSmartPlan(st, {}, REF);

  // Ignores 3-day sparse Oct snippet separated by > 10 days gap
  assert.equal(plan.window.spanDays, 25);
  assert.equal(plan.window.ignoredEarlyCount, 8);
  assert.equal(plan.window.confidence, 'medium');

  // Fixed monthly obligations are NOT multiplied by 30/25
  assert.ok(plan.diagnosis.fixedMonthly > 4000 && plan.diagnosis.fixedMonthly < 4200);

  // Exceptional spikes (AlMokhtabar 8601.3, Air Hospital 4468.1, exceptional dinner 1414.27) flagged
  assert.equal(plan.diagnosis.exceptionalItems.length, 3);
  assert.ok(Math.abs(plan.diagnosis.exceptionalTotal - 14483.67) < 0.05);

  // Toggling excludeExceptional = false adds exceptionalTotal cleanly without inflating by 30/25
  const planIncl = computeSmartPlan(st, { excludeExceptional: false }, REF);
  assert.ok(Math.abs((planIncl.diagnosis.baselineMonthly - plan.diagnosis.baselineMonthly) - plan.diagnosis.exceptionalTotal) < 0.1);

  // Carry-over balance (5,355.10) is excluded from currentMonthNewIncome
  assert.equal(plan.income.currentMonthCarryOver, 5355.1);
  assert.equal(plan.income.currentMonthNewIncome, 26950);
  assert.equal(plan.income.fixedSalaryMonthly, 14800);

  // Smart, balanced, aggressive profiles always sum strictly to 100%
  for (const prof of ['smart', 'balanced', 'aggressive']) {
    const p = computeSmartPlan(st, { profile: prof }, REF);
    const sum = p.buckets.reduce((a, b) => a + b.pct, 0);
    assert.equal(sum, 100, `Profile ${prof} pct sum must be 100`);
    assert.ok(p.totalSavingPct >= 20, `Profile ${prof} should recommend >= 20% savings`);
  }

  // Category budgets protect fixed obligations inside exact sheet categories (basics, installments)
  const basicsRow = plan.categoryPlan.find((c) => c.id === 'basics');
  const instRow = plan.categoryPlan.find((c) => c.id === 'installments');
  assert.ok(basicsRow && basicsRow.recommendedMonthly >= 1888 && basicsRow.subBreakdown.length >= 5);
  assert.ok(instRow && instRow.recommendedMonthly >= 602);

  // normalizePcts always sums to exactly 100
  const norm = normalizePcts({ needs: 50, emergency: 25, wealth: 25, pro: 15, leisure: 15 });
  assert.equal(Object.values(norm).reduce((a, b) => a + b, 0), 100);

  // splitIncomingPayout accurately splits payout with & without credit priority
  const spNoCred = splitIncomingPayout(3000, plan.buckets, { prioritizeCredit: false });
  assert.equal(spNoCred.creditSlice, 0);
  assert.equal(spNoCred.lines.reduce((a, l) => a + l.amount, 0), 3000);

  const spCred = splitIncomingPayout(3000, plan.buckets, { prioritizeCredit: true, creditDue: 8601.3, creditRatio: 0.3 });
  assert.equal(spCred.creditSlice, 900);
  assert.equal(spCred.creditSlice + spCred.lines.reduce((a, l) => a + l.amount, 0), 3000);
});

test('computeSmartPlan handles empty transaction state gracefully', async () => {
  const { createInitialState } = await import('../www/js/storage.js');
  const { computeSmartPlan } = await import('../www/js/planner.js');

  const empty = createInitialState(false);
  const plan = computeSmartPlan(empty, {}, new Date(2026, 11, 8, 12, 0, 0));
  assert.equal(plan.window.confidence, 'low');
  assert.equal(plan.buckets.reduce((a, b) => a + b.pct, 0), 100);
  assert.ok(plan.categoryPlan.length > 0);
  assert.ok(plan.income.plannedMonthly >= 14800);
});

test('separates standalone home_delivery (leisure) from work meals/drinks (pro) and car categories using exact Sheet taxonomy', () => {
  const r1 = parseNaturalText('أكل دليفري في البيت 650', OPTS);
  assert.equal(r1.length, 1);
  assert.equal(r1[0].type, 'expense');
  assert.equal(r1[0].category, 'home_delivery');
  assert.equal(r1[0].subCategory, 'مطاعم ودليفري البيت');
  assert.equal(r1[0].allocBucket, 'leisure');

  const r1b = parseNaturalText('جبت دليفري بيتزا 380', OPTS);
  assert.equal(r1b.length, 1);
  assert.equal(r1b[0].category, 'home_delivery');
  assert.equal(r1b[0].allocBucket, 'leisure');

  const r1c = parseNaturalText('حلويات تسيباس 450', OPTS);
  assert.equal(r1c.length, 1);
  assert.equal(r1c[0].category, 'home_delivery');
  assert.equal(r1c[0].subCategory, 'حلويات ومقرمشات');
  assert.equal(r1c[0].allocBucket, 'leisure');

  const r2 = parseNaturalText('غدا دليفري في الشغل 250', OPTS);
  assert.equal(r2.length, 1);
  assert.equal(r2[0].type, 'expense');
  assert.equal(r2[0].category, 'work');
  assert.equal(r2[0].subCategory, 'وجبات وطعام عمل');
  assert.equal(r2[0].allocBucket, 'pro');

  // Air hospital work context routes to work
  const r2b = parseNaturalText('دليفري في الجوي 180', OPTS);
  assert.equal(r2b.length, 1);
  assert.equal(r2b[0].category, 'work');
  assert.equal(r2b[0].allocBucket, 'pro');

  // Must NOT be misclassified as shift income!
  const r3 = parseNaturalText('دليفري في الشيفت 180 وفطار في النبطشية 120', OPTS);
  assert.equal(r3.length, 2);
  assert.equal(r3[0].type, 'expense');
  assert.equal(r3[0].category, 'work');
  assert.equal(r3[0].subCategory, 'وجبات وطعام عمل');
  assert.equal(r3[0].allocBucket, 'pro');
  assert.equal(r3[1].type, 'expense');
  assert.equal(r3[1].category, 'work');
  assert.equal(r3[1].subCategory, 'وجبات وإفطار عمل');
  assert.equal(r3[1].allocBucket, 'pro');

  const r4 = parseNaturalText('قهوة في المستشفى 60', OPTS);
  assert.equal(r4.length, 1);
  assert.equal(r4[0].type, 'expense');
  assert.equal(r4[0].category, 'work');
  assert.equal(r4[0].subCategory, 'مشروبات وضيافة عمل');
  assert.equal(r4[0].allocBucket, 'pro');

  const r4b = parseNaturalText('غسيل العربية 100', OPTS);
  assert.equal(r4b.length, 1);
  assert.equal(r4b[0].category, 'car_maint');
  assert.equal(r4b[0].allocBucket, 'pro');

  const r4c = parseNaturalText('250 بنزين', OPTS);
  assert.equal(r4c.length, 1);
  assert.equal(r4c[0].type, 'expense');
  assert.equal(r4c[0].category, 'fuel');
  assert.equal(r4c[0].allocBucket, 'fuel');

  // Actual shift income with income context still classifies as income!
  const r5 = parseNaturalText('نبطشية 24 ساعة في السلام الدولي 2800 انستاباي', OPTS);
  assert.equal(r5[0].type, 'income');
  assert.equal(r5[0].category, 'shifts');
});

const r2t = (n) => Math.round(n * 100) / 100;
test('reconciles exact Sheet categories, subBreakdowns, smart planner split, and idempotent v1.5->v1.6.3 migration', async () => {
  const { createUserSheetState, migrateToSheetCategories } = await import('../www/js/storage.js');
  const { computeSmartPlan, PLAN_BUCKETS } = await import('../www/js/planner.js');

  assert.equal(PLAN_BUCKETS.length, 6);
  assert.ok(PLAN_BUCKETS.some((b) => b.id === 'fuel' && b.color === '#0284C7'));

  const st = createUserSheetState();
  const dec = computeAnalytics(st, 'month', 0, new Date(2026, 11, 7, 12, 0, 0));
  // Dec sheet exact: home_delivery = 2690 (3 rows); workFood = 275 + 130 (gs_exp_077) = 405; workCoffee = 110; car_maint = 100 => workTotal = 615 (fuel 800 standalone!)
  assert.equal(dec.workVsHome.homeDelivery, 2690);
  assert.equal(dec.workVsHome.homeDeliveryPure, 2690);
  assert.equal(dec.workVsHome.homeDeliveryCount, 3);
  assert.equal(dec.workVsHome.restaurants, 0);
  assert.equal(dec.workVsHome.workFood, 405);
  assert.equal(dec.workVsHome.workCoffee, 110);
  assert.equal(dec.workVsHome.workFuel, 800);
  assert.equal(dec.workVsHome.fuelTotal, 800);
  assert.equal(dec.workVsHome.fuelCount, 2);
  assert.equal(dec.workVsHome.workCarMaint, 100);
  assert.equal(dec.workVsHome.workTotal, 615);
  assert.equal(dec.workVsHome.netAfterWork, 31690.1);
  assert.equal(dec.workVsHome.netAfterWorkAndFuel, 30890.1);
  assert.equal(dec.cur.expense, 25483.85);
  const decBasics = dec.categoryBreakdown.find((c) => c.id === 'basics');
  assert.equal(decBasics.name, 'أساسيات ومعيشة');
  assert.equal(decBasics.amount, 6347.2);
  const decHealth = dec.categoryBreakdown.find((c) => c.id === 'health');
  assert.equal(decHealth.name, 'صحة وعلاج');
  assert.equal(r2t(decHealth.amount + decBasics.amount), 20761.6);
  assert.ok(decBasics.subBreakdown.every((x) => x.name !== 'صحة وأدوية'));

  const nov = computeAnalytics(st, 'month', -1, new Date(2026, 11, 7, 12, 0, 0));
  // Nov sheet exact: home_delivery = 5015 + 449.08 (TSEPPAS حلويات ومقرمشات) = 5464.08; workTotal = 1685 (fuel 1600 standalone!)
  assert.equal(nov.workVsHome.homeDelivery, 5464.08);
  assert.equal(nov.workVsHome.homeDeliveryPure, 5015);
  assert.equal(nov.workVsHome.homeDeliveryCount, 6);
  assert.equal(nov.workVsHome.restaurants, 449.08);
  assert.equal(nov.workVsHome.workFood, 1500);
  assert.equal(nov.workVsHome.workCoffee, 160);
  assert.equal(nov.workVsHome.workFuel, 1600);
  assert.equal(nov.workVsHome.fuelTotal, 1600);
  assert.equal(nov.workVsHome.workParking, 25);
  assert.equal(nov.workVsHome.workTotal, 1685);

  const plan = computeSmartPlan(st, {}, new Date(2026, 11, 8, 12, 0, 0));
  assert.equal(plan.buckets.length, 6);
  assert.equal(plan.buckets.reduce((a, b) => a + b.pct, 0), 100);
  assert.ok(Math.abs(plan.diagnosis.homeDeliveryPureMonthly - 9246) < 0.5);
  assert.ok(Math.abs(plan.diagnosis.restaurantsMonthly - 538.9) < 0.5);
  assert.ok(Math.abs(plan.diagnosis.homeDeliveryMonthly - 9784.9) < 0.5);
  assert.ok(Math.abs(plan.diagnosis.workFoodMonthly - 2286) < 0.5);
  assert.ok(Math.abs(plan.diagnosis.workTotalMonthly - 2760) < 0.5);
  assert.ok(Math.abs(plan.diagnosis.fuelMonthly - 2880) < 0.5);

  // Leisure bucket actual includes home_delivery (NOT inside needs!), fuel is its own bucket (NOT inside pro!)
  const leisureBucket = plan.buckets.find((b) => b.id === 'leisure');
  const needsBucket = plan.buckets.find((b) => b.id === 'needs');
  const proBucket = plan.buckets.find((b) => b.id === 'pro');
  const fuelBucket = plan.buckets.find((b) => b.id === 'fuel');
  assert.ok(leisureBucket.actualMonthlyEst >= 9900, 'home delivery must count in leisure');
  assert.ok(needsBucket.actualMonthlyEst < 28500, 'home delivery must NOT inflate needs');
  assert.ok(Math.abs(proBucket.actualMonthlyEst - 2760) < 0.5, 'pro must exclude fuel');
  assert.ok(Math.abs(fuelBucket.actualMonthlyEst - 2880) < 0.5, 'fuel bucket must hold standalone fuel');

  assert.equal(plan.categoryPlan.length, 9);
  assert.ok(plan.categoryPlan.some((c) => c.id === "health" && c.bucket === "needs"));
  assert.ok(plan.categoryPlan.some((c) => c.id === 'home_delivery' && c.bucket === 'leisure'));
  assert.ok(plan.categoryPlan.some((c) => c.id === 'work' && c.bucket === 'pro'));
  assert.ok(plan.categoryPlan.some((c) => c.id === 'fuel' && c.bucket === 'fuel'));
  assert.ok(plan.categoryPlan.some((c) => c.id === 'car_maint' && c.bucket === 'pro'));
  assert.ok(plan.categoryPlan.some((c) => c.id === 'installments' && c.bucket === 'needs'));
  assert.ok(plan.opportunities.some((o) => o.id === 'opp_home_delivery'));
  assert.ok(plan.opportunities.some((o) => o.id === 'opp_work_food'));

  // Simulate upgrading an older v1.5 state (legacy generic IDs + a custom user category)
  const oldCats = [
    { id: 'food', name: 'أكل ومطاعم', color: '#E07A5F', icon: 'cat_food' },
    { id: 'grocery', name: 'بقالة', color: '#2D8A68', icon: 'cat_grocery' },
    { id: 'transport', name: 'مواصلات', color: '#0D6E6E', icon: 'cat_transport' },
    { id: 'custom_gym', name: 'جيم ورياضة', color: '#336699', icon: 'cat_other' }
  ];
  const oldTxs = [
    { id: 't1', type: 'expense', category: 'food', description: 'غداء أثناء العمل', amount: 250 },
    { id: 't2', type: 'expense', category: 'food', description: 'أكل دليفري في البيت', amount: 600 },
    { id: 't3', type: 'expense', category: 'transport', description: 'بنزين سيارة', amount: 400 },
    { id: 't4', type: 'expense', category: 'transport', description: 'غسيل السيارة', amount: 100 },
    { id: 't5', type: 'expense', category: 'housing', description: 'قسط سهولة', amount: 602.25 },
    { id: 't6', type: 'expense', category: 'food', sheetCategory: 'أكل دليفري في البيت', subCategory: 'حلويات ومقرمشات', description: 'TSEPPAS', amount: 449.08 },
    { id: 't7', type: 'expense', category: 'custom_gym', description: 'اشتراك الجيم', amount: 900 }
  ];
  const m1 = migrateToSheetCategories(oldCats, oldTxs, {});
  assert.ok(m1.migratedCount >= 6);
  assert.equal(oldTxs[0].category, 'work');
  assert.equal(oldTxs[0].allocBucket, 'pro');
  assert.equal(oldTxs[1].category, 'home_delivery');
  assert.equal(oldTxs[1].allocBucket, 'leisure');
  assert.equal(oldTxs[2].category, 'fuel');
  assert.equal(oldTxs[2].allocBucket, 'fuel');
  assert.equal(oldTxs[3].category, 'car_maint');
  assert.equal(oldTxs[4].category, 'installments');
  assert.equal(oldTxs[5].category, 'home_delivery');
  assert.equal(oldTxs[5].subCategory, 'حلويات ومقرمشات');
  assert.equal(oldTxs[6].category, 'custom_gym');
  assert.equal(m1.expenseCategories.length, 10); // 9 sheet+health + 1 preserved custom
  assert.ok(m1.expenseCategories.some((c) => c.id === 'custom_gym'));
  assert.equal(m1.migrations.fuelBucketV1, true);

  // Re-running migration is a safe no-op
  const m2 = migrateToSheetCategories(m1.expenseCategories, oldTxs, m1.migrations);
  assert.equal(m2.migratedCount, 0);

  // Simulate upgrading a v1.6.2 state (sheetCategoriesV1: true, fuel still tagged allocBucket: 'pro')
  const v162Cats = DEFAULT_EXPENSE_CATEGORIES.map((c) => c.id === 'fuel' ? { ...c, color: '#2B6CB0', defaultBucket: 'pro' } : { ...c });
  const v162Txs = [
    { id: 'f1', type: 'expense', category: 'fuel', description: 'بنزين سيارة', amount: 400, allocBucket: 'pro' },
    { id: 'w1', type: 'expense', category: 'work', description: 'غداء أثناء العمل', amount: 250, allocBucket: 'pro' }
  ];
  const mf1 = migrateToSheetCategories(v162Cats, v162Txs, { workFoodSplitV1: true, homeDeliveryLeisureV1: true, sheetCategoriesV1: true });
  assert.equal(mf1.migratedCount, 1);
  assert.equal(v162Txs[0].allocBucket, 'fuel');
  assert.equal(v162Txs[1].allocBucket, 'pro');
  const mfFuelCat = mf1.expenseCategories.find((c) => c.id === 'fuel');
  assert.equal(mfFuelCat.defaultBucket, 'fuel');
  assert.equal(mfFuelCat.color, '#0284C7');
  const mf2 = migrateToSheetCategories(mf1.expenseCategories, v162Txs, mf1.migrations);
  assert.equal(mf2.migratedCount, 0);
});

test('multi-salary sources (Air Hospital) and monthly credit installments update fixed totals and monthOutlook without altering logged transactions', async () => {
  const { createUserSheetState } = await import('../www/js/storage.js');
  const { computeSmartPlan } = await import('../www/js/planner.js');

  const st = createUserSheetState();
  const REF_DATE = new Date(2026, 11, 8, 12, 0, 0);

  // By default Air Hospital salary is 0 (never guessed) and creditInstallments is empty
  const basePlan = computeSmartPlan(st, {}, REF_DATE);
  assert.equal(basePlan.income.fixedSalaryMonthly, 14800);
  assert.equal(basePlan.monthOutlook.pendingSalaryTotal, 0);
  assert.equal(basePlan.monthOutlook.missingSalaries.length, 1);
  assert.equal(basePlan.monthOutlook.missingSalaries[0].id, 'sal_air');
  assert.equal(basePlan.monthOutlook.pendingInstallmentsTotal, 0);
  assert.equal(basePlan.monthOutlook.projectedCashBeforeDeferred, 15422.55);

  // User enters Air Hospital salary = 12,000 (unlogged in Dec) and a 3,500 monthly credit installment
  const air = st.monthlySalaries.find((s) => s.id === 'sal_air');
  air.amount = 12000;
  st.creditInstallments.push({
    id: 'inst_1',
    name: 'قسط جهاز كريديت CIB',
    monthlyAmount: 3500,
    dueDay: 25,
    remainingMonths: 6,
    paidMonths: []
  });

  const nextPlan = computeSmartPlan(st, {}, REF_DATE);
  assert.equal(nextPlan.income.fixedSalaryMonthly, 26800);
  assert.equal(nextPlan.monthOutlook.pendingSalaryTotal, 12000);
  assert.equal(nextPlan.monthOutlook.missingSalaries.length, 0);
  assert.equal(nextPlan.monthOutlook.pendingInstallmentsTotal, 3500);
  assert.ok(Math.abs((nextPlan.diagnosis.fixedMonthly - basePlan.diagnosis.fixedMonthly) - 3500) < 0.01);
  assert.equal(nextPlan.monthOutlook.projectedCashBeforeDeferred, 23922.55);
  assert.equal(nextPlan.monthOutlook.projectedNetAfterAll, 15321.25);
  const instPlanRow = nextPlan.categoryPlan.find((c) => c.id === 'installments');
  assert.ok(instPlanRow && instPlanRow.actualMonthly >= 4100, 'unlogged credit installment adds to installments sheet category');

  // Logged December analytics remain completely untouched
  const dec = computeAnalytics(st, 'month', 0, REF_DATE);
  assert.equal(dec.cur.incomeCollected, 32305.1);
  assert.equal(dec.cur.expense, 25483.85);
  assert.equal(dec.cur.netCash, 15422.55);

  // Marking the installment paid in 2026-12 + logging tx with installmentId must NOT double-count fixedMonthly
  st.creditInstallments[0].paidMonths.push('2026-12');
  st.transactions.push({
    id: 'tx_inst_test',
    type: 'expense',
    category: 'installments',
    subCategory: 'أقساط والتزامات شهرية',
    amount: 3500,
    description: 'قسط جهاز كريديت CIB',
    date: '2026-12-08',
    paymentMethod: 'instapay',
    status: 'settled',
    installmentId: 'inst_1'
  });
  const afterPayPlan = computeSmartPlan(st, {}, REF_DATE);
  assert.equal(afterPayPlan.monthOutlook.pendingInstallmentsTotal, 0);
  assert.ok(Math.abs((afterPayPlan.diagnosis.fixedMonthly - basePlan.diagnosis.fixedMonthly) - 3500) < 0.01, 'must not double-count logged installment');
});

test('parseReceiptText extracts single InstaPay transfer confirmation without splitting on wallet/bank lines or dates, and OCR traineddata files are uncompressed', async () => {
  const { existsSync, statSync } = await import('node:fs');
  const { parseReceiptText } = await import('../www/js/receipt.js');

  // Uncompressed .traineddata files prevent Android AAPT2 from stripping .gz and breaking offline OCR with 404
  for (const code of ['ara', 'eng']) {
    const rawPath = new URL(`../www/vendor/ocr/lang/${code}.traineddata`, import.meta.url);
    const gzPath = new URL(`../www/vendor/ocr/lang/${code}.traineddata.gz`, import.meta.url);
    assert.ok(existsSync(rawPath), `${code}.traineddata must exist uncompressed`);
    assert.ok(statSync(rawPath).size > 1_000_000, `${code}.traineddata must be valid full model`);
    assert.ok(!existsSync(gzPath), `${code}.traineddata.gz should not exist so AAPT2 does not rename it`);
  }

  const instaShot = `
تمت العملية بنجاح
1,500 EGP
مبلغ التحويل
من
ahmed@instapay
CIB Bank
إلى
محمد احمد
محفظة فودافون كاش 01012345678
الرقم المرجعي
261208123456
التاريخ
08 Dec 2026 11:08 PM
مشاركة الإيصال
  `;
  const rows = parseReceiptText(instaShot, { ...OPTS, mode: 'auto' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, 'expense');
  assert.equal(rows[0].amount, 1500);
  assert.equal(rows[0].paymentMethod, 'instapay');
  assert.equal(rows[0].date, '2026-12-08');
  assert.ok(rows[0].description.includes('محمد احمد'));
});

test('handles noisy real-device InstaPay Arabic receipt (معاملة ناجحة, fuzzy date 08 Dee 2026, •••• mask) without phantom day row, and auto-applies learned @instapay income sender', async () => {
  const { parseReceiptText, extractInstaPayHandle } = await import('../www/js/receipt.js');

  const noisyInsta = `
1,500 EGP
مبلغ التحويل

من
amr.safa@instapay
•••• 1234

إلى المستفيد
محفظة فودافون كاش 01012345678

361215206247   الرقم المرجعي
08 Dee 2026 11:02PM   التاريخ
معاملة ناجحة   حالة العملية
  `;
  assert.equal(extractInstaPayHandle(noisyInsta), 'ip:amr.safa@instapay');

  const r1 = parseReceiptText(noisyInsta, { ...OPTS, mode: 'auto' });
  assert.equal(r1.length, 1, 'must NOT emit phantom 8 EGP row from 08 Dee 2026');
  assert.equal(r1[0].amount, 1500);
  assert.equal(r1[0].paymentMethod, 'instapay');
  assert.equal(r1[0].date, '2026-12-08');
  assert.equal(r1[0].senderHandle, 'ip:amr.safa@instapay');

  // Even when orange EGP text is missed by OCR
  const noCurr = noisyInsta.replace('1,500 EGP', '1,500');
  const r2 = parseReceiptText(noCurr, { ...OPTS, mode: 'auto' });
  assert.equal(r2.length, 1);
  assert.equal(r2[0].amount, 1500);

  // After user saves this sender once as دخل / تدخلات مستشفى الصفا, next screenshot auto-classifies as income!
  const learned = {
    'ip:amr.safa@instapay': {
      type: 'income',
      category: 'cases',
      hospital: 'مستشفى الصفا',
      description: 'تدخلات مستشفى الصفا'
    }
  };
  const r3 = parseReceiptText(noisyInsta, { ...OPTS, learnedKeywords: learned, mode: 'auto' });
  assert.equal(r3.length, 1);
  assert.equal(r3[0].type, 'income');
  assert.equal(r3[0].category, 'cases');
  assert.equal(r3[0].hospital, 'مستشفى الصفا');
  assert.equal(r3[0].description, 'تدخلات مستشفى الصفا');
  assert.equal(r3[0]._learnedMatch, true);

  // Multi-block split containing a real currency amount and a leaked day number (8) drops the day number
  const splitLeak = `CIB: transfer 1,500 EGP via InstaPay

InstaPay date 08 xyz`;
  const r4 = parseReceiptText(splitLeak, { ...OPTS, mode: 'auto' });
  assert.equal(r4.length, 1);
  assert.equal(r4[0].amount, 1500);
});

test('auto-categorizes Egyptian expenses reliably even with colloquial prefixes, BiDi marks, commas/newlines, multi-item و, and poisoned single-word learnedKeywords', () => {
  const poisonedLearned = {
    'غدا': { type: 'expense', category: 'home_delivery' },
    'اكل': { type: 'expense', category: 'home_delivery' },
    'طلبات': { type: 'expense', category: 'basics' },
    'سبوتيفاي': { type: 'expense', category: 'leisure' }
  };
  const opts = { ...OPTS, learnedKeywords: poisonedLearned };

  // User's exact screenshot example + colloquial variants + comma/newline/BiDi tails
  for (const phrase of [
    '200 غدا في الشغل',
    '200 غدا ف الشغل',
    '200 غدا فالشغل',
    '200 غدا، في الشغل',
    '200 غدا\nفي الشغل',
    '200 غدا\u200fفي الشغل',
    'غدا فالمستشفى 180',
    '200 طلبات في الشغل'
  ]) {
    const res = parseNaturalText(phrase, opts);
    assert.equal(res.length, 1, `Expected 1 draft for ${JSON.stringify(phrase)}`);
    assert.equal(res[0].type, 'expense');
    assert.equal(res[0].category, 'work', `${JSON.stringify(phrase)} must classify as work`);
    assert.equal(res[0].subCategory, 'وجبات وطعام عمل', `${JSON.stringify(phrase)} subCategory`);
    assert.equal(res[0].allocBucket, 'pro', `${JSON.stringify(phrase)} allocBucket`);
  }

  // Multi-item with space after و before next number ("200 غدا في الشغل و 400 بنزين")
  const multi = parseNaturalText('200 غدا في الشغل و 400 بنزين', opts);
  assert.equal(multi.length, 2);
  assert.equal(multi[0].amount, 200);
  assert.equal(multi[0].category, 'work');
  assert.equal(multi[0].allocBucket, 'pro');
  assert.equal(multi[1].amount, 400);
  assert.equal(multi[1].category, 'fuel');
  assert.equal(multi[1].allocBucket, 'fuel');

  // Dessert brand "بلبن" must NOT match grocery "لبن"; raw "فراخ للبيت" goes to basics
  const blaban = parseNaturalText('300 حلويات بلبن', opts);
  assert.equal(blaban[0].category, 'home_delivery');
  assert.equal(blaban[0].subCategory, 'حلويات ومقرمشات');
  assert.equal(blaban[0].allocBucket, 'leisure');

  const rawChicken = parseNaturalText('300 فراخ للبيت', opts);
  assert.equal(rawChicken[0].category, 'basics');
  assert.equal(rawChicken[0].subCategory, 'بقالة وطعام البيت');
  assert.equal(rawChicken[0].allocBucket, 'needs');

  // Grilled restaurant chicken still goes to home_delivery (leisure)
  const grilled = parseNaturalText('250 فراخ مشوية', opts);
  assert.equal(grilled[0].category, 'home_delivery');
  assert.equal(grilled[0].allocBucket, 'leisure');

  // Non-ambiguous custom learned keyword still works!
  const custom = parseNaturalText('120 سبوتيفاي', opts);
  assert.equal(custom[0].category, 'leisure');
  assert.equal(custom[0].allocBucket, 'leisure');
});

test('parses real-device credit card repayment SMS (Arabic + English + wrapped + free text) cleanly without phantom card-suffix or 2009 date', async () => {
  const { parseReceiptText } = await import('../www/js/receipt.js');
  const dec9Ref = new Date(2026, 11, 9, 15, 23, 0);
  const dec9Opts = { ...OPTS, refDate: dec9Ref };

  // 1. Exact OCR output from user's real dark-mode bank SMS screenshot
  const exactOcr = 'تم سداد مبلغ 15405.51 جم فى بطاقتكم\nالائتمانية المنتهية ب 2019 بتاريخ 26-12-09';
  const rExact = parseReceiptText(exactOcr, { ...dec9Opts, mode: 'auto' });
  assert.equal(rExact.length, 1, 'must produce exactly 1 row (no phantom 2019 row!)');
  assert.equal(rExact[0].type, 'expense');
  assert.equal(rExact[0].amount, 15405.51);
  assert.equal(rExact[0].category, 'installments');
  assert.equal(rExact[0].subCategory, 'أقساط والتزامات شهرية');
  assert.equal(rExact[0].allocBucket, 'needs');
  assert.equal(rExact[0].paymentMethod, 'bank');
  assert.equal(rExact[0].date, '2026-12-09', '26-12-09 must parse as 2026-12-09, NEVER 2009-12-26');
  assert.equal(rExact[0].description, 'سداد بطاقة ائتمانية (****2019)');
  assert.equal(rExact[0]._bankAlertKind, 'credit_payment');

  // 2. Wrapped across blank line (\n\n) + tatweel بـ 2019
  const wrappedOcr = 'تم سداد مبلغ 15405.51 جم فى بطاقتكم\n\nالائتمانية المنتهية بـ 2019 بتاريخ 26-12-09';
  const rWrap = parseReceiptText(wrappedOcr, { ...dec9Opts, mode: 'auto' });
  assert.equal(rWrap.length, 1);
  assert.equal(rWrap[0].amount, 15405.51);
  assert.equal(rWrap[0].category, 'installments');
  assert.equal(rWrap[0].paymentMethod, 'bank');
  assert.equal(rWrap[0].date, '2026-12-09');

  // 3. Pasted directly into Quick Entry (parseNaturalText)
  const rPaste = parseNaturalText(exactOcr, dec9Opts);
  assert.equal(rPaste.length, 1);
  assert.equal(rPaste[0].amount, 15405.51);
  assert.equal(rPaste[0].category, 'installments');
  assert.equal(rPaste[0].paymentMethod, 'bank');
  assert.equal(rPaste[0].date, '2026-12-09');
  assert.equal(rPaste[0].description, 'سداد بطاقة ائتمانية (****2019)');

  // 4. English CIB / HSBC credit card payment SMS ("received" must NOT make it income; limit must NOT be picked!)
  const enCibRepay = 'CIB: Payment of EGP 15,405.51 received on your Credit Card ending with 2019 on 09/12/2026. Available limit is EGP 45,000.00.';
  const rEn1 = parseReceiptText(enCibRepay, { ...dec9Opts, mode: 'auto' });
  assert.equal(rEn1.length, 1);
  assert.equal(rEn1[0].type, 'expense');
  assert.equal(rEn1[0].amount, 15405.51);
  assert.equal(rEn1[0].category, 'installments');
  assert.equal(rEn1[0].paymentMethod, 'bank');
  assert.equal(rEn1[0].date, '2026-12-09');
  assert.equal(rEn1[0]._bankAlertKind, 'credit_payment');

  const enHsbcRepay = 'HSBC: Thank you for your payment of EGP 8,600.00 towards your Credit Card ****9842 on 09-Dec-26. Minimum due EGP 0.00.';
  const rEn2 = parseReceiptText(enHsbcRepay, { ...dec9Opts, mode: 'auto' });
  assert.equal(rEn2.length, 1);
  assert.equal(rEn2[0].type, 'expense');
  assert.equal(rEn2[0].amount, 8600);
  assert.equal(rEn2[0].category, 'installments');
  assert.equal(rEn2[0].paymentMethod, 'bank');
  assert.equal(rEn2[0].date, '2026-12-09');

  // 5. Free-text Egyptian Arabic credit card repayments (must NEVER match fuel via بطاقة/طاقة or paymentMethod=credit!)
  for (const [txt, expectedAmt, expectedPm] of [
    ['سددت الكريديت 15405.51', 15405.51, 'bank'],
    ['تسديد كريديت 8600', 8600, 'bank'],
    ['سداد بطاقة ائتمانية 15405', 15405, 'bank'],
    ['سداد كريديت انستاباي 5000', 5000, 'instapay'],
    ['دفعت فاتورة الكريديت 9200', 9200, 'bank']
  ]) {
    const res = parseNaturalText(txt, dec9Opts);
    assert.equal(res.length, 1, `Expected 1 row for ${txt}`);
    assert.equal(res[0].type, 'expense');
    assert.equal(res[0].amount, expectedAmt);
    assert.equal(res[0].category, 'installments', `${txt} must be installments (never fuel/basics)`);
    assert.equal(res[0].paymentMethod, expectedPm, `${txt} paymentMethod`);
  }

  // 6. Regular purchases PAID WITH credit card must NOT false-positive as credit card repayments!
  for (const [txt, expectedCat] of [
    ['دفعت 500 في كارفور بالكريديت', 'basics'],
    ['دفعت فاتورة الكهرباء 400 كريديت', 'basics'],
    ['سددت فاتورة النت 450 بالكريديت', 'basics']
  ]) {
    const res = parseNaturalText(txt, dec9Opts);
    assert.equal(res.length, 1);
    assert.equal(res[0].category, expectedCat, `${txt} must stay ${expectedCat}`);
    assert.equal(res[0].paymentMethod, 'credit', `${txt} must stay deferred credit`);
  }
});

test('handles all Egyptian bank/wallet/ATM/refund/statement/OTP/declined SMS & date formats accurately', async () => {
  const { parseReceiptText } = await import('../www/js/receipt.js');
  const dec9Ref = new Date(2026, 11, 9, 12, 0, 0);
  const opts = { ...OPTS, refDate: dec9Ref, mode: 'auto' };

  // 1. Arabic credit card purchase (NOT repayment -> paymentMethod=credit, ignores 9842 and available limit 41398.70)
  const arCreditBuy = 'تم استخدام بطاقتكم الائتمانية المنتهية ب 9842 بمبلغ 8601.30 جم لدى ALMOKHTABAR بتاريخ 26-12-05 والحد المتاح 41398.70 جم';
  const rBuy1 = parseReceiptText(arCreditBuy, opts);
  assert.equal(rBuy1.length, 1);
  assert.equal(rBuy1[0].amount, 8601.3);
  assert.equal(rBuy1[0].paymentMethod, 'credit');
  assert.equal(rBuy1[0].category, 'health');
  assert.equal(rBuy1[0].subCategory, 'كشوفات وتحاليل وأشعة');
  assert.equal(rBuy1[0].date, '2026-12-05');

  // 2. Arabic debit card purchase
  const arDebitBuy = 'تم خصم مبلغ 449.08 جم من بطاقة الخصم المباشر المنتهية ب 4259 لدى TSEPPAS بتاريخ 26-11-23 والرصيد المتاح 15200 جم';
  const rBuy2 = parseReceiptText(arDebitBuy, opts);
  assert.equal(rBuy2.length, 1);
  assert.equal(rBuy2[0].amount, 449.08);
  assert.equal(rBuy2[0].paymentMethod, 'card');
  assert.equal(rBuy2[0].category, 'home_delivery');
  assert.equal(rBuy2[0].subCategory, 'حلويات ومقرمشات');
  assert.equal(rBuy2[0].date, '2026-11-23');

  // 3. ATM cash withdrawals (Arabic & English)
  const arAtm = 'تم سحب نقدي بمبلغ 2000 جم من ماكينة ATM باستخدام بطاقة الخصم المنتهية ب 4259 بتاريخ 26-12-07 والرصيد المتاح 9500 جم';
  const rAtm1 = parseReceiptText(arAtm, opts);
  assert.equal(rAtm1.length, 1);
  assert.equal(rAtm1[0].amount, 2000);
  assert.equal(rAtm1[0].paymentMethod, 'card');
  assert.equal(rAtm1[0]._bankAlertKind, 'atm');
  assert.equal(rAtm1[0].date, '2026-12-07');
  assert.ok(rAtm1[0].description.includes('4259'));

  const enAtm = 'CIB: ATM cash withdrawal of EGP 1,500.00 using card ending 4259 on 07-12-26. Available balance EGP 8,000.00.';
  const rAtm2 = parseReceiptText(enAtm, opts);
  assert.equal(rAtm2.length, 1);
  assert.equal(rAtm2[0].amount, 1500);
  assert.equal(rAtm2[0]._bankAlertKind, 'atm');
  assert.equal(rAtm2[0].date, '2026-12-07');

  // 4. Salary deposit (Arabic Air Hospital)
  const arSalary = 'تم إيداع راتب شهر ديسمبر بمبلغ 18500 جم في حسابكم المنتهي ب 5104 من المستشفى الجوي بتاريخ 26-12-01';
  const rSal = parseReceiptText(arSalary, opts);
  assert.equal(rSal.length, 1);
  assert.equal(rSal[0].type, 'income');
  assert.equal(rSal[0].category, 'salary');
  assert.equal(rSal[0].paymentMethod, 'bank');
  assert.equal(rSal[0].hospital, 'المستشفى الجوي التخصصي');
  assert.equal(rSal[0].amount, 18500);
  assert.equal(rSal[0].date, '2026-12-01');

  // 5. Refunds (Arabic & English)
  const arRefund = 'تم استرداد مبلغ 450.50 جم من AMAZON إلى بطاقتكم المنتهية ب 9842 بتاريخ 26-12-08';
  const rRef1 = parseReceiptText(arRefund, opts);
  assert.equal(rRef1.length, 1);
  assert.equal(rRef1[0].type, 'income');
  assert.equal(rRef1[0].category, 'bonus');
  assert.equal(rRef1[0].amount, 450.5);
  assert.equal(rRef1[0].date, '2026-12-08');

  const enRefund = 'CIB: Refund of EGP 350.00 from Talabat credited to your card ****9842 on 08.12.2026.';
  const rRef2 = parseReceiptText(enRefund, opts);
  assert.equal(rRef2.length, 1);
  assert.equal(rRef2[0].type, 'income');
  assert.equal(rRef2[0].amount, 350);
  assert.equal(rRef2[0].date, '2026-12-08');

  // 6. Statement summary SMS (picks statement total, ignores minimum due & card suffix)
  const stmtSms = 'تم إصدار كشف حساب بطاقتكم الائتمانية المنتهية ب 2019 بمبلغ 15405.51 جم والحد الأدنى للسداد 770.28 جم بتاريخ 26-12-02';
  const rStmt = parseReceiptText(stmtSms, opts);
  assert.equal(rStmt.length, 1);
  assert.equal(rStmt[0].amount, 15405.51);
  assert.equal(rStmt[0].category, 'installments');
  assert.equal(rStmt[0].paymentMethod, 'bank');
  assert.equal(rStmt[0]._bankAlertKind, 'statement');

  // 7. Vodafone Cash transfer (ignores mobile 010..., service fee 1 EGP, balance 1200 EGP, hotline 19666, not phone bill!)
  const vfCash = 'فودافون كاش: تم تحويل مبلغ 500 جنيه لرقم 01012345678 رسوم الخدمة 1 جنيه رصيدك الحالي 1200 جنيه للاستفسار اتصل ب 19666';
  const rVf = parseReceiptText(vfCash, opts);
  assert.equal(rVf.length, 1);
  assert.equal(rVf[0].amount, 500);
  assert.equal(rVf[0].paymentMethod, 'wallet');
  assert.ok(!rVf[0].description.includes('فاتورة'), 'Vodafone Cash transfer must not be labeled as phone bill');

  // 8. Fawry WE bill payment (ignores service fee & balance)
  const fawryWe = 'فوري: تم دفع فاتورة WE بمبلغ 827.40 جنيه رسوم الخدمة 5 جنيه رصيدك المتاح 2100 جنيه بتاريخ 9 ديسمبر 2026';
  const rWe = parseReceiptText(fawryWe, opts);
  assert.equal(rWe.length, 1);
  assert.equal(rWe[0].amount, 827.4);
  assert.equal(rWe[0].category, 'basics');
  assert.equal(rWe[0].subCategory, 'فواتير واتصالات');
  assert.equal(rWe[0].paymentMethod, 'wallet');
  assert.equal(rWe[0].date, '2026-12-09');

  // 9. OTP & Declined / Insufficient-funds SMS MUST return 0 rows!
  for (const ignoredSms of [
    'CIB: Your OTP is 482910 for EGP 1,500.00 at CARREFOUR. Do not share this code.',
    'رمز التحقق 654321 لإتمام معاملة بمبلغ 3200 جم. لا تشارك هذا الرمز مع أحد.',
    'CIB: Your transaction of EGP 2,500.00 at AMAZON was declined due to insufficient funds.',
    'تم رفض معاملة بمبلغ 1800 جم من بطاقتكم المنتهية ب 9842 لعدم كفاية الرصيد.'
  ]) {
    const res = parseReceiptText(ignoredSms, opts);
    assert.equal(res.length, 0, `Must ignore OTP/declined SMS: ${ignoredSms}`);
  }

  // 10. Multi-SMS mixed screenshot (3 real transactions + 1 OTP + 1 declined + hotlines) -> extracts ONLY the 3 real rows!
  const mixedBatch = `
تم سداد مبلغ 15405.51 جم فى بطاقتكم
الائتمانية المنتهية ب 2019 بتاريخ 26-12-09 للاستفسار اتصل ب 19666

CIB: Your OTP is 918273 for EGP 450.00 at TALABAT. Do not share this code.

CIB: Your Credit Card ****9842 was charged EGP 450.00 at TALABAT on 09DEC2026. Available limit EGP 30,000.

تم رفض معاملة بمبلغ 990 جم لعدم كفاية الرصيد

تم إيداع راتب شهر ديسمبر بمبلغ 14800 جم في حسابكم المنتهي ب 5104 من مستشفى الصفا بتاريخ 26-12-01
  `;
  const rBatch = parseReceiptText(mixedBatch, opts);
  assert.equal(rBatch.length, 3, 'Must extract exactly the 3 real transactions and drop OTP + declined');
  assert.equal(rBatch[0].amount, 15405.51);
  assert.equal(rBatch[0].category, 'installments');
  assert.equal(rBatch[0].paymentMethod, 'bank');
  assert.equal(rBatch[0].date, '2026-12-09');

  assert.equal(rBatch[1].amount, 450);
  assert.equal(rBatch[1].paymentMethod, 'credit');
  assert.equal(rBatch[1].date, '2026-12-09');

  assert.equal(rBatch[2].type, 'income');
  assert.equal(rBatch[2].amount, 14800);
  assert.equal(rBatch[2].category, 'salary');
  assert.equal(rBatch[2].hospital, 'مستشفى الصفا');
  assert.equal(rBatch[2].date, '2026-12-01');

  // 11. Tricky YY-MM-DD vs DD-MM-YY edge cases (26-12-25 vs 25-12-26) + OCR-spaced date (26 - 12 - 09)
  const yyMmDd25 = parseReceiptText('تم خصم مبلغ 120 جم من بطاقة الخصم المنتهية ب 4259 بتاريخ 26-12-25', opts);
  assert.equal(yyMmDd25[0].date, '2026-12-25');
  const ddMmYy25 = parseReceiptText('تم خصم مبلغ 120 جم من بطاقة الخصم المنتهية ب 4259 بتاريخ 25-12-26', opts);
  assert.equal(ddMmYy25[0].date, '2026-12-25');

  // 12. Full Android Messages screenshot with status bar clock (15:23), battery (85%), sender (NBE), Eastern Arabic digits & spaced ج م
  const fullAndroidShot = `
15:23  4G  85%
NBE

اليوم 3:21 م
تم سداد مبلغ ١٥٬٤٠٥٫٥١ ج م فى بطاقتكم
الائتمانية المنتهية بـ ٢٠١٩ بتاريخ ٢٦ - ١٢ - ٠٩
  `;
  const rFullAndroid = parseReceiptText(fullAndroidShot, opts);
  assert.equal(rFullAndroid.length, 1, 'must ignore clock 15:23, battery 85%, and card suffix 2019');
  assert.equal(rFullAndroid[0].amount, 15405.51);
  assert.equal(rFullAndroid[0].category, 'installments');
  assert.equal(rFullAndroid[0].paymentMethod, 'bank');
  assert.equal(rFullAndroid[0].date, '2026-12-09');

  // 13. Banque Misr & QNB deposit-style credit card repayments (without the word "payment" or "سداد")
  const bmRepay = 'تم ايداع مبلغ 5000.00 ج.م في بطاقتكم الائتمانية المنتهية بـ 2019 بتاريخ 09/12/2026';
  const rBm = parseReceiptText(bmRepay, opts);
  assert.equal(rBm.length, 1);
  assert.equal(rBm[0].type, 'expense');
  assert.equal(rBm[0].amount, 5000);
  assert.equal(rBm[0].category, 'installments');
  assert.equal(rBm[0].paymentMethod, 'bank');

  const qnbRepay = 'QNB: Your Credit Card ending 2019 was credited with EGP 7,250.00 on 09/12/2026. Available credit limit EGP 50,000.00.';
  const rQnb = parseReceiptText(qnbRepay, opts);
  assert.equal(rQnb.length, 1);
  assert.equal(rQnb[0].type, 'expense');
  assert.equal(rQnb[0].amount, 7250);
  assert.equal(rQnb[0].category, 'installments');
  assert.equal(rQnb[0].paymentMethod, 'bank');

  // 14. Souhoola installment with remaining balance + valU 6-month installment + USD foreign purchase + incoming hospital transfer
  const souhoolaSms = 'سهولة: تم سداد قسط بمبلغ 602.25 جم بتاريخ 26-12-03 رصيدك المتبقي 3011.25 جم';
  const rSouh = parseReceiptText(souhoolaSms, opts);
  assert.equal(rSouh.length, 1);
  assert.equal(rSouh[0].amount, 602.25);
  assert.equal(rSouh[0].category, 'installments');
  assert.equal(rSouh[0].date, '2026-12-03');

  const usdSms = 'CIB: Your Credit Card ****9842 was charged USD 20.00 at OPENAI *CHATGPT on 06/12/2026.';
  const rUsd = parseReceiptText(usdSms, opts);
  assert.equal(rUsd.length, 1);
  assert.equal(rUsd[0].amount, 20);
  assert.equal(rUsd[0].paymentMethod, 'credit');
  assert.equal(rUsd[0].date, '2026-12-06');

  const incomingSafa = 'تم استلام تحويل لحظي بمبلغ 4500 جم من مستشفى الصفا بتاريخ 26-12-08';
  const rInSafa = parseReceiptText(incomingSafa, opts);
  assert.equal(rInSafa.length, 1);
  assert.equal(rInSafa[0].type, 'income');
  assert.equal(rInSafa[0].amount, 4500);
  assert.equal(rInSafa[0].paymentMethod, 'instapay');
  assert.equal(rInSafa[0].hospital, 'تدخلات مستشفى الصفا');
  assert.equal(rInSafa[0].date, '2026-12-08');
});

test('v1.6.6: strictly separates تدخلات مستشفى الصفا from مرتب مستشفى الصفا across analytics, migration, parsers & salary detection', async () => {
  const { USER_SEED_TRANSACTIONS } = await import('../www/js/user-seed.js');
  const { parseReceiptText } = await import('../www/js/receipt.js');

  const makeState = (transactions) => ({
    transactions,
    expenseCategories: DEFAULT_EXPENSE_CATEGORIES,
    incomeCategories: DEFAULT_INCOME_CATEGORIES,
    settings: DEFAULT_SETTINGS
  });

  const REF_DEC9 = new Date(2026, 11, 9, 12, 0, 0);

  // 1. Dec 2026 & Year 2026 analytics must split El Safa salary vs interventions into two distinct bars
  const dec = computeAnalytics(makeState(USER_SEED_TRANSACTIONS), 'month', 0, REF_DEC9);
  const decSafaSal = dec.hospitalRanking.find((h) => h.key === 'sal:مستشفى الصفا');
  const decSafaInt = dec.hospitalRanking.find((h) => h.key === 'daily:تدخلات مستشفى الصفا');
  const decMerged = dec.hospitalRanking.find((h) => h.name === 'مستشفى الصفا');
  assert.ok(decSafaSal, 'Dec hospitalRanking must contain مرتب مستشفى الصفا');
  assert.ok(decSafaInt, 'Dec hospitalRanking must contain تدخلات مستشفى الصفا');
  assert.equal(decMerged, undefined, 'Dec must NEVER merge Safa salary and interventions into a single مستشفى الصفا bar');
  assert.equal(decSafaSal.name, 'مرتب مستشفى الصفا');
  assert.equal(decSafaSal.kind, 'salary');
  assert.equal(decSafaSal.total, 14800);
  assert.equal(decSafaSal.count, 1);
  assert.equal(decSafaInt.name, 'تدخلات مستشفى الصفا');
  assert.equal(decSafaInt.kind, 'cases');
  assert.equal(decSafaInt.total, 3000);
  assert.equal(decSafaInt.count, 1);

  const yr = computeAnalytics(makeState(USER_SEED_TRANSACTIONS), 'year', 0, REF_DEC9);
  const yrSafaSal = yr.hospitalRanking.find((h) => h.key === 'sal:مستشفى الصفا');
  const yrSafaInt = yr.hospitalRanking.find((h) => h.key === 'daily:تدخلات مستشفى الصفا');
  assert.equal(yrSafaSal.total, 14800);
  assert.equal(yrSafaSal.count, 1);
  assert.equal(yrSafaInt.total, 6000, 'Year 2026 must combine Nov (3000) + Dec (3000) interventions separately from salary');
  assert.equal(yrSafaInt.count, 2);

  // 2. Legacy unmigrated row (hospital === 'مستشفى الصفا', category === 'cases') still buckets under تدخلات مستشفى الصفا
  const legacyPlusSeed = [
    ...USER_SEED_TRANSACTIONS,
    {
      id: 'legacy_safa_int',
      date: '2026-12-08',
      type: 'income',
      amount: 2500,
      category: 'cases',
      description: 'تدخلات الصفا',
      hospital: 'مستشفى الصفا',
      paymentMethod: 'instapay',
      status: 'settled',
      incomeFrequency: 'daily'
    }
  ];
  assert.deepEqual(
    resolveIncomeSource(legacyPlusSeed[legacyPlusSeed.length - 1]),
    { key: 'daily:تدخلات مستشفى الصفا', label: 'تدخلات مستشفى الصفا', kind: 'cases', baseHospital: 'تدخلات مستشفى الصفا' }
  );
  const decWithLegacy = computeAnalytics(makeState(legacyPlusSeed), 'month', 0, REF_DEC9);
  assert.equal(decWithLegacy.hospitalRanking.find((h) => h.key === 'sal:مستشفى الصفا').total, 14800);
  assert.equal(decWithLegacy.hospitalRanking.find((h) => h.key === 'daily:تدخلات مستشفى الصفا').total, 5500);

  // 3. hydrateState separateSafaV1 migration cleanly upgrades existing user data without touching salary or demo center
  const hydrated = hydrateState({
    migrations: { workFoodSplitV1: true, homeDeliveryLeisureV1: true, sheetCategoriesV1: true, fuelBucketV1: true, cleanAmbiguousLearnedV1: true },
    hospitals: ['مستشفى Eye See', 'مستشفى الصفا', 'مركز الصفا الجراحي'],
    learnedKeywords: {
      'ip:coord@instapay': { type: 'income', category: 'cases', hospital: 'مستشفى الصفا', description: 'تدخلات مستشفى الصفا' },
      'ip:hr@instapay': { type: 'income', category: 'salary', hospital: 'مستشفى الصفا', description: 'مرتب مستشفى الصفا' }
    },
    transactions: [
      { id: 't1', date: '2026-12-01', type: 'income', amount: 14800, category: 'salary', incomeFrequency: 'monthly', hospital: 'مستشفى الصفا', description: 'مرتب شهري - مستشفى الصفا', status: 'settled' },
      { id: 't2', date: '2026-12-05', type: 'income', amount: 3000, category: 'cases', incomeFrequency: 'daily', hospital: 'مستشفى الصفا', description: 'تدخلات الصفا', status: 'settled' },
      { id: 't3', date: '2026-12-06', type: 'income', amount: 1500, category: 'cases', incomeFrequency: 'daily', hospital: 'الصفا', description: 'تدخلات', status: 'settled' },
      { id: 't4', date: '2026-12-07', type: 'income', amount: 2600, category: 'shifts', incomeFrequency: 'daily', hospital: 'مركز الصفا الجراحي', description: 'شيفت رعاية', status: 'settled' }
    ]
  });
  assert.equal(hydrated.migrations.separateSafaV1, true);
  assert.ok(hydrated.hospitals.includes('تدخلات مستشفى الصفا'));
  assert.equal(hydrated.transactions.find((t) => t.id === 't1').hospital, 'مستشفى الصفا', 'salary untouched');
  assert.equal(hydrated.transactions.find((t) => t.id === 't1').amount, 14800);
  assert.equal(hydrated.transactions.find((t) => t.id === 't2').hospital, 'تدخلات مستشفى الصفا');
  assert.equal(hydrated.transactions.find((t) => t.id === 't3').hospital, 'تدخلات مستشفى الصفا');
  assert.equal(hydrated.transactions.find((t) => t.id === 't4').hospital, 'مركز الصفا الجراحي', 'demo center untouched');
  assert.equal(hydrated.learnedKeywords['ip:coord@instapay'].hospital, 'تدخلات مستشفى الصفا');
  assert.equal(hydrated.learnedKeywords['ip:hr@instapay'].hospital, 'مستشفى الصفا');

  // 4. Natural-language & receipt parsers keep salary vs interventions separate
  const natSal = parseNaturalText('مرتب الصفا 14800', OPTS);
  assert.equal(natSal.length, 1);
  assert.equal(natSal[0].type, 'income');
  assert.equal(natSal[0].category, 'salary');
  assert.equal(natSal[0].hospital, 'مستشفى الصفا');
  assert.equal(resolveIncomeSource(natSal[0]).label, 'مرتب مستشفى الصفا');

  const natInt = parseNaturalText('تدخلات الصفا 3000', OPTS);
  assert.equal(natInt.length, 1);
  assert.equal(natInt[0].type, 'income');
  assert.equal(natInt[0].category, 'cases');
  assert.equal(natInt[0].hospital, 'تدخلات مستشفى الصفا');
  assert.equal(resolveIncomeSource(natInt[0]).label, 'تدخلات مستشفى الصفا');

  const natDemo = parseNaturalText('شيفت مركز الصفا الجراحي 2600', OPTS);
  assert.equal(natDemo[0].hospital, 'مركز الصفا الجراحي');
  assert.equal(resolveIncomeSource(natDemo[0]).label, 'مركز الصفا الجراحي');

  const smsSal = parseReceiptText('تم إيداع راتب بمبلغ 14800 جم من مستشفى الصفا بتاريخ 26-12-01', OPTS);
  assert.equal(smsSal[0].category, 'salary');
  assert.equal(smsSal[0].hospital, 'مستشفى الصفا');
  assert.equal(resolveIncomeSource(smsSal[0]).key, 'sal:مستشفى الصفا');

  const smsInt = parseReceiptText('تم استلام تحويل لحظي بمبلغ 3500 جم من مستشفى الصفا بتاريخ 26-12-08', OPTS);
  assert.notEqual(smsInt[0].category, 'salary');
  assert.equal(smsInt[0].hospital, 'تدخلات مستشفى الصفا');
  assert.equal(resolveIncomeSource(smsInt[0]).key, 'daily:تدخلات مستشفى الصفا');

  // 5. Same separation works for Air Hospital (المستشفى الجوي التخصصي)
  const airSalSrc = resolveIncomeSource({ type: 'income', category: 'salary', incomeFrequency: 'monthly', hospital: 'المستشفى الجوي التخصصي' });
  const airCasesSrc = resolveIncomeSource({ type: 'income', category: 'cases', incomeFrequency: 'daily', hospital: 'المستشفى الجوي التخصصي' });
  assert.equal(airSalSrc.key, 'sal:المستشفى الجوي التخصصي');
  assert.equal(airSalSrc.label, 'مرتب المستشفى الجوي التخصصي');
  assert.equal(airCasesSrc.key, 'daily:المستشفى الجوي التخصصي');
  assert.equal(airCasesSrc.label, 'المستشفى الجوي التخصصي');

  // 6. isSalaryLoggedInMonth must NOT treat تدخلات الصفا as El Safa salary!
  const safaSalCfg = DEFAULT_MONTHLY_SALARIES.find((s) => s.id === 'sal_safa');
  const onlyInterventionsJan = [
    { id: 'jan_int', date: '2027-01-05', type: 'income', amount: 3000, category: 'cases', incomeFrequency: 'daily', hospital: 'تدخلات مستشفى الصفا', description: 'تدخلات مستشفى الصفا', status: 'settled' }
  ];
  assert.equal(isSalaryLoggedInMonth(safaSalCfg, onlyInterventionsJan, '2027-01'), false);
  const withSalaryJan = [
    ...onlyInterventionsJan,
    { id: 'jan_sal', date: '2027-01-01', type: 'income', amount: 14800, category: 'salary', incomeFrequency: 'monthly', hospital: 'مستشفى الصفا', description: 'مرتب شهري - مستشفى الصفا', status: 'settled' }
  ];
  assert.equal(isSalaryLoggedInMonth(safaSalCfg, withSalaryJan, '2027-01'), true);
});

test('v1.7.0: Offline Financial Analyst asks proactive questions, remembers multi-turn context, simulates purchases & parses chat transactions', async () => {
  const { createUserSheetState } = await import('../www/js/storage.js');
  const {
    buildProactiveBrief,
    runLocalAnalyst,
    extractQueryAmount
  } = await import('../www/js/assistant.js');

  const REF_DEC9 = new Date(2026, 11, 9, 12, 0, 0);
  const st = createUserSheetState();

  // Amount extraction handles Western/Eastern digits & Arabic thousands
  assert.equal(extractQueryAmount('12 الف'), 12000);
  assert.equal(extractQueryAmount('أقدر أشتري بـ ٣٬٥٠٠ ج.م؟'), 3500);
  assert.equal(extractQueryAmount('مرتب الجوي 15,000'), 15000);

  // 1. Opening brief proactively asks about missing Air Hospital salary
  const brief = buildProactiveBrief(st, REF_DEC9);
  assert.equal(brief.role, 'assistant');
  assert.equal(brief.followUpTopic, 'ask_air_salary');
  assert.match(brief.followUpQuestion, /المستشفى الجوي/);
  assert.ok(brief.metrics.length >= 2);
  assert.ok(brief.quickReplies.length >= 3);

  // 2. Contextual multi-turn reply: answering "12000" to ask_air_salary proposes saving sal_air + asks about credit installments
  const rAir = runLocalAnalyst('12000', st, [brief], { refDate: REF_DEC9 });
  assert.equal(rAir.actions.length, 1);
  assert.equal(rAir.actions[0].type, 'set_salary');
  assert.equal(rAir.actions[0].amount, 12000);
  assert.equal(rAir.followUpTopic, 'ask_credit_installment');

  // 3. Contextual reply adding a monthly credit installment
  const rInst = runLocalAnalyst('قسط الموبايل 1800', st, [brief, rAir], { refDate: REF_DEC9 });
  assert.equal(rInst.actions.length, 1);
  assert.equal(rInst.actions[0].type, 'add_installment');
  assert.equal(rInst.actions[0].monthlyAmount, 1800);

  // 4. Purchase affordability simulator (affordable vs unaffordable)
  const rBuyOk = runLocalAnalyst('أقدر أشتري سماعة بـ 3000؟', st, [], { refDate: REF_DEC9 });
  assert.match(rBuyOk.text, /3,000/);
  assert.ok(rBuyOk.metrics.some((m) => m.label === 'الكاش بعد الشراء'));
  assert.ok(rBuyOk.followUpQuestion.length > 5);

  const rBuyNo = runLocalAnalyst('أقدر أشتري عربية بـ 250000؟', st, [], { refDate: REF_DEC9 });
  assert.match(rBuyNo.text, /الأفضل تأجّلها/);

  // 5. El Safa separated inquiry keeps salary (14,800) strictly separate from interventions (3,000 / 6,000)
  const rSafa = runLocalAnalyst('فصّل دخل الصفا', st, [], { refDate: REF_DEC9 });
  assert.match(rSafa.text, /14,800/);
  assert.match(rSafa.text, /3,000/);
  assert.match(rSafa.text, /6,000/);
  assert.ok(rSafa.actions.some((a) => a.type === 'open_source' && a.sourceKey === 'daily:تدخلات مستشفى الصفا'));

  // 6. Work vs Home Delivery, Fuel, MoM comparison, Savings Plan & Full Health Audit
  const rWvh = runLocalAnalyst('قارن الدليفري بمصاريف الشغل', st, [], { refDate: REF_DEC9 });
  assert.match(rWvh.text, /أكل دليفري في البيت/);
  assert.match(rWvh.text, /مصاريف الشغل/);

  const rFuel = runLocalAnalyst('كام صرفت بنزين الشهر ده؟', st, [], { refDate: REF_DEC9 });
  assert.match(rFuel.text, /بنزين/);

  const rMom = runLocalAnalyst('قارن بالشهر اللي فات', st, [], { refDate: REF_DEC9 });
  assert.match(rMom.text, /نوفمبر|ديسمبر/);

  const rPlan = runLocalAnalyst('خطة التحويش', st, [], { refDate: REF_DEC9 });
  assert.match(rPlan.text, /التحويش/);
  assert.ok(rPlan.actions.some((a) => a.type === 'open_tab'));

  const rAudit = runLocalAnalyst('حلل مصاريفي بالكامل', st, [], { refDate: REF_DEC9 });
  assert.match(rAudit.text, /التحليل المالي الشامل/);
  assert.ok(rAudit.followUpQuestion.length > 5);

  // 7. Direct transaction entry from chat parses cleanly with El Safa & fuel rules
  const rLog = runLocalAnalyst('سجل 350 بنزين و3000 تدخلات الصفا', st, [], { refDate: REF_DEC9 });
  assert.equal(rLog.actions.length, 1);
  assert.equal(rLog.actions[0].type, 'add_tx');
  assert.equal(rLog.actions[0].transactions.length, 2);
  assert.equal(rLog.actions[0].transactions[0].category, 'fuel');
  assert.equal(rLog.actions[0].transactions[1].hospital, 'تدخلات مستشفى الصفا');
});

test('v1.7.0: Hybrid Cloud Gemini Flash integration, auto-model fallback, action sanitization & graceful offline fallback', async () => {
  const { createUserSheetState } = await import('../www/js/storage.js');
  const { askHybridAssistant, testAiConnection } = await import('../www/js/assistant.js');
  const { clearWorkingModelCache } = await import('../www/js/gemini.js');
  clearWorkingModelCache();

  const REF_DEC9 = new Date(2026, 11, 9, 12, 0, 0);
  const st = createUserSheetState();
  st.settings.aiProvider = 'gemini';
  st.settings.aiApiKey = 'AIzaTestKey123_v170_hybrid';

  // 1. Auto-fallback from gemini-3.5-flash-lite (404) -> gemini-3.8-flash (200) + action sanitization + thought filtering + user-first turn normalization
  const calledUrls = [];
  const sentPayloads = [];
  const mockFetchFallback = async (url, init) => {
    calledUrls.push(url);
    sentPayloads.push(JSON.parse(init.body));
    if (url.includes('gemini-3.5-flash-lite')) {
      return { ok: false, status: 404, json: async () => ({ error: { message: 'Model not found' } }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{
          content: {
            parts: [
              { thought: true, text: 'internal reasoning scratchpad' },
              {
                text: JSON.stringify({
                  reply: 'ممتاز يا دكتور، الفائض الشهري كويس وتقدر تحجز 30% من تدخلات الصفا للذهب.',
                  followUpQuestion: 'تحب أحددلك سقف شهري لدليفري البيت؟',
                  quickReplies: ['أيوة 2500', 'باقي معايا كام؟'],
                  actions: [
                    { type: 'add_tx', tx: { type: 'income', amount: 3000, category: 'cases', description: 'تدخلات الصفا', hospital: 'مستشفى الصفا', paymentMethod: 'instapay' } },
                    { type: 'set_budget', categoryId: 'INVALID_CAT', amount: 999 },
                    { type: 'set_budget', categoryId: 'home_delivery', amount: 2500 }
                  ]
                })
              }
            ]
          }
        }]
      })
    };
  };

  // Pass history starting with assistant (proactive brief) to verify user-first turn normalization
  const fakeBrief = { role: 'assistant', text: 'أهلاً يا دكتور!', followUpQuestion: 'مرتب الجوي كام؟' };
  const cloudRes = await askHybridAssistant('إيه رأيك في وضعي المالي؟', st, [fakeBrief], { refDate: REF_DEC9, fetchImpl: mockFetchFallback });
  assert.equal(calledUrls.length, 2, 'must try gemini-3.5-flash-lite -> gemini-3.8-flash');
  assert.equal(sentPayloads[0].generationConfig.temperature, undefined, 'must strip deprecated temperature param');
  assert.equal(sentPayloads[0].contents[0].role, 'user', 'contents must always start with role=user for Gemini 3.x');
  assert.equal(sentPayloads[0].contents[sentPayloads[0].contents.length - 1].role, 'user', 'contents must end with role=user');
  assert.equal(cloudRes.source, 'gemini');
  assert.equal(cloudRes.model, 'gemini-3.8-flash');
  assert.match(cloudRes.text, /تدخلات الصفا/);
  assert.equal(cloudRes.followUpQuestion, 'تحب أحددلك سقف شهري لدليفري البيت؟');
  assert.equal(cloudRes.actions.length, 2, 'must drop invalid category action and keep valid ones');
  assert.equal(cloudRes.actions[0].transactions[0].hospital, 'تدخلات مستشفى الصفا', 'must normalize non-salary Safa even from cloud LLM');
  assert.equal(cloudRes.actions[1].categoryId, 'home_delivery');

  // 2. Network failure gracefully falls back to offline local analyst with transparent notice
  const failingFetch = async () => { throw new Error('offline'); };
  const fbRes = await askHybridAssistant('باقي معايا كام؟', st, [], { refDate: REF_DEC9, fetchImpl: failingFetch });
  assert.equal(fbRes.source, 'local');
  assert.match(fbRes.text, /الفلوس الباقية كاش الآن/);
  assert.match(fbRes.fallbackNotice, /أوفلاين/);

  // 3. testAiConnection verifies 200 OK & surfaces clear Arabic error on 403
  clearWorkingModelCache();
  const okTest = await testAiConnection(st.settings, async () => ({ ok: true, status: 200, json: async () => ({}) }));
  assert.equal(okTest.ok, true);
  assert.equal(okTest.model, 'gemini-3.5-flash-lite');

  clearWorkingModelCache();
  const badTest = await testAiConnection(st.settings, async () => ({ ok: false, status: 403, json: async () => ({}) }));
  assert.equal(badTest.ok, false);
  assert.match(badTest.error, /HTTP 403|غير مفعّل|مقيّد/);
});

test('v1.7.1: Supports 2026 Google AI Studio AQ. Auth Keys via x-goog-api-key header, cURL extraction & Vertex Express fallback', async () => {
  const { cleanApiKey, callGeminiGenerate, formatGeminiErrorAr, clearWorkingModelCache } = await import('../www/js/gemini.js');
  const { testAiConnection } = await import('../www/js/assistant.js');
  clearWorkingModelCache();

  const sampleAq = 'AQ.Ab8RN6KfFs2Pz3T2jRhr_N3S_ZsA6H9876543210abcdefgh';

  // 1. cleanApiKey handles bare AQ. keys, whitespace/BiDi, AND full Copy cURL quickstart snippets!
  assert.equal(cleanApiKey(` \u200F"${sampleAq}"\n`), sampleAq);
  const curlSnippet = `curl "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent" \\
  -H 'Content-Type: application/json' \\
  -H 'x-goog-api-key: ${sampleAq}' \\
  -X POST -d '{"contents":[{"parts":[{"text":"hi"}]}]}'`;
  assert.equal(cleanApiKey(curlSnippet), sampleAq);

  // 2. Primary request MUST send official `x-goog-api-key` header (NO `?key=` in URL, NO Bearer)
  const calls = [];
  const studioOkFetch = async (url, init) => {
    calls.push({ url, headers: init.headers });
    return {
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'جاهز' }] } }] })
    };
  };
  const rStudio = await testAiConnection({ aiProvider: 'gemini', aiApiKey: curlSnippet }, studioOkFetch);
  assert.equal(rStudio.ok, true);
  assert.equal(rStudio.cleanedKey, sampleAq);
  assert.equal(rStudio.endpoint, 'studio-header');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'));
  assert.ok(!calls[0].url.includes('?key='), 'primary AQ. call must not put key in URL query');
  assert.equal(calls[0].headers['x-goog-api-key'], sampleAq);
  assert.equal(calls[0].headers.Authorization, undefined, 'must never send Authorization: Bearer with AQ. key');

  // 3. Vertex AI Express AQ. key: Studio returns 401 -> Vertex returns 404 on 3.5-flash-lite -> succeeds on gemini-3-flash-preview!
  clearWorkingModelCache();
  const vCalls = [];
  const vertexFetch = async (url, init) => {
    vCalls.push({ url, headers: init.headers });
    if (url.includes('aiplatform.googleapis.com')) {
      if (url.includes('gemini-3-flash-preview')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ candidates: [{ content: { parts: [{ text: 'vertex-ok' }] } }] })
        };
      }
      return { ok: false, status: 404, json: async () => ({ error: { message: 'Model not available on express' } }) };
    }
    return {
      ok: false,
      status: 401,
      json: async () => ({ error: { message: 'API keys are not supported', status: 'UNAUTHENTICATED' } })
    };
  };
  const rVertex = await callGeminiGenerate(sampleAq, { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }, { fetchImpl: vertexFetch });
  assert.equal(rVertex.ok, true);
  assert.equal(rVertex.endpoint, 'vertex-express');
  assert.equal(rVertex.model, 'gemini-3-flash-preview');
  assert.equal(rVertex.text, 'vertex-ok');
  assert.ok(vCalls.some((c) => c.url.includes('aiplatform.googleapis.com')));
  // Verify Studio was NOT re-queried after switching to vertexOnly!
  const studioHits = vCalls.filter((c) => c.url.includes('generativelanguage.googleapis.com'));
  assert.equal(studioHits.length, 2, 'must only hit Studio once (header+query) before locking vertexOnly');

  // 4. Rate-limit (429) on gemini-3.5-flash-lite automatically falls back to gemini-3.8-flash
  clearWorkingModelCache();
  const rFlash = await callGeminiGenerate(sampleAq, { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }, {
    fetchImpl: async (url) => {
      if (url.includes('gemini-3.5-flash-lite:')) return { ok: false, status: 429, json: async () => ({ error: { status: 'RESOURCE_EXHAUSTED' } }) };
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'flash38-ok' }] } }] }) };
    }
  });
  assert.equal(rFlash.model, 'gemini-3.8-flash');

  // 5. Clear Arabic diagnostic for ACCESS_TOKEN_TYPE_UNSUPPORTED
  const errMsg = formatGeminiErrorAr({ status: 401, reason: 'ACCESS_TOKEN_TYPE_UNSUPPORTED', detail: 'bad token' });
  assert.match(errMsg, /ACCESS_TOKEN_TYPE_UNSUPPORTED/);
});

test('v1.7.2: Live /v1beta/models auto-discovery rescues future model retirements, caches working model, and hydrateState clears retired 2.x aiModel', async () => {
  const { callGeminiGenerate, clearWorkingModelCache } = await import('../www/js/gemini.js');
  clearWorkingModelCache();

  const futureKey = 'AQ.Ab8RN6LiveAutoDiscoverKey99887766554433221100';
  const reqLog = [];

  const mockFutureFetch = async (url, init) => {
    reqLog.push({ method: init.method, url });
    if (init.method === 'GET' && url.includes('/v1beta/models?')) {
      assert.equal(init.headers['x-goog-api-key'], futureKey);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          models: [
            { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
            { name: 'models/gemini-4.5-flash-tts', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/imagen-4.0-generate-001', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-4.2-pro', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-4.2-flash', supportedGenerationMethods: ['generateContent'] }
          ]
        })
      };
    }
    // All static models return 404; only the newly discovered gemini-4.2-flash returns 200!
    if (url.includes('gemini-4.2-flash:generateContent')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text: 'discovered-4.2-ok' }] } }] })
      };
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: { message: 'Model is no longer available to new users', status: 'NOT_FOUND' } })
    };
  };

  // First call: static models 404 -> calls GET /v1beta/models -> skips tts/embedding/imagen -> picks gemini-4.2-flash over pro!
  const res1 = await callGeminiGenerate(futureKey, {
    contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
    generationConfig: { temperature: 0.4, topP: 0.9, topK: 40, maxOutputTokens: 64 }
  }, { fetchImpl: mockFutureFetch });
  assert.equal(res1.ok, true);
  assert.equal(res1.model, 'gemini-4.2-flash');
  assert.equal(res1.text, 'discovered-4.2-ok');
  assert.ok(reqLog.some((r) => r.method === 'GET' && r.url.includes('/v1beta/models?')));

  // Second call with same key: hits cached gemini-4.2-flash immediately on FIRST request (zero extra 404s!)
  const beforeLen = reqLog.length;
  const res2 = await callGeminiGenerate(futureKey, { contents: [{ role: 'user', parts: [{ text: 'ping 2' }] }] }, { fetchImpl: mockFutureFetch });
  assert.equal(res2.model, 'gemini-4.2-flash');
  assert.equal(reqLog.length - beforeLen, 1, 'cached working model must succeed on the very first request');

  // hydrateState auto-clears retired legacy 2.0/2.5 aiModel values while keeping modern custom models
  const hOld = hydrateState({ settings: { aiProvider: 'gemini', aiApiKey: futureKey, aiModel: 'gemini-2.5-flash' } });
  assert.equal(hOld.settings.aiModel, '', 'retired gemini-2.5-flash must auto-clear to empty for auto-discovery');
  const hOld2 = hydrateState({ settings: { aiProvider: 'gemini', aiApiKey: futureKey, aiModel: 'gemini-2.0-flash' } });
  assert.equal(hOld2.settings.aiModel, '', 'retired gemini-2.0-flash must auto-clear to empty');
  const hModern = hydrateState({ settings: { aiProvider: 'gemini', aiApiKey: futureKey, aiModel: 'gemini-3.8-flash' } });
  assert.equal(hModern.settings.aiModel, 'gemini-3.8-flash', 'modern custom model must be preserved');
});

test('31 EPP sheet parsing & portfolio', async () => {
  const { parseEppScheduleText, summarizeInstallmentsPortfolio, mergeInstallmentsList } = await import('../www/js/installments.js');
  const txt = `Card Number: 5201 **** **** 2019
10/11/2026 BEST BUY 2B - MADDI 6 Months 1749 291.5 EGP
07/09/2026 BEST BUY 2B - MADDI 6 Months 1259 209.83 EGP
06/09/2026 Amazon Marketplace EPP 3 Months 3314 1104.66 EGP
01/09/2026 DUBAI PHONE - MAADI 18 Months 19000 1055.55 EGP
27/06/2026 Amazon Marketplace EPP 6 Months 584 97.33 EGP
01/04/2026 DUBAI PHONE-DOKKI 12 Months 1050 87.5 EGP
07/02/2026 DUBAI PHONE - MAADI 36 Months 50858 1412.72 EGP
07/02/2026 DUBAI PHONE - MAADI 36 Months 2000 55.55 EGP
11/10/2025 DUBAI PHONE - MAADI 18 Months 8999 499.94 EGP
12/07/2025 ALARABY 18 Months 34625 1923.61 EGP`;
  const r = parseEppScheduleText(txt, new Date(2026, 11, 9, 12));
  assert.equal(r.items.length, 10);
  assert.equal(r.cardLast4, '2019');
  const s = summarizeInstallmentsPortfolio(r.items, new Date(2026, 11, 9, 12));
  assert.equal(Math.round(s.monthlyTotal * 100), 673819);
  const m1 = mergeInstallmentsList(r.items, r.items, {});
  assert.equal(m1.list.length, 10);
});

test('32 health category split + brain edits categories', async () => {
  const { runLocalAnalyst } = await import('../www/js/assistant.js');
  const { createUserSheetState, hydrateState } = await import('../www/js/storage.js');
  const { parseNaturalText } = await import('../www/js/parser.js');
  const st = hydrateState(createUserSheetState());
  assert.ok(st.expenseCategories.some((c) => c.id === 'health' && c.name === 'صحة وعلاج'));
  // legacy state (basics + sub صحة وأدوية, no health cat) migrates
  const legacy = createUserSheetState();
  legacy.expenseCategories = legacy.expenseCategories.filter((c) => c.id !== 'health');
  legacy.migrations = {};
  legacy.transactions = [{ id: 'x1', type: 'expense', amount: 100, date: '2026-12-05', description: 'صيدلية', category: 'basics', subCategory: 'صحة وأدوية', paymentMethod: 'cash' }];
  const h2 = hydrateState(legacy);
  assert.equal(h2.transactions.find((t) => t.id === 'x1').category, 'health');
  // new expense lands in health by itself
  const p = parseNaturalText('دفعت 300 كشف دكتور', { expenseCategories: st.expenseCategories, incomeCategories: st.incomeCategories, learnedKeywords: {}, hospitals: st.hospitals });
  assert.equal(p[0].category, 'health');
  // brain: move, rename, create
  const REF2 = new Date(2026, 11, 9, 12);
  st.transactions.push({ id: 'zz1', type: 'expense', amount: 80, date: '2026-12-08', description: 'فيتامين د', category: 'basics', subCategory: 'بقالة وطعام البيت', paymentMethod: 'cash' });
  const r1 = runLocalAnalyst('انقل فيتامين إلى بند الصحة', st, [], { refDate: REF2 });
  const a1 = r1.actions.find((a) => a.type === 'recategorize');
  assert.ok(a1 && a1.toCategoryId === 'health' && a1.txIds.includes('zz1'));
  const r2r = runLocalAnalyst('غير اسم بند الصحة الى الصحة والعلاج', st, [], { refDate: REF2 });
  assert.ok(r2r.actions.some((a) => a.type === 'rename_category' && a.categoryId === 'health'));
  const r3 = runLocalAnalyst('اعمل بند جديد اسمه سفر', st, [], { refDate: REF2 });
  assert.ok(r3.actions.some((a) => a.type === 'create_category' && a.name === 'سفر'));
  const r4 = runLocalAnalyst('لم يتم فصل بند الصحة', st, [], { refDate: REF2 });
  assert.ok(/مفصول/.test(r4.text));
});

test('33 monthlySchedule & Eligible Transaction Menu parsing', async () => {
  const { parseEppScheduleText, summarizeInstallmentsPortfolio } = await import('../www/js/installments.js');
  const txt = `Eligible Transaction Menu - Installment Program
4341xxxxxxxx842 VISA CREDIT GOLD PRIMARY 30/11/2026 Purchase,DUBAI PHONE 18M, CAIRO, EG 1111.11 367359924`;
  const r = parseEppScheduleText(txt, new Date(2026, 11, 10, 12));
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].tenorMonths, 18);
  assert.equal(r.items[0].monthlyAmount, 61.73);
  const s = summarizeInstallmentsPortfolio(r.items, new Date(2026, 11, 10, 12));
  assert.ok(Array.isArray(s.monthlySchedule) && s.monthlySchedule.length >= 1);
  assert.equal(s.monthlySchedule[0].totalMonthly, 61.73);
});

test('34 brain full access to all 6 tabs (installments, recurring obligations, ledger, work, settings)', async () => {
  const { buildFinancialContext, runLocalAnalyst, askHybridAssistant } = await import('../www/js/assistant.js');
  const { createUserSheetState, hydrateState } = await import('../www/js/storage.js');
  const st = hydrateState(createUserSheetState());
  const ref = new Date(2026, 11, 15, 12);
  st.creditInstallments = [
    { id: 'i1', name: 'ALARABY', monthlyAmount: 1923.61, tenorMonths: 18, startDate: '2025-07-12', cardLast4: '2019', dueDay: 25, paidMonths: [] },
    { id: 'i2', name: 'DUBAI PHONE - MAADI', monthlyAmount: 1055.55, tenorMonths: 18, startDate: '2026-09-01', cardLast4: '2019', dueDay: 25, paidMonths: ['2026-12'] }
  ];
  st.recurring = [
    { id: 'r1', type: 'expense', description: 'إيجار الشقة', amount: 5000, category: 'installments', dayOfMonth: 1, active: true }
  ];

  const ctx = buildFinancialContext(st, ref);
  const snap = ctx.compactForLLM;
  assert.deepEqual(snap.availableTabs, ['home', 'ledger', 'installments', 'analytics', 'income', 'settings']);
  assert.equal(snap.creditAndInstallments.ongoingCount, 2);
  assert.equal(snap.creditAndInstallments.paidInstallmentsThisMonth, 1055.55);
  assert.equal(snap.creditAndInstallments.unpaidInstallmentsThisMonth, 1923.61);
  assert.ok(Array.isArray(snap.creditAndInstallments.monthlySchedule) && snap.creditAndInstallments.monthlySchedule.length >= 1);
  assert.equal(snap.recurringObligations.totalMonthly, 5000);
  assert.equal(snap.recurringObligations.totalCombinedMonthlyCommitments, 7979.16);
  assert.ok(snap.ledgerOverview.recentTransactions.length > 0);
  assert.ok(snap.expenseCategoriesAll.some((c) => c.id === 'health'));
  assert.ok('balanceMode' in snap.settingsSummary);

  const off = runLocalAnalyst('مطلوب كام كل شهر أقساط والتزامات', st, [], { refDate: ref });
  assert.ok(/7,979\.16/.test(off.text));
  assert.ok(off.actions.some((a) => a.type === 'open_tab' && a.tab === 'installments'));

  st.settings.aiProvider = 'gemini';
  st.settings.aiApiKey = 'AIzaSyTestDummyKey1234567890';
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              reply: 'أقساطك والتزاماتك الشهر ده 7,979.16 ج.م.',
              followUpQuestion: 'تحب تسجّل سداد قسط العربي؟',
              quickReplies: ['نعم'],
              actions: [
                { type: 'mark_installment_paid', name: 'ALARABY' },
                { type: 'add_recurring', description: 'اشتراك النت', amount: 350, category: 'basics', dayOfMonth: 5 },
                { type: 'open_tab', tab: 'installments' }
              ]
            })
          }]
        }
      }]
    })
  });
  const cloud = await askHybridAssistant('إيه التزاماتي؟', st, [], { refDate: ref, fetchImpl: mockFetch });
  assert.ok(cloud.actions.some((a) => a.type === 'mark_installment_paid' && a.installmentId === 'i1'));
  assert.ok(cloud.actions.some((a) => a.type === 'add_recurring' && a.amount === 350));
  assert.ok(cloud.actions.some((a) => a.type === 'open_tab' && a.tab === 'installments'));
});

test('35 multi-year storage & periodic reports (monthly, quarterly, yearly) + 15k tx performance', async () => {
  const { buildPeriodReport, buildReportPlainText, buildPrintableReportHtml, getAvailableYears, getStorageStats } = await import('../www/js/reports.js');
  const { createUserSheetState, hydrateState } = await import('../www/js/storage.js');
  const st = hydrateState(createUserSheetState());
  const ref = new Date(2026, 11, 15, 12);

  // Month report (Dec 2026)
  const mRep = buildPeriodReport(st, { kind: 'month', year: 2026, periodIndex: 12 }, ref);
  assert.equal(mRep.summary.incomeCollected, 32305.1);
  assert.equal(mRep.summary.expenseTotal, 25483.85);
  assert.equal(mRep.comparison.hasPrev, true);

  // Quarter report (Q4 2026: Oct–Dec)
  const qRep = buildPeriodReport(st, { kind: 'quarter', year: 2026, periodIndex: 4 }, ref);
  assert.equal(qRep.months.length, 3);
  assert.equal(qRep.monthlyBreakdown.length, 3);
  assert.equal(qRep.summary.incomeCollected, 63172.71);
  assert.equal(qRep.summary.expenseTotal, 52135.06);

  // Year report (2026)
  const yRep = buildPeriodReport(st, { kind: 'year', year: 2026 }, ref);
  assert.equal(yRep.months.length, 12);
  assert.equal(yRep.summary.incomeCollected, 63172.71);
  assert.ok(buildReportPlainText(yRep).includes('التقرير السنوي 2026'));
  assert.ok(buildPrintableReportHtml(yRep).includes('<!DOCTYPE html>'));

  // Multi-year scale & speed check (15 years, 15,000 transactions)
  const bigTxs = [];
  for (let i = 0; i < 15000; i++) {
    const yr = 2012 + (i % 15);
    const mo = String((i % 12) + 1).padStart(2, '0');
    const dy = String((i % 28) + 1).padStart(2, '0');
    bigTxs.push({ id: `b_${i}`, date: `${yr}-${mo}-${dy}`, type: i % 5 === 0 ? 'income' : 'expense', amount: 250, category: i % 5 === 0 ? 'cases' : 'basics', description: 'test', paymentMethod: 'cash', status: 'settled' });
  }
  const bigState = { ...st, transactions: bigTxs };
  const t0 = Date.now();
  const yrs = getAvailableYears(bigTxs, ref);
  const bigRep = buildPeriodReport(bigState, { kind: 'year', year: 2020 }, ref);
  const dt = Date.now() - t0;
  assert.equal(yrs.length, 15);
  assert.equal(bigRep.summary.totalCount, 1000);
  assert.ok(dt < 500, `15k tx report took ${dt}ms`);
  const stats = getStorageStats(bigState);
  assert.equal(stats.txCount, 15000);
  assert.equal(stats.yearCount, 15);
});

test('36 What-If purchase/installment simulator detects peak relief delay', async () => {
  const { simulatePurchaseDecision } = await import('../www/js/installments.js');
  const ref = new Date(2026, 11, 15, 12);
  const existing = [
    { id: 'e1', name: 'Amazon EPP', monthlyAmount: 1104.66, tenorMonths: 3, startDate: '2026-09-06', dueDay: 25, paidMonths: [] },
    { id: 'e2', name: 'ALARABY', monthlyAmount: 1923.61, tenorMonths: 18, startDate: '2025-07-12', dueDay: 25, paidMonths: [] },
    { id: 'e3', name: 'DUBAI PHONE', monthlyAmount: 1412.72, tenorMonths: 36, startDate: '2026-02-07', dueDay: 25, paidMonths: [] }
  ];
  const sim = simulatePurchaseDecision(existing, {
    name: 'موبايل جديد',
    totalAmount: 18000,
    months: 12,
    startMonthOffset: 0,
    monthlyIncome: 30000,
    recurringTotal: 2000,
    refDate: ref
  });
  assert.equal(sim.monthlyAdded, 1500);
  assert.equal(sim.horizon.length, 12);
  assert.ok(sim.peakAfter > sim.peakBefore);
  assert.ok(sim.bestDelay && sim.bestDelay.delayMonths >= 1 && sim.bestDelay.savingsAtPeak > 1000);
});

test('37 CIB Pay & NFC contactless payment alerts parse accurately', async () => {
  const { parseReceiptText } = await import('../www/js/receipt.js');
  const r1 = parseReceiptText('CIB Pay: Payment of EGP 320.50 at CARREFOUR MAADI', { mode: 'auto' });
  assert.equal(r1.length, 1);
  assert.equal(r1[0].amount, 320.5);
  assert.equal(r1[0].paymentMethod, 'card');
  assert.equal(r1[0].category, 'basics');

  const r2 = parseReceiptText('تم الدفع بنجاح بمبلغ 450.00 جم عبر CIB Pay NFC لدى CHILLOUT', { mode: 'auto' });
  assert.equal(r2.length, 1);
  assert.equal(r2[0].amount, 450);
  assert.equal(r2[0].paymentMethod, 'card');
  assert.equal(r2[0].category, 'fuel');

  const r3 = parseReceiptText('CIB Pay: Paid EGP 185 at STARBUCKS ending 2019', { mode: 'auto' });
  assert.equal(r3.length, 1);
  assert.equal(r3[0].amount, 185);
  assert.equal(r3[0].paymentMethod, 'credit');
});

test('38 Close current month & start new month cycle (mid-day boundary, carry-over, archive, and undo)', async () => {
  const { createInitialState, hydrateState } = await import('../www/js/storage.js');
  const {
    computeAnalytics,
    closeCurrentMonthInState,
    reopenLastClosedMonthInState
  } = await import('../www/js/analytics.js');
  const { isCarryOverIncome } = await import('../www/js/planner.js');

  const st = createInitialState(false);
  st.transactions = [
    {
      id: 't_inc_1',
      date: '2026-12-10',
      type: 'income',
      amount: 10000,
      category: 'freelance',
      description: 'دفعة عميل',
      paymentMethod: 'instapay',
      status: 'settled',
      createdAt: '2026-12-10T10:00:00.000Z'
    },
    {
      id: 't_exp_1',
      date: '2026-12-28',
      type: 'expense',
      amount: 3500,
      category: 'basics',
      description: 'مصاريف الصبح قبل قفل الشهر',
      paymentMethod: 'cash',
      status: 'settled',
      createdAt: '2026-12-28T09:00:00.000Z'
    }
  ];

  const closeTime = new Date('2026-12-28T12:00:00.000Z');
  const before = computeAnalytics(st, 'month', 0, closeTime);
  assert.equal(before.cur.incomeCollected, 10000);
  assert.equal(before.cur.expense, 3500);
  assert.equal(before.cur.netCash, 6500);

  // Close month with carry-over enabled
  const { closedRecord, activeMonthCycle, carryOverTx } = closeCurrentMonthInState(st, {
    label: 'يناير 2027',
    carryOver: true,
    now: closeTime
  });

  assert.equal(closedRecord.incomeCollected, 10000);
  assert.equal(closedRecord.expense, 3500);
  assert.equal(closedRecord.netCash, 6500);
  assert.equal(closedRecord.carryOverAmount, 6500);
  assert.ok(carryOverTx && isCarryOverIncome(carryOverTx));
  assert.equal(activeMonthCycle.label, 'يناير 2027');
  assert.equal(st.closedMonths.length, 1);

  // Add a new expense on the SAME day after closing
  st.transactions.unshift({
    id: 't_exp_new',
    date: '2026-12-28',
    type: 'expense',
    amount: 200,
    category: 'fuel',
    description: 'بنزين في الشهر الجديد',
    paymentMethod: 'cash',
    status: 'settled',
    createdAt: '2026-12-28T15:00:00.000Z'
  });

  // New month only includes carry-over + post-close expense (NOT the 9:00 AM expense!)
  const after = computeAnalytics(st, 'month', 0, new Date('2026-12-28T16:00:00.000Z'));
  assert.equal(after.curRange.label, 'يناير 2027');
  assert.equal(after.cur.incomeCollected, 6500);
  assert.equal(after.cur.expense, 200);
  assert.equal(after.cur.netCash, 6300);

  // Previous month (offset = -1) maps to the archived closed month accurately
  const prev = computeAnalytics(st, 'month', -1, new Date('2026-12-28T16:00:00.000Z'));
  assert.equal(prev.cur.incomeCollected, 10000);
  assert.equal(prev.cur.expense, 3500);

  // Hydrate preserves closedMonths and activeMonthCycle
  const hydrated = hydrateState(JSON.parse(JSON.stringify(st)));
  assert.equal(hydrated.closedMonths.length, 1);
  assert.equal(hydrated.settings.activeMonthCycle.label, 'يناير 2027');

  // Undo / reopen restores previous calendar month and removes auto carry-over tx
  const reopened = reopenLastClosedMonthInState(hydrated);
  assert.ok(reopened);
  assert.equal(hydrated.closedMonths.length, 0);
  assert.equal(hydrated.settings.activeMonthCycle, null);
  assert.ok(!hydrated.transactions.some((t) => t.id === carryOverTx.id));
  const restored = computeAnalytics(hydrated, 'month', 0, new Date('2026-12-28T16:00:00.000Z'));
  assert.equal(restored.cur.incomeCollected, 10000);
  assert.equal(restored.cur.expense, 3700);
});

