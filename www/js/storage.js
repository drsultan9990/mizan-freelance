/**
 * Reliable offline storage layer: IndexedDB primary + localStorage mirror
 * plus Capacitor native Android file export / share / haptics helpers.
 */

import {
  DEFAULT_EXPENSE_CATEGORIES,
  DEFAULT_INCOME_CATEGORIES,
  DEFAULT_SETTINGS,
  DEFAULT_RECURRING,
  DEFAULT_SAVINGS_GOALS,
  DEFAULT_MONTHLY_SALARIES,
  DEFAULT_CREDIT_INSTALLMENTS,
  SHEET_CATEGORY_NAME_TO_ID,
  SHEET_CATEGORY_ID_TO_NAME,
  WORK_CONTEXT_RE,
  HOME_CONTEXT_RE,
  DELIVERY_CUE_RE,
  AMBIGUOUS_LEARN_WORDS,
  defaultBucketForCategory,
  detectSubCategory,
  buildDemoTransactions
} from './data.js';
import { USER_SEED_TRANSACTIONS, USER_HOSPITALS } from './user-seed.js';

const LS_KEY = 'mizan_freelance_v1';
const LEGACY_LS_KEY = 'mizan_freelance_legacy';
const DB_NAME = 'MizanFreelanceDB';
const DB_VERSION = 1;
const STORE_NAME = 'kv';

