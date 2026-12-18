/**
 * Unified 2026-ready Google Gemini REST transport supporting:
 * - New Google AI Studio Auth Keys (`AQ....`) via official `x-goog-api-key` header
 * - Legacy restricted Standard Keys (`AIza...`)
 * - Active Dec 2026 Free-Tier Models (`gemini-3.5-flash-lite`, `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3-flash-preview`, `gemini-4-hydrogen`, `gemini-2.5-flash-lite`)
 * - Live `/v1beta/models` auto-discovery fallback so model deprecations NEVER break the app
 * - Vertex AI Express `AQ.` fallback (`aiplatform.googleapis.com`) on Studio 401/403
 * - Automatic key extraction even if user pastes a full `Copy cURL quickstart` snippet
 * - Gemini 3.x payload sanitization (strips deprecated `temperature`/`topP`/`topK`, enforces `user` first/last turns, filters `thought` parts)
 */

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3-flash-preview',
  'gemini-4-hydrogen',
  'gemini-2.5-flash-lite'
];

// Cache last verified working `{ model, endpoint }` per key prefix (in-memory for instant subsequent calls)
const workingRouteCache = new Map();

export function clearWorkingModelCache() {
  workingRouteCache.clear();
}

/**
 * Clean a user-pasted API key (strips invisible BiDi/whitespace/quotes and extracts
 * `AQ....`, `AIza...`, or `sk-...` even if pasted inside a full cURL quickstart snippet).
 */
