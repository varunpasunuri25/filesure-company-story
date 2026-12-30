/**
 * Formatting, escaping, and unit-conversion helpers.
 * Pure functions — safe to import in both browser ES modules and Node tests.
 */

export const UNIT_FACTORS = {
  rupees: 1,
  rupee: 1,
  inr: 1,
  thousands: 1e3,
  thousand: 1e3,
  lakhs: 1e5,
  lakh: 1e5,
  crores: 1e7,
  crore: 1e7,
};

const MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/**
 * Escapes HTML special characters before injecting untrusted JSON strings into DOM.
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Formats an ISO date string (YYYY-MM-DD) as "11 Jul 2016".
 */
export function formatDate(isoDate) {
  if (!isoDate || typeof isoDate !== 'string') return 'Unknown date';
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  const [, y, m, d] = match;
  const monthIdx = Number(m) - 1;
  if (monthIdx < 0 || monthIdx > 11) return isoDate;
  return `${Number(d)} ${MONTHS_SHORT[monthIdx]} ${y}`;
}

/**
 * Formats an INR value in either Lakhs ('lakhs') or Crores ('crores'),
 * using Indian digit grouping.
 */
export function formatMoney(amountInr, displayUnit = 'lakhs', options = {}) {
  const { showSign = false, decimals = null } = options;
  if (amountInr === null || amountInr === undefined || Number.isNaN(Number(amountInr))) {
    return '—';
  }
  const num = Number(amountInr);
  const abs = Math.abs(num);
  const isCrores = displayUnit === 'crores';
  const divisor = isCrores ? 1e7 : 1e5;
  const suffix = isCrores ? 'Cr' : 'L';
  const val = abs / divisor;

  let digits = decimals;
  if (digits === null) {
    if (isCrores) {
      digits = val >= 100 ? 1 : 2;
    } else {
      digits = val >= 1000 ? 1 : val >= 10 ? 1 : 2;
    }
  }

  const formatted = val.toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

  const sign = num < 0 ? '−' : showSign && num > 0 ? '+' : '';
  return `${sign}₹${formatted} ${suffix}`;
}

/**
 * Compact axis label without currency symbol, e.g. "1.1K L" or "12 Cr".
 */
export function formatAxisTick(amountInr, displayUnit = 'lakhs') {
  if (amountInr === 0) return '0';
  const divisor = displayUnit === 'crores' ? 1e7 : 1e5;
  const val = amountInr / divisor;
  const abs = Math.abs(val);
  if (abs >= 1000) {
    return `${(val).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
  }
  if (abs >= 10) {
    return `${val.toFixed(0)}`;
  }
  return `${val.toFixed(1)}`;
}

/**
 * Formats exact INR using Indian grouping (e.g. "₹1,20,00,000").
 */
export function formatExactInr(amountInr) {
  if (amountInr === null || amountInr === undefined || Number.isNaN(Number(amountInr))) {
    return '—';
  }
  const num = Math.round(Number(amountInr));
  const sign = num < 0 ? '−' : '';
  return `${sign}₹${Math.abs(num).toLocaleString('en-IN')}`;
}

/**
 * Formats percentage with clean typographic minus sign.
 */
export function formatPercent(value, { showSign = false, decimals = 1 } = {}) {
  if (value === null || value === undefined || Number.isNaN(Number(value)) || !Number.isFinite(Number(value))) {
    return '—';
  }
  const num = Number(value);
  const sign = num < 0 ? '−' : showSign && num > 0 ? '+' : '';
  return `${sign}${Math.abs(num).toFixed(decimals)}%`;
}

/**
 * Formats a raw reported unit/value pair for transparent audit comparison.
 */
export function formatRawAmount(value, unit) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  const num = Number(value);
  const u = String(unit || 'rupees').toLowerCase();
  if (u === 'rupees' || u === 'rupee' || u === 'inr') {
    return `${formatExactInr(num)} (${u})`;
  }
  const sign = num < 0 ? '−' : '';
  return `${sign}${Math.abs(num).toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${u}`;
}

/**
 * Formats Indian FY string cleanly ("2016-17" -> "FY 2016-17").
 */
export function formatFY(fy) {
  if (!fy) return 'Undated FY';
  return fy.startsWith('FY ') ? fy : `FY ${fy}`;
}
