/**
 * Pure SVG interactive chart renderer (zero external charting dependencies).
 * Supports:
 *   1. Revenue (bars) + Net Profit (line with markers) — breaks cleanly across missing FYs
 *   2. Net Profit Margin % (diverging bars around 0%) — highlights margin continuity on suspect year
 */

import {
  escapeHtml,
  formatAxisTick,
  formatMoney,
  formatPercent,
  formatRawAmount,
} from './formatters.js';

function niceBounds(minVal, maxVal) {
  const safeMin = Math.min(0, minVal);
  const safeMax = Math.max(0, maxVal);
  const range = safeMax - safeMin || 1;
  const roughStep = range / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / mag;
  let step;
  if (norm <= 1) step = 1 * mag;
  else if (norm <= 2) step = 2 * mag;
  else if (norm <= 2.5) step = 2.5 * mag;
  else if (norm <= 5) step = 5 * mag;
  else step = 10 * mag;

  const niceMin = Math.floor(safeMin / step) * step;
  const niceMax = Math.ceil(safeMax / step) * step;
  const ticks = [];
  for (let v = niceMin; v <= niceMax + step * 0.001; v += step) {
    ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return { min: niceMin, max: niceMax, ticks };
}

/**
 * Generates HTML string for the Revenue & Profit or Net Margin % SVG chart.
 * Returns { svgHtml, tooltipDataByIndex }.
 */
export function renderFinancialChart(years, options = {}) {
  const {
    displayUnit = 'lakhs',
    assumeSuspectCrores = false,
    chartMode = 'rev-profit',
  } = options;

  if (!years || years.length === 0) {
    return {
      svgHtml: '<p class="section-subtitle">No financial years available to chart.</p>',
      tooltipData: [],
    };
  }

  const count = years.length;
  const colWidth = Math.max(66, Math.min(92, Math.floor(780 / Math.max(count, 1))));
  const padLeft = 58;
  const padRight = 24;
  const padTop = 40;
  const padBottom = 44;
  const plotW = count * colWidth;
  const plotH = 260;
  const width = padLeft + plotW + padRight;
  const height = padTop + plotH + padBottom;

  const series = years.map((y) => {
    const useAlt = assumeSuspectCrores && y.suspect;
    const rev = y.account ? (useAlt ? y.altRevenueInr : y.revenueInr) : null;
    const prof = y.account ? (useAlt ? y.altProfitInr : y.profitInr) : null;
    const margin = y.account ? y.marginPct : null;
    return { year: y, rev, prof, margin, isEstimated: Boolean(useAlt) };
  });

  const tooltipData = series.map((s) => buildTooltipPayload(s, displayUnit, assumeSuspectCrores));

  if (chartMode === 'margin') {
    const values = series.map((s) => s.margin).filter((v) => v !== null && Number.isFinite(v));
    const bounds = niceBounds(
      values.length ? Math.min(...values, -5) : -10,
      values.length ? Math.max(...values, 10) : 15
    );
    const span = bounds.max - bounds.min || 1;
    const yOf = (val) => padTop + ((bounds.max - val) / span) * plotH;
    const yZero = yOf(0);

    const gridLines = bounds.ticks
      .map((t) => {
        const y = yOf(t);
        const cls = t === 0 ? 'chart-zero-line' : 'chart-grid-line';
        return `
          <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${padLeft + plotW}" y2="${y.toFixed(1)}" class="${cls}" />
          <text x="${padLeft - 9}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="chart-axis-text">${t.toFixed(0)}%</text>
        `;
      })
      .join('');

    const bars = series
      .map((s, idx) => {
        const cx = padLeft + idx * colWidth + colWidth / 2;
        const barW = Math.min(38, colWidth * 0.56);
        const x = cx - barW / 2;
        const shortFy = s.year.fy.slice(2);

        if (s.year.isMissingAccounts || s.margin === null) {
          return `
            <g class="chart-bar-hit" data-idx="${idx}" tabindex="0" role="button" aria-label="FY ${escapeHtml(s.year.fy)} missing accounts">
              <rect class="chart-col-bg" x="${padLeft + idx * colWidth}" y="${padTop}" width="${colWidth}" height="${plotH}" fill="transparent" />
              <rect x="${x + 2}" y="${padTop + 4}" width="${barW - 4}" height="${plotH - 8}" rx="4" fill="url(#hatch-gap)" stroke="#cbc5b7" stroke-dasharray="3 3" />
              <text x="${cx}" y="${padTop + plotH / 2 + 4}" text-anchor="middle" font-size="10" font-weight="600" fill="#6e7585" transform="rotate(-90 ${cx} ${padTop + plotH / 2 + 4})">No accounts</text>
              <text x="${cx}" y="${height - 16}" text-anchor="middle" class="chart-fy-label">${escapeHtml(shortFy)}</text>
            </g>
          `;
        }

        const yVal = yOf(s.margin);
        const top = Math.min(yVal, yZero);
        const h = Math.max(2, Math.abs(yZero - yVal));
        const isPos = s.margin >= 0;
        const isSuspect = Boolean(s.year.suspect);
        const fill = isSuspect ? '#fde7c3' : isPos ? '#0d7a5f' : '#b5362a';
        const stroke = isSuspect ? '#a65208' : 'none';
        const labelY = isPos ? top - 6 : top + h + 13;
        const badgeY = isPos ? labelY - 19 : labelY + 14;

        return `
          <g class="chart-bar-hit" data-idx="${idx}" tabindex="0" role="button" aria-label="FY ${escapeHtml(s.year.fy)} margin ${formatPercent(s.margin)}">
            <rect class="chart-col-bg" x="${padLeft + idx * colWidth}" y="${padTop}" width="${colWidth}" height="${plotH}" fill="transparent" />
            <rect x="${x}" y="${top.toFixed(1)}" width="${barW}" height="${h.toFixed(1)}" rx="4"
              fill="${fill}" ${stroke !== 'none' ? `stroke="${stroke}" stroke-width="1.5" stroke-dasharray="3 2"` : ''} />
            <text x="${cx}" y="${labelY.toFixed(1)}" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="10.5" font-weight="600" fill="${isSuspect ? '#8a4306' : isPos ? '#0d7a5f' : '#b5362a'}">${formatPercent(s.margin)}</text>
            ${isSuspect ? `<circle cx="${cx}" cy="${Math.max(10, badgeY).toFixed(1)}" r="7" fill="#fef5e7" stroke="#a65208" stroke-width="1.2" /><text x="${cx}" y="${(Math.max(10, badgeY) + 3.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#a65208">!</text>` : ''}
            <text x="${cx}" y="${height - 16}" text-anchor="middle" class="chart-fy-label">${escapeHtml(shortFy)}</text>
          </g>
        `;
      })
      .join('');

    const svgHtml = `
      <svg class="chart-svg" viewBox="0 0 ${width} ${height}" style="min-width: ${Math.max(width, 520)}px" role="img" aria-label="Net profit margin percentage by financial year">
        <defs>
          <pattern id="hatch-gap" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="8" height="8" fill="#f7f5f0" />
            <line x1="0" y1="0" x2="0" y2="8" stroke="#dcd6c8" stroke-width="3" />
          </pattern>
        </defs>
        ${gridLines}
        ${bars}
        <text x="${padLeft + plotW / 2}" y="${height - 2}" text-anchor="middle" font-size="10.5" fill="#6e7585">Financial Year (Apr–Mar)</text>
      </svg>
    `;
    return { svgHtml, tooltipData };
  }

  // Default: Revenue (bars) + Profit (connected line with clean break at missing FY)
  const allVals = [];
  for (const s of series) {
    if (s.rev !== null) allVals.push(s.rev);
    if (s.prof !== null) allVals.push(s.prof);
  }
  const bounds = niceBounds(
    allVals.length ? Math.min(...allVals, 0) : -10,
    allVals.length ? Math.max(...allVals, 10) : 100
  );
  const span = bounds.max - bounds.min || 1;
  const yOf = (val) => padTop + ((bounds.max - val) / span) * plotH;
  const yZero = yOf(0);
  const unitLabel = displayUnit === 'crores' ? '₹ Cr' : '₹ L';

  const gridLines = bounds.ticks
    .map((t) => {
      const y = yOf(t);
      const cls = t === 0 ? 'chart-zero-line' : 'chart-grid-line';
      return `
        <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${padLeft + plotW}" y2="${y.toFixed(1)}" class="${cls}" />
        <text x="${padLeft - 9}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="chart-axis-text">${escapeHtml(formatAxisTick(t, displayUnit))}</text>
      `;
    })
    .join('');

  // Build profit line segments so missing FY creates a visible break instead of interpolating.
  const segments = [];
  let currentSeg = [];
  series.forEach((s, idx) => {
    if (s.prof === null || s.year.isMissingAccounts) {
      if (currentSeg.length) {
        segments.push(currentSeg);
        currentSeg = [];
      }
    } else {
      currentSeg.push({
        x: padLeft + idx * colWidth + colWidth / 2,
        y: yOf(s.prof),
        suspect: Boolean(s.year.suspect),
        est: s.isEstimated,
        prof: s.prof,
      });
    }
  });
  if (currentSeg.length) segments.push(currentSeg);

  const linePaths = segments
    .map((seg) => {
      if (seg.length < 2) return '';
      // Draw each adjacent pair so segment touching a suspect point can be dashed.
      return seg
        .slice(1)
        .map((pt, i) => {
          const prev = seg[i];
          const isDashed = prev.suspect || pt.suspect;
          return `<line x1="${prev.x.toFixed(1)}" y1="${prev.y.toFixed(1)}" x2="${pt.x.toFixed(1)}" y2="${pt.y.toFixed(1)}"
            stroke="${isDashed ? '#a65208' : '#0d7a5f'}"
            stroke-width="2.4"
            stroke-linecap="round"
            ${isDashed ? 'stroke-dasharray="4 3"' : ''} />`;
        })
        .join('');
    })
    .join('');

  const columns = series
    .map((s, idx) => {
      const cx = padLeft + idx * colWidth + colWidth / 2;
      const barW = Math.min(40, colWidth * 0.56);
      const x = cx - barW / 2;
      const shortFy = s.year.fy.slice(2);
      const isRevised = s.year.superseded.length > 0;
      const isSuspect = Boolean(s.year.suspect);

      if (s.year.isMissingAccounts || s.rev === null) {
        return `
          <g class="chart-bar-hit" data-idx="${idx}" tabindex="0" role="button" aria-label="FY ${escapeHtml(s.year.fy)} missing accounts">
            <rect class="chart-col-bg" x="${padLeft + idx * colWidth}" y="${padTop}" width="${colWidth}" height="${plotH}" fill="transparent" />
            <rect x="${x + 2}" y="${padTop + 4}" width="${barW - 4}" height="${plotH - 8}" rx="4" fill="url(#hatch-gap)" stroke="#cbc5b7" stroke-dasharray="3 3" />
            <text x="${cx}" y="${padTop + plotH / 2 + 4}" text-anchor="middle" font-size="10" font-weight="600" fill="#6e7585" transform="rotate(-90 ${cx} ${padTop + plotH / 2 + 4})">Missing</text>
            <text x="${cx}" y="${height - 16}" text-anchor="middle" class="chart-fy-label">${escapeHtml(shortFy)}</text>
          </g>
        `;
      }

      const yRev = yOf(s.rev);
      const revTop = Math.min(yRev, yZero);
      const revH = Math.max(2, Math.abs(yZero - yRev));
      const yProf = yOf(s.prof);
      const profColor = s.prof < 0 ? '#b5362a' : isSuspect ? '#a65208' : '#0d7a5f';

      const markerTopY = Math.max(12, revTop - 13);
      const statusBadge = isRevised
        ? `<g transform="translate(${cx}, ${markerTopY})"><circle r="7.5" fill="#eef4ff" stroke="#1d4ed8" stroke-width="1.2" /><text y="3.5" text-anchor="middle" font-size="9" font-weight="700" fill="#1d4ed8">R</text></g>`
        : isSuspect
        ? `<g transform="translate(${cx}, ${markerTopY})"><circle r="7.5" fill="#fef5e7" stroke="#a65208" stroke-width="1.2" /><text y="3.5" text-anchor="middle" font-size="9.5" font-weight="700" fill="#a65208">!</text></g>`
        : '';

      return `
        <g class="chart-bar-hit" data-idx="${idx}" tabindex="0" role="button" aria-label="FY ${escapeHtml(s.year.fy)} revenue ${escapeHtml(formatMoney(s.rev, displayUnit))}">
          <rect class="chart-col-bg" x="${padLeft + idx * colWidth}" y="${padTop}" width="${colWidth}" height="${plotH}" fill="transparent" />
          <rect x="${x}" y="${revTop.toFixed(1)}" width="${barW}" height="${revH.toFixed(1)}" rx="4"
            fill="${isSuspect ? (s.isEstimated ? 'url(#hatch-amber)' : '#fde7c3') : '#0f4c5c'}"
            fill-opacity="${isSuspect ? '1' : '0.92'}"
            ${isSuspect ? 'stroke="#a65208" stroke-width="1.5" stroke-dasharray="4 3"' : ''} />
          ${statusBadge}
          <circle cx="${cx}" cy="${yProf.toFixed(1)}" r="4.5"
            fill="${isSuspect ? '#fff' : profColor}"
            stroke="${profColor}" stroke-width="2" />
          <text x="${cx}" y="${height - 16}" text-anchor="middle" class="chart-fy-label" font-weight="${isSuspect ? '600' : '500'}">${escapeHtml(shortFy)}</text>
        </g>
      `;
    })
    .join('');

  const svgHtml = `
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}" style="min-width: ${Math.max(width, 540)}px" role="img" aria-label="Revenue and net profit by financial year in ${unitLabel}">
      <defs>
        <pattern id="hatch-gap" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="8" height="8" fill="#f7f5f0" />
          <line x1="0" y1="0" x2="0" y2="8" stroke="#dcd6c8" stroke-width="3" />
        </pattern>
        <pattern id="hatch-amber" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="8" height="8" fill="#fef5e7" />
          <line x1="0" y1="0" x2="0" y2="8" stroke="#f0c783" stroke-width="3" />
        </pattern>
      </defs>
      <text x="${padLeft - 9}" y="${padTop - 12}" text-anchor="end" font-family="IBM Plex Mono, monospace" font-size="10.5" fill="#6e7585">${escapeHtml(unitLabel)}</text>
      ${gridLines}
      ${columns}
      ${linePaths}
      ${series
        .map((s, idx) => {
          if (s.year.isMissingAccounts || s.prof === null) return '';
          const cx = padLeft + idx * colWidth + colWidth / 2;
          const yProf = yOf(s.prof);
          const isSuspect = Boolean(s.year.suspect);
          const profColor = s.prof < 0 ? '#b5362a' : isSuspect ? '#a65208' : '#0d7a5f';
          return `<circle cx="${cx}" cy="${yProf.toFixed(1)}" r="4.5" fill="${isSuspect ? '#fff' : profColor}" stroke="${profColor}" stroke-width="2" pointer-events="none" />`;
        })
        .join('')}
      <text x="${padLeft + plotW / 2}" y="${height - 2}" text-anchor="middle" font-size="10.5" fill="#6e7585">Financial Year (Apr–Mar)</text>
    </svg>
  `;

  return { svgHtml, tooltipData };
}

function buildTooltipPayload(s, displayUnit, assumeSuspectCrores) {
  const { year } = s;
  if (year.isMissingAccounts || !year.account) {
    return {
      title: `FY ${year.fy}`,
      badge: 'Missing',
      rows: [],
      note: 'No Accounts filing appears for this year. Line breaks cleanly instead of guessing values.',
    };
  }

  const rows = [
    ['Revenue', formatMoney(s.rev, displayUnit)],
    ['Net profit', formatMoney(s.prof, displayUnit)],
    ['Margin', formatPercent(year.marginPct)],
    ['As filed', `${formatRawAmount(year.account.rawRevenue, year.account.unit)} (${year.account.id})`],
  ];

  let note = null;
  if (year.suspect) {
    note = assumeSuspectCrores
      ? `Previewing as crores (${formatMoney(year.altRevenueInr, displayUnit)}). Raw filing says "${year.account.rawRevenue} ${year.account.unit}".`
      : `Suspect 100× unit typo: filed as "${year.account.rawRevenue} ${year.account.unit}". Toggle "Preview if crores" to inspect ${formatMoney(year.altRevenueInr, displayUnit)}.`;
  } else if (year.superseded.length > 0) {
    const orig = year.superseded[0];
    note = `Revised filing ${year.account.id} used. Original ${orig.id} reported ${formatMoney(orig.revenueInr, displayUnit)} rev / ${formatMoney(orig.profitInr, displayUnit)} profit.`;
  } else if (year.isIncorporationYear) {
    note = 'Partial first year following incorporation.';
  } else if (year.account.flags.includes('duplicate')) {
    note = 'Duplicate filing removed.';
  }

  return {
    title: `FY ${year.fy}`,
    badge: year.suspect ? 'Flagged' : year.superseded.length ? 'Revised' : year.isIncorporationYear ? 'Partial' : null,
    rows,
    note,
  };
}
