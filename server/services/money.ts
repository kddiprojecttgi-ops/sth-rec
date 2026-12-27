import type {
  CategoryBreakdownItem,
  DashboardSummary,
  ExpenseCategory,
  ExpenseRecord,
  IncomeRecord,
  AdvanceRepaymentRecord,
  MonthlyChartPoint,
  RecentTransactionItem,
  ReportSummary,
} from '../../src/types/index.ts';

/**
 * Convert decimal currency amount into exact integer minor units (1/100th)
 * to eliminate IEEE-754 floating-point drift in financial calculations.
 */
export function toMinorUnits(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const num = typeof value === 'string' ? Number(value.replace(/,/g, '').trim()) : Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromMinorUnits(minor: number): number {
  return Number((minor / 100).toFixed(2));
}

export function parseValidatedAmount(raw: unknown): { valid: boolean; value: number } {
  if (raw === undefined || raw === null || raw === '') {
    return { valid: true, value: 0 };
  }
  const str = String(raw).replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(str)) {
    return { valid: false, value: 0 };
  }
  const parsed = Number(str);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 99999999999999) {
    return { valid: false, value: 0 };
  }
  return { valid: true, value: fromMinorUnits(toMinorUnits(parsed)) };
}

export function sumAmounts<T>(items: T[], selector: (item: T) => number): number {
  let totalMinor = 0;
  for (const item of items) {
    totalMinor += toMinorUnits(selector(item));
  }
  return fromMinorUnits(totalMinor);
}

export function subtractAmounts(a: number, b: number): number {
  return fromMinorUnits(toMinorUnits(a) - toMinorUnits(b));
}

export interface RepaymentBoundsResult {
  allowed: boolean;
  reason?: 'NOT_FOUND' | 'NOT_ADVANCE' | 'ZERO_AMOUNT' | 'EXCEEDS_MMK' | 'EXCEEDS_THB';
  remainingMmk: number;
  remainingThb: number;
}

/**
 * Pure financial validation for advance repayments.
 * Never allows repayment to exceed outstanding MMK or THB independently.
 */
export function validateRepaymentLimits(params: {
  expense: Pick<ExpenseRecord, 'category' | 'amount_mmk' | 'amount_thb'> | null;
  existingRepayments: Array<Pick<AdvanceRepaymentRecord, 'id' | 'amount_mmk' | 'amount_thb'>>;
  newAmountMmk: number;
  newAmountThb: number;
  excludeRepaymentId?: string;
}): RepaymentBoundsResult {
  const { expense, existingRepayments, newAmountMmk, newAmountThb, excludeRepaymentId } = params;
  if (!expense) {
    return { allowed: false, reason: 'NOT_FOUND', remainingMmk: 0, remainingThb: 0 };
  }
  if (expense.category !== 'advance') {
    return { allowed: false, reason: 'NOT_ADVANCE', remainingMmk: 0, remainingThb: 0 };
  }

  const newMmkMinor = toMinorUnits(newAmountMmk);
  const newThbMinor = toMinorUnits(newAmountThb);
  if (newMmkMinor <= 0 && newThbMinor <= 0) {
    return { allowed: false, reason: 'ZERO_AMOUNT', remainingMmk: 0, remainingThb: 0 };
  }

  let alreadyMmkMinor = 0;
  let alreadyThbMinor = 0;
  for (const rep of existingRepayments) {
    if (excludeRepaymentId && rep.id === excludeRepaymentId) continue;
    alreadyMmkMinor += toMinorUnits(rep.amount_mmk);
    alreadyThbMinor += toMinorUnits(rep.amount_thb);
  }

  const remainingMmkMinor = Math.max(0, toMinorUnits(expense.amount_mmk) - alreadyMmkMinor);
  const remainingThbMinor = Math.max(0, toMinorUnits(expense.amount_thb) - alreadyThbMinor);

  if (newMmkMinor > remainingMmkMinor) {
    return {
      allowed: false,
      reason: 'EXCEEDS_MMK',
      remainingMmk: fromMinorUnits(remainingMmkMinor),
      remainingThb: fromMinorUnits(remainingThbMinor),
    };
  }

  if (newThbMinor > remainingThbMinor) {
    return {
      allowed: false,
      reason: 'EXCEEDS_THB',
      remainingMmk: fromMinorUnits(remainingMmkMinor),
      remainingThb: fromMinorUnits(remainingThbMinor),
    };
  }

  return {
    allowed: true,
    remainingMmk: fromMinorUnits(remainingMmkMinor),
    remainingThb: fromMinorUnits(remainingThbMinor),
  };
}

