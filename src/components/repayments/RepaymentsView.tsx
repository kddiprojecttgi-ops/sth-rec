import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpDown, Download, HandCoins, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { api } from '../../services/api.ts';
import type {
  AdvanceRepaymentRecord,
  AdvanceSummaryItem,
  CurrencyFilter,
  PaginatedResponse,
  SortDirection,
  UserPreferences,
} from '../../types/index.ts';
import type { StringsSchema } from '../../strings/index.ts';
import { formatAmount, formatDateTime, parseAmountInput, sanitizeAmountInput } from '../../utils/format.ts';
import { exportRepaymentsExcel } from '../../utils/export.ts';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.ts';
import { Pagination } from '../common/Pagination.tsx';
import { Modal } from '../common/Modal.tsx';

interface RepaymentsViewProps {
  strings: StringsSchema;
  prefs: UserPreferences;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

export function RepaymentsView({ strings, prefs, onSuccess, onError }: RepaymentsViewProps) {
  const [advances, setAdvances] = useState<AdvanceSummaryItem[]>([]);
  const [selectedAdvanceId, setSelectedAdvanceId] = useState('');
  const [amountMmk, setAmountMmk] = useState('');
  const [amountThb, setAmountThb] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // History Table state
  const [search, setSearch] = useState('');
  const [currency, setCurrency] = useState<CurrencyFilter>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [sortBy, setSortBy] = useState<string>('created_at');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<20 | 50 | 100>(prefs.defaultPageSize);

  const [history, setHistory] = useState<PaginatedResponse<AdvanceRepaymentRecord>>({
    items: [],
    total: 0,
    page: 1,
    pageSize: prefs.defaultPageSize,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);

  // Edit / Delete
  const [editing, setEditing] = useState<AdvanceRepaymentRecord | null>(null);
  const [editMmk, setEditMmk] = useState('');
  const [editThb, setEditThb] = useState('');
  const [editNote, setEditNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleting, setDeleting] = useState<AdvanceRepaymentRecord | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const debouncedSearch = useDebouncedValue(search, 250);
  const reqSeqRef = useRef(0);

  const loadAll = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const [advList, repList] = await Promise.all([
        api.getAdvances(),
        api.listRepayments({
          search: debouncedSearch,
          currency,
          startDate,
          endDate,
          sortBy,
          sortDir,
          page,
          pageSize,
        }),
      ]);
      if (seq === reqSeqRef.current) {
        setAdvances(advList);
        setHistory(repList);
      }
    } catch (err) {
      if (seq === reqSeqRef.current) {
        onError(err instanceof Error ? err.message : strings.common.unexpectedError);
      }
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [debouncedSearch, currency, startDate, endDate, sortBy, sortDir, page, pageSize, onError, strings.common.unexpectedError]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const selectedAdvance = advances.find((a) => a.id === selectedAdvanceId) ?? null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!selectedAdvance) {
      onError(strings.repayments.validationSelectAdvance);
      return;
    }

    const mmkParsed = parseAmountInput(amountMmk);
    const thbParsed = parseAmountInput(amountThb);
    if (!mmkParsed.valid || !thbParsed.valid) {
      onError(strings.income.validationInvalidNumber);
      return;
    }
    if (mmkParsed.num <= 0 && thbParsed.num <= 0) {
      onError(strings.repayments.validationAmount);
      return;
    }
    if (mmkParsed.num > selectedAdvance.remaining_mmk + 0.0001) {
      onError(
        `${strings.repayments.validationExceedsMmk} ${formatAmount(selectedAdvance.remaining_mmk, 'MMK', prefs)}`
      );
      return;
    }
    if (thbParsed.num > selectedAdvance.remaining_thb + 0.0001) {
      onError(
        `${strings.repayments.validationExceedsThb} ${formatAmount(selectedAdvance.remaining_thb, 'THB', prefs)}`
      );
      return;
    }

    setSubmitting(true);
    try {
      await api.createRepayment({
        expense_id: selectedAdvance.id,
        amount_mmk: mmkParsed.num,
        amount_thb: thbParsed.num,
        note: note.trim(),
      });
      setAmountMmk('');
      setAmountThb('');
      setNote('');
      setPage(1);
      onSuccess(strings.repayments.createdSuccess);
      await loadAll();
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    } finally {
      setSubmitting(false);
    }
  };