function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet(key) {
  const db = await openDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet(key, value) {
  const db = await openDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export function createUserSheetState() {
  return {
    version: 2,
    migrations: { healthSplitV1: true, workFoodSplitV1: true, homeDeliveryLeisureV1: true, sheetCategoriesV1: true, fuelBucketV1: true, cleanAmbiguousLearnedV1: true, separateSafaV1: true },
    transactions: structuredClone(USER_SEED_TRANSACTIONS),
    expenseCategories: structuredClone(DEFAULT_EXPENSE_CATEGORIES),
    incomeCategories: structuredClone(DEFAULT_INCOME_CATEGORIES),
    recurring: structuredClone(DEFAULT_RECURRING),
    monthlySalaries: structuredClone(DEFAULT_MONTHLY_SALARIES),
    creditInstallments: structuredClone(DEFAULT_CREDIT_INSTALLMENTS),
    savingsGoals: structuredClone(DEFAULT_SAVINGS_GOALS),
    learnedKeywords: {},
    hospitals: [...USER_HOSPITALS],
    assistantMessages: [],
    closedMonths: [],
    deletedIds: [],
    settings: { ...structuredClone(DEFAULT_SETTINGS), isDemoData: false }
  };
}

export function createInitialState(withDemo = false) {
  if (!withDemo) {
    return {
      version: 2,
      migrations: { healthSplitV1: true, workFoodSplitV1: true, homeDeliveryLeisureV1: true, sheetCategoriesV1: true, fuelBucketV1: true, cleanAmbiguousLearnedV1: true, separateSafaV1: true },
      transactions: [],
      expenseCategories: structuredClone(DEFAULT_EXPENSE_CATEGORIES),
      incomeCategories: structuredClone(DEFAULT_INCOME_CATEGORIES),
      recurring: structuredClone(DEFAULT_RECURRING),
      monthlySalaries: structuredClone(DEFAULT_MONTHLY_SALARIES),
      creditInstallments: structuredClone(DEFAULT_CREDIT_INSTALLMENTS),
      savingsGoals: structuredClone(DEFAULT_SAVINGS_GOALS).filter((g) => g.kind !== 'debt'),
      learnedKeywords: {},
      hospitals: [...USER_HOSPITALS],
      assistantMessages: [],
      closedMonths: [],
      deletedIds: [],
      settings: { ...structuredClone(DEFAULT_SETTINGS), isDemoData: false }
    };
  }
  return {
    version: 2,
    migrations: { healthSplitV1: true, workFoodSplitV1: true, homeDeliveryLeisureV1: true, sheetCategoriesV1: true, fuelBucketV1: true, cleanAmbiguousLearnedV1: true, separateSafaV1: true },
    transactions: buildDemoTransactions(new Date()),
    expenseCategories: structuredClone(DEFAULT_EXPENSE_CATEGORIES),
    incomeCategories: structuredClone(DEFAULT_INCOME_CATEGORIES),
    recurring: structuredClone(DEFAULT_RECURRING),
    monthlySalaries: structuredClone(DEFAULT_MONTHLY_SALARIES),
    creditInstallments: structuredClone(DEFAULT_CREDIT_INSTALLMENTS),
    savingsGoals: structuredClone(DEFAULT_SAVINGS_GOALS).filter((g) => g.kind !== 'debt'),
    learnedKeywords: {},
    hospitals: [...USER_HOSPITALS],
    assistantMessages: [],
    deletedIds: [],
    settings: { ...structuredClone(DEFAULT_SETTINGS), isDemoData: true }
  };
}

const LEGACY_BUILTIN_IDS = new Set([
  'food', 'work_food', 'coffee', 'grocery', 'transport', 'bills',
  'housing', 'family', 'work', 'health', 'shopping', 'leisure',
  'charity', 'other', 'home_delivery', 'basics', 'fuel', 'car_maint', 'installments'
]);

function mapLegacyTxToSheet(t) {
  const desc = String(t.description || '');
  // 1) If transaction carries exact original sheetCategory, trust it 100%!
  if (t.sheetCategory && SHEET_CATEGORY_NAME_TO_ID[t.sheetCategory]) {
    const cid = SHEET_CATEGORY_NAME_TO_ID[t.sheetCategory];
    return {
      category: cid,
      sheetCategory: t.sheetCategory,
      subCategory: t.subCategory || detectSubCategory(cid, desc),
      allocBucket: cid === 'home_delivery' ? 'leisure' : defaultBucketForCategory(cid, desc)
    };
  }
  const c = t.category;
  if (SHEET_CATEGORY_ID_TO_NAME[c]) {
    return {
      category: c,
      sheetCategory: SHEET_CATEGORY_ID_TO_NAME[c],
      subCategory: t.subCategory || detectSubCategory(c, desc),
      allocBucket: c === 'home_delivery' ? 'leisure' : (t.allocBucket || defaultBucketForCategory(c, desc))
    };
  }
  // 2) Map legacy app category IDs to exact Google Sheet categories
  let cid = 'basics';
  let sub = t.subCategory || '';
  if (c === 'work_food') {
    cid = 'work';
    sub = sub || (/فطار|فطور|[أإا]فطار|breakfast/i.test(desc) ? 'وجبات وإفطار عمل' : 'وجبات وطعام عمل');
  } else if (c === 'food') {
    const isWork = t.allocBucket === 'pro' || (WORK_CONTEXT_RE.test(desc) && !HOME_CONTEXT_RE.test(desc));
    if (isWork) {
      cid = 'work';
      sub = sub || (/فطار|فطور|[أإا]فطار|breakfast/i.test(desc) ? 'وجبات وإفطار عمل' : 'وجبات وطعام عمل');
    } else {
      cid = 'home_delivery';
      sub = sub || detectSubCategory('home_delivery', desc);
    }
  } else if (c === 'coffee') {
    if (t.allocBucket === 'leisure' && HOME_CONTEXT_RE.test(desc)) {
      cid = 'leisure';
      sub = sub || 'عزومات وضيافة عائلية';
    } else {
      cid = 'work';
      sub = sub || (/فطار|فطور|[أإا]فطار/i.test(desc) ? 'وجبات وإفطار عمل' : 'مشروبات وضيافة عمل');
    }
  } else if (c === 'transport') {
    if (/بنزين|تفويل|فولت|سولار|تشيل\s*اوت|chillout|fuel|gas/i.test(desc)) {
      cid = 'fuel';
      sub = 'بنزين سيارة';
    } else if (/غسيل|غسلت|صيان|زيت|كاوتش|ميكانيك|بطاري|مرور|رخص|تلميع|car\s*wash|maintenance/i.test(desc)) {
      cid = 'car_maint';
      sub = 'صيانة ونظافة السيارة';
    } else {
      cid = 'work';
      sub = 'مواقف وتنقلات';
    }
  } else if (c === 'housing') {
    cid = 'installments';
    sub = sub || 'أقساط والتزامات شهرية';
  } else if (c === 'family') {
    if (t.allocBucket === 'leisure' || /عزوم|تحويل\s*لحظي\s*لل[أا]خت|مجام|هدي[ةه]|ماما|بابا|[أا]خت[يى]/i.test(desc)) {
      cid = 'leisure';
      sub = sub || (/عزوم|ضياف/i.test(desc) ? 'عزومات وضيافة عائلية' : 'تحويلات ومجاملات عائلية');
    } else {
      cid = 'basics';
      sub = sub || detectSubCategory('basics', desc);
    }
  } else if (c === 'grocery') {
    cid = 'basics';
    sub = sub || 'بقالة وطعام البيت';
  } else if (c === 'health') {
    cid = 'health';
    sub = sub || detectSubCategory('health', desc);
  } else if (c === 'bills') {
    cid = 'basics';
    sub = sub || 'فواتير واتصالات';
  } else if (c === 'shopping') {
    cid = 'basics';
    sub = sub || 'عناية شخصية وحلاقة';
  } else if (c === 'other') {
    cid = (t.allocBucket === 'pro' || (WORK_CONTEXT_RE.test(desc) && !HOME_CONTEXT_RE.test(desc))) ? 'work'
      : (DELIVERY_CUE_RE.test(desc) ? 'home_delivery' : 'basics');
    sub = sub || detectSubCategory(cid, desc);
  } else {
    // Preserve any user-created custom category untouched
    return null;
  }
  return {
    category: cid,
    sheetCategory: SHEET_CATEGORY_ID_TO_NAME[cid],
    subCategory: sub || detectSubCategory(cid, desc),
    allocBucket: defaultBucketForCategory(cid, desc)
  };
}

export function migrateWorkFoodSplit(expCats, txs, migrations = {}) {
  const nextMigs = { ...(migrations || {}) };
  let cats = Array.isArray(expCats) ? [...expCats] : structuredClone(DEFAULT_EXPENSE_CATEGORIES);
  let migratedCount = 0;

  if (!nextMigs.sheetCategoriesV1) {
    // Preserve any custom user-created categories outside legacy built-ins
    const customUserCats = cats.filter((c) => c && c.id && !LEGACY_BUILTIN_IDS.has(c.id));
    cats = [...structuredClone(DEFAULT_EXPENSE_CATEGORIES), ...customUserCats];

    for (const t of txs) {
      if (!t || t.type !== 'expense') continue;
      const mapped = mapLegacyTxToSheet(t);
      if (!mapped) continue;
      const changed = t.category !== mapped.category || t.allocBucket !== mapped.allocBucket || !t.subCategory || t.sheetCategory !== mapped.sheetCategory;
      t.category = mapped.category;
      t.sheetCategory = mapped.sheetCategory;
      t.subCategory = mapped.subCategory;
      t.allocBucket = mapped.allocBucket;
      if (changed) migratedCount++;
    }
    nextMigs.workFoodSplitV1 = true;
    nextMigs.homeDeliveryLeisureV1 = true;
    nextMigs.sheetCategoriesV1 = true;
  } else {
    // Ensure all 8 exact sheet categories remain present & named cleanly
    for (const defCat of DEFAULT_EXPENSE_CATEGORIES) {
      if (!cats.some((c) => c.id === defCat.id)) {
        cats.push(structuredClone(defCat));
      }
    }
  }

  // Idempotent v1.6.3 migration: separate «بنزين» (fuel) into its own standalone bucket ('fuel')
  if (!nextMigs.fuelBucketV1) {
    const fCat = cats.find((c) => c.id === 'fuel');
    if (fCat) {
      fCat.defaultBucket = 'fuel';
      if (fCat.color === '#2B6CB0') fCat.color = '#0284C7';
    }
    for (const t of txs) {
      if (t && t.type === 'expense' && t.category === 'fuel' && t.allocBucket !== 'fuel') {
        t.allocBucket = 'fuel';
        migratedCount++;
      }
    }
    nextMigs.fuelBucketV1 = true;
  }

  // Idempotent v1.9.0 migration: standalone «صحة وعلاج» (health) category split out of «أساسيات ومعيشة»
  if (!nextMigs.healthSplitV1) {
    if (!cats.some((c) => c.id === 'health')) {
      const defHealth = DEFAULT_EXPENSE_CATEGORIES.find((c) => c.id === 'health');
      const bi = cats.findIndex((c) => c.id === 'basics');
      if (defHealth) cats.splice(bi >= 0 ? bi + 1 : cats.length, 0, structuredClone(defHealth));
    }
    const basicsCat = cats.find((c) => c.id === 'basics');
    if (basicsCat) {
      const defBasics = DEFAULT_EXPENSE_CATEGORIES.find((c) => c.id === 'basics');
      basicsCat.subCategories = (basicsCat.subCategories || []).filter((x) => x !== 'صحة وأدوية');
      if (defBasics) basicsCat.keywords = [...defBasics.keywords];
    }
    for (const t of txs) {
      if (t && t.type === 'expense' && t.category === 'basics' && t.subCategory === 'صحة وأدوية') {
        t.category = 'health';
        t.sheetCategory = SHEET_CATEGORY_ID_TO_NAME.health;
        t.subCategory = detectSubCategory('health', t.description);
        t.allocBucket = 'needs';
        migratedCount++;
      }
    }
    nextMigs.healthSplitV1 = true;
  }

  return { expenseCategories: cats, migrations: nextMigs, migratedCount };
}

export const migrateToSheetCategories = migrateWorkFoodSplit;

export function hydrateState(raw) {
  if (!raw || typeof raw !== 'object') return createUserSheetState();
  const base = createInitialState(false);
  const txs = Array.isArray(raw.transactions) ? raw.transactions : [];
  const rawCats = Array.isArray(raw.expenseCategories) && raw.expenseCategories.length
    ? raw.expenseCategories
    : base.expenseCategories;
  const { expenseCategories, migrations } = migrateWorkFoodSplit(rawCats, txs, raw.migrations);
  const hasCredit = txs.some((t) => t && t.type === 'expense' && t.paymentMethod === 'credit');
  const defaultGoals = hasCredit
    ? structuredClone(DEFAULT_SAVINGS_GOALS)
    : structuredClone(DEFAULT_SAVINGS_GOALS).filter((g) => g.kind !== 'debt');
  const hospitals = Array.isArray(raw.hospitals) && raw.hospitals.length ? [...raw.hospitals] : [...base.hospitals];
  const recurring = (Array.isArray(raw.recurring) ? raw.recurring : base.recurring).map((r) => {
    if (!r || r.type !== 'expense' || SHEET_CATEGORY_ID_TO_NAME[r.category]) return r;
    const cid = r.category === 'housing' ? 'installments' : 'basics';
    return { ...r, category: cid, subCategory: r.subCategory || detectSubCategory(cid, r.description) };
  });
  const learnedKeywords = raw.learnedKeywords && typeof raw.learnedKeywords === 'object'
    ? { ...raw.learnedKeywords }
    : {};
  if (!migrations.cleanAmbiguousLearnedV1) {
    for (const k of Object.keys(learnedKeywords)) {
      if (!k.includes(' ') && !k.startsWith('ip:') && AMBIGUOUS_LEARN_WORDS.has(k)) {
        delete learnedKeywords[k];
      }
    }
    migrations.cleanAmbiguousLearnedV1 = true;
  }
  if (!migrations.separateSafaV1) {
    const legacySafaRx = /^(?:(?:تدخلات\s+)?(?:مستشف[ىي]\s+)?)?الصفا$/;
    for (const t of txs) {
      if (
        t && t.type === 'income'
        && t.category !== 'salary'
        && t.incomeFrequency !== 'monthly'
        && legacySafaRx.test(String(t.hospital || '').trim())
      ) {
        t.hospital = 'تدخلات مستشفى الصفا';
      }
    }
    for (const [k, v] of Object.entries(learnedKeywords)) {
      if (k.startsWith('ip:') && v && v.type === 'income' && v.category !== 'salary' && legacySafaRx.test(String(v.hospital || '').trim())) {
        learnedKeywords[k] = { ...v, hospital: 'تدخلات مستشفى الصفا' };
      }
    }
    migrations.separateSafaV1 = true;
  }
  return {
    version: 2,
    migrations,
    transactions: txs,
    expenseCategories,
    incomeCategories: Array.isArray(raw.incomeCategories) && raw.incomeCategories.length
      ? raw.incomeCategories
      : base.incomeCategories,
    recurring,
    monthlySalaries: Array.isArray(raw.monthlySalaries) ? raw.monthlySalaries : structuredClone(DEFAULT_MONTHLY_SALARIES),
    creditInstallments: Array.isArray(raw.creditInstallments) ? raw.creditInstallments : [],
    savingsGoals: Array.isArray(raw.savingsGoals) ? raw.savingsGoals : defaultGoals,
    learnedKeywords,
    hospitals,
    assistantMessages: Array.isArray(raw.assistantMessages) ? raw.assistantMessages.slice(-40) : [],
    closedMonths: Array.isArray(raw.closedMonths) ? raw.closedMonths : [],
    deletedIds: Array.isArray(raw.deletedIds) ? raw.deletedIds : [],
    settings: {
      ...DEFAULT_SETTINGS,
      ...(raw.settings || {}),
      aiModel: /^gemini-(?:1\.5|2\.0|2\.5)-(?:pro|flash(?:-lite)?)(?:-\d{3})?$/i.test(String(raw.settings?.aiModel || '').trim())
        ? ''
        : String(raw.settings?.aiModel || '').trim(),
      categoryBudgets: {
        ...DEFAULT_SETTINGS.categoryBudgets,
        ...((raw.settings && raw.settings.categoryBudgets) || {})
      },
      customPlanPcts: (() => {
        const rawCp = raw.settings && raw.settings.customPlanPcts;
        if (rawCp && typeof rawCp === 'object' && rawCp.fuel === undefined) {
          const oldPro = Math.max(0, Math.round(Number(rawCp.pro) || 0));
          const f = Math.floor(oldPro / 2);
          return { ...DEFAULT_SETTINGS.customPlanPcts, ...rawCp, pro: oldPro - f, fuel: f };
        }
        return { ...DEFAULT_SETTINGS.customPlanPcts, ...(rawCp || {}) };
      })()
    }
  };
}

export async function loadState() {
  try {
    if (navigator?.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }
  } catch { /* ignore */ }

  try {
    const fromIdb = await idbGet(LS_KEY);
    if (fromIdb) return hydrateState(fromIdb);
  } catch { /* fallback to localStorage */ }

  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return hydrateState(JSON.parse(raw));
  } catch { /* ignore */ }

  // First launch of v1.1: seed with user's exact 118 real Google Sheet transactions,
  // preserving any non-demo manual transactions recorded previously on v1.0!
  const seeded = createUserSheetState();
  try {
    const legacy = (await idbGet(LEGACY_LS_KEY)) || JSON.parse(localStorage.getItem(LEGACY_LS_KEY) || 'null');
    if (legacy && Array.isArray(legacy.transactions)) {
      const manual = legacy.transactions.filter((t) => t && t.id && !String(t.id).startsWith('demo_') && !String(t.id).startsWith('gs_'));
      if (manual.length) {
        seeded.transactions.unshift(...manual);
        seeded.transactions.sort((a, b) => b.date.localeCompare(a.date));
      }
      if (legacy.learnedKeywords) seeded.learnedKeywords = { ...legacy.learnedKeywords };
    }
  } catch { /* ignore legacy errors */ }

  await saveState(seeded);
  return seeded;
}

export async function saveState(state) {
  // Keep chat history lean (strip image thumbnails from messages older than the latest 5)
  if (Array.isArray(state?.assistantMessages) && state.assistantMessages.length > 5) {
    const cutoff = state.assistantMessages.length - 5;
    for (let i = 0; i < cutoff; i++) {
      const m = state.assistantMessages[i];
      if (m?.attachmentMeta?.thumbDataUrl) {
        m.attachmentMeta = { ...m.attachmentMeta, thumbDataUrl: '' };
      }
    }
  }

  // Primary unlimited store: IndexedDB (supports decades of transactions — 100k+ entries)
  await idbSet(LS_KEY, state);

  // Secondary fast mirror in localStorage only while well under its 5MB browser cap
  if (!Array.isArray(state?.transactions) || state.transactions.length <= 4000) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
    } catch { /* quota fallback already persisted in IndexedDB */ }
  }
}

