import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  HandCoins,
  LayoutDashboard,
  RefreshCw,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../../services/api.ts';
import type { CurrencyCode, DashboardSummary, UserPreferences } from '../../types/index.ts';
import type { StringsSchema } from '../../strings/index.ts';
import { formatAmount, formatDateTime, formatPlainNumber, getCurrentYearMonth } from '../../utils/format.ts';

interface DashboardViewProps {
  strings: StringsSchema;
  prefs: UserPreferences;
  onError: (msg: string) => void;
}

const PIE_COLORS = ['#0F172A', '#2563EB', '#D97706'];

export function DashboardView({ strings, prefs, onError }: DashboardViewProps) {
  const [month, setMonth] = useState<string>(() => getCurrentYearMonth(prefs.timezone));
  const [chartCurrency, setChartCurrency] = useState<CurrencyCode>('MMK');
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getDashboard(month, prefs.timezone);
      setData(res);
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    } finally {
      setLoading(false);
    }
  }, [month, prefs.timezone, onError, strings.common.unexpectedError]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const categoryLabel = (cat?: string) => {
    if (cat === 'personal') return strings.categories.personal;
    if (cat === 'business') return strings.categories.business;
    if (cat === 'advance') return strings.categories.advance;
    return '-';
  };

  const pieData =
    data?.categoryBreakdown.map((item) => ({
      name: categoryLabel(item.category),
      value: chartCurrency === 'MMK' ? item.amount_mmk : item.amount_thb,
      percent: chartCurrency === 'MMK' ? item.percent_mmk : item.percent_thb,
    })) ?? [];

  const hasPieValues = pieData.some((p) => p.value > 0);

  return (
    <div className="space-y-6">
      {/* Header & Month Selector */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-slate-900">
            <LayoutDashboard className="h-5 w-5 shrink-0 text-slate-700" />
            <span>{strings.dashboard.title}</span>
          </h2>
          <p className="mt-1 text-xs text-slate-500">{strings.common.currencyNote}</p>
        </div>

        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700">
            <Calendar className="h-3.5 w-3.5 text-slate-500" />
            <span className="whitespace-nowrap">{strings.dashboard.monthSelector}</span>
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="border-0 bg-transparent font-mono text-xs font-semibold text-slate-900 focus:outline-none"
            />
          </label>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
            aria-label="Refresh"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Six Horizontal Summary Cards (3 Rows x 2 Columns) */}
      <div className="space-y-3 sm:space-y-4">
        {/* Row 1: Total MMK Income | Total THB Income */}
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 shadow-xs">
            <div className="flex items-start justify-between gap-1">
              <span className="text-xs font-medium text-slate-600 line-clamp-2">{strings.dashboard.totalIncomeMmk}</span>
              <span className="rounded-lg bg-slate-100 p-1.5 sm:p-2 text-slate-700 shrink-0">
                <ArrowDownLeft className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </span>
            </div>
            <div className="mt-2 sm:mt-3 font-mono text-base sm:text-xl lg:text-2xl font-bold tabular-nums text-slate-900 truncate">
              {loading && !data ? '—' : formatAmount(data?.totalIncomeMmk ?? 0, 'MMK', prefs)}
            </div>
            <p className="mt-1 text-[10px] sm:text-xs text-slate-500 line-clamp-1">{strings.dashboard.incomeCaption}</p>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 shadow-xs">
            <div className="flex items-start justify-between gap-1">
              <span className="text-xs font-medium text-slate-600 line-clamp-2">{strings.dashboard.totalIncomeThb}</span>
              <span className="rounded-lg bg-slate-100 p-1.5 sm:p-2 text-slate-700 shrink-0">
                <ArrowDownLeft className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </span>
            </div>
            <div className="mt-2 sm:mt-3 font-mono text-base sm:text-xl lg:text-2xl font-bold tabular-nums text-slate-900 truncate">
              {loading && !data ? '—' : formatAmount(data?.totalIncomeThb ?? 0, 'THB', prefs)}
            </div>
            <p className="mt-1 text-[10px] sm:text-xs text-slate-500 line-clamp-1">{strings.dashboard.incomeCaption}</p>
          </div>
        </div>

        {/* Row 2: Current Month MMK Expenses (Yellow/Amber) | Current Month THB Expenses (Blue) */}
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          <div className="flex flex-col justify-between rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 sm:p-5 shadow-xs">
            <div className="flex items-start justify-between gap-1">
              <span className="text-xs font-semibold text-amber-900 line-clamp-2">{strings.dashboard.monthExpenseMmk}</span>
              <span className="rounded-lg bg-amber-100 p-1.5 sm:p-2 text-amber-700 shrink-0">
                <ArrowUpRight className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </span>
            </div>
            <div className="mt-2 sm:mt-3 font-mono text-base sm:text-xl lg:text-2xl font-bold tabular-nums text-amber-950 truncate">
              {loading && !data ? '—' : formatAmount(data?.monthExpenseMmk ?? 0, 'MMK', prefs)}
            </div>
            <p className="mt-1 text-[10px] sm:text-xs text-amber-800/80 line-clamp-1">
              {strings.dashboard.expenseCaption} · {month}
            </p>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-blue-200 bg-blue-50/60 p-3.5 sm:p-5 shadow-xs">
            <div className="flex items-start justify-between gap-1">
              <span className="text-xs font-semibold text-blue-900 line-clamp-2">{strings.dashboard.monthExpenseThb}</span>
              <span className="rounded-lg bg-blue-100 p-1.5 sm:p-2 text-blue-700 shrink-0">
                <ArrowUpRight className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </span>
            </div>
            <div className="mt-2 sm:mt-3 font-mono text-base sm:text-xl lg:text-2xl font-bold tabular-nums text-blue-950 truncate">
              {loading && !data ? '—' : formatAmount(data?.monthExpenseThb ?? 0, 'THB', prefs)}
            </div>
            <p className="mt-1 text-[10px] sm:text-xs text-blue-800/80 line-clamp-1">
              {strings.dashboard.expenseCaption} · {month}
            </p>
          </div>
        </div>

        {/* Row 3: Remaining MMK Balance (Green) | Remaining THB Balance (Purple) */}
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          <div className="flex flex-col justify-between rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 sm:p-5 shadow-xs">
            <div className="flex items-start justify-between gap-1">
              <span className="text-xs font-semibold text-emerald-900 line-clamp-2">{strings.dashboard.remainingBalanceMmk}</span>
              <span className="rounded-lg bg-emerald-100 p-1.5 sm:p-2 text-emerald-700 shrink-0">
                <Wallet className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </span>
            </div>
            <div
              className={`mt-2 sm:mt-3 font-mono text-base sm:text-xl lg:text-2xl font-bold tabular-nums truncate ${
                (data?.remainingBalanceMmk ?? 0) < 0 ? 'text-rose-700' : 'text-emerald-950'
              }`}
            >
              {loading && !data ? '—' : formatAmount(data?.remainingBalanceMmk ?? 0, 'MMK', prefs)}
            </div>
            <p className="mt-1 text-[10px] sm:text-xs text-emerald-800/80 line-clamp-1">{strings.dashboard.balanceCaption}</p>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-purple-200 bg-purple-50/60 p-3.5 sm:p-5 shadow-xs">
            <div className="flex items-start justify-between gap-1">
              <span className="text-xs font-semibold text-purple-900 line-clamp-2">{strings.dashboard.remainingBalanceThb}</span>
              <span className="rounded-lg bg-purple-100 p-1.5 sm:p-2 text-purple-700 shrink-0">
                <Wallet className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </span>
            </div>
            <div
              className={`mt-2 sm:mt-3 font-mono text-base sm:text-xl lg:text-2xl font-bold tabular-nums truncate ${
                (data?.remainingBalanceThb ?? 0) < 0 ? 'text-rose-700' : 'text-purple-950'
              }`}
            >
              {loading && !data ? '—' : formatAmount(data?.remainingBalanceThb ?? 0, 'THB', prefs)}
            </div>
            <p className="mt-1 text-[10px] sm:text-xs text-purple-800/80 line-clamp-1">{strings.dashboard.balanceCaption}</p>
          </div>
        </div>
      </div>

      {/* Outstanding Advances Strip */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-3.5 sm:px-5 sm:py-4 shadow-xs">
          <div className="min-w-0 pr-1">
            <p className="text-xs font-medium text-slate-600 truncate">{strings.dashboard.outstandingAdvanceMmk}</p>
            <p className="mt-1 font-mono text-sm sm:text-lg font-bold tabular-nums text-slate-900 truncate">
              {loading && !data ? '—' : formatAmount(data?.outstandingAdvanceMmk ?? 0, 'MMK', prefs)}
            </p>
            <p className="mt-0.5 text-[10px] sm:text-xs text-slate-500 truncate">{strings.dashboard.advanceCaption}</p>
          </div>
          <HandCoins className="h-4 w-4 sm:h-5 sm:w-5 text-amber-600 shrink-0" />
        </div>

        <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-3.5 sm:px-5 sm:py-4 shadow-xs">
          <div className="min-w-0 pr-1">
            <p className="text-xs font-medium text-slate-600 truncate">{strings.dashboard.outstandingAdvanceThb}</p>
            <p className="mt-1 font-mono text-sm sm:text-lg font-bold tabular-nums text-slate-900 truncate">
              {loading && !data ? '—' : formatAmount(data?.outstandingAdvanceThb ?? 0, 'THB', prefs)}
            </p>
            <p className="mt-0.5 text-[10px] sm:text-xs text-slate-500 truncate">{strings.dashboard.advanceCaption}</p>
          </div>
          <HandCoins className="h-4 w-4 sm:h-5 sm:w-5 text-blue-600 shrink-0" />
        </div>
      </div>

      {/* Currency Switcher for Separate Charts */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          <TrendingUp className="h-4 w-4 text-slate-600" />
          <span>{strings.dashboard.viewCurrency}</span>
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
          <button
            type="button"
            onClick={() => setChartCurrency('MMK')}
            className={`rounded-md px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              chartCurrency === 'MMK' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {strings.common.mmk}
          </button>
          <button
            type="button"
            onClick={() => setChartCurrency('THB')}
            className={`rounded-md px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              chartCurrency === 'THB' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {strings.common.thb}
          </button>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Monthly Income vs Expense */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              {strings.dashboard.monthlyOverviewTitle} ({chartCurrency})
            </h3>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.monthlySeries ?? []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickFormatter={(v) => formatPlainNumber(Number(v), 'whole')}
                />
                <Tooltip
                  formatter={(value: unknown) => formatAmount(Number(value ?? 0), chartCurrency, prefs)}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar
                  name={strings.dashboard.chartIncome}
                  dataKey={chartCurrency === 'MMK' ? 'income_mmk' : 'income_thb'}
                  fill="#059669"
                  radius={[4, 4, 0, 0]}
                />
                <Bar
                  name={strings.dashboard.chartExpense}
                  dataKey={chartCurrency === 'MMK' ? 'expense_mmk' : 'expense_thb'}
                  fill="#D97706"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Monthly Expense Trend */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              {strings.dashboard.expenseTrendTitle} ({chartCurrency})
            </h3>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data?.monthlySeries ?? []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickFormatter={(v) => formatPlainNumber(Number(v), 'whole')}
                />
                <Tooltip
                  formatter={(value: unknown) => formatAmount(Number(value ?? 0), chartCurrency, prefs)}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line
                  type="monotone"
                  name={strings.dashboard.chartExpense}
                  dataKey={chartCurrency === 'MMK' ? 'expense_mmk' : 'expense_thb'}
                  stroke="#2563EB"
                  strokeWidth={2.5}
                  dot={{ r: 4 }}
                />
                <Line
                  type="monotone"
                  name={strings.dashboard.chartRepayment}
                  dataKey={chartCurrency === 'MMK' ? 'repayment_mmk' : 'repayment_thb'}
                  stroke="#7C3AED"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Category Breakdown & Recent Transactions */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2">
          <h3 className="mb-4 text-sm font-semibold text-slate-900">
            {strings.dashboard.categoryBreakdownTitle} ({chartCurrency} · {month})
          </h3>
          {hasPieValues ? (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={pieData.filter((d) => d.value > 0)}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={48}
                    outerRadius={80}
                    paddingAngle={3}
                  >
                    {pieData
                      .filter((d) => d.value > 0)
                      .map((entry, idx) => (
                        <Cell key={entry.name} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                      ))}
                  </Pie>
                  <Tooltip
                    formatter={(value: unknown) => formatAmount(Number(value ?? 0), chartCurrency, prefs)}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex h-64 items-center justify-center text-xs text-slate-500">
              {strings.common.noData}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white lg:col-span-3">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="text-sm font-semibold text-slate-900">{strings.dashboard.recentTransactions}</h3>
          </div>
          {!data || data.recentTransactions.length === 0 ? (
            <div className="px-5 py-12 text-center text-sm text-slate-500">
              {strings.dashboard.emptyTransactions}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.recentTransactions.map((tx) => {
                const kindLabel =
                  tx.kind === 'income'
                    ? strings.dashboard.kindIncome
                    : tx.kind === 'repayment'
                      ? strings.dashboard.kindRepayment
                      : `${strings.dashboard.kindExpense} · ${categoryLabel(tx.category)}`;

                const amountColor =
                  tx.kind === 'income'
                    ? 'text-emerald-700'
                    : tx.kind === 'repayment'
                      ? 'text-purple-700'
                      : 'text-slate-900';

                return (
                  <div key={`${tx.kind}-${tx.id}`} className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-slate-50/70">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900">
                        {tx.title || kindLabel}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        <span>{kindLabel}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono tabular-nums">{formatDateTime(tx.created_at, prefs)}</span>
                      </p>
                    </div>
                    <div className={`shrink-0 text-right font-mono text-xs font-semibold tabular-nums ${amountColor}`}>
                      {tx.amount_mmk > 0 && (
                        <div>
                          {tx.kind === 'expense' ? '-' : '+'}
                          {formatAmount(tx.amount_mmk, 'MMK', prefs)}
                        </div>
                      )}
                      {tx.amount_thb > 0 && (
                        <div>
                          {tx.kind === 'expense' ? '-' : '+'}
                          {formatAmount(tx.amount_thb, 'THB', prefs)}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
