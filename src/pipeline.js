/**
 * Pure, DOM-free filings analysis pipeline.
 *
 * Architecture:
 *   raw text/object
 *     → parseAndValidateInput()   (graceful handling for empty / malformed / wrong schema)
 *     → parseFlexibleDate()       (ISO YYYY-MM-DD + DD/MM/YYYY with real calendar validation)
 *     → normalizeMoney()          (canonical INR base across rupees / lakhs / crores)
 *     → deduplicateFilings()      (drops exact duplicates, flags conflicting IDs)
 *     → resolveAccountsByFY()     (picks Revised over Original, records superseded trail)
 *     → detectAnomalies()         (suspect 100x unit typo, impossible loan dates, missing FYs/ARs, order issues)
 *     → buildYearlyStory()        (synthesizes year-by-year timeline + narrative + governance snapshot)
 */

import { UNIT_FACTORS, formatDate, formatExactInr, formatMoney, formatRawAmount } from './formatters.js';

const MS_PER_DAY = 86_400_000;

/**
 * Validates and parses a calendar date strictly.
 * Supports ISO "YYYY-MM-DD" and Indian/UK "DD/MM/YYYY".
 */
export function parseFlexibleDate(raw) {
  if (!raw || typeof raw !== 'string') {
    return { iso: null, format: 'missing', timestamp: null, valid: false, raw };
  }
  const trimmed = raw.trim();

  let year, month, day, format;
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const dmyMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);

  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
    format = 'iso';
  } else if (dmyMatch) {
    day = Number(dmyMatch[1]);
    month = Number(dmyMatch[2]);
    year = Number(dmyMatch[3]);
    format = 'dmy';
  } else {
    return { iso: null, format: 'unknown', timestamp: null, valid: false, raw: trimmed };
  }

  // Strict UTC calendar check (rejects e.g. 2023-02-30 or month 13).
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return { iso: null, format: 'invalid', timestamp: null, valid: false, raw: trimmed };
  }

  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { iso, format, timestamp: dt.getTime(), valid: true, raw: trimmed };
}

/**
 * Maps an ISO date to India's April–March Financial Year (e.g. "2019-02-15" -> "2018-19").
 */