  const openEdit = (row: AdvanceRepaymentRecord) => {
    setEditing(row);
    setEditMmk(row.amount_mmk > 0 ? String(row.amount_mmk) : '');
    setEditThb(row.amount_thb > 0 ? String(row.amount_thb) : '');
    setEditNote(row.note || '');
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || savingEdit) return;
    const mmkParsed = parseAmountInput(editMmk);
    const thbParsed = parseAmountInput(editThb);
    if (!mmkParsed.valid || !thbParsed.valid) {
      onError(strings.income.validationInvalidNumber);
      return;
    }
    if (mmkParsed.num <= 0 && thbParsed.num <= 0) {
      onError(strings.repayments.validationAmount);
      return;
    }

    setSavingEdit(true);
    try {
      await api.updateRepayment(editing.id, {
        amount_mmk: mmkParsed.num,
        amount_thb: thbParsed.num,
        note: editNote.trim(),
      });
      setEditing(null);
      onSuccess(strings.repayments.updatedSuccess);
      await loadAll();
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async () => {
    if (!deleting || deletingBusy) return;
    setDeletingBusy(true);
    try {
      await api.deleteRepayment(deleting.id);
      setDeleting(null);
      onSuccess(strings.repayments.deletedSuccess);
      await loadAll();
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    } finally {
      setDeletingBusy(false);
    }
  };

  const handleExport = async () => {
    try {
      const rows = await api.exportRepayments({
        search,
        currency,
        startDate,
        endDate,
        sortBy,
        sortDir,
      });
      await exportRepaymentsExcel(rows, strings, prefs);
      onSuccess(strings.reports.excelSuccess);
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    }
  };

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
    setPage(1);
  };

