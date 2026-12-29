import React, { useCallback, useEffect, useState } from 'react';
import { BarChart3, Calendar, Download, FileSpreadsheet, FileText, Printer } from 'lucide-react';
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
import type { CurrencyCode, ReportSummary, UserPreferences } from '../../types/index.ts';
import type { StringsSchema } from '../../strings/index.ts';
import {
  calcPercentDelta,
  formatAmount,
  formatDateTime,
  formatPlainNumber,
  getCurrentYearMonth,
} from '../../utils/format.ts';
import {
  exportExpensesExcel,
  exportIncomesExcel,
  exportMonthlyReportExcel,
  exportMonthlyReportPdf,
  exportRepaymentsExcel,
} from '../../utils/export.ts';

interface ReportsViewProps {
  strings: StringsSchema;
  prefs: UserPreferences;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

const PIE_COLORS = ['#0F172A', '#2563EB', '#D97706'];

export function ReportsView({ strings, prefs, onSuccess, onError }: ReportsViewProps) {
  const defaultYm = getCurrentYearMonth(prefs.timezone);
  const [mode, setMode] = useState<'month' | 'range'>('month');
  const [selectedYear, setSelectedYear] = useState<number>(() => Number(defaultYm.split('-')[0]));
  const [selectedMonthNum, setSelectedMonthNum] = useState<number>(() => Number(defaultYm.split('-')[1]));
  const [startDate, setStartDate] = useState<string>(`${defaultYm}-01`);
  const [endDate, setEndDate] = useState<string>(new Date().toISOString().slice(0, 10));

  const [report, setReport] = useState<ReportSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [pdfBusy, setPdfBusy] = useState(false);

  const monthString = `${selectedYear}-${String(selectedMonthNum).padStart(2, '0')}`;

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getReports({
        mode,
        month: monthString,
        startDate: mode === 'range' ? startDate : undefined,
        endDate: mode === 'range' ? endDate : undefined,
        timezone: prefs.timezone,
      });
      setReport(res);
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    } finally {
      setLoading(false);
    }
  }, [mode, monthString, startDate, endDate, prefs.timezone, onError, strings.common.unexpectedError]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const handleExportMonthlyExcel = async () => {
    if (!report) return;
    try {
      await exportMonthlyReportExcel(report, strings, prefs);
      onSuccess(strings.reports.excelSuccess);
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    }
  };

  const handleExportPdf = async () => {
    if (!report || pdfBusy) return;
    setPdfBusy(true);
    try {
      await exportMonthlyReportPdf(report, strings, prefs);
      onSuccess(strings.reports.pdfSuccess);
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    } finally {
      setPdfBusy(false);
    }
  };

  const handleQuickExport = async (type: 'incomes' | 'expenses' | 'repayments') => {
    try {
      const params: Record<string, string> = report
        ? { startDate: report.startDate, endDate: report.endDate }
        : {};
      if (type === 'incomes') {
        const rows = await api.exportIncomes(params);
        await exportIncomesExcel(rows, strings, prefs);
      } else if (type === 'expenses') {
        const rows = await api.exportExpenses(params);
        await exportExpensesExcel(rows, strings, prefs);
      } else {
        const rows = await api.exportRepayments(params);
        await exportRepaymentsExcel(rows, strings, prefs);
      }
      onSuccess(strings.reports.excelSuccess);
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    }
  };

  const categoryName = (cat: string) =>
    cat === 'personal'
      ? strings.categories.personal
      : cat === 'business'
        ? strings.categories.business
        : strings.categories.advance;

  const renderDeltaBadge = (current: number, previous: number) => {
    if (mode !== 'month') return null;
    const pct = calcPercentDelta(current, previous);
    if (pct === null) return null;
    const sign = pct > 0 ? '+' : '';
    return (
      <span className="mt-1 block text-[11px] text-slate-500 tabular-nums">
        {strings.reports.vsPreviousMonth}: {sign}
        {pct}%
      </span>
    );
  };

  const renderCurrencyCharts = (currency: CurrencyCode) => {
    if (!report) return null;
    const incKey = currency === 'MMK' ? 'income_mmk' : 'income_thb';
    const expKey = currency === 'MMK' ? 'expense_mmk' : 'expense_thb';
    const pieData = report.categoryBreakdown
      .map((item) => ({
        name: categoryName(item.category),
        value: currency === 'MMK' ? item.amount_mmk : item.amount_thb,
      }))
      .filter((d) => d.value > 0);

    return (
      <div className="space-y-4">
        <h3 className="text-base font-bold text-slate-900">
          {currency === 'MMK' ? strings.reports.chartsTitleMmk : strings.reports.chartsTitleThb}
        </h3>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {/* Bar Chart: Income vs Expense */}
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h4 className="mb-3 text-xs font-semibold text-slate-700">
              {strings.reports.incomeVsExpenseBar} ({currency})
            </h4>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={report.monthlySeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748b' }} />
                  <YAxis
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    tickFormatter={(v) => formatPlainNumber(Number(v), 'whole')}
                  />
                  <Tooltip formatter={(val: unknown) => formatAmount(Number(val ?? 0), currency, prefs)} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar name={strings.dashboard.chartIncome} dataKey={incKey} fill="#059669" radius={[3, 3, 0, 0]} />
                  <Bar name={strings.dashboard.chartExpense} dataKey={expKey} fill="#D97706" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Line Chart: Expense Trend */}
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h4 className="mb-3 text-xs font-semibold text-slate-700">
              {strings.reports.expenseTrendLine} ({currency})
            </h4>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={report.monthlySeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748b' }} />
                  <YAxis
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    tickFormatter={(v) => formatPlainNumber(Number(v), 'whole')}
                  />
                  <Tooltip formatter={(val: unknown) => formatAmount(Number(val ?? 0), currency, prefs)} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line
                    type="monotone"
                    name={strings.dashboard.chartExpense}
                    dataKey={expKey}
                    stroke="#2563EB"
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Pie Chart: Category Distribution */}
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h4 className="mb-3 text-xs font-semibold text-slate-700">
              {strings.reports.categoryPie} ({currency})
            </h4>
            {pieData.length > 0 ? (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={pieData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={40}
                      outerRadius={70}
                      paddingAngle={3}
                    >
                      {pieData.map((entry, idx) => (
                        <Cell key={entry.name} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(val: unknown) => formatAmount(Number(val ?? 0), currency, prefs)} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="flex h-56 items-center justify-center text-xs text-slate-500">
                {strings.common.noData}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: 8 }, (_, idx) => currentYear - 5 + idx);

  return (
    <div className="space-y-6 print-container">
      {/* Print-only Header */}
      <div className="hidden print-only border-b border-slate-300 pb-3">
        <h1 className="text-xl font-bold text-slate-900">{strings.appName}</h1>
        <p className="text-sm text-slate-700">{strings.reports.title}</p>
        {report && (
          <p className="mt-1 text-xs text-slate-600">
            {strings.reports.periodLabel}: {report.startDate} — {report.endDate} · {strings.reports.generatedOn}:{' '}
            {formatDateTime(new Date().toISOString(), prefs)}
          </p>
        )}
      </div>

      {/* Top Controls */}
      <div className="flex flex-wrap items-start justify-between gap-4 no-print">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-slate-900">
            <BarChart3 className="h-5 w-5 shrink-0 text-slate-700" />
            <span>{strings.reports.title}</span>
          </h2>
          <p className="mt-1 text-xs text-slate-500">{strings.reports.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleExportMonthlyExcel()}
            disabled={!report}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
            {strings.reports.exportMonthlyExcel}
          </button>

          <button
            type="button"
            onClick={() => void handleExportPdf()}
            disabled={!report || pdfBusy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <FileText className="h-3.5 w-3.5 text-rose-700" />
            {pdfBusy ? strings.common.submitting : strings.reports.exportPdf}
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Printer className="h-3.5 w-3.5" />
            {strings.reports.print}
          </button>
        </div>
      </div>

      {/* Mode & Date Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 no-print">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setMode('month')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              mode === 'month' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {strings.reports.modeMonth}
          </button>
          <button
            type="button"
            onClick={() => setMode('range')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              mode === 'range' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {strings.reports.modeRange}
          </button>
        </div>

        {mode === 'month' ? (
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <span>{strings.reports.selectMonth}</span>
              <select
                value={selectedMonthNum}
                onChange={(e) => setSelectedMonthNum(Number(e.target.value))}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs font-semibold text-slate-900"
              >
                {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                  <option key={m} value={m}>
                    {String(m).padStart(2, '0')}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <span>{strings.reports.selectYear}</span>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs font-semibold text-slate-900"
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <Calendar className="h-3.5 w-3.5 text-slate-500" />
              <span>{strings.common.fromDate}</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs text-slate-900"
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <span>{strings.common.toDate}</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs text-slate-900"
              />
            </label>
          </div>
        )}
      </div>

      {/* Period Summary Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-600">{strings.reports.incomeMmk}</div>
          <div className="mt-2 font-mono text-lg font-bold tabular-nums text-emerald-700">
            {loading || !report ? '—' : formatAmount(report.incomeMmk, 'MMK', prefs)}
          </div>
          {report && renderDeltaBadge(report.incomeMmk, report.prevIncomeMmk)}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-600">{strings.reports.incomeThb}</div>
          <div className="mt-2 font-mono text-lg font-bold tabular-nums text-emerald-700">
            {loading || !report ? '—' : formatAmount(report.incomeThb, 'THB', prefs)}
          </div>
          {report && renderDeltaBadge(report.incomeThb, report.prevIncomeThb)}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-600">{strings.reports.expenseMmk}</div>
          <div className="mt-2 font-mono text-lg font-bold tabular-nums text-amber-700">
            {loading || !report ? '—' : formatAmount(report.expenseMmk, 'MMK', prefs)}
          </div>
          {report && renderDeltaBadge(report.expenseMmk, report.prevExpenseMmk)}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-600">{strings.reports.expenseThb}</div>
          <div className="mt-2 font-mono text-lg font-bold tabular-nums text-blue-700">
            {loading || !report ? '—' : formatAmount(report.expenseThb, 'THB', prefs)}
          </div>
          {report && renderDeltaBadge(report.expenseThb, report.prevExpenseThb)}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-600">{strings.reports.balanceMovementMmk}</div>
          <div className="mt-2 font-mono text-lg font-bold tabular-nums text-slate-900">
            {loading || !report ? '—' : formatAmount(report.balanceMovementMmk, 'MMK', prefs)}
          </div>
          {report && renderDeltaBadge(report.balanceMovementMmk, report.prevBalanceMovementMmk)}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-600">{strings.reports.balanceMovementThb}</div>
          <div className="mt-2 font-mono text-lg font-bold tabular-nums text-slate-900">
            {loading || !report ? '—' : formatAmount(report.balanceMovementThb, 'THB', prefs)}
          </div>
          {report && renderDeltaBadge(report.balanceMovementThb, report.prevBalanceMovementThb)}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-600">{strings.reports.outstandingAdvanceMmk}</div>
          <div className="mt-2 font-mono text-lg font-bold tabular-nums text-slate-900">
            {loading || !report ? '—' : formatAmount(report.outstandingAdvanceMmk, 'MMK', prefs)}
          </div>
          <span className="mt-1 block text-[11px] text-slate-500">
            {strings.reports.repaymentMmk}: {report ? formatAmount(report.repaymentMmk, 'MMK', prefs) : '—'}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-600">{strings.reports.outstandingAdvanceThb}</div>
          <div className="mt-2 font-mono text-lg font-bold tabular-nums text-slate-900">
            {loading || !report ? '—' : formatAmount(report.outstandingAdvanceThb, 'THB', prefs)}
          </div>
          <span className="mt-1 block text-[11px] text-slate-500">
            {strings.reports.repaymentThb}: {report ? formatAmount(report.repaymentThb, 'THB', prefs) : '—'}
          </span>
        </div>
      </div>

      {/* Category Breakdown Table */}
      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
          <h3 className="text-sm font-semibold text-slate-900">{strings.reports.categoryReportTitle}</h3>
          <span className="font-mono text-xs text-slate-500">
            {report ? `${report.startDate} — ${report.endDate}` : ''}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-600">
                <th className="px-4 py-3 font-semibold">{strings.expenses.categoryLabel}</th>
                <th className="px-4 py-3 text-right font-semibold">{strings.common.mmk}</th>
                <th className="px-4 py-3 text-right font-semibold">MMK {strings.reports.categoryShare}</th>
                <th className="px-4 py-3 text-right font-semibold">MMK {strings.reports.previousMonth}</th>
                <th className="px-4 py-3 text-right font-semibold">{strings.common.thb}</th>
                <th className="px-4 py-3 text-right font-semibold">THB {strings.reports.categoryShare}</th>
                <th className="px-4 py-3 text-right font-semibold">THB {strings.reports.previousMonth}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report?.categoryBreakdown.map((item) => (
                <tr key={item.category} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-semibold text-slate-900">{categoryName(item.category)}</td>
                  <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                    {formatAmount(item.amount_mmk, 'MMK', prefs)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                    {item.percent_mmk}%
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500">
                    {formatAmount(item.prev_amount_mmk, 'MMK', prefs)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                    {formatAmount(item.amount_thb, 'THB', prefs)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                    {item.percent_thb}%
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500">
                    {formatAmount(item.prev_amount_thb, 'THB', prefs)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Quick Individual Table Excel Exports */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 no-print">
        <button
          type="button"
          onClick={() => void handleQuickExport('incomes')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
        >
          <Download className="h-3.5 w-3.5" />
          {strings.reports.exportIncomeExcel}
        </button>
        <button
          type="button"
          onClick={() => void handleQuickExport('expenses')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
        >
          <Download className="h-3.5 w-3.5" />
          {strings.reports.exportExpensesExcel}
        </button>
        <button
          type="button"
          onClick={() => void handleQuickExport('repayments')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
        >
          <Download className="h-3.5 w-3.5" />
          {strings.reports.exportRepaymentsExcel}
        </button>
      </div>

      {/* Strictly Separated MMK and THB Charts */}
      <div className="space-y-8">
        {renderCurrencyCharts('MMK')}
        {renderCurrencyCharts('THB')}
      </div>
    </div>
  );
}