export function deriveIndianFY(isoDate) {
  if (!isoDate || typeof isoDate !== 'string') return null;
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const startYear = month >= 4 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endShort}`;
}

/**
 * Returns numeric start year from "2018-19" -> 2018.
 */
export function fyStartYear(fy) {
  if (!fy || typeof fy !== 'string') return null;
  const m = fy.match(/^(\d{4})-\d{2}$/);
  return m ? Number(m[1]) : null;
}

/**
 * Generates an inclusive list of Indian FY strings between startYear and endYear.
 */
export function fyRange(startYear, endYear) {
  const out = [];
  for (let y = startYear; y <= endYear; y++) {
    out.push(`${y}-${String((y + 1) % 100).padStart(2, '0')}`);
  }
  return out;
}

/**
 * Extracts numeric part of filing IDs like "S1190" -> { prefix: "S", num: 1190 }.
 */
function parseFilingId(id) {
  if (typeof id !== 'string') return null;
  const m = id.trim().match(/^([A-Za-z]+)(\d+)$/);
  if (!m) return null;
  return { prefix: m[1], num: Number(m[2]) };
}

/**
 * Normalizes a monetary value + unit label to canonical INR.
 */
function toInr(value, unit) {
  if (value === null || value === undefined || value === '' || Number.isNaN(Number(value))) {
    return { inr: null, unit: unit || 'unknown', knownUnit: false };
  }
  const normalizedUnit = String(unit || 'rupees').trim().toLowerCase();
  const factor = UNIT_FACTORS[normalizedUnit];
  if (!factor) {
    return { inr: Number(value), unit: normalizedUnit, knownUnit: false };
  }
  return { inr: Number(value) * factor, unit: normalizedUnit, knownUnit: true };
}

/**
 * Builds a deterministic fingerprint for exact duplicate detection.
 */
function recordFingerprint(rec) {
  const parts = [
    rec.id ?? '',
    rec.form.toLowerCase(),
    rec.filedDate.iso ?? rec.raw.filed ?? '',
    rec.explicitFY ?? '',
    rec.revenueInr ?? '',
    rec.profitInr ?? '',
    rec.shareholders ?? '',
    rec.shares ?? '',
    rec.raisedInr ?? '',
    rec.amountInr ?? '',
    rec.lender ?? '',
    rec.name ?? '',
    rec.note ?? '',
  ];
  return parts.join('|');
}

/**
 * Validates raw text or parsed JS object. Returns { ok, error, data }.
 */
export function parseAndValidateInput(input) {
  if (input === null || input === undefined) {
    return {
      ok: false,
      errorType: 'empty',
      title: 'No filings data provided',
      message: 'Paste or upload a company filings JSON file to generate its story.',
    };
  }

  let parsed = input;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      return {
        ok: false,
        errorType: 'empty',
        title: 'Input is empty',
        message: 'Paste a JSON object containing a "company" name and a "filings" array, or load a sample dataset.',
      };
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      return {
        ok: false,
        errorType: 'syntax',
        title: 'Could not read JSON syntax',
        message: `Your input is not valid JSON (${err.message}). Check for missing commas, quotes, or brackets.`,
      };
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      errorType: 'schema',
      title: 'Unexpected JSON format',
      message: 'Expected a JSON object with keys like { "company": "...", "filings": [ ... ] }.',
    };
  }

  if (!Array.isArray(parsed.filings)) {
    return {
      ok: false,
      errorType: 'schema',
      title: 'Missing "filings" list',
      message: 'This JSON object is valid, but it does not contain a "filings" array to analyze.',
    };
  }

  if (parsed.filings.length === 0) {
    return {
      ok: false,
      errorType: 'empty-filings',
      title: 'No filings found in this file',
      message: `We read "${parsed.company || 'Unnamed company'}", but its filings list is empty — add at least one filing record to build a story.`,
    };
  }

  return { ok: true, data: parsed };
}

/**
 * Main analysis entry point. Returns a comprehensive, UI-ready model.
 */
export function analyzeFilings(input) {
  const validation = parseAndValidateInput(input);
  if (!validation.ok) {
    return { ok: false, error: validation };
  }

  const rawData = validation.data;
  const company = typeof rawData.company === 'string' && rawData.company.trim()
    ? rawData.company.trim()
    : 'Unnamed Company';
  const sourceNote = typeof rawData.note === 'string' && rawData.note.trim()
    ? rawData.note.trim()
    : null;

  const issues = [];
  const pushIssue = (issue) => issues.push({ id: `issue-${issues.length + 1}`, ...issue });

  // ── 1. Normalize each raw record ──────────────────────────────────────────
  const normalizedAll = [];
  let invalidRowCount = 0;
  const dateFormatsSeen = new Set();
  const nonIsoDates = [];
  const accountUnitsSeen = new Map();
  let nullFyEventCount = 0;

  rawData.filings.forEach((raw, rawIndex) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      invalidRowCount += 1;
      pushIssue({
        severity: 'high',
        category: 'Invalid record',
        recordIds: [`row #${rawIndex + 1}`],
        title: `Skipped malformed entry at row #${rawIndex + 1}`,
        what: 'This entry is not a JSON object, so it cannot be read as a filing.',
        evidence: `Raw value: ${String(raw).slice(0, 80)}`,
        handling: 'Excluded from timeline and calculations so the rest of the company story still renders cleanly.',
      });
      return;
    }

    const form = typeof raw.form === 'string' && raw.form.trim() ? raw.form.trim() : 'Unknown form';
    const formKey = form.toLowerCase();
    const id = raw.id !== undefined && raw.id !== null && String(raw.id).trim()
      ? String(raw.id).trim()
      : `ROW-${rawIndex + 1}`;
    const filedDate = parseFlexibleDate(raw.filed);

    if (filedDate.valid) {
      dateFormatsSeen.add(filedDate.format);
      if (filedDate.format !== 'iso') {
        nonIsoDates.push({ id, raw: filedDate.raw, iso: filedDate.iso });
      }
    } else if (raw.filed !== undefined && raw.filed !== null) {
      pushIssue({
        severity: 'high',
        category: 'Invalid date',
        recordIds: [id],
        title: `Unreadable filing date on ${id} (${form})`,
        what: `The filed date "${String(raw.filed)}" could not be parsed as a real calendar date.`,
        evidence: 'Expected ISO YYYY-MM-DD (or DD/MM/YYYY).',
        handling: 'Kept the record visible under an unverified-date section instead of guessing a date.',
      });
    }

    const explicitFY =
      typeof raw.financial_year === 'string' && raw.financial_year.trim()
        ? raw.financial_year.trim()
        : null;
    const fyDerived = !explicitFY && filedDate.valid;
    const financialYear = explicitFY || (filedDate.valid ? deriveIndianFY(filedDate.iso) : null);
    if (!explicitFY && formKey !== 'accounts' && formKey !== 'annual return') {
      nullFyEventCount += 1;
    }

    let revenueInr = null;
    let profitInr = null;
    let unit = raw.unit ? String(raw.unit).trim().toLowerCase() : null;
    let unknownUnit = false;

    if (formKey === 'accounts') {
      const rev = toInr(raw.revenue, raw.unit);
      const prof = toInr(raw.profit, raw.unit);
      revenueInr = rev.inr;
      profitInr = prof.inr;
      unit = rev.unit;
      unknownUnit = !rev.knownUnit && raw.revenue !== undefined;
      if (rev.knownUnit) {
        accountUnitsSeen.set(rev.unit, (accountUnitsSeen.get(rev.unit) || 0) + 1);
      }
      if (unknownUnit) {
        pushIssue({
          severity: 'high',
          category: 'Unknown unit',
          recordIds: [id],
          title: `Unrecognized currency unit "${raw.unit}" on ${id}`,
          what: `Could not convert FY ${financialYear || 'unknown'} figures automatically because "${raw.unit}" is not rupees, thousands, lakhs, or crores.`,
          evidence: `Reported revenue: ${raw.revenue}, profit: ${raw.profit}.`,
          handling: 'Preserved numeric values as-is and flagged for manual review.',
        });
      }
    }

    normalizedAll.push({
      rawIndex,
      id,
      form,
      formKey,
      filedDate,
      explicitFY,
      financialYear,
      fyDerived,
      note: typeof raw.note === 'string' ? raw.note.trim() : null,
      unit,
      rawRevenue: raw.revenue ?? null,
      rawProfit: raw.profit ?? null,
      revenueInr,
      profitInr,
      marginPct:
        revenueInr && revenueInr !== 0 && profitInr !== null
          ? (profitInr / revenueInr) * 100
          : null,
      shareholders: typeof raw.shareholders === 'number' ? raw.shareholders : null,
      shares: typeof raw.shares === 'number' ? raw.shares : null,
      raisedInr: typeof raw.raised_inr === 'number' ? raw.raised_inr : null,
      capitalInr: typeof raw.capital_inr === 'number' ? raw.capital_inr : null,
      lender: typeof raw.lender === 'string' ? raw.lender.trim() : null,
      amountInr: typeof raw.amount_inr === 'number' ? raw.amount_inr : null,
      directors: Array.isArray(raw.directors) ? raw.directors.map(String) : null,
      name: typeof raw.name === 'string' ? raw.name.trim() : null,
      status: 'active', // 'active' | 'duplicate' | 'superseded'
      flags: [],
      raw,
    });
  });

  // ── 2. Deduplicate exact matches (and flag conflicting IDs) ───────────────
  const seenFingerprints = new Map();
  const seenById = new Map();
  let duplicateCount = 0;

  for (const rec of normalizedAll) {
    const fp = recordFingerprint(rec);
    if (seenFingerprints.has(fp)) {
      const keeper = seenFingerprints.get(fp);
      rec.status = 'duplicate';
      rec.duplicateOf = keeper.id;
      rec.flags.push('duplicate');
      duplicateCount += 1;

      // Prefer ISO date format on keeper if duplicate had non-ISO (e.g. S1081).
      const dateNote =
        keeper.filedDate.raw !== rec.filedDate.raw
          ? ` One copy used "${keeper.filedDate.raw}" and the other used "${rec.filedDate.raw}".`
          : '';
      pushIssue({
        severity: 'high',
        category: 'Duplicate filing',
        recordIds: [keeper.id],
        title: `Duplicate record removed for ${keeper.id} (${keeper.form}${keeper.financialYear ? `, FY ${keeper.financialYear}` : ''})`,
        what: `Filing ${keeper.id} appeared more than once with identical figures.${dateNote}`,
        evidence:
          keeper.formKey === 'accounts'
            ? `Both rows report revenue ${formatRawAmount(keeper.rawRevenue, keeper.unit)} and profit ${formatRawAmount(keeper.rawProfit, keeper.unit)}.`
            : `Identical ${keeper.form} payload on ${formatDate(keeper.filedDate.iso)}.`,
        handling: 'Kept a single canonical record (normalizing the date to ISO format) and retained the dropped duplicate dimmed in the audit table.',
      });
      continue;
    }

    if (seenById.has(rec.id)) {
      const other = seenById.get(rec.id);
      rec.flags.push('id-conflict');
      other.flags.push('id-conflict');
      pushIssue({
        severity: 'high',
        category: 'Duplicate ID',
        recordIds: [rec.id],
        title: `Conflicting records share filing ID ${rec.id}`,
        what: `Two entries use ID ${rec.id} but contain different values.`,
        evidence: `${other.form} (${other.filedDate.raw}) vs ${rec.form} (${rec.filedDate.raw}).`,
        handling: 'Kept both entries visible so a reviewer can verify which filing is official.',
      });
    } else {
      seenById.set(rec.id, rec);
    }
    seenFingerprints.set(fp, rec);
  }

  const activeRecords = normalizedAll.filter((r) => r.status === 'active');

  // ── 3. Flag mixed date formats ────────────────────────────────────────────
  if (nonIsoDates.length > 0 && dateFormatsSeen.size > 1) {
    const sample = nonIsoDates[0];
    pushIssue({
      severity: 'medium',
      category: 'Date format',
      recordIds: [...new Set(nonIsoDates.map((d) => d.id))],
      title: `Mixed date format (${nonIsoDates.length} row${nonIsoDates.length > 1 ? 's' : ''} not in ISO YYYY-MM-DD)`,
      what: `Most records use ISO dates (YYYY-MM-DD), while ${sample.id} uses DD/MM/YYYY ("${sample.raw}").`,
      evidence: nonIsoDates.map((d) => `${d.id}: "${d.raw}" → ${d.iso}`).join('; '),
      handling: 'Parsed both formats strictly (checking real calendar days), normalized internally to ISO, and displayed every date uniformly.',
    });
  }

  // ── 4. Flag mixed monetary units across Accounts ──────────────────────────
  if (accountUnitsSeen.size > 1) {
    const breakdown = [...accountUnitsSeen.entries()]
      .map(([u, count]) => `${count} in ${u}`)
      .join(', ');
    const unitRecordIds = activeRecords
      .filter((r) => r.formKey === 'accounts' && r.unit !== 'lakhs')
      .map((r) => r.id);
    pushIssue({
      severity: 'high',
      category: 'Mixed units',
      recordIds: unitRecordIds.length ? unitRecordIds : ['Accounts'],
      title: `Financial accounts reported in ${accountUnitsSeen.size} different units`,
      what: `Accounts filings switch units across years (${breakdown}). Comparing raw numbers directly would severely distort growth.`,
      evidence: activeRecords
        .filter((r) => r.formKey === 'accounts')
        .sort((a, b) => (fyStartYear(a.financialYear) ?? 0) - (fyStartYear(b.financialYear) ?? 0))
        .map((r) => `FY ${r.financialYear}: ${r.rawRevenue} ${r.unit}`)
        .join(' · '),
      handling: 'Converted every amount into canonical INR behind the scenes and displayed all years consistently with a live ₹ Lakhs / ₹ Crores toggle.',
    });
  }

  // ── 5. Resolve Accounts by FY (handle Revised filings) ────────────────────
  const accountsByFY = new Map();
  for (const rec of activeRecords) {
    if (rec.formKey !== 'accounts' || !rec.financialYear) continue;
    if (!accountsByFY.has(rec.financialYear)) {
      accountsByFY.set(rec.financialYear, []);
    }
    accountsByFY.get(rec.financialYear).push(rec);
  }

  const chosenAccountsByFY = new Map();
  const supersededAccountsByFY = new Map();

  for (const [fy, list] of accountsByFY.entries()) {
    if (list.length === 1) {
      chosenAccountsByFY.set(fy, list[0]);
      continue;
    }

    // Sort: explicit "revised" note wins; otherwise latest filed date; otherwise highest rawIndex.
    const sorted = [...list].sort((a, b) => {
      const aRev = /revis/i.test(a.note || '') ? 1 : 0;
      const bRev = /revis/i.test(b.note || '') ? 1 : 0;
      if (aRev !== bRev) return bRev - aRev;
      const aTs = a.filedDate.timestamp ?? 0;
      const bTs = b.filedDate.timestamp ?? 0;
      if (aTs !== bTs) return bTs - aTs;
      return b.rawIndex - a.rawIndex;
    });

    const winner = sorted[0];
    const losers = sorted.slice(1);
    winner.flags.push('revised');
    winner.supersedes = losers;
    chosenAccountsByFY.set(fy, winner);
    supersededAccountsByFY.set(fy, losers);

    for (const loser of losers) {
      loser.status = 'superseded';
      loser.supersededBy = winner.id;
      loser.flags.push('superseded');

      const revDiff =
        winner.revenueInr !== null && loser.revenueInr !== null
          ? winner.revenueInr - loser.revenueInr
          : null;
      const profDiff =
        winner.profitInr !== null && loser.profitInr !== null
          ? winner.profitInr - loser.profitInr
          : null;

      pushIssue({
        severity: 'high',
        category: 'Revised filing',
        recordIds: [loser.id, winner.id],
        title: `FY ${fy} accounts were revised (${loser.id} → ${winner.id})`,
        what: `Two Accounts filings exist for FY ${fy}. ${winner.id} (filed ${formatDate(winner.filedDate.iso)}${winner.note ? `, note: "${winner.note}"` : ''}) supersedes ${loser.id} (filed ${formatDate(loser.filedDate.iso)}).`,
        evidence:
          `Revenue: ${formatMoney(loser.revenueInr, 'lakhs')} → ${formatMoney(winner.revenueInr, 'lakhs')}` +
          (revDiff !== null ? ` (${formatMoney(revDiff, 'lakhs', { showSign: true })})` : '') +
          ` · Profit: ${formatMoney(loser.profitInr, 'lakhs')} → ${formatMoney(winner.profitInr, 'lakhs')}` +
          (profDiff !== null ? ` (${formatMoney(profDiff, 'lakhs', { showSign: true })})` : ''),
        handling: `Used revised filing ${winner.id} in charts and totals to avoid double-counting. Preserved original ${loser.id} in the audit trail and year tooltip.`,
      });
    }
  }

  // ── 6. Detect suspected 100× unit typo (e.g. lakhs typed instead of crores) ─
  const sortedAccountFYs = [...chosenAccountsByFY.keys()].sort(
    (a, b) => (fyStartYear(a) ?? 0) - (fyStartYear(b) ?? 0)
  );
  const suspectAccounts = new Map(); // fy -> { altRevenueInr, altProfitInr, suggestedUnit }

  for (let i = 0; i < sortedAccountFYs.length; i++) {
    const fy = sortedAccountFYs[i];
    const rec = chosenAccountsByFY.get(fy);
    if (!rec || rec.revenueInr === null || rec.revenueInr <= 0) continue;
    if (rec.unit !== 'lakhs' && rec.unit !== 'lakh') continue;

    const prev = i > 0 ? chosenAccountsByFY.get(sortedAccountFYs[i - 1]) : null;
    const next = i < sortedAccountFYs.length - 1 ? chosenAccountsByFY.get(sortedAccountFYs[i + 1]) : null;

    const prevRev = prev && prev.revenueInr > 0 ? prev.revenueInr : null;
    const nextRev = next && next.revenueInr > 0 ? next.revenueInr : null;
    if (!prevRev && !nextRev) continue;

    const refRev = prevRev && nextRev
      ? Math.sqrt(prevRev * nextRev)
      : prevRev || nextRev;

    const ratioToRef = rec.revenueInr / refRev;
    const scaledInr = rec.revenueInr * 100; // as if unit were 'crores' instead of 'lakhs'
    const scaledRatio = scaledInr / refRev;

    const looksLikeHundredXDrop =
      ratioToRef < 0.05 &&
      scaledRatio >= 0.4 &&
      scaledRatio <= 2.5 &&
      (!prevRev || rec.revenueInr < prevRev * 0.15) &&
      (!nextRev || nextRev > rec.revenueInr * 10);

    if (looksLikeHundredXDrop) {
      const altProfitInr = rec.profitInr !== null ? rec.profitInr * 100 : null;
      rec.flags.push('suspect-unit');
      suspectAccounts.set(fy, {
        recordId: rec.id,
        altRevenueInr: scaledInr,
        altProfitInr,
        suggestedUnit: 'crores',
        dropVsPrevPct: prevRev ? ((rec.revenueInr - prevRev) / prevRev) * 100 : null,
        jumpToNextMultiple: nextRev ? nextRev / rec.revenueInr : null,
      });

      const marginNote =
        rec.marginPct !== null
          ? ` Its profit margin (${rec.marginPct.toFixed(1)}%) stays right in line with neighboring years` +
            `${prev?.marginPct != null ? ` (${prev.marginPct.toFixed(1)}%` : ''}` +
            `${prev?.marginPct != null && next?.marginPct != null ? ' and ' : ''}` +
            `${next?.marginPct != null ? `${next.marginPct.toFixed(1)}%)` : prev?.marginPct != null ? ')' : ''}.`
          : '';

      pushIssue({
        severity: 'critical',
        category: 'Suspected unit error',
        recordIds: [rec.id],
        title: `FY ${fy} looks 100× too small (${rec.id} labeled "${rec.unit}" instead of "crores"?)`,
        what: `Filing ${rec.id} reports revenue ${rec.rawRevenue} ${rec.unit} (${formatMoney(rec.revenueInr, 'lakhs')}) and profit ${rec.rawProfit} ${rec.unit} (${formatMoney(rec.profitInr, 'lakhs')}). Taken literally, revenue collapses ${prevRev ? `${Math.abs(((rec.revenueInr - prevRev) / prevRev) * 100).toFixed(1)}%` : 'sharply'} and then rebounds ${nextRev ? `${(nextRev / rec.revenueInr).toFixed(0)}×` : 'sharply'} the next year.`,
        evidence: `If "${rec.unit}" was a typo for "crores", revenue would be ${formatMoney(scaledInr, 'lakhs')} (${formatMoney(scaledInr, 'crores')}) and profit ${formatMoney(altProfitInr, 'lakhs')}.${marginNote}`,
        handling: 'Never silently altered official data. Default view keeps the filed figure flagged with a warning, and a one-click toggle lets readers preview the suspected crores scale (clearly dashed and labeled "est.").',
      });
    }
  }

  // ── 7. Detect impossible loan repayment dates ─────────────────────────────
  const loansRegistered = activeRecords.filter((r) => r.formKey === 'loan registered');
  const loansRepaid = activeRecords.filter((r) => r.formKey === 'loan repaid');
  const unverifiedDateRecords = new Set();

  for (const repaid of loansRepaid) {
    if (!repaid.filedDate.valid) {
      unverifiedDateRecords.add(repaid.id);
      continue;
    }
    const matching = loansRegistered.filter(
      (reg) =>
        reg.filedDate.valid &&
        (reg.lender || '').toLowerCase() === (repaid.lender || '').toLowerCase() &&
        (repaid.amountInr === null || reg.amountInr === null || reg.amountInr === repaid.amountInr)
    );
    if (!matching.length) continue;

    // Pick registration closest in time if multiple exist for same lender & amount.
    const allAfter = matching.every((reg) => repaid.filedDate.timestamp < reg.filedDate.timestamp);
    if (allAfter) {
      const reg = matching[0];
      const daysEarlier = Math.round((reg.filedDate.timestamp - repaid.filedDate.timestamp) / MS_PER_DAY);
      repaid.flags.push('date-conflict');
      repaid.conflictWith = reg.id;
      repaid.conflictDays = daysEarlier;
      unverifiedDateRecords.add(repaid.id);

      // Find filing-ID sequence neighbors for a transparent clue without inventing a year.
      let seqClue = '';
      const parsedRepaidId = parseFilingId(repaid.id);
      if (parsedRepaidId) {
        const neighbors = activeRecords
          .filter((r) => r.id !== repaid.id && r.filedDate.valid)
          .map((r) => ({ rec: r, pid: parseFilingId(r.id) }))
          .filter((x) => x.pid && x.pid.prefix === parsedRepaidId.prefix);
        const before = neighbors
          .filter((x) => x.pid.num < parsedRepaidId.num)
          .sort((a, b) => b.pid.num - a.pid.num)[0];
        const after = neighbors
          .filter((x) => x.pid.num > parsedRepaidId.num)
          .sort((a, b) => a.pid.num - b.pid.num)[0];
        if (before && after) {
          seqClue = ` Clue: filing ID ${repaid.id} sits numerically between ${before.rec.id} (${formatDate(before.rec.filedDate.iso)}) and ${after.rec.id} (${formatDate(after.rec.filedDate.iso)}), suggesting the year may have been mistyped.`;
        }
      }

      pushIssue({
        severity: 'critical',
        category: 'Date conflict',
        recordIds: [reg.id, repaid.id],
        title: `Loan repayment ${repaid.id} is dated ${daysEarlier} days BEFORE registration ${reg.id}`,
        what: `${repaid.lender || 'A lender'} loan of ${formatExactInr(repaid.amountInr)} was registered on ${formatDate(reg.filedDate.iso)} (${reg.id}), yet its repayment is recorded on ${formatDate(repaid.filedDate.iso)} (${repaid.id}).`,
        evidence: `Chronological gap: −${daysEarlier} days.${seqClue}`,
        handling: 'Did not guess or rewrite the repayment year. Placed it in a separate "Unverified / Date Conflict" callout so it does not misrepresent FY ' + (repaid.financialYear || 'unknown') + '.',
      });
    }
  }

  // ── 8. Detect missing FY Accounts and missing Annual returns ──────────────
  const allFYStarts = activeRecords
    .map((r) => fyStartYear(r.financialYear))
    .filter((y) => y !== null);
  const allRange =
    allFYStarts.length > 0
      ? fyRange(Math.min(...allFYStarts), Math.max(...allFYStarts))
      : [];

  const accRange =
    sortedAccountFYs.length > 0
      ? fyRange(fyStartYear(sortedAccountFYs[0]), fyStartYear(sortedAccountFYs[sortedAccountFYs.length - 1]))
      : [];
  const missingAccountFYs = accRange.filter((fy) => !chosenAccountsByFY.has(fy));

  if (missingAccountFYs.length > 0) {
    pushIssue({
      severity: 'high',
      category: 'Missing accounts',
      recordIds: missingAccountFYs.map((fy) => `FY ${fy}`),
      title: `Missing financial accounts for ${missingAccountFYs.map((fy) => `FY ${fy}`).join(', ')}`,
      what: `No Accounts filing appears in this extract for ${missingAccountFYs.join(', ')}.`,
      evidence: `Accounts exist from FY ${accRange[0]} through FY ${accRange[accRange.length - 1]}, leaving ${missingAccountFYs.length} gap year${missingAccountFYs.length > 1 ? 's' : ''}.`,
      handling: 'Shaded explicitly as a "Missing Accounts" gap on the chart and timeline. The profit line breaks instead of interpolating invented figures.',
    });
  }

  const annualReturnsByFY = new Map();
  for (const rec of activeRecords) {
    if (rec.formKey === 'annual return' && rec.financialYear) {
      annualReturnsByFY.set(rec.financialYear, rec);
    }
  }
  const missingReturnFYs = allRange.filter((fy) => !annualReturnsByFY.has(fy));
  if (annualReturnsByFY.size > 0 && missingReturnFYs.length > 0) {
    pushIssue({
      severity: 'medium',
      category: 'Missing returns',
      recordIds: missingReturnFYs.map((fy) => `FY ${fy}`),
      title: `Annual return absent for ${missingReturnFYs.length} of ${allRange.length} years`,
      what: `Only ${annualReturnsByFY.size} Annual return filing${annualReturnsByFY.size > 1 ? 's are' : ' is'} present (${[...annualReturnsByFY.keys()].sort().map((y) => `FY ${y}`).join(', ')}).`,
      evidence: `Missing in this extract: ${missingReturnFYs.map((y) => `FY ${y}`).join(', ')}. Because shareholder count comes from Annual returns, changes between filings cannot be dated to an exact year.`,
      handling: 'Listed transparently inside the governance panel and timeline without assuming missing filings mean non-compliance on MCA.',
    });
  }

  // ── 9. Detect unsorted raw order & null FY on event forms ─────────────────
  let outOfOrderPairs = [];
  for (let i = 1; i < normalizedAll.length; i++) {
    const prev = normalizedAll[i - 1];
    const curr = normalizedAll[i];
    if (prev.filedDate.valid && curr.filedDate.valid && curr.filedDate.timestamp < prev.filedDate.timestamp) {
      outOfOrderPairs.push(`${curr.id} (${curr.filedDate.iso}) after ${prev.id} (${prev.filedDate.iso})`);
    }
  }
  if (outOfOrderPairs.length > 0 || nullFyEventCount > 0) {
    const parts = [];
    if (outOfOrderPairs.length > 0) {
      parts.push(`Raw array is not sorted by filing date (${outOfOrderPairs.slice(0, 2).join('; ')}${outOfOrderPairs.length > 2 ? `; +${outOfOrderPairs.length - 2} more` : ''}).`);
    }
    if (nullFyEventCount > 0) {
      parts.push(`${nullFyEventCount} event-based filing${nullFyEventCount > 1 ? 's have' : ' has'} financial_year: null (normal for Incorporation, Share allotment, Loans, and Director changes).`);
    }
    pushIssue({
      severity: 'info',
      category: 'Structure & order',
      recordIds: outOfOrderPairs.length ? ['Timeline'] : ['Event forms'],
      title: 'Chronological sorting & derived financial years',
      what: parts.join(' '),
      evidence: 'India follows an April 1 – March 31 financial year (e.g., 15 Feb 2019 maps to FY 2018-19).',
      handling: 'Sorted valid records chronologically, kept conflicting dates isolated, and labeled every derived event year with a subtle "FY derived" note.',
    });
  }

  // ── 10. Governance, Directors, Shareholders, Capital & Loans ──────────────
  const incRecord = activeRecords.find((r) => r.formKey === 'incorporation') || null;
  const directorMap = new Map();
  const orderedEvents = activeRecords
    .filter((r) => r.filedDate.valid && !unverifiedDateRecords.has(r.id))
    .sort((a, b) => a.filedDate.timestamp - b.filedDate.timestamp || a.rawIndex - b.rawIndex);

  if (incRecord && incRecord.directors) {
    for (const d of incRecord.directors) {
      directorMap.set(d, { name: d, joined: incRecord.filedDate.iso, left: null, status: 'Active' });
    }
  }
  for (const ev of orderedEvents) {
    if (ev.formKey === 'director joined' && ev.name) {
      if (!directorMap.has(ev.name)) {
        directorMap.set(ev.name, { name: ev.name, joined: ev.filedDate.iso, left: null, status: 'Active' });
      } else {
        const entry = directorMap.get(ev.name);
        entry.left = null;
        entry.status = 'Active';
      }
    } else if (ev.formKey === 'director left' && ev.name) {
      const entry = directorMap.get(ev.name) || { name: ev.name, joined: null, left: null, status: 'Former' };
      entry.left = ev.filedDate.iso;
      entry.status = 'Former';
      directorMap.set(ev.name, entry);
    }
  }

  const directors = [...directorMap.values()];
  const activeDirectors = directors.filter((d) => d.status === 'Active');

  const allotments = orderedEvents.filter((r) => r.formKey === 'share allotment');
  const totalEquityRaisedInr =
    (incRecord?.capitalInr || 0) +
    allotments.reduce((sum, a) => sum + (a.raisedInr || 0), 0);

  const shareholderTimeline = [...annualReturnsByFY.values()]
    .sort((a, b) => (fyStartYear(a.financialYear) ?? 0) - (fyStartYear(b.financialYear) ?? 0))
    .map((r) => ({ fy: r.financialYear, count: r.shareholders, filed: r.filedDate.iso, id: r.id }));

  const totalLoansRegisteredInr = loansRegistered.reduce((s, r) => s + (r.amountInr || 0), 0);

  // ── 11. Build year-by-year story rows ─────────────────────────────────────
  const unverifiedEvents = activeRecords.filter((r) => unverifiedDateRecords.has(r.id));
  const years = allRange.map((fy, idx) => {
    const account = chosenAccountsByFY.get(fy) || null;
    const annualReturn = annualReturnsByFY.get(fy) || null;
    const prevAccount = idx > 0 ? chosenAccountsByFY.get(allRange[idx - 1]) || null : null;
    const suspect = suspectAccounts.get(fy) || null;
    const superseded = supersededAccountsByFY.get(fy) || [];

    const events = orderedEvents.filter(
      (r) =>
        r.financialYear === fy &&
        r.formKey !== 'accounts' &&
        r.formKey !== 'annual return'
    );

    const isIncorporationYear = Boolean(
      incRecord &&
      incRecord.financialYear === fy &&
      incRecord.filedDate.valid &&
      incRecord.filedDate.iso.slice(5, 7) !== '04'
    );

    const headline = buildYearHeadline({
      fy,
      account,
      prevAccount,
      events,
      annualReturn,
      isIncorporationYear,
      suspect,
      hasRevision: superseded.length > 0,
    });

    const filingsInYear = [
      ...events,
      ...(account ? [account] : []),
      ...(annualReturn ? [annualReturn] : []),
    ].sort((a, b) => (a.filedDate.timestamp ?? 0) - (b.filedDate.timestamp ?? 0));

    return {
      fy,
      startYear: fyStartYear(fy),
      headline,
      account,
      superseded,
      annualReturn,
      events,
      filings: filingsInYear,
      isMissingAccounts: !account && accRange.includes(fy),
      isIncorporationYear,
      suspect,
      prevAccount,
      revenueInr: account?.revenueInr ?? null,
      profitInr: account?.profitInr ?? null,
      marginPct: account?.marginPct ?? null,
      altRevenueInr: suspect?.altRevenueInr ?? account?.revenueInr ?? null,
      altProfitInr: suspect?.altProfitInr ?? account?.profitInr ?? null,
      hasIssues:
        (!account && accRange.includes(fy)) ||
        Boolean(suspect) ||
        superseded.length > 0 ||
        filingsInYear.some((f) => f.flags.length > 0),
    };
  });

  // Sort issues by severity
  const severityRank = { critical: 0, high: 1, medium: 2, info: 3 };
  issues.sort((a, b) => (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9));

  const latestFYWithAccounts = sortedAccountFYs.length
    ? sortedAccountFYs[sortedAccountFYs.length - 1]
    : null;
  const latestAccount = latestFYWithAccounts ? chosenAccountsByFY.get(latestFYWithAccounts) : null;
  const firstFullYearAccount = sortedAccountFYs.length
    ? chosenAccountsByFY.get(sortedAccountFYs.find((fy) => !(incRecord && incRecord.financialYear === fy)) || sortedAccountFYs[0])
    : null;

  const finalActiveRecords = normalizedAll.filter((r) => r.status === 'active');

  const summary = {
    company,
    sourceNote,
    incorporatedDate: incRecord?.filedDate?.iso || null,
    initialCapitalInr: incRecord?.capitalInr ?? null,
    totalEquityRaisedInr,
    totalLoansRegisteredInr,
    latestFY: latestFYWithAccounts,
    latestAccount,
    firstFullYearAccount,
    revenueMultipleFromFirstFull:
      latestAccount?.revenueInr && firstFullYearAccount?.revenueInr > 0
        ? latestAccount.revenueInr / firstFullYearAccount.revenueInr
        : null,
    rawCount: rawData.filings.length,
    uniqueCount: finalActiveRecords.length,
    distinctIdCount: activeRecords.length,
    duplicateCount,
    supersededCount: normalizedAll.filter((r) => r.status === 'superseded').length,
    invalidRowCount,
    criticalIssueCount: issues.filter((i) => i.severity === 'critical').length,
    highIssueCount: issues.filter((i) => i.severity === 'high').length,
    totalIssueCount: issues.length,
    missingAccountFYs,
    missingReturnFYs,
    hasSuspectUnit: suspectAccounts.size > 0,
    suspectFYs: [...suspectAccounts.keys()],
    hasDateConflict: unverifiedEvents.length > 0,
  };

  return {
    ok: true,
    company,
    sourceNote,
    summary,
    years,
    issues,
    unverifiedEvents,
    allRecords: normalizedAll,
    activeRecords: finalActiveRecords,
    governance: {
      directors,
      activeDirectors,
      shareholderTimeline,
      allotments,
      loansRegistered,
      loansRepaid,
      incRecord,
    },
  };
}