export function cleanApiKey(raw) {
  const cleaned = String(raw || '')
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .trim();
  if (!cleaned) return '';

  const aqMatch = cleaned.match(/\bAQ\.[A-Za-z0-9._-]{20,240}/);
  if (aqMatch) return aqMatch[0].replace(/["'`,;.)]+$/, '');

  const aizaMatch = cleaned.match(/\bAIza[A-Za-z0-9_-]{20,120}/);
  if (aizaMatch) return aizaMatch[0];

  const skMatch = cleaned.match(/\bsk-[A-Za-z0-9._-]{20,240}/);
  if (skMatch) return skMatch[0];

  return cleaned.replace(/^["'`\s]+|["'`\s]+$/g, '').replace(/\s+/g, '');
}

/**
 * Sanitize request payload for Gemini 3.5 / 3.6 / 3.8 compatibility:
 * - Strip deprecated sampling params (`temperature`, `topP`, `topK`)
 * - Ensure `contents` alternates cleanly, starts with `user`, and never ends with a prefilled `model` turn
 */
function sanitizePayloadForGemini(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  const next = { ...payload };

  if (next.generationConfig && typeof next.generationConfig === 'object') {
    const gc = { ...next.generationConfig };
    delete gc.temperature;
    delete gc.topP;
    delete gc.top_p;
    delete gc.topK;
    delete gc.top_k;
    next.generationConfig = gc;
  }

  if (Array.isArray(next.contents) && next.contents.length) {
    const merged = [];
    for (const turn of next.contents) {
      if (!turn || !Array.isArray(turn.parts) || !turn.parts.length) continue;
      const role = turn.role === 'model' ? 'model' : 'user';
      const prev = merged[merged.length - 1];
      if (prev && prev.role === role) {
        prev.parts = [...prev.parts, ...turn.parts];
      } else {
        merged.push({ role, parts: [...turn.parts] });
      }
    }
    if (merged.length && merged[0].role === 'model') {
      merged.unshift({ role: 'user', parts: [{ text: 'ابدأ بملخص وضعي المالي الحالي.' }] });
    }
    while (merged.length > 1 && merged[merged.length - 1].role === 'model') {
      merged.pop();
    }
    if (merged.length) next.contents = merged;
  }

  return next;
}

/** Extract final answer text while ignoring Gemini 3.x internal `thought: true` parts */
function extractGeminiText(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || !parts.length) return '';
  const answerParts = parts.filter((p) => p && typeof p.text === 'string' && !p.thought);
  if (answerParts.length) return answerParts.map((p) => p.text).join('');
  const anyText = parts.find((p) => p && typeof p.text === 'string');
  return anyText ? anyText.text : '';
}

async function readErrorMeta(res) {
  let msg = '';
  let reason = '';
  try {
    const j = await res.json();
    msg = String(j?.error?.message || '').trim();
    const det = Array.isArray(j?.error?.details) ? j.error.details.find((d) => d?.reason) : null;
    reason = String(det?.reason || j?.error?.status || '').trim();
  } catch { /* ignore non-JSON error body */ }
  return { status: res.status, msg, reason };
}

/**
 * Live model auto-discovery via `GET /v1beta/models`.
 * Returns ranked model IDs actually enabled on this API key that support `generateContent`.
 */
export async function discoverGeminiModels(rawApiKey, { fetchImpl = globalThis.fetch, signal = undefined } = {}) {
  const apiKey = cleanApiKey(rawApiKey);
  if (!apiKey || typeof fetchImpl !== 'function') return [];

  const endpoints = [
    { url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', headers: { 'x-goog-api-key': apiKey } },
    { url: `https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(apiKey)}`, headers: {} }
  ];

  for (const ep of endpoints) {
    try {
      const res = await fetchImpl(ep.url, { method: 'GET', headers: ep.headers, signal });
      if (!res.ok) continue;
      const data = await res.json();
      const rawList = Array.isArray(data?.models) ? data.models : [];
      const usable = rawList
        .filter((m) => {
          if (!m || !m.name) return false;
          const methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
          if (!methods.includes('generateContent')) return false;
          const id = String(m.name).replace(/^models\//, '').toLowerCase();
          if (!id.startsWith('gemini-')) return false;
          // Exclude specialized non-chat models (TTS, image-gen, video, embeddings, audio, robotics)
          if (/(?:tts|image|imagen|veo|live|audio|embedding|aqa|bisociat|robotics|computer-use|deep-research|vision-only|nano|transcribe|cyber)/.test(id)) return false;
          return true;
        })
        .map((m) => String(m.name).replace(/^models\//, ''));

      const scoreModel = (id) => {
        const l = id.toLowerCase();
        const verMatch = l.match(/gemini-(\d+(?:\.\d+)?)/);
        const ver = verMatch ? parseFloat(verMatch[1]) : 1;
        let sc = ver * 100;
        if (l.includes('flash-lite')) sc += 45;
        else if (l.includes('flash')) sc += 40;
        else if (l.includes('hydrogen')) sc += 32;
        else if (l.includes('pro')) sc += 10;
        if (l.includes('preview') || l.includes('exp')) sc -= 8;
        if (l.includes('-001') || /-\d{2}-\d{2}/.test(l)) sc -= 5;
        return sc;
      };

      return [...new Set(usable)].sort((a, b) => scoreModel(b) - scoreModel(a));
    } catch { /* try next endpoint */ }
  }
  return [];
}

/**
 * Call Gemini `generateContent` cleanly with full 2026 `AQ.` Auth Key + live model auto-discovery.
 * Returns `{ ok: true, data, text, model, endpoint }` or throws an Error with `.status` & `.detail`.
 */
export async function callGeminiGenerate(rawApiKey, payload, {
  configuredModel = '',
  fetchImpl = globalThis.fetch,
  signal = undefined
} = {}) {
  const apiKey = cleanApiKey(rawApiKey);
  if (!apiKey) {
    const e = new Error('مفتاح Gemini فارغ');
    e.status = 0;
    throw e;
  }

  const safePayload = sanitizePayloadForGemini(payload);
  const customModel = String(configuredModel || '').trim();
  const cacheKey = apiKey.slice(0, 24);
  const cached = workingRouteCache.get(cacheKey);
  const isAqKey = apiKey.startsWith('AQ.');

  // Initial model queue: explicit user model (if set) -> cached working model -> Dec 2026 default Flash waterfall
  const initialModels = customModel
    ? [customModel]
    : [...new Set([...(cached?.model ? [cached.model] : []), ...DEFAULT_GEMINI_MODELS])];

  let vertexOnly = cached?.endpoint === 'vertex-express';

  const buildRoutes = (model) => {
    const m = encodeURIComponent(model);
    const vertexRoute = {
      name: 'vertex-express',
      url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${m}:generateContent`,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }
    };
    if (vertexOnly && isAqKey) return [vertexRoute];
    const routes = [
      {
        name: 'studio-header',
        url: `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }
      },
      {
        name: 'studio-query',
        url: `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(apiKey)}`,
        headers: { 'Content-Type': 'application/json' }
      }
    ];
    if (isAqKey) routes.push(vertexRoute);
    return routes;
  };

  let lastErr = null;
  let lastStatus = 0;
  let lastDetail = '';
  let primaryStudioAuthErr = null;
  const triedModels = new Set();

  const tryModelList = async (models) => {
    for (const model of models) {
      if (!model || triedModels.has(model)) continue;
      triedModels.add(model);

      const routes = buildRoutes(model);
      let tryNextModel = false;

      for (let rIdx = 0; rIdx < routes.length; rIdx++) {
        const route = routes[rIdx];
        try {
          const res = await fetchImpl(route.url, {
            method: 'POST',
            headers: route.headers,
            signal,
            body: JSON.stringify(safePayload)
          });

          if (res.ok) {
            const data = await res.json();
            const text = extractGeminiText(data);
            workingRouteCache.set(cacheKey, { model, endpoint: route.name });
            return { ok: true, data, text, model, endpoint: route.name };
          }

          const meta = await readErrorMeta(res);
          const errObj = new Error(`Gemini HTTP ${meta.status}${meta.reason ? ` (${meta.reason})` : ''}`);
          errObj.status = meta.status;
          errObj.detail = meta.msg || meta.reason || '';
          errObj.reason = meta.reason || '';

          if (route.name === 'studio-header' && (meta.status === 400 || meta.status === 401 || meta.status === 403)) {
            primaryStudioAuthErr = errObj;
          }

          lastStatus = meta.status;
          lastDetail = meta.msg || meta.reason || `HTTP ${meta.status}`;
          lastErr = errObj;

          // Model unavailable (404), rate-limited (429), or overloaded (503/5xx) -> try next model immediately
          if (meta.status === 404 || meta.status === 429 || meta.status >= 500) {
            // If Studio rejected auth and Vertex Express returned 404 on this model, stay on Vertex for subsequent models!
            if (route.name === 'vertex-express' && primaryStudioAuthErr) {
              vertexOnly = true;
            }
            tryNextModel = true;
            break;
          }

          // Auth/header mismatch (401/403, or 400 key error) -> try next route (query fallback or Vertex Express)
          if (meta.status === 401 || meta.status === 403) {
            continue;
          }
          if (meta.status === 400) {
            const isKeyErr = /API_KEY_INVALID|API key not valid|invalid.*key|unregistered/i.test(`${meta.reason} ${meta.msg}`);
            if (isKeyErr) continue;
            // Non-key 400 (e.g. bad parameter on a specific model) -> stop trying unrelated routes
            break;
          }
          break;
        } catch (netErr) {
          lastErr = netErr;
          lastStatus = 0;
          lastDetail = netErr?.message || 'Network error';
          if (rIdx === 0) continue;
          break;
        }
      }

      if (!tryNextModel) return null;
    }
    return null;
  };

  // Pass 1: fast static/cached waterfall
  const firstHit = await tryModelList(initialModels);
  if (firstHit) return firstHit;

  // Pass 2: if Studio models returned 404 / 429 / 503 (and key authenticated!), dynamically query `/v1beta/models`!
  if (!customModel && !vertexOnly && (lastStatus === 404 || lastStatus === 429 || lastStatus >= 500)) {
    const discovered = await discoverGeminiModels(apiKey, { fetchImpl, signal });
    const freshModels = discovered.filter((m) => !triedModels.has(m)).slice(0, 4);
    if (freshModels.length) {
      const secondHit = await tryModelList(freshModels);
      if (secondHit) return secondHit;
    }
  }

  // If Studio returned 401/403 and Vertex fallback also failed with 401/403, surface Studio's original clearer error
  if (primaryStudioAuthErr && (lastStatus === 401 || lastStatus === 403)) {
    throw primaryStudioAuthErr;
  }

  if (!lastErr) {
    lastErr = new Error('فشل الاتصال بـ Gemini');
    lastErr.status = lastStatus;
    lastErr.detail = lastDetail;
  }
  throw lastErr;
}

/** Convert Gemini error into clear, actionable Egyptian Arabic explanation */
export function formatGeminiErrorAr(err) {
  const st = Number(err?.status) || 0;
  const raw = `${err?.reason || ''} ${err?.detail || ''} ${err?.message || ''}`;
  const detailHint = err?.detail ? ` (${String(err.detail).slice(0, 95)})` : '';
  if (/ACCESS_TOKEN_TYPE_UNSUPPORTED/i.test(raw)) {
    return 'Google رفضت نوع التوكن (ACCESS_TOKEN_TYPE_UNSUPPORTED) — أنشئ مفتاح جديد من مشروع جديد داخل AI Studio أو تأكد إنك نسخت المفتاح الكامل بدون مسافات.';
  }
  if (/API_KEY_INVALID|invalid api key/i.test(raw) || st === 400 || st === 401) {
    return `المفتاح غير مقبول (HTTP ${st || 401}) — اضغط أيقونة النسخ ❐ جنب المفتاح في Google AI Studio وتأكد إنك لاصقه بالكامل${detailHint}.`;
  }
  if (/PERMISSION_DENIED|SERVICE_DISABLED|API_KEY_SERVICE_BLOCKED/i.test(raw) || st === 403) {
    return `المشروع غير مفعّل لـ Gemini API أو المفتاح مقيّد (HTTP 403)${detailHint}.`;
  }
  if (st === 429 || /RESOURCE_EXHAUSTED|quota/i.test(raw)) {
    return `وصلت لحد الطلبات المجاني المؤقت (429) — استنى دقيقة وجرّب تاني${detailHint}.`;
  }
  if (st === 404) {
    return `لم يُعثر على موديل نشط بالاسم المحدد (404) — سيب خانة الموديل فاضية للتعرف التلقائي${detailHint}.`;
  }
  if (st >= 500) {
    return `سيرفر Google مزدحم لحظياً (HTTP ${st}) — جرّب تاني بعد ثواني.`;
  }
  return `تعذّر الاتصال (${err?.message || 'تأكد من الإنترنت'})`;
}
