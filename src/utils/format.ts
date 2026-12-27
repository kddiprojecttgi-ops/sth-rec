import type { CurrencyCode, UserPreferences } from '../types/index.ts';

const MAX_FORMATTER_CACHE_SIZE = 32;
const numberFormatterCache = new Map<string, Intl.NumberFormat>();
const dateTimeFormatterCache = new Map<string, Intl.DateTimeFormat>();
const yearMonthFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getNumberFormatter(minFrac: number, maxFrac: number): Intl.NumberFormat {
  const key = `${minFrac}:${maxFrac}`;
  let formatter = numberFormatterCache.get(key);
  if (!formatter) {
    if (numberFormatterCache.size >= MAX_FORMATTER_CACHE_SIZE) {
      numberFormatterCache.clear();
    }
    formatter = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: minFrac,
      maximumFractionDigits: maxFrac,
    });
    numberFormatterCache.set(key, formatter);
  }
  return formatter;
}

function getDateTimeFormatter(timezone: string, timeFormat: UserPreferences['timeFormat']): Intl.DateTimeFormat {
  const tz = timezone || 'Asia/Yangon';
  const key = `${tz}:${timeFormat}`;
  let formatter = dateTimeFormatterCache.get(key);
  if (!formatter) {
    if (dateTimeFormatterCache.size >= MAX_FORMATTER_CACHE_SIZE) {
      dateTimeFormatterCache.clear();
    }
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: timeFormat === '12h',
    });
    dateTimeFormatterCache.set(key, formatter);
  }
  return formatter;
}

export function formatAmount(
  amount: number,
  currency: CurrencyCode,
  prefs: Pick<UserPreferences, 'decimalMode' | 'showCurrencySymbol'>
): string {
  const num = Number(amount) || 0;
  const formatted = formatPlainNumber(num, prefs.decimalMode);
  return prefs.showCurrencySymbol ? `${formatted} ${currency}` : formatted;
}

export function formatPlainNumber(amount: number, decimalMode: UserPreferences['decimalMode'] = 'auto'): string {
  const num = Number(amount) || 0;
  if (decimalMode === 'always') {
    return getNumberFormatter(2, 2).format(num);
  }
  const isWhole = Math.abs(num - Math.round(num)) < 0.0001;
  return getNumberFormatter(0, isWhole ? 0 : 2).format(num);
}

export function formatDateTime(
  isoString: string,
  prefs: Pick<UserPreferences, 'timezone' | 'timeFormat' | 'language'>
): string {
  if (!isoString) return '-';
  try {
    return getDateTimeFormatter(prefs.timezone, prefs.timeFormat).format(new Date(isoString));
  } catch {
    return isoString;
  }
}

export function getCurrentYearMonth(timezone = 'Asia/Yangon'): string {
  try {
    const tz = timezone || 'Asia/Yangon';
    let formatter = yearMonthFormatterCache.get(tz);
    if (!formatter) {
      if (yearMonthFormatterCache.size >= MAX_FORMATTER_CACHE_SIZE) {
        yearMonthFormatterCache.clear();
      }
      formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
      });
      yearMonthFormatterCache.set(tz, formatter);
    }
    const now = new Date();
    const parts = formatter.formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value ?? String(now.getFullYear());
    const m = parts.find((p) => p.type === 'month')?.value ?? String(now.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  } catch {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }
}

export function calcPercentDelta(current: number, previous: number): number | null {
  if (previous === 0) {
    return current === 0 ? 0 : null;
  }
  return Number((((current - previous) / Math.abs(previous)) * 100).toFixed(1));
}

export function sanitizeAmountInput(raw: string): string | null {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  return /^\d*(\.\d{0,2})?$/.test(cleaned) ? cleaned : null;
}

export function parseAmountInput(val: string): { valid: boolean; num: number } {
  const trimmed = val.trim();
  if (!trimmed) return { valid: true, num: 0 };
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return { valid: false, num: 0 };
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return { valid: false, num: 0 };
  return { valid: true, num };
}

