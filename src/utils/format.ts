import type { CurrencyCode, UserPreferences } from '../types/index.ts';

export function formatAmount(
  amount: number,
  currency: CurrencyCode,
  prefs: Pick<UserPreferences, 'decimalMode' | 'showCurrencySymbol'>
): string {
  const num = Number(amount) || 0;
  let minFrac = 0;
  let maxFrac = 2;

  if (prefs.decimalMode === 'always') {
    minFrac = 2;
    maxFrac = 2;
  } else if (prefs.decimalMode === 'whole') {
    const isWhole = Math.abs(num - Math.round(num)) < 0.0001;
    minFrac = 0;
    maxFrac = isWhole ? 0 : 2;
  } else {
    // auto
    const isWhole = Math.abs(num - Math.round(num)) < 0.0001;
    minFrac = 0;
    maxFrac = isWhole ? 0 : 2;
  }

  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: minFrac,
    maximumFractionDigits: maxFrac,
  }).format(num);

  return prefs.showCurrencySymbol ? `${formatted} ${currency}` : formatted;
}

export function formatPlainNumber(amount: number, decimalMode: UserPreferences['decimalMode'] = 'auto'): string {
  const num = Number(amount) || 0;
  const isWhole = Math.abs(num - Math.round(num)) < 0.0001;
  const minFrac = decimalMode === 'always' ? 2 : 0;
  const maxFrac = decimalMode === 'whole' && isWhole ? 0 : 2;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: minFrac,
    maximumFractionDigits: maxFrac,
  }).format(num);
}

export function formatDateTime(
  isoString: string,
  prefs: Pick<UserPreferences, 'timezone' | 'timeFormat' | 'language'>
): string {
  if (!isoString) return '-';
  try {
    const date = new Date(isoString);
    return new Intl.DateTimeFormat(prefs.language === 'my' ? 'en-GB' : 'en-GB', {
      timeZone: prefs.timezone || 'Asia/Yangon',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: prefs.timeFormat === '12h',
    }).format(date);
  } catch {
    return isoString;
  }
}

export function getCurrentYearMonth(timezone = 'Asia/Yangon'): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value ?? String(new Date().getFullYear());
    const m = parts.find((p) => p.type === 'month')?.value ?? String(new Date().getMonth() + 1).padStart(2, '0');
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
