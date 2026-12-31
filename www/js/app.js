/**
 * Mizan (ميزان) — Main Application Controller
 * Anesthesiologist Expense & Income Tracker (PWA + Capacitor Android)
 */

import {
  CURRENCIES,
  PAYMENT_METHODS,
  ANESTHESIA_TYPES,
  QUICK_EXAMPLES,
  ARABIC_MONTHS,
  ARABIC_WEEKDAYS,
  APPS_SCRIPT_TEMPLATE,
  defaultBucketForCategory,
  isWorkExpenseTx,
  isSalaryLoggedInMonth,
  resolveIncomeSource,
  SHEET_CATEGORY_ID_TO_NAME,
  AMBIGUOUS_LEARN_WORDS,
  detectSubCategory,
  baseSubCategory,
  toIsoDate,
  uid,
  buildDemoTransactions
} from './data.js';
import { icon } from './icons.js';
import {
  loadState,
  saveState,
  createInitialState,
  createUserSheetState,
  migrateWorkFoodSplit,
  triggerHaptic,
  syncNativeStatusBar,
  exportTextFile
} from './storage.js';
import { parseNaturalText, parseWithAI, normalizeArabic, classifyClause } from './parser.js';
import {
  preprocessImage,
  runLocalOcr,
  scanImageWithVisionAI,
  parseReceiptText,
  NON_TX_BANK_SMS_RX
} from './receipt.js';
import {
  parseDelimitedText,
  autoDetectColumns,
  mapRowsToTransactions,
  transactionsToCSV,
  buildSampleTemplateCSV,
  pullFromGoogleSheets,
  pushToGoogleSheets,
  fetchPublicGoogleSheetCsv
} from './sheets.js';
import {
  computeAnalytics,
  getPeriodRange,
  filterByRange,
  summarizeTransactions,
  fromIsoDate,
  suggestNextMonthLabel,
  closeCurrentMonthInState,
  reopenLastClosedMonthInState
} from './analytics.js';
import {
  renderCashflowChart,
  renderDonutChart,
  renderWeekdayChart,
  renderHospitalChart
} from './charts.js';
import {
  computeSmartPlan,
  splitIncomingPayout,
  normalizePcts,
  generateAICoachAdvice
} from './planner.js';
import {
  buildFinancialContext,
  buildProactiveBrief,
  askHybridAssistant,
  testAiConnection,
  cleanApiKey,
  DEFAULT_GEMINI_MODEL
} from './assistant.js';
import {
  computeInstallmentSchedule,
  mergeInstallmentsList,
  summarizeInstallmentsPortfolio,
  parseEppScheduleText,
  extractEppScheduleWithAI,
  simulatePurchaseDecision
} from './installments.js';
import {
  AR_MONTH_NAMES,
  AR_QUARTER_LABELS,
  getAvailableYears,
  getStorageStats,
  buildPeriodReport,
  buildReportPlainText,
  buildPrintableReportHtml
} from './reports.js';

// ============================================================================
// Application Runtime State
// ============================================================================
let state = null;
const ui = {
  tab: 'home', // 'home' | 'ledger' | 'installments' | 'analytics' | 'income' | 'settings' | 'assistant'
  homePeriod: 'month', // 'week' | 'month' | 'year'
  analyticsSub: 'overview', // 'overview' | 'plan' | 'reports'
  analyticsPeriod: 'month',
  analyticsOffset: 0,
  reportKind: 'month', // 'month' | 'quarter' | 'year'
  reportYear: new Date().getFullYear(),
  reportMonth: new Date().getMonth() + 1,
  reportQuarter: Math.floor(new Date().getMonth() / 3) + 1,
  bankAlertsEnabled: false,
  bankAlertsSmsOnly: false,
  pendingBankAlerts: [],
  incomePeriod: 'month',
  incomeOffset: 0,
  ledgerScope: 'month', // 'week' | 'month' | 'year' | 'all' | 'custom'
  ledgerOffset: 0,
  ledgerType: 'all', // 'all' | 'expense' | 'income' | 'pending'
  ledgerCategory: 'all',
  ledgerPayment: 'all',
  ledgerSourceKey: '',
  ledgerSourceLabel: '',
  ledgerSearch: '',
  ledgerCustomFrom: '',
  ledgerCustomTo: '',
  quickText: '',
  drafts: [],
  aiBusy: false,
  syncBusy: false,
  isRecording: false,
  modal: null,
  deferredInstallPrompt: null,
  showInstallBanner: false,
  selectedDonutCat: null,
  splitAmount: 3000,
  checkedOpps: null,
  aiCoachText: '',
  aiCoachBusy: false,
  chatBusy: false,
  chatInput: '',
  chatAttachment: null,
  chatPrevTab: 'home'
};

let recognition = null;
let lastDeletedSnapshot = null;

// ============================================================================
// Formatting & Escaping Helpers
// ============================================================================
function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toArabicDigits(str) {
  return String(str).replace(/\d/g, (d) => String.fromCharCode(0x0660 + Number(d)));
}

function formatNum(val, decimals = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '0';
  const hasFrac = Math.abs(n % 1) > 0.001;
  const digits = decimals > 0 ? decimals : (hasFrac ? 2 : 0);
  const formatted = n.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
  if (state?.settings?.numeralStyle === 'arabic') {
    return toArabicDigits(formatted).replace(/,/g, '٬').replace(/\./g, '٫');
  }
  return formatted;
}

function formatMoney(val, showSign = false) {
  const n = Number(val) || 0;
  const sym = state?.settings?.currencySymbol || 'ج.م';
  const absStr = formatNum(Math.abs(n));
  const sign = n < 0 ? '-' : (showSign && n > 0 ? '+' : '');
  return `\u200E${sign}${absStr}\u200E ${sym}`;
}

function formatCasesLabel(n) {
  const count = Number(n) || 0;
  if (count === 1) return 'حالة واحدة';
  if (count === 2) return 'حالتين';
  if (count >= 3 && count <= 10) return `${formatNum(count)} حالات`;
  return `${formatNum(count)} حالة`;
}

function formatFriendlyDate(iso) {
  const todayIso = toIsoDate(new Date());
  const yest = new Date();
  yest.setDate(yest.getDate() - 1);
  const yestIso = toIsoDate(yest);
  const dt = fromIsoDate(iso);
  const full = `${ARABIC_WEEKDAYS[dt.getDay()]}، ${formatNum(dt.getDate())} ${ARABIC_MONTHS[dt.getMonth()]}`;
  if (iso === todayIso) return `اليوم — ${formatNum(dt.getDate())} ${ARABIC_MONTHS[dt.getMonth()]}`;
  if (iso === yestIso) return `أمس — ${formatNum(dt.getDate())} ${ARABIC_MONTHS[dt.getMonth()]}`;
  if (dt.getFullYear() !== new Date().getFullYear()) return `${full} ${formatNum(dt.getFullYear())}`;
  return full;
}

function allCategories() {
  return [...state.expenseCategories, ...state.incomeCategories];
}

function getCat(id, type = null) {
  const list = type === 'income'
    ? state.incomeCategories
    : (type === 'expense' ? state.expenseCategories : allCategories());
  return list.find((c) => c.id === id)
    || allCategories().find((c) => c.id === id)
    || { id: 'basics', name: 'أساسيات ومعيشة', color: '#2D8A68', icon: 'cat_grocery', type: type || 'expense' };
}

function getPmName(id) {
  return PAYMENT_METHODS.find((p) => p.id === id)?.name || 'كاش';
}

function getAnesName(id) {
  return ANESTHESIA_TYPES.find((a) => a.id === id)?.name || '';
}

function hexAlpha(hex, alpha = 0.14) {
  const h = String(hex || '#0D6E6E').replace('#', '');
  if (h.length !== 6) return 'var(--primary-soft)';
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

// ============================================================================
// Theme Management
// ============================================================================
function applyTheme() {
  const pref = state?.settings?.theme || 'light';
  let isDark = pref === 'dark';
  if (pref === 'auto') {
    isDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  const meta = document.getElementById('meta-theme-color');
  if (meta) meta.setAttribute('content', isDark ? '#0D1413' : '#0D6E6E');
  syncNativeStatusBar(isDark);
}

// ============================================================================
// Toasts & Persistence Helpers
// ============================================================================
function showToast(message, { undoFn = null, duration = 3400 } = {}) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `
    <span>${esc(message)}</span>
    ${undoFn ? `<button type="button" class="toast-undo">تراجع</button>` : ''}
  `;
  if (undoFn) {
    el.querySelector('.toast-undo').addEventListener('click', () => {
      undoFn();
      el.remove();
    });
  }
  root.innerHTML = '';
  root.appendChild(el);
  setTimeout(() => {
    if (el.parentNode) el.remove();
  }, undoFn ? Math.max(duration, 5000) : duration);
}

async function persist(triggerAutoSync = false) {
  await saveState(state);
  if (triggerAutoSync && state.settings.sheetsAutoSync && state.settings.sheetsUrl) {
    try {
      await pushToGoogleSheets(
        state.settings.sheetsUrl,
        state.settings.sheetsToken,
        state.transactions,
        allCategories(),
        state.deletedIds
      );
      state.deletedIds = [];
      state.settings.lastSyncAt = new Date().toISOString();
      await saveState(state);
    } catch {
      // Silently stay offline-safe; user can push anytime when back online
    }
  }
}

function learnHospital(name) {
  const clean = String(name || '').trim();
  if (!clean || clean.length < 2) return;
  if (!state.hospitals.some((h) => normalizeArabic(h) === normalizeArabic(clean))) {
    state.hospitals.unshift(clean);
    if (state.hospitals.length > 30) state.hospitals.length = 30;
  }
}

function learnKeywordFromCorrection(description, category, type) {
  const norm = normalizeArabic(description || '');
  const words = norm.split(/\s+/).filter((w) => w.length >= 2 && !/^\d+$/.test(w));
  if (!words.length) return;
  // Prefer storing the contextual multi-word phrase (e.g. "غدا في الشغل") so generic words like "غدا" never poison other contexts!
  if (words.length >= 2 && words.length <= 5) {
    const phrase = words.join(' ');
    if (phrase.length >= 4) {
      state.learnedKeywords[phrase] = { category, type };
      return;
    }
  }
  const candidate = words.find((w) => w.length >= 3 && !AMBIGUOUS_LEARN_WORDS.has(w));
  if (candidate) {
    state.learnedKeywords[candidate] = { category, type };
  }
}

function addTransactions(list, toastLabel = null) {
  const now = new Date().toISOString();
  const added = [];
  for (const item of list) {
    const amt = Math.round((Number(item.amount) || 0) * 100) / 100;
    if (amt <= 0) continue;
    const txType = item.type === 'income' ? 'income' : 'expense';
    const txCat = item.category || (txType === 'income' ? 'cases' : 'basics');
    const txDesc = String(item.description || 'عملية').trim();
    const txSub = txType === 'income'
      ? ''
      : String(item.subCategory || detectSubCategory(txCat, txDesc) || '').trim();
    const tx = {
      id: uid('tx'),
      date: item.date || toIsoDate(new Date()),
      type: txType,
      amount: amt,
      category: txCat,
      subCategory: txSub,
      sheetCategory: txType === 'income' ? '' : String(item.sheetCategory || SHEET_CATEGORY_ID_TO_NAME[txCat] || getCat(txCat, 'expense').name),
      allocBucket: txType === 'income'
        ? ''
        : (item.allocBucket || defaultBucketForCategory(txCat, txDesc)),
      description: txDesc,
      paymentMethod: item.paymentMethod || 'cash',
      status: item.type === 'income' && item.status === 'pending' ? 'pending' : 'settled',
      hospital: item.type === 'income' ? String(item.hospital || '').trim() : '',
      anesthesiaType: item.type === 'income' ? String(item.anesthesiaType || '').trim() : '',
      caseCount: item.type === 'income' ? Math.max(0, Number(item.caseCount) || 0) : 0,
      incomeFrequency: txType === 'income'
        ? (txCat === 'salary' ? 'monthly' : (txCat === 'bonus' ? 'variable' : 'daily'))
        : '',
      collectedDate: item.status === 'pending' ? '' : (item.collectedDate || item.date || toIsoDate(new Date())),
      rawInput: String(item.rawInput || '').trim(),
      receiptThumb: item.receiptThumb ? String(item.receiptThumb) : '',
      createdAt: now,
      updatedAt: now
    };
    if (tx.hospital) learnHospital(tx.hospital);
    state.transactions.unshift(tx);
    added.push(tx);
  }
  state.transactions.sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
  triggerHaptic('medium');
  persist(true);
  showToast(toastLabel || (added.length === 1 ? `تم تسجيل "${added[0].description}"` : `تم تسجيل ${formatNum(added.length)} عمليات بنجاح`));
  return added;
}

function deleteTransaction(id) {
  const idx = state.transactions.findIndex((t) => t.id === id);
  if (idx === -1) return;
  const removed = state.transactions[idx];
  lastDeletedSnapshot = { tx: removed, idx };
  state.transactions.splice(idx, 1);
  if (!removed.id.startsWith('demo_')) {
    state.deletedIds.push(removed.id);
  }
  triggerHaptic('light');
  persist(true);
  render();
  showToast(`تم حذف "${removed.description}"`, {
    undoFn: () => {
      if (!lastDeletedSnapshot) return;
      state.transactions.splice(lastDeletedSnapshot.idx, 0, lastDeletedSnapshot.tx);
      state.deletedIds = state.deletedIds.filter((d) => d !== lastDeletedSnapshot.tx.id);
      lastDeletedSnapshot = null;
      persist(true);
      render();
    }
  });
}

function settlePending(id, paymentMethod = null, collectedDate = toIsoDate(new Date())) {
  const tx = state.transactions.find((t) => t.id === id);
  if (!tx) return;
  tx.status = 'settled';
  tx.collectedDate = collectedDate;
  if (paymentMethod) tx.paymentMethod = paymentMethod;
  tx.updatedAt = new Date().toISOString();
  triggerHaptic('medium');
  persist(true);
  render();
  showToast(`تم تحصيل ${formatMoney(tx.amount)} (${tx.hospital || tx.description}) ✓`);
}

// ============================================================================
// Natural Language Quick-Entry Parsing & Voice
// ============================================================================
function updateLiveDrafts() {
  const text = ui.quickText.trim();
  if (!text) {
    ui.drafts = [];
    renderDraftsContainer();
    return;
  }
  ui.drafts = parseNaturalText(text, {
    expenseCategories: state.expenseCategories,
    incomeCategories: state.incomeCategories,
    learnedKeywords: state.learnedKeywords,
    hospitals: state.hospitals
  });
  renderDraftsContainer();
}

function syncQuickTextareaValue() {
  const ta = document.getElementById('quick-textarea');
  if (!ta) return false;
  if (ta.value !== ui.quickText) {
    ui.quickText = ta.value;
    autoResizeTextarea(ta);
    updateLiveDrafts();
    return true;
  }
  return false;
}

async function runAiParse() {
  syncQuickTextareaValue();
  const text = ui.quickText.trim();
  if (!text) return;
  ui.aiBusy = true;
  renderDraftsContainer();
  try {
    const res = await parseWithAI(text, state.settings, {
      expenseCategories: state.expenseCategories,
      incomeCategories: state.incomeCategories,
      learnedKeywords: state.learnedKeywords,
      hospitals: state.hospitals
    });
    if (res.length) {
      ui.drafts = res;
      showToast(`تم التحليل بالذكاء الاصطناعي (${formatNum(res.length)})`);
    } else {
      showToast('لم يتم العثور على مبالغ في النص');
    }
  } catch (err) {
    showToast(`تعذر الاتصال بـ AI — تم استخدام المحلل المحلي (${err.message})`);
    updateLiveDrafts();
  } finally {
    ui.aiBusy = false;
    renderDraftsContainer();
  }
}

function commitDrafts() {
  // Catch any late Android IME predictive/composition text committed on blur right before Save!
  syncQuickTextareaValue();
  if (!ui.drafts.length) return;
  const valid = ui.drafts.filter((d) => Number(d.amount) > 0);
  if (!valid.length) {
    showToast('أدخل مبلغاً صحيحاً قبل الحفظ');
    return;
  }
  // Learn any manual category adjustments made inside preview
  for (const d of valid) {
    if (d._userEditedCategory) {
      learnKeywordFromCorrection(d.description, d.category, d.type);
    }
  }
  addTransactions(valid);
  ui.quickText = '';
  ui.drafts = [];
  state.settings.showExampleChips = false;
  persist(false);
  render();
}

async function toggleVoiceInput() {
  const nativeSpeech = window.Capacitor?.Plugins?.NativeSpeech;
  if (nativeSpeech && typeof nativeSpeech.listen === 'function') {
    if (ui.isRecording) return;
    ui.isRecording = true;
    updateMicBtn();
    triggerHaptic('light');
    try {
      const res = await nativeSpeech.listen({
        language: 'ar-EG',
        prompt: 'قول المصروف أو الدخل (مثال: صرفت 400 بنزين)'
      });
      const transcript = String(res?.text || '').trim();
      if (transcript) {
        const baseText = ui.quickText ? `${ui.quickText.trim()} ` : '';
        ui.quickText = `${baseText}${transcript}`.trim();
        const ta = document.getElementById('quick-textarea');
        if (ta) {
          ta.value = ui.quickText;
          autoResizeTextarea(ta);
        }
        updateLiveDrafts();
      }
    } catch (err) {
      const msg = String(err?.message || err || '');
      if (msg.includes('PERMISSION_DENIED')) {
        showToast('يرجى السماح بإذن الميكروفون من إعدادات التطبيق');
      } else if (msg.includes('NO_SPEECH_APP')) {
        showToast('لا يوجد محرك تعرف صوتي — استخدم ميكروفون كيبورد Gboard');
      } else {
        showToast('تعذر التقاط الصوت — حاول مرة أخرى');
      }
    } finally {
      ui.isRecording = false;
      updateMicBtn();
    }
    return;
  }

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    showToast('الإدخال الصوتي غير مدعوم في هذا المتصفح — استخدم ميكروفون كيبورد أندرويد (Gboard) مباشرة!');
    const ta = document.getElementById('quick-textarea');
    if (ta) ta.focus();
    return;
  }
  if (ui.isRecording && recognition) {
    recognition.stop();
    ui.isRecording = false;
    updateMicBtn();
    return;
  }
  try {
    recognition = new SR();
    recognition.lang = 'ar-EG';
    recognition.interimResults = true;
    recognition.continuous = false;
    const baseText = ui.quickText ? `${ui.quickText.trim()} ` : '';
    recognition.onstart = () => {
      ui.isRecording = true;
      updateMicBtn();
      triggerHaptic('light');
    };
    recognition.onresult = (event) => {
      let transcript = '';
      for (let i = 0; i < event.results.length; i++) {
        transcript += event.results[i][0].transcript;
      }
      ui.quickText = `${baseText}${transcript}`.trim();
      const ta = document.getElementById('quick-textarea');
      if (ta) {
        ta.value = ui.quickText;
        autoResizeTextarea(ta);
      }
      updateLiveDrafts();
    };
    recognition.onerror = () => {
      ui.isRecording = false;
      updateMicBtn();
      showToast('تعذر التقاط الصوت — تأكد من إذن الميكروفون أو استخدم ميكروفون الكيبورد');
    };
    recognition.onend = () => {
      ui.isRecording = false;
      updateMicBtn();
    };
    recognition.start();
  } catch {
    ui.isRecording = false;
    updateMicBtn();
  }
}

function updateMicBtn() {
  const btn = document.getElementById('voice-btn');
  if (btn) btn.classList.toggle('recording', ui.isRecording);
}

function autoResizeTextarea(ta) {
  ta.style.height = 'auto';
  ta.style.height = `${Math.min(160, Math.max(44, ta.scrollHeight))}px`;
}

// ============================================================================
// Shared UI Fragments
// ============================================================================
function renderTxRow(tx, { showDate = false } = {}) {
  const cat = getCat(tx.category, tx.type);
  const isPending = tx.type === 'income' && tx.status === 'pending';
  const amtCls = isPending ? 'pending' : tx.type;
  const prefix = tx.type === 'income' ? '+' : '-';
  const dt = fromIsoDate(tx.date);
  const shortDate = `${formatNum(dt.getDate())} ${ARABIC_MONTHS[dt.getMonth()]}`;

  return `
    <button type="button" class="tx-row" data-open-tx="${esc(tx.id)}">
      <div class="tx-icon" style="background:${hexAlpha(cat.color, 0.14)};color:${cat.color}">
        ${icon(cat.icon)}
      </div>
      <div class="tx-body">
        <div class="tx-title">${esc(tx.description)}</div>
        <div class="tx-meta">
          <span>${esc(cat.name)}${tx.type === 'expense' && tx.subCategory && baseSubCategory(tx.subCategory) !== cat.name ? ` · ${esc(tx.subCategory)}` : ''}</span>
          ${tx.hospital ? `<span class="tx-tag hosp">${esc(tx.hospital)}</span>` : ''}
          ${tx.caseCount > 0 ? `<span class="tx-tag">${formatCasesLabel(tx.caseCount)}</span>` : ''}
          ${isPending ? `<span class="tx-tag pending">آجل</span>` : ''}
          ${tx.receiptThumb ? `<span class="tx-tag">إيصال</span>` : ''}
          ${showDate ? `<span>• ${shortDate}</span>` : ''}
        </div>
      </div>
      <div class="tx-right">
        <span class="tx-amt ${amtCls} num">\u200E${prefix}${formatNum(tx.amount)}\u200E ${esc(state.settings.currencySymbol)}</span>
        <span class="tx-pm">${esc(getPmName(tx.paymentMethod))}</span>
      </div>
    </button>
  `;
}

function renderGroupedTransactions(txs) {
  if (!txs.length) {
    return `
      <div class="card empty-state">
        <strong>لا توجد عمليات مطابقة</strong>
        <span>جرّب تغيير الفلتر أو اكتب مصروف جديد في الصفحة الرئيسية</span>
      </div>
    `;
  }
  const groups = new Map();
  for (const t of txs) {
    if (!groups.has(t.date)) groups.set(t.date, []);
    groups.get(t.date).push(t);
  }
  return [...groups.entries()].map(([dateIso, list]) => {
    const dayExp = list.filter((x) => x.type === 'expense').reduce((a, x) => a + x.amount, 0);
    const dayInc = list.filter((x) => x.type === 'income' && x.status !== 'pending').reduce((a, x) => a + x.amount, 0);
    const rightBits = [];
    if (dayInc > 0) rightBits.push(`<span style="color:var(--income)" class="num">+${formatNum(dayInc)}</span>`);
    if (dayExp > 0) rightBits.push(`<span style="color:var(--expense)" class="num">-${formatNum(dayExp)}</span>`);
    return `
      <section class="day-group">
        <div class="day-header">
          <span>${formatFriendlyDate(dateIso)}</span>
          <span style="display:flex;gap:8px">${rightBits.join('')}</span>
        </div>
        <div class="tx-list">
          ${list.map((t) => renderTxRow(t)).join('')}
        </div>
      </section>
    `;
  }).join('');
}

function renderDemoBanner() {
  if (!state.settings.isDemoData) return '';
  return `
    <div class="demo-banner">
      <span><strong>وضع المعاينة:</strong> معروض بيانات تجريبية لفريلانسر عشان تشوف التحليلات.</span>
      <div class="demo-banner-actions">
        <button type="button" class="btn btn-xs btn-primary" data-action="open-import">استيراد Google Sheets</button>
        <button type="button" class="btn btn-xs btn-outline" data-action="clear-demo">ابدأ ببياناتي</button>
      </div>
    </div>
  `;
}

// ============================================================================
// Top Bar & Bottom Navigation
// ============================================================================
function renderChrome() {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const hasCloudAi = state.settings.aiProvider !== 'local' && Boolean((state.settings.aiApiKey || '').trim());
  const titles = {
    home: ['ميزان', 'للفريلانسرز'],
    ledger: ['السجل', `${formatNum(state.transactions.length)} عملية مسجّلة`],
    analytics: ['تحليل الأنماط', 'أسبوعي • شهري • سنوي'],
    income: ['الدخل والشغل', 'الحالات • النبطشيات • المستحقات'],
    settings: ['البيانات والإعدادات', 'Google Sheets • الميزانيات'],
    assistant: ['عقل ميزان', hasCloudAi ? `محلل مالي • هجين (${state.settings.aiProvider === 'gemini' ? 'Gemini' : 'OpenAI'})` : 'محلل مالي ذكي • أوفلاين']
  };
  const [t, sub] = titles[ui.tab] || titles.home;

  const periodSwitch = ui.tab === 'home' ? `
    <div class="segmented" role="tablist" aria-label="الفترة">
      ${[['week', 'أسبوع'], ['month', 'شهر'], ['year', 'سنة']].map(([k, lbl]) => `
        <button type="button" role="tab" aria-selected="${ui.homePeriod === k}"
                class="${ui.homePeriod === k ? 'active' : ''}" data-home-period="${k}">${lbl}</button>
      `).join('')}
    </div>
  ` : '';

  const aiBtnHtml = ui.tab === 'home' ? `
    <button type="button" class="topbar-ai-btn" id="open-assistant-btn" title="عقل ميزان — المحلل المالي والشات" aria-label="المحلل المالي" style="padding:0 8px">
      ${icon('brain')}
      <span class="ai-dot ${hasCloudAi ? 'cloud' : ''}"></span>
    </button>
  ` : `
    <button type="button" class="topbar-ai-btn ${ui.tab === 'assistant' ? 'active' : ''}" id="open-assistant-btn" title="عقل ميزان — المحلل المالي والشات" aria-label="المحلل المالي">
      ${icon('brain')}
      <span>${ui.tab === 'assistant' ? 'رجوع' : 'المحلل'}</span>
      <span class="ai-dot ${hasCloudAi ? 'cloud' : ''}"></span>
    </button>
  `;

  document.getElementById('topbar').innerHTML = `
    <div class="topbar-inner">
      <div class="brand">
        <div class="brand-mark">${icon('brand')}</div>
        <div>
          <h1 class="brand-title">${t}</h1>
          <span class="brand-sub">${sub}</span>
        </div>
      </div>
      <div class="topbar-actions">
        ${periodSwitch}
        ${aiBtnHtml}
        <button type="button" class="icon-btn" id="theme-toggle" title="${isDark ? 'الوضع النهاري' : 'وضع النبطشية الليلي'}" aria-label="تبديل المظهر">
          ${icon(isDark ? 'sun' : 'moon')}
        </button>
      </div>
    </div>
  `;

  document.getElementById('open-assistant-btn')?.addEventListener('click', () => {
    triggerHaptic('light');
    if (ui.tab === 'assistant') {
      ui.tab = ui.chatPrevTab || 'home';
    } else {
      ui.chatPrevTab = ui.tab;
      ui.tab = 'assistant';
    }
    window.location.hash = ui.tab;
    window.scrollTo({ top: 0, behavior: 'instant' });
    render();
  });

  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    const nowDark = document.documentElement.getAttribute('data-theme') === 'dark';
    state.settings.theme = nowDark ? 'light' : 'dark';
    applyTheme();
    persist(false);
    renderChrome();
  });

  document.querySelectorAll('[data-home-period]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.homePeriod = btn.dataset.homePeriod;
      triggerHaptic('light');
      render();
    });
  });

  const pendingCount = state.transactions.filter((t) => t.type === 'income' && t.status === 'pending').length;
  const instPortNav = summarizeInstallmentsPortfolio(state.creditInstallments || [], new Date());
  const navItems = [
    ['home', 'الرئيسية', 'home', 0],
    ['ledger', 'السجل', 'ledger', 0],
    ['installments', 'الأقساط', 'credit', instPortNav.ongoingCount],
    ['analytics', 'التحليلات', 'analytics', 0],
    ['income', 'الشغل', 'income', pendingCount],
    ['settings', 'الشيت', 'settings', 0]
  ];

  document.getElementById('bottom-nav').innerHTML = `
    <div class="bottom-nav-inner">
      ${navItems.map(([id, label, ic, badge]) => `
        <button type="button" class="nav-item ${ui.tab === id ? 'active' : ''}" data-nav="${id}" aria-current="${ui.tab === id ? 'page' : 'false'}">
          ${icon(ic)}
          <span>${label}</span>
          ${badge > 0 ? `<span class="nav-badge num">${formatNum(badge)}</span>` : ''}
        </button>
      `).join('')}
    </div>
  `;

  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.tab = btn.dataset.nav;
      window.location.hash = ui.tab;
      triggerHaptic('light');
      window.scrollTo({ top: 0, behavior: 'instant' });
      render();
    });
  });

  // FAB on ledger and income tabs
  const fabSlot = document.getElementById('fab-slot');
  if (ui.tab === 'ledger' || ui.tab === 'income') {
    fabSlot.innerHTML = `
      <button type="button" class="fab" id="fab-add" aria-label="إضافة عملية جديدة" title="إضافة عملية جديدة">
        ${icon('plus')}
      </button>
    `;
    document.getElementById('fab-add').addEventListener('click', () => {
      openTxModal(null, ui.tab === 'income' ? 'income' : 'expense');
    });
  } else {
    fabSlot.innerHTML = '';
  }
}

let bankAlertsSyncBusy = false;
const processedBankAlertIds = new Set();

async function syncNativeBankAlerts({ rerender = true } = {}) {
  const plugin = window.Capacitor?.Plugins?.BankAlerts;
  if (!plugin || bankAlertsSyncBusy) return;
  bankAlertsSyncBusy = true;
  try {
    const st = await plugin.isEnabled();
    ui.bankAlertsEnabled = Boolean(st?.enabled);
    if (typeof st?.smsOnly === 'boolean') ui.bankAlertsSmsOnly = st.smsOnly;

    // 1. Atomically take & auto-save alerts the user already confirmed from the Android notification shade!
    let autoSaved = 0;
    const takeFn = typeof plugin.takeConfirmedAlerts === 'function'
      ? () => plugin.takeConfirmedAlerts()
      : (typeof plugin.getConfirmedAlerts === 'function' ? () => plugin.getConfirmedAlerts() : null);

    if (takeFn) {
      const confRes = await takeFn();
      const confAlerts = Array.isArray(confRes?.alerts) ? confRes.alerts : [];
      if (confAlerts.length) {
        const toAdd = [];
        const clearIds = [];
        for (const a of confAlerts) {
          if (!a?.id || processedBankAlertIds.has(a.id)) continue;
          processedBankAlertIds.add(a.id);
          clearIds.push(a.id);
          const parsed = parseReceiptText(a.text || a.combined || '', {
            expenseCategories: state.expenseCategories,
            incomeCategories: state.incomeCategories,
            learnedKeywords: state.learnedKeywords,
            hospitals: state.hospitals
          });
          if (parsed && parsed.length) toAdd.push(...parsed);
        }
        if (clearIds.length && typeof plugin.takeConfirmedAlerts !== 'function') {
          await plugin.clearConfirmedAlerts({ ids: clearIds }).catch(() => {});
        }
        if (toAdd.length) {
          autoSaved = toAdd.length;
          addTransactions(toAdd, `✓ تم حفظ ${formatNum(toAdd.length)} معاملة مؤكدة من الإشعارات`);
        }
      }
    }

    // 2. Sync still-pending alerts (that weren't confirmed or dismissed from the notification shade yet)
    const res = await plugin.getPendingAlerts();
    const rawAlerts = Array.isArray(res?.alerts) ? res.alerts : [];
    const liveIds = new Set(rawAlerts.map((a) => a?.id).filter(Boolean));
    // Remove any in-memory alert that was already dismissed/confirmed from notification shade
    ui.pendingBankAlerts = ui.pendingBankAlerts.filter((a) => String(a.alertId || '').startsWith('test_') || liveIds.has(a.alertId));

    const existingIds = new Set(ui.pendingBankAlerts.map((a) => a.alertId));
    let added = 0;
    for (const a of rawAlerts) {
      if (!a?.id || existingIds.has(a.id)) continue;
      const parsed = parseReceiptText(a.text || a.combined || '', {
        expenseCategories: state.expenseCategories,
        incomeCategories: state.incomeCategories,
        learnedKeywords: state.learnedKeywords,
        hospitals: state.hospitals
      });
      if (parsed && parsed.length) {
        for (const tx of parsed) {
          ui.pendingBankAlerts.push({
            alertId: a.id,
            title: a.title || 'إشعار بنكي',
            rawText: a.text || a.combined || '',
            tx
          });
          added++;
        }
      } else {
        plugin.clearPendingAlerts({ ids: [a.id] }).catch(() => {});
      }
    }
    if (rerender && !autoSaved && (added > 0 || ui.tab === 'settings')) render();
  } catch { /* ignore in web mode */ } finally {
    bankAlertsSyncBusy = false;
  }
}

function enqueueTestBankAlert() {
  const today = new Date().toISOString().slice(0, 10);
  const sample = `تم استخدام بطاقتكم الائتمانية المنتهية ب 1234 بمبلغ 450.00 جم لدى CHILLOUT بتاريخ ${today}`;
  const parsed = parseReceiptText(sample, {
    expenseCategories: state.expenseCategories,
    incomeCategories: state.incomeCategories,
    learnedKeywords: state.learnedKeywords,
    hospitals: state.hospitals
  });
  if (parsed?.length) {
    ui.pendingBankAlerts.unshift({
      alertId: uid('test_ba'),
      title: 'CIB Bank (تجربة)',
      rawText: sample,
      tx: parsed[0]
    });
    ui.tab = 'home';
    window.location.hash = 'home';
    render();
    showToast('وصل إشعار بنكي تجريبي في الرئيسية — اضغط تأكيد للتسجيل ✓');
  }
}

// ============================================================================
// TAB 1: HOME (Quick Natural-Language Entry + Summary + Recent)
// ============================================================================
function renderHomeView(root) {
  const analytics = computeAnalytics(state, ui.homePeriod, 0);
  const { cur, curRange, allPendingTotal, allPending, insights } = analytics;
  const cap = ui.homePeriod === 'week' ? state.settings.weeklyBudget : (ui.homePeriod === 'month' ? state.settings.monthlyBudget : 0);
  const capUsed = cur.expenseCash;
  const capPct = cap > 0 ? Math.round((capUsed / cap) * 100) : 0;
  const capBarCls = capPct >= 98 ? 'over' : (capPct >= 75 ? 'warn' : '');
  const recentTxs = state.transactions.slice(0, 8);
  const topInsight = insights[0];

  const bankAlertsHtml = ui.pendingBankAlerts.length ? `
    <section class="card" style="border:1.5px solid var(--primary);background:var(--primary-soft,#eef7f6);margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
        <div>
          <strong style="font-size:0.92rem;color:var(--primary)">📩 إشعارات بنكية جديدة (${formatNum(ui.pendingBankAlerts.length)})</strong>
          <div style="font-size:0.72rem;color:var(--text-muted)">اتقرأت تلقائياً من إشعارات البنك — اضغط تأكيد للتسجيل</div>
        </div>
        ${ui.pendingBankAlerts.length > 1 ? `<button type="button" class="btn btn-xs btn-primary" id="ba-confirm-all">✓ تأكيد الكل</button>` : ''}
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">
        ${ui.pendingBankAlerts.map((item, idx) => {
          const t = item.tx;
          const cat = getCat(t.category, t.type);
          return `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;background:var(--surface,#fff);border-radius:10px;border:1px solid var(--border)">
              <div style="min-width:0;flex:1">
                <div style="font-size:0.84rem;font-weight:700">${esc(t.description || item.title)}</div>
                <div style="font-size:0.74rem;color:var(--text-muted)">
                  <b class="num" style="color:${t.type === 'income' ? 'var(--income)' : 'var(--expense)'}">${formatMoney(t.amount)}</b>
                  · ${esc(cat.name)} · ${esc(getPmName(t.paymentMethod))}
                </div>
              </div>
              <div style="display:flex;gap:5px;flex-shrink:0">
                <button type="button" class="btn btn-xs btn-primary" data-ba-ok="${idx}">✓ تأكيد</button>
                <button type="button" class="btn btn-xs btn-outline" data-ba-edit="${idx}">تعديل</button>
                <button type="button" class="btn btn-xs btn-outline" data-ba-drop="${idx}" style="color:var(--expense)">✕</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </section>
  ` : '';

  const isIosSafari = /iPhone|iPad|iPod/i.test(navigator.userAgent || '') && !window.navigator.standalone && !window.matchMedia?.('(display-mode: standalone)').matches;
  const installBanner = ui.showInstallBanner ? `
    <div class="install-banner">
      <span>ثبّت <strong>ميزان</strong> على شاشة موبايلك للاستخدام السريع أوفلاين.</span>
      <button type="button" class="btn btn-xs btn-primary" id="btn-pwa-install">تثبيت الآن</button>
    </div>
  ` : (isIosSafari && !localStorage.getItem('mizan_ios_tip_dismissed') ? `
    <div class="install-banner" style="align-items:flex-start;gap:8px">
      <span style="font-size:0.78rem;line-height:1.5">📱 <strong>لتثبيت ميزان على الآيفون:</strong> اضغط زر المشاركة <b>(⬆️)</b> تحت في Safari ثم اختر <b>«إضافة إلى الشاشة الرئيسية»</b>.</span>
      <button type="button" class="btn btn-xs btn-outline" id="btn-ios-tip-close">فهمت</button>
    </div>
  ` : '');

  const welcomeCardHtml = state.transactions.length === 0 ? `
    <section class="card" style="border:1.5px dashed var(--primary);background:var(--primary-soft,#eef7f6)">
      <div style="font-weight:800;font-size:0.95rem;color:var(--primary);margin-bottom:6px">👋 أهلاً بك في ميزان للفريلانسرز!</div>
      <div style="font-size:0.8rem;color:var(--text-secondary);line-height:1.65">
        نسخة نظيفة تماماً وخاصة بك — كل بياناتك محفوظة محلياً على جهازك:<br/>
        • <b>1) سجّل بالكتابة أو الصوت:</b> اكتب مثلاً «صرفت 300 بنزين» أو «استلمت 5000 من عميل تصميم».<br/>
        • <b>2) نظّم أقساطك:</b> افتح تبويب <b>الأقساط</b> وارفع صورة شيت البنك لتعرف مطلوب كام كل شهر.<br/>
        • <b>3) اسأل «عقل ميزان»:</b> اضغط زر <b>المحلل</b> فوق لتحليل مصاريفك والتزاماتك فوراً.
      </div>
    </section>
  ` : '';

  const budgetHtml = cap > 0 ? `
    <div class="card card-tight">
      <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:7px;font-size:0.81rem">
        <span><strong>ميزانية ${ui.homePeriod === 'week' ? 'الأسبوع' : 'الشهر'} (كاش وبنوك)</strong></span>
        <span class="num" style="color:${capPct >= 98 ? 'var(--expense)' : 'var(--text-secondary)'};font-weight:700">
          ${formatNum(capUsed)} / ${formatNum(cap)} ${esc(state.settings.currencySymbol)} (${formatNum(capPct)}%)
        </span>
      </div>
      <div class="progress-track">
        <div class="progress-fill ${capBarCls}" style="width:${Math.min(100, capPct)}%"></div>
      </div>
      <div style="display:flex;justify-content:space-between;margin-top:6px;font-size:0.72rem;color:var(--text-muted)">
        <span>${cap >= capUsed ? `متبقي ${formatMoney(cap - capUsed)}` : `تجاوز بـ ${formatMoney(capUsed - cap)}`}</span>
        <span>${cur.expenseCredit > 0 ? `+ كريديت مؤجل ${formatMoney(cur.expenseCredit)}` : `متوسط يومي ${formatMoney(analytics.dailyAvgExpense)}`}</span>
      </div>
    </div>
  ` : '';

  const isAfterAll = state.settings.balanceMode === 'all' && cur.expenseCredit > 0;
  const mainRemaining = isAfterAll ? cur.net : cur.netCash;
  const periodTitle = ui.homePeriod === 'week'
    ? `الأسبوع (${curRange.label})`
    : (ui.homePeriod === 'year' ? curRange.label : curRange.label);
  const mainLabel = cur.expenseCredit > 0
    ? (isAfterAll
      ? `الباقي بعد كل المصاريف والكريديت — ${periodTitle}`
      : `الفلوس الباقية معاك (كاش وبنوك) — ${periodTitle}`)
    : `إجمالي الفلوس الباقية بعد المصاريف — ${periodTitle}`;
  const mainRate = cur.incomeCollected > 0
    ? Math.round((mainRemaining / cur.incomeCollected) * 100)
    : 0;

  const monthSnapshot = ui.homePeriod === 'week' ? computeAnalytics(state, 'month', 0).cur : null;
  const homeOutlook = computeSmartPlan(state).monthOutlook;
  const hasOutlookPending = (homeOutlook.pendingSalaryTotal > 0 || homeOutlook.pendingInstallmentsTotal > 0);
  const outlookParts = [];
  if (homeOutlook.pendingSalaryTotal > 0) outlookParts.push(`<b class="num" style="color:#A7F3D0">+${formatNum(homeOutlook.pendingSalaryTotal)}</b> مرتب`);
  if (homeOutlook.pendingInstallmentsTotal > 0) outlookParts.push(`<b class="num" style="color:#FCD58B">−${formatNum(homeOutlook.pendingInstallmentsTotal)}</b> أقساط`);
  const outlookProjected = isAfterAll ? homeOutlook.projectedNetAfterAll : homeOutlook.projectedCashBeforeDeferred;

  const thirdMetric = cur.expenseCredit > 0 && allPendingTotal === 0
    ? { jump: 'ledger-exp', lbl: 'كريديت (مؤجل)', val: cur.expenseCredit, warn: true }
    : { jump: 'income', lbl: `مستحقات آجلة (${formatNum(allPending.length)})`, val: allPendingTotal, warn: allPendingTotal > 0 };

  root.innerHTML = `
    <div class="view-stack">
      ${installBanner}
      ${bankAlertsHtml}
      ${welcomeCardHtml}
      ${renderDemoBanner()}

      <section class="hero-balance" aria-label="إجمالي الفلوس الباقية بعد المصاريف">
        <div class="hb-top">
          <div style="min-width:0">
            <span class="hb-label">${esc(mainLabel)}</span>
            <strong class="hb-net num">${formatMoney(mainRemaining, false)}</strong>
          </div>
          ${cur.incomeCollected > 0 ? `<span class="hb-badge num">متبقي ${formatNum(mainRate)}%</span>` : ''}
        </div>
        ${cur.expenseCredit > 0 ? `
          <button type="button" class="hb-after-bar" id="btn-toggle-bal-mode" title="اضغط لتبديل الرقم الرئيسي">
            <span>
              ${isAfterAll
                ? `الكاش الفعلي في إيدك والبنك: <strong class="num">${formatMoney(cur.netCash)}</strong>`
                : `بعد سداد الكريديت يتبقى: <strong class="num" style="color:#FCD58B">${formatMoney(cur.net)}</strong>`}
            </span>
            <span class="hb-swap-tag">تبديل ⇄</span>
          </button>
        ` : ''}
        <div class="hb-metrics">
          <button type="button" class="hb-metric" data-jump="income">
            <span class="hb-m-lbl">إجمالي الدخل</span>
            <span class="hb-m-val num">${formatMoney(cur.incomeCollected)}</span>
          </button>
          <button type="button" class="hb-metric" data-jump="ledger-exp">
            <span class="hb-m-lbl">${isAfterAll ? 'كل المصاريف' : (cur.expenseCredit > 0 ? 'مصاريف مدفوعة' : 'المصاريف')}</span>
            <span class="hb-m-val num">${formatMoney(isAfterAll ? cur.expense : cur.expenseCash)}</span>
          </button>
          <button type="button" class="hb-metric" data-jump="${thirdMetric.jump}">
            <span class="hb-m-lbl">${thirdMetric.lbl}</span>
            <span class="hb-m-val num ${thirdMetric.warn ? 'warn' : ''}">${formatMoney(thirdMetric.val)}</span>
          </button>
        </div>
        ${cur.expenseCredit > 0 && allPendingTotal > 0 ? `
          <div style="margin-top:8px;font-size:0.71rem;opacity:0.86">كريديت مؤجل: <strong class="num">${formatMoney(cur.expenseCredit)}</strong> • إجمالي المصاريف: <strong class="num">${formatMoney(cur.expense)}</strong></div>
        ` : ''}
        ${monthSnapshot ? `
          <div style="margin-top:8px;padding-top:7px;border-top:1px dashed rgba(255,255,255,0.18);font-size:0.72rem;opacity:0.9;display:flex;justify-content:space-between;flex-wrap:wrap;gap:4px">
            <span>إجمالي الباقي هذا الشهر: <strong class="num">${formatMoney(monthSnapshot.netCash)}</strong></span>
            ${monthSnapshot.expenseCredit > 0 ? `<span>بعد الكريديت: <strong class="num">${formatMoney(monthSnapshot.net)}</strong></span>` : ''}
          </div>
        ` : ''}
        ${hasOutlookPending ? `
          <button type="button" id="btn-hero-outlook" style="margin-top:8px;width:100%;padding:7px 10px;border-radius:10px;border:1px solid rgba(255,255,255,0.18);background:rgba(255,255,255,0.1);color:#fff;font-family:inherit;font-size:0.71rem;display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;cursor:pointer;text-align:right">
            <span>منتظر هذا الشهر: ${outlookParts.join(' | ')}</span>
            <span style="white-space:nowrap">متوقع <strong class="num">${formatMoney(outlookProjected)}</strong> ←</span>
          </button>
        ` : ''}
        ${ui.homePeriod === 'month' ? `
          <div style="margin-top:9px;padding-top:8px;border-top:1px dashed rgba(255,255,255,0.18);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <span style="font-size:0.7rem;opacity:0.86">
              ${curRange.isCustomCycle ? `📅 دورة مخصصة منذ ${esc(curRange.startIso)}` : `📅 ${esc(curRange.label)}`}
              ${(state.closedMonths?.length || 0) > 0 ? ` • ${formatNum(state.closedMonths.length)} شهر مقفول` : ''}
            </span>
            <button type="button" id="btn-close-month-home" style="padding:5px 11px;border-radius:999px;border:1px solid rgba(255,255,255,0.32);background:rgba(255,255,255,0.14);color:#fff;font-family:inherit;font-size:0.72rem;font-weight:700;cursor:pointer">
              🔒 قفل الشهر وبدء شهر جديد
            </button>
          </div>
        ` : ''}
      </section>

      <section class="quick-card" aria-label="تسجيل سريع بالكتابة أو بصورة">
        <div class="quick-label-row">
          <span class="quick-label">${icon('spark')} سجّل بالكتابة أو بصورة</span>
          <div style="display:flex;gap:8px;align-items:center">
            <button type="button" class="btn-link" id="btn-scan-header" style="display:inline-flex;align-items:center;gap:4px"><span style="width:14px;height:14px;display:inline-flex">${icon('image')}</span> من صورة</button>
            <button type="button" class="btn-link" id="btn-manual-open">+ يدوي</button>
          </div>
        </div>
        <div class="quick-input-wrap">
          <textarea id="quick-textarea" class="quick-textarea" rows="1"
            autocomplete="on" autocorrect="on" autocapitalize="sentences" spellcheck="true"
            placeholder="مثال: صرفت 400 بنزين وقهوة ب 50 — أو استلمت 5000 من عميل تصميم">${esc(ui.quickText)}</textarea>
          <div class="quick-input-btns">
            <button type="button" id="scan-img-btn" class="mic-btn" title="إضافة عمليات من صورة / فاتورة / سكرين شوت" aria-label="إضافة من صورة">
              ${icon('camera')}
            </button>
            <button type="button" id="voice-btn" class="mic-btn ${ui.isRecording ? 'recording' : ''}" title="إدخال صوتي" aria-label="إدخال صوتي">
              ${icon('mic')}
            </button>
            <button type="button" id="quick-save-mini" class="submit-mini" title="حفظ" aria-label="حفظ" ${ui.drafts.length ? '' : 'disabled'}>
              ${icon('check')}
            </button>
          </div>
        </div>
        <div class="example-strip" aria-label="أمثلة سريعة">
          ${QUICK_EXAMPLES.map((ex) => `
            <button type="button" class="example-chip" data-example="${esc(ex)}">${esc(ex)}</button>
          `).join('')}
        </div>
        <div id="drafts-container"></div>
      </section>

      ${budgetHtml}

      ${(() => {
        const today = new Date();
        const todayNoon = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12, 0, 0);
        const mRange = getPeriodRange('month', 0, {
          weekStart: state.settings.weekStart ?? 6,
          refDate: today,
          activeMonthCycle: state.settings.activeMonthCycle || null,
          closedMonths: state.closedMonths || []
        });
        const remDays = Math.max(1, Math.floor((mRange.end - todayNoon) / 86400000) + 1);
        const mCur = ui.homePeriod === 'month' ? cur : computeAnalytics(state, 'month', 0).cur;
        const baseLeft = isAfterAll ? mCur.net : mCur.netCash;
        const safeDay = baseLeft > 0 ? Math.floor(baseLeft / remDays) : 0;
        const safeLabel = isAfterAll ? 'بعد سداد الكريديت' : 'من الكاش الحالي';
        return `
          <button type="button" class="safe-daily-strip" data-jump="plan" id="home-plan-strip">
            <span class="safe-daily-main">
              <span class="safe-daily-lbl">سقف الصرف اليومي الآمن (${safeLabel} • متبقي ${formatNum(remDays)} يوم)</span>
              <span class="safe-daily-val num">${baseLeft > 0 ? `≈ ${formatMoney(safeDay)} / يوم` : 'الرصيد المتاح 0 — راجع خطتك'}</span>
            </span>
            <span class="safe-daily-cta">الخطة والتحويش ←</span>
          </button>
        `;
      })()}

      ${(() => {
        const hasCloud = state.settings.aiProvider !== 'local' && Boolean((state.settings.aiApiKey || '').trim());
        const quickScore = buildFinancialContext(state).health;
        return `
          <section class="home-analyst-card" id="home-analyst-card" aria-label="عقل ميزان — المحلل المالي">
            <div class="home-analyst-head">
              <div class="home-analyst-title">
                <div class="home-analyst-avatar">${icon('brain')}</div>
                <div style="min-width:0">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                    <strong style="font-size:0.84rem">عقل ميزان • المحلل المالي</strong>
                    <span class="chat-source-tag ${hasCloud ? 'cloud' : ''}">${hasCloud ? 'هجين ✨' : 'أوفلاين ⚡'} • ${formatNum(quickScore.score)}/100</span>
                  </div>
                  <div style="font-size:0.71rem;color:var(--text-secondary)">اسأله عن مصاريفك أو اختبر قرار شراء — وبيسألك عشان يضبط خطتك</div>
                </div>
              </div>
              <button type="button" class="btn btn-primary btn-xs" id="btn-home-open-chat" style="flex-shrink:0">فتح الشات</button>
            </div>
            <div class="home-analyst-chips">
              <button type="button" class="home-analyst-chip" data-home-ask="حلل مصاريفي بالكامل">🔍 فحص مالي شامل</button>
              <button type="button" class="home-analyst-chip" data-home-ask="أقدر أشتري بـ 3000؟">🛒 أقدر أشتري بـ 3000؟</button>
              <button type="button" class="home-analyst-chip" data-home-ask="ملخص مصادر الدخل">💼 مصادر الدخل</button>
              <button type="button" class="home-analyst-chip" data-home-ask="خطة التحويش">📈 خطة التحويش</button>
            </div>
          </section>
        `;
      })()}

      ${topInsight ? `
        <button type="button" class="insight-strip ${topInsight.tone}" style="text-align:right;width:100%" data-jump="analytics">
          <span class="insight-dot"></span>
          <span style="flex:1">
            <strong>${esc(topInsight.title)}:</strong>
            <span style="color:var(--text-secondary)"> ${esc(topInsight.body)}</span>
          </span>
          <span style="color:var(--primary);font-size:0.75rem;font-weight:700;flex-shrink:0">التفاصيل</span>
        </button>
      ` : ''}

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">آخر العمليات</h2>
            <span class="card-sub">اضغط على أي عملية للتعديل أو التحصيل</span>
          </div>
          <button type="button" class="btn-link" data-jump="ledger">عرض الكل</button>
        </div>
        ${recentTxs.length ? `
          <div class="tx-list tx-list-embedded">
            ${recentTxs.map((t) => renderTxRow(t, { showDate: true })).join('')}
          </div>
        ` : `<div class="empty-state"><strong>السجل فارغ</strong><span>اكتب أول مصروف أو حالة في المربع بالأعلى</span></div>`}
      </section>
    </div>
  `;

  // Wire events — bulletproof Android IME / predictive keyboard / voice sync
  const ta = document.getElementById('quick-textarea');
  if (ta) {
    autoResizeTextarea(ta);
    let imePoll = null;
    const stopImePoll = () => {
      if (imePoll) { clearInterval(imePoll); imePoll = null; }
    };
    const handleQuickSync = () => {
      if (ta.value !== ui.quickText) {
        ui.quickText = ta.value;
        autoResizeTextarea(ta);
        updateLiveDrafts();
      }
    };
    ta.addEventListener('input', handleQuickSync);
    ta.addEventListener('compositionupdate', () => setTimeout(handleQuickSync, 0));
    ta.addEventListener('compositionend', () => setTimeout(handleQuickSync, 0));
    ta.addEventListener('keyup', handleQuickSync);
    ta.addEventListener('change', handleQuickSync);
    ta.addEventListener('focus', () => {
      stopImePoll();
      imePoll = setInterval(() => {
        if (document.activeElement !== ta || !document.body.contains(ta)) {
          stopImePoll();
          return;
        }
        handleQuickSync();
      }, 220);
    });
    ta.addEventListener('blur', () => {
      stopImePoll();
      handleQuickSync();
    });
    ta.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && ui.drafts.length) {
        e.preventDefault();
        commitDrafts();
      }
    });
  }

  document.getElementById('btn-toggle-bal-mode')?.addEventListener('click', () => {
    state.settings.balanceMode = state.settings.balanceMode === 'all' ? 'cash' : 'all';
    triggerHaptic('light');
    persist(false);
    render();
  });
  document.getElementById('btn-hero-outlook')?.addEventListener('click', () => {
    ui.tab = 'analytics';
    ui.analyticsSub = 'plan';
    triggerHaptic('light');
    render();
  });
  document.getElementById('btn-home-open-chat')?.addEventListener('click', () => {
    ui.chatPrevTab = 'home';
    ui.tab = 'assistant';
    window.location.hash = 'assistant';
    triggerHaptic('light');
    window.scrollTo({ top: 0, behavior: 'instant' });
    render();
  });
  root.querySelectorAll('[data-home-ask]').forEach((b) => {
    b.addEventListener('click', () => {
      const q = b.dataset.homeAsk;
      ui.chatPrevTab = 'home';
      ui.tab = 'assistant';
      window.location.hash = 'assistant';
      triggerHaptic('light');
      render();
      if (q) setTimeout(() => sendAssistantMessage(q), 40);
    });
  });
  document.getElementById('btn-close-month-home')?.addEventListener('click', openCloseMonthModal);
  document.getElementById('scan-img-btn')?.addEventListener('click', () => openImageScanModal());
  document.getElementById('btn-scan-header')?.addEventListener('click', () => openImageScanModal());
  document.getElementById('voice-btn')?.addEventListener('click', toggleVoiceInput);
  document.getElementById('quick-save-mini')?.addEventListener('click', commitDrafts);
  document.getElementById('btn-manual-open')?.addEventListener('click', () => openTxModal(null, 'expense'));
  ta?.addEventListener('paste', (e) => {
    const items = [...(e.clipboardData?.items || [])];
    const imgFiles = items
      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter(Boolean);
    if (imgFiles.length) {
      e.preventDefault();
      openImageScanModal(imgFiles);
      return;
    }
    setTimeout(syncQuickTextareaValue, 0);
  });
  document.getElementById('btn-pwa-install')?.addEventListener('click', async () => {
    if (!ui.deferredInstallPrompt) return;
    ui.deferredInstallPrompt.prompt();
    await ui.deferredInstallPrompt.userChoice;
    ui.deferredInstallPrompt = null;
    ui.showInstallBanner = false;
    render();
  });

  root.querySelectorAll('[data-example]').forEach((chip) => {
    chip.addEventListener('click', () => {
      ui.quickText = chip.dataset.example;
      if (ta) {
        ta.value = ui.quickText;
        autoResizeTextarea(ta);
        ta.focus();
      }
      updateLiveDrafts();
      triggerHaptic('light');
    });
  });

  root.querySelectorAll('[data-jump]').forEach((el) => {
    el.addEventListener('click', () => {
      const target = el.dataset.jump;
      if (target === 'ledger-exp') {
        ui.tab = 'ledger';
        ui.ledgerType = 'expense';
        ui.ledgerScope = ui.homePeriod;
        ui.ledgerOffset = 0;
      } else if (target === 'plan') {
        ui.tab = 'analytics';
        ui.analyticsSub = 'plan';
      } else if (target === 'analytics') {
        ui.tab = 'analytics';
        ui.analyticsSub = 'overview';
      } else {
        ui.tab = target;
      }
      render();
    });
  });

  const clearNativeIds = (ids) => {
    const plugin = window.Capacitor?.Plugins?.BankAlerts;
    if (plugin && ids.length) plugin.clearPendingAlerts({ ids }).catch(() => {});
  };
  root.querySelector('#ba-confirm-all')?.addEventListener('click', () => {
    const items = [...ui.pendingBankAlerts];
    if (!items.length) return;
    ui.pendingBankAlerts = [];
    clearNativeIds(items.map((x) => x.alertId));
    addTransactions(items.map((x) => x.tx), `✓ تم تسجيل ${formatNum(items.length)} عمليات من إشعارات البنك`);
  });
  root.querySelectorAll('[data-ba-ok]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.baOk);
      const item = ui.pendingBankAlerts[idx];
      if (!item) return;
      ui.pendingBankAlerts.splice(idx, 1);
      clearNativeIds([item.alertId]);
      addTransactions([item.tx], `✓ تم تسجيل «${item.tx.description || item.title}»`);
    });
  });
  root.querySelectorAll('[data-ba-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.baEdit);
      const item = ui.pendingBankAlerts[idx];
      if (!item) return;
      ui.pendingBankAlerts.splice(idx, 1);
      clearNativeIds([item.alertId]);
      openTxModal(item.tx);
    });
  });
  root.querySelectorAll('[data-ba-drop]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.baDrop);
      const item = ui.pendingBankAlerts[idx];
      if (!item) return;
      ui.pendingBankAlerts.splice(idx, 1);
      clearNativeIds([item.alertId]);
      render();
    });
  });

  root.querySelector('#btn-ios-tip-close')?.addEventListener('click', () => {
    try { localStorage.setItem('mizan_ios_tip_dismissed', '1'); } catch {}
    render();
  });
  bindCommonActions(root);
  renderDraftsContainer();
}

function draftPlacementPill(d) {
  if (!d || d.type !== 'expense') return '';
  const bk = d.allocBucket || defaultBucketForCategory(d.category, d.description || '');
  const sub = baseSubCategory(d.subCategory || detectSubCategory(d.category, d.description || ''));
  const styleMap = {
    pro: { lbl: 'شغل', bg: 'rgba(13,110,110,0.12)', fg: '#0D6E6E' },
    fuel: { lbl: 'بنزين مستقل', bg: 'rgba(2,132,199,0.13)', fg: '#0284C7' },
    leisure: { lbl: 'رفاهية', bg: 'rgba(109,89,122,0.14)', fg: '#6D597A' },
    needs: { lbl: 'أساسيات', bg: 'rgba(45,138,104,0.13)', fg: '#2D8A68' }
  };
  const st = styleMap[bk] || styleMap.needs;
  const subTxt = sub && sub !== 'بنزين سيارة' ? ` · ${sub}` : '';
  return `<span class="draft-place-pill" style="display:inline-flex;align-items:center;gap:4px;font-size:0.68rem;font-weight:700;padding:2px 8px;border-radius:999px;background:${st.bg};color:${st.fg};white-space:nowrap">${esc(st.lbl)}${esc(subTxt)}</span>`;
}

function renderDraftsContainer() {
  const box = document.getElementById('drafts-container');
  const miniBtn = document.getElementById('quick-save-mini');
  if (miniBtn) miniBtn.disabled = ui.drafts.length === 0;
  if (!box) return;

  if (!ui.quickText.trim()) {
    box.innerHTML = '';
    return;
  }

  const hasAi = state.settings.aiProvider !== 'local' && Boolean(state.settings.aiApiKey);
  if (!ui.drafts.length) {
    box.innerHTML = `
      <div class="drafts-box">
        <div class="drafts-head">
          <span>اكتب المبلغ مع الوصف (مثال: <code>250 بنزين</code> أو <code>200 غدا في الشغل</code>)</span>
          ${hasAi ? `<button type="button" class="btn btn-xs btn-soft" id="btn-ai-parse" ${ui.aiBusy ? 'disabled' : ''}>${ui.aiBusy ? 'جاري التحليل...' : 'تحليل بـ AI'}</button>` : ''}
        </div>
      </div>
    `;
    document.getElementById('btn-ai-parse')?.addEventListener('click', runAiParse);
    return;
  }

  const totalExp = ui.drafts.filter((d) => d.type === 'expense').reduce((a, d) => a + (Number(d.amount) || 0), 0);
  const totalInc = ui.drafts.filter((d) => d.type === 'income').reduce((a, d) => a + (Number(d.amount) || 0), 0);

  box.innerHTML = `
    <div class="drafts-box">
      <div class="drafts-head">
        <span>تم فهم ${formatNum(ui.drafts.length)} ${ui.drafts.length === 1 ? 'عملية' : (ui.drafts.length === 2 ? 'عمليتين' : 'عمليات')} — تصنيف تلقائي (قابل للتعديل)</span>
        ${hasAi ? `<button type="button" class="btn btn-xs btn-soft" id="btn-ai-parse" ${ui.aiBusy ? 'disabled' : ''}>${ui.aiBusy ? 'جاري...' : 'تحسين بـ AI'}</button>` : ''}
      </div>
      ${ui.drafts.map((d, idx) => {
        const cats = d.type === 'income' ? state.incomeCategories : state.expenseCategories;
        const typeLbl = d.type === 'expense' ? 'مصروف' : (d.status === 'pending' ? 'آجل' : 'دخل');
        const typeCls = d.type === 'expense' ? 'expense' : (d.status === 'pending' ? 'pending' : 'income');
        return `
          <div class="draft-item" data-didx="${idx}">
            <div class="draft-row-top">
              <button type="button" class="draft-type-btn ${typeCls}" data-dtoggle="${idx}" title="اضغط للتبديل بين مصروف / دخل / آجل">${typeLbl}</button>
              <input type="text" class="draft-desc-in" data-dfield="description" value="${esc(d.description)}" aria-label="الوصف" />
              <input type="number" step="any" min="0" class="draft-amt-in num" data-dfield="amount" value="${esc(d.amount)}" aria-label="المبلغ" />
              <button type="button" class="draft-rm" data-drm="${idx}" aria-label="إزالة">${icon('x')}</button>
            </div>
            <div class="draft-row-meta">
              <select class="draft-select" data-dfield="category" aria-label="الفئة">
                ${cats.map((c) => `<option value="${esc(c.id)}" ${c.id === d.category ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
              </select>
              <select class="draft-select" data-dfield="paymentMethod" aria-label="طريقة الدفع">
                ${PAYMENT_METHODS.map((p) => `<option value="${esc(p.id)}" ${p.id === d.paymentMethod ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
              </select>
              <input type="date" class="draft-date-in" data-dfield="date" value="${esc(d.date)}" aria-label="التاريخ" />
              ${d.type === 'income' ? `
                <input type="text" class="draft-hosp-in" data-dfield="hospital" value="${esc(d.hospital)}" placeholder="العميل / الشركة..." list="hosp-datalist" />
              ` : `<div class="draft-place-slot" data-dplace="${idx}" style="display:flex;align-items:center">${draftPlacementPill(d)}</div>`}
            </div>
          </div>
        `;
      }).join('')}
      <datalist id="hosp-datalist">
        ${state.hospitals.map((h) => `<option value="${esc(h)}"></option>`).join('')}
      </datalist>
      <div class="drafts-footer">
        <div style="font-size:0.76rem;color:var(--text-muted);display:flex;gap:10px;flex-wrap:wrap">
          ${totalExp > 0 ? `<span style="color:var(--expense);font-weight:700" class="num">صرف: ${formatMoney(totalExp)}</span>` : ''}
          ${totalInc > 0 ? `<span style="color:var(--income);font-weight:700" class="num">دخل: ${formatMoney(totalInc)}</span>` : ''}
        </div>
        <div style="display:flex;gap:6px">
          <button type="button" class="btn btn-sm btn-outline" id="btn-clear-drafts">مسح</button>
          <button type="button" class="btn btn-sm btn-primary" id="btn-save-drafts">
            ${icon('check')} تسجيل ${ui.drafts.length > 1 ? `الكل (${formatNum(ui.drafts.length)})` : ''}
          </button>
        </div>
      </div>
    </div>
  `;

  box.querySelector('#btn-ai-parse')?.addEventListener('click', runAiParse);
  box.querySelector('#btn-save-drafts')?.addEventListener('click', commitDrafts);
  box.querySelector('#btn-clear-drafts')?.addEventListener('click', () => {
    ui.quickText = '';
    ui.drafts = [];
    const ta = document.getElementById('quick-textarea');
    if (ta) { ta.value = ''; autoResizeTextarea(ta); }
    renderDraftsContainer();
  });

  box.querySelectorAll('[data-drm]').forEach((b) => {
    b.addEventListener('click', () => {
      ui.drafts.splice(Number(b.dataset.drm), 1);
      renderDraftsContainer();
    });
  });

  box.querySelectorAll('[data-dtoggle]').forEach((b) => {
    b.addEventListener('click', () => {
      const d = ui.drafts[Number(b.dataset.dtoggle)];
      if (!d) return;
      if (d.type === 'expense') {
        d.type = 'income';
        d.status = 'settled';
        d.category = 'cases';
      } else if (d.status !== 'pending') {
        d.status = 'pending';
      } else {
        d.type = 'expense';
        d.status = 'settled';
        const cls = classifyClause(d.description || '', {
          expenseCategories: state.expenseCategories,
          incomeCategories: state.incomeCategories,
          learnedKeywords: state.learnedKeywords
        });
        d.category = cls.type === 'expense' ? cls.category : 'basics';
        d.allocBucket = defaultBucketForCategory(d.category, d.description || '');
        d.subCategory = detectSubCategory(d.category, d.description || '');
        d.sheetCategory = SHEET_CATEGORY_ID_TO_NAME[d.category] || '';
      }
      renderDraftsContainer();
    });
  });

  box.querySelectorAll('.draft-item').forEach((row) => {
    const idx = Number(row.dataset.didx);
    row.querySelectorAll('[data-dfield]').forEach((inp) => {
      const evt = inp.tagName === 'SELECT' || inp.type === 'date' ? 'change' : 'input';
      inp.addEventListener(evt, () => {
        const d = ui.drafts[idx];
        if (!d) return;
        const f = inp.dataset.dfield;
        d[f] = f === 'amount' ? parseFloat(inp.value) || 0 : inp.value;
        if (f === 'description' && d.type === 'expense' && !d._userEditedCategory) {
          const cls = classifyClause(d.description || '', {
            expenseCategories: state.expenseCategories,
            incomeCategories: state.incomeCategories,
            learnedKeywords: state.learnedKeywords
          });
          if (cls.type === 'expense') {
            d.category = cls.category;
            d.allocBucket = cls.allocBucket || defaultBucketForCategory(d.category, d.description || '');
            d.subCategory = cls.subCategory || detectSubCategory(d.category, d.description || '');
            d.sheetCategory = cls.sheetCategory || SHEET_CATEGORY_ID_TO_NAME[d.category] || '';
            const catSel = row.querySelector('[data-dfield="category"]');
            if (catSel) catSel.value = d.category;
            const slot = row.querySelector(`[data-dplace="${idx}"]`);
            if (slot) slot.innerHTML = draftPlacementPill(d);
          }
        } else if (f === 'category') {
          d._userEditedCategory = true;
          if (d.type === 'expense') {
            d.allocBucket = defaultBucketForCategory(d.category, d.description);
            d.subCategory = detectSubCategory(d.category, d.description || '');
            d.sheetCategory = SHEET_CATEGORY_ID_TO_NAME[d.category] || '';
            const slot = row.querySelector(`[data-dplace="${idx}"]`);
            if (slot) slot.innerHTML = draftPlacementPill(d);
          }
        }
      });
    });
  });
}

// ============================================================================
// TAB 2: LEDGER (Full Searchable & Filterable Transactions)
// ============================================================================
function renderLedgerView(root) {
  let rangeLabel = 'كل الفترات';
  let filtered = [...state.transactions];

  if (ui.ledgerScope === 'week' || ui.ledgerScope === 'month' || ui.ledgerScope === 'year') {
    const r = getPeriodRange(ui.ledgerScope, ui.ledgerOffset, {
      weekStart: state.settings.weekStart,
      activeMonthCycle: state.settings.activeMonthCycle || null,
      closedMonths: state.closedMonths || []
    });
    rangeLabel = r.label;
    filtered = filterByRange(filtered, r.startIso, r.endIso, {
      startedAt: r.startedAt,
      endedAt: r.endedAt
    });
  } else if (ui.ledgerScope === 'custom') {
    if (ui.ledgerCustomFrom) filtered = filtered.filter((t) => t.date >= ui.ledgerCustomFrom);
    if (ui.ledgerCustomTo) filtered = filtered.filter((t) => t.date <= ui.ledgerCustomTo);
  }

  if (ui.ledgerType === 'expense') filtered = filtered.filter((t) => t.type === 'expense');
  else if (ui.ledgerType === 'work') filtered = filtered.filter((t) => isWorkExpenseTx(t));
  else if (ui.ledgerType === 'fuel') filtered = filtered.filter((t) => t.type === 'expense' && (t.category === 'fuel' || t.allocBucket === 'fuel'));
  else if (ui.ledgerType === 'income') filtered = filtered.filter((t) => t.type === 'income');
  else if (ui.ledgerType === 'pending') filtered = filtered.filter((t) => t.type === 'income' && t.status === 'pending');

  if (ui.ledgerCategory !== 'all') filtered = filtered.filter((t) => t.category === ui.ledgerCategory);
  if (ui.ledgerPayment !== 'all') filtered = filtered.filter((t) => (t.paymentMethod || 'cash') === ui.ledgerPayment);
  if (ui.ledgerSourceKey) {
    filtered = filtered.filter((t) => t.type === 'income' && resolveIncomeSource(t).key === ui.ledgerSourceKey);
  }

  if (ui.ledgerSearch.trim()) {
    const q = normalizeArabic(ui.ledgerSearch);
    filtered = filtered.filter((t) => {
      const cat = getCat(t.category, t.type).name;
      const hay = normalizeArabic(`${t.description} ${t.hospital} ${cat} ${getPmName(t.paymentMethod)} ${t.amount} ${t.date}`);
      return hay.includes(q);
    });
  }

  const sum = summarizeTransactions(filtered);

  root.innerHTML = `
    <div class="view-stack">
      <div class="search-wrap">
        ${icon('search')}
        <input type="search" id="ledger-search" class="search-input"
               placeholder="ابحث بالوصف، المستشفى، الفئة، المبلغ..." value="${esc(ui.ledgerSearch)}" />
      </div>

      <div class="stepper-bar">
        <div class="segmented">
          ${[['week', 'أسبوع'], ['month', 'شهر'], ['year', 'سنة'], ['all', 'الكل'], ['custom', 'مخصص']].map(([k, l]) => `
            <button type="button" class="${ui.ledgerScope === k ? 'active' : ''}" data-lscope="${k}">${l}</button>
          `).join('')}
        </div>
        ${['week', 'month', 'year'].includes(ui.ledgerScope) ? `
          <div class="period-nav">
            <button type="button" id="l-prev" aria-label="السابق">${icon('chevRight')}</button>
            <span class="period-nav-label">${esc(rangeLabel)}</span>
            <button type="button" id="l-next" aria-label="التالي" ${ui.ledgerOffset >= 0 ? 'disabled' : ''}>${icon('chevLeft')}</button>
          </div>
        ` : ''}
      </div>

      ${ui.ledgerScope === 'custom' ? `
        <div class="form-grid-2 card card-tight">
          <div class="field">
            <label for="l-from">من تاريخ</label>
            <input type="date" id="l-from" class="input" value="${esc(ui.ledgerCustomFrom)}" />
          </div>
          <div class="field">
            <label for="l-to">إلى تاريخ</label>
            <input type="date" id="l-to" class="input" value="${esc(ui.ledgerCustomTo)}" />
          </div>
        </div>
      ` : ''}

      <div class="chip-row">
        ${[['all', 'الكل'], ['expense', 'مصاريف'], ['work', 'مصاريف الشغل'], ['fuel', 'بنزين'], ['income', 'دخل'], ['pending', 'آجل / مستحق']].map(([k, l]) => `
          <button type="button" class="chip ${ui.ledgerType === k ? 'active' : ''}" data-ltype="${k}">${l}</button>
        `).join('')}
        <select id="l-cat" class="draft-select" style="padding:6px 10px;border-radius:999px" aria-label="فلتر الفئة">
          <option value="all">كل الفئات</option>
          <optgroup label="مصاريف">
            ${state.expenseCategories.map((c) => `<option value="${esc(c.id)}" ${ui.ledgerCategory === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </optgroup>
          <optgroup label="دخل">
            ${state.incomeCategories.map((c) => `<option value="${esc(c.id)}" ${ui.ledgerCategory === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </optgroup>
        </select>
        <select id="l-pm" class="draft-select" style="padding:6px 10px;border-radius:999px" aria-label="فلتر الدفع">
          <option value="all">كل طرق الدفع</option>
          ${PAYMENT_METHODS.map((p) => `<option value="${esc(p.id)}" ${ui.ledgerPayment === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
        </select>
      </div>

      ${ui.ledgerSourceKey ? `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 12px;border-radius:10px;background:var(--primary-soft);color:var(--primary-ink);font-size:0.78rem;font-weight:700">
          <span>المصدر المحدد: ${esc(ui.ledgerSourceLabel || ui.ledgerSourceKey)}</span>
          <button type="button" class="btn-link" id="l-clear-src" style="font-size:0.76rem">إلغاء الفلتر ×</button>
        </div>
      ` : ''}

      <div class="ledger-summary">
        <div>
          <span class="ls-lbl">الدخل (${formatNum(sum.incomeCount)})</span>
          <span class="ls-val num" style="color:var(--income)">+${formatNum(sum.incomeCollected)}</span>
        </div>
        <div>
          <span class="ls-lbl">المصاريف (${formatNum(sum.expenseCount)})</span>
          <span class="ls-val num" style="color:var(--expense)">-${formatNum(sum.expense)}</span>
        </div>
        <div>
          <span class="ls-lbl">الصافي (${formatNum(sum.totalCount)})</span>
          <span class="ls-val num" style="color:${sum.net >= 0 ? 'var(--primary-ink)' : 'var(--expense)'}">${formatMoney(sum.net, true)}</span>
        </div>
      </div>

      <div id="ledger-list-wrap">
        ${renderGroupedTransactions(filtered)}
      </div>
    </div>
  `;

  const searchEl = document.getElementById('ledger-search');
  searchEl?.addEventListener('input', () => {
    ui.ledgerSearch = searchEl.value;
    const pos = searchEl.selectionStart;
    renderLedgerView(root);
    const next = document.getElementById('ledger-search');
    if (next) { next.focus(); next.setSelectionRange(pos, pos); }
  });

  root.querySelectorAll('[data-lscope]').forEach((b) => {
    b.addEventListener('click', () => { ui.ledgerScope = b.dataset.lscope; ui.ledgerOffset = 0; render(); });
  });
  document.getElementById('l-prev')?.addEventListener('click', () => { ui.ledgerOffset--; render(); });
  document.getElementById('l-next')?.addEventListener('click', () => { if (ui.ledgerOffset < 0) { ui.ledgerOffset++; render(); } });
  document.getElementById('l-from')?.addEventListener('change', (e) => { ui.ledgerCustomFrom = e.target.value; render(); });
  document.getElementById('l-to')?.addEventListener('change', (e) => { ui.ledgerCustomTo = e.target.value; render(); });
  root.querySelectorAll('[data-ltype]').forEach((b) => {
    b.addEventListener('click', () => {
      ui.ledgerType = b.dataset.ltype;
      if (ui.ledgerType !== 'income' && ui.ledgerType !== 'pending') {
        ui.ledgerSourceKey = '';
        ui.ledgerSourceLabel = '';
      }
      render();
    });
  });
  document.getElementById('l-clear-src')?.addEventListener('click', () => {
    ui.ledgerSourceKey = '';
    ui.ledgerSourceLabel = '';
    render();
  });
  document.getElementById('l-cat')?.addEventListener('change', (e) => { ui.ledgerCategory = e.target.value; render(); });
  document.getElementById('l-pm')?.addEventListener('change', (e) => { ui.ledgerPayment = e.target.value; render(); });

  bindCommonActions(root);
}

// ============================================================================
// TAB 3: ANALYTICS (Weekly / Monthly / Yearly Spending Patterns)
// ============================================================================
function renderAnalyticsSubtabs() {
  return `
    <div class="subtab-bar" role="tablist" aria-label="أقسام التحليلات">
      <button type="button" role="tab" aria-selected="${ui.analyticsSub === 'overview'}" class="subtab-btn ${ui.analyticsSub === 'overview' ? 'active' : ''}" data-asub="overview">
        ${icon('analytics')}
        <span>تحليل الصرف</span>
      </button>
      <button type="button" role="tab" aria-selected="${ui.analyticsSub === 'plan'}" class="subtab-btn ${ui.analyticsSub === 'plan' ? 'active' : ''}" data-asub="plan">
        ${icon('target')}
        <span>الخطة والتحويش</span>
      </button>
      <button type="button" role="tab" aria-selected="${ui.analyticsSub === 'reports'}" class="subtab-btn ${ui.analyticsSub === 'reports' ? 'active' : ''}" data-asub="reports">
        ${icon('sheet')}
        <span>التقارير</span>
      </button>
    </div>
  `;
}

function bindAnalyticsSubtabs(root) {
  root.querySelectorAll('[data-asub]').forEach((b) => {
    b.addEventListener('click', () => {
      if (ui.analyticsSub === b.dataset.asub) return;
      ui.analyticsSub = b.dataset.asub;
      triggerHaptic('light');
      render();
    });
  });
}

function renderInstallmentsView(root) {
  const now = new Date();
  const ym = now.toISOString().slice(0, 7);
  const port = summarizeInstallmentsPortfolio(state.creditInstallments || [], now);
  const items = port.items || [];
  const sched = port.monthlySchedule || [];
  const unpaidThisMonth = items.filter((it) => !(Array.isArray(it.paidMonths) && it.paidMonths.includes(ym)) && (it.remainingMonths == null || it.remainingMonths > 0));
  const dueRemainingThisMonth = unpaidThisMonth.reduce((a, it) => a + (Number(it.monthlyAmount) || 0), 0);

  root.innerHTML = `
    <div class="card" style="background:linear-gradient(135deg,#0D5E5E 0%,#0A4646 100%);color:#fff;margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">
        <div>
          <div style="font-size:0.78rem;opacity:0.85">إجمالي الأقساط المطلوبة الشهر ده</div>
          <div class="num" style="font-size:1.75rem;font-weight:800;margin-top:2px">${formatMoney(port.monthlyTotal)}</div>
          <div style="font-size:0.78rem;opacity:0.9;margin-top:4px">
            متبقي للسداد الشهر ده: <b class="num">${formatMoney(dueRemainingThisMonth)}</b> · <b class="num">${formatNum(port.ongoingCount)}</b> قسط جاري
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="btn btn-sm" id="inst-tab-import" style="background:#fff;color:#0D5E5E;font-weight:700">📷 استيراد صور / شيت</button>
          <button type="button" class="btn btn-sm" id="inst-tab-sim" style="background:rgba(255,255,255,0.22);color:#fff;border:1px solid rgba(255,255,255,0.34);font-weight:700">🔮 محاكي قرار</button>
          <button type="button" class="btn btn-sm" id="inst-tab-add" style="background:rgba(255,255,255,0.16);color:#fff;border:1px solid rgba(255,255,255,0.28)">+ قسط يدوي</button>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:12px;padding-top:10px;border-top:1px solid rgba(255,255,255,0.16);font-size:0.8rem">
        <div>
          <div style="opacity:0.78">إجمالي المتبقي لكل الأقساط</div>
          <strong class="num" style="font-size:0.98rem">${formatMoney(port.remainingTotal)}</strong>
        </div>
        <div>
          <div style="opacity:0.78">آخر قسط ينتهي</div>
          <strong style="font-size:0.92rem">${esc(port.longestEndLabel || '—')}</strong>
        </div>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
        <h3 style="margin:0;font-size:1rem">📅 مطلوب كام كل شهر</h3>
        ${port.reliefWithin3Months > 0 ? `<span class="badge" style="background:#dcfce7;color:#166534">تخفيف خلال 3 شهور: -${formatMoney(port.reliefWithin3Months)}</span>` : ''}
      </div>
      ${sched.length ? `
        <div class="epp-relief-box" style="margin-top:6px">
          ${sched.map((m, idx) => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;${idx < sched.length - 1 ? 'border-bottom:1px solid var(--border)' : ''}">
              <div style="min-width:0">
                <div>
                  <strong>${idx === 0 ? 'الشهر ده' : esc(m.label)}</strong>
                  <span style="color:var(--text-muted);font-size:0.78rem"> (${formatNum(m.activeCount)} قسط)</span>
                </div>
                ${m.endingNames?.length ? `<div style="color:var(--income);font-size:0.74rem;margin-top:2px">✓ ينتهي فيه: ${esc(m.endingNames.slice(0, 3).join('، '))}${m.endingNames.length > 3 ? '…' : ''}</div>` : ''}
              </div>
              <strong class="num" style="font-size:0.98rem;color:var(--expense);white-space:nowrap">${formatMoney(m.totalMonthly)}</strong>
            </div>
          `).join('')}
        </div>
      ` : `
        <div style="text-align:center;padding:18px 8px;color:var(--text-muted);font-size:0.86rem">
          لسه مفيش أقساط مسجلة.<br/>اضغط <b>«📷 استيراد صور / شيت»</b> وارفع صورة أو كذا صورة مع بعض، أو اضغط <b>«+ قسط يدوي»</b>.
        </div>
      `}
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <h3 style="margin:0;font-size:1rem">قائمة الأقساط (${formatNum(items.length)})</h3>
        ${port.cards?.length ? `<span style="font-size:0.74rem;color:var(--text-muted)">كروت: ${esc(port.cards.join('، '))}</span>` : ''}
      </div>
      ${items.length ? `
        <div style="display:flex;flex-direction:column;gap:10px">
          ${items.map((it) => {
            const paidThisMonth = Array.isArray(it.paidMonths) && it.paidMonths.includes(ym);
            return `
              <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--border);border-radius:12px;background:var(--surface-2,var(--bg))">
                <div style="min-width:0;flex:1">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                    <strong style="font-size:0.9rem">${esc(it.name)}</strong>
                    ${it.cardLast4 ? `<span class="badge" style="font-size:0.68rem">كارت ${esc(it.cardLast4)}</span>` : ''}
                    ${paidThisMonth ? `<span class="badge" style="background:#dcfce7;color:#166534;font-size:0.68rem">تم السداد ✓</span>` : ''}
                  </div>
                  <div style="font-size:0.78rem;color:var(--text-muted);margin-top:3px">
                    <b class="num" style="color:var(--expense)">${formatMoney(it.monthlyAmount)}</b>/شهر
                    ${it.remainingMonths != null ? ` · متبقي <b class="num">${formatNum(it.remainingMonths)}</b> شهر` : ''}
                    ${it.endMonthLabel ? ` · ينتهي ${esc(it.endMonthLabel)}` : ''}
                  </div>
                </div>
                <div style="display:flex;gap:5px;flex-shrink:0">
                  <button type="button" class="btn btn-xs ${paidThisMonth ? 'btn-outline' : 'btn-primary'}" data-inst-paid="${esc(it.id)}">${paidThisMonth ? 'تراجع' : 'سددت'}</button>
                  <button type="button" class="btn btn-xs btn-outline" data-inst-edit="${esc(it.id)}">تعديل</button>
                  <button type="button" class="btn btn-xs btn-outline" data-inst-del="${esc(it.id)}" style="color:var(--expense)">حذف</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      ` : `<p style="margin:6px 0 0;color:var(--text-muted);font-size:0.84rem">لا توجد أقساط مضافة بعد.</p>`}
    </div>
  `;

  root.querySelector('#inst-tab-import')?.addEventListener('click', () => openImportEppModal());
  root.querySelector('#inst-tab-sim')?.addEventListener('click', () => openPurchaseSimulatorModal());
  root.querySelector('#inst-tab-add')?.addEventListener('click', () => openInstallmentModal(null));
  root.querySelectorAll('[data-inst-paid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const it = (state.creditInstallments || []).find((x) => x.id === btn.dataset.instPaid);
      if (!it) return;
      it.paidMonths = Array.isArray(it.paidMonths) ? it.paidMonths : [];
      if (it.paidMonths.includes(ym)) it.paidMonths = it.paidMonths.filter((m) => m !== ym);
      else it.paidMonths.push(ym);
      triggerHaptic('light');
      persist(false);
      render();
    });
  });
  root.querySelectorAll('[data-inst-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const it = (state.creditInstallments || []).find((x) => x.id === btn.dataset.instEdit);
      if (it) openInstallmentModal(it);
    });
  });
  root.querySelectorAll('[data-inst-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.creditInstallments = (state.creditInstallments || []).filter((x) => x.id !== btn.dataset.instDel);
      triggerHaptic('light');
      persist(false);
      render();
      showToast('تم حذف القسط');
    });
  });
}

function openPurchaseSimulatorModal() {
  const plan = computeSmartPlan(state);
  const monthlyIncome = plan.income?.plannedMonthly || 0;
  const recurringTotal = (state.recurring || [])
    .filter((r) => r && r.active !== false && r.type === 'expense')
    .reduce((a, r) => a + (Number(r.amount) || 0), 0);

  const sim = {
    name: '',
    totalAmount: 12000,
    months: 12,
    startMonthOffset: 0
  };

  openModal('🔮 محاكي القرارات — لو اشتريت أو قسّطت ده؟', '', (body, close) => {
    const renderSim = () => {
      const res = simulatePurchaseDecision(state.creditInstallments || [], {
        name: sim.name || 'مشتريات جديدة',
        totalAmount: sim.totalAmount,
        months: sim.months,
        startMonthOffset: sim.startMonthOffset,
        monthlyIncome,
        recurringTotal,
        refDate: new Date()
      });

      const toneBg = res.verdict === 'safe' ? '#dcfce7' : (res.verdict === 'caution' ? '#fef3c7' : '#fee2e2');
      const toneFg = res.verdict === 'safe' ? '#166534' : (res.verdict === 'caution' ? '#92400e' : '#991b1b');

      body.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:10px">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
            <div class="field" style="margin:0;grid-column:span 2">
              <label>اسم الحاجة (اختياري)</label>
              <input type="text" id="sim-name" class="input" value="${esc(sim.name)}" placeholder="مثلاً: موبايل جديد / شاشة / سفر" autocomplete="on" />
            </div>
            <div class="field" style="margin:0">
              <label>السعر الإجمالي (${esc(state.settings.currencySymbol)})</label>
              <input type="number" id="sim-amount" class="input num" inputmode="decimal" value="${esc(sim.totalAmount)}" placeholder="12000" />
            </div>
            <div class="field" style="margin:0">
              <label>عدد شهور التقسيط</label>
              <select id="sim-months" class="input">
                ${[[1, 'كاش / دفعة واحدة'], [3, '3 شهور'], [6, '6 شهور'], [12, '12 شهر'], [18, '18 شهر'], [24, '24 شهر'], [36, '36 شهر']].map(([m, l]) =>
                  `<option value="${m}" ${sim.months === m ? 'selected' : ''}>${l}</option>`
                ).join('')}
              </select>
            </div>
            <div class="field" style="margin:0;grid-column:span 2">
              <label>هيبدأ إمتى؟</label>
              <select id="sim-offset" class="input">
                ${res.horizon.slice(0, 7).map((h) =>
                  `<option value="${h.monthOffset}" ${sim.startMonthOffset === h.monthOffset ? 'selected' : ''}>${h.monthOffset === 0 ? 'الشهر ده فوراً' : `بعد ${formatNum(h.monthOffset)} ${h.monthOffset === 1 ? 'شهر' : 'شهور'} (${esc(h.label)})`}</option>`
                ).join('')}
              </select>
            </div>
          </div>

          <div style="padding:10px 12px;border-radius:12px;background:${toneBg};color:${toneFg}">
            <div style="font-weight:800;font-size:0.9rem">${esc(res.verdictTitle)}</div>
            <div style="font-size:0.8rem;margin-top:4px;line-height:1.5">
              القسط الإضافي: <b class="num">${formatMoney(res.monthlyAdded)}/شهر</b> · أعلى شهر أقساط:
              <b class="num">${formatMoney(res.peakBefore)}</b> ← <b class="num">${formatMoney(res.peakAfter)}</b> (${esc(res.peakMonthLabel)})
            </div>
            <div style="font-size:0.78rem;margin-top:4px">${esc(res.advice).replace(/\*\*/g, '')}</div>
            ${res.bestDelay ? `
              <button type="button" class="btn btn-xs btn-primary" id="sim-apply-delay" style="margin-top:8px">
                ✨ جرّب البداية في ${esc(res.bestDelay.startMonthLabel)} (وفر ${formatMoney(res.bestDelay.savingsAtPeak)} في الذروة)
              </button>
            ` : ''}
          </div>

          <div style="border:1px solid var(--border);border-radius:12px;padding:8px 10px;max-height:210px;overflow-y:auto">
            <div style="font-size:0.78rem;font-weight:700;margin-bottom:6px;color:var(--text-muted)">📅 مقارنة الـ 6 شهور الجايين (قبل ← بعد)</div>
            ${res.horizon.slice(0, 6).map((h) => `
              <div style="display:flex;justify-content:space-between;align-items:center;padding:5px 0;border-bottom:1px solid var(--border);font-size:0.8rem">
                <span><strong>${esc(h.label)}</strong>${h.added > 0 ? ` <span style="color:var(--expense);font-size:0.7rem">(+${formatNum(h.added)})</span>` : ''}</span>
                <span class="num">
                  <span style="color:var(--text-muted)">${formatNum(h.before)}</span>
                  ← <b style="color:${h.added > 0 ? 'var(--expense)' : 'var(--text)'}">${formatMoney(h.after)}</b>
                </span>
              </div>
            `).join('')}
          </div>

          <div style="display:flex;gap:8px;justify-content:flex-end">
            <button type="button" class="btn btn-outline btn-sm" id="sim-close">إغلاق</button>
            <button type="button" class="btn btn-primary btn-sm" id="sim-commit" ${res.totalAmount > 0 ? '' : 'disabled'}>
              + أضفه لجدول الأقساط
            </button>
          </div>
        </div>
      `;

      body.querySelector('#sim-name')?.addEventListener('input', (e) => { sim.name = e.target.value; });
      body.querySelector('#sim-amount')?.addEventListener('change', (e) => { sim.totalAmount = Number(e.target.value) || 0; renderSim(); });
      body.querySelector('#sim-months')?.addEventListener('change', (e) => { sim.months = Number(e.target.value) || 1; renderSim(); });
      body.querySelector('#sim-offset')?.addEventListener('change', (e) => { sim.startMonthOffset = Number(e.target.value) || 0; renderSim(); });
      body.querySelector('#sim-apply-delay')?.addEventListener('click', () => {
        if (res.bestDelay) {
          sim.startMonthOffset = res.bestDelay.startMonthOffset;
          renderSim();
        }
      });
      body.querySelector('#sim-close')?.addEventListener('click', close);
      body.querySelector('#sim-commit')?.addEventListener('click', () => {
        const now = new Date();
        const startD = new Date(now.getFullYear(), now.getMonth() + Math.max(0, sim.startMonthOffset - 1), 15);
        const startIso = `${startD.getFullYear()}-${String(startD.getMonth() + 1).padStart(2, '0')}-${String(startD.getDate()).padStart(2, '0')}`;
        const newInst = computeInstallmentSchedule({
          id: uid('inst'),
          name: (sim.name || 'قسط جديد').trim(),
          monthlyAmount: res.monthlyAdded,
          totalAmount: res.totalAmount,
          tenorMonths: res.months,
          startDate: startIso,
          dueDay: 25,
          paidMonths: [],
          paymentMethod: 'bank'
        }, now);
        state.creditInstallments = Array.isArray(state.creditInstallments) ? state.creditInstallments : [];
        state.creditInstallments.push(newInst);
        persist(false);
        close();
        render();
        showToast(`✓ تم إضافة «${newInst.name}» لجدول الأقساط (${formatMoney(newInst.monthlyAmount)}/شهر)`);
      });
    };

    renderSim();
  });
}

function renderReportsView(root) {
  const now = new Date();
  const years = getAvailableYears(state.transactions || [], now);
  if (!years.includes(ui.reportYear)) ui.reportYear = years[0] || now.getFullYear();

  const periodIndex = ui.reportKind === 'quarter' ? ui.reportQuarter : ui.reportMonth;
  const rep = buildPeriodReport(state, { kind: ui.reportKind, year: ui.reportYear, periodIndex }, now);
  const s = rep.summary;
  const cmp = rep.comparison;
  const stats = getStorageStats(state);

  const deltaPill = (pct, invert = false) => {
    if (pct === null || pct === undefined) return '';
    const isGood = invert ? pct <= 0 : pct >= 0;
    const sign = pct > 0 ? '+' : '';
    return `<span class="badge" style="font-size:0.68rem;background:${isGood ? '#dcfce7' : '#fee2e2'};color:${isGood ? '#166534' : '#991b1b'}">${sign}${formatNum(pct)}%</span>`;
  };

  root.innerHTML = `
    ${renderAnalyticsSubtabs()}

    <div class="card" style="margin-bottom:14px">
      <div style="display:flex;gap:6px;margin-bottom:10px">
        ${[['month', 'تقرير شهري'], ['quarter', 'تقرير ربع سنوي'], ['year', 'تقرير سنوي']].map(([k, lbl]) => `
          <button type="button" class="btn btn-sm ${ui.reportKind === k ? 'btn-primary' : 'btn-outline'}" data-rep-kind="${k}" style="flex:1">${lbl}</button>
        `).join('')}
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <select id="rep-year" class="input" style="flex:1;min-width:110px">
          ${years.map((y) => `<option value="${y}" ${y === ui.reportYear ? 'selected' : ''}>سنة ${formatNum(y)}</option>`).join('')}
        </select>
        ${ui.reportKind === 'month' ? `
          <select id="rep-month" class="input" style="flex:2;min-width:140px">
            ${AR_MONTH_NAMES.map((mn, i) => `<option value="${i + 1}" ${i + 1 === ui.reportMonth ? 'selected' : ''}>${mn} ${formatNum(ui.reportYear)}</option>`).join('')}
          </select>
        ` : ''}
        ${ui.reportKind === 'quarter' ? `
          <select id="rep-quarter" class="input" style="flex:2;min-width:160px">
            ${AR_QUARTER_LABELS.map((ql, i) => `<option value="${i + 1}" ${i + 1 === ui.reportQuarter ? 'selected' : ''}>${ql}</option>`).join('')}
          </select>
        ` : ''}
      </div>
    </div>

    <div class="card" style="background:linear-gradient(135deg,#0D5E5E 0%,#0A4646 100%);color:#fff;margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap">
        <div>
          <div style="font-size:0.78rem;opacity:0.85">التقرير النهائي — ${esc(rep.label)}</div>
          <div style="font-size:0.72rem;opacity:0.75;margin-top:2px">من ${esc(rep.start)} إلى ${esc(rep.end)} · ${formatNum(s.totalCount)} عملية</div>
        </div>
        <span class="badge" style="background:rgba(255,255,255,0.18);color:#fff">ادخار ${formatNum(s.savingsRate)}%</span>
      </div>

      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:12px">
        <div style="background:rgba(255,255,255,0.1);padding:10px;border-radius:12px">
          <div style="font-size:0.74rem;opacity:0.82">إجمالي الدخل المحصّل</div>
          <div class="num" style="font-size:1.15rem;font-weight:800;margin-top:2px">${formatMoney(s.incomeCollected)}</div>
          ${cmp.hasPrev ? `<div style="margin-top:3px">${deltaPill(cmp.incomeDeltaPct, false)} <span style="font-size:0.68rem;opacity:0.78">مقارنة بـ ${esc(cmp.prevLabel)}</span></div>` : ''}
        </div>
        <div style="background:rgba(255,255,255,0.1);padding:10px;border-radius:12px">
          <div style="font-size:0.74rem;opacity:0.82">إجمالي المصروفات</div>
          <div class="num" style="font-size:1.15rem;font-weight:800;margin-top:2px">${formatMoney(s.expenseTotal)}</div>
          ${cmp.hasPrev ? `<div style="margin-top:3px">${deltaPill(cmp.expenseDeltaPct, true)} <span style="font-size:0.68rem;opacity:0.78">كريديت: ${formatMoney(s.expenseCredit)}</span></div>` : `<div style="font-size:0.7rem;opacity:0.78;margin-top:2px">كاش: ${formatMoney(s.expenseCash)} · كريديت: ${formatMoney(s.expenseCredit)}</div>`}
        </div>
        <div style="background:rgba(255,255,255,0.1);padding:10px;border-radius:12px">
          <div style="font-size:0.74rem;opacity:0.82">الصافي المتاح (كاش)</div>
          <div class="num" style="font-size:1.08rem;font-weight:800;margin-top:2px">${formatMoney(s.netCash)}</div>
        </div>
        <div style="background:rgba(255,255,255,0.1);padding:10px;border-radius:12px">
          <div style="font-size:0.74rem;opacity:0.82">الصافي النهائي (بعد الكريديت)</div>
          <div class="num" style="font-size:1.08rem;font-weight:800;margin-top:2px">${formatMoney(s.netAfterAll)}</div>
          ${s.incomePending > 0 ? `<div style="font-size:0.68rem;opacity:0.8;margin-top:2px">+ آجل: ${formatMoney(s.incomePending)}</div>` : ''}
        </div>
      </div>

      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:12px">
        <button type="button" class="btn btn-sm" id="rep-export-html" style="background:#fff;color:#0D5E5E;font-weight:700;flex:1">📄 حفظ / طباعة التقرير</button>
        <button type="button" class="btn btn-sm" id="rep-copy-txt" style="background:rgba(255,255,255,0.16);color:#fff;border:1px solid rgba(255,255,255,0.28)">📋 نسخ الملخص</button>
        <button type="button" class="btn btn-sm" id="rep-export-csv" style="background:rgba(255,255,255,0.16);color:#fff;border:1px solid rgba(255,255,255,0.28)">📊 CSV</button>
      </div>
    </div>

    ${rep.kind !== 'month' ? `
      <div class="card" style="margin-bottom:14px">
        <h3 style="margin:0 0 10px;font-size:1rem">📅 التفصيل الشهري داخل ${esc(rep.kind === 'quarter' ? 'الربع' : 'السنة')}</h3>
        ${rep.monthlyBreakdown.some((m) => m.totalCount > 0) ? `
          <div style="display:flex;flex-direction:column;gap:8px">
            ${rep.monthlyBreakdown.filter((m) => m.totalCount > 0).map((m) => `
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--border);border-radius:10px">
                <div>
                  <strong>${esc(m.label)}</strong>
                  <div style="font-size:0.74rem;color:var(--text-muted)">
                    دخل <b class="num" style="color:var(--income)">${formatMoney(m.incomeCollected)}</b> · مصروف <b class="num" style="color:var(--expense)">${formatMoney(m.expenseTotal)}</b>
                  </div>
                </div>
                <strong class="num" style="color:${m.netAfterAll >= 0 ? 'var(--income)' : 'var(--expense)'}">${formatMoney(m.netAfterAll)}</strong>
              </div>
            `).join('')}
          </div>
          ${rep.topIncomeMonth || rep.topExpenseMonth ? `
            <div style="margin-top:10px;padding-top:8px;border-top:1px solid var(--border);font-size:0.78rem;color:var(--text-muted);display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px">
              ${rep.topIncomeMonth ? `<span>🏆 أعلى دخل: <b>${esc(rep.topIncomeMonth.label)}</b> (${formatMoney(rep.topIncomeMonth.incomeCollected)})</span>` : ''}
              ${rep.topExpenseMonth ? `<span>🔥 أعلى مصروف: <b>${esc(rep.topExpenseMonth.label)}</b> (${formatMoney(rep.topExpenseMonth.expenseTotal)})</span>` : ''}
            </div>
          ` : ''}
        ` : `<p style="margin:0;color:var(--text-muted);font-size:0.84rem">لا توجد عمليات مسجلة في هذه الفترة.</p>`}
      </div>
    ` : ''}

    <div class="card" style="margin-bottom:14px">
      <h3 style="margin:0 0 10px;font-size:1rem">📂 المصروفات حسب البند</h3>
      ${rep.categories.length ? `
        <div style="display:flex;flex-direction:column;gap:10px">
          ${rep.categories.map((c) => `
            <div>
              <div style="display:flex;justify-content:space-between;font-size:0.85rem;margin-bottom:4px">
                <span><strong>${esc(c.name)}</strong> <span style="color:var(--text-muted);font-size:0.74rem">(${formatNum(c.count)})</span></span>
                <span class="num"><b>${formatMoney(c.amount)}</b> <span style="color:var(--text-muted);font-size:0.74rem">(${formatNum(c.share)}%)</span></span>
              </div>
              <div style="height:6px;background:var(--border);border-radius:99px;overflow:hidden">
                <div style="height:100%;width:${Math.min(100, c.share)}%;background:${esc(c.color)};border-radius:99px"></div>
              </div>
            </div>
          `).join('')}
        </div>
      ` : `<p style="margin:0;color:var(--text-muted);font-size:0.84rem">لا توجد مصروفات في هذه الفترة.</p>`}
    </div>

    <div class="card" style="margin-bottom:14px">
      <h3 style="margin:0 0 10px;font-size:1rem">🏥 مصادر الدخل والعملاء والمشاريع</h3>
      ${rep.incomeSources.length ? `
        <div style="display:flex;flex-direction:column;gap:8px">
          ${rep.incomeSources.map((h) => `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-bottom:1px solid var(--border)">
              <div>
                <strong style="font-size:0.86rem">${esc(h.name)}</strong>
                <div style="font-size:0.74rem;color:var(--text-muted)">${formatNum(h.count)} عملية${h.pending > 0 ? ` · آجل: ${formatMoney(h.pending)}` : ''}</div>
              </div>
              <strong class="num" style="color:var(--income)">${formatMoney(h.collected)}</strong>
            </div>
          `).join('')}
        </div>
      ` : `<p style="margin:0;color:var(--text-muted);font-size:0.84rem">لا يوجد دخل مسجل في هذه الفترة.</p>`}
    </div>

    ${rep.topExpenses.length ? `
      <div class="card" style="margin-bottom:14px">
        <h3 style="margin:0 0 10px;font-size:1rem">🔝 أكبر المصاريف في الفترة</h3>
        <div style="display:flex;flex-direction:column;gap:8px">
          ${rep.topExpenses.map((e) => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:0.84rem">
              <div style="min-width:0">
                <div><strong>${esc(e.description || e.category)}</strong></div>
                <div style="font-size:0.72rem;color:var(--text-muted)">${esc(e.date)} · ${esc(e.category)}</div>
              </div>
              <strong class="num" style="color:var(--expense);white-space:nowrap">${formatMoney(e.amount)}</strong>
            </div>
          `).join('')}
        </div>
      </div>
    ` : ''}

    <div class="card" style="font-size:0.8rem;color:var(--text-muted)">
      <strong style="color:var(--text)">💾 سعة الأرشيف (IndexedDB):</strong>
      محفوظ حالياً <b class="num">${formatNum(stats.txCount)}</b> عملية عبر <b class="num">${formatNum(stats.yearCount)}</b> ${stats.yearCount > 1 ? 'سنوات' : 'سنة'} بحجم <b class="num">${formatNum(stats.approxKB)} KB</b> فقط — التطبيق مصمم يشيل عشرات السنين (أكثر من 100,000 عملية) محلياً بدون امتلاء.
    </div>
  `;

  bindAnalyticsSubtabs(root);
  root.querySelectorAll('[data-rep-kind]').forEach((b) => {
    b.addEventListener('click', () => {
      ui.reportKind = b.dataset.repKind;
      triggerHaptic('light');
      render();
    });
  });
  root.querySelector('#rep-year')?.addEventListener('change', (e) => {
    ui.reportYear = Number(e.target.value);
    render();
  });
  root.querySelector('#rep-month')?.addEventListener('change', (e) => {
    ui.reportMonth = Number(e.target.value);
    render();
  });
  root.querySelector('#rep-quarter')?.addEventListener('change', (e) => {
    ui.reportQuarter = Number(e.target.value);
    render();
  });
  root.querySelector('#rep-export-html')?.addEventListener('click', () => {
    exportTextFile(`${rep.fileSlug}.html`, buildPrintableReportHtml(rep), 'text/html;charset=utf-8');
    showToast('تم تجهيز التقرير للطباعة / PDF ✓');
  });
  root.querySelector('#rep-copy-txt')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(buildReportPlainText(rep));
      showToast('تم نسخ ملخص التقرير ✓');
    } catch {
      exportTextFile(`${rep.fileSlug}.txt`, buildReportPlainText(rep), 'text/plain;charset=utf-8');
      showToast('تم حفظ ملخص التقرير كملف نصي ✓');
    }
  });
  root.querySelector('#rep-export-csv')?.addEventListener('click', () => {
    const header = ['التاريخ', 'النوع', 'المبلغ', 'البند', 'الوصف', 'طريقة الدفع', 'المستشفى', 'الحالة'];
    const rows = [header, ...rep.transactions.map((t) => [
      t.date || '', t.type === 'income' ? 'دخل' : 'مصروف', t.amount || 0,
      t.sheetCategory || t.category || '', t.description || '', t.paymentMethod || '', t.hospital || '', t.status || ''
    ])];
    const csv = '\uFEFF' + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    exportTextFile(`${rep.fileSlug}.csv`, csv, 'text/csv;charset=utf-8');
    showToast('تم تصدير CSV للفترة ✓');
  });
}

function renderAnalyticsView(root) {
  if (ui.analyticsSub === 'plan') {
    renderPlannerView(root);
    return;
  }
  if (ui.analyticsSub === 'reports') {
    renderReportsView(root);
    return;
  }

  const a = computeAnalytics(state, ui.analyticsPeriod, ui.analyticsOffset);
  const activePlan = computeSmartPlan(state);
  const { cur, prev, curRange, categoryBreakdown, weekdayPattern, paymentBreakdown, insights, topExpenses, smallSpend } = a;
  const fixedTotal = a.fixedExpense + a.variableExpense;
  const fixedPct = fixedTotal > 0 ? Math.round((a.fixedExpense / fixedTotal) * 100) : 0;

  const expDeltaCls = prev.expense === 0 ? 'muted' : (a.expenseDeltaPct <= 0 ? 'good' : 'bad');
  const incDeltaCls = prev.incomeCollected === 0 ? 'muted' : (a.incomeDeltaPct >= 0 ? 'good' : 'bad');
  const activePctSig = activePlan.buckets.map((b) => b.pct).join('-');
  const allocActualMap = new Map(a.allocationPlan.map((x) => [x.id, x.actual]));
  const liveAllocRows = activePlan.buckets.map((b) => ({
    ...b,
    target: Math.round(((cur.incomeCollected * b.pct) / 100) * 100) / 100,
    actual: allocActualMap.get(b.id) || 0
  }));

  root.innerHTML = `
    <div class="view-stack">
      ${renderAnalyticsSubtabs()}

      <div class="stepper-bar">
        <div class="segmented segmented-lg">
          ${[['week', 'أسبوعي'], ['month', 'شهري'], ['year', 'سنوي']].map(([k, l]) => `
            <button type="button" class="${ui.analyticsPeriod === k ? 'active' : ''}" data-aperiod="${k}">${l}</button>
          `).join('')}
        </div>
        <div class="period-nav">
          <button type="button" id="a-prev" aria-label="الفترة السابقة">${icon('chevRight')}</button>
          <span class="period-nav-label">${esc(curRange.label)}</span>
          <button type="button" id="a-next" aria-label="الفترة التالية" ${ui.analyticsOffset >= 0 ? 'disabled' : ''}>${icon('chevLeft')}</button>
        </div>
      </div>

      <div class="kpi-grid-4">
        <div class="kpi-box">
          <span class="kpi-lbl">إجمالي المصاريف</span>
          <strong class="kpi-val expense num">${formatMoney(cur.expense)}</strong>
          <span class="kpi-delta ${expDeltaCls} num">${prev.expense > 0 ? `${a.expenseDeltaPct > 0 ? '+' : ''}${formatNum(a.expenseDeltaPct)}% عن السابق` : `${formatNum(cur.expenseCount)} عملية`}</span>
        </div>
        <div class="kpi-box">
          <span class="kpi-lbl">الدخل المحصّل</span>
          <strong class="kpi-val income num">${formatMoney(cur.incomeCollected)}</strong>
          <span class="kpi-delta ${incDeltaCls} num">${prev.incomeCollected > 0 ? `${a.incomeDeltaPct > 0 ? '+' : ''}${formatNum(a.incomeDeltaPct)}% عن السابق` : `${formatNum(cur.incomeCount)} تسجيل`}</span>
        </div>
        <div class="kpi-box">
          <span class="kpi-lbl">متوسط الصرف اليومي</span>
          <strong class="kpi-val num">${formatMoney(a.dailyAvgExpense)}</strong>
          <span class="kpi-delta muted">${ui.analyticsOffset === 0 ? `توقع: ${formatMoney(a.projectedExpense)}` : `خلال ${formatNum(a.elapsedDays)} يوم`}</span>
        </div>
        <div class="kpi-box">
          <span class="kpi-lbl">معدل الادخار</span>
          <strong class="kpi-val num" style="color:${cur.savingsRate >= 20 ? 'var(--income)' : 'var(--text)'}">${formatNum(cur.savingsRate)}%</strong>
          <span class="kpi-delta muted">تغطية الراتب: ${formatNum(Math.min(999, cur.salaryCoverage))}%</span>
        </div>
      </div>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">الدخل مقابل المصاريف</h2>
            <span class="card-sub">اضغط على أي عمود لعرض الأرقام التفصيلية</span>
          </div>
        </div>
        <div id="chart-cashflow"></div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">توزيع المصاريف حسب الفئة</h2>
            <span class="card-sub">${categoryBreakdown.length ? 'اضغط على أي فئة لتسليط الضوء عليها' : ''}</span>
          </div>
        </div>
        ${categoryBreakdown.length ? `
          <div class="donut-layout">
            <div id="chart-donut"></div>
            <div class="cat-breakdown" id="cat-breakdown-list">
              ${categoryBreakdown.map((c) => {
                const overB = c.budget > 0 && c.amount > c.budget;
                const dTxt = c.prevAmount > 0 ? `${c.deltaPct > 0 ? '+' : ''}${formatNum(c.deltaPct)}%` : 'جديد';
                return `
                  <div class="cb-row" data-cb="${esc(c.id)}">
                    <div class="cb-top">
                      <span class="cb-name">
                        <i class="cb-dot" style="background:${c.color}"></i>
                        <span>${esc(c.name)}</span>
                        <span style="font-size:0.7rem;color:var(--text-muted);font-weight:500">(${formatNum(c.share)}%)</span>
                      </span>
                      <span class="num" style="font-weight:700;font-size:0.81rem">
                        ${formatMoney(c.amount)}
                      </span>
                    </div>
                    <div class="cb-bar">
                      <div class="cb-bar-fill" style="width:${Math.min(100, c.budget > 0 ? (c.amount / c.budget) * 100 : c.share)}%;background:${overB ? 'var(--expense)' : c.color}"></div>
                    </div>
                    <div style="display:flex;justify-content:space-between;font-size:0.69rem;color:var(--text-muted)">
                      <span>${formatNum(c.count)} عملية • مقارنة بالسابق: <b style="color:${c.delta > 0 ? 'var(--expense)' : 'var(--income)'}">${dTxt}</b></span>
                      ${c.budget > 0 ? `<span style="color:${overB ? 'var(--expense)' : 'var(--text-muted)'}">حد ${formatNum(c.budget)}</span>` : ''}
                    </div>
                    ${Array.isArray(c.subBreakdown) && c.subBreakdown.length > 1 ? `
                      <div class="cb-subs" style="margin-top:4px;font-size:0.66rem;color:var(--text-muted);line-height:1.55">
                        ${c.subBreakdown.map((sb) => `${esc(sb.name)} <b class="num" style="color:var(--text-secondary)">${formatNum(sb.amount)}</b>`).join(' • ')}
                      </div>
                    ` : ''}
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        ` : `<div class="chart-empty">لا توجد مصاريف في هذه الفترة</div>`}
      </section>

      ${(a.workVsHome.foodCombined > 0 || a.workVsHome.workTotal > 0 || (a.workVsHome.fuelTotal || 0) > 0) ? (() => {
        const w = a.workVsHome;
        const pureDeliv = w.homeDeliveryPure ?? Math.max(0, w.homeDelivery - w.restaurants);
        const hdShare = w.foodCombined > 0 ? Math.round((pureDeliv / w.foodCombined) * 100) : 0;
        const restShare = w.foodCombined > 0 ? Math.round((w.restaurants / w.foodCombined) * 100) : 0;
        const wfShare = w.foodCombined > 0 ? Math.max(0, 100 - hdShare - restShare) : 0;
        const fuelAmt = w.fuelTotal ?? w.workFuel ?? 0;
        const fuelCnt = w.fuelCount ?? w.workFuelCount ?? 0;
        return `
          <section class="card" id="card-work-vs-home">
            <div class="card-header" style="align-items:flex-start;gap:8px">
              <div style="min-width:0">
                <h2 class="card-title">دليفري البيت مقابل الشغل والبنزين</h2>
                <span class="card-sub">دليفري البيت (رفاهية) • الشغل (بدون بنزين) • البنزين (بند مستقل)</span>
              </div>
              <button type="button" class="btn-link" id="btn-view-work-ledger" style="white-space:nowrap;flex-shrink:0">مصاريف الشغل ←</button>
            </div>
            ${w.foodCombined > 0 ? `
              <div style="margin-bottom:10px">
                <div style="display:flex;justify-content:space-between;font-size:0.73rem;font-weight:700;margin-bottom:5px;gap:6px;flex-wrap:wrap">
                  <span style="color:#C84B31">مطاعم ودليفري البيت: <span class="num">${formatMoney(pureDeliv)}</span> (${formatNum(hdShare)}%)</span>
                  ${w.restaurants > 0 ? `<span style="color:#D97736">حلويات ومقرمشات: <span class="num">${formatMoney(w.restaurants)}</span> (${formatNum(restShare)}%)</span>` : ''}
                  <span style="color:#0F8B8D">وجبات عمل: <span class="num">${formatMoney(w.workFood)}</span> (${formatNum(wfShare)}%)</span>
                </div>
                <div class="stacked-alloc-bar" style="height:11px;margin-bottom:0">
                  ${pureDeliv > 0 ? `<div class="stacked-alloc-seg" style="width:${hdShare}%;background:#C84B31"></div>` : ''}
                  ${w.restaurants > 0 ? `<div class="stacked-alloc-seg" style="width:${restShare}%;background:#D97736"></div>` : ''}
                  ${w.workFood > 0 ? `<div class="stacked-alloc-seg" style="width:${wfShare}%;background:#0F8B8D"></div>` : ''}
                </div>
              </div>
            ` : ''}
            <div class="diag-grid" style="grid-template-columns:repeat(2,minmax(0,1fr));margin:8px 0 0">
              <div class="diag-cell" style="border-right:3px solid #C84B31">
                <span class="diag-lbl">دليفري البيت (رفاهية)</span>
                <strong class="diag-val num" style="color:#C84B31">${formatMoney(w.homeDelivery)}</strong>
                <span class="diag-sub">${formatNum(w.homeDeliveryCount)} عملية · رفاهية</span>
              </div>
              <div class="diag-cell" style="border-right:3px solid #0F8B8D">
                <span class="diag-lbl">وجبات العمل (شغل)</span>
                <strong class="diag-val num" style="color:#0F8B8D">${formatMoney(w.workFood)}</strong>
                <span class="diag-sub">${formatNum(w.workFoodCount)} عملية · شغل</span>
              </div>
              <div class="diag-cell" style="border-right:3px solid var(--primary)">
                <span class="diag-lbl">مصاريف الشغل (بدون بنزين)</span>
                <strong class="diag-val num" style="color:var(--primary)">${formatMoney(w.workTotal)}</strong>
                <span class="diag-sub">${formatNum(w.workShareOfExpense)}% من الصرف</span>
              </div>
              <div class="diag-cell" style="border-right:3px solid #0284C7">
                <span class="diag-lbl">البنزين (بند مستقل)</span>
                <strong class="diag-val num" style="color:#0284C7">${formatMoney(fuelAmt)}</strong>
                <span class="diag-sub">${formatNum(fuelCnt)} عملية · ${formatNum(w.fuelShareOfExpense ?? 0)}%</span>
              </div>
            </div>
            <div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--border);display:flex;flex-wrap:wrap;gap:6px 12px;font-size:0.71rem;color:var(--text-secondary)">
              ${w.restaurants > 0 ? `<span>حلويات ومقرمشات: <b class="num" style="color:#D97736">${formatMoney(w.restaurants)}</b></span>` : ''}
              <span>وجبات عمل: <b class="num">${formatMoney(w.workFood)}</b></span>
              <span>مشروبات عمل: <b class="num">${formatMoney(w.workCoffee)}</b></span>
              ${(w.workCarMaint || 0) > 0 ? `<span>صيانة سيارة: <b class="num">${formatMoney(w.workCarMaint)}</b></span>` : ''}
              ${(w.workParking || 0) > 0 ? `<span>مواقف وتنقلات: <b class="num">${formatMoney(w.workParking)}</b></span>` : ''}
              ${w.workGear > 0 ? `<span>مستلزمات مهنية: <b class="num">${formatMoney(w.workGear)}</b></span>` : ''}
              ${w.workOther > 0 ? `<span>أخرى للشغل: <b class="num">${formatMoney(w.workOther)}</b></span>` : ''}
              <span style="color:#0284C7">بنزين (مستقل): <b class="num">${formatMoney(fuelAmt)}</b></span>
            </div>
          </section>
        `;
      })() : ''}

      <div class="charts-pair">
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">الصرف حسب أيام الأسبوع</h2>
              <span class="card-sub">${a.peakWeekday?.amount > 0 ? `الأعلى: ${a.peakWeekday.fullLabel}` : ''}</span>
            </div>
          </div>
          <div id="chart-weekday"></div>
        </section>

        <section class="card" style="display:flex;flex-direction:column;justify-content:space-between;gap:12px">
          <div>
            <h2 class="card-title" style="margin-bottom:4px">ثابت مقابل متغير</h2>
            <span class="card-sub">التزامات شهرية مقابل صرف يومي مرن</span>
            <div class="progress-track" style="height:12px;margin:12px 0 8px;display:flex">
              <div style="width:${fixedPct}%;background:var(--primary);height:100%"></div>
              <div style="width:${100 - fixedPct}%;background:var(--expense);opacity:0.8;height:100%"></div>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:0.76rem">
              <span>ثابت: <strong class="num">${formatMoney(a.fixedExpense)}</strong> (${formatNum(fixedPct)}%)</span>
              <span>متغير: <strong class="num">${formatMoney(a.variableExpense)}</strong></span>
            </div>
          </div>
          <div class="divider"></div>
          <div>
            <span class="kpi-lbl">النثريات الصغيرة (≤ ${formatNum(smallSpend.threshold)} ${esc(state.settings.currencySymbol)})</span>
            <div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:2px">
              <strong class="num" style="font-size:0.95rem">${formatMoney(smallSpend.total)}</strong>
              <span style="font-size:0.72rem;color:var(--text-muted)">${formatNum(smallSpend.count)} عملية</span>
            </div>
            ${smallSpend.annualized > 0 ? `<span style="font-size:0.71rem;color:var(--pending)">≈ ${formatMoney(smallSpend.annualized)} سنوياً بهذا المعدل</span>` : ''}
          </div>
        </section>
      </div>

      ${cur.incomeCollected > 0 ? `
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">خطة توزيع الدخل (${activePctSig})</h2>
              <span class="card-sub">على أساس الدخل المحصّل: ${formatMoney(cur.incomeCollected)}</span>
            </div>
            <button type="button" class="btn-link" id="btn-open-smart-plan">تخصيص الخطة ←</button>
          </div>
          <div class="cat-breakdown">
            ${liveAllocRows.map((b) => {
              const pctDone = b.target > 0 ? Math.round((b.actual / b.target) * 100) : 0;
              const isOver = b.actual > b.target && b.target > 0;
              const isSave = b.isSaving;
              return `
                <div class="cb-row" style="cursor:default">
                  <div class="cb-top">
                    <span class="cb-name">
                      <i class="cb-dot" style="background:${b.color}"></i>
                      <span>${esc(b.name)}</span>
                      <span style="font-size:0.7rem;color:var(--text-muted)">(${formatNum(b.pct)}%)</span>
                    </span>
                    <span class="num" style="font-weight:700;font-size:0.79rem;color:${isOver ? 'var(--expense)' : 'var(--text)'}">
                      ${isSave ? `المستهدف ${formatMoney(b.target)}` : `${formatNum(b.actual)} / ${formatNum(b.target)} ${esc(state.settings.currencySymbol)}`}
                    </span>
                  </div>
                  <div class="cb-bar">
                    <div class="cb-bar-fill" style="width:${Math.min(100, isSave ? 0 : pctDone)}%;background:${isOver ? 'var(--expense)' : b.color}"></div>
                  </div>
                  <div style="display:flex;justify-content:space-between;font-size:0.69rem;color:var(--text-muted)">
                    <span>${esc(b.hint)}</span>
                    ${!isSave ? `<span style="color:${isOver ? 'var(--expense)' : 'var(--income)'};font-weight:600">${isOver ? `تجاوز ${formatMoney(b.actual - b.target)}` : `متاح ${formatMoney(b.target - b.actual)}`}</span>` : ''}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </section>
      ` : ''}

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">تحليل أنماط الصرف التلقائي</h2>
            <span class="card-sub">مؤشرات مستخلصة مباشرة من أرقامك</span>
          </div>
        </div>
        <div class="insights-list">
          ${insights.map((ins) => `
            <div class="insight-card ${ins.tone}">
              <span class="insight-dot" style="margin-top:6px"></span>
              <div>
                <strong class="insight-card-title">${esc(ins.title)}</strong>
                <p class="insight-card-body">${esc(ins.body)}</p>
              </div>
            </div>
          `).join('')}
        </div>
      </section>

      ${paymentBreakdown.length ? `
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">توزيع طرق الدفع</h2>
          </div>
          <div class="pm-bars">
            ${paymentBreakdown.map((p) => `
              <div class="pm-row">
                <span class="pm-name">${esc(p.name)}</span>
                <div class="pm-track"><div class="pm-fill" style="width:${p.share}%"></div></div>
                <span class="pm-val num">${formatNum(p.amount)} (${formatNum(p.share)}%)</span>
              </div>
            `).join('')}
          </div>
        </section>
      ` : ''}

      ${topExpenses.length ? `
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">أعلى 5 مصاريف في الفترة</h2>
          </div>
          <div class="tx-list tx-list-embedded">
            ${topExpenses.map((t) => renderTxRow(t, { showDate: true })).join('')}
          </div>
        </section>
      ` : ''}
    </div>
  `;

  // Render SVG charts
  renderCashflowChart(document.getElementById('chart-cashflow'), a.series, {
    formatMoney,
    formatNum,
    symbol: state.settings.currencySymbol
  });

  const donutEl = document.getElementById('chart-donut');
  if (donutEl) {
    renderDonutChart(donutEl, categoryBreakdown, cur.expense, {
      formatMoney,
      formatNum,
      onSelectCategory: (catId) => {
        root.querySelectorAll('.cb-row').forEach((r) => r.classList.toggle('active', r.dataset.cb === catId));
      }
    });
    root.querySelectorAll('.cb-row').forEach((r) => {
      r.addEventListener('click', () => {
        const isAlready = r.classList.contains('active');
        root.querySelectorAll('.cb-row').forEach((x) => x.classList.remove('active'));
        if (!isAlready) r.classList.add('active');
        donutEl._highlightCategory?.(isAlready ? null : r.dataset.cb);
      });
    });
  }

  renderWeekdayChart(document.getElementById('chart-weekday'), weekdayPattern, { formatMoney, formatNum });

  bindAnalyticsSubtabs(root);
  document.getElementById('btn-open-smart-plan')?.addEventListener('click', () => {
    ui.analyticsSub = 'plan';
    triggerHaptic('light');
    render();
  });
  document.getElementById('btn-view-work-ledger')?.addEventListener('click', () => {
    ui.tab = 'ledger';
    ui.ledgerScope = ui.analyticsPeriod;
    ui.ledgerOffset = ui.analyticsOffset;
    ui.ledgerType = 'work';
    ui.ledgerCategory = 'all';
    triggerHaptic('light');
    render();
  });

  root.querySelectorAll('[data-aperiod]').forEach((b) => {
    b.addEventListener('click', () => { ui.analyticsPeriod = b.dataset.aperiod; ui.analyticsOffset = 0; render(); });
  });
  document.getElementById('a-prev')?.addEventListener('click', () => { ui.analyticsOffset--; render(); });
  document.getElementById('a-next')?.addEventListener('click', () => { if (ui.analyticsOffset < 0) { ui.analyticsOffset++; render(); } });

  bindCommonActions(root);
}

// ============================================================================
// TAB 3B: SMART SPENDING DIAGNOSIS, INCOME PLANNER & SAVINGS HUB (v1.4.0)
// ============================================================================
function renderSplitResultHtml(plan, amount) {
  const creditDue = plan.creditPlan?.totalCredit || 0;
  const prioritizeCredit = Boolean(state.settings.splitPrioritizeCredit) && creditDue > 0;
  const sp = splitIncomingPayout(amount, plan.buckets, {
    prioritizeCredit,
    creditDue,
    creditRatio: 0.30
  });
  if (sp.gross <= 0) {
    return `<p style="margin:8px 0 0;font-size:0.78rem;color:var(--text-muted)">اكتب مبلغ اللستة أو المرتب لعرض التقسيمة الفورية.</p>`;
  }
  return `
    <div class="split-grid">
      ${sp.creditSlice > 0 ? `
        <div class="split-item credit">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
            <span style="font-size:0.74rem;font-weight:700;color:var(--pending)">⚡ حجز فوري لسداد الكريديت (30%)</span>
            <strong class="num" style="font-size:0.95rem;color:var(--pending)">${formatMoney(sp.creditSlice)}</strong>
          </div>
          <span style="font-size:0.68rem;color:var(--text-secondary)">المتبقي للتوزيع على البنود: <b class="num">${formatMoney(sp.distributable)}</b></span>
        </div>
      ` : ''}
      ${sp.lines.map((l) => `
        <div class="split-item ${l.isSaving ? 'saving' : ''}">
          <span style="display:flex;align-items:center;gap:5px;font-size:0.71rem;color:var(--text-secondary);font-weight:600">
            <i class="cb-dot" style="background:${l.color}"></i>
            <span>${esc(l.name)} (${formatNum(l.pct)}%)</span>
          </span>
          <strong class="num" style="font-size:0.92rem;color:${l.isSaving ? 'var(--income)' : 'var(--text)'}">${formatMoney(l.amount)}</strong>
        </div>
      `).join('')}
    </div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:9px;padding-top:8px;border-top:1px dashed var(--border);font-size:0.75rem;flex-wrap:wrap;gap:6px">
      <span>حوّل فوراً قبل الصرف: <strong class="num" style="color:var(--income)">${formatMoney(sp.totalSavedNow)}</strong> ${sp.creditSlice > 0 ? '(ادخار + كريديت)' : '(طوارئ + ذهب)'}</span>
      <button type="button" class="btn-link" id="btn-copy-split" style="display:inline-flex;align-items:center;gap:4px">
        <span style="width:13px;height:13px;display:inline-flex">${icon('copy')}</span> نسخ التقسيمة
      </button>
    </div>
  `;
}

function renderPlannerView(root) {
  const plan = computeSmartPlan(state);
  const { window: win, diagnosis: diag, income: inc, buckets, categoryPlan, opportunities, safeDaily, monthOutlook: mo, creditPlan } = plan;
  const sym = state.settings.currencySymbol || 'ج.م';

  if (!ui.checkedOpps) {
    ui.checkedOpps = new Set(opportunities.filter((o) => o.defaultChecked).map((o) => o.id));
  }
  const selectedOppMonthly = opportunities
    .filter((o) => ui.checkedOpps.has(o.id))
    .reduce((a, o) => a + o.monthlySaving, 0);
  const selectedOppYearly = selectedOppMonthly * 12;

  const isCustom = plan.profile === 'custom';
  const sumOk = !isCustom || plan.customPctSum === 100;
  const goals = Array.isArray(state.savingsGoals) ? state.savingsGoals : [];
  const totalSavedInGoals = goals.reduce((a, g) => a + (Number(g.saved) || 0), 0);
  const hasAiKey = (state.settings.aiProvider === 'gemini' || state.settings.aiProvider === 'openai') && Boolean((state.settings.aiApiKey || '').trim());

  const quickPayouts = [1800, 2500, 3000, 5550, Math.round(inc.fixedSalaryMonthly || 10000)]
    .filter((v, i, arr) => v > 0 && arr.indexOf(v) === i);

  const goldNote = (egp) => {
    if (!(plan.goldPrice > 0) || egp <= 0) return '';
    const g = Math.round((egp / plan.goldPrice) * 10) / 10;
    return ` • ≈ ${formatNum(g, 1)} جم ذهب`;
  };

  const instRows = Array.isArray(state.creditInstallments) ? state.creditInstallments : [];

  root.innerHTML = `
    <div class="view-stack">
      ${renderAnalyticsSubtabs()}

      <!-- 1) SPENDING DIAGNOSIS (فهم مصاريفك تلقائياً) -->
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">تشخيص نمط صرفك</h2>
            <span class="card-sub">الفترة المحلّلة: ${esc(win.label)}${win.ignoredEarlyCount > 0 ? ` (استبعدنا ${formatNum(win.ignoredEarlyCount)} عملية تجريبية قديمة)` : ''}</span>
          </div>
          <span class="plan-conf-badge ${win.confidence}">${esc(win.confidenceLabel)}</span>
        </div>

        <p style="margin:2px 0 8px;font-size:0.81rem;line-height:1.65;color:var(--text-secondary)">${esc(diag.headlineSummary)}</p>

        <div class="diag-grid">
          <div class="diag-cell">
            <span class="diag-lbl">التزامات ثابتة/شهر</span>
            <strong class="diag-val num" style="color:var(--info)">${formatMoney(Math.round(diag.fixedMonthly))}</strong>
            <span class="diag-sub">${diag.installmentsMonthlyTotal > 0 ? `شاملة ${formatNum(Math.round(diag.installmentsMonthlyTotal))} أقساط` : `${formatNum(diag.fixedItems.length)} بنود محمية`}</span>
          </div>
          <div class="diag-cell">
            <span class="diag-lbl">متغير عادي/شهر</span>
            <strong class="diag-val num">${formatMoney(Math.round(diag.normalVarMonthly))}</strong>
            <span class="diag-sub">معدل ${formatNum(win.spanDays)} يوم → 30</span>
          </div>
          <div class="diag-cell">
            <span class="diag-lbl">استثنائي / طوارئ</span>
            <strong class="diag-val num" style="color:var(--pending)">${formatMoney(Math.round(diag.exceptionalTotal))}</strong>
            <span class="diag-sub">${formatNum(diag.exceptionalItems.length)} عمليات</span>
          </div>
        </div>

        ${(diag.homeDeliveryMonthly > 0 || diag.restaurantsMonthly > 0 || diag.workFoodMonthly > 0 || diag.workTotalMonthly > 0 || diag.fuelMonthly > 0) ? `
          <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:0 0 8px">
            <div class="diag-cell" style="border-right:3px solid #C84B31">
              <span class="diag-lbl">دليفري البيت (رفاهية)</span>
              <strong class="diag-val num" style="color:#C84B31">≈ ${formatMoney(Math.round(diag.homeDeliveryMonthly))}</strong>
              ${diag.restaurantsMonthly > 0 ? `<span class="diag-sub">منها حلويات ${formatNum(Math.round(diag.restaurantsMonthly))}</span>` : '<span class="diag-sub">فئة مستقلة</span>'}
            </div>
            <div class="diag-cell" style="border-right:3px solid #0F8B8D">
              <span class="diag-lbl">وجبات العمل/شهر</span>
              <strong class="diag-val num" style="color:#0F8B8D">≈ ${formatMoney(Math.round(diag.workFoodMonthly))}</strong>
              <span class="diag-sub">مصاريف مهنية</span>
            </div>
            <div class="diag-cell" style="border-right:3px solid var(--primary)">
              <span class="diag-lbl">مصاريف الشغل/شهر</span>
              <strong class="diag-val num" style="color:var(--primary)">≈ ${formatMoney(Math.round(diag.workTotalMonthly))}</strong>
              <span class="diag-sub">بدون البنزين</span>
            </div>
            <div class="diag-cell" style="border-right:3px solid #0284C7">
              <span class="diag-lbl">البنزين/شهر (مستقل)</span>
              <strong class="diag-val num" style="color:#0284C7">≈ ${formatMoney(Math.round(diag.fuelMonthly))}</strong>
              <span class="diag-sub">بند مستقل</span>
            </div>
          </div>
        ` : ''}

        ${diag.exceptionalItems.length > 0 ? `
          <label class="toggle-pill-row" style="margin-top:6px">
            <span>استبعاد المصاريف الاستثنائية من المتوسط (${formatNum(diag.exceptionalItems.length)} عمليات = ${formatMoney(diag.exceptionalTotal)})</span>
            <input type="checkbox" id="plan-toggle-exc" ${diag.excludeExceptional ? 'checked' : ''} />
          </label>
          <details class="ocr-details" style="margin-top:7px">
            <summary>عرض العمليات الاستثنائية المرصودة (${formatNum(diag.exceptionalItems.length)})</summary>
            <div style="display:flex;flex-direction:column;gap:5px;margin-top:7px;font-size:0.75rem">
              ${diag.exceptionalItems.map((t) => `
                <div style="display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-bottom:1px dashed var(--border)">
                  <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.description)} <span style="color:var(--text-muted)">(${esc(t.date.slice(5))})</span></span>
                  <strong class="num" style="white-space:nowrap;color:var(--pending)">${formatMoney(t.amount)}</strong>
                </div>
              `).join('')}
            </div>
          </details>
        ` : ''}

        ${diag.patterns.length ? `
          <div class="insights-list" style="margin-top:10px">
            ${diag.patterns.map((p) => `
              <div class="insight-card ${p.tone}" style="padding:8px 10px">
                <span class="insight-dot" style="margin-top:6px"></span>
                <p class="insight-card-body" style="margin:0;font-size:0.76rem">${esc(p.text)}</p>
              </div>
            `).join('')}
          </div>
        ` : ''}

        <div style="margin-top:10px;padding:9px 11px;border-radius:11px;background:var(--primary-soft);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:0.76rem">
          <span>
            <strong>سقف الصرف اليومي الآمن (${esc(safeDaily.monthLabel)}):</strong>
            متبقي ${formatNum(safeDaily.remainingDays)} يوم
          </span>
          <span class="num" style="font-weight:700;color:var(--primary-ink)">
            كاش: ${formatMoney(safeDaily.safePerDayCash)}/يوم
            ${safeDaily.currentMonthCredit > 0 ? ` • بعد الكريديت: ${formatMoney(safeDaily.safePerDayAfterCredit)}/يوم` : ''}
          </span>
        </div>
      </section>

      <!-- 1b) UPCOMING SALARIES & CREDIT CARD INSTALLMENTS (توقعات هذا الشهر) -->
      <section class="card" id="card-month-outlook">
        <div class="card-header" style="margin-bottom:8px">
          <div>
            <h2 class="card-title">المرتبات المنتظرة وأقساط الكريديت</h2>
            <span class="card-sub">توقعات ${esc(mo.monthLabel)} — تتحدث خطتك ورصيدك المتوقع تلقائياً</span>
          </div>
        </div>

        <!-- Salaries list -->
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:8px">
          <span style="font-size:0.76rem;font-weight:700;color:var(--text-secondary)">المرتبات الشهرية (${formatNum(mo.configuredSalaries.length)})</span>
          <button type="button" class="btn btn-xs btn-soft" id="btn-plan-add-salary" style="white-space:nowrap">+ راتب آخر</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:12px">
          ${mo.configuredSalaries.map((s) => `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:10px;background:var(--surface-2,var(--bg));border:1px solid ${s.needsAmount ? 'rgba(194,130,10,0.45)' : 'var(--border)'}">
              <div style="min-width:0;flex:1">
                <div style="font-weight:700;font-size:0.81rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(s.source)}</div>
                <div style="font-size:0.7rem;color:var(--text-muted);margin-top:2px">
                  ${s.amount > 0 ? `<b class="num" style="color:var(--text)">${formatMoney(s.amount)}</b> • ` : '<span style="color:var(--pending);font-weight:600">بانتظار إدخال المبلغ</span> • '}
                  يوم <span class="num">${formatNum(s.dayOfMonth)}</span>
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:5px;flex-shrink:0">
                ${s.isLogged
                  ? `<span style="font-size:0.7rem;font-weight:700;color:var(--income);background:var(--income-soft,rgba(20,122,84,0.12));padding:4px 8px;border-radius:999px;white-space:nowrap">✓ مسجّل</span>`
                  : (s.needsAmount
                    ? `<button type="button" class="btn btn-xs btn-primary" data-psal-edit="${esc(s.id)}">أدخل المبلغ</button>`
                    : `<button type="button" class="btn btn-xs btn-income" data-psal-log="${esc(s.id)}" style="white-space:nowrap">قبض ✓</button>`)}
                ${!s.needsAmount ? `<button type="button" class="btn btn-xs btn-outline" data-psal-edit="${esc(s.id)}">تعديل</button>` : ''}
              </div>
            </div>
          `).join('')}
        </div>

        <!-- Credit Installments list -->
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:6px;flex-wrap:wrap;padding-top:10px;border-top:1px dashed var(--border)">
          <span style="font-size:0.76rem;font-weight:700;color:var(--text-secondary)">
            أقساط الكريديت الشهرية
            ${mo.installmentsMonthlyTotal > 0 ? `<span class="num" style="color:var(--expense)">(${formatMoney(mo.installmentsMonthlyTotal)}/شهر)</span>` : ''}
          </span>
          <div style="display:flex;align-items:center;gap:5px">
            <button type="button" class="btn btn-xs btn-primary" id="btn-plan-import-epp" style="white-space:nowrap">📷 استيراد شيت</button>
            <button type="button" class="btn btn-xs btn-soft" id="btn-plan-add-inst" style="white-space:nowrap">+ قسط</button>
          </div>
        </div>
        ${instRows.length ? `
          ${mo.installmentsPortfolio?.reliefTimeline?.length ? `
            <div class="epp-relief-box">
              <strong>📉 خريطة تخفيف الأقساط:</strong>
              ${mo.installmentsPortfolio.reliefTimeline.slice(0, 2).map((m) => `
                من <strong>${esc(m.label)}</strong> ينخفض القسط بـ <b class="num" style="color:var(--income)">−${formatMoney(m.freedMonthly)}/ش</b> (ليصبح <b class="num">${formatMoney(m.newMonthlyTotal)}/ش</b>)
              `).join(' • ')}
              ${mo.installmentsPortfolio.remainingTotal > 0 ? `<div style="margin-top:2px;color:var(--text-secondary)">إجمالي المتبقي لكل الأقساط: <b class="num">${formatMoney(mo.installmentsPortfolio.remainingTotal)}</b>${mo.installmentsPortfolio.longestEndLabel ? ` • آخر قسط ينتهي <b>${esc(mo.installmentsPortfolio.longestEndLabel)}</b>` : ''}</div>` : ''}
            </div>
          ` : ''}
          <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:12px">
            ${instRows.map((it) => {
              const isPaid = Array.isArray(it.paidMonths) && it.paidMonths.includes(mo.monthPrefix);
              const isDone = typeof it.remainingMonths === 'number' && it.remainingMonths <= 0 && !isPaid;
              return `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:10px;background:var(--surface-2,var(--bg));border:1px solid var(--border)">
                  <div style="min-width:0;flex:1">
                    <div style="font-weight:700;font-size:0.81rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
                      ${esc(it.name)}${it.cardLast4 ? ` <span style="font-size:0.67rem;color:var(--text-muted);font-weight:600" class="num">****${esc(it.cardLast4)}</span>` : ''}
                    </div>
                    <div style="font-size:0.7rem;color:var(--text-muted);margin-top:2px;line-height:1.45">
                      <b class="num" style="color:var(--expense)">${formatMoney(it.monthlyAmount)}</b> • يوم <span class="num">${formatNum(it.dueDay || 25)}</span>
                      ${typeof it.remainingMonths === 'number' ? ` • <span style="white-space:nowrap">متبقي <span class="num">${formatNum(it.remainingMonths)}</span> شهر</span>` : ''}
                      ${it.endMonthLabel ? ` • <span style="white-space:nowrap">ينتهي ${esc(it.endMonthLabel)}</span>` : ''}
                      ${it.remainingTotal > 0 ? ` • <span style="white-space:nowrap">باقي <span class="num">${formatMoney(it.remainingTotal)}</span></span>` : ''}
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:4px;flex-shrink:0">
                    ${isPaid
                      ? `<span style="font-size:0.69rem;font-weight:700;color:var(--income);background:var(--income-soft,rgba(20,122,84,0.12));padding:4px 7px;border-radius:999px;white-space:nowrap">✓ مدفوع</span>`
                      : (isDone
                        ? `<span style="font-size:0.69rem;color:var(--text-muted)">منتهي</span>`
                        : `<button type="button" class="btn btn-xs btn-primary" data-inst-pay="${esc(it.id)}">✓ تم الدفع</button>`)}
                    <button type="button" class="btn btn-xs btn-outline" data-inst-edit="${esc(it.id)}" title="تعديل">تعديل</button>
                    <button type="button" class="btn btn-xs btn-outline" data-inst-del="${esc(it.id)}" title="حذف" style="color:var(--expense);padding:4px 7px">×</button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        ` : `
          <div style="padding:10px 12px;border-radius:10px;border:1px dashed var(--border);font-size:0.74rem;color:var(--text-muted);text-align:center;margin-bottom:12px">
            اضغط <strong>«📷 استيراد شيت»</strong> لرفع صورة/PDF جدول أقساط البنك (EPP) تلقائياً، أو <strong>«+ قسط»</strong> لإضافة قسط يدوي.
          </div>
        `}

        <!-- Projected End-of-Month Cashflow Box -->
        <div id="month-outlook-summary" style="padding:10px 12px;border-radius:11px;background:var(--primary-soft);border:1px solid rgba(13,110,110,0.18)">
          <div style="font-size:0.75rem;font-weight:700;color:var(--primary-ink);margin-bottom:6px">صافي ${esc(mo.monthLabel)} المتوقع</div>
          <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;font-size:0.71rem;margin-bottom:8px">
            <div>
              <span style="color:var(--text-muted);display:block">الكاش الحالي</span>
              <strong class="num">${formatMoney(mo.currentCashLeft)}</strong>
            </div>
            <div>
              <span style="color:var(--text-muted);display:block">+ مرتبات منتظرة</span>
              <strong class="num" style="color:var(--income)">+${formatMoney(mo.pendingSalaryTotal)}</strong>
            </div>
            <div>
              <span style="color:var(--text-muted);display:block">− أقساط منتظرة</span>
              <strong class="num" style="color:var(--expense)">−${formatMoney(mo.pendingInstallmentsTotal)}</strong>
            </div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:6px;padding-top:7px;border-top:1px dashed rgba(13,110,110,0.25);font-size:0.76rem">
            <span>
              المتوقع كاش:
              <strong class="num" style="font-size:0.92rem;color:${mo.projectedCashBeforeDeferred >= 0 ? 'var(--primary-ink)' : 'var(--expense)'}">${formatMoney(mo.projectedCashBeforeDeferred)}</strong>
            </span>
            ${mo.deferredCreditTotal > 0 ? `
              <span style="color:var(--text-secondary);font-size:0.72rem">
                بعد الكريديت المؤجل (${formatNum(mo.deferredCreditTotal)}):
                <strong class="num" style="color:${mo.projectedNetAfterAll >= 0 ? 'var(--text)' : 'var(--expense)'}">${formatMoney(mo.projectedNetAfterAll)}</strong>
              </span>
            ` : ''}
          </div>
        </div>
      </section>

      <!-- 2) SMART INCOME ALLOCATION PLANNER (خطة توزيع الدخل) -->
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">خطة توزيع الدخل القادمة</h2>
            <span class="card-sub">نسب مئوية + مبالغ شهرية وأسبوعية تقريبية</span>
          </div>
          <span class="plan-conf-badge ${sumOk ? 'high' : 'low'}" id="plan-sum-badge">
            المجموع: ${formatNum(isCustom ? plan.customPctSum : 100)}% ${sumOk ? '✓' : '!'}
          </span>
        </div>

        <label for="plan-inc-input" style="display:block;font-size:0.74rem;font-weight:700;color:var(--text-secondary);margin-bottom:5px">
          الدخل الشهري المتوقع (${esc(sym)}) — راتب ثابت ${formatMoney(inc.fixedSalaryMonthly)} + لستات يومية
        </label>
        <div class="plan-income-row">
          <input type="number" id="plan-inc-input" class="plan-income-input num" min="1000" step="500" inputmode="numeric" value="${Math.round(inc.plannedMonthly)}" />
          <button type="button" class="btn btn-sm btn-primary" id="btn-plan-inc-apply">تحديث</button>
        </div>
        <div class="scenario-chips">
          ${[
            ['متحفظ', inc.scenarios.conservative, 'شهور هادئة'],
            ['متوقع', inc.scenarios.expected, 'تلقائي'],
            ['ممتاز', inc.scenarios.optimistic, 'شهور نشطة'],
            ...(inc.currentMonthNewIncome >= 5000 ? [['دخل الشهر حتى الآن', Math.round(inc.currentMonthNewIncome), 'بدون مرحّل']] : [])
          ].map(([lbl, val, sub]) => `
            <button type="button" class="scenario-chip ${Math.abs(inc.plannedMonthly - val) < 10 ? 'active' : ''}" data-scen="${val}" title="${sub}">
              ${lbl}: <b class="num">${formatNum(val)}</b>
            </button>
          `).join('')}
        </div>

        <div class="profile-grid">
          ${['smart', 'balanced', 'aggressive', 'custom'].map((k) => {
            const pm = plan.profilesMeta[k];
            return `
              <button type="button" class="profile-card ${plan.profile === k ? 'active' : ''}" data-pprof="${k}">
                <strong>${esc(pm.label)}</strong>
                <span>${esc(pm.sub)}</span>
                <span class="profile-save-tag num">تحويش ${formatNum(pm.savePct)}%</span>
              </button>
            `;
          }).join('')}
        </div>

        <div class="stacked-alloc-bar" id="plan-stacked-bar" aria-label="شريط توزيع النسب">
          ${buckets.map((b) => `
            <div class="stacked-alloc-seg" data-seg="${b.id}" style="width:${b.pct}%;background:${b.color}" title="${esc(b.shortName)} ${b.pct}%"></div>
          `).join('')}
        </div>

        ${isCustom && !sumOk ? `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;border-radius:10px;background:var(--pending-soft);color:var(--pending);font-size:0.75rem;font-weight:600;margin-bottom:10px">
            <span>مجموع النسب حالياً ${formatNum(plan.customPctSum)}% (لازم يساوي 100%)</span>
            <button type="button" class="btn btn-xs btn-outline" id="btn-norm-pcts">موازنة إلى 100%</button>
          </div>
        ` : ''}

        <div style="display:flex;flex-direction:column;gap:8px" id="plan-buckets-list">
          ${buckets.map((b) => `
            <div class="plan-bucket-row ${b.isSaving ? 'saving' : ''}" data-brow="${b.id}">
              <div class="plan-bucket-head">
                <span class="plan-bucket-title">
                  <i class="cb-dot" style="background:${b.color}"></i>
                  <span>${esc(b.name)}</span>
                </span>
                <span class="plan-pct-pill num" data-bpct="${b.id}">${formatNum(b.pct)}%</span>
              </div>
              <div class="plan-bucket-amts">
                <span class="plan-bucket-mo num" data-bmo="${b.id}">≈ ${formatMoney(b.monthlyApprox)} <span style="font-size:0.7rem;font-weight:500;color:var(--text-muted)">/ شهر</span></span>
                <span class="num" style="color:var(--text-secondary);font-size:0.73rem" data-bwk="${b.id}">≈ ${formatMoney(b.weeklyApprox)} / أسبوع</span>
              </div>
              ${isCustom ? `
                <div class="plan-slider-row">
                  <button type="button" class="pct-step-btn" data-pstep="${b.id}" data-dir="-1" aria-label="تقليل">−</button>
                  <input type="range" min="0" max="80" step="1" value="${b.pct}" data-pslider="${b.id}" aria-label="${esc(b.shortName)}" />
                  <button type="button" class="pct-step-btn" data-pstep="${b.id}" data-dir="1" aria-label="زيادة">+</button>
                </div>
              ` : ''}
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:0.68rem;color:var(--text-muted);flex-wrap:wrap">
                <span>${esc(b.hint)}</span>
                ${!b.isSaving && b.actualMonthlyEst > 0 ? `
                  <span class="num" style="color:${b.actualMonthlyEst > b.monthlyTarget * 1.05 ? 'var(--expense)' : 'var(--income)'};font-weight:600">
                    صرفك الحالي ≈ ${formatMoney(Math.round(b.actualMonthlyEst))} (${formatNum(b.actualPctOfIncome)}%)
                  </span>
                ` : (b.id === 'wealth' && plan.goldGramsMonthly > 0 ? `<span class="num" style="color:var(--pending);font-weight:700">≈ ${formatNum(plan.goldGramsMonthly, 1)} جم ذهب/شهر</span>` : '')}
              </div>
            </div>
          `).join('')}
        </div>

        <div class="plan-save-banner" id="plan-save-banner">
          <div>
            <div style="font-size:0.72rem;font-weight:600;opacity:0.9">إجمالي التحويش الشهري (طوارئ + ذهب/أصول)</div>
            <strong class="num" style="font-size:1.05rem">≈ ${formatMoney(plan.totalSavingMonthly)} / شهر (${formatNum(plan.totalSavingPct)}%)</strong>
          </div>
          <div style="text-align:left;font-size:0.74rem;font-weight:700" class="num">
            سنوياً: ≈ ${formatMoney(plan.totalSavingYearly)}${goldNote(plan.totalSavingYearly)}
          </div>
        </div>

        ${plan.profile === 'smart' && plan.smartReasons.length ? `
          <details class="ocr-details" style="margin-top:9px" open>
            <summary>ليه اقترحنا النسب دي بالذات؟</summary>
            <ul style="margin:6px 0 0;padding-right:18px;display:flex;flex-direction:column;gap:4px;font-size:0.74rem;color:var(--text-secondary)">
              ${plan.smartReasons.map((r) => `<li>${esc(r)}</li>`).join('')}
            </ul>
          </details>
        ` : ''}

        ${hasAiKey ? `
          <div style="margin-top:10px">
            <button type="button" class="btn btn-outline btn-sm" id="btn-ai-coach" style="width:100%" ${ui.aiCoachBusy ? 'disabled' : ''}>
              ${icon('spark')} ${ui.aiCoachBusy ? 'جاري استشارة الذكاء الاصطناعي...' : 'رأي الذكاء الاصطناعي في خطتي (اختياري)'}
            </button>
            ${ui.aiCoachText ? `<div class="ai-coach-box">${esc(ui.aiCoachText)}</div>` : ''}
          </div>
        ` : ''}
      </section>

      <!-- 3) CATEGORY-LEVEL APPROXIMATE BUDGETS (التوزيع التفصيلي بالفئات) -->
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">توزيع مصاريفك بالفئات (تقريبي)</h2>
            <span class="card-sub">سقف المصاريف الشهري: <b class="num">${formatMoney(plan.totalSpendMonthly)}</b> (${formatNum(plan.totalSpendPct)}%) • أسبوعياً: <b class="num">${formatMoney(plan.totalSpendWeekly)}</b></span>
          </div>
        </div>
        <div class="cat-plan-list">
          ${categoryPlan.map((c) => {
            const pillCls = c.note.includes('ثابت') ? 'fixed' : (c.note.includes('ترشيد') || c.note.includes('ضبط') ? 'trim' : '');
            const bkBadge = (c.bucket === 'leisure' || c.id === 'home_delivery' || c.id === 'leisure')
              ? `<span style="font-size:0.62rem;font-weight:700;padding:1px 6px;border-radius:999px;background:rgba(109,89,122,0.14);color:#6D597A;white-space:nowrap">رفاهية</span>`
              : ((c.bucket === 'fuel' || c.id === 'fuel')
                ? `<span style="font-size:0.62rem;font-weight:700;padding:1px 6px;border-radius:999px;background:rgba(2,132,199,0.13);color:#0284C7;white-space:nowrap">بنزين</span>`
                : ((c.bucket === 'pro' || c.id === 'work' || c.id === 'car_maint')
                  ? `<span style="font-size:0.62rem;font-weight:700;padding:1px 6px;border-radius:999px;background:rgba(15,139,141,0.12);color:#0F8B8D;white-space:nowrap">شغل</span>`
                  : ''));
            return `
              <div class="cat-plan-row">
                <div class="cat-plan-top">
                  <span style="display:flex;align-items:center;gap:5px;font-weight:700;min-width:0;flex-wrap:wrap">
                    <i class="cb-dot" style="background:${c.color}"></i>
                    <span>${esc(c.name)}</span>
                    ${bkBadge}
                    <span class="cat-note-pill ${pillCls}">${esc(c.note)}</span>
                  </span>
                  <span class="num" style="font-weight:700;white-space:nowrap">≈ ${formatMoney(c.recommendedMonthly)}</span>
                </div>
                <div class="cat-plan-meta">
                  <span class="num">
                    النسبة: <b>${formatNum(c.recommendedPct, 1)}%</b> • أسبوعياً: <b>${formatMoney(c.recommendedWeekly)}</b>
                  </span>
                  ${c.actualMonthly > 0 ? `
                    <span class="num">
                      حالي ≈ ${formatNum(c.actualMonthly)}
                      ${c.deltaMonthly < -25 ? ` (<b style="color:var(--income)">وفر ${formatNum(Math.abs(c.deltaMonthly))}</b>)` : ''}
                    </span>
                  ` : ''}
                </div>
                ${Array.isArray(c.subBreakdown) && c.subBreakdown.length > 1 ? `
                  <div style="margin-top:4px;font-size:0.65rem;color:var(--text-muted);line-height:1.5">
                    ${c.subBreakdown.map((sb) => `${esc(sb.name)} <b class="num" style="color:var(--text-secondary)">≈ ${formatNum(sb.amount)}</b>`).join(' • ')}
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
        <button type="button" class="btn btn-primary" id="btn-apply-plan-budgets" style="width:100%;margin-top:12px">
          ${icon('check')} اعتماد الخطة كميزانيات للتطبيق
        </button>
      </section>

      <!-- 4) INSTANT PER-CASE / DAILY LIST SPLITTER (حاسبة تقسيم اللستة) -->
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">قسّم دخل اللستة فور القبض</h2>
            <span class="card-sub">قاعدة «ادفع لنفسك أولاً» — احجز التحويش قبل ما الفلوس تتصرف</span>
          </div>
        </div>
        <div class="plan-income-row" style="margin-bottom:7px">
          <input type="number" id="split-amt-input" class="plan-income-input num" min="0" step="100" inputmode="numeric" value="${Math.round(ui.splitAmount)}" placeholder="مبلغ اللستة أو المرتب" />
          <span style="font-size:0.82rem;font-weight:700;color:var(--text-secondary)">${esc(sym)}</span>
        </div>
        <div class="scenario-chips" style="margin-bottom:8px">
          ${quickPayouts.map((v) => `
            <button type="button" class="scenario-chip ${Math.round(ui.splitAmount) === v ? 'active' : ''}" data-qsplit="${v}">
              ${v === Math.round(inc.fixedSalaryMonthly) ? 'المرتب ' : ''}<b class="num">${formatNum(v)}</b>
            </button>
          `).join('')}
        </div>
        ${creditPlan ? `
          <label class="toggle-pill-row" style="margin-bottom:4px">
            <span>حجز 30% أولاً لسداد كريديت كارد (${formatMoney(creditPlan.totalCredit)})</span>
            <input type="checkbox" id="split-prio-credit" ${state.settings.splitPrioritizeCredit ? 'checked' : ''} />
          </label>
        ` : ''}
        <div id="split-result-box">${renderSplitResultHtml(plan, ui.splitAmount)}</div>
      </section>

      <!-- 5) INTERACTIVE SAVINGS OPPORTUNITIES SIMULATOR (كاشف فرص التوفير) -->
      ${opportunities.length ? `
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">فرص توفير من أرقامك الحقيقية</h2>
              <span class="card-sub">جرّب تفعيل الخطوات وشوف هتوفر كام في السنة</span>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px" id="opp-list">
            ${opportunities.map((o) => {
              const checked = ui.checkedOpps.has(o.id);
              return `
                <label class="opp-row ${checked ? 'checked' : ''}" data-opprow="${o.id}">
                  <input type="checkbox" data-opp="${o.id}" ${checked ? 'checked' : ''} />
                  <div style="flex:1;min-width:0">
                    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:6px;flex-wrap:wrap">
                      <strong style="font-size:0.8rem">${esc(o.title)}</strong>
                      <span class="num" style="font-size:0.78rem;font-weight:700;color:var(--income);white-space:nowrap">+${formatMoney(o.monthlySaving)}/شهر</span>
                    </div>
                    <p style="margin:3px 0 0;font-size:0.71rem;color:var(--text-secondary);line-height:1.5">${esc(o.detail)}</p>
                  </div>
                </label>
              `;
            }).join('')}
          </div>
          <div class="plan-save-banner" id="opp-total-banner" style="margin-top:10px">
            <div>
              <div style="font-size:0.71rem;font-weight:600">الوفر الإضافي بالخطوات المختارة</div>
              <strong class="num" style="font-size:0.98rem">≈ ${formatMoney(selectedOppMonthly)} / شهر</strong>
            </div>
            <div class="num" style="font-size:0.76rem;font-weight:700">
              سنوياً: ≈ ${formatMoney(selectedOppYearly)}${goldNote(selectedOppYearly)}
            </div>
          </div>
        </section>
      ` : ''}

      <!-- 6) SAVINGS GOALS / JARS + CREDIT PAYOFF + GOLD TRACKER (حصّالات التحويش) -->
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">حصّالات وأهداف التحويش</h2>
            <span class="card-sub">إجمالي المحوّش في الحصّالات: <b class="num">${formatMoney(totalSavedInGoals)}</b></span>
          </div>
          <button type="button" class="btn btn-xs btn-primary" id="btn-add-goal">+ هدف جديد</button>
        </div>

        ${creditPlan ? `
          <div style="padding:10px 11px;border-radius:11px;background:var(--pending-soft);border:1px solid rgba(180,105,14,0.25);margin-bottom:10px;font-size:0.75rem;display:flex;flex-direction:column;gap:6px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <strong style="color:var(--pending)">فاتورة كريديت مؤجلة: <span class="num">${formatMoney(creditPlan.totalCredit)}</span></strong>
              <button type="button" class="btn btn-xs btn-outline" id="btn-settle-credit" style="background:var(--surface)">تسجيل السداد ✓</button>
            </div>
            <span style="color:var(--text-secondary)">
              لو خصّصت <b class="num">${formatMoney(creditPlan.perList30)}</b> (30%) من كل لستة تتسدد في <b class="num">${formatNum(creditPlan.listsAt30)}</b> لستة — أو بـ 50% (<b class="num">${formatMoney(creditPlan.perList50)}</b>) في <b class="num">${formatNum(creditPlan.listsAt50)}</b> لستات.
              ${creditPlan.canPayFromCashNow ? ` (أو سداد كامل الآن ويتبقى كاش <b class="num">${formatMoney(creditPlan.cashAfterFullPay)}</b>)` : ''}
            </span>
          </div>
        ` : ''}

        <div style="display:flex;flex-direction:column;gap:9px">
          ${goals.length ? goals.map((g) => {
            const target = Math.max(1, Number(g.target) || 1);
            const saved = Math.max(0, Number(g.saved) || 0);
            const pct = Math.min(100, Math.round((saved / target) * 100));
            const rem = Math.max(0, target - saved);
            const listsEst = inc.avgPerList > 0 && rem > 0 ? Math.ceil(rem / Math.max(500, inc.avgPerList * 0.35)) : 0;
            const monthlyPool = g.kind === 'emergency'
              ? (buckets.find((b) => b.id === 'emergency')?.monthlyApprox || 0)
              : (buckets.find((b) => b.id === 'wealth')?.monthlyApprox || plan.totalSavingMonthly || 0);
            const monthsEst = monthlyPool > 0 && rem > 0 ? Math.ceil(rem / monthlyPool) : 0;
            return `
              <div class="goal-card">
                <div class="goal-head">
                  <div style="min-width:0">
                    <strong style="font-size:0.84rem;display:flex;align-items:center;gap:6px">
                      <i class="cb-dot" style="background:${g.color || 'var(--primary)'}"></i>
                      <span>${esc(g.name)}</span>
                    </strong>
                    ${g.note ? `<div style="font-size:0.69rem;color:var(--text-muted);margin-top:2px">${esc(g.note)}</div>` : ''}
                  </div>
                  <span class="plan-pct-pill num" style="color:${pct >= 100 ? 'var(--income)' : 'var(--text)'}">${formatNum(pct)}%</span>
                </div>
                <div class="cb-bar" style="height:8px">
                  <div class="cb-bar-fill" style="width:${pct}%;background:${pct >= 100 ? 'var(--income)' : (g.color || 'var(--primary)')}"></div>
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:0.73rem;flex-wrap:wrap">
                  <span class="num"><strong>${formatMoney(saved)}</strong> / ${formatMoney(target)}${g.kind === 'gold' && plan.goldPrice > 0 ? ` (${formatNum(saved / plan.goldPrice, 1)} / ${formatNum(target / plan.goldPrice, 1)} جم)` : ''}</span>
                  <span style="color:var(--text-muted);font-size:0.69rem">
                    ${rem <= 0 ? 'اكتمل الهدف! 🎉' : (g.kind === 'debt' ? `باقي ${formatMoney(rem)}` : `باقي ${formatMoney(rem)}${monthsEst > 0 ? ` • ≈ ${formatNum(monthsEst)} شهر` : (listsEst > 0 ? ` • ≈ ${formatNum(listsEst)} لستة` : '')}`)}
                  </span>
                </div>
                <div class="goal-actions">
                  <button type="button" class="btn btn-xs btn-primary" data-gdep="${esc(g.id)}">+ إيداع</button>
                  <button type="button" class="btn btn-xs btn-outline" data-gwdr="${esc(g.id)}" ${saved <= 0 ? 'disabled' : ''}>− سحب</button>
                  <button type="button" class="btn btn-xs btn-outline" data-gedit="${esc(g.id)}">تعديل</button>
                  <button type="button" class="btn-link" data-gdel="${esc(g.id)}" style="color:var(--expense);margin-right:auto;font-size:0.72rem">حذف</button>
                </div>
              </div>
            `;
          }).join('') : `<div class="empty-state" style="padding:18px 8px"><span>أضف أول هدف تحويش (طوارئ، ذهب، سفر، مؤتمر...)</span></div>`}
        </div>

        <div class="divider" style="margin:12px 0"></div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <label for="gold-price-input" style="font-size:0.73rem;color:var(--text-secondary);font-weight:600">
            سعر جرام الذهب (اختياري لحساب الجرامات):
          </label>
          <div style="display:flex;gap:6px;align-items:center">
            <input type="number" id="gold-price-input" class="input num" style="width:110px;padding:5px 8px;font-size:0.78rem" min="0" step="10" inputmode="numeric" placeholder="مثلاً 4600" value="${plan.goldPrice > 0 ? Math.round(plan.goldPrice) : ''}" />
            <button type="button" class="btn btn-xs btn-outline" id="btn-save-gold">حفظ</button>
          </div>
        </div>
      </section>
    </div>
  `;

  // Bind subtabs
  bindAnalyticsSubtabs(root);

  // Exclude exceptional toggle
  document.getElementById('plan-toggle-exc')?.addEventListener('change', (e) => {
    state.settings.planExcludeExceptional = e.target.checked;
    ui.checkedOpps = null;
    persist(false);
    render();
  });

  // Income scenario & custom input
  const applyIncomeInput = () => {
    const raw = Number(document.getElementById('plan-inc-input')?.value);
    if (!Number.isFinite(raw) || raw < 1000) {
      showToast('اكتب دخل شهري صحيح (1,000 فأكثر)');
      return;
    }
    state.settings.plannedMonthlyIncome = Math.round(raw);
    triggerHaptic('light');
    persist(false);
    render();
  };
  document.getElementById('btn-plan-inc-apply')?.addEventListener('click', applyIncomeInput);
  document.getElementById('plan-inc-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); applyIncomeInput(); }
  });
  root.querySelectorAll('[data-scen]').forEach((b) => {
    b.addEventListener('click', () => {
      const val = Number(b.dataset.scen) || 0;
      state.settings.plannedMonthlyIncome = Math.abs(val - inc.scenarios.expected) < 10 ? 0 : val;
      triggerHaptic('light');
      persist(false);
      render();
    });
  });

  // Profile cards
  root.querySelectorAll('[data-pprof]').forEach((b) => {
    b.addEventListener('click', () => {
      const next = b.dataset.pprof;
      if (next === 'custom' && state.settings.planProfile !== 'custom') {
        // Seed custom sliders from the currently active profile percentages for easy tweaking
        const seed = {};
        buckets.forEach((bk) => { seed[bk.id] = bk.pct; });
        state.settings.customPlanPcts = seed;
      }
      state.settings.planProfile = next;
      triggerHaptic('light');
      persist(false);
      render();
    });
  });

  // Live custom percentage sliders & +/- steppers
  const refreshCustomDom = () => {
    const pcts = state.settings.customPlanPcts;
    const sum = Object.values(pcts).reduce((a, v) => a + (Number(v) || 0), 0);
    const badge = document.getElementById('plan-sum-badge');
    if (badge) {
      badge.textContent = `المجموع: ${formatNum(sum)}% ${sum === 100 ? '✓' : '!'}`;
      badge.className = `plan-conf-badge ${sum === 100 ? 'high' : 'low'}`;
    }
    for (const b of buckets) {
      const p = Number(pcts[b.id]) || 0;
      const mo = p > 0 ? Math.round(((inc.plannedMonthly * p) / 100) / 50) * 50 : 0;
      const wk = p > 0 ? Math.round(((inc.plannedMonthly * p) / 100 / 4.33) / 50) * 50 : 0;
      const pctEl = root.querySelector(`[data-bpct="${b.id}"]`);
      const moEl = root.querySelector(`[data-bmo="${b.id}"]`);
      const wkEl = root.querySelector(`[data-bwk="${b.id}"]`);
      const segEl = root.querySelector(`[data-seg="${b.id}"]`);
      if (pctEl) pctEl.textContent = `${formatNum(p)}%`;
      if (moEl) moEl.innerHTML = `≈ ${formatMoney(mo)} <span style="font-size:0.7rem;font-weight:500;color:var(--text-muted)">/ شهر</span>`;
      if (wkEl) wkEl.textContent = `≈ ${formatMoney(wk)} / أسبوع`;
      if (segEl) segEl.style.width = `${sum > 0 ? (p / Math.max(100, sum)) * 100 : 0}%`;
    }
    const savePct = (Number(pcts.emergency) || 0) + (Number(pcts.wealth) || 0);
    const saveMo = Math.round(((inc.plannedMonthly * savePct) / 100) / 50) * 50;
    const ban = document.getElementById('plan-save-banner');
    if (ban) {
      ban.innerHTML = `
        <div>
          <div style="font-size:0.72rem;font-weight:600;opacity:0.9">إجمالي التحويش الشهري (طوارئ + ذهب/أصول)</div>
          <strong class="num" style="font-size:1.05rem">≈ ${formatMoney(saveMo)} / شهر (${formatNum(savePct)}%)</strong>
        </div>
        <div style="text-align:left;font-size:0.74rem;font-weight:700" class="num">
          سنوياً: ≈ ${formatMoney(saveMo * 12)}${goldNote(saveMo * 12)}
        </div>
      `;
    }
  };

  root.querySelectorAll('[data-pslider]').forEach((sl) => {
    sl.addEventListener('input', () => {
      state.settings.customPlanPcts[sl.dataset.pslider] = Number(sl.value) || 0;
      refreshCustomDom();
    });
    sl.addEventListener('change', () => {
      persist(false);
      render();
    });
  });

  root.querySelectorAll('[data-pstep]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.pstep;
      const dir = Number(btn.dataset.dir) || 0;
      const curV = Number(state.settings.customPlanPcts[id]) || 0;
      state.settings.customPlanPcts[id] = Math.max(0, Math.min(80, curV + dir));
      triggerHaptic('light');
      persist(false);
      render();
    });
  });

  document.getElementById('btn-norm-pcts')?.addEventListener('click', () => {
    state.settings.customPlanPcts = normalizePcts(state.settings.customPlanPcts);
    triggerHaptic('light');
    persist(false);
    render();
    showToast('تم موازنة النسب تلقائياً إلى 100%');
  });

  // Apply smart plan to app monthly / weekly / category budgets (with Undo!)
  document.getElementById('btn-apply-plan-budgets')?.addEventListener('click', () => {
    const prevSnapshot = {
      monthlyBudget: state.settings.monthlyBudget,
      weeklyBudget: state.settings.weeklyBudget,
      categoryBudgets: { ...(state.settings.categoryBudgets || {}) }
    };
    state.settings.monthlyBudget = Math.max(1000, plan.totalSpendMonthly);
    state.settings.weeklyBudget = Math.max(250, plan.totalSpendWeekly);
    const nextCat = { ...(state.settings.categoryBudgets || {}) };
    for (const c of categoryPlan) {
      if (c.recommendedMonthly > 0) nextCat[c.id] = c.recommendedMonthly;
    }
    state.settings.categoryBudgets = nextCat;
    triggerHaptic('medium');
    persist(false);
    showToast(`تم اعتماد ميزانية ${formatMoney(state.settings.monthlyBudget)}/شهر و ${formatMoney(state.settings.weeklyBudget)}/أسبوع`, {
      undoFn: () => {
        state.settings.monthlyBudget = prevSnapshot.monthlyBudget;
        state.settings.weeklyBudget = prevSnapshot.weeklyBudget;
        state.settings.categoryBudgets = prevSnapshot.categoryBudgets;
        persist(false);
        render();
      },
      duration: 5000
    });
  });

  // Daily OR List Splitter (updates live without focus loss)
  const wireCopySplit = () => {
    document.getElementById('btn-copy-split')?.addEventListener('click', async () => {
      const creditDue = plan.creditPlan?.totalCredit || 0;
      const sp = splitIncomingPayout(ui.splitAmount, plan.buckets, {
        prioritizeCredit: Boolean(state.settings.splitPrioritizeCredit) && creditDue > 0,
        creditDue,
        creditRatio: 0.30
      });
      const lines = [
        `تقسيمة مبلغ ${formatNum(sp.gross)} ${sym} (ميزان):`,
        ...(sp.creditSlice > 0 ? [`• سداد كريديت (30%): ${formatNum(sp.creditSlice)} ${sym}`] : []),
        ...sp.lines.map((l) => `• ${l.name} (${l.pct}%): ${formatNum(l.amount)} ${sym}`)
      ];
      try {
        await navigator.clipboard.writeText(lines.join('\n'));
        showToast('تم نسخ التقسيمة');
      } catch {
        showToast('تعذر النسخ التلقائي');
      }
    });
  };
  wireCopySplit();

  const updateSplitDom = () => {
    const box = document.getElementById('split-result-box');
    if (box) {
      box.innerHTML = renderSplitResultHtml(plan, ui.splitAmount);
      wireCopySplit();
    }
    root.querySelectorAll('[data-qsplit]').forEach((c) => {
      c.classList.toggle('active', Math.round(ui.splitAmount) === Number(c.dataset.qsplit));
    });
  };

  document.getElementById('split-amt-input')?.addEventListener('input', (e) => {
    ui.splitAmount = Math.max(0, Number(e.target.value) || 0);
    updateSplitDom();
  });
  root.querySelectorAll('[data-qsplit]').forEach((b) => {
    b.addEventListener('click', () => {
      ui.splitAmount = Number(b.dataset.qsplit) || 0;
      const inp = document.getElementById('split-amt-input');
      if (inp) inp.value = String(ui.splitAmount);
      triggerHaptic('light');
      updateSplitDom();
    });
  });
  document.getElementById('split-prio-credit')?.addEventListener('change', (e) => {
    state.settings.splitPrioritizeCredit = e.target.checked;
    persist(false);
    updateSplitDom();
  });

  // Savings opportunities checkboxes
  root.querySelectorAll('[data-opp]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const id = cb.dataset.opp;
      if (cb.checked) ui.checkedOpps.add(id);
      else ui.checkedOpps.delete(id);
      cb.closest('.opp-row')?.classList.toggle('checked', cb.checked);
      const sumMo = opportunities.filter((o) => ui.checkedOpps.has(o.id)).reduce((a, o) => a + o.monthlySaving, 0);
      const ban = document.getElementById('opp-total-banner');
      if (ban) {
        ban.innerHTML = `
          <div>
            <div style="font-size:0.71rem;font-weight:600">الوفر الإضافي بالخطوات المختارة</div>
            <strong class="num" style="font-size:0.98rem">≈ ${formatMoney(sumMo)} / شهر</strong>
          </div>
          <div class="num" style="font-size:0.76rem;font-weight:700">
            سنوياً: ≈ ${formatMoney(sumMo * 12)}${goldNote(sumMo * 12)}
          </div>
        `;
      }
    });
  });

  // Savings Goals actions
  document.getElementById('btn-add-goal')?.addEventListener('click', () => openGoalModal(null));
  root.querySelectorAll('[data-gdep]').forEach((b) => {
    b.addEventListener('click', () => {
      const g = goals.find((x) => x.id === b.dataset.gdep);
      if (g) openGoalAdjustModal(g, 1);
    });
  });
  root.querySelectorAll('[data-gwdr]').forEach((b) => {
    b.addEventListener('click', () => {
      const g = goals.find((x) => x.id === b.dataset.gwdr);
      if (g) openGoalAdjustModal(g, -1);
    });
  });
  root.querySelectorAll('[data-gedit]').forEach((b) => {
    b.addEventListener('click', () => {
      const g = goals.find((x) => x.id === b.dataset.gedit);
      if (g) openGoalModal(g);
    });
  });
  root.querySelectorAll('[data-gdel]').forEach((b) => {
    b.addEventListener('click', () => {
      const g = goals.find((x) => x.id === b.dataset.gdel);
      if (!g) return;
      openConfirmModal('حذف هدف التحويش', `هل تريد حذف حصّالة "${g.name}"؟`, () => {
        state.savingsGoals = goals.filter((x) => x.id !== g.id);
        persist(false);
        render();
        showToast('تم حذف الهدف');
      });
    });
  });

  document.getElementById('btn-settle-credit')?.addEventListener('click', () => openCreditPayoffModal());

  // Optional gold gram price
  const saveGoldPrice = () => {
    const val = Math.max(0, Number(document.getElementById('gold-price-input')?.value) || 0);
    state.settings.goldPricePerGram = val;
    persist(false);
    render();
    showToast(val > 0 ? `تم حفظ سعر الجرام المرجعي: ${formatMoney(val)}` : 'تم مسح سعر الجرام');
  };
  document.getElementById('btn-save-gold')?.addEventListener('click', saveGoldPrice);
  document.getElementById('gold-price-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); saveGoldPrice(); }
  });

  // Optional AI Coach
  document.getElementById('btn-ai-coach')?.addEventListener('click', async () => {
    ui.aiCoachBusy = true;
    render();
    try {
      ui.aiCoachText = await generateAICoachAdvice(plan, state.settings);
    } catch (err) {
      showToast(`تعذر الاتصال بالذكاء الاصطناعي: ${err.message || err}`);
    } finally {
      ui.aiCoachBusy = false;
      render();
    }
  });

  // Multi-salary & Monthly Credit Card Installments actions
  document.getElementById('btn-plan-add-salary')?.addEventListener('click', () => openSalaryModal(null));
  root.querySelectorAll('[data-psal-edit]').forEach((b) => {
    b.addEventListener('click', () => {
      const sal = (state.monthlySalaries || []).find((x) => x.id === b.dataset.psalEdit);
      if (sal) openSalaryModal(sal);
    });
  });
  root.querySelectorAll('[data-psal-log]').forEach((b) => {
    b.addEventListener('click', () => {
      const sal = (state.monthlySalaries || []).find((x) => x.id === b.dataset.psalLog);
      if (sal) recordMonthlySalary(sal);
    });
  });
  document.getElementById('btn-plan-import-epp')?.addEventListener('click', () => openImportEppModal());
  document.getElementById('btn-plan-add-inst')?.addEventListener('click', () => openInstallmentModal(null));
  root.querySelectorAll('[data-inst-pay]').forEach((b) => {
    b.addEventListener('click', () => {
      const inst = (state.creditInstallments || []).find((x) => x.id === b.dataset.instPay);
      if (inst) payInstallmentThisMonth(inst, plan.monthOutlook.monthPrefix, plan.monthOutlook.monthLabel);
    });
  });
  root.querySelectorAll('[data-inst-edit]').forEach((b) => {
    b.addEventListener('click', () => {
      const inst = (state.creditInstallments || []).find((x) => x.id === b.dataset.instEdit);
      if (inst) openInstallmentModal(inst);
    });
  });
  root.querySelectorAll('[data-inst-del]').forEach((b) => {
    b.addEventListener('click', () => {
      const inst = (state.creditInstallments || []).find((x) => x.id === b.dataset.instDel);
      if (!inst) return;
      openConfirmModal('حذف قسط كريديت', `هل تريد حذف "${inst.name}" من جدول الأقساط الشهرية؟`, () => {
        state.creditInstallments = (state.creditInstallments || []).filter((x) => x.id !== inst.id);
        persist(false);
        render();
        showToast('تم حذف القسط');
      });
    });
  });
}

function recordMonthlySalary(sal) {
  if (!sal) return;
  const amt = Math.max(0, Number(sal.amount) || 0);
  if (amt <= 0) {
    openSalaryModal(sal);
    return;
  }
  const today = new Date();
  const monthLabel = ARABIC_MONTHS[today.getMonth()];
  addTransactions([{
    type: 'income',
    category: 'salary',
    salaryId: sal.id,
    amount: amt,
    description: `مرتب شهر ${monthLabel} — ${sal.source}`,
    hospital: sal.hospital || sal.source,
    paymentMethod: sal.paymentMethod || 'bank',
    status: 'settled',
    incomeFrequency: 'monthly',
    date: toIsoDate(today)
  }], `تم تسجيل مرتب ${sal.hospital || sal.source} (${formatMoney(amt)}) ✓`);
  render();
}

function openSalaryModal(existing) {
  const isEdit = Boolean(existing);
  const s = existing || {
    source: '',
    hospital: '',
    amount: '',
    dayOfMonth: 15,
    paymentMethod: 'bank',
    matchKeywords: []
  };
  openModal(isEdit ? `تعديل مرتب — ${s.source}` : 'إضافة مصدر مرتب شهري', `
    <form id="sal-form" style="display:flex;flex-direction:column;gap:10px">
      <div class="field">
        <label>جهة العمل / المستشفى</label>
        <input class="input" name="source" required value="${esc(s.source)}" placeholder="مثلاً: عقد شهري / شركة النيل" />
      </div>
      <div class="form-grid-2">
        <div class="field">
          <label>قيمة المرتب الشهري (${esc(state.settings.currencySymbol)})</label>
          <input class="input num" name="amount" type="number" step="any" min="0" required value="${Number(s.amount) > 0 ? Number(s.amount) : ''}" placeholder="أدخل المبلغ" autofocus />
        </div>
        <div class="field">
          <label>يوم النزول المعتاد</label>
          <input class="input num" name="dayOfMonth" type="number" min="1" max="31" value="${Number(s.dayOfMonth) || 15}" />
        </div>
      </div>
      <div class="field">
        <label>طريقة الاستلام</label>
        <select class="select" name="paymentMethod">
          ${PAYMENT_METHODS.filter((m) => m.id !== 'credit').map((m) => `
            <option value="${m.id}" ${(s.paymentMethod || 'bank') === m.id ? 'selected' : ''}>${esc(m.name)}</option>
          `).join('')}
        </select>
      </div>
      <div style="display:flex;gap:8px;justify-content:space-between;align-items:center;margin-top:4px">
        ${isEdit && (state.monthlySalaries || []).length > 1
          ? `<button type="button" class="btn btn-outline btn-sm" id="sf-del" style="color:var(--expense);border-color:var(--expense)">حذف</button>`
          : '<span></span>'}
        <div style="display:flex;gap:8px">
          <button type="button" class="btn btn-outline btn-sm" id="sf-cancel">إلغاء</button>
          <button type="submit" class="btn btn-primary btn-sm">${isEdit ? 'حفظ' : 'إضافة المرتب'}</button>
        </div>
      </div>
    </form>
  `, (body, close) => {
    body.querySelector('#sf-cancel')?.addEventListener('click', close);
    body.querySelector('#sf-del')?.addEventListener('click', () => {
      state.monthlySalaries = (state.monthlySalaries || []).filter((x) => x.id !== existing.id);
      persist(false);
      close();
      render();
      showToast('تم حذف مصدر المرتب');
    });
    body.querySelector('#sal-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const source = String(fd.get('source') || '').trim();
      const amount = Math.max(0, Math.round((Number(fd.get('amount')) || 0) * 100) / 100);
      const dayOfMonth = Math.max(1, Math.min(31, Math.round(Number(fd.get('dayOfMonth')) || 15)));
      const paymentMethod = String(fd.get('paymentMethod') || 'bank');
      if (!source) return;
      const hospital = isEdit && existing.hospital && source === existing.source ? existing.hospital : source;
      const matchKeywords = isEdit && Array.isArray(existing.matchKeywords) && existing.matchKeywords.length && source === existing.source
        ? existing.matchKeywords
        : [source.replace(/^مستشف[ىي]\s+/i, '').trim() || source];
      state.monthlySalaries = Array.isArray(state.monthlySalaries) ? state.monthlySalaries : [];
      const item = {
        id: isEdit ? existing.id : uid('sal'),
        source,
        hospital,
        amount,
        dayOfMonth,
        paymentMethod,
        matchKeywords
      };
      if (isEdit) {
        const idx = state.monthlySalaries.findIndex((x) => x.id === existing.id);
        if (idx >= 0) state.monthlySalaries[idx] = item;
      } else {
        state.monthlySalaries.push(item);
      }
      if (!state.hospitals.includes(hospital)) state.hospitals.push(hospital);
      persist(false);
      close();
      render();
      showToast(amount > 0 ? `تم حفظ مرتب ${source} (${formatMoney(amount)}) ✓` : `تم حفظ ${source}`);
    });
  });
}

function openInstallmentModal(existing) {
  const isEdit = Boolean(existing);
  const it = existing || {
    name: '',
    monthlyAmount: '',
    dueDay: 25,
    remainingMonths: '',
    paidMonths: []
  };
  openModal(isEdit ? 'تعديل قسط كريديت' : 'إضافة قسط كريديت شهري', `
    <form id="inst-form" style="display:flex;flex-direction:column;gap:10px">
      <div class="field">
        <label>اسم القسط / الكارت</label>
        <input class="input" name="name" required value="${esc(it.name)}" placeholder="مثلاً: قسط CIB ****1234، قسط موبايل، فاليو..." autofocus />
      </div>
      <div class="form-grid-2">
        <div class="field">
          <label>القسط الشهري (${esc(state.settings.currencySymbol)})</label>
          <input class="input num" name="monthlyAmount" type="number" step="any" min="1" required value="${Number(it.monthlyAmount) > 0 ? Number(it.monthlyAmount) : ''}" placeholder="مثلاً: 2500" />
        </div>
        <div class="field">
          <label>يوم السداد</label>
          <input class="input num" name="dueDay" type="number" min="1" max="31" value="${Number(it.dueDay) || 25}" />
        </div>
      </div>
      <div class="field">
        <label>عدد الشهور المتبقية (اختياري — اتركه فارغاً لو مفتوح)</label>
        <input class="input num" name="remainingMonths" type="number" min="1" max="120" value="${it.remainingMonths !== null && it.remainingMonths !== undefined && it.remainingMonths !== '' ? Number(it.remainingMonths) : ''}" placeholder="مثلاً: 6" />
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:4px">
        <button type="button" class="btn btn-outline btn-sm" id="if-cancel">إلغاء</button>
        <button type="submit" class="btn btn-primary btn-sm">${isEdit ? 'حفظ التعديل' : 'إضافة القسط'}</button>
      </div>
    </form>
  `, (body, close) => {
    body.querySelector('#if-cancel')?.addEventListener('click', close);
    body.querySelector('#inst-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const name = String(fd.get('name') || '').trim();
      const monthlyAmount = Math.max(1, Math.round((Number(fd.get('monthlyAmount')) || 0) * 100) / 100);
      const dueDay = Math.max(1, Math.min(31, Math.round(Number(fd.get('dueDay')) || 25)));
      const remRaw = String(fd.get('remainingMonths') || '').trim();
      const remainingMonths = remRaw === '' ? null : Math.max(1, Math.round(Number(remRaw) || 1));
      if (!name || !(monthlyAmount > 0)) return;
      state.creditInstallments = Array.isArray(state.creditInstallments) ? state.creditInstallments : [];
      const item = {
        ...(isEdit ? existing : {}),
        id: isEdit ? existing.id : uid('inst'),
        name,
        monthlyAmount,
        dueDay,
        remainingMonths,
        paidMonths: isEdit && Array.isArray(existing.paidMonths) ? [...existing.paidMonths] : []
      };
      if (isEdit) {
        const idx = state.creditInstallments.findIndex((x) => x.id === existing.id);
        if (idx >= 0) state.creditInstallments[idx] = item;
      } else {
        state.creditInstallments.push(item);
      }
      persist(false);
      close();
      render();
      showToast(`تم ${isEdit ? 'تحديث' : 'إضافة'} القسط: ${name} (${formatMoney(monthlyAmount)}/شهر) ✓`);
    });
  });
}

/**
 * Prepare a user-selected image, PDF, or CSV/TSV/text file for multimodal Gemini Flash analysis
 * OR offline Tesseract OCR / table parsing without bloating localStorage.
 */
async function prepareAttachmentFile(file, { forceEpp = false } = {}) {
  if (!file) return null;
  const name = String(file.name || 'ملف مرفق');
  const lower = name.toLowerCase();
  const type = String(file.type || '').toLowerCase();

  if (type.startsWith('image/') || /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(lower)) {
    const prep = await preprocessImage(file);
    const base64 = String(prep.visionDataUrl || '').replace(/^data:image\/[^;]+;base64,/, '');
    return {
      kind: 'image',
      name,
      mimeType: 'image/jpeg',
      base64,
      ocrDataUrl: prep.ocrDataUrl,
      thumbDataUrl: prep.thumbDataUrl,
      forceEpp
    };
  }

  if (type === 'application/pdf' || lower.endsWith('.pdf')) {
    if (file.size > 12 * 1024 * 1024) {
      throw new Error('حجم ملف PDF كبير جداً (الحد الأقصى 12 ميجابايت)');
    }
    const dataUrl = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = () => reject(new Error('تعذر قراءة ملف PDF'));
      r.readAsDataURL(file);
    });
    const base64 = dataUrl.replace(/^data:[^;]+;base64,/, '');
    return {
      kind: 'pdf',
      name,
      mimeType: 'application/pdf',
      base64,
      thumbDataUrl: '',
      forceEpp
    };
  }

  // CSV / TSV / TXT table
  const textContent = await file.text();
  return {
    kind: 'text',
    name,
    mimeType: 'text/plain',
    textContent: String(textContent || '').slice(0, 80000),
    thumbDataUrl: '',
    forceEpp
  };
}

/** Dedicated Modal to Import & Review a Full Credit Card EPP Schedule (Image / PDF / CSV / Paste) */
function openImportEppModal() {
  const draft = {
    busy: false,
    status: '',
    cardLast4: '',
    dueDay: 25,
    replaceCard: false,
    rawText: '',
    thumb: '',
    items: []
  };

  const renderBody = (body, close) => {
    const selected = draft.items.filter((x) => x._checked !== false && Number(x.monthlyAmount) > 0);
    const port = summarizeInstallmentsPortfolio(selected, new Date());
    const hasCloud = state.settings.aiProvider !== 'local' && Boolean(cleanApiKey(state.settings.aiApiKey || ''));

    body.innerHTML = `
      <div style="font-size:0.77rem;line-height:1.55;color:var(--text-secondary);background:var(--surface-alt);padding:9px 11px;border-radius:11px;border:1px solid var(--border)">
        ارفع <strong>صورة / سكرين شوت</strong> أو <strong>ملف PDF / CSV</strong> لجدول أقساط الكريديت من البنك (EPP) — التطبيق هيقرأ كل قسط بمدته ومبلغه وتاريخ انتهائه ويحسبلك إمتى الأقساط هتخف تلقائياً
        ${hasCloud ? ' (باستخدام <strong>Gemini Flash</strong>).' : ' (قراءة محلية أوفلاين + تقدر تفعّل Gemini Flash لأعلى دقة مع الـ PDF).'}
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <label class="btn btn-outline btn-sm" style="justify-content:center;cursor:pointer;padding:10px 8px">
          📷 صورة / PDF / CSV
          <input type="file" id="epp-file" accept="image/*,.pdf,.csv,.tsv,.txt" multiple style="display:none" />
        </label>
        <label class="btn btn-outline btn-sm" style="justify-content:center;cursor:pointer;padding:10px 8px">
          📸 تصوير بالكاميرا
          <input type="file" id="epp-cam" accept="image/*" capture="environment" style="display:none" />
        </label>
      </div>

      <details style="font-size:0.75rem">
        <summary style="cursor:pointer;color:var(--primary-ink);font-weight:700">أو الصق نص / جدول الأقساط يدوياً</summary>
        <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px">
          <textarea id="epp-paste" rows="3" class="input" dir="auto" placeholder="الصق صفوف جدول EPP (التاريخ، اسم التاجر، المدة، الإجمالي، القسط الشهري)...">${esc(draft.rawText)}</textarea>
          <button type="button" class="btn btn-soft btn-xs" id="epp-parse-txt" style="align-self:flex-start">تحليل النص</button>
        </div>
      </details>

      ${draft.status ? `
        <div style="font-size:0.75rem;font-weight:600;color:${draft.busy ? 'var(--primary-ink)' : (draft.items.length ? 'var(--income)' : 'var(--pending)')};display:flex;align-items:center;gap:8px">
          ${draft.thumb ? `<img src="${draft.thumb}" alt="" style="width:32px;height:32px;border-radius:6px;object-fit:cover;border:1px solid var(--border)" />` : ''}
          <span>${esc(draft.status)}</span>
        </div>
      ` : ''}

      ${draft.items.length ? `
        <div class="epp-relief-box" style="margin-bottom:2px">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">
            <strong>المحدد: ${formatNum(selected.length)} أقساط${draft.cardLast4 ? ` (كارت ****${esc(draft.cardLast4)})` : ''}</strong>
            <strong class="num" style="color:var(--expense)">${formatMoney(port.monthlyTotal)} / شهر</strong>
          </div>
          ${port.remainingTotal > 0 ? `<div style="margin-top:2px;color:var(--text-secondary)">إجمالي المتبقي: <b class="num">${formatMoney(port.remainingTotal)}</b>${port.reliefTimeline[0] ? ` • أول تخفيف في <b>${esc(port.reliefTimeline[0].label)}</b> (−${formatMoney(port.reliefTimeline[0].freedMonthly)}/ش)` : ''}</div>` : ''}
        </div>

        <div class="form-grid-2">
          <div class="field">
            <label for="epp-due">يوم سداد الكارت</label>
            <input type="number" id="epp-due" class="input num" min="1" max="31" value="${esc(draft.dueDay)}" />
          </div>
          <div class="field">
            <label for="epp-card">آخر 4 أرقام للكارت</label>
            <input type="text" id="epp-card" class="input num" dir="ltr" maxlength="4" value="${esc(draft.cardLast4)}" placeholder="2019" />
          </div>
        </div>

        ${draft.cardLast4 && (state.creditInstallments || []).some((x) => String(x?.cardLast4 || '') === draft.cardLast4) ? `
          <label class="toggle-pill-row" style="margin:0;font-size:0.74rem">
            <span>استبدال أقساط كارت ****${esc(draft.cardLast4)} القديمة بهذا الجدول</span>
            <input type="checkbox" id="epp-replace" ${draft.replaceCard ? 'checked' : ''} />
          </label>
        ` : ''}

        <div style="display:flex;flex-direction:column;gap:6px;max-height:290px;overflow-y:auto">
          ${draft.items.map((it, idx) => {
            const sch = computeInstallmentSchedule(it, new Date());
            return `
              <div class="epp-import-row ${it._checked === false ? 'unchecked' : ''}" data-eppi="${idx}">
                <div style="display:flex;align-items:center;gap:6px">
                  <input type="checkbox" data-eppf="checked" ${it._checked !== false ? 'checked' : ''} />
                  <input type="text" class="input" data-eppf="name" value="${esc(it.name)}" style="flex:1;min-width:0;padding:4px 7px;font-size:0.78rem;font-weight:700" />
                  <input type="number" step="any" class="input num" data-eppf="monthlyAmount" value="${esc(it.monthlyAmount)}" style="width:92px;padding:4px 7px;font-size:0.78rem;font-weight:700;color:var(--expense)" />
                </div>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:0.68rem;color:var(--text-muted)">
                  <span>بداية: <b class="num">${esc(it.startDate || '—')}</b> • مدة: <b class="num">${it.tenorMonths || '—'}</b> شهر</span>
                  <span>${typeof sch?.remainingMonths === 'number' ? `متبقي <b class="num">${formatNum(sch.remainingMonths)}</b> شهر (${esc(sch.endMonthLabel || '')})` : ''}</span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      ` : ''}

      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:4px">
        <button type="button" class="btn btn-outline btn-sm" id="epp-cancel">إغلاق</button>
        <button type="button" class="btn btn-primary btn-sm" id="epp-save" ${selected.length && !draft.busy ? '' : 'disabled'}>
          ${icon('check')} حفظ ${formatNum(selected.length)} أقساط للخطة
        </button>
      </div>
    `;

    const handlePickedFiles = async (fileList) => {
      const files = Array.from(fileList || []).filter(Boolean);
      if (!files.length) return;
      draft.busy = true;
      draft.status = `جاري قراءة ${files.length > 1 ? `${formatNum(files.length)} ملفات` : `«${files[0].name}»`}...`;
      renderBody(body, close);
      try {
        const combinedItems = [];
        const cloudAtts = [];
        let foundCard = '';
        let usedModel = '';

        for (const file of files) {
          const att = await prepareAttachmentFile(file, { forceEpp: true });
          if (!draft.thumb && att.thumbDataUrl) draft.thumb = att.thumbDataUrl;
          if (att.textContent) {
            const parsed = parseEppScheduleText(att.textContent, new Date());
            if (parsed?.items?.length) combinedItems.push(...parsed.items);
            if (parsed?.cardLast4 && !foundCard) foundCard = parsed.cardLast4;
          } else {
            cloudAtts.push(att);
          }
        }

        if (cloudAtts.length) {
          if (hasCloud && navigator.onLine !== false && cloudAtts.some((a) => a.base64)) {
            draft.status = `جاري تحليل ${cloudAtts.length > 1 ? `${formatNum(cloudAtts.length)} صور` : 'جدول الأقساط'} عبر Google Gemini Flash...`;
            renderBody(body, close);
            try {
              const parsed = await extractEppScheduleWithAI(cloudAtts, state.settings, { refDate: new Date() });
              if (parsed?.items?.length) combinedItems.push(...parsed.items);
              if (parsed?.cardLast4 && !foundCard) foundCard = parsed.cardLast4;
              if (parsed?.model) usedModel = parsed.model;
            } catch (aiErr) {
              const imgAtts = cloudAtts.filter((a) => a.kind === 'image');
              if (imgAtts.length) {
                draft.status = `تعذّر Gemini (${aiErr?.message || 'شبكة'}) — جاري القراءة محلياً أوفلاين...`;
                renderBody(body, close);
                for (const att of imgAtts) {
                  const ocr = await runLocalOcr(att.ocrDataUrl || `data:${att.mimeType};base64,${att.base64}`, { lang: 'eng' });
                  const parsed = parseEppScheduleText(ocr?.text || '', new Date());
                  if (parsed?.items?.length) combinedItems.push(...parsed.items);
                  if (parsed?.cardLast4 && !foundCard) foundCard = parsed.cardLast4;
                }
              } else {
                throw aiErr;
              }
            }
          } else {
            const imgAtts = cloudAtts.filter((a) => a.kind === 'image');
            if (!imgAtts.length) {
              throw new Error('ملفات PDF تحتاج تفعيل Gemini Flash المتصل بالإنترنت (أو ارفع سكرين شوت كصورة)');
            }
            draft.status = `جاري قراءة ${imgAtts.length > 1 ? `${formatNum(imgAtts.length)} صور` : 'جدول الأقساط'} محلياً (أوفلاين)...`;
            renderBody(body, close);
            for (const att of imgAtts) {
              const ocr = await runLocalOcr(att.ocrDataUrl || `data:${att.mimeType};base64,${att.base64}`, { lang: 'eng' });
              const parsed = parseEppScheduleText(ocr?.text || '', new Date());
              if (parsed?.items?.length) combinedItems.push(...parsed.items);
              if (parsed?.cardLast4 && !foundCard) foundCard = parsed.cardLast4;
            }
          }
        }

        if (combinedItems.length) {
          draft.cardLast4 = foundCard || draft.cardLast4;
          const mergedDraft = mergeInstallmentsList(draft.items, combinedItems, { replaceCard: false }).list;
          draft.items = mergedDraft.map((it) => ({ ...it, _checked: true }));
          draft.status = `✓ تم استخراج ${formatNum(draft.items.length)} أقساط بنجاح${usedModel ? ` (${usedModel})` : ''}! راجعهم واضغط حفظ.`;
        } else {
          draft.status = 'لم يُعثر على صفوف أقساط واضحة في هذه الملفات — جرّب صورة أوضح أو الصق النص.';
        }
      } catch (err) {
        draft.status = `✕ ${err?.message || 'تعذّر قراءة الملف'}`;
      } finally {
        draft.busy = false;
        renderBody(body, close);
      }
    };

    body.querySelector('#epp-file')?.addEventListener('change', (e) => handlePickedFiles(e.target.files));
    body.querySelector('#epp-cam')?.addEventListener('change', (e) => handlePickedFiles(e.target.files));
    body.querySelector('#epp-paste')?.addEventListener('input', (e) => { draft.rawText = e.target.value; });
    body.querySelector('#epp-parse-txt')?.addEventListener('click', () => {
      const parsed = parseEppScheduleText(draft.rawText, new Date());
      if (parsed.items.length) {
        draft.cardLast4 = parsed.cardLast4 || draft.cardLast4;
        draft.items = parsed.items.map((it) => ({ ...it, _checked: true }));
        draft.status = `✓ تم استخراج ${formatNum(draft.items.length)} أقساط من النص!`;
      } else {
        draft.status = 'لم يُعثر على صفوف أقساط في النص الملصوق.';
      }
      renderBody(body, close);
    });
    body.querySelector('#epp-due')?.addEventListener('change', (e) => {
      draft.dueDay = Math.max(1, Math.min(31, Math.round(Number(e.target.value) || 25)));
    });
    body.querySelector('#epp-card')?.addEventListener('input', (e) => {
      draft.cardLast4 = String(e.target.value || '').replace(/\D/g, '').slice(-4);
    });
    body.querySelector('#epp-replace')?.addEventListener('change', (e) => {
      draft.replaceCard = e.target.checked;
    });
    body.querySelectorAll('[data-eppi]').forEach((rowEl) => {
      const idx = Number(rowEl.dataset.eppi);
      rowEl.querySelectorAll('[data-eppf]').forEach((inp) => {
        inp.addEventListener('change', () => {
          const f = inp.dataset.eppf;
          if (f === 'checked') draft.items[idx]._checked = inp.checked;
          else if (f === 'monthlyAmount') draft.items[idx].monthlyAmount = Math.max(0, Number(inp.value) || 0);
          else draft.items[idx][f] = inp.value.trim();
          renderBody(body, close);
        });
      });
    });
    body.querySelector('#epp-cancel')?.addEventListener('click', close);
    body.querySelector('#epp-save')?.addEventListener('click', () => {
      const chosen = draft.items
        .filter((x) => x._checked !== false && Number(x.monthlyAmount) > 0)
        .map((x) => ({
          ...x,
          dueDay: draft.dueDay,
          cardLast4: draft.cardLast4 || x.cardLast4 || ''
        }));
      if (!chosen.length) return;
      const merged = mergeInstallmentsList(state.creditInstallments, chosen, { replaceCard: draft.replaceCard });
      state.creditInstallments = merged.list;
      triggerHaptic('medium');
      persist(false);
      close();
      render();
      const portNow = summarizeInstallmentsPortfolio(state.creditInstallments, new Date());
      showToast(`✓ تم حفظ ${formatNum(merged.added + merged.updated)} أقساط كريديت (إجمالي ${formatMoney(portNow.monthlyTotal)}/شهر)`);
    });
  };

  openModal('استيراد شيت أقساط الكريديت (EPP)', '', renderBody);
}

function payInstallmentThisMonth(inst, monthPrefix, monthLabel) {
  if (!inst) return;
  openModal('تأكيد سداد القسط', `
    <form id="pay-inst-form" style="display:flex;flex-direction:column;gap:10px">
      <p style="margin:0;font-size:0.84rem;line-height:1.6">
        سداد <strong>${esc(inst.name)}</strong> لشهر <strong>${esc(monthLabel)}</strong> بقيمة
        <strong class="num" style="color:var(--primary)">${formatMoney(inst.monthlyAmount)}</strong>
      </p>
      <label class="toggle-pill-row" style="margin:0">
        <span>تسجيله كمصروف مدفوع في السجل تلقائياً</span>
        <input type="checkbox" name="logTx" checked />
      </label>
      <div class="field" id="pay-inst-pm-wrap">
        <label>طريقة السداد</label>
        <select class="select" name="paymentMethod">
          ${PAYMENT_METHODS.filter((m) => m.id !== 'credit').map((m) => `
            <option value="${m.id}" ${m.id === 'instapay' ? 'selected' : ''}>${esc(m.name)}</option>
          `).join('')}
        </select>
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:4px">
        <button type="button" class="btn btn-outline btn-sm" id="pif-cancel">إلغاء</button>
        <button type="submit" class="btn btn-primary btn-sm">✓ تأكيد السداد</button>
      </div>
    </form>
  `, (body, close) => {
    const chk = body.querySelector('input[name="logTx"]');
    const pmWrap = body.querySelector('#pay-inst-pm-wrap');
    chk?.addEventListener('change', () => { if (pmWrap) pmWrap.style.display = chk.checked ? '' : 'none'; });
    body.querySelector('#pif-cancel')?.addEventListener('click', close);
    body.querySelector('#pay-inst-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const target = (state.creditInstallments || []).find((x) => x.id === inst.id);
      if (!target) { close(); return; }
      const fd = new FormData(e.target);
      const shouldLog = Boolean(fd.get('logTx'));
      const pm = String(fd.get('paymentMethod') || 'instapay');
      const prevPaid = Array.isArray(target.paidMonths) ? [...target.paidMonths] : [];
      const prevRem = target.remainingMonths;
      if (!prevPaid.includes(monthPrefix)) {
        target.paidMonths = [...prevPaid, monthPrefix];
        if (typeof target.remainingMonths === 'number' && target.remainingMonths > 0) {
          target.remainingMonths = target.remainingMonths - 1;
        }
      }
      let createdTxId = null;
      if (shouldLog) {
        createdTxId = uid('tx');
        const newTx = {
          id: createdTxId,
          type: 'expense',
          category: 'installments',
          sheetCategory: 'أقساط والتزامات',
          subCategory: 'أقساط والتزامات شهرية',
          allocBucket: 'needs',
          installmentId: target.id,
          amount: Number(target.monthlyAmount),
          description: `قسط كريديت: ${target.name}`,
          paymentMethod: pm,
          status: 'settled',
          date: toIsoDate(new Date()),
          createdAt: new Date().toISOString()
        };
        state.transactions.unshift(newTx);
        state.transactions.sort((a, b) => b.date.localeCompare(a.date));
      }
      persist(false);
      triggerHaptic('success');
      close();
      render();
      showToast(`تم سداد ${target.name} (${formatMoney(target.monthlyAmount)}) ✓`, {
        undoFn: () => {
          const curInst = (state.creditInstallments || []).find((x) => x.id === target.id);
          if (curInst) {
            curInst.paidMonths = prevPaid;
            curInst.remainingMonths = prevRem;
          }
          if (createdTxId) {
            state.transactions = state.transactions.filter((t) => t.id !== createdTxId);
          }
          persist(false);
          render();
          showToast('تم التراجع عن سداد القسط');
        },
        duration: 5000
      });
    });
  });
}

function openGoalModal(existing) {
  const isEdit = Boolean(existing);
  const g = existing || { name: '', kind: 'custom', target: 50000, saved: 0, color: '#0D6E6E', note: '' };
  openModal(isEdit ? 'تعديل هدف تحويش' : 'هدف تحويش جديد', `
    <form id="goal-form" style="display:flex;flex-direction:column;gap:10px">
      <div class="field">
        <label>اسم الهدف / الحصّالة</label>
        <input class="input" name="name" required value="${esc(g.name)}" placeholder="مثلاً: ذهب 24، لابتوب جديد، سفر..." />
      </div>
      <div class="form-grid-2">
        <div class="field">
          <label>المبلغ المستهدف (${esc(state.settings.currencySymbol)})</label>
          <input class="input num" name="target" type="number" step="any" min="1" required value="${Number(g.target) || ''}" />
        </div>
        <div class="field">
          <label>المحوّش حالياً</label>
          <input class="input num" name="saved" type="number" step="any" min="0" value="${Number(g.saved) || 0}" />
        </div>
      </div>
      <div class="form-grid-2">
        <div class="field">
          <label>النوع</label>
          <select class="select" name="kind">
            <option value="emergency" ${g.kind === 'emergency' ? 'selected' : ''}>صندوق طوارئ / طبي</option>
            <option value="gold" ${g.kind === 'gold' ? 'selected' : ''}>ذهب / استثمار</option>
            <option value="debt" ${g.kind === 'debt' ? 'selected' : ''}>سداد كريديت / دين</option>
            <option value="custom" ${g.kind === 'custom' ? 'selected' : ''}>هدف عام</option>
          </select>
        </div>
        <div class="field">
          <label>اللون</label>
          <input class="input" name="color" type="color" value="${esc(g.color || '#0D6E6E')}" style="height:40px;padding:3px" />
        </div>
      </div>
      <div class="field">
        <label>ملاحظة (اختياري)</label>
        <input class="input" name="note" value="${esc(g.note || '')}" placeholder="مثلاً: صندوق نقد يومي في CIB" />
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:4px">
        <button type="button" class="btn btn-outline btn-sm" id="gf-cancel">إلغاء</button>
        <button type="submit" class="btn btn-primary btn-sm">${isEdit ? 'حفظ التعديل' : 'إضافة الهدف'}</button>
      </div>
    </form>
  `, (body, close) => {
    body.querySelector('#gf-cancel')?.addEventListener('click', close);
    body.querySelector('#goal-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const item = {
        id: isEdit ? existing.id : uid('goal'),
        name: String(fd.get('name') || '').trim(),
        kind: String(fd.get('kind') || 'custom'),
        target: Math.max(1, Number(fd.get('target')) || 1),
        saved: Math.max(0, Number(fd.get('saved')) || 0),
        color: String(fd.get('color') || '#0D6E6E'),
        note: String(fd.get('note') || '').trim()
      };
      if (!item.name) return;
      state.savingsGoals = Array.isArray(state.savingsGoals) ? state.savingsGoals : [];
      if (isEdit) {
        const idx = state.savingsGoals.findIndex((x) => x.id === existing.id);
        if (idx >= 0) state.savingsGoals[idx] = item;
      } else {
        state.savingsGoals.push(item);
      }
      persist(false);
      close();
      render();
      showToast(isEdit ? 'تم تحديث الهدف' : 'تمت إضافة هدف التحويش');
    });
  });
}

function openGoalAdjustModal(goal, dir) {
  const isDeposit = dir > 0;
  openModal(isDeposit ? `إيداع في: ${goal.name}` : `سحب من: ${goal.name}`, `
    <form id="gadj-form" style="display:flex;flex-direction:column;gap:10px">
      <div style="font-size:0.78rem;color:var(--text-secondary)">
        الرصيد الحالي في الحصّالة: <strong class="num">${formatMoney(goal.saved || 0)}</strong> من ${formatMoney(goal.target)}
      </div>
      <div class="field">
        <label>المبلغ (${esc(state.settings.currencySymbol)})</label>
        <input class="input num" name="amt" type="number" step="any" min="1" required autofocus placeholder="${isDeposit ? 'مثلاً 1000' : 'مثلاً 500'}" />
      </div>
      ${isDeposit ? `
        <div class="scenario-chips" style="margin:0">
          ${[300, 500, 1000, 2000, 5000].map((v) => `<button type="button" class="scenario-chip" data-gaq="${v}">+${formatNum(v)}</button>`).join('')}
        </div>
      ` : ''}
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:4px">
        <button type="button" class="btn btn-outline btn-sm" id="ga-cancel">إلغاء</button>
        <button type="submit" class="btn btn-primary btn-sm">${isDeposit ? 'تأكيد الإيداع' : 'تأكيد السحب'}</button>
      </div>
    </form>
  `, (body, close) => {
    const inp = body.querySelector('input[name="amt"]');
    body.querySelectorAll('[data-gaq]').forEach((b) => {
      b.addEventListener('click', () => { if (inp) inp.value = b.dataset.gaq; });
    });
    body.querySelector('#ga-cancel')?.addEventListener('click', close);
    body.querySelector('#gadj-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const delta = Math.max(0, Number(inp?.value) || 0);
      if (delta <= 0) return;
      goal.saved = Math.max(0, Math.round(((Number(goal.saved) || 0) + dir * delta) * 100) / 100);
      triggerHaptic('light');
      persist(false);
      close();
      render();
      showToast(isDeposit ? `تم إيداع ${formatMoney(delta)} في الحصّالة` : `تم سحب ${formatMoney(delta)}`);
    });
  });
}

function openCreditPayoffModal() {
  const creditTxs = state.transactions.filter((t) => t.type === 'expense' && t.paymentMethod === 'credit');
  if (!creditTxs.length) {
    showToast('لا توجد عمليات كريديت مؤجلة حالياً');
    return;
  }
  const total = Math.round(creditTxs.reduce((a, t) => a + (Number(t.amount) || 0), 0) * 100) / 100;
  openModal('تسجيل سداد الكريديت كارد', `
    <p style="margin:0;font-size:0.8rem;color:var(--text-secondary);line-height:1.6">
      تحويل عمليات الكريديت المختارة إلى <strong>مدفوعة</strong> يخصمها فوراً من رصيد الكاش/البنك ويصفّر التزام الكريديت <strong>بدون تكرار أو مضاعفة المصاريف</strong>.
    </p>
    <div style="display:flex;flex-direction:column;gap:6px;margin:8px 0">
      ${creditTxs.map((t) => `
        <label class="toggle-pill-row">
          <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.description)} <span style="color:var(--text-muted)">(${esc(t.date)})</span> — <b class="num">${formatMoney(t.amount)}</b></span>
          <input type="checkbox" data-ctx="${esc(t.id)}" checked />
        </label>
      `).join('')}
    </div>
    <div class="field">
      <label>طريقة السداد الفعلية</label>
      <select class="select" id="cp-method">
        <option value="instapay">إنستاباي (InstaPay)</option>
        <option value="bank">تحويل بنكي</option>
        <option value="card">خصم مباشر / فيزا</option>
        <option value="cash">كاش</option>
      </select>
    </div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px">
      <button type="button" class="btn btn-outline btn-sm" id="cp-cancel">إلغاء</button>
      <button type="button" class="btn btn-primary btn-sm" id="cp-confirm">تأكيد السداد (${formatMoney(total)})</button>
    </div>
  `, (body, close) => {
    body.querySelector('#cp-cancel')?.addEventListener('click', close);
    body.querySelector('#cp-confirm')?.addEventListener('click', () => {
      const chosenIds = new Set([...body.querySelectorAll('[data-ctx]:checked')].map((el) => el.dataset.ctx));
      if (!chosenIds.size) { showToast('اختر عملية واحدة على الأقل'); return; }
      const method = body.querySelector('#cp-method')?.value || 'instapay';
      const todayIso = toIsoDate(new Date());
      let paidSum = 0;
      const snap = [];
      for (const t of state.transactions) {
        if (chosenIds.has(t.id)) {
          snap.push({ id: t.id, pm: t.paymentMethod, desc: t.description });
          t.paymentMethod = method;
          if (!String(t.description || '').includes('سُدّد كريديت')) {
            t.description = `${t.description} (سُدّد كريديت ${todayIso})`;
          }
          t.updatedAt = new Date().toISOString();
          paidSum += Number(t.amount) || 0;
        }
      }
      const debtGoal = (state.savingsGoals || []).find((g) => g.kind === 'debt');
      const prevGoalSaved = debtGoal ? debtGoal.saved : 0;
      if (debtGoal) debtGoal.saved = Math.min(debtGoal.target, Math.round((Number(debtGoal.saved || 0) + paidSum) * 100) / 100);
      triggerHaptic('medium');
      persist(true);
      close();
      render();
      showToast(`تم تسجيل سداد ${formatMoney(paidSum)} بدون مضاعفة المصاريف`, {
        undoFn: () => {
          for (const s of snap) {
            const tx = state.transactions.find((x) => x.id === s.id);
            if (tx) { tx.paymentMethod = s.pm; tx.description = s.desc; }
          }
          if (debtGoal) debtGoal.saved = prevGoalSaved;
          persist(false);
          render();
        },
        duration: 5500
      });
    });
  });
}

// ============================================================================
// TAB 4: INCOME & CASES HUB (Tailored for Anesthesiologists)
// ============================================================================
function renderIncomeView(root) {
  const a = computeAnalytics(state, ui.incomePeriod, ui.incomeOffset);
  const { cur, curRange, incomeBreakdown, hospitalRanking, allPending, allPendingTotal, curTxs } = a;
  const incomeTxs = curTxs.filter((t) => t.type === 'income');

  const today = new Date();
  const monthPrefix = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  const salaries = (Array.isArray(state.monthlySalaries) ? state.monthlySalaries : []).map((sal) => ({
    ...sal,
    amount: Math.max(0, Number(sal.amount) || 0),
    isLogged: isSalaryLoggedInMonth(sal, state.transactions, monthPrefix)
  }));
  const nextUnloggedSal = salaries.find((s) => s.amount > 0 && !s.isLogged);
  const nextMissingSal = salaries.find((s) => s.amount <= 0);
  const salaryLoggedThisMonth = salaries.length > 0
    ? salaries.every((s) => s.isLogged || s.amount <= 0)
    : state.transactions.some((t) => t.type === 'income' && t.category === 'salary' && t.date.startsWith(monthPrefix));
  const salaryBtnText = nextUnloggedSal
    ? `تسجيل راتب ${nextUnloggedSal.hospital || nextUnloggedSal.source} (${formatNum(nextUnloggedSal.amount)})`
    : (nextMissingSal
      ? `+ أدخل مرتب ${nextMissingSal.hospital || nextMissingSal.source}`
      : (salaryLoggedThisMonth ? '✓ تم تسجيل المرتبات' : `تسجيل راتب ${ARABIC_MONTHS[today.getMonth()]}`));
  const totalConfiguredSalaries = salaries.reduce((sum, s) => sum + s.amount, 0);

  root.innerHTML = `
    <div class="view-stack">
      <div class="stepper-bar">
        <div class="segmented">
          ${[['week', 'أسبوع'], ['month', 'شهر'], ['year', 'سنة']].map(([k, l]) => `
            <button type="button" class="${ui.incomePeriod === k ? 'active' : ''}" data-iperiod="${k}">${l}</button>
          `).join('')}
        </div>
        <div class="period-nav">
          <button type="button" id="i-prev" aria-label="السابق">${icon('chevRight')}</button>
          <span class="period-nav-label">${esc(curRange.label)}</span>
          <button type="button" id="i-next" aria-label="التالي" ${ui.incomeOffset >= 0 ? 'disabled' : ''}>${icon('chevLeft')}</button>
        </div>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn btn-primary btn-sm" id="btn-add-case">${icon('plus')} حالة / لستة</button>
        <button type="button" class="btn btn-soft btn-sm" id="btn-add-shift">${icon('plus')} نبطشية / شيفت</button>
        <button type="button" class="btn btn-outline btn-sm" id="btn-log-salary">
          ${esc(salaryBtnText)}
        </button>
      </div>

      <div class="kpi-grid-4">
        <div class="kpi-box">
          <span class="kpi-lbl">دخل يومي (حالات/شيفت)</span>
          <strong class="kpi-val income num">${formatMoney(cur.dailyIncome)}</strong>
          <span class="kpi-delta muted">${cur.totalCases > 0 ? `${formatNum(cur.totalCases)} حالة مسجّلة` : 'محصّل في الفترة'}</span>
        </div>
        <div class="kpi-box">
          <span class="kpi-lbl">راتب شهري ثابت</span>
          <strong class="kpi-val num" style="color:var(--primary-ink)">${formatMoney(cur.fixedIncome)}</strong>
          <span class="kpi-delta muted">${totalConfiguredSalaries > cur.fixedIncome ? `المتوقع ${formatNum(totalConfiguredSalaries)}` : `يغطي ${formatNum(Math.min(100, cur.salaryCoverage))}% من الصرف`}</span>
        </div>
        <div class="kpi-box">
          <span class="kpi-lbl">إجمالي المحصّل</span>
          <strong class="kpi-val income num">${formatMoney(cur.incomeCollected)}</strong>
          <span class="kpi-delta muted">${formatNum(cur.incomeCount)} عملية دخل</span>
        </div>
        <div class="kpi-box">
          <span class="kpi-lbl">مستحقات آجلة (الكل)</span>
          <strong class="kpi-val pending num">${formatMoney(allPendingTotal)}</strong>
          <span class="kpi-delta muted">${formatNum(allPending.length)} لم تُحصّل بعد</span>
        </div>
      </div>

      <section class="card card-tight" id="inc-salaries-card">
        <div class="card-header" style="margin-bottom:8px">
          <div>
            <h2 class="card-title" style="font-size:0.9rem">المرتبات الشهرية الثابتة (${ARABIC_MONTHS[today.getMonth()]})</h2>
            <span class="card-sub">سجّل أكتر من جهة عمل — بتتحسب تلقائياً في خطتك ورصيدك المتوقع</span>
          </div>
          <button type="button" class="btn btn-xs btn-soft" id="btn-inc-add-salary" style="white-space:nowrap;flex-shrink:0">+ راتب</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:7px">
          ${salaries.map((s) => `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:10px;background:var(--surface-2,var(--bg));border:1px solid var(--border)">
              <div style="min-width:0;flex:1">
                <div style="font-weight:700;font-size:0.82rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(s.source)}</div>
                <div style="font-size:0.7rem;color:var(--text-muted);margin-top:2px">
                  ${s.amount > 0 ? `<b class="num" style="color:var(--text)">${formatMoney(s.amount)}</b> • ` : 'لم يُحدد المبلغ بعد • '}
                  يوم <span class="num">${formatNum(s.dayOfMonth || 1)}</span> من كل شهر
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:5px;flex-shrink:0">
                ${s.isLogged
                  ? `<span style="font-size:0.7rem;font-weight:700;color:var(--income);background:var(--income-soft,rgba(20,122,84,0.12));padding:4px 8px;border-radius:999px;white-space:nowrap">✓ مسجّل</span>`
                  : (s.amount <= 0
                    ? `<button type="button" class="btn btn-xs btn-primary" data-sal-edit="${esc(s.id)}">أدخل المبلغ</button>`
                    : `<button type="button" class="btn btn-xs btn-income" data-sal-log="${esc(s.id)}">تسجيل القبض ✓</button>`)}
                ${s.amount > 0 ? `<button type="button" class="btn btn-xs btn-outline" data-sal-edit="${esc(s.id)}" title="تعديل">تعديل</button>` : ''}
              </div>
            </div>
          `).join('')}
        </div>
      </section>

      ${(a.workVsHome.workTotal > 0 || (a.workVsHome.fuelTotal || 0) > 0 || cur.incomeCollected > 0) ? (() => {
        const w = a.workVsHome;
        const fuelAmt = w.fuelTotal ?? w.workFuel ?? 0;
        const fuelCnt = w.fuelCount ?? w.workFuelCount ?? 0;
        const netAfterBoth = w.netAfterWorkAndFuel ?? (w.netAfterWork - fuelAmt);
        return `
          <section class="card card-tight" id="inc-work-exp-card">
            <div class="card-header" style="margin-bottom:6px">
              <div>
                <h2 class="card-title" style="font-size:0.9rem">مصاريف الشغل والبنزين وصافي الدخل</h2>
                <span class="card-sub">وجبات ومشروبات عمل وصيانة — البنزين في بند مستقل</span>
              </div>
              <button type="button" class="btn-link" id="btn-inc-work-exp">التفاصيل (${formatNum(w.workCount)})</button>
            </div>
            <div class="diag-grid" style="margin:6px 0">
              <div class="diag-cell">
                <span class="diag-lbl">مصاريف الشغل</span>
                <strong class="diag-val num" style="color:#0F8B8D">${formatMoney(w.workTotal)}</strong>
                <span class="diag-sub">${cur.incomeCollected > 0 ? `${formatNum(w.workShareOfIncome)}% من الدخل` : `${formatNum(w.workCount)} عملية`}</span>
              </div>
              <div class="diag-cell">
                <span class="diag-lbl">البنزين (مستقل)</span>
                <strong class="diag-val num" style="color:#0284C7">${formatMoney(fuelAmt)}</strong>
                <span class="diag-sub">${formatNum(fuelCnt)} عملية • بند منفصل</span>
              </div>
              <div class="diag-cell">
                <span class="diag-lbl">صافي بعد الشغل</span>
                <strong class="diag-val num" style="color:var(--income)">${formatMoney(w.netAfterWork)}</strong>
                <span class="diag-sub">بعد البنزين ${formatNum(netAfterBoth)}</span>
              </div>
            </div>
          </section>
        `;
      })() : ''}

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">المستحقات المؤجلة (الآجل)</h2>
            <span class="card-sub">حالات ونبطشيات اتعملت ولسه متحصلتش من العملاء والمشاريع</span>
          </div>
          ${allPendingTotal > 0 ? `<strong class="num" style="color:var(--pending)">${formatMoney(allPendingTotal)}</strong>` : ''}
        </div>
        ${allPending.length ? allPending.map((t) => `
          <div class="pending-card">
            <div style="min-width:0;flex:1;cursor:pointer" data-open-tx="${esc(t.id)}">
              <div style="font-weight:700;font-size:0.88rem">${esc(t.hospital || 'مستشفى غير محدد')} — <span class="num" style="color:var(--pending)">${formatMoney(t.amount)}</span></div>
              <div style="font-size:0.75rem;color:var(--text-muted);margin-top:2px">
                ${esc(t.description)} • ${formatFriendlyDate(t.date)}
                <strong style="color:${t.daysAgo >= 14 ? 'var(--expense)' : 'var(--pending)'}"> (منذ ${formatNum(t.daysAgo)} ${t.daysAgo === 1 ? 'يوم' : 'أيام'})</strong>
              </div>
            </div>
            <button type="button" class="btn btn-xs btn-income" data-settle="${esc(t.id)}">${icon('check')} تحصيل</button>
          </div>
        `).join('') : `
          <div class="empty-state" style="padding:18px 10px">
            <strong>ممتاز! مفيش مستحقات معلّقة</strong>
            <span>لو ليك فلوس آجلة عند عميل اكتب في الرئيسية: "مشروع عميل أحمد 3500 آجل"</span>
          </div>
        `}
      </section>

      <section class="card" id="inc-hospitals-card">
        <div class="card-header">
          <div>
            <h2 class="card-title">إيرادات العملاء والمشاريع والجهات</h2>
            <span class="card-sub">مفصولة بين المرتب الثابت والتدخلات والحالات • اضغط على أي مصدر لعرض سجله</span>
          </div>
        </div>
        <div id="chart-hospitals"></div>
      </section>

      ${incomeBreakdown.length ? `
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">توزيع مصادر الدخل</h2>
          </div>
          <div class="cat-breakdown">
            ${incomeBreakdown.map((c) => `
              <div class="cb-row" style="cursor:default">
                <div class="cb-top">
                  <span class="cb-name">
                    <i class="cb-dot" style="background:${c.color}"></i>
                    <span>${esc(c.name)}</span>
                    <span style="font-size:0.7rem;color:var(--text-muted)">(${formatNum(c.share)}%)</span>
                  </span>
                  <span class="num" style="font-weight:700">${formatMoney(c.total)}</span>
                </div>
                <div class="cb-bar"><div class="cb-bar-fill" style="width:${c.share}%;background:${c.color}"></div></div>
                <div style="font-size:0.7rem;color:var(--text-muted)">
                  ${formatNum(c.count)} تسجيل${c.cases > 0 ? ` • ${formatNum(c.cases)} حالة` : ''}${c.pending > 0 ? ` • آجل: ${formatMoney(c.pending)}` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        </section>
      ` : ''}

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">سجل دخل الفترة (${formatNum(incomeTxs.length)})</h2>
        </div>
        ${incomeTxs.length ? `
          <div class="tx-list tx-list-embedded">
            ${incomeTxs.map((t) => renderTxRow(t, { showDate: true })).join('')}
          </div>
        ` : `<div class="chart-empty">لا يوجد دخل مسجّل في هذه الفترة</div>`}
      </section>
    </div>
  `;

  renderHospitalChart(document.getElementById('chart-hospitals'), hospitalRanking, {
    formatMoney,
    formatNum,
    onSelectSource: (src) => {
      ui.tab = 'ledger';
      ui.ledgerScope = ui.incomePeriod;
      ui.ledgerOffset = ui.incomeOffset;
      ui.ledgerType = 'income';
      ui.ledgerCategory = 'all';
      ui.ledgerPayment = 'all';
      ui.ledgerSearch = '';
      ui.ledgerSourceKey = src.key;
      ui.ledgerSourceLabel = src.name;
      triggerHaptic('light');
      render();
    }
  });

  root.querySelectorAll('[data-iperiod]').forEach((b) => {
    b.addEventListener('click', () => { ui.incomePeriod = b.dataset.iperiod; ui.incomeOffset = 0; render(); });
  });
  document.getElementById('i-prev')?.addEventListener('click', () => { ui.incomeOffset--; render(); });
  document.getElementById('i-next')?.addEventListener('click', () => { if (ui.incomeOffset < 0) { ui.incomeOffset++; render(); } });
  document.getElementById('btn-add-case')?.addEventListener('click', () => openTxModal(null, 'income', 'cases'));
  document.getElementById('btn-inc-work-exp')?.addEventListener('click', () => {
    ui.tab = 'ledger';
    ui.ledgerScope = ui.incomePeriod;
    ui.ledgerOffset = ui.incomeOffset;
    ui.ledgerType = 'work';
    ui.ledgerCategory = 'all';
    triggerHaptic('light');
    render();
  });
  document.getElementById('btn-add-shift')?.addEventListener('click', () => openTxModal(null, 'income', 'shifts'));
  document.getElementById('btn-log-salary')?.addEventListener('click', () => {
    if (nextUnloggedSal) {
      recordMonthlySalary(nextUnloggedSal);
      return;
    }
    if (nextMissingSal) {
      openSalaryModal(nextMissingSal);
      return;
    }
    openTxModal(null, 'income', 'salary');
  });
  document.getElementById('btn-inc-add-salary')?.addEventListener('click', () => openSalaryModal(null));
  root.querySelectorAll('[data-sal-edit]').forEach((b) => {
    b.addEventListener('click', () => {
      const sal = (state.monthlySalaries || []).find((x) => x.id === b.dataset.salEdit);
      if (sal) openSalaryModal(sal);
    });
  });
  root.querySelectorAll('[data-sal-log]').forEach((b) => {
    b.addEventListener('click', () => {
      const sal = (state.monthlySalaries || []).find((x) => x.id === b.dataset.salLog);
      if (sal) recordMonthlySalary(sal);
    });
  });

  root.querySelectorAll('[data-settle]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      openSettleModal(b.dataset.settle);
    });
  });

  bindCommonActions(root);
}

// ============================================================================
// TAB 5: DATA, GOOGLE SHEETS & SETTINGS
// ============================================================================
function renderSettingsView(root) {
  const s = state.settings;
  const learnedEntries = Object.entries(state.learnedKeywords || {});
  const lastSyncStr = s.lastSyncAt
    ? new Date(s.lastSyncAt).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })
    : 'لم تتم المزامنة بعد';

  const hasNativeBankAlerts = Boolean(window.Capacitor?.Plugins?.BankAlerts);

  root.innerHTML = `
    <div class="view-stack">
      <section class="card" style="border:1.5px solid var(--primary)">
        <div class="card-header">
          <div>
            <h2 class="card-title">🔔 قراءة إشعارات البنك وإنستاباي تلقائياً</h2>
            <span class="card-sub">يلتقط رسائل CIB / الأهلي / إنستاباي / المحافظ محلياً على موبايلك ويجهّزها للتأكيد بضغطة واحدة</span>
          </div>
          <span class="badge" style="background:${ui.bankAlertsEnabled ? '#dcfce7' : '#fef3c7'};color:${ui.bankAlertsEnabled ? '#166534' : '#92400e'}">
            ${hasNativeBankAlerts ? (ui.bankAlertsEnabled ? 'مفعّل ✓' : 'غير مفعّل') : 'أندرويد فقط'}
          </span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
          ${hasNativeBankAlerts ? `
            <button type="button" class="btn btn-primary btn-sm" id="btn-bank-alerts-perm">
              ${ui.bankAlertsEnabled ? '⚙️ إدارة إذن الإشعارات' : '🔓 تفعيل قراءة إشعارات البنك'}
            </button>
            <button type="button" class="btn btn-outline btn-sm" id="btn-bank-alerts-mode">
              ${ui.bankAlertsSmsOnly ? '💬 الوضع: SMS فقط' : '💬 الوضع: SMS + CIB Pay/إنستاباي'}
            </button>
            <button type="button" class="btn btn-outline btn-sm" id="btn-bank-alerts-refresh">🔄 فحص الآن</button>
          ` : ''}
          <button type="button" class="btn btn-soft btn-sm" id="btn-bank-alerts-test">🧪 تجربة رسالة بنكية</button>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">استيراد وتصدير Google Sheets</h2>
            <span class="card-sub">هات بياناتك القديمة من الشيت وكمّل عليها بدون تكرار</span>
          </div>
          <span style="color:var(--primary)">${icon('sheet')}</span>
        </div>

        <div class="dropzone" id="csv-dropzone">
          <div style="color:var(--primary);margin-bottom:6px">${icon('upload')}</div>
          <strong style="display:block;font-size:0.89rem">اختر ملف CSV أو TSV من Google Sheets</strong>
          <span style="font-size:0.75rem;color:var(--text-muted)">من Google Sheets: ملف ← تنزيل ← قيم مفصولة بفواصل (.csv)</span>
          <input type="file" id="csv-file-input" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values" class="sr-only" />
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
          <button type="button" class="btn btn-soft btn-sm" id="btn-paste-sheet">${icon('copy')} لصق مباشر من الشيت</button>
          <button type="button" class="btn btn-outline btn-sm" id="btn-export-csv">${icon('download')} تصدير CSV لـ Sheets</button>
          <button type="button" class="btn btn-outline btn-sm" id="btn-sample-csv">تنزيل قالب CSV</button>
        </div>

        <div class="divider" style="margin:14px 0 10px"></div>
        <div class="field">
          <label for="pub-sheet-url">أو استيراد مباشر من رابط Google Sheets (عند فتح المشاركة كـ «عارض» مؤقتاً)</label>
          <div style="display:flex;gap:6px">
            <input type="url" id="pub-sheet-url" class="input" dir="ltr" placeholder="https://docs.google.com/spreadsheets/d/..." value="${esc(s.publicSheetUrl || '')}" />
            <button type="button" class="btn btn-primary btn-sm" id="btn-fetch-pub-sheet">جلب</button>
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">مزامنة مباشرة مع Google Sheets</h2>
            <span class="card-sub">آخر مزامنة: ${esc(lastSyncStr)}</span>
          </div>
          <button type="button" class="btn-link" id="btn-show-script">كود الربط (Apps Script)</button>
        </div>

        <div style="display:flex;flex-direction:column;gap:10px">
          <div class="field">
            <label for="s-url">رابط Google Apps Script Web App</label>
            <input type="url" id="s-url" class="input" dir="ltr" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(s.sheetsUrl)}" />
          </div>
          <div class="field">
            <label for="s-tok">الرمز السري (اختياري — لو حددته في السكريبت)</label>
            <input type="password" id="s-tok" class="input" dir="ltr" placeholder="اختياري" value="${esc(s.sheetsToken)}" />
          </div>
          <div class="setting-row" style="padding:4px 0;border:none">
            <div class="setting-info">
              <strong>مزامنة تلقائية عند الحفظ</strong>
              <span>يرفع كل عملية جديدة تلقائياً للشيت عند توفر الإنترنت</span>
            </div>
            <label class="switch">
              <input type="checkbox" id="s-autosync" ${s.sheetsAutoSync ? 'checked' : ''} />
              <span class="switch-slider"></span>
            </label>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="btn btn-primary btn-sm" id="btn-sync-both" ${ui.syncBusy ? 'disabled' : ''}>${icon('sync')} ${ui.syncBusy ? 'جاري المزامنة...' : 'مزامنة ثنائية'}</button>
            <button type="button" class="btn btn-outline btn-sm" id="btn-sync-pull" ${ui.syncBusy ? 'disabled' : ''}>سحب من الشيت</button>
            <button type="button" class="btn btn-outline btn-sm" id="btn-sync-push" ${ui.syncBusy ? 'disabled' : ''}>رفع للشيت</button>
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">الميزانيات والالتزامات الثابتة</h2>
            <span class="card-sub">حدود الصرف الأسبوعية والشهرية والفواتير المتكررة</span>
          </div>
          <button type="button" class="btn-link" id="btn-cat-budgets">حدود الفئات</button>
        </div>
        <div class="form-grid-2">
          <div class="field">
            <label for="b-weekly">الميزانية الأسبوعية (${esc(s.currencySymbol)})</label>
            <input type="number" id="b-weekly" class="input num" value="${esc(s.weeklyBudget)}" />
          </div>
          <div class="field">
            <label for="b-monthly">الميزانية الشهرية (${esc(s.currencySymbol)})</label>
            <input type="number" id="b-monthly" class="input num" value="${esc(s.monthlyBudget)}" />
          </div>
        </div>
        <div class="divider" style="margin:14px 0 10px"></div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <strong style="font-size:0.84rem">الالتزامات الشهرية المتكررة</strong>
          <button type="button" class="btn-link" id="btn-add-rec">+ إضافة التزام</button>
        </div>
        ${state.recurring.map((r) => `
          <div class="setting-row">
            <div class="setting-info">
              <strong>${esc(r.description)} — <span class="num">${formatMoney(r.amount)}</span></strong>
              <span>يوم ${formatNum(r.dayOfMonth)} من كل شهر • ${esc(getCat(r.category, 'expense').name)}</span>
            </div>
            <div style="display:flex;gap:5px">
              <button type="button" class="btn btn-xs btn-soft" data-log-rec="${esc(r.id)}">تسجيل</button>
              <button type="button" class="btn btn-xs btn-danger" data-del-rec="${esc(r.id)}" aria-label="حذف">${icon('trash')}</button>
            </div>
          </div>
        `).join('')}
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">إعدادات الدخل والعملة والمظهر</h2>
          </div>
        </div>
        <div class="form-grid-2">
          <div class="field">
            <label for="p-curr">العملة</label>
            <select id="p-curr" class="select">
              ${CURRENCIES.map((c) => `<option value="${c.code}" ${c.code === s.currency ? 'selected' : ''}>${c.name} (${c.symbol})</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="p-num">شكل الأرقام</label>
            <select id="p-num" class="select">
              <option value="western" ${s.numeralStyle === 'western' ? 'selected' : ''}>1,250 (إنجليزية — الأوضح)</option>
              <option value="arabic" ${s.numeralStyle === 'arabic' ? 'selected' : ''}>١٬٢٥٠ (عربية شرقية)</option>
            </select>
          </div>
          <div class="field">
            <label for="p-sal">الراتب الشهري الافتراضي</label>
            <input type="number" id="p-sal" class="input num" value="${esc(s.defaultMonthlySalary)}" />
          </div>
          <div class="field">
            <label for="p-salsrc">جهة الراتب</label>
            <input type="text" id="p-salsrc" class="input" value="${esc(s.defaultSalarySource)}" />
          </div>
          <div class="field">
            <label for="p-wstart">بداية الأسبوع</label>
            <select id="p-wstart" class="select">
              <option value="6" ${s.weekStart === 6 ? 'selected' : ''}>السبت (مصر)</option>
              <option value="0" ${s.weekStart === 0 ? 'selected' : ''}>الأحد</option>
              <option value="1" ${s.weekStart === 1 ? 'selected' : ''}>الإثنين</option>
            </select>
          </div>
          <div class="field">
            <label for="p-theme">المظهر</label>
            <select id="p-theme" class="select">
              <option value="light" ${s.theme === 'light' ? 'selected' : ''}>نهاري (فاتح)</option>
              <option value="dark" ${s.theme === 'dark' ? 'selected' : ''}>ليلي (نبطشية)</option>
              <option value="auto" ${s.theme === 'auto' ? 'selected' : ''}>تلقائي حسب الجهاز</option>
            </select>
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">عقل ميزان — الذكاء الاصطناعي الهجين</h2>
            <span class="card-sub">يعمل أوفلاين 100% مجاناً — وأضف مفتاح Google Gemini المجاني لفتح المحادثة المفتوحة وقراءة الفواتير الصعبة</span>
          </div>
        </div>
        <div class="form-grid-2">
          <div class="field">
            <label for="ai-prov">محرك المحلل المالي</label>
            <select id="ai-prov" class="select">
              <option value="local" ${s.aiProvider === 'local' ? 'selected' : ''}>محلي فقط (أوفلاين مجاني)</option>
              <option value="gemini" ${s.aiProvider === 'gemini' ? 'selected' : ''}>هجين: أوفلاين + Google Gemini Flash</option>
              <option value="openai" ${s.aiProvider === 'openai' ? 'selected' : ''}>هجين: أوفلاين + OpenAI</option>
            </select>
          </div>
          <div class="field">
            <label for="ai-key">API Key (يبدأ بـ AQ. أو AIza — محفوظ على جهازك فقط)</label>
            <input type="password" id="ai-key" class="input" dir="ltr" placeholder="AQ.Ab8... أو AIza..." value="${esc(s.aiApiKey)}" ${s.aiProvider === 'local' ? 'disabled' : ''} />
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:center">
          <button type="button" class="btn btn-primary btn-sm" id="btn-open-chat-from-settings">${icon('brain')} فتح شات المحلل المالي</button>
          ${s.aiProvider !== 'local' ? `<button type="button" class="btn btn-outline btn-sm" id="btn-ai-test">اختبار اتصال ${s.aiProvider === 'gemini' ? 'Gemini' : 'OpenAI'}</button>` : ''}
          <button type="button" class="btn btn-soft btn-sm" id="btn-ai-guide">طريقة الحصول على مفتاح مجاني</button>
        </div>
        <div id="ai-test-status" style="font-size:0.75rem;margin-top:6px;color:var(--text-secondary)"></div>
        ${learnedEntries.length ? `
          <div class="divider" style="margin:12px 0 8px"></div>
          <div style="font-size:0.78rem;color:var(--text-muted);margin-bottom:6px">كلمات تعلّمها التطبيق من تعديلاتك (${formatNum(learnedEntries.length)}):</div>
          <div class="pill-list">
            ${learnedEntries.map(([kw, info]) => `
              <button type="button" class="hosp-chip" data-del-kw="${esc(kw)}" title="اضغط لحذف القاعدة">
                ${esc(kw)} ← ${esc(getCat(info.category, info.type).name)} ×
              </button>
            `).join('')}
          </div>
        ` : ''}
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">🔒 إغلاق الشهر ودورات الشهور</h2>
            <span class="card-sub">اقفل الشهر الحالي في أي يوم وابدأ شهر جديد (مع خيار ترحيل الرصيد المتبقي) بدون حذف أي عمليات قديمة</span>
          </div>
        </div>
        <div style="font-size:0.8rem;color:var(--text-secondary);margin-bottom:10px;line-height:1.55">
          ${s.activeMonthCycle
            ? `الدورة النشطة حالياً: <strong>${esc(s.activeMonthCycle.label || 'دورة مخصصة')}</strong> (بدأت يوم <span class="num">${esc(s.activeMonthCycle.startIso)}</span>)`
            : 'تعمل حالياً بنظام <strong>الشهر الميلادي العادي</strong> (من يوم 1 حتى آخر الشهر).'}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-primary btn-sm" id="btn-close-month-settings">🔒 قفل الشهر وبدء شهر جديد</button>
          ${(state.closedMonths?.length || 0) > 0 ? `<button type="button" class="btn btn-outline btn-sm" id="btn-reopen-last-month">↩ التراجع عن آخر إغلاق</button>` : ''}
          ${s.activeMonthCycle ? `<button type="button" class="btn btn-soft btn-sm" id="btn-reset-calendar-month">الرجوع للشهر الميلادي العادي</button>` : ''}
        </div>
        ${(state.closedMonths?.length || 0) > 0 ? `
          <div class="divider" style="margin:12px 0 8px"></div>
          <div style="font-size:0.78rem;color:var(--text-muted);margin-bottom:8px">أرشيف الشهور المقفولة (${formatNum(state.closedMonths.length)}):</div>
          <div style="display:flex;flex-direction:column;gap:7px">
            ${state.closedMonths.slice(0, 8).map((cm) => `
              <div style="padding:8px 10px;border-radius:10px;border:1px solid var(--border);background:var(--surface-2,var(--bg));display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <div style="min-width:0">
                  <div style="font-size:0.82rem;font-weight:700">${esc(cm.label)}</div>
                  <div style="font-size:0.71rem;color:var(--text-muted)">
                    <span class="num">${esc(cm.startIso)} → ${esc(cm.endIso)}</span> • ${formatNum(cm.txCount || 0)} عملية
                    ${cm.carryOverAmount > 0 ? ` • مرحّل: <strong class="num">${formatMoney(cm.carryOverAmount)}</strong>` : ''}
                  </div>
                </div>
                <div style="text-align:left;font-size:0.74rem;line-height:1.45">
                  <div>دخل: <strong class="num" style="color:var(--income)">${formatMoney(cm.incomeCollected)}</strong> | صرف: <strong class="num" style="color:var(--expense)">${formatMoney(cm.expense)}</strong></div>
                  <div>صافي الكاش: <strong class="num">${formatMoney(cm.netCash)}</strong></div>
                </div>
              </div>
            `).join('')}
          </div>
        ` : ''}
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">النسخ الاحتياطي وإدارة البيانات</h2>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-outline btn-sm" id="btn-backup-json">${icon('download')} حفظ نسخة احتياطية JSON</button>
          <button type="button" class="btn btn-outline btn-sm" id="btn-restore-json">${icon('upload')} استعادة JSON</button>
          <input type="file" id="json-file-input" accept=".json,application/json" class="sr-only" />
          <button type="button" class="btn btn-soft btn-sm" id="btn-restore-sheet">استعادة شيتك الأصلي (118)</button>
          <button type="button" class="btn btn-outline btn-sm" id="btn-load-demo">بيانات تجريبية</button>
          <button type="button" class="btn btn-danger btn-sm" id="btn-wipe-all">${icon('trash')} مسح كل العمليات</button>
        </div>
      </section>
    </div>
  `;

  // File dropzone & picker
  const dz = document.getElementById('csv-dropzone');
  const fi = document.getElementById('csv-file-input');
  dz?.addEventListener('click', () => fi?.click());
  dz?.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
  dz?.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz?.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) readImportFile(file);
  });
  fi?.addEventListener('change', () => {
    if (fi.files?.[0]) readImportFile(fi.files[0]);
    fi.value = '';
  });

  document.getElementById('btn-bank-alerts-perm')?.addEventListener('click', async () => {
    try {
      const plugin = window.Capacitor?.Plugins?.BankAlerts;
      if (plugin?.requestPostNotifications) {
        await plugin.requestPostNotifications().catch(() => {});
      }
      await plugin?.openSettings();
      showToast('فعّل خيار «ميزان» من القائمة ثم ارجع للتطبيق');
    } catch {
      showToast('افتح إعدادات الهاتف ← الوصول للإشعارات ← فعّل ميزان');
    }
  });
  document.getElementById('btn-bank-alerts-mode')?.addEventListener('click', async () => {
    const next = !ui.bankAlertsSmsOnly;
    ui.bankAlertsSmsOnly = next;
    try {
      await window.Capacitor?.Plugins?.BankAlerts?.setSmsOnly({ smsOnly: next });
    } catch { /* ignore */ }
    render();
    showToast(next ? 'تم التبديل لوضع رسائل SMS فقط ✓' : 'تم تفعيل SMS + CIB Pay / إنستاباي فقط ✓');
  });
  document.getElementById('btn-bank-alerts-refresh')?.addEventListener('click', async () => {
    await syncNativeBankAlerts({ rerender: true });
    showToast(ui.pendingBankAlerts.length ? `تم العثور على ${formatNum(ui.pendingBankAlerts.length)} إشعارات بنكية ✓` : 'لا توجد إشعارات بنكية جديدة حالياً');
  });
  document.getElementById('btn-bank-alerts-test')?.addEventListener('click', async () => {
    const plugin = window.Capacitor?.Plugins?.BankAlerts;
    if (plugin?.sendTestNotification) {
      try {
        await plugin.sendTestNotification();
        showToast('📩 وصل إشعار تجريبي فوق — جرّب تضغط «✓ تأكيد وتسجيل» من الإشعار نفسه!');
        return;
      } catch { /* fallback to in-app test */ }
    }
    enqueueTestBankAlert();
  });
  document.getElementById('btn-paste-sheet')?.addEventListener('click', openPasteSheetModal);
  document.getElementById('btn-fetch-pub-sheet')?.addEventListener('click', async () => {
    const url = document.getElementById('pub-sheet-url')?.value.trim() || '';
    state.settings.publicSheetUrl = url;
    persist(false);
    if (!url) { showToast('الصق رابط Google Sheets أولاً'); return; }
    const btn = document.getElementById('btn-fetch-pub-sheet');
    if (btn) { btn.disabled = true; btn.textContent = 'جاري...'; }
    try {
      const csvText = await fetchPublicGoogleSheetCsv(url);
      openImportMapperModal(csvText, 'رابط Google Sheets');
    } catch (err) {
      showToast(err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'جلب'; }
    }
  });
  document.getElementById('btn-show-script')?.addEventListener('click', openAppsScriptModal);
  document.getElementById('btn-export-csv')?.addEventListener('click', async () => {
    const csv = transactionsToCSV(state.transactions, allCategories());
    const fname = `mizan-export-${toIsoDate(new Date())}.csv`;
    await exportTextFile(fname, csv, 'text/csv;charset=utf-8');
    showToast(`تم تصدير ${formatNum(state.transactions.length)} عملية إلى ${fname}`);
  });
  document.getElementById('btn-sample-csv')?.addEventListener('click', async () => {
    const csv = buildSampleTemplateCSV();
    await exportTextFile('mizan-template.csv', csv, 'text/csv;charset=utf-8');
    showToast('تم تنزيل قالب CSV نموذجي');
  });

  // Sync fields
  const saveSyncFields = () => {
    state.settings.sheetsUrl = document.getElementById('s-url').value.trim();
    state.settings.sheetsToken = document.getElementById('s-tok').value.trim();
    state.settings.sheetsAutoSync = document.getElementById('s-autosync').checked;
    persist(false);
  };
  ['s-url', 's-tok', 's-autosync'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', saveSyncFields);
  });

  const runSync = async (mode) => {
    saveSyncFields();
    if (!state.settings.sheetsUrl) {
      showToast('الصق رابط Google Apps Script أولاً (اضغط "كود الربط" للتعليمات)');
      return;
    }
    ui.syncBusy = true;
    render();
    try {
      let msg = '';
      if (mode === 'pull' || mode === 'both') {
        const res = await pullFromGoogleSheets(state.settings.sheetsUrl, state.settings.sheetsToken, state);
        if (res.added.length) {
          state.transactions.push(...res.added);
          state.transactions.sort((a, b) => b.date.localeCompare(a.date));
          state.settings.isDemoData = false;
        }
        msg += `سحب: +${formatNum(res.added.length)} جديدة، ${formatNum(res.updated)} محدّثة`;
      }
      if (mode === 'push' || mode === 'both') {
        const toPush = state.transactions.filter((t) => !t.id.startsWith('demo_'));
        const res = await pushToGoogleSheets(
          state.settings.sheetsUrl,
          state.settings.sheetsToken,
          toPush.length ? toPush : state.transactions,
          allCategories(),
          state.deletedIds
        );
        state.deletedIds = [];
        msg += `${msg ? ' | ' : ''}رفع: +${formatNum(res.inserted)} جديدة، ${formatNum(res.updated)} محدّثة`;
      }
      state.settings.lastSyncAt = new Date().toISOString();
      await saveState(state);
      showToast(`تمت المزامنة — ${msg}`);
    } catch (err) {
      showToast(`خطأ في المزامنة: ${err.message}`);
    } finally {
      ui.syncBusy = false;
      render();
    }
  };
  document.getElementById('btn-sync-both')?.addEventListener('click', () => runSync('both'));
  document.getElementById('btn-sync-pull')?.addEventListener('click', () => runSync('pull'));
  document.getElementById('btn-sync-push')?.addEventListener('click', () => runSync('push'));

  // Budgets & Recurring
  document.getElementById('b-weekly')?.addEventListener('change', (e) => {
    state.settings.weeklyBudget = Math.max(0, Number(e.target.value) || 0);
    persist(false);
    showToast('تم حفظ الميزانية الأسبوعية');
  });
  document.getElementById('b-monthly')?.addEventListener('change', (e) => {
    state.settings.monthlyBudget = Math.max(0, Number(e.target.value) || 0);
    persist(false);
    showToast('تم حفظ الميزانية الشهرية');
  });
  document.getElementById('btn-close-month-settings')?.addEventListener('click', openCloseMonthModal);
  document.getElementById('btn-reopen-last-month')?.addEventListener('click', () => {
    const last = state.closedMonths?.[0];
    if (!last) return;
    if (!confirm(`التراجع عن إغلاق "${last.label}" والرجوع إليه${last.carryOverAmount > 0 ? ` (سيتم حذف قيد الرصيد المرحّل ${formatMoney(last.carryOverAmount)})` : ''}؟`)) return;
    reopenLastClosedMonthInState(state);
    persist(false);
    triggerHaptic('medium');
    showToast(`تم التراجع وإعادة فتح "${last.label}"`);
    render();
  });
  document.getElementById('btn-reset-calendar-month')?.addEventListener('click', () => {
    if (!confirm('الرجوع لحساب الشهور بنظام الشهر الميلادي العادي (من يوم 1 لآخر الشهر)؟ لن يتم حذف أي عمليات.')) return;
    state.settings.activeMonthCycle = null;
    persist(false);
    showToast('تم الرجوع للشهر الميلادي العادي');
    render();
  });
  document.getElementById('btn-cat-budgets')?.addEventListener('click', openCategoryBudgetsModal);
  document.getElementById('btn-add-rec')?.addEventListener('click', openAddRecurringModal);
  root.querySelectorAll('[data-log-rec]').forEach((b) => {
    b.addEventListener('click', () => {
      const r = state.recurring.find((x) => x.id === b.dataset.logRec);
      if (!r) return;
      addTransactions([{
        type: 'expense',
        amount: r.amount,
        category: r.category,
        description: r.description,
        paymentMethod: r.paymentMethod || 'cash',
        date: toIsoDate(new Date())
      }], `تم تسجيل "${r.description}" (${formatMoney(r.amount)})`);
      render();
    });
  });
  root.querySelectorAll('[data-del-rec]').forEach((b) => {
    b.addEventListener('click', () => {
      state.recurring = state.recurring.filter((x) => x.id !== b.dataset.delRec);
      persist(false);
      render();
    });
  });

  // Preferences
  document.getElementById('p-curr')?.addEventListener('change', (e) => {
    const c = CURRENCIES.find((x) => x.code === e.target.value) || CURRENCIES[0];
    state.settings.currency = c.code;
    state.settings.currencySymbol = c.symbol;
    persist(false);
    render();
  });
  document.getElementById('p-num')?.addEventListener('change', (e) => {
    state.settings.numeralStyle = e.target.value;
    persist(false);
    render();
  });
  document.getElementById('p-sal')?.addEventListener('change', (e) => {
    state.settings.defaultMonthlySalary = Math.max(0, Number(e.target.value) || 0);
    persist(false);
    showToast('تم تحديث الراتب الافتراضي');
  });
  document.getElementById('p-salsrc')?.addEventListener('change', (e) => {
    state.settings.defaultSalarySource = e.target.value.trim();
    persist(false);
  });
  document.getElementById('p-wstart')?.addEventListener('change', (e) => {
    state.settings.weekStart = Number(e.target.value);
    persist(false);
    render();
  });
  document.getElementById('p-theme')?.addEventListener('change', (e) => {
    state.settings.theme = e.target.value;
    applyTheme();
    persist(false);
    renderChrome();
  });

  // AI settings
  document.getElementById('ai-prov')?.addEventListener('change', (e) => {
    state.settings.aiProvider = e.target.value;
    persist(false);
    render();
  });
  document.getElementById('ai-key')?.addEventListener('change', (e) => {
    const cleaned = cleanApiKey(e.target.value);
    e.target.value = cleaned;
    state.settings.aiApiKey = cleaned;
    persist(false);
    showToast('تم حفظ المفتاح محلياً على جهازك');
  });
  document.getElementById('btn-open-chat-from-settings')?.addEventListener('click', () => {
    ui.chatPrevTab = 'settings';
    ui.tab = 'assistant';
    window.location.hash = 'assistant';
    render();
  });
  document.getElementById('btn-ai-guide')?.addEventListener('click', () => openAiSetupModal());
  document.getElementById('btn-ai-test')?.addEventListener('click', async () => {
    const stEl = document.getElementById('ai-test-status');
    const keyInput = document.getElementById('ai-key');
    if (keyInput) {
      const cleaned = cleanApiKey(keyInput.value);
      keyInput.value = cleaned;
      state.settings.aiApiKey = cleaned;
      persist(false);
    }
    if (stEl) stEl.textContent = 'جاري اختبار الاتصال...';
    const res = await testAiConnection(state.settings);
    if (stEl) {
      stEl.style.color = res.ok ? 'var(--income)' : 'var(--expense)';
      stEl.textContent = res.ok
        ? `✓ تم الاتصال بنجاح بـ ${res.model} (${res.latencyMs}ms) — الوضع الهجين شغّال!`
        : `✕ ${res.error}`;
    }
  });
  root.querySelectorAll('[data-del-kw]').forEach((b) => {
    b.addEventListener('click', () => {
      delete state.learnedKeywords[b.dataset.delKw];
      persist(false);
      render();
    });
  });

  // Backup / Restore / Demo / Wipe
  document.getElementById('btn-backup-json')?.addEventListener('click', async () => {
    const json = JSON.stringify(state, null, 2);
    const fname = `mizan-backup-${toIsoDate(new Date())}.json`;
    await exportTextFile(fname, json, 'application/json');
    showToast(`تم حفظ النسخة الاحتياطية ${fname}`);
  });
  const jfi = document.getElementById('json-file-input');
  document.getElementById('btn-restore-json')?.addEventListener('click', () => jfi?.click());
  jfi?.addEventListener('change', async () => {
    const f = jfi.files?.[0];
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text());
      if (!Array.isArray(parsed.transactions)) throw new Error('ملف غير صالح');
      const base = createInitialState(false);
      const txs = [...parsed.transactions];
      const rawCats = Array.isArray(parsed.expenseCategories) && parsed.expenseCategories.length
        ? parsed.expenseCategories
        : base.expenseCategories;
      const mig = migrateWorkFoodSplit(rawCats, txs, parsed.migrations || {});
      const hospitals = Array.isArray(parsed.hospitals) && parsed.hospitals.length ? [...parsed.hospitals] : [...base.hospitals];
      
      state = {
        ...base,
        ...parsed,
        transactions: txs,
        expenseCategories: mig.expenseCategories,
        migrations: mig.migrations,
        hospitals,
        monthlySalaries: Array.isArray(parsed.monthlySalaries) ? parsed.monthlySalaries : base.monthlySalaries,
        creditInstallments: Array.isArray(parsed.creditInstallments) ? parsed.creditInstallments : [],
        settings: {
          ...base.settings,
          ...(parsed.settings || {}),
          categoryBudgets: { ...base.settings.categoryBudgets, ...(parsed.settings?.categoryBudgets || {}) },
          customPlanPcts: (() => {
            const rawCp = parsed.settings?.customPlanPcts;
            if (rawCp && typeof rawCp === 'object' && rawCp.fuel === undefined) {
              const oldPro = Math.max(0, Math.round(Number(rawCp.pro) || 0));
              const f = Math.floor(oldPro / 2);
              return { ...base.settings.customPlanPcts, ...rawCp, pro: oldPro - f, fuel: f };
            }
            return { ...base.settings.customPlanPcts, ...(rawCp || {}) };
          })()
        }
      };
      await saveState(state);
      applyTheme();
      render();
      showToast(`تم استعادة ${formatNum(state.transactions.length)} عملية بنجاح`);
    } catch {
      showToast('تعذر قراءة ملف النسخة الاحتياطية');
    }
    jfi.value = '';
  });
  document.getElementById('btn-restore-sheet')?.addEventListener('click', async () => {
    const seed = createUserSheetState();
    state.transactions = seed.transactions;
    state.hospitals = seed.hospitals;
    state.settings.isDemoData = false;
    await saveState(state);
    render();
    showToast(`تم استعادة بيانات شيتك الأصلية (${formatNum(state.transactions.length)} عملية) ✓`);
  });
  document.getElementById('btn-load-demo')?.addEventListener('click', async () => {
    state.transactions = buildDemoTransactions(new Date());
    state.settings.isDemoData = true;
    await saveState(state);
    render();
    showToast('تم تحميل البيانات التجريبية للمعاينة');
  });
  document.getElementById('btn-wipe-all')?.addEventListener('click', () => {
    openConfirmModal(
      'مسح كل العمليات',
      'هل أنت متأكد من مسح جميع العمليات المسجّلة والبدء من الصفر؟ يُنصح بحفظ نسخة احتياطية CSV/JSON أولاً.',
      async () => {
        state.transactions = [];
        state.settings.isDemoData = false;
        state.deletedIds = [];
        await saveState(state);
        render();
        showToast('تم مسح جميع العمليات — جاهز للبدء ببياناتك');
      }
    );
  });
}

// ============================================================================
// Common Action Bindings
// ============================================================================
function bindCommonActions(root) {
  root.querySelectorAll('[data-open-tx]').forEach((el) => {
    el.addEventListener('click', () => {
      const tx = state.transactions.find((t) => t.id === el.dataset.openTx);
      if (tx) openTxModal(tx);
    });
  });

  root.querySelector('[data-action="clear-demo"]')?.addEventListener('click', async () => {
    state.transactions = state.transactions.filter((t) => !t.id.startsWith('demo_'));
    state.settings.isDemoData = false;
    await saveState(state);
    render();
    showToast('تم إزالة البيانات التجريبية — ابدأ تسجيل مصاريفك الحقيقية!');
  });

  root.querySelector('[data-action="open-import"]')?.addEventListener('click', () => {
    ui.tab = 'settings';
    render();
    openPasteSheetModal();
  });
}

// ============================================================================
// Bottom Sheet Modals
// ============================================================================
function openModal(title, bodyHtml, onMount) {
  const root = document.getElementById('modal-root');
  ui.modal = title;
  root.innerHTML = `
    <div class="sheet-backdrop" id="modal-backdrop">
      <div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="sheet-handle"></div>
        <div class="sheet-head">
          <h2>${esc(title)}</h2>
          <button type="button" class="icon-btn" id="modal-close" aria-label="إغلاق">${icon('x')}</button>
        </div>
        <div class="sheet-body" id="modal-body">${bodyHtml}</div>
      </div>
    </div>
  `;
  const close = () => closeModal();
  document.getElementById('modal-close')?.addEventListener('click', close);
  document.getElementById('modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') close();
  });
  if (onMount) onMount(document.getElementById('modal-body'), close);
}

function closeModal() {
  ui.modal = null;
  const root = document.getElementById('modal-root');
  if (root) root.innerHTML = '';
}

function openConfirmModal(title, message, onConfirm) {
  openModal(title, `
    <p style="margin:0;color:var(--text-secondary);font-size:0.88rem">${esc(message)}</p>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px">
      <button type="button" class="btn btn-outline btn-sm" id="c-no">إلغاء</button>
      <button type="button" class="btn btn-danger btn-sm" id="c-yes">تأكيد المسح</button>
    </div>
  `, (body, close) => {
    body.querySelector('#c-no').addEventListener('click', close);
    body.querySelector('#c-yes').addEventListener('click', () => { close(); onConfirm(); });
  });
}

/** Add / Edit Transaction Modal (Supports Expenses + Anesthesiologist Cases/Shifts/Salary) */
function openTxModal(existing = null, defaultType = 'expense', defaultCategory = null) {
  const isEdit = Boolean(existing);
  const draft = existing ? { ...existing } : {
    type: defaultType,
    amount: '',
    category: defaultCategory || (defaultType === 'income' ? 'cases' : 'basics'),
    subCategory: '',
    description: '',
    date: toIsoDate(new Date()),
    paymentMethod: 'cash',
    status: 'settled',
    hospital: '',
    anesthesiaType: defaultCategory === 'shifts' ? 'icu' : '',
    caseCount: defaultCategory === 'cases' ? 1 : 0,
    incomeFrequency: defaultCategory === 'salary' ? 'monthly' : 'daily'
  };

  const renderBody = (container, close) => {
    const isInc = draft.type === 'income';
    const cats = isInc ? state.incomeCategories : state.expenseCategories;
    if (!cats.some((c) => c.id === draft.category)) draft.category = cats[0].id;

    container.innerHTML = `
      <div class="segmented segmented-lg" style="width:100%">
        <button type="button" style="flex:1" class="${!isInc ? 'active' : ''}" data-mt="expense">مصروف</button>
        <button type="button" style="flex:1" class="${isInc && draft.status !== 'pending' ? 'active' : ''}" data-mt="income">دخل محصّل</button>
        <button type="button" style="flex:1" class="${isInc && draft.status === 'pending' ? 'active' : ''}" data-mt="pending">مستحق آجل</button>
      </div>

      <div class="form-grid-2">
        <div class="field">
          <label for="m-amt">المبلغ (${esc(state.settings.currencySymbol)})</label>
          <input type="number" step="any" min="0" id="m-amt" class="input num" style="font-weight:700;font-size:1.05rem" value="${esc(draft.amount)}" placeholder="0" required />
        </div>
        <div class="field">
          <label for="m-date">التاريخ</label>
          <input type="date" id="m-date" class="input" value="${esc(draft.date)}" />
        </div>
      </div>

      <div class="field">
        <label for="m-desc">الوصف / البيان</label>
        <input type="text" id="m-desc" class="input" value="${esc(draft.description)}"
               placeholder="${isInc ? 'مثال: لستة عظام أو نبطشية عناية 24 ساعة' : 'مثال: تفويل بنزين 95 أو قهوة'}" />
      </div>

      <div class="form-grid-2">
        <div class="field">
          <label for="m-cat">الفئة</label>
          <select id="m-cat" class="select">
            ${cats.map((c) => `<option value="${esc(c.id)}" ${c.id === draft.category ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="m-pm">طريقة الدفع</label>
          <select id="m-pm" class="select">
            ${PAYMENT_METHODS.map((p) => `<option value="${esc(p.id)}" ${p.id === draft.paymentMethod ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select>
        </div>
      </div>

      ${isInc ? `
        <div class="field">
          <label for="m-hosp">المستشفى / المركز / الجهة</label>
          <input type="text" id="m-hosp" class="input" value="${esc(draft.hospital)}" placeholder="مثال: اسم العميل أو الشركة" />
          <div class="pill-list" style="margin-top:4px">
            ${state.hospitals.slice(0, 6).map((h) => `<button type="button" class="hosp-chip" data-pick-h="${esc(h)}">${esc(h)}</button>`).join('')}
          </div>
        </div>
        <div class="form-grid-2">
          <div class="field">
            <label for="m-anes">نوع الشغل / المشروع</label>
            <select id="m-anes" class="select">
              <option value="">غير محدد</option>
              ${ANESTHESIA_TYPES.map((a) => `<option value="${esc(a.id)}" ${a.id === draft.anesthesiaType ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="m-cases">عدد الحالات</label>
            <input type="number" min="0" max="50" id="m-cases" class="input num" value="${esc(draft.caseCount || '')}" placeholder="0" />
          </div>
        </div>
      ` : `
        ${(() => {
          const activeCatObj = state.expenseCategories.find((c) => c.id === draft.category);
          const baseSubs = Array.isArray(activeCatObj?.subCategories) ? activeCatObj.subCategories : [];
          const curSub = draft.subCategory || detectSubCategory(draft.category, draft.description || '') || baseSubs[0] || '';
          const subOpts = curSub && !baseSubs.includes(curSub) ? [curSub, ...baseSubs] : baseSubs;
          return `
            <div class="field" id="m-sub-wrap" style="${subOpts.length ? '' : 'display:none'}">
              <label for="m-sub">التصنيف الفرعي (مطابق للشيت)</label>
              <select id="m-sub" class="select">
                ${subOpts.map((s) => `<option value="${esc(s)}" ${s === curSub ? 'selected' : ''}>${esc(s)}</option>`).join('')}
              </select>
            </div>
          `;
        })()}
        <div class="field">
          <label>نطاق المصروف (للتحليل والخطة)</label>
          <div class="segmented" style="width:100%" id="m-bucket-seg">
            ${(() => {
              const curBk = draft.allocBucket || defaultBucketForCategory(draft.category, draft.description);
              return [
                ['needs', 'البيت / أساسي'],
                ['pro', 'شغل'],
                ['fuel', 'بنزين'],
                ['leisure', 'رفاهية']
              ].map(([k, l]) => `
                <button type="button" style="flex:1;font-size:0.72rem;padding:7px 4px;white-space:nowrap" class="${curBk === k ? 'active' : ''}" data-mbk="${k}">${l}</button>
              `).join('');
            })()}
          </div>
        </div>
      `}

      ${draft.receiptThumb ? `
        <div class="receipt-attach-box">
          <img src="${draft.receiptThumb}" alt="صورة الإيصال" id="m-thumb-view" />
          <div style="flex:1;min-width:0;font-size:0.76rem">
            <strong style="display:block">صورة إيصال مرفقة</strong>
            <span style="color:var(--text-muted)">اضغط على الصورة للتكبير</span>
          </div>
          <button type="button" class="btn btn-xs btn-outline" id="m-thumb-rm">إزالة</button>
        </div>
      ` : ''}

      <div style="display:flex;gap:8px;justify-content:space-between;align-items:center;margin-top:6px">
        ${isEdit ? `
          <div style="display:flex;gap:6px">
            <button type="button" class="btn btn-danger btn-sm" id="m-del">${icon('trash')} حذف</button>
            ${existing.type === 'income' && existing.status === 'pending' ? `<button type="button" class="btn btn-income btn-sm" id="m-settle">${icon('check')} تحصيل</button>` : ''}
          </div>
        ` : '<span></span>'}
        <div style="display:flex;gap:8px">
          <button type="button" class="btn btn-outline btn-sm" id="m-cancel">إلغاء</button>
          <button type="button" class="btn btn-primary btn-sm" id="m-save">${icon('check')} ${isEdit ? 'حفظ التعديل' : 'إضافة'}</button>
        </div>
      </div>
    `;

    const captureInputs = () => {
      draft.amount = container.querySelector('#m-amt')?.value;
      draft.date = container.querySelector('#m-date')?.value || toIsoDate(new Date());
      draft.description = container.querySelector('#m-desc')?.value || '';
      draft.category = container.querySelector('#m-cat')?.value || draft.category;
      draft.paymentMethod = container.querySelector('#m-pm')?.value || 'cash';
      if (draft.type === 'income') {
        draft.hospital = container.querySelector('#m-hosp')?.value || '';
        draft.anesthesiaType = container.querySelector('#m-anes')?.value || '';
        draft.caseCount = Number(container.querySelector('#m-cases')?.value) || 0;
      } else {
        const subEl = container.querySelector('#m-sub');
        draft.subCategory = subEl ? subEl.value : (draft.subCategory || detectSubCategory(draft.category, draft.description));
        draft.sheetCategory = SHEET_CATEGORY_ID_TO_NAME[draft.category] || getCat(draft.category, 'expense').name;
        draft.allocBucket = draft.allocBucket || defaultBucketForCategory(draft.category, draft.description);
      }
    };

    if (!isInc) {
      const catSel = container.querySelector('#m-cat');
      const subSel = container.querySelector('#m-sub');
      const subWrap = container.querySelector('#m-sub-wrap');
      const syncSubOptions = (catId, preferredSub = '') => {
        if (!subSel) return;
        const catObj = state.expenseCategories.find((c) => c.id === catId);
        const list = Array.isArray(catObj?.subCategories) ? catObj.subCategories : [];
        const picked = preferredSub || detectSubCategory(catId, container.querySelector('#m-desc')?.value || '') || list[0] || '';
        const opts = picked && !list.includes(picked) ? [picked, ...list] : list;
        if (subWrap) subWrap.style.display = opts.length ? '' : 'none';
        subSel.innerHTML = opts.map((s) => `<option value="${esc(s)}" ${s === picked ? 'selected' : ''}>${esc(s)}</option>`).join('');
        draft.subCategory = picked;
      };
      catSel?.addEventListener('change', () => {
        draft.category = catSel.value;
        draft.sheetCategory = SHEET_CATEGORY_ID_TO_NAME[draft.category] || getCat(draft.category, 'expense').name;
        syncSubOptions(draft.category);
        draft.allocBucket = defaultBucketForCategory(draft.category, container.querySelector('#m-desc')?.value || '');
        container.querySelectorAll('[data-mbk]').forEach((x) => x.classList.toggle('active', x.dataset.mbk === draft.allocBucket));
      });
      subSel?.addEventListener('change', () => {
        draft.subCategory = subSel.value;
      });
      container.querySelectorAll('[data-mbk]').forEach((b) => {
        b.addEventListener('click', () => {
          const bk = b.dataset.mbk;
          draft.allocBucket = bk;
          if (catSel) {
            if (bk === 'fuel' && catSel.value !== 'fuel' && state.expenseCategories.some((c) => c.id === 'fuel')) {
              catSel.value = 'fuel';
              draft.category = 'fuel';
              draft.sheetCategory = SHEET_CATEGORY_ID_TO_NAME.fuel || 'بنزين';
              syncSubOptions('fuel', 'بنزين سيارة');
            } else if (bk === 'pro' && (catSel.value === 'home_delivery' || catSel.value === 'fuel') && state.expenseCategories.some((c) => c.id === 'work')) {
              catSel.value = 'work';
              draft.category = 'work';
              draft.sheetCategory = SHEET_CATEGORY_ID_TO_NAME.work || 'مصاريف مهنية وتنقلات';
              syncSubOptions('work', 'وجبات وطعام عمل');
            } else if (bk === 'leisure' && (catSel.value === 'work' || catSel.value === 'fuel') && state.expenseCategories.some((c) => c.id === 'home_delivery')) {
              catSel.value = 'home_delivery';
              draft.category = 'home_delivery';
              draft.sheetCategory = SHEET_CATEGORY_ID_TO_NAME.home_delivery || 'أكل دليفري في البيت';
              syncSubOptions('home_delivery', 'مطاعم ودليفري البيت');
            }
          }
          container.querySelectorAll('[data-mbk]').forEach((x) => x.classList.toggle('active', x.dataset.mbk === bk));
        });
      });
    }

    container.querySelectorAll('[data-mt]').forEach((b) => {
      b.addEventListener('click', () => {
        captureInputs();
        const mode = b.dataset.mt;
        if (mode === 'expense') { draft.type = 'expense'; draft.status = 'settled'; }
        else if (mode === 'income') { draft.type = 'income'; draft.status = 'settled'; }
        else { draft.type = 'income'; draft.status = 'pending'; }
        renderBody(container, close);
      });
    });

    container.querySelectorAll('[data-pick-h]').forEach((b) => {
      b.addEventListener('click', () => {
        const picked = b.dataset.pickH;
        const hi = container.querySelector('#m-hosp');
        if (hi) hi.value = picked;
        if (picked === 'مشروع عميل') {
          const catEl = container.querySelector('#m-cat');
          if (catEl && catEl.value === 'salary') { catEl.value = 'cases'; draft.category = 'cases'; }
          const descEl = container.querySelector('#m-desc');
          if (descEl && !descEl.value.trim()) descEl.value = 'مشروع عميل';
        }
      });
    });

    container.querySelector('#m-thumb-view')?.addEventListener('click', () => {
      if (draft.receiptThumb) openImageLightbox(draft.receiptThumb);
    });
    container.querySelector('#m-thumb-rm')?.addEventListener('click', () => {
      captureInputs();
      draft.receiptThumb = '';
      renderBody(container, close);
    });
    container.querySelector('#m-cancel').addEventListener('click', close);
    container.querySelector('#m-del')?.addEventListener('click', () => {
      close();
      deleteTransaction(existing.id);
    });
    container.querySelector('#m-settle')?.addEventListener('click', () => {
      close();
      settlePending(existing.id, container.querySelector('#m-pm')?.value);
    });
    container.querySelector('#m-save').addEventListener('click', () => {
      captureInputs();
      const amt = Math.round((Number(draft.amount) || 0) * 100) / 100;
      if (amt <= 0) {
        showToast('أدخل مبلغاً أكبر من صفر');
        container.querySelector('#m-amt')?.focus();
        return;
      }
      const catMeta = getCat(draft.category, draft.type);
      const desc = draft.description.trim() || (draft.hospital ? `${catMeta.name} — ${draft.hospital}` : catMeta.name);

      if (isEdit) {
        const target = state.transactions.find((t) => t.id === existing.id);
        if (target) {
          if (target.category !== draft.category) {
            learnKeywordFromCorrection(desc, draft.category, draft.type);
          }
          Object.assign(target, {
            type: draft.type,
            amount: amt,
            category: draft.category,
            subCategory: draft.type === 'expense' ? (draft.subCategory || detectSubCategory(draft.category, desc)) : '',
            sheetCategory: draft.type === 'expense' ? (SHEET_CATEGORY_ID_TO_NAME[draft.category] || catMeta.name) : '',
            allocBucket: draft.type === 'expense' ? (draft.allocBucket || defaultBucketForCategory(draft.category, desc)) : '',
            description: desc,
            date: draft.date,
            paymentMethod: draft.paymentMethod,
            status: draft.type === 'income' ? draft.status : 'settled',
            hospital: draft.type === 'income' ? draft.hospital.trim() : '',
            anesthesiaType: draft.type === 'income' ? draft.anesthesiaType : '',
            caseCount: draft.type === 'income' ? draft.caseCount : 0,
            incomeFrequency: draft.type === 'income' ? (draft.category === 'salary' ? 'monthly' : 'daily') : '',
            collectedDate: draft.status === 'pending' ? '' : (target.collectedDate || draft.date),
            receiptThumb: draft.receiptThumb || '',
            updatedAt: new Date().toISOString()
          });
          if (target.hospital) learnHospital(target.hospital);
          state.transactions.sort((a, b) => b.date.localeCompare(a.date));
          persist(true);
          showToast('تم حفظ التعديلات');
        }
      } else {
        addTransactions([{ ...draft, amount: amt, description: desc }]);
      }
      close();
      render();
    });

    if (!isEdit) container.querySelector('#m-amt')?.focus();
  };

  openModal(isEdit ? 'تعديل عملية' : (defaultType === 'income' ? 'تسجيل دخل / حالة' : 'تسجيل مصروف'), '', renderBody);
}

/** Fullscreen Lightbox for zooming receipts / bank screenshots */
function openImageLightbox(src) {
  const lb = document.createElement('div');
  lb.className = 'img-lightbox';
  lb.innerHTML = `
    <button type="button" class="img-lightbox-close" aria-label="إغلاق">${icon('x')}</button>
    <img src="${src}" alt="معاينة الصورة" />
  `;
  const remove = () => lb.remove();
  lb.addEventListener('click', (e) => {
    if (e.target === lb || e.target.closest('.img-lightbox-close')) remove();
  });
  document.body.appendChild(lb);
}

/**
 * Image / Receipt / Bank Screenshot -> Transactions Scanner Modal
 * Supports multi-image gallery selection, direct Android camera capture,
 * 100% offline Arabic+English OCR (bundled Tesseract LSTM), and optional
 * Gemini / OpenAI Vision AI for handwritten notes & complex tables.
 */
function openImageScanModal(initialFiles = []) {
  const hasAiKey = () => state.settings.aiProvider !== 'local' && Boolean(state.settings.aiApiKey);
  const scan = {
    images: [], // [{ id, name, visionDataUrl, ocrDataUrl, thumbDataUrl, rawText }]
    mode: 'auto', // 'auto' | 'total' | 'items'
    engine: hasAiKey() ? 'ai' : 'ocr', // 'ocr' | 'ai'
    lang: 'ara+eng', // 'ara+eng' | 'eng' | 'ara'
    busy: false,
    progress: 0,
    statusText: '',
    combinedText: '',
    drafts: [],
    attachThumb: false,
    errorMsg: ''
  };

  let bodyRef = null;
  let closeRef = null;

  const parseOptions = () => ({
    mode: scan.mode,
    expenseCategories: state.expenseCategories,
    incomeCategories: state.incomeCategories,
    learnedKeywords: state.learnedKeywords,
    hospitals: state.hospitals
  });

  const reparseFromText = (rawText, thumb = '') => {
    scan.combinedText = rawText;
    const found = parseReceiptText(rawText, parseOptions()).map((d) => ({
      ...d,
      receiptThumb: thumb || d.receiptThumb || ''
    }));
    scan.drafts = found;
  };

  const runExtraction = async () => {
    if (!scan.images.length || scan.busy) return;
    scan.busy = true;
    scan.errorMsg = '';
    scan.progress = 5;
    scan.statusText = 'جاري تجهيز الصور...';
    renderSheet();

    const collectedDrafts = [];
    const textParts = [];
    const useAi = scan.engine === 'ai' && hasAiKey();

    try {
      for (let i = 0; i < scan.images.length; i++) {
        const im = scan.images[i];
        const tag = scan.images.length > 1 ? `صورة ${formatNum(i + 1)} من ${formatNum(scan.images.length)} — ` : '';
        if (useAi) {
          scan.progress = Math.round(((i + 0.3) / scan.images.length) * 100);
          scan.statusText = `${tag}جاري التحليل بالذكاء الاصطناعي (${state.settings.aiProvider === 'gemini' ? 'Gemini' : 'OpenAI'})...`;
          renderSheet();
          try {
            const aiRows = await scanImageWithVisionAI(im.visionDataUrl, state.settings, parseOptions());
            aiRows.forEach((r) => collectedDrafts.push({ ...r, _thumb: im.thumbDataUrl }));
            textParts.push(`[${im.name}: ${aiRows.length} عملية via AI]`);
          } catch (aiErr) {
            // Graceful automatic fallback to offline OCR when network/API fails
            scan.statusText = `${tag}تعذر AI (${aiErr.message}) — جاري التحويل للقراءة الأوفلاين...`;
            renderSheet();
            const ocrRes = await runLocalOcr(im.ocrDataUrl, {
              lang: scan.lang,
              onProgress: (p, st) => {
                scan.progress = Math.round(((i + p / 100) / scan.images.length) * 100);
                scan.statusText = `${tag}${st}`;
                updateProgressBar();
              }
            });
            im.rawText = ocrRes.text;
            if (ocrRes.text) textParts.push(ocrRes.text);
            const rows = parseReceiptText(ocrRes.text, parseOptions());
            rows.forEach((r) => collectedDrafts.push({ ...r, _thumb: im.thumbDataUrl }));
          }
        } else {
          const ocrRes = await runLocalOcr(im.ocrDataUrl, {
            lang: scan.lang,
            onProgress: (p, st) => {
              scan.progress = Math.round(((i + p / 100) / scan.images.length) * 100);
              scan.statusText = `${tag}${st}`;
              updateProgressBar();
            }
          });
          im.rawText = ocrRes.text;
          if (ocrRes.text) textParts.push(ocrRes.text);
          const rows = parseReceiptText(ocrRes.text, parseOptions());
          rows.forEach((r) => collectedDrafts.push({ ...r, _thumb: im.thumbDataUrl }));
        }
      }

      scan.combinedText = textParts.join('\n\n');
      scan.drafts = collectedDrafts;
      scan.progress = 100;
      scan.statusText = collectedDrafts.length
        ? `تم استخراج ${formatNum(collectedDrafts.length)} ${collectedDrafts.length === 1 ? 'عملية' : (collectedDrafts.length === 2 ? 'عمليتين' : 'عمليات')} بنجاح`
        : (NON_TX_BANK_SMS_RX.test(scan.combinedText)
          ? 'رسالة كود تأكيد (OTP) أو عملية مرفوضة — تم تجاهلها تلقائياً.'
          : 'تمت قراءة الصورة — لم يُكتشف مبلغ واضح، يمكنك تعديل النص المستخرج أو إضافة بند يدوياً.');
      triggerHaptic('light');
    } catch (err) {
      scan.errorMsg = err?.message || 'تعذر قراءة الصورة';
    } finally {
      scan.busy = false;
      renderSheet();
    }
  };

  const updateProgressBar = () => {
    if (!bodyRef) return;
    const fill = bodyRef.querySelector('#scan-prog-fill');
    const txt = bodyRef.querySelector('#scan-prog-txt');
    if (fill) fill.style.width = `${Math.min(100, Math.max(4, scan.progress))}%`;
    if (txt) txt.textContent = scan.statusText;
  };

  const handleFiles = async (fileList) => {
    const files = [...(fileList || [])].filter((f) => f && f.type.startsWith('image/'));
    if (!files.length) {
      showToast('اختر ملف صورة صالح (JPG / PNG / WebP)');
      return;
    }
    scan.busy = true;
    scan.errorMsg = '';
    scan.statusText = `جاري ضغط وتحسين ${formatNum(files.length)} ${files.length === 1 ? 'صورة' : 'صور'}...`;
    scan.progress = 8;
    renderSheet();
    try {
      for (const f of files.slice(0, 8)) {
        const pre = await preprocessImage(f);
        scan.images.push({ id: uid('im'), ...pre, rawText: '' });
      }
      scan.busy = false;
      await runExtraction();
    } catch (err) {
      scan.busy = false;
      scan.errorMsg = err?.message || 'تعذر فتح الصورة';
      renderSheet();
    }
  };

  const renderSheet = () => {
    if (!bodyRef) return;
    const totalExp = scan.drafts.filter((d) => d.type === 'expense').reduce((a, d) => a + (Number(d.amount) || 0), 0);
    const totalInc = scan.drafts.filter((d) => d.type === 'income').reduce((a, d) => a + (Number(d.amount) || 0), 0);
    const aiReady = hasAiKey();

    bodyRef.innerHTML = `
      <div class="scan-pick-grid" id="scan-drop-area">
        <label class="scan-pick-tile">
          ${icon('image')}
          <strong>معرض الصور / سكرين شوت</strong>
          <span>فاتورة، إنستاباي، SMS بنك (يدعم عدة صور)</span>
          <input type="file" id="scan-gallery-in" accept="image/*" multiple class="sr-only" ${scan.busy ? 'disabled' : ''} />
        </label>
        <label class="scan-pick-tile">
          ${icon('camera')}
          <strong>تصوير بالكاميرا</strong>
          <span>صوّر إيصال أو ورقة مصاريف فوراً</span>
          <input type="file" id="scan-cam-in" accept="image/*" capture="environment" class="sr-only" ${scan.busy ? 'disabled' : ''} />
        </label>
      </div>

      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">
        <div class="segmented" aria-label="وضع الاستخراج">
          ${[['auto', 'ذكي (تلقائي)'], ['total', 'إجمالي فاتورة'], ['items', 'كل العمليات']].map(([k, l]) => `
            <button type="button" class="${scan.mode === k ? 'active' : ''}" data-smode="${k}" ${scan.busy ? 'disabled' : ''}>${l}</button>
          `).join('')}
        </div>
        <div class="segmented" aria-label="محرك القراءة">
          <button type="button" class="${scan.engine === 'ocr' ? 'active' : ''}" data-seng="ocr" ${scan.busy ? 'disabled' : ''}>أوفلاين مجاني</button>
          <button type="button" class="${scan.engine === 'ai' ? 'active' : ''}" data-seng="ai" ${scan.busy ? 'disabled' : ''}>AI Vision</button>
        </div>
      </div>

      ${scan.engine === 'ocr' ? `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:0.75rem;color:var(--text-muted)">
          <span>لغة القراءة المحلية:</span>
          <select id="scan-lang" class="draft-select" ${scan.busy ? 'disabled' : ''}>
            <option value="ara+eng" ${scan.lang === 'ara+eng' ? 'selected' : ''}>عربي + إنجليزي (موصى به)</option>
            <option value="eng" ${scan.lang === 'eng' ? 'selected' : ''}>إنجليزي فقط (أسرع لـ CIB / SMS)</option>
            <option value="ara" ${scan.lang === 'ara' ? 'selected' : ''}>عربي فقط</option>
          </select>
        </div>
      ` : (!aiReady ? `
        <div class="card card-tight" style="background:var(--pending-soft);border-color:transparent;display:flex;flex-direction:column;gap:8px;font-size:0.77rem">
          <span><strong>مفتاح AI غير مُضاف بعد:</strong> لخط اليد والفواتير المعقدة بدقة عالية، أضف مفتاح <strong>Google Gemini</strong> (مجاني من Google AI Studio) أو <strong>OpenAI</strong> — أو استخدم «أوفلاين مجاني».</span>
          <div style="display:flex;gap:6px">
            <select id="quick-ai-prov" class="draft-select">
              <option value="gemini" ${state.settings.aiProvider !== 'openai' ? 'selected' : ''}>Gemini</option>
              <option value="openai" ${state.settings.aiProvider === 'openai' ? 'selected' : ''}>OpenAI</option>
            </select>
            <input type="password" id="quick-ai-key" class="input" dir="ltr" style="padding:6px 9px;font-size:0.78rem" placeholder="الصق API Key هنا..." />
            <button type="button" class="btn btn-primary btn-xs" id="quick-ai-save">حفظ</button>
          </div>
        </div>
      ` : '')}

      ${scan.images.length ? `
        <div style="display:flex;align-items:center;justify-content:space-between;font-size:0.76rem;color:var(--text-muted)">
          <span>الصور المختارة (${formatNum(scan.images.length)}) — اضغط للتكبير</span>
          <button type="button" class="btn-link" id="scan-rerun" ${scan.busy ? 'disabled' : ''}>إعادة القراءة</button>
        </div>
        <div class="thumb-strip">
          ${scan.images.map((im, i) => `
            <div class="thumb-card" data-zoom="${i}">
              <img src="${im.visionDataUrl}" alt="${esc(im.name)}" />
              <button type="button" class="thumb-rm" data-rmimg="${i}" aria-label="حذف الصورة">×</button>
            </div>
          `).join('')}
        </div>
      ` : ''}

      ${scan.busy ? `
        <div class="scan-status">
          <span id="scan-prog-txt">${esc(scan.statusText)}</span>
          <div class="progress-track">
            <div class="progress-fill" id="scan-prog-fill" style="width:${Math.max(5, scan.progress)}%"></div>
          </div>
        </div>
      ` : (scan.errorMsg ? `
        <div class="insight-card warn" style="font-size:0.79rem">${esc(scan.errorMsg)}</div>
      ` : (scan.statusText ? `
        <div style="font-size:0.77rem;color:var(--primary-ink);font-weight:600">${esc(scan.statusText)}</div>
      ` : ''))}

      ${scan.drafts.length ? `
        <div style="display:flex;flex-direction:column;gap:8px">
          ${scan.drafts.map((d, idx) => {
            const isInc = d.type === 'income';
            const cats = isInc ? state.incomeCategories : state.expenseCategories;
            const curMode = !isInc ? 'expense' : (d.status === 'pending' ? 'pending' : 'income');
            const activeCatObj = !isInc ? state.expenseCategories.find((c) => c.id === d.category) : null;
            const subList = Array.isArray(activeCatObj?.subCategories) ? activeCatObj.subCategories : [];
            const curSub = !isInc ? (d.subCategory || detectSubCategory(d.category, d.description || '') || subList[0] || '') : '';
            const subOpts = curSub && !subList.includes(curSub) ? [curSub, ...subList] : subList;
            const incPresets = [
              { label: 'مشروع يومي', hosp: 'مشروع عميل', desc: 'مشروع عميل', cat: 'cases' },
              { label: 'عقد شهري', hosp: 'عقد شهري', desc: 'مرتب شهري - عقد شهري', cat: 'salary' },
              { label: 'لستة Eye See', hosp: 'مستشفى Eye See', desc: 'لستة عمليات - مستشفى Eye See', cat: 'cases' },
              { label: 'الأكاديمية', hosp: 'الأكاديمية المصرية للعيون', desc: 'لستة عمليات - الأكاديمية المصرية للعيون', cat: 'cases' },
              { label: 'العقد الشهري', hosp: 'عقد شهري ثابت', desc: 'حالات - عقد شهري ثابت', cat: 'cases' }
            ];
            return `
              <div class="draft-item" data-sdidx="${idx}" style="display:flex;flex-direction:column;gap:7px">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                  <div class="segmented" style="flex:1;min-width:0" role="group" aria-label="نوع العملية">
                    <button type="button" style="flex:1;font-size:0.72rem;padding:4px 6px;${curMode === 'expense' ? 'color:var(--expense);font-weight:700' : ''}" class="${curMode === 'expense' ? 'active' : ''}" data-sdtype="${idx}:expense">مصروف</button>
                    <button type="button" style="flex:1;font-size:0.72rem;padding:4px 6px;${curMode === 'income' ? 'color:var(--income);font-weight:700' : ''}" class="${curMode === 'income' ? 'active' : ''}" data-sdtype="${idx}:income">دخل محصّل</button>
                    <button type="button" style="flex:1;font-size:0.72rem;padding:4px 6px;${curMode === 'pending' ? 'color:var(--pending);font-weight:700' : ''}" class="${curMode === 'pending' ? 'active' : ''}" data-sdtype="${idx}:pending">آجل</button>
                  </div>
                  <button type="button" class="draft-rm" data-sdrm="${idx}" aria-label="إزالة">${icon('x')}</button>
                </div>
                <div class="draft-row-top" style="gap:6px">
                  <input type="text" class="draft-desc-in" data-sdf="description" value="${esc(d.description)}" placeholder="${isInc ? 'مثال: مشروع عميل' : 'وصف المصروف'}" aria-label="الوصف" style="flex:1;min-width:0" />
                  <input type="number" step="any" min="0" class="draft-amt-in num" data-sdf="amount" value="${esc(d.amount)}" aria-label="المبلغ" />
                </div>
                <div class="draft-row-meta">
                  <select class="draft-select" data-sdf="category">
                    ${cats.map((c) => `<option value="${esc(c.id)}" ${c.id === d.category ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
                  </select>
                  ${(!isInc && subOpts.length > 1) ? `
                    <select class="draft-select" data-sdf="subCategory" aria-label="التصنيف الفرعي">
                      ${subOpts.map((s) => `<option value="${esc(s)}" ${s === curSub ? 'selected' : ''}>${esc(s)}</option>`).join('')}
                    </select>
                  ` : ''}
                  <select class="draft-select" data-sdf="paymentMethod">
                    ${PAYMENT_METHODS.map((p) => `<option value="${esc(p.id)}" ${p.id === d.paymentMethod ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
                  </select>
                  <input type="date" class="draft-date-in" data-sdf="date" value="${esc(d.date)}" />
                  ${isInc ? `<input type="text" class="draft-hosp-in" data-sdf="hospital" value="${esc(d.hospital)}" placeholder="العميل / الجهة..." />` : ''}
                </div>
                ${isInc ? `
                  <div style="display:flex;flex-wrap:wrap;gap:4px">
                    ${incPresets.map((pr, pi) => {
                      const active = d.hospital === pr.hosp && d.category === pr.cat;
                      return `<button type="button" class="hosp-chip" data-sdpreset="${idx}:${pi}" style="font-size:0.68rem;padding:3px 8px;${active ? 'background:var(--primary);color:#fff;border-color:var(--primary)' : ''}">${esc(pr.label)}</button>`;
                    }).join('')}
                  </div>
                ` : ''}
                ${d._learnedMatch ? `
                  <div style="font-size:0.68rem;color:var(--income);font-weight:600">✓ تم التعرّف تلقائياً من حساب المرسل المحفوظ</div>
                ` : (d._bankAlertKind === 'credit_payment' ? `
                  <div style="font-size:0.69rem;color:var(--primary-ink);background:var(--primary-soft);border-radius:8px;padding:6px 8px;line-height:1.5">✓ تم التعرّف عليها كـ <strong>سداد بطاقة ائتمانية</strong> تحت «أقساط والتزامات» (خصم بنكي وليس دين كريديت جديد). لو مشتريات الكارت مسجّلة بالفعل كمصاريف كريديت، تجنّب تكرار الحساب.</div>
                ` : (d._bankAlertKind === 'atm' ? `
                  <div style="font-size:0.68rem;color:var(--text-muted);line-height:1.45">سحب نقدي <strong>ATM</strong> — لو بتسجّل مصاريفك الكاش أول بأول، يمكنك إزالة هذا البند لمنع تكرار الحساب.</div>
                ` : (d._bankAlertKind === 'statement' ? `
                  <div style="font-size:0.68rem;color:var(--text-muted);line-height:1.45">ملخص <strong>كشف حساب كريديت</strong> — راجع المبلغ وتاريخ السداد قبل الحفظ.</div>
                ` : (d.parserSource === 'ocr-instapay' && !isInc ? `
                  <div style="font-size:0.68rem;color:var(--text-muted);line-height:1.45">لو التحويل ده وارد ليك (مبعوت واتساب)، اضغط <strong>«دخل محصّل»</strong> ← <strong>«مشروع يومي»</strong>${d.senderHandle ? ' — وهيتعلّم التطبيق حساب المرسل تلقائياً للمرة الجاية' : ''}.</div>
                ` : ''))))}
              </div>
            `;
          }).join('')}
        </div>
      ` : ''}

      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
        <button type="button" class="btn btn-xs btn-outline" id="scan-add-blank">+ إضافة بند يدوياً</button>
        ${scan.images.length ? `
          <label style="display:flex;align-items:center;gap:6px;font-size:0.75rem;color:var(--text-secondary);cursor:pointer">
            <input type="checkbox" id="scan-attach-thumb" ${scan.attachThumb ? 'checked' : ''} />
            حفظ صورة مصغرة مع العملية
          </label>
        ` : ''}
      </div>

      <details class="ocr-details" ${(!scan.busy && scan.images.length && !scan.drafts.length) ? 'open' : ''}>
        <summary>النص المستخرج (أو الصق نص من Google Lens لإعادة التحليل)</summary>
        <textarea id="scan-raw-txt" class="textarea" rows="4" style="margin-top:8px;font-size:0.78rem"
          placeholder="أي نص مستخرج من الصورة يظهر هنا — يمكنك تعديله أو لصق رسالة بنك والضغط على إعادة التحليل">${esc(scan.combinedText)}</textarea>
        <div style="display:flex;justify-content:flex-end;margin-top:6px">
          <button type="button" class="btn btn-xs btn-soft" id="scan-reparse">إعادة تحليل النص</button>
        </div>
      </details>

      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:4px;border-top:1px solid var(--border)">
        <div style="font-size:0.76rem;display:flex;gap:10px;flex-wrap:wrap">
          ${totalExp > 0 ? `<span style="color:var(--expense);font-weight:700" class="num">صرف: ${formatMoney(totalExp)}</span>` : ''}
          ${totalInc > 0 ? `<span style="color:var(--income);font-weight:700" class="num">دخل: ${formatMoney(totalInc)}</span>` : ''}
        </div>
        <div style="display:flex;gap:6px">
          <button type="button" class="btn btn-outline btn-sm" id="scan-cancel">إغلاق</button>
          <button type="button" class="btn btn-primary btn-sm" id="scan-commit" ${scan.drafts.length && !scan.busy ? '' : 'disabled'}>
            ${icon('check')} إضافة ${scan.drafts.length ? `(${formatNum(scan.drafts.length)})` : ''}
          </button>
        </div>
      </div>
    `;

    // Wire inputs
    bodyRef.querySelector('#scan-gallery-in')?.addEventListener('change', (e) => {
      if (e.target.files?.length) handleFiles(e.target.files);
      e.target.value = '';
    });
    bodyRef.querySelector('#scan-cam-in')?.addEventListener('change', (e) => {
      if (e.target.files?.length) handleFiles(e.target.files);
      e.target.value = '';
    });

    const dropArea = bodyRef.querySelector('#scan-drop-area');
    dropArea?.addEventListener('dragover', (e) => { e.preventDefault(); });
    dropArea?.addEventListener('drop', (e) => {
      e.preventDefault();
      if (e.dataTransfer?.files?.length) handleFiles(e.dataTransfer.files);
    });

    bodyRef.querySelectorAll('[data-smode]').forEach((b) => {
      b.addEventListener('click', () => {
        scan.mode = b.dataset.smode;
        if (scan.combinedText && scan.engine === 'ocr') {
          reparseFromText(scan.combinedText, scan.images[0]?.thumbDataUrl || '');
          renderSheet();
        } else if (scan.images.length) {
          runExtraction();
        } else {
          renderSheet();
        }
      });
    });

    bodyRef.querySelectorAll('[data-seng]').forEach((b) => {
      b.addEventListener('click', () => {
        scan.engine = b.dataset.seng;
        renderSheet();
      });
    });

    bodyRef.querySelector('#scan-lang')?.addEventListener('change', (e) => {
      scan.lang = e.target.value;
      if (scan.images.length) runExtraction();
    });

    bodyRef.querySelector('#quick-ai-save')?.addEventListener('click', () => {
      const prov = bodyRef.querySelector('#quick-ai-prov').value;
      const key = bodyRef.querySelector('#quick-ai-key').value.trim();
      if (!key) { showToast('الصق المفتاح أولاً'); return; }
      state.settings.aiProvider = prov;
      state.settings.aiApiKey = key;
      persist(false);
      showToast('تم حفظ مفتاح AI محلياً على جهازك ✓');
      if (scan.images.length) runExtraction();
      else renderSheet();
    });

    bodyRef.querySelector('#scan-rerun')?.addEventListener('click', () => runExtraction());

    bodyRef.querySelectorAll('[data-zoom]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-rmimg]')) return;
        const im = scan.images[Number(el.dataset.zoom)];
        if (im) openImageLightbox(im.visionDataUrl);
      });
    });

    bodyRef.querySelectorAll('[data-rmimg]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        scan.images.splice(Number(b.dataset.rmimg), 1);
        if (!scan.images.length) {
          scan.combinedText = '';
          scan.statusText = '';
          scan.drafts = [];
        }
        renderSheet();
      });
    });

    bodyRef.querySelectorAll('[data-sdrm]').forEach((b) => {
      b.addEventListener('click', () => {
        scan.drafts.splice(Number(b.dataset.sdrm), 1);
        renderSheet();
      });
    });

    const incPresets = [
      { label: 'مشروع يومي', hosp: 'مشروع عميل', desc: 'مشروع عميل', cat: 'cases' },
      { label: 'عقد شهري', hosp: 'عقد شهري', desc: 'مرتب شهري - عقد شهري', cat: 'salary' },
      { label: 'لستة Eye See', hosp: 'مستشفى Eye See', desc: 'لستة عمليات - مستشفى Eye See', cat: 'cases' },
      { label: 'الأكاديمية', hosp: 'الأكاديمية المصرية للعيون', desc: 'لستة عمليات - الأكاديمية المصرية للعيون', cat: 'cases' },
      { label: 'العقد الشهري', hosp: 'عقد شهري ثابت', desc: 'حالات - عقد شهري ثابت', cat: 'cases' }
    ];

    bodyRef.querySelectorAll('[data-sdtype]').forEach((b) => {
      b.addEventListener('click', () => {
        const [iStr, mode] = String(b.dataset.sdtype || '').split(':');
        const d = scan.drafts[Number(iStr)];
        if (!d) return;
        if (mode === 'income' || mode === 'pending') {
          d.type = 'income';
          d.status = mode === 'pending' ? 'pending' : 'settled';
          if (!state.incomeCategories.some((c) => c.id === d.category)) d.category = 'cases';
          d.incomeFrequency = d.category === 'salary' ? 'monthly' : (d.category === 'bonus' ? 'variable' : 'daily');
          if (d.category !== 'salary' && String(d.hospital || '').trim() === 'عقد شهري') {
            d.hospital = 'مشروع عميل';
          }
          if (/^(?:عملية بنكية|تحويل إنستاباي(?:\s+إلى\s+.*)?)$/.test(String(d.description || '').trim())) {
            d.description = (d.hospital === 'مشروع عميل' || d.hospital === 'عقد شهري') ? 'مشروع عميل' : 'تحويل إنستاباي وارد';
          }
          d.subCategory = '';
          d.sheetCategory = '';
        } else {
          d.type = 'expense';
          d.status = 'settled';
          d.incomeFrequency = '';
          if (!state.expenseCategories.some((c) => c.id === d.category)) d.category = 'basics';
          d.subCategory = detectSubCategory(d.category, d.description || '');
          d.sheetCategory = SHEET_CATEGORY_ID_TO_NAME[d.category] || '';
          d.allocBucket = defaultBucketForCategory(d.category, d.description || '');
          if (d._learnedMatch) d._unlearnSender = true;
          d._learnedMatch = false;
        }
        renderSheet();
      });
    });

    bodyRef.querySelectorAll('[data-sdpreset]').forEach((b) => {
      b.addEventListener('click', () => {
        const [iStr, pStr] = String(b.dataset.sdpreset || '').split(':');
        const d = scan.drafts[Number(iStr)];
        const pr = incPresets[Number(pStr)];
        if (!d || !pr) return;
        d.type = 'income';
        d.category = pr.cat;
        d.incomeFrequency = pr.cat === 'salary' ? 'monthly' : 'daily';
        d.hospital = pr.hosp;
        d.description = pr.desc;
        renderSheet();
      });
    });

    bodyRef.querySelectorAll('[data-sdidx]').forEach((row) => {
      const idx = Number(row.dataset.sdidx);
      row.querySelectorAll('[data-sdf]').forEach((inp) => {
        const evt = inp.tagName === 'SELECT' || inp.type === 'date' ? 'change' : 'input';
        inp.addEventListener(evt, () => {
          const d = scan.drafts[idx];
          if (!d) return;
          const f = inp.dataset.sdf;
          d[f] = f === 'amount' ? parseFloat(inp.value) || 0 : inp.value;
          if (f === 'category') {
            d._userEditedCategory = true;
            if (d.type === 'expense') {
              d.allocBucket = defaultBucketForCategory(d.category, d.description);
              d.subCategory = detectSubCategory(d.category, d.description || '');
              d.sheetCategory = SHEET_CATEGORY_ID_TO_NAME[d.category] || '';
              renderSheet();
            } else {
              d.incomeFrequency = d.category === 'salary' ? 'monthly' : (d.category === 'bonus' ? 'variable' : 'daily');
            }
          }
        });
      });
    });

    bodyRef.querySelector('#scan-add-blank')?.addEventListener('click', () => {
      scan.drafts.push({
        id: uid('img'),
        date: toIsoDate(new Date()),
        type: 'expense',
        amount: '',
        category: 'basics',
        subCategory: 'بقالة وطعام البيت',
        sheetCategory: 'أساسيات ومعيشة',
        description: '',
        paymentMethod: 'cash',
        status: 'settled',
        hospital: '',
        _thumb: scan.images[0]?.thumbDataUrl || ''
      });
      renderSheet();
    });

    bodyRef.querySelector('#scan-attach-thumb')?.addEventListener('change', (e) => {
      scan.attachThumb = e.target.checked;
    });

    bodyRef.querySelector('#scan-reparse')?.addEventListener('click', () => {
      const raw = bodyRef.querySelector('#scan-raw-txt')?.value || '';
      reparseFromText(raw, scan.images[0]?.thumbDataUrl || '');
      scan.statusText = scan.drafts.length
        ? `تم استخراج ${formatNum(scan.drafts.length)} عملية من النص`
        : (NON_TX_BANK_SMS_RX.test(raw)
          ? 'رسالة كود تأكيد (OTP) أو عملية مرفوضة — تم تجاهلها تلقائياً.'
          : 'لم يُعثر على مبالغ في النص');
      renderSheet();
    });

    bodyRef.querySelector('#scan-cancel')?.addEventListener('click', () => closeRef?.());

    bodyRef.querySelector('#scan-commit')?.addEventListener('click', () => {
      const valid = scan.drafts.filter((d) => Number(d.amount) > 0);
      if (!valid.length) {
        showToast('أدخل مبلغاً أكبر من صفر على الأقل');
        return;
      }
      const fallbackThumb = scan.images[0]?.thumbDataUrl || '';
      let learnedSender = false;
      const payload = valid.map((d) => {
        const cleanDesc = String(d.description || getCat(d.category, d.type).name).trim();
        if (d._userEditedCategory) {
          learnKeywordFromCorrection(cleanDesc, d.category, d.type);
        }
        // Learn incoming hospital/coordinator @instapay handles automatically (never overwrite user's own outgoing handle!)
        if (d.senderHandle) {
          if (d.type === 'income' && (d.hospital || cleanDesc)) {
            state.learnedKeywords[d.senderHandle] = {
              type: 'income',
              category: d.category || 'cases',
              hospital: String(d.hospital || '').trim(),
              description: cleanDesc
            };
            learnedSender = true;
          } else if (d._unlearnSender && state.learnedKeywords[d.senderHandle]) {
            delete state.learnedKeywords[d.senderHandle];
          }
        }
        return {
          ...d,
          description: cleanDesc,
          receiptThumb: scan.attachThumb ? (d._thumb || d.receiptThumb || fallbackThumb) : ''
        };
      });
      const msg = learnedSender
        ? `تمت الإضافة وحفظ حساب المرسل للتعرف التلقائي ✓`
        : `تمت إضافة ${formatNum(payload.length)} ${payload.length === 1 ? 'عملية' : 'عمليات'} من الصورة ✓`;
      addTransactions(payload, msg);
      closeRef?.();
      render();
    });
  };

  openModal('استخراج عمليات من صورة', '', (body, close) => {
    bodyRef = body;
    closeRef = close;
    renderSheet();
    if (initialFiles && initialFiles.length) {
      handleFiles(initialFiles);
    }
  });
}

/** Quick Settle Pending Receivable Modal */
function openSettleModal(txId) {
  const tx = state.transactions.find((t) => t.id === txId);
  if (!tx) return;
  openModal('تأكيد تحصيل مستحق', `
    <div style="background:var(--income-soft);padding:12px;border-radius:12px;text-align:center">
      <div style="font-size:0.78rem;color:var(--text-secondary)">${esc(tx.hospital || tx.description)}</div>
      <strong class="num" style="font-size:1.35rem;color:var(--income)">${formatMoney(tx.amount)}</strong>
    </div>
    <div class="form-grid-2">
      <div class="field">
        <label for="st-pm">طريقة التحصيل</label>
        <select id="st-pm" class="select">
          ${PAYMENT_METHODS.map((p) => `<option value="${p.id}" ${p.id === (tx.paymentMethod || 'instapay') ? 'selected' : ''}>${p.name}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="st-date">تاريخ التحصيل</label>
        <input type="date" id="st-date" class="input" value="${toIsoDate(new Date())}" />
      </div>
    </div>
    <div style="display:flex;gap:8px;justify-content:flex-end">
      <button type="button" class="btn btn-outline btn-sm" id="st-no">إلغاء</button>
      <button type="button" class="btn btn-income btn-sm" id="st-ok">${icon('check')} تم التحصيل</button>
    </div>
  `, (body, close) => {
    body.querySelector('#st-no').addEventListener('click', close);
    body.querySelector('#st-ok').addEventListener('click', () => {
      const pm = body.querySelector('#st-pm').value;
      const dt = body.querySelector('#st-date').value || toIsoDate(new Date());
      close();
      settlePending(tx.id, pm, dt);
    });
  });
}

/** Paste Directly from Google Sheets Modal */
function openPasteSheetModal() {
  openModal('لصق بيانات من Google Sheets', `
    <p style="margin:0;font-size:0.81rem;color:var(--text-secondary)">
      حدد الصفوف في Google Sheets أو Excel (بما فيها صف العناوين)، اعمل نسخ (Copy)، والصقها هنا — التطبيق هيكتشف الأعمدة تلقائياً!
    </p>
    <textarea id="paste-area" class="textarea" rows="7" placeholder="التاريخ&#9;الوصف&#9;المبلغ&#9;الفئة&#10;2026-12-01&#9;بنزين 95&#9;450&#9;مواصلات&#10;2026-12-02&#9;حالتين عميل شركة&#9;4500&#9;دخل"></textarea>
    <div style="display:flex;gap:8px;justify-content:space-between;align-items:center">
      <button type="button" class="btn btn-outline btn-sm" id="paste-pick-file">${icon('upload')} أو اختر ملف CSV</button>
      <button type="button" class="btn btn-primary btn-sm" id="paste-next">معاينة ومطابقة الأعمدة</button>
    </div>
  `, (body, close) => {
    body.querySelector('#paste-pick-file').addEventListener('click', () => {
      close();
      document.getElementById('csv-file-input')?.click();
    });
    body.querySelector('#paste-next').addEventListener('click', () => {
      const raw = body.querySelector('#paste-area').value;
      if (!raw.trim()) { showToast('الصق البيانات أولاً'); return; }
      close();
      openImportMapperModal(raw, 'بيانات ملصقة');
    });
  });
}

async function readImportFile(file) {
  try {
    const text = await file.text();
    openImportMapperModal(text, file.name);
  } catch {
    showToast('تعذر قراءة الملف — تأكد إنه بصيغة CSV أو TSV');
  }
}

/** Smart Interactive Column Mapper & Preview Modal */
function openImportMapperModal(rawText, sourceName) {
  const parsed = parseDelimitedText(rawText);
  if (!parsed.headers.length || !parsed.rows.length) {
    showToast('الملف فارغ أو لا يحتوي على صفوف بيانات');
    return;
  }

  const mapping = autoDetectColumns(parsed.headers);
  let defaultType = 'expense';
  let skipDuplicates = true;
  let clearDemo = state.settings.isDemoData;

  const colOpts = (selected) => `
    <option value="-1">— غير موجود —</option>
    ${parsed.headers.map((h, i) => `<option value="${i}" ${i === selected ? 'selected' : ''}>${esc(h)}</option>`).join('')}
  `;

  const renderWizard = (body, close) => {
    const probeState = clearDemo
      ? { ...state, transactions: state.transactions.filter((t) => !t.id.startsWith('demo_')) }
      : state;
    const result = mapRowsToTransactions(parsed.rows, mapping, probeState, { defaultType, skipDuplicates });
    const preview = result.imported.slice(0, 8);
    const sumExp = result.imported.filter((t) => t.type === 'expense').reduce((a, t) => a + t.amount, 0);
    const sumInc = result.imported.filter((t) => t.type === 'income').reduce((a, t) => a + t.amount, 0);

    body.innerHTML = `
      <div style="font-size:0.79rem;color:var(--text-muted)">
        المصدر: <strong>${esc(sourceName)}</strong> • إجمالي صفوف الملف: <strong class="num">${formatNum(parsed.rows.length)}</strong>
      </div>

      <div class="form-grid-2">
        <div class="field"><label>عمود التاريخ</label><select class="select" data-map="date">${colOpts(mapping.date)}</select></div>
        <div class="field"><label>عمود المبلغ (موحد)</label><select class="select" data-map="amount">${colOpts(mapping.amount)}</select></div>
        <div class="field"><label>عمود الوصف / البيان</label><select class="select" data-map="description">${colOpts(mapping.description)}</select></div>
        <div class="field"><label>عمود الفئة (تلقائي لو فارغ)</label><select class="select" data-map="category">${colOpts(mapping.category)}</select></div>
        <div class="field"><label>عمود النوع (مصروف/دخل)</label><select class="select" data-map="type">${colOpts(mapping.type)}</select></div>
        <div class="field"><label>عمود المستشفى (اختياري)</label><select class="select" data-map="hospital">${colOpts(mapping.hospital)}</select></div>
        <div class="field"><label>عمود مصروف منفصل (اختياري)</label><select class="select" data-map="expenseAmount">${colOpts(mapping.expenseAmount)}</select></div>
        <div class="field"><label>عمود دخل منفصل (اختياري)</label><select class="select" data-map="incomeAmount">${colOpts(mapping.incomeAmount)}</select></div>
      </div>

      <div class="form-grid-2" style="align-items:center">
        <div class="field">
          <label>النوع الافتراضي عند الغموض</label>
          <select class="select" id="imp-deftype">
            <option value="expense" ${defaultType === 'expense' ? 'selected' : ''}>مصروف</option>
            <option value="income" ${defaultType === 'income' ? 'selected' : ''}>دخل</option>
          </select>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;font-size:0.78rem;padding-top:16px">
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" id="imp-dedup" ${skipDuplicates ? 'checked' : ''} /> تخطي المكرر تلقائياً
          </label>
          ${state.settings.isDemoData ? `
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
              <input type="checkbox" id="imp-cleardemo" ${clearDemo ? 'checked' : ''} /> مسح البيانات التجريبية
            </label>
          ` : ''}
        </div>
      </div>

      <div class="ledger-summary">
        <div><span class="ls-lbl">جاهز للاستيراد</span><span class="ls-val num" style="color:var(--primary)">${formatNum(result.imported.length)}</span></div>
        <div><span class="ls-lbl">مكرر تم تخطيه</span><span class="ls-val num">${formatNum(result.duplicates)}</span></div>
        <div><span class="ls-lbl">صفوف فارغة</span><span class="ls-val num">${formatNum(result.skipped)}</span></div>
      </div>

      ${preview.length ? `
        <div style="font-size:0.74rem;color:var(--text-muted)">
          معاينة أول ${formatNum(preview.length)} صفوف (إجمالي صرف: <b class="num">${formatMoney(sumExp)}</b> • دخل: <b class="num">${formatMoney(sumInc)}</b>)
        </div>
        <div class="preview-table-wrap">
          <table class="preview-table">
            <thead><tr><th>التاريخ</th><th>النوع</th><th>المبلغ</th><th>الفئة</th><th>الوصف</th></tr></thead>
            <tbody>
              ${preview.map((t) => `
                <tr>
                  <td class="num">${esc(t.date)}</td>
                  <td style="color:${t.type === 'income' ? 'var(--income)' : 'var(--expense)'};font-weight:700">${t.type === 'income' ? 'دخل' : 'مصروف'}</td>
                  <td class="num">${formatNum(t.amount)}</td>
                  <td>${esc(getCat(t.category, t.type).name)}</td>
                  <td>${esc(t.description)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      ` : `<div class="chart-empty" style="padding:14px">اختر عمود المبلغ الصحيح لمعاينة الصفوف</div>`}

      <div style="display:flex;gap:8px;justify-content:flex-end">
        <button type="button" class="btn btn-outline btn-sm" id="imp-cancel">إلغاء</button>
        <button type="button" class="btn btn-primary btn-sm" id="imp-confirm" ${result.imported.length ? '' : 'disabled'}>
          ${icon('check')} استيراد ${formatNum(result.imported.length)} عملية
        </button>
      </div>
    `;

    body.querySelectorAll('[data-map]').forEach((sel) => {
      sel.addEventListener('change', () => {
        mapping[sel.dataset.map] = Number(sel.value);
        renderWizard(body, close);
      });
    });
    body.querySelector('#imp-deftype')?.addEventListener('change', (e) => { defaultType = e.target.value; renderWizard(body, close); });
    body.querySelector('#imp-dedup')?.addEventListener('change', (e) => { skipDuplicates = e.target.checked; renderWizard(body, close); });
    body.querySelector('#imp-cleardemo')?.addEventListener('change', (e) => { clearDemo = e.target.checked; renderWizard(body, close); });
    body.querySelector('#imp-cancel').addEventListener('click', close);
    body.querySelector('#imp-confirm').addEventListener('click', async () => {
      if (clearDemo) {
        state.transactions = state.transactions.filter((t) => !t.id.startsWith('demo_'));
        state.settings.isDemoData = false;
      }
      for (const tx of result.imported) {
        if (tx.hospital) learnHospital(tx.hospital);
      }
      state.transactions.push(...result.imported);
      state.transactions.sort((a, b) => b.date.localeCompare(a.date));
      await saveState(state);
      close();
      ui.tab = 'analytics';
      render();
      showToast(`تم استيراد ${formatNum(result.imported.length)} عملية من Google Sheets بنجاح!`);
    });
  };

  openModal('مطابقة أعمدة Google Sheets', '', renderWizard);
}

/** Google Apps Script Code Modal */
function openAppsScriptModal() {
  openModal('ربط مباشر مع Google Sheets', `
    <ol class="step-list">
      <li>افتح شيت Google Sheets الخاص بك على الكمبيوتر أو المتصفح.</li>
      <li>اختر <strong>Extensions (الإضافات) ← Apps Script</strong>.</li>
      <li>امسح الكود الموجود والصق الكود بالأسفل ثم اضغط حفظ.</li>
      <li>اضغط <strong>Deploy (نشر) ← New deployment</strong> ← اختر <strong>Web app</strong>.</li>
      <li>اجعل <strong>Execute as: Me</strong> و <strong>Who has access: Anyone</strong> واضغط Deploy.</li>
      <li>انسخ رابط <strong>Web app URL</strong> والصقه في صفحة الإعدادات داخل "ميزان".</li>
    </ol>
    <div style="display:flex;justify-content:flex-end">
      <button type="button" class="btn btn-primary btn-sm" id="copy-gs">${icon('copy')} نسخ الكود بالكامل</button>
    </div>
    <pre class="code-box">${esc(APPS_SCRIPT_TEMPLATE)}</pre>
  `, (body) => {
    body.querySelector('#copy-gs').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(APPS_SCRIPT_TEMPLATE);
        showToast('تم نسخ كود Google Apps Script ✓');
      } catch {
        showToast('حدد الكود وانسخه يدوياً');
      }
    });
  });
}

/** Per-Category Monthly Budgets Modal */
function openCloseMonthModal() {
  const now = new Date();
  const snap = computeAnalytics(state, 'month', 0, now);
  const suggestedLabel = suggestNextMonthLabel(now);
  const defaultCarry = Math.max(0, Math.round(snap.cur.netCash));
  const hasPositiveCarry = defaultCarry > 0;

  const html = `
    <div style="display:flex;flex-direction:column;gap:12px">
      <div style="padding:12px;border-radius:12px;border:1px solid var(--border);background:var(--surface-2,var(--bg))">
        <div style="font-size:0.78rem;color:var(--text-muted);margin-bottom:6px">ملخص الشهر الحالي (${esc(snap.curRange.label)} • ${formatNum(snap.cur.totalCount)} عملية)</div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;text-align:center">
          <div>
            <div style="font-size:0.7rem;color:var(--text-muted)">الدخل</div>
            <strong class="num" style="font-size:0.86rem;color:var(--income)">${formatMoney(snap.cur.incomeCollected)}</strong>
          </div>
          <div>
            <div style="font-size:0.7rem;color:var(--text-muted)">المصاريف</div>
            <strong class="num" style="font-size:0.86rem;color:var(--expense)">${formatMoney(snap.cur.expense)}</strong>
          </div>
          <div>
            <div style="font-size:0.7rem;color:var(--text-muted)">صافي الكاش</div>
            <strong class="num" style="font-size:0.86rem;color:var(--primary)">${formatMoney(snap.cur.netCash)}</strong>
          </div>
        </div>
        ${snap.cur.expenseCredit > 0 ? `<div style="margin-top:6px;font-size:0.72rem;color:var(--text-muted);text-align:center">يشمل كريديت مؤجل: <strong class="num">${formatMoney(snap.cur.expenseCredit)}</strong> • صافي بعد الكريديت: <strong class="num">${formatMoney(snap.cur.net)}</strong></div>` : ''}
      </div>

      <div class="field">
        <label for="cm-label">اسم الشهر / الدورة الجديدة</label>
        <input type="text" id="cm-label" class="input" value="${esc(suggestedLabel)}" placeholder="مثال: يناير 2027" />
      </div>

      <div style="padding:10px 12px;border-radius:12px;border:1px solid var(--border);background:var(--surface)">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:0.82rem;font-weight:600">
          <input type="checkbox" id="cm-carry-chk" ${hasPositiveCarry ? 'checked' : ''} style="width:17px;height:17px;accent-color:var(--primary)" />
          <span>ترحيل الرصيد المتبقي كـ «رصيد مرحّل» في بداية الشهر الجديد</span>
        </label>
        <div id="cm-carry-wrap" style="margin-top:8px;${hasPositiveCarry ? '' : 'display:none'}">
          <label for="cm-carry-amt" style="font-size:0.74rem;color:var(--text-muted);display:block;margin-bottom:4px">المبلغ المرحّل (${esc(state.settings.currencySymbol)}) — عدّله لو عايز ترحّل مبلغ محدد</label>
          <input type="number" id="cm-carry-amt" class="input num" min="0" step="any" value="${defaultCarry}" />
        </div>
      </div>

      <div style="font-size:0.74rem;color:var(--text-muted);line-height:1.6">
        ✓ لن يتم حذف أي عمليات قديمة — كل عملياتك تظل محفوظة في السجل والتقارير السنوية، وسيتم حفظ ملخص هذا الشهر في أرشيف الشهور المقفولة (ويمكنك التراجع عن الإغلاق في أي وقت من الإعدادات).
      </div>

      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:4px">
        <button type="button" class="btn btn-outline btn-sm" id="cm-cancel">إلغاء</button>
        <button type="button" class="btn btn-primary btn-sm" id="cm-confirm">🔒 قفل الشهر وبدء شهر جديد</button>
      </div>
    </div>
  `;

  openModal('قفل الشهر الحالي وبدء شهر جديد', html, () => {
    const chk = document.getElementById('cm-carry-chk');
    const wrap = document.getElementById('cm-carry-wrap');
    const amtInput = document.getElementById('cm-carry-amt');
    chk?.addEventListener('change', () => {
      if (wrap) wrap.style.display = chk.checked ? '' : 'none';
    });
    document.getElementById('cm-cancel')?.addEventListener('click', closeModal);
    document.getElementById('cm-confirm')?.addEventListener('click', () => {
      const nextLabel = (document.getElementById('cm-label')?.value || '').trim() || suggestedLabel;
      const carryOver = Boolean(chk?.checked);
      const carryOverAmount = carryOver ? Math.max(0, Number(amtInput?.value) || 0) : 0;
      const res = closeCurrentMonthInState(state, {
        label: nextLabel,
        carryOver,
        carryOverAmount,
        now: new Date()
      });
      persist(false);
      closeModal();
      triggerHaptic('success');
      showToast(
        res.carryOverTx
          ? `تم قفل "${res.closedRecord.label}" وبدء "${res.activeMonthCycle.label}" برصيد مرحّل ${formatMoney(res.carryOverTx.amount)}`
          : `تم قفل "${res.closedRecord.label}" وبدء "${res.activeMonthCycle.label}" من الصفر`
      );
      render();
    });
  });
}

function openCategoryBudgetsModal() {
  openModal('حدود المصاريف الشهرية لكل فئة', `
    <p style="margin:0;font-size:0.79rem;color:var(--text-muted)">اترك القيمة 0 للفئات التي لا تحتاج حداً شهرياً.</p>
    <div style="display:flex;flex-direction:column;gap:9px">
      ${state.expenseCategories.map((c) => `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
          <span style="display:flex;align-items:center;gap:8px;font-size:0.84rem;font-weight:600">
            <i class="cb-dot" style="background:${c.color}"></i> ${esc(c.name)}
          </span>
          <input type="number" min="0" class="input num" style="width:120px;padding:6px 10px"
                 data-cbud="${esc(c.id)}" value="${esc(state.settings.categoryBudgets?.[c.id] || 0)}" />
        </div>
      `).join('')}
    </div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px">
      <button type="button" class="btn btn-outline btn-sm" id="cb-cancel">إلغاء</button>
      <button type="button" class="btn btn-primary btn-sm" id="cb-save">${icon('check')} حفظ الحدود</button>
    </div>
  `, (body, close) => {
    body.querySelector('#cb-cancel').addEventListener('click', close);
    body.querySelector('#cb-save').addEventListener('click', () => {
      const next = {};
      body.querySelectorAll('[data-cbud]').forEach((inp) => {
        const v = Math.max(0, Number(inp.value) || 0);
        if (v > 0) next[inp.dataset.cbud] = v;
      });
      state.settings.categoryBudgets = next;
      persist(false);
      close();
      showToast('تم حفظ حدود الفئات الشهرية');
      render();
    });
  });
}

/** Add Recurring Monthly Bill Modal */
function openAddRecurringModal() {
  openModal('إضافة التزام شهري متكرر', `
    <div class="field">
      <label for="r-desc">اسم الالتزام</label>
      <input type="text" id="r-desc" class="input" placeholder="مثال: قسط العربية أو جمعية أو نقابة" />
    </div>
    <div class="form-grid-2">
      <div class="field">
        <label for="r-amt">المبلغ (${esc(state.settings.currencySymbol)})</label>
        <input type="number" id="r-amt" class="input num" placeholder="0" />
      </div>
      <div class="field">
        <label for="r-day">يوم الاستحقاق (1–28)</label>
        <input type="number" id="r-day" class="input num" min="1" max="28" value="1" />
      </div>
    </div>
    <div class="form-grid-2">
      <div class="field">
        <label for="r-cat">الفئة</label>
        <select id="r-cat" class="select">
          ${state.expenseCategories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="r-pm">طريقة الدفع</label>
        <select id="r-pm" class="select">
          ${PAYMENT_METHODS.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}
        </select>
      </div>
    </div>
    <div style="display:flex;gap:8px;justify-content:flex-end">
      <button type="button" class="btn btn-outline btn-sm" id="r-no">إلغاء</button>
      <button type="button" class="btn btn-primary btn-sm" id="r-ok">${icon('check')} حفظ</button>
    </div>
  `, (body, close) => {
    body.querySelector('#r-no').addEventListener('click', close);
    body.querySelector('#r-ok').addEventListener('click', () => {
      const desc = body.querySelector('#r-desc').value.trim();
      const amt = Number(body.querySelector('#r-amt').value) || 0;
      if (!desc || amt <= 0) { showToast('أدخل الاسم والمبلغ'); return; }
      state.recurring.push({
        id: uid('rec'),
        description: desc,
        amount: amt,
        dayOfMonth: Math.min(28, Math.max(1, Number(body.querySelector('#r-day').value) || 1)),
        category: body.querySelector('#r-cat').value,
        paymentMethod: body.querySelector('#r-pm').value,
        type: 'expense'
      });
      persist(false);
      close();
      render();
      showToast('تم إضافة الالتزام الشهري');
    });
  });
}

// ============================================================================
// TAB 6: «عقل ميزان» — Hybrid Financial Analyst & Two-Way Chat (v1.7.0)
// ============================================================================
function formatChatText(str) {
  return esc(String(str || ''))
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');
}

function openAiSetupModal() {
  const s = state.settings;
  openModal('تفعيل عقل ميزان الهجين (Gemini Flash)', `
    <div style="font-size:0.79rem;line-height:1.65;color:var(--text-secondary);background:var(--surface-alt);padding:10px 12px;border-radius:12px;border:1px solid var(--border)">
      <strong>إزاي يعمل الوضع الهجين؟</strong><br>
      • <strong>بدون نت (أوفلاين):</strong> المحلل المحلي يجاوب على كل أرقامك وخططك فوراً.<br>
      • <strong>مع نت (Gemini Flash المجاني):</strong> يفتح لك نقاش مالي مفتوح باللهجة المصرية + قراءة أصعب الفواتير والرسائل، ومفتاحك بيتحفظ على موبايلك فقط.
    </div>
    <div style="font-size:0.76rem;line-height:1.6;background:var(--primary-soft);padding:10px 12px;border-radius:12px;color:var(--text)">
      <strong>✅ مفاتيح Google AI Studio الجديدة بتبدأ بـ <code dir="ltr">AQ.</code> وده طبيعي وشغّال 100%!</strong><br>
      1) افتح <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener" style="color:var(--primary-ink);font-weight:700;text-decoration:underline" dir="ltr">aistudio.google.com/apikey</a> واضغط أيقونة النسخ <strong>❐</strong> جنب المفتاح (يبدأ بـ <code dir="ltr">AQ.</code> أو <code dir="ltr">AIza</code>).<br>
      2) اضغط <strong>«لصق»</strong> تحت (ولو نسخت حتى أمر <code dir="ltr">cURL</code> بالكامل التطبيق هيستخرج المفتاح لوحده!).<br>
      3) اضغط <strong>«اختبار الاتصال»</strong> ثم <strong>«حفظ التفعيل»</strong>.
    </div>
    <div class="field">
      <label for="ais-prov">الوضع</label>
      <select id="ais-prov" class="select">
        <option value="gemini" ${s.aiProvider !== 'openai' && s.aiProvider !== 'local' ? 'selected' : ''}>هجين: أوفلاين + Google Gemini Flash (موصى به)</option>
        <option value="openai" ${s.aiProvider === 'openai' ? 'selected' : ''}>هجين: أوفلاين + OpenAI</option>
        <option value="local" ${s.aiProvider === 'local' ? 'selected' : ''}>أوفلاين محلي فقط (بدون إنترنت)</option>
      </select>
    </div>
    <div class="field">
      <label for="ais-key">مفتاح API (محفوظ على جهازك فقط)</label>
      <div style="display:flex;gap:6px;align-items:center">
        <input type="password" id="ais-key" class="input" dir="ltr" placeholder="AQ.Ab8... أو AIza..." value="${esc(s.aiApiKey)}" style="flex:1;min-width:0" />
        <button type="button" class="btn btn-outline btn-xs" id="ais-paste" title="لصق من الحافظة" style="flex-shrink:0">لصق</button>
        <button type="button" class="btn btn-outline btn-xs" id="ais-eye" title="إظهار / إخفاء" style="flex-shrink:0">👁️</button>
      </div>
    </div>
    <div class="field">
      <label for="ais-model">الموديل (اختياري — اتركه فارغاً للاختيار التلقائي لأحدث موديل متاح لحسابك)</label>
      <input type="text" id="ais-model" class="input" dir="ltr" placeholder="تلقائي (gemini-3.5-flash-lite / 3.8-flash)" value="${esc(s.aiModel || '')}" />
    </div>
    <div id="ais-status" style="font-size:0.76rem;min-height:18px;line-height:1.5;color:var(--text-secondary)"></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">
      <button type="button" class="btn btn-outline btn-sm" id="ais-test">اختبار الاتصال</button>
      <button type="button" class="btn btn-primary btn-sm" id="ais-save">${icon('check')} حفظ التفعيل</button>
    </div>
  `, (body, close) => {
    const provEl = body.querySelector('#ais-prov');
    const keyEl = body.querySelector('#ais-key');
    const modelEl = body.querySelector('#ais-model');
    const stEl = body.querySelector('#ais-status');
    const pasteBtn = body.querySelector('#ais-paste');
    const eyeBtn = body.querySelector('#ais-eye');

    const syncDisabled = () => {
      const isLoc = provEl.value === 'local';
      keyEl.disabled = isLoc;
      modelEl.disabled = isLoc;
      if (pasteBtn) pasteBtn.disabled = isLoc;
    };
    syncDisabled();
    provEl.addEventListener('change', syncDisabled);

    keyEl.addEventListener('change', () => {
      const c = cleanApiKey(keyEl.value);
      if (c && c !== keyEl.value) keyEl.value = c;
    });

    eyeBtn?.addEventListener('click', () => {
      keyEl.type = keyEl.type === 'password' ? 'text' : 'password';
    });

    pasteBtn?.addEventListener('click', async () => {
      try {
        const clip = await navigator.clipboard?.readText?.();
        const extracted = cleanApiKey(clip || '');
        if (extracted) {
          keyEl.value = extracted;
          stEl.style.color = 'var(--primary-ink)';
          stEl.textContent = `✓ تم لصق المفتاح (${extracted.slice(0, 6)}...) — اضغط «اختبار الاتصال».`;
        } else {
          stEl.style.color = 'var(--pending)';
          stEl.textContent = 'الحافظة فارغة — انسخ المفتاح من Google AI Studio أولاً ثم اضغط لصق.';
        }
      } catch {
        keyEl.focus();
        stEl.style.color = 'var(--text-secondary)';
        stEl.textContent = 'اضغط مطوّلاً داخل خانة المفتاح واختر «لصق» (Paste).';
      }
    });

    body.querySelector('#ais-test').addEventListener('click', async () => {
      const cleaned = cleanApiKey(keyEl.value);
      if (cleaned) keyEl.value = cleaned;
      stEl.style.color = 'var(--text-secondary)';
      stEl.textContent = 'جاري اختبار الاتصال بـ Google Gemini...';
      const res = await testAiConnection({
        aiProvider: provEl.value,
        aiApiKey: cleaned,
        aiModel: modelEl.value.trim()
      });
      stEl.style.color = res.ok ? 'var(--income)' : 'var(--expense)';
      stEl.textContent = res.ok
        ? `✓ شغّال بنجاح مع ${res.model} (${res.latencyMs}ms)! اضغط «حفظ التفعيل».`
        : `✕ ${res.error}`;
    });

    body.querySelector('#ais-save').addEventListener('click', () => {
      const cleaned = cleanApiKey(keyEl.value);
      if (cleaned) keyEl.value = cleaned;
      state.settings.aiProvider = provEl.value;
      state.settings.aiApiKey = cleaned;
      state.settings.aiModel = modelEl.value.trim();
      if (state.settings.aiProvider !== 'local' && !state.settings.aiApiKey) {
        stEl.style.color = 'var(--expense)';
        stEl.textContent = 'أدخل مفتاح API أولاً أو اختر «أوفلاين محلي فقط».';
        return;
      }
      persist(false);
      close();
      render();
      showToast(state.settings.aiProvider === 'local' ? 'تم التحويل للوضع الأوفلاين المحلي' : 'تم تفعيل الوضع الهجين بنجاح ✓');
    });
  });
}

function executeAssistantAction(msgId, actId) {
  const msg = (state.assistantMessages || []).find((m) => m.id === msgId);
  const act = msg?.actions?.find((a) => a.id === actId);
  if (!act || act.done) return;

  if (act.type === 'open_source') {
    ui.tab = 'ledger';
    ui.ledgerScope = 'month';
    ui.ledgerOffset = 0;
    ui.ledgerType = 'income';
    ui.ledgerCategory = 'all';
    ui.ledgerSearch = '';
    ui.ledgerSourceKey = act.sourceKey || '';
    ui.ledgerSourceLabel = act.sourceLabel || '';
    window.location.hash = 'ledger';
    render();
    return;
  }

  if (act.type === 'open_tab') {
    ui.tab = act.tab || 'analytics';
    if (act.tab === 'analytics') ui.analyticsSub = 'plan';
    window.location.hash = ui.tab;
    render();
    return;
  }

  if (act.type === 'add_tx' && Array.isArray(act.transactions) && act.transactions.length) {
    addTransactions(act.transactions, `تم تسجيل ${act.transactions.length === 1 ? act.transactions[0].description : `${act.transactions.length} عمليات`} من المحلل المالي ✓`);
    act.done = true;
    persist(false);
    render();
    return;
  }

  if (act.type === 'set_salary' && Number(act.amount) > 0) {
    state.monthlySalaries = Array.isArray(state.monthlySalaries) ? state.monthlySalaries : [];
    let target = state.monthlySalaries.find((s) => s.id === act.salaryId || /الجوي|air/i.test(s.source || ''));
    if (target) {
      target.amount = Number(act.amount);
    } else {
      state.monthlySalaries.push({
        id: act.salaryId || uid('sal'),
        source: act.source || 'عقد شهري ثابت',
        hospital: act.source || 'عقد شهري ثابت',
        amount: Number(act.amount),
        dayOfMonth: 15,
        paymentMethod: 'bank',
        matchKeywords: ['الجوي', 'air']
      });
    }
    act.done = true;
    persist(false);
    render();
    showToast(`تم حفظ مرتب ${act.source || 'العقد الشهري'} (${formatMoney(act.amount)}) ✓`);
    return;
  }

  if (act.type === 'set_budget' && act.categoryId && Number(act.amount) > 0) {
    state.settings.categoryBudgets = {
      ...(state.settings.categoryBudgets || {}),
      [act.categoryId]: Number(act.amount)
    };
    act.done = true;
    persist(false);
    render();
    showToast(`تم تحديد سقف «${act.categoryName || act.categoryId}» عند ${formatMoney(act.amount)} ✓`);
    return;
  }

  if (act.type === 'add_installment' && Number(act.monthlyAmount) > 0) {
    state.creditInstallments = Array.isArray(state.creditInstallments) ? state.creditInstallments : [];
    const tenor = Number(act.tenorMonths) || 0;
    const newInst = computeInstallmentSchedule({
      id: uid('inst'),
      name: act.name || 'قسط كريديت شهري',
      monthlyAmount: Number(act.monthlyAmount),
      tenorMonths: tenor,
      totalAmount: tenor > 0 ? Math.round(Number(act.monthlyAmount) * tenor * 100) / 100 : 0,
      startDate: act.startDate || '',
      cardLast4: act.cardLast4 || '',
      dueDay: Number(act.dueDay) || 25,
      remainingMonths: tenor > 0 ? tenor : null,
      paidMonths: [],
      paymentMethod: 'bank'
    }, new Date());
    state.creditInstallments.push(newInst);
    act.done = true;
    persist(false);
    render();
    showToast(`تم إضافة القسط الشهري (${formatMoney(act.monthlyAmount)}) ✓`);
    return;
  }

  if (act.type === 'mark_installment_paid' && act.installmentId) {
    const it = (state.creditInstallments || []).find((x) => x.id === act.installmentId);
    if (it) {
      const ym = new Date().toISOString().slice(0, 7);
      it.paidMonths = Array.isArray(it.paidMonths) ? it.paidMonths : [];
      if (!it.paidMonths.includes(ym)) it.paidMonths.push(ym);
    }
    act.done = true;
    triggerHaptic('medium');
    persist(false);
    render();
    showToast(`تم تسجيل سداد قسط «${act.name || ''}» للشهر ده ✓`);
    return;
  }

  if (act.type === 'delete_installment' && act.installmentId) {
    state.creditInstallments = (state.creditInstallments || []).filter((x) => x.id !== act.installmentId);
    act.done = true;
    triggerHaptic('medium');
    persist(false);
    render();
    showToast(`تم حذف قسط «${act.name || ''}» ✓`);
    return;
  }

  if (act.type === 'add_recurring' && Number(act.amount) > 0 && act.description) {
    state.recurring = Array.isArray(state.recurring) ? state.recurring : [];
    state.recurring.push({
      id: uid('rec'),
      type: 'expense',
      description: act.description,
      amount: Number(act.amount),
      category: act.category || 'installments',
      subCategory: detectSubCategory(act.category || 'installments', act.description),
      paymentMethod: 'bank',
      dayOfMonth: Number(act.dayOfMonth) || 1,
      active: true
    });
    act.done = true;
    triggerHaptic('medium');
    persist(false);
    render();
    showToast(`تم إضافة التزام شهري «${act.description}» (${formatMoney(act.amount)}) ✓`);
    return;
  }

  if (act.type === 'recategorize' && act.toCategoryId) {
    const toCat = (state.expenseCategories || []).find((c) => c.id === act.toCategoryId);
    const ids = new Set(act.txIds || []);
    let n = 0;
    for (const t of state.transactions) {
      if (!t || t.type !== 'expense' || !ids.has(t.id) || t.category === act.toCategoryId) continue;
      t.category = act.toCategoryId;
      t.sheetCategory = toCat?.name || t.sheetCategory;
      t.subCategory = detectSubCategory(act.toCategoryId, t.description) || t.subCategory;
      if (t.allocBucket !== 'pro' || act.toCategoryId !== 'work') t.allocBucket = toCat?.defaultBucket || defaultBucketForCategory(act.toCategoryId, t.description);
      n++;
    }
    const kw = normalizeArabic(act.term || '');
    if (kw && kw.length >= 3) {
      state.learnedKeywords = state.learnedKeywords || {};
      state.learnedKeywords[kw] = { category: act.toCategoryId, type: 'expense' };
    }
    act.done = true;
    triggerHaptic('medium');
    persist(false);
    render();
    showToast(`✓ تم نقل ${formatNum(n)} عملية إلى «${act.toCategoryName || act.toCategoryId}»`);
    return;
  }

  if (act.type === 'rename_category' && act.categoryId && act.newName) {
    const cat = (state.expenseCategories || []).find((c) => c.id === act.categoryId);
    if (cat) {
      cat.name = act.newName;
      for (const t of state.transactions) if (t && t.category === cat.id) t.sheetCategory = act.newName;
    }
    act.done = true;
    persist(false);
    render();
    showToast(`✓ تم تغيير اسم البند إلى «${act.newName}»`);
    return;
  }

  if (act.type === 'create_category' && act.name) {
    state.expenseCategories = state.expenseCategories || [];
    if (!state.expenseCategories.some((c) => c.name === act.name)) {
      const palette = ['#B45309', '#7C3AED', '#0891B2', '#BE185D', '#4D7C0F', '#9333EA'];
      state.expenseCategories.push({
        id: uid('cat'),
        name: act.name,
        type: 'expense',
        color: palette[state.expenseCategories.length % palette.length],
        icon: 'cat_grocery',
        fixed: false,
        defaultBucket: 'needs',
        subCategories: [act.name],
        keywords: [act.name]
      });
    }
    act.done = true;
    persist(false);
    render();
    showToast(`✓ تم إنشاء بند «${act.name}»`);
    return;
  }

  if (act.type === 'import_installments' && Array.isArray(act.items) && act.items.length) {
    const merged = mergeInstallmentsList(state.creditInstallments, act.items, { replaceCard: Boolean(act.replaceCard) });
    state.creditInstallments = merged.list;
    act.done = true;
    triggerHaptic('medium');
    persist(false);
    render();
    const portNow = summarizeInstallmentsPortfolio(state.creditInstallments, new Date());
    showToast(`✓ تم حفظ ${formatNum(merged.added + merged.updated)} أقساط كريديت (إجمالي ${formatMoney(portNow.monthlyTotal)}/شهر)`);
  }
}

async function sendAssistantMessage(rawText, attachmentOverride = null) {
  const att = attachmentOverride || ui.chatAttachment || null;
  const typed = String(rawText ?? ui.chatInput ?? '').trim();
  const txt = typed || (att ? (att.forceEpp ? 'اقرأ وحلّل شيت أقساط الكريديت المرفق وأضفه لخطتي' : `اقرأ وحلّل الملف المرفق (${att.name || 'صورة'})`) : '');
  if ((!txt && !att) || ui.chatBusy) return;

  if (!Array.isArray(state.assistantMessages)) state.assistantMessages = [];
  if (!state.assistantMessages.length) {
    state.assistantMessages.push(buildProactiveBrief(state));
  }

  const historyBefore = [...state.assistantMessages];
  state.assistantMessages.push({
    id: uid('msg'),
    role: 'user',
    timestamp: new Date().toISOString(),
    text: txt,
    ...(att ? {
      attachmentMeta: {
        name: att.name || 'ملف مرفق',
        kind: att.kind || 'image',
        thumbDataUrl: att.thumbDataUrl || ''
      }
    } : {})
  });
  ui.chatInput = '';
  ui.chatAttachment = null;
  ui.chatBusy = true;
  persist(false);
  render();
  requestAnimationFrame(() => {
    document.querySelector('#chat-thread .chat-msg:last-child')?.scrollIntoView({ block: 'end', behavior: 'instant' });
  });

  try {
    const reply = await askHybridAssistant(txt, state, historyBefore, { attachment: att });
    state.assistantMessages.push(reply);
    if (state.assistantMessages.length > 40) {
      state.assistantMessages = state.assistantMessages.slice(-40);
    }
  } catch (err) {
    state.assistantMessages.push({
      id: uid('msg'),
      role: 'assistant',
      source: 'local',
      timestamp: new Date().toISOString(),
      text: `حصل خطأ بسيط أثناء التحليل (${err?.message || 'غير معروف'}). جرّب تسألني تاني!`,
      metrics: [],
      followUpQuestion: '',
      quickReplies: ['حلل مصاريفي بالكامل', 'باقي معايا كام؟'],
      actions: []
    });
  } finally {
    ui.chatBusy = false;
    persist(false);
    render();
    requestAnimationFrame(() => {
      document.querySelector('#chat-thread .chat-msg:last-child')?.scrollIntoView({ block: 'end', behavior: 'instant' });
    });
  }
}

async function toggleChatVoiceInput() {
  const nativeSpeech = window.Capacitor?.Plugins?.NativeSpeech;
  if (nativeSpeech && typeof nativeSpeech.listen === 'function') {
    triggerHaptic('light');
    try {
      const res = await nativeSpeech.listen({
        language: 'ar-EG',
        prompt: 'اسأل عقل ميزان بصوتك...'
      });
      const transcript = String(res?.text || '').trim();
      if (transcript) {
        ui.chatInput = transcript;
        const inp = document.getElementById('ai-chat-input');
        if (inp) inp.value = ui.chatInput;
        sendAssistantMessage(ui.chatInput);
      }
    } catch (err) {
      const msg = String(err?.message || err || '');
      if (msg.includes('PERMISSION_DENIED')) {
        showToast('يرجى السماح بإذن الميكروفون من إعدادات التطبيق');
      } else {
        showToast('تعذر التقاط الصوت — حاول مرة أخرى');
      }
    }
    return;
  }

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    showToast('التسجيل الصوتي غير مدعوم على هذا المتصفح — استخدم مايك لوحة المفاتيح');
    return;
  }
  const rec = new SR();
  rec.lang = 'ar-EG';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  showToast('🎙️ تكلّم الآن وسأسمع سؤالك...');
  rec.onresult = (e) => {
    const transcript = e.results?.[0]?.[0]?.transcript || '';
    if (transcript.trim()) {
      ui.chatInput = transcript.trim();
      const inp = document.getElementById('ai-chat-input');
      if (inp) inp.value = ui.chatInput;
      sendAssistantMessage(ui.chatInput);
    }
  };
  rec.onerror = () => showToast('لم ألتقط الصوت — حاول مرة أخرى');
  rec.start();
}

function renderAssistantView(root) {
  if (!Array.isArray(state.assistantMessages)) state.assistantMessages = [];
  if (!state.assistantMessages.length) {
    state.assistantMessages.push(buildProactiveBrief(state));
    persist(false);
  }

  const hasCloud = state.settings.aiProvider !== 'local' && Boolean((state.settings.aiApiKey || '').trim());
  const provName = state.settings.aiProvider === 'openai' ? 'OpenAI' : 'Gemini Flash';
  const msgs = state.assistantMessages;
  const lastBotIdx = (() => {
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i]?.role === 'assistant') return i;
    }
    return -1;
  })();

  root.innerHTML = `
    <div class="chat-shell" id="assistant-view">
      <div class="chat-status-bar">
        <div class="chat-mode-pill">
          <span class="ai-dot ${hasCloud ? 'cloud' : ''}"></span>
          <span>${hasCloud ? `الوضع الهجين: أوفلاين + ${provName}` : 'الوضع المحلي الأوفلاين (فوري ومجاني)'}</span>
        </div>
        <div class="chat-status-actions">
          <button type="button" class="btn btn-soft btn-xs" id="btn-chat-ai-setup">${hasCloud ? '⚙️ إعدادات AI' : '✨ تفعيل Gemini'}</button>
          <button type="button" class="btn btn-outline btn-xs" id="btn-chat-reset" title="بدء فحص مالي جديد">🔄 جلسة جديدة</button>
        </div>
      </div>

      <div class="chat-thread" id="chat-thread">
        ${msgs.map((m, idx) => {
          if (m.role === 'user') {
            const am = m.attachmentMeta;
            return `
              <div class="chat-msg user">
                <div class="chat-bubble">
                  ${am ? `
                    <div class="chat-msg-attach">
                      ${am.thumbDataUrl
                        ? `<img src="${am.thumbDataUrl}" alt="" class="chat-msg-thumb" />`
                        : `<span style="font-weight:800">${am.kind === 'pdf' ? '📄 PDF' : '📊 CSV'}</span>`}
                      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(am.name || 'ملف مرفق')}</span>
                    </div>
                  ` : ''}
                  ${formatChatText(m.text)}
                </div>
              </div>
            `;
          }
          const isCloudMsg = m.source === 'gemini' || m.source === 'openai';
          const srcLabel = isCloudMsg
            ? `✨ ${m.model || (m.source === 'gemini' ? 'Gemini Flash' : 'OpenAI')}`
            : '⚡ أوفلاين فوري';
          const showQR = idx === lastBotIdx && !ui.chatBusy && Array.isArray(m.quickReplies) && m.quickReplies.length > 0;
          return `
            <div class="chat-msg assistant" data-msg-id="${esc(m.id)}">
              <div class="chat-bubble">
                <div class="chat-bot-meta">
                  <span class="chat-bot-name">${icon('brain')} عقل ميزان</span>
                  <span class="chat-source-tag ${isCloudMsg ? 'cloud' : ''}">${esc(srcLabel)}</span>
                </div>
                <div class="chat-body-text">${formatChatText(m.text)}</div>
                ${Array.isArray(m.metrics) && m.metrics.length ? `
                  <div class="chat-metrics">
                    ${m.metrics.map((mt) => `
                      <span class="chat-metric ${esc(mt.tone || 'info')}">
                        <span>${esc(mt.label)}:</span>
                        <strong class="num">${esc(mt.value)}</strong>
                      </span>
                    `).join('')}
                  </div>
                ` : ''}
                ${m.followUpQuestion ? `
                  <div class="chat-followup">
                    <strong>💬 سؤالي لك:</strong> ${formatChatText(m.followUpQuestion)}
                  </div>
                ` : ''}
                ${m.fallbackNotice ? `<div class="chat-fallback-note">${esc(m.fallbackNotice)}</div>` : ''}
                ${Array.isArray(m.actions) && m.actions.length ? `
                  <div class="chat-actions">
                    ${m.actions.map((a) => {
                      const isNav = a.type === 'open_source' || a.type === 'open_tab' || a.replaceCard;
                      return `
                        <button type="button"
                                class="chat-act-btn ${a.done ? 'done' : (isNav ? 'secondary' : '')}"
                                data-chat-act="${esc(m.id)}:${esc(a.id)}"
                                ${a.done ? 'disabled' : ''}>
                          ${a.done ? '✓ تم التنفيذ' : esc(a.label)}
                        </button>
                      `;
                    }).join('')}
                  </div>
                ` : ''}
              </div>
              ${showQR ? `
                <div class="chat-quick-replies">
                  ${m.quickReplies.map((qr) => `
                    <button type="button" class="chat-qr-btn" data-chat-qr="${esc(qr)}">${esc(qr)}</button>
                  `).join('')}
                </div>
              ` : ''}
            </div>
          `;
        }).join('')}

        ${ui.chatBusy ? `
          <div class="chat-msg assistant">
            <div class="chat-bubble">
              <div class="chat-typing">
                <span>عقل ميزان يقرأ ويحلّل بياناتك</span>
                <span class="typing-dots"><span></span><span></span><span></span></span>
              </div>
            </div>
          </div>
        ` : ''}
      </div>
    </div>

    <div class="chat-composer-dock">
      <div class="chat-composer-inner">
        <input type="file" id="ai-chat-file" accept="image/*,.pdf,.csv,.tsv,.txt" multiple style="display:none" />
        <input type="file" id="ai-chat-epp-file" accept="image/*,.pdf,.csv,.tsv,.txt" multiple style="display:none" />
        ${ui.chatAttachment ? `
          <div class="chat-attach-preview" id="chat-attach-preview">
            ${ui.chatAttachment.thumbDataUrl
              ? `<img src="${ui.chatAttachment.thumbDataUrl}" alt="" class="chat-attach-thumb" />`
              : `<div class="chat-attach-badge">${ui.chatAttachment.kind === 'pdf' ? 'PDF' : 'CSV'}</div>`}
            <div class="chat-attach-meta">
              <strong>${esc(ui.chatAttachment.name)}</strong>
              <span>جاهز للإرسال — اكتب ملاحظة أو اضغط إرسال فوراً</span>
            </div>
            <button type="button" class="icon-btn" id="ai-chat-attach-rm" aria-label="إزالة المرفق" style="width:28px;height:28px">${icon('x')}</button>
          </div>
        ` : ''}
        <div class="chat-starters">
          <button type="button" class="chat-starter-chip epp-cta" id="ai-chat-epp-btn">💳 إرسال شيت الأقساط</button>
          <button type="button" class="chat-starter-chip" data-chat-qr="ملخص أقساط الكريديت">📅 جدول الأقساط</button>
          <button type="button" class="chat-starter-chip" data-chat-qr="ملخص البنود">🗂 تعديل البنود</button>
          <button type="button" class="chat-starter-chip" data-chat-qr="حلل مصاريفي بالكامل">🔍 فحص مالي</button>
          <button type="button" class="chat-starter-chip" data-chat-qr="باقي معايا كام؟">💰 المتاح</button>
          <button type="button" class="chat-starter-chip" data-chat-qr="قارن الدليفري بمصاريف الشغل">🍔 دليفري vs شغل</button>
          <button type="button" class="chat-starter-chip" data-chat-qr="ملخص مصادر الدخل">💼 مصادر الدخل</button>
          <button type="button" class="chat-starter-chip" data-chat-qr="أقدر أشتري بـ 3000؟">🛒 أقدر أشتري؟</button>
          <button type="button" class="chat-starter-chip" data-chat-qr="خطة التحويش">📈 التحويش</button>
        </div>
        <div class="chat-input-row">
          <button type="button" class="icon-btn" id="ai-chat-attach" title="إرفاق صورة شيت أقساط أو PDF أو فاتورة" aria-label="إرفاق صورة أو ملف" style="flex-shrink:0" ${ui.chatBusy ? 'disabled' : ''}>
            ${icon('paperclip')}
          </button>
          <button type="button" class="icon-btn" id="ai-chat-mic" title="تحدث بصوتك" aria-label="تسجيل صوتي" style="flex-shrink:0">
            ${icon('mic')}
          </button>
          <input type="text" id="ai-chat-input" class="chat-input" value="${esc(ui.chatInput)}"
                 placeholder="اسأل المحلل أو أرفق شيت الأقساط (صورة/PDF)..." autocomplete="on" autocorrect="on" autocapitalize="sentences" spellcheck="true" ${ui.chatBusy ? 'disabled' : ''} />
          <button type="button" class="chat-send-btn" id="ai-chat-send" aria-label="إرسال" ${ui.chatBusy ? 'disabled' : ''}>
            ${icon('send')}
          </button>
        </div>
      </div>
    </div>
  `;

  document.getElementById('btn-chat-ai-setup')?.addEventListener('click', openAiSetupModal);
  document.getElementById('btn-chat-reset')?.addEventListener('click', () => {
    state.assistantMessages = [buildProactiveBrief(state)];
    ui.chatAttachment = null;
    persist(false);
    render();
    showToast('بدأنا فحص مالي جديد على أحدث أرقامك ✓');
  });

  root.querySelectorAll('[data-chat-qr]').forEach((b) => {
    b.addEventListener('click', () => {
      const q = b.dataset.chatQr;
      if (q) sendAssistantMessage(q);
    });
  });

  root.querySelectorAll('[data-chat-act]').forEach((b) => {
    b.addEventListener('click', () => {
      const [mId, aId] = String(b.dataset.chatAct || '').split(':');
      if (mId && aId) executeAssistantAction(mId, aId);
    });
  });

  // 1-tap EPP sheet upload (auto-sends immediately on file pick!)
  const eppFileInput = document.getElementById('ai-chat-epp-file');
  document.getElementById('ai-chat-epp-btn')?.addEventListener('click', () => {
    if (ui.chatBusy) return;
    eppFileInput?.click();
  });
  eppFileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const att = await prepareAttachmentFile(file, { forceEpp: true });
      if (att) await sendAssistantMessage(ui.chatInput.trim() || 'اقرأ وحلّل شيت أقساط الكريديت المرفق وأضفه لخطتي', att);
    } catch (err) {
      showToast(`تعذّر تجهيز الملف: ${err?.message || 'خطأ'}`);
    }
  });

  // General attachment button (shows preview chip so user can add optional text or tap send!)
  const chatFileInput = document.getElementById('ai-chat-file');
  document.getElementById('ai-chat-attach')?.addEventListener('click', () => {
    if (ui.chatBusy) return;
    chatFileInput?.click();
  });
  chatFileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const att = await prepareAttachmentFile(file, { forceEpp: false });
      if (att) {
        ui.chatAttachment = att;
        render();
      }
    } catch (err) {
      showToast(`تعذّر تجهيز الملف: ${err?.message || 'خطأ'}`);
    }
  });
  document.getElementById('ai-chat-attach-rm')?.addEventListener('click', () => {
    ui.chatAttachment = null;
    render();
  });

  const inp = document.getElementById('ai-chat-input');
  inp?.addEventListener('input', () => { ui.chatInput = inp.value; });
  inp?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendAssistantMessage(inp.value);
    }
  });
  document.getElementById('ai-chat-send')?.addEventListener('click', () => {
    sendAssistantMessage(inp?.value || ui.chatInput);
  });
  document.getElementById('ai-chat-mic')?.addEventListener('click', toggleChatVoiceInput);
}

// ============================================================================
// Master Render & Initialization
// ============================================================================
function render() {
  renderChrome();
  const main = document.getElementById('app-main');
  if (!main) return;
  if (ui.tab === 'home') renderHomeView(main);
  else if (ui.tab === 'ledger') renderLedgerView(main);
  else if (ui.tab === 'installments') renderInstallmentsView(main);
  else if (ui.tab === 'analytics') renderAnalyticsView(main);
  else if (ui.tab === 'income') renderIncomeView(main);
  else if (ui.tab === 'settings') renderSettingsView(main);
  else if (ui.tab === 'assistant') renderAssistantView(main);
}

async function init() {
  state = await loadState();
  applyTheme();

  // Support deep link / PWA shortcut hash
  const hashTab = window.location.hash.replace('#', '');
  if (['home', 'ledger', 'installments', 'analytics', 'income', 'settings', 'assistant'].includes(hashTab)) {
    ui.tab = hashTab;
  }

  // System dark-mode listener for 'auto' theme
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (state.settings.theme === 'auto') {
      applyTheme();
      renderChrome();
    }
  });

  // Escape closes open modal
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ui.modal) closeModal();
  });

  // Android hardware back button handling (Capacitor)
  try {
    const CapApp = window.Capacitor?.Plugins?.App;
    CapApp?.addListener?.('backButton', ({ canGoBack }) => {
      if (ui.modal) {
        closeModal();
      } else if (ui.tab !== 'home') {
        ui.tab = 'home';
        render();
      } else if (!canGoBack) {
        CapApp.exitApp();
      }
    });
    CapApp?.addListener?.('appStateChange', ({ isActive }) => {
      if (isActive) syncNativeBankAlerts({ rerender: true });
    });
  } catch { /* web mode */ }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') syncNativeBankAlerts({ rerender: true });
  });

  // PWA beforeinstallprompt (Chrome Android / Desktop)
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    ui.deferredInstallPrompt = e;
    ui.showInstallBanner = true;
    if (ui.tab === 'home') render();
  });

  // Register Service Worker for offline PWA (skip inside native Capacitor WebView)
  const isNative = Boolean(window.Capacitor?.isNativePlatform?.());
  if (!isNative && 'serviceWorker' in navigator && /^https?:$/.test(window.location.protocol)) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  render();
  syncNativeBankAlerts({ rerender: true });
}

// Keep unused helper reference explicit if needed by future extensions
void getAnesName;

init();