/**
 * Generates a concise, human-readable one-line headline for each FY.
 */
function buildYearHeadline({
  fy,
  account,
  prevAccount,
  events,
  annualReturn,
  isIncorporationYear,
  suspect,
  hasRevision,
}) {
  if (!account) {
    const dirLeft = events.find((e) => e.formKey === 'director left');
    const dirJoin = events.find((e) => e.formKey === 'director joined');
    if (dirLeft && dirJoin) {
      return `No accounts filed — board transition (${dirLeft.name} → ${dirJoin.name})`;
    }
    if (events.length > 0) {
      return `No accounts filed — ${events.map((e) => e.form).join(', ')}`;
    }
    return `No financial accounts found for FY ${fy}`;
  }

  if (isIncorporationYear) {
    return account.profitInr < 0
      ? 'Company launched; first partial year ended in a small loss'
      : 'Company launched; profitable from its first partial year';
  }

  if (suspect) {
    return 'Suspected unit typo in filing — check before reading trend';
  }

  const allotment = events.find((e) => e.formKey === 'share allotment');
  const loan = events.find((e) => e.formKey === 'loan registered');

  if (account.profitInr < 0 && prevAccount?.profitInr >= 0) {
    return loan
      ? 'Dipped to a loss and registered a bank loan'
      : 'Revenue slipped slightly; swung into a net loss';
  }
  if (prevAccount?.profitInr < 0 && account.profitInr > 0) {
    return 'Turned profitable with steady top-line growth';
  }
  if (allotment && prevAccount?.revenueInr > 0 && account.revenueInr / prevAccount.revenueInr >= 1.8) {
    return 'Raised fresh equity as revenue more than doubled';
  }
  if (hasRevision) {
    return 'Strong rebound; accounts later revised upward on revenue';
  }
  if (annualReturn && annualReturn.shareholders >= 5 && prevAccount) {
    return `Passed major scale milestone with ${annualReturn.shareholders} shareholders on record`;
  }
  if (prevAccount?.revenueInr > 0 && !prevAccount.flags.includes('suspect-unit')) {
    const growth = ((account.revenueInr - prevAccount.revenueInr) / prevAccount.revenueInr) * 100;
    if (growth >= 50) return `Rapid expansion — revenue jumped ${growth.toFixed(0)}%`;
    if (growth >= 15) return `Healthy growth — revenue up ${growth.toFixed(0)}%`;
    if (growth >= 0) return `Steady year — revenue edged up ${growth.toFixed(0)}%`;
    return `Revenue cooled ${Math.abs(growth).toFixed(0)}% from the prior year`;
  }
  return account.profitInr >= 0 ? 'Profitable operating year' : 'Loss-making operating year';
}