/**
 * Native Android feedback (Capacitor Haptics) with silent web fallback.
 */
export function triggerHaptic(style = 'light') {
  try {
    const cap = window.Capacitor;
    const Haptics = cap?.Plugins?.Haptics;
    if (Haptics?.impact) {
      const map = { light: 'LIGHT', medium: 'MEDIUM', heavy: 'HEAVY' };
      Haptics.impact({ style: map[style] || 'LIGHT' }).catch(() => {});
    }
  } catch { /* ignore */ }
}

/**
 * Updates Android StatusBar appearance when switching light/dark theme.
 */
export function syncNativeStatusBar(isDark) {
  try {
    const StatusBar = window.Capacitor?.Plugins?.StatusBar;
    if (!StatusBar) return;
    StatusBar.setBackgroundColor({ color: isDark ? '#0D1413' : '#0D6E6E' }).catch(() => {});
    StatusBar.setStyle({ style: isDark ? 'DARK' : 'LIGHT' }).catch(() => {});
  } catch { /* ignore */ }
}

/**
 * Exports a text file (CSV / JSON) using Capacitor native Share on Android,
 * or standard browser Blob download on web / PWA.
 */
export async function exportTextFile(filename, content, mimeType = 'text/csv;charset=utf-8') {
  const cap = window.Capacitor;
  const isNative = Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());

  if (isNative && cap.Plugins?.Filesystem) {
    try {
      const { Filesystem, Share } = cap.Plugins;
      const result = await Filesystem.writeFile({
        path: filename,
        data: content,
        directory: 'CACHE',
        encoding: 'utf8'
      });
      if (Share?.share) {
        await Share.share({
          title: filename,
          text: `تصدير من تطبيق ميزان: ${filename}`,
          url: result.uri,
          dialogTitle: 'حفظ أو مشاركة الملف'
        });
        return { ok: true, mode: 'native-share', uri: result.uri };
      }
      // Fallback: write directly to Documents
      const doc = await Filesystem.writeFile({
        path: `Mizan/${filename}`,
        data: content,
        directory: 'DOCUMENTS',
        encoding: 'utf8',
        recursive: true
      });
      return { ok: true, mode: 'native-documents', uri: doc.uri };
    } catch (err) {
      console.warn('Native export fallback:', err);
    }
  }

  // Standard Web / PWA download
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 500);
  return { ok: true, mode: 'download' };
}