  const openAdvances = advances.filter((a) => a.remaining_mmk > 0 || a.remaining_thb > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-slate-900">
            <HandCoins className="h-5 w-5 shrink-0 text-slate-700" />
            <span>{strings.repayments.title}</span>
          </h2>
          <p className="mt-1 text-xs text-slate-500">{strings.repayments.accountingNote}</p>
        </div>
        <button
          type="button"
          onClick={() => void handleExport()}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5" />
          {strings.common.exportExcel}
        </button>
      </div>

      {/* Record Repayment Form */}
      <form onSubmit={handleSubmit} className="rounded-xl border border-slate-200 bg-white p-5">
        <h3 className="mb-4 text-sm font-semibold text-slate-900">{strings.repayments.formTitle}</h3>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          <div className="lg:col-span-2">
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              {strings.repayments.selectAdvance}
            </label>
            <select
              value={selectedAdvanceId}
              onChange={(e) => setSelectedAdvanceId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            >
              <option value="">{strings.repayments.selectPlaceholder}</option>
              {openAdvances.map((adv) => (
                <option key={adv.id} value={adv.id}>
                  {adv.description} ({adv.remaining_mmk > 0 ? `${formatAmount(adv.remaining_mmk, 'MMK', prefs)}` : ''}
                  {adv.remaining_mmk > 0 && adv.remaining_thb > 0 ? ' / ' : ''}
                  {adv.remaining_thb > 0 ? `${formatAmount(adv.remaining_thb, 'THB', prefs)}` : ''})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              {strings.repayments.repayMmkLabel}
            </label>
            <input
              type="text"
              inputMode="decimal"
              pattern="[0-9]*\.?[0-9]{0,2}"
              disabled={!selectedAdvance || selectedAdvance.remaining_mmk <= 0}
              value={amountMmk}
              onChange={(e) => {
                const v = sanitizeAmountInput(e.target.value);
                if (v !== null) setAmountMmk(v);
              }}
              placeholder="0"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              {strings.repayments.repayThbLabel}
            </label>
            <input
              type="text"
              inputMode="decimal"
              pattern="[0-9]*\.?[0-9]{0,2}"
              disabled={!selectedAdvance || selectedAdvance.remaining_thb <= 0}
              value={amountThb}
              onChange={(e) => {
                const v = sanitizeAmountInput(e.target.value);
                if (v !== null) setAmountThb(v);
              }}
              placeholder="0.00"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
            />
          </div>
        </div>

        {selectedAdvance && (
          <div className="mt-4 grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs sm:grid-cols-3">
            <div>
              <span className="text-slate-500">{strings.repayments.originalAmount}</span>
              <div className="mt-1 font-mono font-semibold tabular-nums text-slate-900">
                {selectedAdvance.original_mmk > 0 && <div>{formatAmount(selectedAdvance.original_mmk, 'MMK', prefs)}</div>}
                {selectedAdvance.original_thb > 0 && <div>{formatAmount(selectedAdvance.original_thb, 'THB', prefs)}</div>}
              </div>
            </div>
            <div>
              <span className="text-slate-500">{strings.repayments.repaidAmount}</span>
              <div className="mt-1 font-mono font-semibold tabular-nums text-emerald-700">
                <div>{formatAmount(selectedAdvance.repaid_mmk, 'MMK', prefs)}</div>
                <div>{formatAmount(selectedAdvance.repaid_thb, 'THB', prefs)}</div>
              </div>
            </div>
            <div>
              <span className="text-slate-500">{strings.repayments.remainingAmount}</span>
              <div className="mt-1 font-mono font-bold tabular-nums text-amber-700">
                <div>{formatAmount(selectedAdvance.remaining_mmk, 'MMK', prefs)}</div>
                <div>{formatAmount(selectedAdvance.remaining_thb, 'THB', prefs)}</div>
              </div>
            </div>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-[240px] flex-1">
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              {strings.common.note}
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={strings.common.notePlaceholder}
              maxLength={500}
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !selectedAdvance}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            {submitting ? strings.common.saving : strings.repayments.saveRepayment}
          </button>
        </div>
      </form>

      {/* Advance Receivables Summary */}
      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4">
          <h3 className="text-sm font-semibold text-slate-900">{strings.repayments.advancesListTitle}</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-600">
                <th className="px-4 py-3 font-semibold">{strings.common.rowNo}</th>
                <th className="px-4 py-3 font-semibold">{strings.common.dateTime}</th>
                <th className="px-4 py-3 font-semibold">{strings.repayments.advanceItem}</th>
                <th className="px-4 py-3 text-right font-semibold">{strings.repayments.originalAmount}</th>
                <th className="px-4 py-3 text-right font-semibold">{strings.repayments.repaidAmount}</th>
                <th className="px-4 py-3 text-right font-semibold">{strings.repayments.remainingAmount}</th>
                <th className="px-4 py-3 text-right font-semibold">{strings.repayments.repaymentCount}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {advances.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    {strings.repayments.emptyAdvances}
                  </td>
                </tr>
              ) : (
                advances.map((adv, idx) => {
                  const statusLabel =
                    adv.status === 'settled'
                      ? strings.repayments.statusSettled
                      : adv.status === 'partial'
                        ? strings.repayments.statusPartial
                        : strings.repayments.statusOpen;
                  const statusColor =
                    adv.status === 'settled'
                      ? 'text-emerald-700'
                      : adv.status === 'partial'
                        ? 'text-blue-700'
                        : 'text-amber-700';

                  return (
                    <tr
                      key={adv.id}
                      onClick={() => {
                        if (adv.remaining_mmk > 0 || adv.remaining_thb > 0) {
                          setSelectedAdvanceId(adv.id);
                        }
                      }}
                      className={`hover:bg-slate-50/80 ${
                        adv.remaining_mmk > 0 || adv.remaining_thb > 0 ? 'cursor-pointer' : ''
                      }`}
                    >
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-500">{idx + 1}</td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatDateTime(adv.created_at, prefs)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{adv.description}</div>
                        <div className={`mt-0.5 text-[11px] font-medium ${statusColor}`}>{statusLabel}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                        {adv.original_mmk > 0 && <div>{formatAmount(adv.original_mmk, 'MMK', prefs)}</div>}
                        {adv.original_thb > 0 && <div>{formatAmount(adv.original_thb, 'THB', prefs)}</div>}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                        {adv.repaid_mmk > 0 && <div>{formatAmount(adv.repaid_mmk, 'MMK', prefs)}</div>}
                        {adv.repaid_thb > 0 && <div>{formatAmount(adv.repaid_thb, 'THB', prefs)}</div>}
                        {adv.repaid_mmk === 0 && adv.repaid_thb === 0 && '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-amber-700 whitespace-nowrap">
                        {adv.remaining_mmk > 0 && <div>{formatAmount(adv.remaining_mmk, 'MMK', prefs)}</div>}
                        {adv.remaining_thb > 0 && <div>{formatAmount(adv.remaining_thb, 'THB', prefs)}</div>}
                        {adv.remaining_mmk === 0 && adv.remaining_thb === 0 && '0'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                        {adv.repayment_count}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Repayment History Table */}
      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4">
          <h3 className="text-sm font-semibold text-slate-900">{strings.repayments.historyTitle}</h3>
        </div>

        <div className="grid grid-cols-1 gap-3 border-b border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={strings.common.search}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-xs text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
            />
          </div>

          <select
            value={currency}
            onChange={(e) => {
              setCurrency(e.target.value as CurrencyFilter);
              setPage(1);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-slate-900 focus:outline-none"
          >
            <option value="all">{strings.common.allCurrencies}</option>
            <option value="MMK">{strings.common.mmkOnly}</option>
            <option value="THB">{strings.common.thbOnly}</option>
          </select>

          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-700 focus:border-slate-900 focus:outline-none"
          />

          <input
            type="date"
            value={endDate}
            onChange={(e) => {
              setEndDate(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-700 focus:border-slate-900 focus:outline-none"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-600">
                <th className="px-4 py-3 font-semibold">{strings.common.rowNo}</th>
                <th className="px-4 py-3 font-semibold">
                  <button type="button" onClick={() => toggleSort('created_at')} className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap">
                    {strings.common.dateTime}
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold">
                  <button type="button" onClick={() => toggleSort('expense_description')} className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap">
                    {strings.repayments.advanceItem}
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-3 text-right font-semibold">
                  <button type="button" onClick={() => toggleSort('amount_mmk')} className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap">
                    {strings.repayments.repayMmkLabel}
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-3 text-right font-semibold">
                  <button type="button" onClick={() => toggleSort('amount_thb')} className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap">
                    {strings.repayments.repayThbLabel}
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold">{strings.common.note}</th>
                <th className="px-4 py-3 text-right font-semibold">{strings.common.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    {strings.common.loading}
                  </td>
                </tr>
              ) : history.items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    {strings.repayments.emptyHistory}
                  </td>
                </tr>
              ) : (
                history.items.map((row, idx) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-500">
                      {(history.page - 1) * history.pageSize + idx + 1}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatDateTime(row.created_at, prefs)}
                    </td>
                    <td className="max-w-xs truncate px-4 py-3 font-medium text-slate-900">
                      {row.expense_description || row.expense_id}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-emerald-700 whitespace-nowrap">
                      {row.amount_mmk > 0 ? formatAmount(row.amount_mmk, 'MMK', prefs) : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-blue-700 whitespace-nowrap">
                      {row.amount_thb > 0 ? formatAmount(row.amount_thb, 'THB', prefs) : '—'}
                    </td>
                    <td className="max-w-xs truncate px-4 py-3 text-slate-600">{row.note || '—'}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(row)}
                          className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          aria-label={strings.common.edit}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleting(row)}
                          className="rounded-md p-1.5 text-rose-600 hover:bg-rose-50 hover:text-rose-800"
                          aria-label={strings.common.delete}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <Pagination
          page={history.page}
          pageSize={pageSize}
          total={history.total}
          totalPages={history.totalPages}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          strings={strings}
        />
      </div>

      {/* Edit Repayment Modal */}
      <Modal open={Boolean(editing)} title={strings.repayments.editTitle} onClose={() => setEditing(null)}>
        <form onSubmit={handleUpdate} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">
                {strings.repayments.repayMmkLabel}
              </label>
              <input
                type="text"
                inputMode="decimal"
                pattern="[0-9]*\.?[0-9]{0,2}"
                value={editMmk}
                onChange={(e) => {
                  const v = sanitizeAmountInput(e.target.value);
                  if (v !== null) setEditMmk(v);
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">
                {strings.repayments.repayThbLabel}
              </label>
              <input
                type="text"
                inputMode="decimal"
                pattern="[0-9]*\.?[0-9]{0,2}"
                value={editThb}
                onChange={(e) => {
                  const v = sanitizeAmountInput(e.target.value);
                  if (v !== null) setEditThb(v);
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              {strings.common.note}
            </label>
            <input
              type="text"
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {strings.common.cancel}
            </button>
            <button
              type="submit"
              disabled={savingEdit}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {savingEdit ? strings.common.saving : strings.repayments.updateRepayment}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        open={Boolean(deleting)}
        title={strings.common.confirmDeleteTitle}
        onClose={() => setDeleting(null)}
        maxWidthClass="max-w-md"
      >
        <p className="text-sm leading-relaxed text-slate-600">{strings.common.confirmDeleteMessage}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setDeleting(null)}
            className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {strings.common.cancel}
          </button>
          <button
            type="button"
            disabled={deletingBusy}
            onClick={() => void handleDelete()}
            className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
          >
            {deletingBusy ? strings.common.submitting : strings.common.delete}
          </button>
        </div>
      </Modal>
    </div>
  );
}
