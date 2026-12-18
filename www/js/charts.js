/**
 * Crisp, zero-dependency, responsive interactive SVG charts for Mizan.
 * Supports light/dark CSS tokens, RTL labels, and tap/hover inspection.
 */

function compactNum(n, formatNum) {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${formatNum((n / 1_000_000).toFixed(1))}M`;
  if (abs >= 1_000) {
    const v = n / 1_000;
    return `${formatNum(v % 1 === 0 ? v.toFixed(0) : v.toFixed(1))}k`;
  }
  return formatNum(Math.round(n));
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Grouped Income vs Expense Bar Chart (Weekly 7d / Monthly 4-5w / Yearly 12m)
 */
export function renderCashflowChart(container, series, { formatMoney, formatNum, symbol }) {
  if (!container) return;
  if (!series || !series.length || series.every((s) => s.income === 0 && s.expense === 0 && (s.pending || 0) === 0)) {
    container.innerHTML = `<div class="chart-empty">لا توجد بيانات حركة مالية كافية في هذه الفترة</div>`;
    return;
  }

  const maxVal = Math.max(
    100,
    ...series.map((s) => Math.max(s.income + (s.pending || 0), s.expense))
  );
  // Nice rounded ceiling divisible by 4 for crisp integer axis ticks
  const rawStep = maxVal / 4;
  const mag = 10 ** Math.floor(Math.log10(rawStep));
  const normStep = rawStep / mag;
  const niceStep = (normStep <= 1 ? 1 : normStep <= 2 ? 2 : normStep <= 2.5 ? 2.5 : normStep <= 5 ? 5 : 10) * mag;
  const niceMax = niceStep * 4;

  const count = series.length;
  const vbW = Math.max(360, count * (count > 8 ? 44 : 62) + 56);
  const vbH = 212;
  const padTop = 16;
  const padBottom = 34;
  const padLeft = 12;
  const padRight = 46; // Y-axis labels on the right for RTL feel
  const plotW = vbW - padLeft - padRight;
  const plotH = vbH - padTop - padBottom;

  const yOf = (v) => padTop + plotH - (Math.max(0, v) / niceMax) * plotH;

  // 4 clean horizontal intervals
  const gridTicks = [0, 0.25, 0.5, 0.75, 1];
  const gridSvg = gridTicks.map((t) => {
    const val = Math.round(niceMax * t);
    const y = yOf(val);
    return `
      <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${vbW - padRight}" y2="${y.toFixed(1)}"
            stroke="var(--border)" stroke-width="${t === 0 ? 1.2 : 0.8}" ${t === 0 ? '' : 'stroke-dasharray="3 3"'} />
      <text x="${vbW - padRight + 6}" y="${(y + 4).toFixed(1)}"
            fill="var(--text-muted)" font-size="10.5" text-anchor="start" class="svg-num">${compactNum(val, formatNum)}</text>
    `;
  }).join('');

  // Render RTL chronological: newest/later on the left or natural left-to-right?
  // Standard financial charts read chronologically right-to-left in Arabic OR left-to-right;
  // placing index 0 on the right for RTL Arabic feels super natural for Egyptian users.
  const slotW = plotW / count;
  const barGap = count > 8 ? 2 : 4;
  const barW = Math.min(count > 8 ? 11 : 18, Math.max(6, (slotW - barGap * 3) / 2.3));

  const barsSvg = series.map((item, idx) => {
    // RTL progression: first day/month at right, latest at left
    const cx = (vbW - padRight) - (idx + 0.5) * slotW;
    const incH = (item.income / niceMax) * plotH;
    const penH = ((item.pending || 0) / niceMax) * plotH;
    const expH = (item.expense / niceMax) * plotH;

    const incX = cx + barGap / 2;
    const expX = cx - barW - barGap / 2;
    const incY = padTop + plotH - incH;
    const penY = incY - penH;
    const expY = padTop + plotH - expH;
    const r = Math.min(4, barW / 2);

    return `
      <g class="cf-group" data-idx="${idx}" tabindex="0" role="button" aria-label="${escapeHtml(item.fullLabel)}">
        <rect class="cf-hit" x="${(cx - slotW / 2).toFixed(1)}" y="${padTop}" width="${slotW.toFixed(1)}" height="${plotH + padBottom}" fill="transparent" />
        <rect class="cf-bg" x="${(cx - slotW / 2 + 2).toFixed(1)}" y="${padTop}" width="${Math.max(4, slotW - 4).toFixed(1)}" height="${plotH}" rx="6" fill="var(--primary-soft)" opacity="0" />
        ${incH > 0 ? `<rect x="${incX.toFixed(1)}" y="${incY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, incH).toFixed(1)}" rx="${penH > 0 ? 1 : r}" fill="var(--income)" />` : ''}
        ${penH > 0 ? `<rect x="${incX.toFixed(1)}" y="${penY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, penH).toFixed(1)}" rx="${r}" fill="var(--pending)" opacity="0.88" />` : ''}
        ${expH > 0 ? `<rect x="${expX.toFixed(1)}" y="${expY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, expH).toFixed(1)}" rx="${r}" fill="var(--expense)" />` : ''}
        <text x="${cx.toFixed(1)}" y="${vbH - 12}" text-anchor="middle" fill="var(--text-secondary)" font-size="${count > 8 ? 10.5 : 11.5}">${escapeHtml(item.label)}</text>
      </g>
    `;
  }).join('');

  // Pick last non-zero point as default readout
  let activeIdx = series.length - 1;
  for (let i = series.length - 1; i >= 0; i--) {
    if (series[i].expense > 0 || series[i].income > 0 || (series[i].pending || 0) > 0) {
      activeIdx = i;
      break;
    }
  }

  container.innerHTML = `
    <div class="chart-readout" data-role="readout"></div>
    <div class="chart-scroll">
      <svg class="mizan-svg" viewBox="0 0 ${vbW} ${vbH}" preserveAspectRatio="xMidYMid meet" style="min-width:${count > 8 ? 500 : 320}px">
        ${gridSvg}
        ${barsSvg}
      </svg>
    </div>
    <div class="chart-legend">
      <span class="legend-item"><i style="background:var(--income)"></i>دخل محصّل</span>
      ${series.some((s) => (s.pending || 0) > 0) ? `<span class="legend-item"><i style="background:var(--pending)"></i>مستحق آجل</span>` : ''}
      <span class="legend-item"><i style="background:var(--expense)"></i>مصروف</span>
    </div>
  `;

  const readoutEl = container.querySelector('[data-role="readout"]');
  const groups = container.querySelectorAll('.cf-group');

  const select = (idx) => {
    const it = series[idx];
    if (!it) return;
    groups.forEach((g) => {
      const isAct = Number(g.dataset.idx) === idx;
      const bg = g.querySelector('.cf-bg');
      if (bg) bg.setAttribute('opacity', isAct ? '0.65' : '0');
    });
    const pendingHtml = it.pending > 0
      ? `<span class="cr-pill pending">آجل ${formatMoney(it.pending)}</span>`
      : '';
    readoutEl.innerHTML = `
      <span class="cr-label">${escapeHtml(it.fullLabel)}</span>
      <span class="cr-values">
        <span class="cr-pill income">دخل ${formatMoney(it.income)}</span>
        ${pendingHtml}
        <span class="cr-pill expense">صرف ${formatMoney(it.expense)}</span>
      </span>
    `;
  };

  groups.forEach((g) => {
    const idx = Number(g.dataset.idx);
    g.addEventListener('click', () => select(idx));
    g.addEventListener('mouseenter', () => select(idx));
    g.addEventListener('focus', () => select(idx));
  });

  select(activeIdx);
  void symbol;
}

/**
 * Interactive SVG Donut Chart for Expense Category Breakdown
 */
export function renderDonutChart(container, categories, total, { formatMoney, formatNum, onSelectCategory }) {
  if (!container) return;
  if (!categories || !categories.length || total <= 0) {
    container.innerHTML = `<div class="chart-empty">لا توجد مصاريف مسجّلة في هذه الفترة</div>`;
    return;
  }

  const size = 196;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 72;
  const strokeW = 24;
  const circ = 2 * Math.PI * radius;

  // Group tiny slices (<2.5%) if more than 7 categories
  let slices = categories;
  if (categories.length > 7) {
    const head = categories.slice(0, 6);
    const tailAmt = categories.slice(6).reduce((a, c) => a + c.amount, 0);
    slices = [
      ...head,
      {
        id: '__rest',
        name: 'فئات أخرى',
        color: '#8A9996',
        amount: tailAmt,
        share: Math.round((tailAmt / total) * 1000) / 10,
        count: categories.slice(6).reduce((a, c) => a + c.count, 0)
      }
    ];
  }

  let offsetAcc = 0;
  const gapPx = slices.length > 1 ? 2.2 : 0;
  const arcs = slices.map((s, i) => {
    const len = Math.max(0, (s.amount / total) * circ - gapPx);
    const dashOffset = -offsetAcc;
    offsetAcc += (s.amount / total) * circ;
    return `
      <circle class="donut-arc" data-idx="${i}" data-id="${escapeHtml(s.id)}"
              cx="${cx}" cy="${cy}" r="${radius}"
              fill="none" stroke="${s.color}" stroke-width="${strokeW}"
              stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}"
              stroke-dashoffset="${dashOffset.toFixed(2)}"
              transform="rotate(-90 ${cx} ${cy})" />
    `;
  }).join('');

  container.innerHTML = `
    <div class="donut-wrap">
      <svg class="donut-svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
        <circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="var(--surface-alt)" stroke-width="${strokeW}" />
        ${arcs}
      </svg>
      <div class="donut-center" data-role="center">
        <span class="dc-title">إجمالي الصرف</span>
        <strong class="dc-amount num">${formatMoney(total)}</strong>
        <span class="dc-sub">${formatNum(categories.reduce((a, c) => a + c.count, 0))} عملية</span>
      </div>
    </div>
  `;

  const center = container.querySelector('[data-role="center"]');
  const arcEls = container.querySelectorAll('.donut-arc');
  let pinned = -1;

  const showSlice = (idx) => {
    if (idx < 0 || !slices[idx]) {
      arcEls.forEach((a) => {
        a.setAttribute('stroke-width', String(strokeW));
        a.style.opacity = '1';
      });
      center.innerHTML = `
        <span class="dc-title">إجمالي الصرف</span>
        <strong class="dc-amount num">${formatMoney(total)}</strong>
        <span class="dc-sub">${formatNum(categories.reduce((a, c) => a + c.count, 0))} عملية</span>
      `;
      return;
    }
    const s = slices[idx];
    arcEls.forEach((a, j) => {
      a.setAttribute('stroke-width', j === idx ? String(strokeW + 5) : String(strokeW - 2));
      a.style.opacity = j === idx ? '1' : '0.45';
    });
    center.innerHTML = `
      <span class="dc-title">${escapeHtml(s.name)}</span>
      <strong class="dc-amount num" style="color:${s.color}">${formatMoney(s.amount)}</strong>
      <span class="dc-sub">${formatNum(s.share)}% • ${formatNum(s.count)} عملية</span>
    `;
  };

  arcEls.forEach((el) => {
    const idx = Number(el.dataset.idx);
    el.addEventListener('mouseenter', () => { if (pinned === -1) showSlice(idx); });
    el.addEventListener('mouseleave', () => { if (pinned === -1) showSlice(-1); });
    el.addEventListener('click', () => {
      pinned = pinned === idx ? -1 : idx;
      showSlice(pinned);
      if (onSelectCategory) onSelectCategory(pinned === -1 ? null : slices[pinned].id);
    });
  });

  // Expose highlight hook for synced category rows
  container._highlightCategory = (catId) => {
    const idx = slices.findIndex((s) => s.id === catId);
    pinned = idx;
    showSlice(idx);
  };
}

/**
 * Day-of-week spending pattern vertical intensity bars
 */
export function renderWeekdayChart(container, weekdayPattern, { formatMoney, formatNum }) {
  if (!container) return;
  const maxAmt = Math.max(0, ...weekdayPattern.map((d) => d.amount));
  if (maxAmt === 0) {
    container.innerHTML = `<div class="chart-empty">لا توجد مصاريف كافية لتحليل أيام الأسبوع</div>`;
    return;
  }

  container.innerHTML = `
    <div class="wd-grid">
      ${weekdayPattern.map((d) => {
        const pct = Math.max(d.amount > 0 ? 10 : 0, Math.round((d.amount / maxAmt) * 100));
        const isPeak = d.amount === maxAmt;
        return `
          <div class="wd-col ${isPeak ? 'is-peak' : ''}" title="${escapeHtml(d.fullLabel)}: ${formatMoney(d.amount)}">
            <span class="wd-val num">${d.amount > 0 ? compactNum(d.amount, formatNum) : '–'}</span>
            <div class="wd-track">
              <div class="wd-fill" style="height:${pct}%"></div>
            </div>
            <span class="wd-lbl">${escapeHtml(d.label)}</span>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

/**
 * Hospital & Income Source Stacked Horizontal Bars (Salary vs Interventions/Cases, Collected vs Pending)
 */
export function renderHospitalChart(container, hospitalRanking, { formatMoney, formatNum, onSelectSource = null }) {
  if (!container) return;
  if (!hospitalRanking || !hospitalRanking.length) {
    container.innerHTML = `<div class="chart-empty">سجّل حالة أو نبطشية باسم المستشفى لمشاهدة مقارنة الإيرادات</div>`;
    return;
  }
  const maxTotal = Math.max(1, ...hospitalRanking.map((h) => h.total));

  container.innerHTML = `
    <div class="hosp-list">
      ${hospitalRanking.map((h, i) => {
        const colPct = (h.collected / maxTotal) * 100;
        const penPct = (h.pending / maxTotal) * 100;
        const isSal = h.kind === 'salary';
        const isInterv = !isSal && /تدخلات/.test(h.name);
        const tagHtml = isSal
          ? `<span class="hosp-kind-tag sal">راتب شهري</span>`
          : (isInterv ? `<span class="hosp-kind-tag cases">تدخلات</span>` : '');
        return `
          <div class="hosp-row ${onSelectSource ? 'hosp-row-click' : ''}" data-hidx="${i}" ${onSelectSource ? 'role="button" tabindex="0"' : ''}>
            <div class="hosp-head">
              <div class="hosp-title">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                  <strong>${escapeHtml(h.name)}</strong>
                  ${tagHtml}
                </div>
                <span class="hosp-meta">${formatNum(h.count)} تسجيل${h.cases > 0 ? ` • ${formatNum(h.cases)} حالة` : ''} • متوسط ${formatMoney(h.avgEntry)}</span>
              </div>
              <div class="hosp-amt num">${formatMoney(h.total)}</div>
            </div>
            <div class="hosp-bar-track">
              ${colPct > 0 ? `<div class="${isSal ? 'hosp-bar-sal' : 'hosp-bar-col'}" style="width:${colPct.toFixed(1)}%"></div>` : ''}
              ${penPct > 0 ? `<div class="hosp-bar-pen" style="width:${penPct.toFixed(1)}%"></div>` : ''}
            </div>
            ${h.pending > 0 ? `<div class="hosp-sub-pending">محصّل ${formatMoney(h.collected)} • متبقي آجل ${formatMoney(h.pending)}</div>` : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;

  if (onSelectSource) {
    container.querySelectorAll('[data-hidx]').forEach((el) => {
      const trigger = () => {
        const item = hospitalRanking[Number(el.dataset.hidx)];
        if (item) onSelectSource(item);
      };
      el.addEventListener('click', trigger);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); trigger(); } });
    });
  }
}
