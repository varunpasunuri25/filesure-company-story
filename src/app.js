/**
 * Main client-side UI controller for FileSure — Company Story.
 * Clean unidirectional flow: raw JSON -> analyzeFilings() -> pure HTML renderers.
 */

import { DEFAULT_FILINGS_DATA, INPUT_PRESETS } from './defaultData.js';
import {
  analyzeFilings,
  buildExecutiveNarrative,
} from './pipeline.js';
import { renderFinancialChart } from './charts.js';
import {
  escapeHtml,
  formatDate,
  formatExactInr,
  formatMoney,
  formatPercent,
  formatRawAmount,
} from './formatters.js';

const state = {
  rawInput: JSON.stringify(DEFAULT_FILINGS_DATA, null, 2),
  model: null,
  displayUnit: 'lakhs', // 'lakhs' | 'crores'
  assumeSuspectCrores: false, // safest default: show as filed with explicit warning
  chartMode: 'rev-profit', // 'rev-profit' | 'margin'
  timelineFilter: 'all', // 'all' | 'financials' | 'events' | 'issues'
  timelineOrder: 'asc', // 'asc' | 'desc'
  expandedFilings: new Set(),
  auditQuery: '',
  auditStatusFilter: 'all', // 'all' | 'active' | 'flagged' | 'dropped'
  modalOpen: false,
  tooltipData: [],
};

const appEl = document.getElementById('app');
const unitLakhsBtn = document.getElementById('unit-lakhs-btn');
const unitCroresBtn = document.getElementById('unit-crores-btn');
const openModalBtn = document.getElementById('open-json-modal');
const modalBackdrop = document.getElementById('json-modal');
const modalCloseBtn = document.getElementById('modal-close-btn');
const modalTextarea = document.getElementById('json-textarea');
const modalApplyBtn = document.getElementById('modal-apply-btn');
const modalFileInput = document.getElementById('json-file-input');
const presetGrid = document.getElementById('preset-grid');
const tooltipEl = document.getElementById('chart-tooltip');

/* ── Initialization ──────────────────────────────────────────────────────── */
function init() {
  bindStaticEvents();
  renderPresetButtons();
  loadRawInput(state.rawInput);
}

function bindStaticEvents() {
  unitLakhsBtn.addEventListener('click', () => setDisplayUnit('lakhs'));
  unitCroresBtn.addEventListener('click', () => setDisplayUnit('crores'));
  openModalBtn.addEventListener('click', () => openModal());
  modalCloseBtn.addEventListener('click', () => closeModal());
  modalBackdrop.addEventListener('click', (e) => {
    if (e.target === modalBackdrop) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.modalOpen) closeModal();
  });
  modalApplyBtn.addEventListener('click', () => {
    loadRawInput(modalTextarea.value);
    closeModal();
  });
  modalFileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      modalTextarea.value = String(reader.result || '');
      loadRawInput(modalTextarea.value);
      closeModal();
      modalFileInput.value = '';
    };
    reader.readAsText(file);
  });

  // Event delegation for dynamically rendered controls
  appEl.addEventListener('click', handleAppClick);
  appEl.addEventListener('input', handleAppInput);
  appEl.addEventListener('change', handleAppChange);
  appEl.addEventListener('mousemove', handleChartPointer);
  appEl.addEventListener('mouseleave', hideTooltip, true);
  appEl.addEventListener('focusin', handleChartFocus);
  appEl.addEventListener('focusout', (e) => {
    if (e.target.closest?.('.chart-bar-hit')) hideTooltip();
  });
  window.addEventListener('scroll', hideTooltip, { passive: true });
}

function renderPresetButtons() {
  presetGrid.innerHTML = Object.entries(INPUT_PRESETS)
    .map(
      ([key, p]) => `
      <button type="button" class="preset-btn" data-preset="${escapeHtml(key)}">
        <strong>${escapeHtml(p.label)}</strong>
        <span>${escapeHtml(p.description)}</span>
      </button>`
    )
    .join('');

  presetGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-preset]');
    if (!btn) return;
    const preset = INPUT_PRESETS[btn.dataset.preset];
    if (!preset) return;
    modalTextarea.value = preset.raw();
    loadRawInput(modalTextarea.value);
    closeModal();
  });
}

function openModal() {
  modalTextarea.value = state.rawInput;
  state.modalOpen = true;
  modalBackdrop.classList.add('open');
  modalBackdrop.setAttribute('aria-hidden', 'false');
  setTimeout(() => modalTextarea.focus(), 40);
}

function closeModal() {
  state.modalOpen = false;
  modalBackdrop.classList.remove('open');
  modalBackdrop.setAttribute('aria-hidden', 'true');
}

function setDisplayUnit(unit) {
  state.displayUnit = unit;
  unitLakhsBtn.setAttribute('aria-pressed', String(unit === 'lakhs'));
  unitCroresBtn.setAttribute('aria-pressed', String(unit === 'crores'));
  render();
}

function loadRawInput(rawText) {
  state.rawInput = rawText;
  state.expandedFilings.clear();
  state.auditQuery = '';
  state.auditStatusFilter = 'all';
  state.timelineFilter = 'all';
  state.assumeSuspectCrores = false;
  state.model = analyzeFilings(rawText);
  render();
}