const MAX_FORMATTER_CACHE_SIZE = 64;
const yearMonthFormatterCache = new Map<string, Intl.DateTimeFormat>();
const dateStringFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getYearMonthFormatter(timezone: string): Intl.DateTimeFormat {
  let formatter = yearMonthFormatterCache.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
    });
    if (yearMonthFormatterCache.size >= MAX_FORMATTER_CACHE_SIZE) {
      const oldest = yearMonthFormatterCache.keys().next().value;
      if (oldest !== undefined) yearMonthFormatterCache.delete(oldest);
    }
    yearMonthFormatterCache.set(timezone, formatter);
  }
  return formatter;
}

function getDateStringFormatter(timezone: string): Intl.DateTimeFormat {
  let formatter = dateStringFormatterCache.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    if (dateStringFormatterCache.size >= MAX_FORMATTER_CACHE_SIZE) {
      const oldest = dateStringFormatterCache.keys().next().value;
      if (oldest !== undefined) dateStringFormatterCache.delete(oldest);
    }
    dateStringFormatterCache.set(timezone, formatter);
  }
  return formatter;
}

/**
 * Format an ISO timestamp into YYYY-MM in the target IANA timezone.
 */
export function getYearMonthInTimezone(isoDate: string, timezone: string): string {
  try {
    const parts = getYearMonthFormatter(timezone).formatToParts(new Date(isoDate));
    const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    return `${y}-${m}`;
  } catch {
    return isoDate.slice(0, 7);
  }
}