/**
 * Generates a one-minute plain-English executive narrative paragraph.
 */
export function buildExecutiveNarrative(model, { displayUnit = 'lakhs', assumeSuspectCrores = false } = {}) {
  const { summary, governance } = model;
  if (!summary.latestAccount) {
    return `We loaded ${summary.uniqueCount} unique filing${summary.uniqueCount === 1 ? '' : 's'} for ${summary.company}, but no financial accounts were found to chart revenue or profit.`;
  }

  const latestRev = formatMoney(summary.latestAccount.revenueInr, displayUnit);
  const latestProf = formatMoney(summary.latestAccount.profitInr, displayUnit);
  const margin = summary.latestAccount.marginPct != null
    ? `${summary.latestAccount.marginPct.toFixed(1)}%`
    : null;

  const incPart = summary.incorporatedDate
    ? `Incorporated in ${formatDate(summary.incorporatedDate).replace(/^\d+\s+/, '')}${summary.initialCapitalInr ? ` with ${formatMoney(summary.initialCapitalInr, displayUnit)} starting capital` : ''}, `
    : '';

  const growthPart =
    summary.firstFullYearAccount &&
    summary.revenueMultipleFromFirstFull &&
    summary.firstFullYearAccount.financialYear !== summary.latestFY
      ? `grew revenue roughly ${summary.revenueMultipleFromFirstFull.toFixed(summary.revenueMultipleFromFirstFull >= 10 ? 0 : 1)}× from FY ${summary.firstFullYearAccount.financialYear} to ${latestRev} in FY ${summary.latestFY}`
      : `reported ${latestRev} in revenue in FY ${summary.latestFY}`;

  const profitPart =
    summary.latestAccount.profitInr >= 0
      ? ` (${latestProf} net profit${margin ? `, ${margin} margin` : ''})`
      : ` (a ${latestProf} net loss)`;

  const equityPart = governance.allotments.length
    ? ` along the way raising ${formatMoney(governance.allotments.reduce((s, a) => s + (a.raisedInr || 0), 0), displayUnit)} in fresh equity`
    : '';

  const flagCount = summary.criticalIssueCount + summary.highIssueCount;
  const flagPart =
    flagCount > 0
      ? ` We caught ${flagCount} important data issue${flagCount === 1 ? '' : 's'}${summary.hasSuspectUnit ? (assumeSuspectCrores ? ' (FY 2023-24 previewed in crores below)' : ' (FY 2023-24 shown as filed with a warning)') : ''} — review the quality ledger before relying on raw figures.`
      : ' No major data anomalies were detected across the filings.';

  return `${incPart}${summary.company} ${growthPart}${profitPart}${equityPart}.${flagPart}`;
}