/* ── Event Delegation ────────────────────────────────────────────────────── */
function handleAppClick(e) {
  const toggleSuspect = e.target.closest('#toggle-suspect-crores');
  if (toggleSuspect) {
    state.assumeSuspectCrores = !state.assumeSuspectCrores;
    render();
    return;
  }

  const modeBtn = e.target.closest('[data-chart-mode]');
  if (modeBtn) {
    state.chartMode = modeBtn.dataset.chartMode;
    render();
    return;
  }

  const filterBtn = e.target.closest('[data-timeline-filter]');
  if (filterBtn) {
    state.timelineFilter = filterBtn.dataset.timelineFilter;
    render();
    return;
  }

  const orderBtn = e.target.closest('#toggle-timeline-order');
  if (orderBtn) {
    state.timelineOrder = state.timelineOrder === 'asc' ? 'desc' : 'asc';
    render();
    return;
  }

  const expandBtn = e.target.closest('[data-toggle-filing]');
  if (expandBtn) {
    const key = expandBtn.dataset.toggleFiling;
    if (state.expandedFilings.has(key)) state.expandedFilings.delete(key);
    else state.expandedFilings.add(key);
    render();
    return;
  }

  const openJsonInline = e.target.closest('[data-open-json]');
  if (openJsonInline) {
    openModal();
    return;
  }

  const resetBtn = e.target.closest('[data-load-default]');
  if (resetBtn) {
    loadRawInput(INPUT_PRESETS.default.raw());
    return;
  }

  const loadPresetInline = e.target.closest('[data-load-preset]');
  if (loadPresetInline) {
    const preset = INPUT_PRESETS[loadPresetInline.dataset.loadPreset];
    if (preset) loadRawInput(preset.raw());
    return;
  }

  const exportBtn = e.target.closest('#export-clean-json');
  if (exportBtn) {
    exportCleanJson();
    return;
  }

  const chartHit = e.target.closest('.chart-bar-hit');
  if (chartHit && window.matchMedia('(hover: none)').matches) {
    const idx = Number(chartHit.dataset.idx);
    const rect = chartHit.getBoundingClientRect();
    showTooltipAt(idx, rect.left + rect.width / 2, rect.top + 20);
  }
}

function handleAppInput(e) {
  if (e.target.id === 'audit-search') {
    state.auditQuery = e.target.value;
    updateAuditTableOnly();
  }
}

function handleAppChange(e) {
  if (e.target.id === 'audit-status-filter') {
    state.auditStatusFilter = e.target.value;
    updateAuditTableOnly();
  }
}

function handleChartPointer(e) {
  const hit = e.target.closest('.chart-bar-hit');
  if (!hit) {
    hideTooltip();
    return;
  }
  const idx = Number(hit.dataset.idx);
  showTooltipAt(idx, e.clientX, e.clientY);
}

function handleChartFocus(e) {
  const hit = e.target.closest('.chart-bar-hit');
  if (!hit) return;
  const idx = Number(hit.dataset.idx);
  const rect = hit.getBoundingClientRect();
  showTooltipAt(idx, rect.left + rect.width / 2, rect.top + 24);
}

function showTooltipAt(idx, clientX, clientY) {
  const info = state.tooltipData[idx];
  if (!info) return;

  const badgeHtml = info.badge
    ? `<span style="font-size:10px;padding:1px 6px;border-radius:99px;background:rgba(255,255,255,0.14);color:#fde68a;">${escapeHtml(info.badge)}</span>`
    : '';
  const rowsHtml = info.rows
    .map(
      ([k, v]) =>
        `<div class="tooltip-row"><span style="color:#9ca3af;">${escapeHtml(k)}</span><span>${escapeHtml(v)}</span></div>`
    )
    .join('');
  const noteHtml = info.note ? `<div class="tooltip-note">${escapeHtml(info.note)}</div>` : '';

  tooltipEl.innerHTML = `<div class="tooltip-title"><span>${escapeHtml(info.title)}</span>${badgeHtml}</div>${rowsHtml}${noteHtml}`;
  tooltipEl.classList.add('visible');

  const pad = 14;
  const tw = tooltipEl.offsetWidth || 240;
  const th = tooltipEl.offsetHeight || 110;
  let left = clientX + 14;
  let top = clientY - th - 12;
  if (left + tw > window.innerWidth - pad) left = clientX - tw - 14;
  if (left < pad) left = pad;
  if (top < pad) top = clientY + 18;
  if (top + th > window.innerHeight - pad) top = window.innerHeight - th - pad;

  tooltipEl.style.left = `${left}px`;
  tooltipEl.style.top = `${top}px`;
}

function hideTooltip() {
  tooltipEl.classList.remove('visible');
}