export function getDateStringInTimezone(isoDate: string, timezone: string): string {
  try {
    const parts = getDateStringFormatter(timezone).formatToParts(new Date(isoDate));
    const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${y}-${m}-${d}`;
  } catch {
    return isoDate.slice(0, 10);
  }
}

export function getPreviousMonth(yearMonth: string): string {
  const [yStr, mStr] = yearMonth.split('-');
  let y = Number(yStr);
  let m = Number(mStr) - 1;
  if (m <= 0) {
    m = 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function getLastNMonths(baseMonth: string, count: number): string[] {
  const result: string[] = [];
  let cursor = baseMonth;
  for (let i = 0; i < count; i++) {
    result.unshift(cursor);
    cursor = getPreviousMonth(cursor);
  }
  return result;
}

interface MonthlyBucket {
  incomeMmkMinor: number;
  incomeThbMinor: number;
  expenseMmkMinor: number;
  expenseThbMinor: number;
  repaymentMmkMinor: number;
  repaymentThbMinor: number;
}

function createEmptyBucket(): MonthlyBucket {
  return {
    incomeMmkMinor: 0,
    incomeThbMinor: 0,
    expenseMmkMinor: 0,
    expenseThbMinor: 0,
    repaymentMmkMinor: 0,
    repaymentThbMinor: 0,
  };
}

function buildMonthlySeries(
  incomes: IncomeRecord[],
  expenses: ExpenseRecord[],
  repayments: AdvanceRepaymentRecord[],
  months: string[],
  timezone: string
): MonthlyChartPoint[] {
  const buckets = new Map<string, MonthlyBucket>();
  for (const ym of months) {
    buckets.set(ym, createEmptyBucket());
  }

  for (const inc of incomes) {
    const bucket = buckets.get(getYearMonthInTimezone(inc.created_at, timezone));
    if (bucket) {
      bucket.incomeMmkMinor += toMinorUnits(inc.amount_mmk);
      bucket.incomeThbMinor += toMinorUnits(inc.amount_thb);
    }
  }
  for (const exp of expenses) {
    const bucket = buckets.get(getYearMonthInTimezone(exp.created_at, timezone));
    if (bucket) {
      bucket.expenseMmkMinor += toMinorUnits(exp.amount_mmk);
      bucket.expenseThbMinor += toMinorUnits(exp.amount_thb);
    }
  }
  for (const rep of repayments) {
    const bucket = buckets.get(getYearMonthInTimezone(rep.created_at, timezone));
    if (bucket) {
      bucket.repaymentMmkMinor += toMinorUnits(rep.amount_mmk);
      bucket.repaymentThbMinor += toMinorUnits(rep.amount_thb);
    }
  }

  return months.map((ym) => {
    const b = buckets.get(ym)!;
    return {
      month: ym,
      label: ym,
      income_mmk: fromMinorUnits(b.incomeMmkMinor),
      income_thb: fromMinorUnits(b.incomeThbMinor),
      expense_mmk: fromMinorUnits(b.expenseMmkMinor),
      expense_thb: fromMinorUnits(b.expenseThbMinor),
      repayment_mmk: fromMinorUnits(b.repaymentMmkMinor),
      repayment_thb: fromMinorUnits(b.repaymentThbMinor),
    };
  });
}

export function computeDashboardSummary(params: {
  incomes: IncomeRecord[];
  expenses: ExpenseRecord[];
  repayments: AdvanceRepaymentRecord[];
  month: string;
  timezone: string;
}): DashboardSummary {
  const { incomes, expenses, repayments, month, timezone } = params;

  const totalIncomeMmk = sumAmounts(incomes, (i) => i.amount_mmk);
  const totalIncomeThb = sumAmounts(incomes, (i) => i.amount_thb);

  const totalExpensesMmk = sumAmounts(expenses, (e) => e.amount_mmk);
  const totalExpensesThb = sumAmounts(expenses, (e) => e.amount_thb);

  const advanceExpenses = expenses.filter((e) => e.category === 'advance');
  const totalAdvancesMmk = sumAmounts(advanceExpenses, (e) => e.amount_mmk);
  const totalAdvancesThb = sumAmounts(advanceExpenses, (e) => e.amount_thb);

  const totalRepaymentsMmk = sumAmounts(repayments, (r) => r.amount_mmk);
  const totalRepaymentsThb = sumAmounts(repayments, (r) => r.amount_thb);

  // Cash balance = normal income + advance repayments received - all expenses
  const remainingBalanceMmk = fromMinorUnits(
    toMinorUnits(totalIncomeMmk) + toMinorUnits(totalRepaymentsMmk) - toMinorUnits(totalExpensesMmk)
  );
  const remainingBalanceThb = fromMinorUnits(
    toMinorUnits(totalIncomeThb) + toMinorUnits(totalRepaymentsThb) - toMinorUnits(totalExpensesThb)
  );

  // Outstanding advance = total advances given - repayments received
  const outstandingAdvanceMmk = Math.max(0, subtractAmounts(totalAdvancesMmk, totalRepaymentsMmk));
  const outstandingAdvanceThb = Math.max(0, subtractAmounts(totalAdvancesThb, totalRepaymentsThb));

  const prevMonth = getPreviousMonth(month);
  const monthExpenses: ExpenseRecord[] = [];
  const prevMonthExpenses: ExpenseRecord[] = [];
  for (const e of expenses) {
    const ym = getYearMonthInTimezone(e.created_at, timezone);
    if (ym === month) monthExpenses.push(e);
    else if (ym === prevMonth) prevMonthExpenses.push(e);
  }

  const monthExpenseMmk = sumAmounts(monthExpenses, (e) => e.amount_mmk);
  const monthExpenseThb = sumAmounts(monthExpenses, (e) => e.amount_thb);

  // Monthly 6-month series ending in selected month
  const months = getLastNMonths(month, 6);
  const monthlySeries = buildMonthlySeries(incomes, expenses, repayments, months, timezone);

  const categories: ExpenseCategory[] = ['personal', 'business', 'advance'];
  const categoryBreakdown: CategoryBreakdownItem[] = categories.map((cat) => {
    const curCat = monthExpenses.filter((e) => e.category === cat);
    const prevCat = prevMonthExpenses.filter((e) => e.category === cat);
    const amountMmk = sumAmounts(curCat, (e) => e.amount_mmk);
    const amountThb = sumAmounts(curCat, (e) => e.amount_thb);
    const prevMmk = sumAmounts(prevCat, (e) => e.amount_mmk);
    const prevThb = sumAmounts(prevCat, (e) => e.amount_thb);
    return {
      category: cat,
      amount_mmk: amountMmk,
      amount_thb: amountThb,
      percent_mmk: monthExpenseMmk > 0 ? Number(((amountMmk / monthExpenseMmk) * 100).toFixed(1)) : 0,
      percent_thb: monthExpenseThb > 0 ? Number(((amountThb / monthExpenseThb) * 100).toFixed(1)) : 0,
      prev_amount_mmk: prevMmk,
      prev_amount_thb: prevThb,
    };
  });

  // Recent transactions across incomes, expenses, repayments
  const expenseMap = new Map(expenses.map((e) => [e.id, e]));
  const combined: RecentTransactionItem[] = [
    ...incomes.map((i) => ({
      id: i.id,
      kind: 'income' as const,
      title: i.note || '',
      note: i.note,
      amount_mmk: Number(i.amount_mmk),
      amount_thb: Number(i.amount_thb),
      created_at: i.created_at,
    })),
    ...expenses.map((e) => ({
      id: e.id,
      kind: 'expense' as const,
      category: e.category,
      title: e.description,
      note: e.note,
      amount_mmk: Number(e.amount_mmk),
      amount_thb: Number(e.amount_thb),
      created_at: e.created_at,
    })),
    ...repayments.map((r) => ({
      id: r.id,
      kind: 'repayment' as const,
      title: expenseMap.get(r.expense_id)?.description ?? r.note ?? '',
      note: r.note,
      amount_mmk: Number(r.amount_mmk),
      amount_thb: Number(r.amount_thb),
      created_at: r.created_at,
    })),
  ]
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 10);

  return {
    month,
    totalIncomeMmk,
    totalIncomeThb,
    monthExpenseMmk,
    monthExpenseThb,
    remainingBalanceMmk,
    remainingBalanceThb,
    totalExpensesMmk,
    totalExpensesThb,
    totalAdvancesMmk,
    totalAdvancesThb,
    totalRepaymentsMmk,
    totalRepaymentsThb,
    outstandingAdvanceMmk,
    outstandingAdvanceThb,
    recentTransactions: combined,
    monthlySeries,
    categoryBreakdown,
  };
}

export function computeReportSummary(params: {
  incomes: IncomeRecord[];
  expenses: ExpenseRecord[];
  repayments: AdvanceRepaymentRecord[];
  mode: 'month' | 'range';
  month: string;
  startDate?: string;
  endDate?: string;
  timezone: string;
}): ReportSummary {
  const { incomes, expenses, repayments, mode, month, startDate, endDate, timezone } = params;

  const filterByRange = <T extends { created_at: string }>(rows: T[], s: string, e: string) =>
    rows.filter((r) => {
      const d = getDateStringInTimezone(r.created_at, timezone);
      return (!s || d >= s) && (!e || d <= e);
    });

  let periodIncomes: IncomeRecord[] = [];
  let periodExpenses: ExpenseRecord[] = [];
  let periodRepayments: AdvanceRepaymentRecord[] = [];

  let prevIncomes: IncomeRecord[] = [];
  let prevExpenses: ExpenseRecord[] = [];
  let prevRepayments: AdvanceRepaymentRecord[] = [];

  let resolvedStart = startDate ?? `${month}-01`;
  let resolvedEnd = endDate ?? `${month}-31`;
  let periodLabel = month;
  const baseMonthForSeries = mode === 'month' ? month : (resolvedEnd.slice(0, 7) || month);

  if (mode === 'month') {
    const prevMonth = getPreviousMonth(month);
    periodLabel = month;
    resolvedStart = `${month}-01`;
    const [y, m] = month.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    resolvedEnd = `${month}-${String(lastDay).padStart(2, '0')}`;

    for (const i of incomes) {
      const ym = getYearMonthInTimezone(i.created_at, timezone);
      if (ym === month) periodIncomes.push(i);
      else if (ym === prevMonth) prevIncomes.push(i);
    }
    for (const e of expenses) {
      const ym = getYearMonthInTimezone(e.created_at, timezone);
      if (ym === month) periodExpenses.push(e);
      else if (ym === prevMonth) prevExpenses.push(e);
    }
    for (const r of repayments) {
      const ym = getYearMonthInTimezone(r.created_at, timezone);
      if (ym === month) periodRepayments.push(r);
      else if (ym === prevMonth) prevRepayments.push(r);
    }
  } else {
    periodLabel = `${resolvedStart} ~ ${resolvedEnd}`;
    periodIncomes = filterByRange(incomes, resolvedStart, resolvedEnd);
    periodExpenses = filterByRange(expenses, resolvedStart, resolvedEnd);
    periodRepayments = filterByRange(repayments, resolvedStart, resolvedEnd);
  }

  const incomeMmk = sumAmounts(periodIncomes, (i) => i.amount_mmk);
  const incomeThb = sumAmounts(periodIncomes, (i) => i.amount_thb);
  const expenseMmk = sumAmounts(periodExpenses, (e) => e.amount_mmk);
  const expenseThb = sumAmounts(periodExpenses, (e) => e.amount_thb);
  const repaymentMmk = sumAmounts(periodRepayments, (r) => r.amount_mmk);
  const repaymentThb = sumAmounts(periodRepayments, (r) => r.amount_thb);

  const balanceMovementMmk = fromMinorUnits(
    toMinorUnits(incomeMmk) + toMinorUnits(repaymentMmk) - toMinorUnits(expenseMmk)
  );
  const balanceMovementThb = fromMinorUnits(
    toMinorUnits(incomeThb) + toMinorUnits(repaymentThb) - toMinorUnits(expenseThb)
  );

  // Outstanding advance in period (advances created in period minus repayments in period, floored at 0)
  // Plus overall outstanding advances up to period end
  const periodAdvances = periodExpenses.filter((e) => e.category === 'advance');
  const periodAdvanceMmk = sumAmounts(periodAdvances, (e) => e.amount_mmk);
  const periodAdvanceThb = sumAmounts(periodAdvances, (e) => e.amount_thb);
  const outstandingAdvanceMmk = Math.max(0, subtractAmounts(periodAdvanceMmk, repaymentMmk));
  const outstandingAdvanceThb = Math.max(0, subtractAmounts(periodAdvanceThb, repaymentThb));

  const prevIncomeMmk = sumAmounts(prevIncomes, (i) => i.amount_mmk);
  const prevIncomeThb = sumAmounts(prevIncomes, (i) => i.amount_thb);
  const prevExpenseMmk = sumAmounts(prevExpenses, (e) => e.amount_mmk);
  const prevExpenseThb = sumAmounts(prevExpenses, (e) => e.amount_thb);
  const prevRepaymentMmk = sumAmounts(prevRepayments, (r) => r.amount_mmk);
  const prevRepaymentThb = sumAmounts(prevRepayments, (r) => r.amount_thb);

  const prevBalanceMovementMmk = fromMinorUnits(
    toMinorUnits(prevIncomeMmk) + toMinorUnits(prevRepaymentMmk) - toMinorUnits(prevExpenseMmk)
  );
  const prevBalanceMovementThb = fromMinorUnits(
    toMinorUnits(prevIncomeThb) + toMinorUnits(prevRepaymentThb) - toMinorUnits(prevExpenseThb)
  );

  const months = getLastNMonths(baseMonthForSeries, 6);
  const monthlySeries = buildMonthlySeries(incomes, expenses, repayments, months, timezone);

  const categories: ExpenseCategory[] = ['personal', 'business', 'advance'];
  const categoryBreakdown: CategoryBreakdownItem[] = categories.map((cat) => {
    const curCat = periodExpenses.filter((e) => e.category === cat);
    const prevCat = prevExpenses.filter((e) => e.category === cat);
    const amountMmk = sumAmounts(curCat, (e) => e.amount_mmk);
    const amountThb = sumAmounts(curCat, (e) => e.amount_thb);
    return {
      category: cat,
      amount_mmk: amountMmk,
      amount_thb: amountThb,
      percent_mmk: expenseMmk > 0 ? Number(((amountMmk / expenseMmk) * 100).toFixed(1)) : 0,
      percent_thb: expenseThb > 0 ? Number(((amountThb / expenseThb) * 100).toFixed(1)) : 0,
      prev_amount_mmk: sumAmounts(prevCat, (e) => e.amount_mmk),
      prev_amount_thb: sumAmounts(prevCat, (e) => e.amount_thb),
    };
  });

  return {
    periodLabel,
    startDate: resolvedStart,
    endDate: resolvedEnd,
    incomeMmk,
    incomeThb,
    expenseMmk,
    expenseThb,
    repaymentMmk,
    repaymentThb,
    balanceMovementMmk,
    balanceMovementThb,
    outstandingAdvanceMmk,
    outstandingAdvanceThb,
    prevIncomeMmk,
    prevIncomeThb,
    prevExpenseMmk,
    prevExpenseThb,
    prevBalanceMovementMmk,
    prevBalanceMovementThb,
    monthlySeries,
    categoryBreakdown,
  };
}
