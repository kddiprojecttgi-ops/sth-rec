import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpDown, Download, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { api } from '../../services/api.ts';
import type {
  CurrencyFilter,
  IncomeRecord,
  PaginatedResponse,
  SortDirection,
  UserPreferences,
} from '../../types/index.ts';
import type { StringsSchema } from '../../strings/index.ts';
import { formatAmount, formatDateTime, parseAmountInput, sanitizeAmountInput } from '../../utils/format.ts';
import { exportIncomesExcel } from '../../utils/export.ts';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.ts';
import { Pagination } from '../common/Pagination.tsx';
import { Modal } from '../common/Modal.tsx';

interface IncomeViewProps {
  strings: StringsSchema;
  prefs: UserPreferences;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

export function IncomeView({ strings, prefs, onSuccess, onError }: IncomeViewProps) {
  // Form state
  const [amountMmk, setAmountMmk] = useState('');
  const [amountThb, setAmountThb] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Table query state
  const [search, setSearch] = useState('');
  const [currency, setCurrency] = useState<CurrencyFilter>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [sortBy, setSortBy] = useState<string>('created_at');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<20 | 50 | 100>(prefs.defaultPageSize);

  const [data, setData] = useState<PaginatedResponse<IncomeRecord>>({
    items: [],
    total: 0,
    page: 1,
    pageSize: prefs.defaultPageSize,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);

  // Modals
  const [editing, setEditing] = useState<IncomeRecord | null>(null);
  const [editMmk, setEditMmk] = useState('');
  const [editThb, setEditThb] = useState('');
  const [editNote, setEditNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleting, setDeleting] = useState<IncomeRecord | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const debouncedSearch = useDebouncedValue(search, 250);
  const reqSeqRef = useRef(0);

  const loadData = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const res = await api.listIncomes({
        search: debouncedSearch,
        currency,
        startDate,
        endDate,
        sortBy,
        sortDir,
        page,
        pageSize,
      });
      if (seq === reqSeqRef.current) {
        setData(res);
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
    void loadData();
  }, [loadData]);

  const handleSave = async (mode: 'MMK' | 'THB' | 'BOTH') => {
    if (submitting) return;
    const mmkParsed = parseAmountInput(amountMmk);
    const thbParsed = parseAmountInput(amountThb);
    if (!mmkParsed.valid || !thbParsed.valid) {
      onError(strings.income.validationInvalidNumber);
      return;
    }

    const mmkVal = mode === 'THB' ? 0 : mmkParsed.num;
    const thbVal = mode === 'MMK' ? 0 : thbParsed.num;

    if (mode === 'MMK' && mmkVal <= 0) {
      onError(strings.income.validationMmkPositive);
      return;
    }
    if (mode === 'THB' && thbVal <= 0) {
      onError(strings.income.validationThbPositive);
      return;
    }
    if (mode === 'BOTH' && mmkVal <= 0 && thbVal <= 0) {
      onError(strings.income.validationPositive);
      return;
    }

    setSubmitting(true);
    try {
      await api.createIncome({ amount_mmk: mmkVal, amount_thb: thbVal, note: note.trim() });
      setAmountMmk('');
      setAmountThb('');
      setNote('');
      setPage(1);
      onSuccess(strings.income.createdSuccess);
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    } finally {
      setSubmitting(false);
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

  const openEdit = (row: IncomeRecord) => {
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
      onError(strings.income.validationPositive);
      return;
    }
    setSavingEdit(true);
    try {
      await api.updateIncome(editing.id, {
        amount_mmk: mmkParsed.num,
        amount_thb: thbParsed.num,
        note: editNote.trim(),
      });
      setEditing(null);
      onSuccess(strings.income.updatedSuccess);
      await loadData();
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
      await api.deleteIncome(deleting.id);
      setDeleting(null);
      onSuccess(strings.income.deletedSuccess);
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    } finally {
      setDeletingBusy(false);
    }
  };

  const handleExport = async () => {
    try {
      const rows = await api.exportIncomes({
        search,
        currency,
        startDate,
        endDate,
        sortBy,
        sortDir,
      });
      await exportIncomesExcel(rows, strings, prefs);
      onSuccess(strings.reports.excelSuccess);
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="flex items-center gap-2 text-xl font-bold text-slate-900">
          <ArrowDownLeft className="h-5 w-5 shrink-0 text-slate-700" />
          <span>{strings.income.title}</span>
        </h2>
        <button
          type="button"
          onClick={() => void handleExport()}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5" />
          {strings.common.exportExcel}
        </button>
      </div>

      {/* Income Entry Form */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h3 className="mb-4 text-sm font-semibold text-slate-900">{strings.income.formTitle}</h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              {strings.income.amountMmkLabel}
            </label>
            <input
              type="text"
              inputMode="decimal"
              pattern="[0-9]*\.?[0-9]{0,2}"
              value={amountMmk}
              onChange={(e) => {
                const v = sanitizeAmountInput(e.target.value);
                if (v !== null) setAmountMmk(v);
              }}
              placeholder="0"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              {strings.income.amountThbLabel}
            </label>
            <input
              type="text"
              inputMode="decimal"
              pattern="[0-9]*\.?[0-9]{0,2}"
              value={amountThb}
              onChange={(e) => {
                const v = sanitizeAmountInput(e.target.value);
                if (v !== null) setAmountThb(v);
              }}
              placeholder="0.00"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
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
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSave('MMK')}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            {submitting ? strings.common.saving : strings.income.saveMmk}
          </button>

          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSave('THB')}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            {submitting ? strings.common.saving : strings.income.saveThb}
          </button>

          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSave('BOTH')}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            {submitting ? strings.common.saving : strings.income.saveBoth}
          </button>
        </div>
      </div>

      {/* Filters & Table */}
      <div className="rounded-xl border border-slate-200 bg-white">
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
            aria-label={strings.common.fromDate}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-700 focus:border-slate-900 focus:outline-none"
          />

          <div className="flex items-center gap-2">
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setPage(1);
              }}
              aria-label={strings.common.toDate}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-700 focus:border-slate-900 focus:outline-none"
            />
            {(search || currency !== 'all' || startDate || endDate) && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setCurrency('all');
                  setStartDate('');
                  setEndDate('');
                  setPage(1);
                }}
                className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs text-slate-600 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                {strings.common.resetFilters}
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-600">
                <th className="px-4 py-3 font-semibold">{strings.common.rowNo}</th>
                <th className="px-4 py-3 font-semibold">
                  <button
                    type="button"
                    onClick={() => toggleSort('created_at')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap"
                  >
                    {strings.common.dateTime}
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => toggleSort('amount_mmk')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap"
                  >
                    {strings.income.amountMmkLabel}
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => toggleSort('amount_thb')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap"
                  >
                    {strings.income.amountThbLabel}
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold">
                  <button
                    type="button"
                    onClick={() => toggleSort('note')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap"
                  >
                    {strings.common.note}
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-3 text-right font-semibold">{strings.common.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    {strings.common.loading}
                  </td>
                </tr>
              ) : data.items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center">
                    <p className="text-sm font-medium text-slate-800">{strings.income.emptyTitle}</p>
                    <p className="mt-1 text-xs text-slate-500">{strings.income.emptySubtitle}</p>
                  </td>
                </tr>
              ) : (
                data.items.map((row, idx) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-500">
                      {(data.page - 1) * data.pageSize + idx + 1}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatDateTime(row.created_at, prefs)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-emerald-700 whitespace-nowrap">
                      {row.amount_mmk > 0 ? formatAmount(row.amount_mmk, 'MMK', prefs) : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-blue-700 whitespace-nowrap">
                      {row.amount_thb > 0 ? formatAmount(row.amount_thb, 'THB', prefs) : '—'}
                    </td>
                    <td className="max-w-xs truncate px-4 py-3 text-slate-700">{row.note || '—'}</td>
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
          page={data.page}
          pageSize={pageSize}
          total={data.total}
          totalPages={data.totalPages}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          strings={strings}
        />
      </div>

      {/* Edit Income Modal */}
      <Modal open={Boolean(editing)} title={strings.income.editTitle} onClose={() => setEditing(null)}>
        <form onSubmit={handleUpdate} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              {strings.income.amountMmkLabel}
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
              {strings.income.amountThbLabel}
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
              {savingEdit ? strings.common.saving : strings.income.updateRecord}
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