/* ── Export helper ───────────────────────────────────────────────────────── */
function exportCleanJson() {
  if (!state.model?.ok) return;
  const { company, sourceNote, summary, years, issues, governance } = state.model;
  const cleanPayload = {
    company,
    source_note: sourceNote,
    summary: {
      incorporated_date: summary.incorporatedDate,
      raw_filings: summary.rawCount,
      active_filings: summary.uniqueCount,
      duplicates_removed: summary.duplicateCount,
      superseded_revisions: summary.supersededCount,
      missing_account_fys: summary.missingAccountFYs,
      missing_annual_return_fys: summary.missingReturnFYs,
    },
    yearly_accounts: years.map((y) => ({
      financial_year: y.fy,
      status: y.isMissingAccounts ? 'missing' : y.suspect ? 'suspect-unit' : y.superseded.length ? 'revised' : 'ok',
      filing_id: y.account?.id || null,
      filed_iso: y.account?.filedDate?.iso || null,
      original_unit: y.account?.unit || null,
      revenue_inr: y.revenueInr,
      profit_inr: y.profitInr,
      margin_pct: y.marginPct != null ? Number(y.marginPct.toFixed(2)) : null,
      if_crores_revenue_inr: y.suspect ? y.altRevenueInr : undefined,
      if_crores_profit_inr: y.suspect ? y.altProfitInr : undefined,
    })),
    active_directors: governance.activeDirectors.map((d) => d.name),
    data_quality_issues: issues.map((i) => ({
      severity: i.severity,
      category: i.category,
      records: i.recordIds,
      title: i.title,
      handling: i.handling,
    })),
  };

  const blob = new Blob([JSON.stringify(cleanPayload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${company.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48)}-cleaned.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/* ── Render Entry ────────────────────────────────────────────────────────── */
function render() {
  if (!state.model || !state.model.ok) {
    renderErrorState(state.model?.error);
    return;
  }

  const m = state.model;
  const { svgHtml, tooltipData } = renderFinancialChart(m.years, {
    displayUnit: state.displayUnit,
    assumeSuspectCrores: state.assumeSuspectCrores,
    chartMode: state.chartMode,
  });
  state.tooltipData = tooltipData;

  appEl.innerHTML = `
    ${renderHeroSection(m)}
    <nav class="section-nav" aria-label="Jump to section">
      <a href="#financials">Revenue &amp; Profit</a>
      <a href="#timeline">Year-by-Year Story</a>
      <a href="#data-quality">Data Issues (${m.summary.totalIssueCount})</a>
      <a href="#governance">Directors &amp; Capital</a>
      <a href="#audit-table">Raw Filings (${m.summary.rawCount})</a>
    </nav>
    ${renderChartSection(m, svgHtml)}
    ${renderTimelineSection(m)}
    ${renderDataQualitySection(m)}
    ${renderGovernanceSection(m)}
    ${renderAuditSection(m)}
  `;
}

function renderErrorState(error) {
  const isEmpty = !error || error.errorType === 'empty' || error.errorType === 'empty-filings';
  const title = error?.title || 'No filings loaded yet';
  const msg = error?.message || 'Upload or paste a company filings JSON file to view its story.';

  appEl.innerHTML = `
    <section class="state-card" role="alert">
      <div class="state-icon ${isEmpty ? '' : 'error'}">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          ${isEmpty
            ? '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="15" x2="15" y2="15"/>'
            : '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>'}
        </svg>
      </div>
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(msg)}</p>
      <div class="state-actions">
        <button type="button" class="btn btn-primary" data-load-default>Load Tarangini Sample</button>
        <button type="button" class="btn" data-open-json>Paste or Upload JSON</button>
        <button type="button" class="btn btn-ghost" data-load-preset="stress">Try Stress Test (114 filings)</button>
      </div>
      <div class="schema-hint">Expected format:<br>{ "company": "Example Private Limited", "filings": [ { "id": "S1001", "form": "Accounts", "filed": "2024-10-30", "financial_year": "2023-24", "unit": "lakhs", "revenue": 120.5, "profit": 14.2 } ] }</div>
    </section>
  `;
}

function renderHeroSection(m) {
  const { summary, governance } = m;
  const narrative = buildExecutiveNarrative(m, {
    displayUnit: state.displayUnit,
    assumeSuspectCrores: state.assumeSuspectCrores,
  });
  const latestRev = summary.latestAccount ? formatMoney(summary.latestAccount.revenueInr, state.displayUnit) : '—';
  const latestProf = summary.latestAccount ? formatMoney(summary.latestAccount.profitInr, state.displayUnit) : '—';
  const latestProfitClass = summary.latestAccount
    ? summary.latestAccount.profitInr >= 0
      ? 'profit'
      : 'loss'
    : '';
  const latestMargin = summary.latestAccount?.marginPct != null
    ? `${formatPercent(summary.latestAccount.marginPct)} net margin`
    : 'No margin data';

  const activeDirNames = governance.activeDirectors.length
    ? governance.activeDirectors.map((d) => d.name).join(', ')
    : 'Not recorded';

  const alertHtml =
    summary.criticalIssueCount > 0 || summary.missingAccountFYs.length > 0
      ? `
      <div class="alert-banner" role="region" aria-label="Important data warnings">
        <div class="alert-banner-content">
          <svg class="alert-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
            <line x1="12" y1="9" x2="12" y2="13"/>
            <line x1="12" y1="17" x2="12.01" y2="17"/>
          </svg>
          <div>
            <p class="alert-banner-title">${summary.criticalIssueCount} critical &amp; ${summary.highIssueCount} high-priority checks need attention</p>
            <p class="alert-banner-text">
              ${summary.hasSuspectUnit ? `FY ${escapeHtml(summary.suspectFYs.join(', '))} looks 100× too small (possible "lakhs" vs "crores" typo). ` : ''}
              ${summary.hasDateConflict ? 'A loan repayment is dated before its registration. ' : ''}
              ${summary.missingAccountFYs.length ? `Accounts missing for FY ${escapeHtml(summary.missingAccountFYs.join(', '))}.` : ''}
            </p>
          </div>
        </div>
        <div class="alert-actions">
          ${summary.hasSuspectUnit ? `
            <button type="button" id="toggle-suspect-crores" class="switch-btn" aria-pressed="${state.assumeSuspectCrores}">
              <span class="switch-dot" aria-hidden="true"></span>
              ${state.assumeSuspectCrores ? 'Showing FY 23-24 as Crores (est.)' : 'Preview FY 23-24 as Crores'}
            </button>
          ` : ''}
          <a href="#data-quality" class="btn btn-sm" style="text-decoration:none;">Review all ${summary.totalIssueCount}</a>
        </div>
      </div>`
      : '';

  return `
    <section class="hero" aria-labelledby="company-heading">
      <div class="hero-top-meta">
        ${summary.incorporatedDate ? `<span class="meta-pill">Inc. ${escapeHtml(formatDate(summary.incorporatedDate))}</span>` : ''}
        <span class="meta-pill">${m.years.length} fiscal years</span>
        <span class="meta-pill">${summary.uniqueCount} active / ${summary.rawCount} raw filings</span>
        ${m.sourceNote ? `<span class="meta-pill sample" title="${escapeHtml(m.sourceNote)}">Sample / fictional data</span>` : ''}
      </div>
      <h1 id="company-heading" class="hero-title">${escapeHtml(m.company)}</h1>
      <p class="hero-narrative">${escapeHtml(narrative)}</p>

      <div class="kpi-strip">
        <div class="kpi-item">
          <div class="kpi-label">Latest Revenue${summary.latestFY ? ` (FY ${escapeHtml(summary.latestFY)})` : ''}</div>
          <div class="kpi-value">${escapeHtml(latestRev)}</div>
          <div class="kpi-sub">${summary.revenueMultipleFromFirstFull ? `~${summary.revenueMultipleFromFirstFull.toFixed(summary.revenueMultipleFromFirstFull >= 10 ? 0 : 1)}× vs FY ${escapeHtml(summary.firstFullYearAccount.financialYear)}` : 'First reported year'}</div>
        </div>
        <div class="kpi-item">
          <div class="kpi-label">Latest Net Profit</div>
          <div class="kpi-value ${latestProfitClass}">${escapeHtml(latestProf)}</div>
          <div class="kpi-sub">${escapeHtml(latestMargin)}</div>
        </div>
        <div class="kpi-item">
          <div class="kpi-label">Active Directors (${governance.activeDirectors.length})</div>
          <div class="kpi-value" style="font-family: var(--font-sans); font-size: 16px; font-weight: 600;">${escapeHtml(activeDirNames.length > 48 ? `${governance.activeDirectors.length} active on record` : activeDirNames)}</div>
          <div class="kpi-sub">${governance.directors.some((d) => d.left) ? `${governance.directors.filter((d) => d.left).length} former director recorded` : 'No departures recorded'}</div>
        </div>
        <div class="kpi-item">
          <div class="kpi-label">Data Quality Flags</div>
          <div class="kpi-value ${summary.criticalIssueCount ? 'warn' : 'profit'}">${summary.totalIssueCount} findings</div>
          <div class="kpi-sub">${summary.duplicateCount} dup removed · ${summary.supersededCount} revised</div>
        </div>
      </div>

      ${alertHtml}
    </section>
  `;
}

function renderChartSection(m, svgHtml) {
  const isMargin = state.chartMode === 'margin';
  const suspectYear = m.years.find((y) => y.suspect) || null;
  const hasMissing = m.summary.missingAccountFYs.length > 0;
  const hasRevised = m.summary.supersededCount > 0;

  let takeaway;
  if (isMargin) {
    if (suspectYear) {
      const idx = m.years.findIndex((y) => y.fy === suspectYear.fy);
      const prevY = idx > 0 ? m.years[idx - 1] : null;
      const nextY = idx < m.years.length - 1 ? m.years[idx + 1] : null;
      const neighbors = [prevY, nextY]
        .filter((y) => y && y.marginPct != null)
        .map((y) => `FY ${escapeHtml(y.fy)} (${escapeHtml(formatPercent(y.marginPct))})`)
        .join(' and ');
      takeaway = `<strong>Why the margin chart matters:</strong> Notice how FY ${escapeHtml(suspectYear.fy)}’s reported net margin (${escapeHtml(formatPercent(suspectYear.marginPct))})${neighbors ? ` sits right in line with ${neighbors}` : ''} — strong evidence that only the unit label (“${escapeHtml(suspectYear.account?.unit || 'lakhs')}” vs “crores”) was mistyped, not the underlying profitability.`;
    } else {
      const posYears = m.years.filter((y) => y.account && y.marginPct >= 0).length;
      const negYears = m.years.filter((y) => y.account && y.marginPct < 0).length;
      takeaway = `<strong>Profitability summary:</strong> ${posYears} profitable fiscal year${posYears === 1 ? '' : 's'}${negYears ? ` and ${negYears} loss-making year${negYears === 1 ? '' : 's'}` : ''} across ${m.years.filter((y) => y.account).length} filed accounts.`;
    }
  } else if (state.assumeSuspectCrores && suspectYear) {
    takeaway = `<strong>Preview mode active:</strong> FY ${escapeHtml(suspectYear.fy)} is shown hatched at <strong>crores scale (est.)</strong> to illustrate continuity. Raw filing ${escapeHtml(suspectYear.account.id)} still reads “${escapeHtml(formatRawAmount(suspectYear.account.rawRevenue, suspectYear.account.unit))}” and is not silently overwritten.`;
  } else if (suspectYear || hasMissing) {
    const notes = [];
    if (hasMissing) {
      notes.push(`FY ${escapeHtml(m.summary.missingAccountFYs.join(', '))} ${m.summary.missingAccountFYs.length > 1 ? 'are' : 'is'} left blank (no accounts filed)`);
    }
    if (suspectYear) {
      notes.push(`FY ${escapeHtml(suspectYear.fy)}’s sharp dip reflects the raw “${escapeHtml(formatRawAmount(suspectYear.account.rawRevenue, suspectYear.account.unit))}” filing — switch to <em>Net Margin %</em> or toggle <em>Preview as Crores</em> to verify`);
    }
    takeaway = `<strong>Reading the trend:</strong> ${notes.join('; ')}.`;
  } else {
    const lossYears = m.years.filter((y) => y.account && y.profitInr < 0);
    takeaway = `<strong>Reading the trend:</strong> Showing ${m.years.filter((y) => y.account).length} normalized fiscal years from ${escapeHtml(m.years[0]?.fy || '')} to ${escapeHtml(m.years[m.years.length - 1]?.fy || '')}${lossYears.length ? ` (${lossYears.length} loss year${lossYears.length > 1 ? 's' : ''}: ${escapeHtml(lossYears.map((y) => `FY ${y.fy}`).join(', '))})` : ''}. No missing account gaps or suspected unit typos detected.`;
  }

  const legendItems = isMargin
    ? [
        '<span class="legend-item"><span class="legend-swatch" style="background:var(--profit)"></span>Profitable year</span>',
        '<span class="legend-item"><span class="legend-swatch" style="background:var(--loss)"></span>Loss year</span>',
        suspectYear ? `<span class="legend-item"><span class="legend-swatch rev-est"></span>Flagged unit (${escapeHtml(suspectYear.account.id)})</span>` : '',
        hasMissing ? '<span class="legend-item"><span class="legend-swatch gap"></span>Missing accounts</span>' : '',
      ]
    : [
        '<span class="legend-item"><span class="legend-swatch rev"></span>Revenue</span>',
        `<span class="legend-item"><span class="legend-swatch prof"></span>Net Profit${hasMissing ? ' (breaks on gap)' : ''}</span>`,
        suspectYear ? `<span class="legend-item"><span class="legend-swatch rev-est"></span>Suspect unit (${escapeHtml(suspectYear.account.id)})</span>` : '',
        hasMissing ? '<span class="legend-item"><span class="legend-swatch gap"></span>Missing accounts</span>' : '',
        hasRevised ? '<span class="legend-item"><span class="badge badge-revised" style="padding:0 5px;font-size:10px;">R</span>Revised filing used</span>' : '',
      ];

  return `
    <section id="financials" class="section card" aria-labelledby="financials-heading">
      <div class="section-header">
        <div>
          <p class="section-kicker">Financial performance</p>
          <h2 id="financials-heading" class="section-title">How revenue and profit changed</h2>
          <p class="section-subtitle">All figures normalized into <strong>${state.displayUnit === 'crores' ? '₹ Crores' : '₹ Lakhs'}</strong>. Hover or tap any year for details.</p>
        </div>
        <div class="chart-toolbar">
          <div class="segmented" role="group" aria-label="Chart view">
            <button type="button" data-chart-mode="rev-profit" aria-pressed="${!isMargin}">Revenue &amp; Profit</button>
            <button type="button" data-chart-mode="margin" aria-pressed="${isMargin}">Net Margin %</button>
          </div>
        </div>
      </div>

      <div class="chart-legend">${legendItems.filter(Boolean).join('')}</div>

      <div class="chart-stage">${svgHtml}</div>

      <div class="chart-takeaway">
        <span>${takeaway}</span>
      </div>
    </section>
  `;
}

function renderTimelineSection(m) {
  let rows = [...m.years];
  if (state.timelineOrder === 'desc') rows.reverse();

  if (state.timelineFilter === 'financials') {
    rows = rows.filter((y) => y.account || y.isMissingAccounts);
  } else if (state.timelineFilter === 'events') {
    rows = rows.filter((y) => y.events.length > 0 || y.annualReturn);
  } else if (state.timelineFilter === 'issues') {
    rows = rows.filter((y) => y.hasIssues);
  }

  const timelineHtml = rows.length
    ? rows.map((y) => renderYearRow(y)).join('')
    : '<p class="section-subtitle">No fiscal years match the selected filter.</p>';

  const conflictBoxHtml = m.unverifiedEvents.length
    ? m.unverifiedEvents
        .map(
          (ev) => `
        <div class="conflict-box">
          <p class="conflict-box-title">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            Isolated Unverified Date — ${escapeHtml(ev.id)}: ${escapeHtml(ev.form)}
          </p>
          <p>
            Recorded as filed on <strong>${escapeHtml(formatDate(ev.filedDate.iso))}</strong>
            (${escapeHtml(ev.lender || 'Lender')} · ${escapeHtml(formatMoney(ev.amountInr, state.displayUnit))}),
            which is <strong>${ev.conflictDays} days before</strong> the loan was registered (${escapeHtml(ev.conflictWith)}).
            We kept it out of the FY ${escapeHtml(ev.financialYear || 'unknown')} timeline so it doesn’t rewrite history.
          </p>
        </div>`
        )
        .join('')
    : '';

  return `
    <section id="timeline" class="section card" aria-labelledby="timeline-heading">
      <div class="section-header">
        <div>
          <p class="section-kicker">Chronology</p>
          <h2 id="timeline-heading" class="section-title">What happened, year by year</h2>
          <p class="section-subtitle">Click any filing row to inspect its exact raw JSON record. Event dates are grouped into India’s April–March financial year.</p>
        </div>
        <div class="filter-bar">
          <div class="segmented" role="group" aria-label="Filter timeline">
            <button type="button" data-timeline-filter="all" aria-pressed="${state.timelineFilter === 'all'}">All</button>
            <button type="button" data-timeline-filter="financials" aria-pressed="${state.timelineFilter === 'financials'}">Financials</button>
            <button type="button" data-timeline-filter="events" aria-pressed="${state.timelineFilter === 'events'}">Events</button>
            <button type="button" data-timeline-filter="issues" aria-pressed="${state.timelineFilter === 'issues'}">Issues</button>
          </div>
          <button type="button" id="toggle-timeline-order" class="btn btn-sm">
            ${state.timelineOrder === 'asc' ? 'Oldest → Newest' : 'Newest → Oldest'}
          </button>
        </div>
      </div>

      <div class="timeline">${timelineHtml}</div>
      ${conflictBoxHtml}
    </section>
  `;
}

function renderYearRow(y) {
  const rowCls = y.isMissingAccounts ? 'missing' : y.suspect ? 'suspect' : '';
  const startYr = y.startYear;
  const spanLabel = startYr ? `Apr ${startYr} – Mar ${startYr + 1}` : '';

  const badges = [];
  if (y.isMissingAccounts) badges.push('<span class="badge badge-high">Missing accounts</span>');
  if (y.isIncorporationYear) badges.push('<span class="badge badge-info">Partial year</span>');
  if (y.suspect) badges.push('<span class="badge badge-critical">Suspect unit</span>');
  if (y.superseded.length > 0) badges.push('<span class="badge badge-revised">Revised used</span>');
  if (y.account?.flags.includes('duplicate')) badges.push('<span class="badge badge-high">Deduped</span>');

  let metricsHtml = '';
  if (y.account) {
    const useAlt = state.assumeSuspectCrores && y.suspect;
    const rev = useAlt ? y.altRevenueInr : y.revenueInr;
    const prof = useAlt ? y.altProfitInr : y.profitInr;
    const profCls = prof < 0 ? 'loss' : y.suspect ? 'warn' : 'profit';
    const revCls = y.suspect ? 'warn' : '';
    const yoy =
      y.prevAccount &&
      !y.prevAccount.flags.includes('suspect-unit') &&
      !y.suspect &&
      y.prevAccount.revenueInr > 0
        ? ((y.revenueInr - y.prevAccount.revenueInr) / y.prevAccount.revenueInr) * 100
        : null;

    metricsHtml = `
      <div class="year-metrics">
        <span class="metric-chip ${revCls}">Rev <span class="mono">${escapeHtml(formatMoney(rev, state.displayUnit))}${useAlt ? ' est.' : ''}</span></span>
        <span class="metric-chip ${profCls}">Profit <span class="mono">${escapeHtml(formatMoney(prof, state.displayUnit))}${useAlt ? ' est.' : ''}</span></span>
        <span class="metric-chip">Margin <span class="mono">${escapeHtml(formatPercent(y.marginPct))}</span></span>
        ${yoy !== null ? `<span class="metric-chip ${yoy >= 0 ? 'profit' : 'loss'}">YoY <span class="mono">${escapeHtml(formatPercent(yoy, { showSign: true, decimals: 0 }))}</span></span>` : ''}
      </div>
    `;
  }

  const filingsHtml = y.filings.map((f) => renderFilingLine(f, y)).join('');
  const supersededNote = y.superseded
    .map(
      (orig) =>
        `<div class="filing-note-line">↳ Replaced earlier filing <span class="mono">${escapeHtml(orig.id)}</span> (${escapeHtml(formatDate(orig.filedDate.iso))}): ${escapeHtml(formatMoney(orig.revenueInr, state.displayUnit))} rev, ${escapeHtml(formatMoney(orig.profitInr, state.displayUnit))} profit.</div>`
    )
    .join('');

  return `
    <article class="year-row ${rowCls}">
      <div class="year-axis">
        <div class="year-fy">FY ${escapeHtml(y.fy)}</div>
        <div class="year-span">${escapeHtml(spanLabel)}</div>
      </div>
      <div class="year-body">
        <div class="year-top">
          <h3 class="year-headline">${escapeHtml(y.headline)}</h3>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">${badges.join('')}</div>
        </div>
        ${metricsHtml}
        <div class="year-filings">${filingsHtml}</div>
        ${supersededNote}
      </div>
    </article>
  `;
}

function renderFilingLine(f) {
  const key = `${f.id}-${f.rawIndex}`;
  const isOpen = state.expandedFilings.has(key);
  let detail = '';

  if (f.formKey === 'incorporation') {
    detail = `${f.directors ? f.directors.join(', ') : 'Founders'} · ${formatMoney(f.capitalInr, state.displayUnit)} capital`;
  } else if (f.formKey === 'accounts') {
    detail = `As filed: ${formatRawAmount(f.rawRevenue, f.unit)} rev, ${formatRawAmount(f.rawProfit, f.unit)} profit${f.note ? ` (${f.note})` : ''}`;
  } else if (f.formKey === 'annual return') {
    detail = `${f.shareholders ?? '—'} shareholders on record`;
  } else if (f.formKey === 'share allotment') {
    const perShare = f.shares && f.raisedInr ? ` @ ${formatExactInr(f.raisedInr / f.shares)}/share` : '';
    detail = `${(f.shares || 0).toLocaleString('en-IN')} shares · raised ${formatMoney(f.raisedInr, state.displayUnit)}${perShare}`;
  } else if (f.formKey === 'loan registered' || f.formKey === 'loan repaid') {
    detail = `${f.lender || 'Lender'} · ${formatMoney(f.amountInr, state.displayUnit)}`;
  } else if (f.formKey === 'director joined' || f.formKey === 'director left') {
    detail = f.name || '';
  }

  return `
    <div class="filing-item">
      <button type="button" class="filing-summary" data-toggle-filing="${escapeHtml(key)}" aria-expanded="${isOpen}">
        <span class="filing-left">
          <span class="filing-id">${escapeHtml(f.id)}</span>
          <span class="filing-form-label">${escapeHtml(f.form)}</span>
          <span class="filing-detail-inline">${escapeHtml(detail)}</span>
          ${f.fyDerived ? '<span class="badge badge-info" style="font-size:10px;padding:1px 6px;">FY derived</span>' : ''}
        </span>
        <span class="filing-right">
          <span>${escapeHtml(formatDate(f.filedDate.iso))}</span>
          <span aria-hidden="true">${isOpen ? '▴' : '▾'}</span>
        </span>
      </button>
      ${isOpen ? `<pre class="filing-raw-panel">${escapeHtml(JSON.stringify(f.raw, null, 2))}</pre>` : ''}
    </div>
  `;
}

function renderDataQualitySection(m) {
  const counts = {
    critical: m.issues.filter((i) => i.severity === 'critical').length,
    high: m.issues.filter((i) => i.severity === 'high').length,
    medium: m.issues.filter((i) => i.severity === 'medium').length,
    info: m.issues.filter((i) => i.severity === 'info').length,
  };

  const cardsHtml = m.issues.length
    ? m.issues
        .map(
          (i) => `
        <article class="issue-card severity-${escapeHtml(i.severity)}">
          <div class="issue-head">
            <span class="badge badge-${escapeHtml(i.severity)}">${escapeHtml(i.severity.toUpperCase())}</span>
            <span class="badge badge-info">${escapeHtml(i.category)}</span>
            ${i.recordIds.map((rid) => `<span class="filing-id">${escapeHtml(rid)}</span>`).join('')}
          </div>
          <h3 class="issue-title">${escapeHtml(i.title)}</h3>
          <div class="issue-grid">
            <div class="issue-col">
              <div class="issue-col-label">What’s in the data</div>
              <p>${escapeHtml(i.what)}</p>
            </div>
            <div class="issue-col">
              <div class="issue-col-label">Evidence</div>
              <p>${escapeHtml(i.evidence)}</p>
            </div>
            <div class="issue-col">
              <div class="issue-col-label">How we handled it</div>
              <p>${escapeHtml(i.handling)}</p>
            </div>
          </div>
        </article>`
        )
        .join('')
    : '<p class="section-subtitle">No data quality anomalies were detected in this dataset.</p>';

  return `
    <section id="data-quality" class="section card" aria-labelledby="dq-heading">
      <div class="section-header">
        <div>
          <p class="section-kicker">Audit transparency</p>
          <h2 id="dq-heading" class="section-title">Problems hidden in the data — and how we handled them</h2>
          <p class="section-subtitle">Every anomaly is flagged automatically by the parsing pipeline. Ambiguous records are never silently rewritten.</p>
        </div>
        <div class="issue-stats">
          ${counts.critical ? `<span class="badge badge-critical">${counts.critical} critical</span>` : ''}
          ${counts.high ? `<span class="badge badge-high">${counts.high} high</span>` : ''}
          ${counts.medium ? `<span class="badge badge-medium">${counts.medium} medium</span>` : ''}
          ${counts.info ? `<span class="badge badge-info">${counts.info} info</span>` : ''}
        </div>
      </div>
      <div class="issue-list">${cardsHtml}</div>
    </section>
  `;
}

function renderGovernanceSection(m) {
  const { governance, summary } = m;

  const directorsHtml = governance.directors.length
    ? governance.directors
        .map(
          (d) => `
        <li>
          <div>
            <div class="clean-list-title">${escapeHtml(d.name)}</div>
            <div class="clean-list-sub">Joined ${d.joined ? escapeHtml(formatDate(d.joined)) : 'Unknown'}${d.left ? ` · Left ${escapeHtml(formatDate(d.left))}` : ' · Present'}</div>
          </div>
          <span class="badge ${d.status === 'Active' ? 'badge-profit' : 'badge-info'}">${escapeHtml(d.status)}</span>
        </li>`
        )
        .join('')
    : '<li><span class="clean-list-sub">No director filings found.</span></li>';

  const capitalItems = [];
  if (governance.incRecord) {
    capitalItems.push(`
      <li>
        <div>
          <div class="clean-list-title">Initial Share Capital</div>
          <div class="clean-list-sub">${escapeHtml(governance.incRecord.id)} · ${escapeHtml(formatDate(governance.incRecord.filedDate.iso))}</div>
        </div>
        <span class="mono" style="font-weight:600;">${escapeHtml(formatMoney(governance.incRecord.capitalInr, state.displayUnit))}</span>
      </li>`);
  }
  for (const a of governance.allotments) {
    const pps = a.shares && a.raisedInr ? ` (${formatExactInr(a.raisedInr / a.shares)}/share)` : '';
    capitalItems.push(`
      <li>
        <div>
          <div class="clean-list-title">Share Allotment · ${(a.shares || 0).toLocaleString('en-IN')} shares${escapeHtml(pps)}</div>
          <div class="clean-list-sub">${escapeHtml(a.id)} · ${escapeHtml(formatDate(a.filedDate.iso))}</div>
        </div>
        <span class="mono" style="font-weight:600;color:var(--profit);">${escapeHtml(formatMoney(a.raisedInr, state.displayUnit))}</span>
      </li>`);
  }
  for (const l of governance.loansRegistered) {
    const matchingRepaid = governance.loansRepaid.find((r) => r.lender === l.lender && r.amountInr === l.amountInr);
    const hasConflict = matchingRepaid?.flags.includes('date-conflict');
    capitalItems.push(`
      <li>
        <div>
          <div class="clean-list-title">Loan Registered · ${escapeHtml(l.lender || 'Lender')}</div>
          <div class="clean-list-sub">${escapeHtml(l.id)} · ${escapeHtml(formatDate(l.filedDate.iso))}${hasConflict ? ` · Repayment ${escapeHtml(matchingRepaid.id)} date flagged` : matchingRepaid ? ` · Repaid ${escapeHtml(formatDate(matchingRepaid.filedDate.iso))}` : ''}</div>
        </div>
        <div style="text-align:right;">
          <div class="mono" style="font-weight:600;">${escapeHtml(formatMoney(l.amountInr, state.displayUnit))}</div>
          ${hasConflict ? '<span class="badge badge-critical" style="margin-top:2px;">Date conflict</span>' : matchingRepaid ? '<span class="badge badge-profit" style="margin-top:2px;">Repaid</span>' : '<span class="badge badge-info" style="margin-top:2px;">Open</span>'}
        </div>
      </li>`);
  }

  const shHtml = governance.shareholderTimeline.length
    ? governance.shareholderTimeline
        .map((s) => `<span class="meta-pill"><strong class="mono">FY ${escapeHtml(s.fy)}</strong>: ${s.count}</span>`)
        .join('')
    : '<span class="clean-list-sub">No Annual returns available.</span>';

  return `
    <section id="governance" class="section two-col" aria-label="Directors, capital, and shareholders">
      <div class="card">
        <p class="section-kicker">Leadership &amp; Ownership</p>
        <h2 class="sub-heading">Board of directors</h2>
        <ul class="clean-list">${directorsHtml}</ul>

        <div style="margin-top:18px;padding-top:14px;border-top:1px solid var(--border);">
          <div class="kpi-label" style="margin-bottom:8px;">Shareholders recorded in Annual returns</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">${shHtml}</div>
          ${summary.missingReturnFYs.length ? `<p class="filing-note-line" style="margin-top:8px;">No Annual return in extract for ${summary.missingReturnFYs.length} FY${summary.missingReturnFYs.length > 1 ? 's' : ''}: ${escapeHtml(summary.missingReturnFYs.map((fy) => `FY ${fy}`).join(', '))}.</p>` : ''}
        </div>
      </div>

      <div class="card">
        <p class="section-kicker">Funding &amp; Debt</p>
        <h2 class="sub-heading">Capital &amp; loan events</h2>
        <ul class="clean-list">${capitalItems.join('') || '<li><span class="clean-list-sub">No capital or loan filings found.</span></li>'}</ul>
      </div>
    </section>
  `;
}

function renderAuditSection(m) {
  return `
    <section id="audit-table" class="section card" aria-labelledby="audit-heading">
      <div class="section-header">
        <div>
          <p class="section-kicker">Full traceability</p>
          <h2 id="audit-heading" class="section-title">All raw filings ledger (${m.allRecords.length})</h2>
          <p class="section-subtitle">Includes dropped duplicates and superseded revisions dimmed out so CAs and lawyers can reconcile every single input row.</p>
        </div>
        <button type="button" id="export-clean-json" class="btn btn-sm">Download cleaned JSON</button>
      </div>

      <div class="table-controls">
        <input id="audit-search" class="search-input" type="search" placeholder="Search ID, form, FY, lender, name…" value="${escapeHtml(state.auditQuery)}" aria-label="Search filings ledger" />
        <select id="audit-status-filter" class="btn btn-sm" aria-label="Filter by status" style="border-radius:999px;padding-right:12px;">
          <option value="all" ${state.auditStatusFilter === 'all' ? 'selected' : ''}>All rows (${m.allRecords.length})</option>
          <option value="active" ${state.auditStatusFilter === 'active' ? 'selected' : ''}>Active only (${m.summary.uniqueCount})</option>
          <option value="flagged" ${state.auditStatusFilter === 'flagged' ? 'selected' : ''}>Flagged (${m.allRecords.filter((r) => r.flags.length > 0).length})</option>
          <option value="dropped" ${state.auditStatusFilter === 'dropped' ? 'selected' : ''}>Duplicate / superseded (${m.summary.duplicateCount + m.summary.supersededCount})</option>
        </select>
      </div>

      <div class="table-wrap" id="audit-table-container">
        ${buildAuditTableHtml(m)}
      </div>
    </section>
  `;
}

function updateAuditTableOnly() {
  const container = document.getElementById('audit-table-container');
  if (container && state.model?.ok) {
    container.innerHTML = buildAuditTableHtml(state.model);
  }
}

function buildAuditTableHtml(m) {
  const q = state.auditQuery.trim().toLowerCase();
  const rows = m.allRecords.filter((r) => {
    if (state.auditStatusFilter === 'active' && r.status !== 'active') return false;
    if (state.auditStatusFilter === 'flagged' && r.flags.length === 0) return false;
    if (state.auditStatusFilter === 'dropped' && r.status === 'active') return false;
    if (!q) return true;
    const hay = `${r.id} ${r.form} ${r.financialYear || ''} ${r.filedDate.raw || ''} ${r.lender || ''} ${r.name || ''} ${r.note || ''} ${(r.directors || []).join(' ')}`.toLowerCase();
    return hay.includes(q);
  });

  if (!rows.length) {
    return '<div style="padding:20px;text-align:center;color:var(--ink-muted);">No matching filings found.</div>';
  }

  const body = rows
    .map((r) => {
      const trCls =
        r.status === 'duplicate' || r.status === 'superseded'
          ? 'row-dropped'
          : r.flags.includes('date-conflict')
          ? 'row-conflict'
          : r.flags.includes('suspect-unit')
          ? 'row-suspect'
          : '';

      let statusBadges = '<span class="badge badge-profit">Active</span>';
      if (r.status === 'duplicate') statusBadges = '<span class="badge badge-high">Duplicate dropped</span>';
      else if (r.status === 'superseded') statusBadges = `<span class="badge badge-info">Superseded → ${escapeHtml(r.supersededBy)}</span>`;
      else if (r.flags.includes('suspect-unit')) statusBadges = '<span class="badge badge-critical">Suspect unit</span>';
      else if (r.flags.includes('date-conflict')) statusBadges = '<span class="badge badge-critical">Date conflict</span>';
      else if (r.flags.includes('revised')) statusBadges = '<span class="badge badge-revised">Revised</span>';

      const amtCol =
        r.formKey === 'accounts'
          ? `${formatMoney(r.revenueInr, state.displayUnit)}<br><span style="font-size:11px;color:var(--ink-muted);">P: ${formatMoney(r.profitInr, state.displayUnit)}</span>`
          : r.raisedInr != null
          ? formatMoney(r.raisedInr, state.displayUnit)
          : r.amountInr != null
          ? formatMoney(r.amountInr, state.displayUnit)
          : r.capitalInr != null
          ? formatMoney(r.capitalInr, state.displayUnit)
          : r.shareholders != null
          ? `${r.shareholders} sh.`
          : '—';

      const rawDateNote =
        r.filedDate.format === 'dmy'
          ? `<br><span style="font-size:11px;color:var(--warn);">raw: ${escapeHtml(r.filedDate.raw)}</span>`
          : '';

      return `
        <tr class="${trCls}">
          <td><span class="filing-id">${escapeHtml(r.id)}</span></td>
          <td><span class="filing-form-label" style="font-weight:500;">${escapeHtml(r.form)}</span>${r.note ? `<br><span style="font-size:11px;color:var(--ink-muted);">${escapeHtml(r.note)}</span>` : ''}</td>
          <td class="mono" style="white-space:nowrap;">${r.filedDate.valid ? escapeHtml(formatDate(r.filedDate.iso)) : escapeHtml(String(r.filedDate.raw || 'Invalid'))}${rawDateNote}</td>
          <td class="mono" style="white-space:nowrap;">${r.financialYear ? `FY ${escapeHtml(r.financialYear)}` : '—'}${r.fyDerived ? '<br><span style="font-size:10.5px;color:var(--ink-muted);">derived</span>' : ''}</td>
          <td class="num-col">${amtCol}</td>
          <td>${statusBadges}</td>
        </tr>`;
    })
    .join('');

  return `
    <table>
      <thead>
        <tr>
          <th>ID</th>
          <th>Form</th>
          <th>Filed Date</th>
          <th>FY</th>
          <th style="text-align:right;">Value (${state.displayUnit === 'crores' ? 'Cr' : 'L'})</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>${body}</tbody>
    </table>
  `;
}

init();
