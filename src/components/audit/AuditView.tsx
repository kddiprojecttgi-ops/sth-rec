import React, { useCallback, useEffect, useRef, useState } from 'react';
import { History, Lock, Search } from 'lucide-react';
import { api } from '../../services/api.ts';
import type { AuditLogRecord, PaginatedResponse, UserPreferences } from '../../types/index.ts';
import type { StringsSchema } from '../../strings/index.ts';
import { formatDateTime } from '../../utils/format.ts';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.ts';
import { Pagination } from '../common/Pagination.tsx';

interface AuditViewProps {
  strings: StringsSchema;
  prefs: UserPreferences;
  onError: (msg: string) => void;
}

export function AuditView({ strings, prefs, onError }: AuditViewProps) {
  const [search, setSearch] = useState('');
  const [tableName, setTableName] = useState('all');
  const [action, setAction] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<20 | 50 | 100>(prefs.defaultPageSize);

  const [data, setData] = useState<PaginatedResponse<AuditLogRecord>>({
    items: [],
    total: 0,
    page: 1,
    pageSize: prefs.defaultPageSize,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);

  const debouncedSearch = useDebouncedValue(search, 250);
  const reqSeqRef = useRef(0);

  const loadData = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const res = await api.listAuditLogs({
        search: debouncedSearch,
        tableName,
        action,
        startDate,
        endDate,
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
  }, [debouncedSearch, tableName, action, startDate, endDate, page, pageSize, onError, strings.common.unexpectedError]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const tableLabel = (name: AuditLogRecord['table_name']) =>
    name === 'incomes'
      ? strings.audit.tableIncomes
      : name === 'expenses'
        ? strings.audit.tableExpenses
        : strings.audit.tableRepayments;

  const actionLabel = (act: AuditLogRecord['action']) =>
    act === 'INSERT'
      ? strings.audit.actionInsert
      : act === 'UPDATE'
        ? strings.audit.actionUpdate
        : strings.audit.actionDelete;

  const summarizeData = (obj: Record<string, unknown> | null): string => {
    if (!obj) return '—';
    const parts: string[] = [];
    if (obj.category) parts.push(`${obj.category}`);
    if (obj.description) parts.push(`${obj.description}`);
    if (obj.amount_mmk !== undefined && Number(obj.amount_mmk) > 0) parts.push(`MMK: ${obj.amount_mmk}`);
    if (obj.amount_thb !== undefined && Number(obj.amount_thb) > 0) parts.push(`THB: ${obj.amount_thb}`);
    if (obj.note) parts.push(`(${obj.note})`);
    return parts.join(' · ') || JSON.stringify(obj);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-slate-900">
            <History className="h-5 w-5 shrink-0 text-slate-700" />
            <span>{strings.audit.title}</span>
          </h2>
          <p className="mt-1 text-xs text-slate-500">{strings.audit.subtitle}</p>
        </div>
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
          <Lock className="h-3.5 w-3.5" />
          <span>{strings.audit.readOnlyNote}</span>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="grid grid-cols-1 gap-3 border-b border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-6">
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
            value={tableName}
            onChange={(e) => {
              setTableName(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
          >
            <option value="all">{strings.audit.allTables}</option>
            <option value="incomes">{strings.audit.tableIncomes}</option>
            <option value="expenses">{strings.audit.tableExpenses}</option>
            <option value="advance_repayments">{strings.audit.tableRepayments}</option>
          </select>

          <select
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
          >
            <option value="all">{strings.audit.allActions}</option>
            <option value="INSERT">{strings.audit.actionInsert}</option>
            <option value="UPDATE">{strings.audit.actionUpdate}</option>
            <option value="DELETE">{strings.audit.actionDelete}</option>
          </select>

          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-700"
          />

          <input
            type="date"
            value={endDate}
            onChange={(e) => {
              setEndDate(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-700"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-600">
                <th className="px-4 py-3 font-semibold">{strings.common.rowNo}</th>
                <th className="px-4 py-3 font-semibold">{strings.common.dateTime}</th>
                <th className="px-4 py-3 font-semibold">{strings.audit.tableFilter}</th>
                <th className="px-4 py-3 font-semibold">{strings.audit.actionFilter}</th>
                <th className="px-4 py-3 font-semibold">{strings.audit.previousData}</th>
                <th className="px-4 py-3 font-semibold">{strings.audit.updatedData}</th>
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
                    <p className="text-sm font-medium text-slate-800">{strings.audit.emptyTitle}</p>
                    <p className="mt-1 text-xs text-slate-500">{strings.audit.emptySubtitle}</p>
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
                    <td className="px-4 py-3 font-medium text-slate-800 whitespace-nowrap">
                      {tableLabel(row.table_name)}
                    </td>
                    <td className="px-4 py-3 font-semibold whitespace-nowrap">
                      <span
                        className={
                          row.action === 'INSERT'
                            ? 'text-emerald-700'
                            : row.action === 'UPDATE'
                              ? 'text-blue-700'
                              : 'text-rose-700'
                        }
                      >
                        {actionLabel(row.action)}
                      </span>
                    </td>
                    <td className="max-w-xs px-4 py-3 text-slate-600">{summarizeData(row.old_data)}</td>
                    <td className="max-w-xs px-4 py-3 text-slate-900">{summarizeData(row.new_data)}</td>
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
    </div>
  );
}
