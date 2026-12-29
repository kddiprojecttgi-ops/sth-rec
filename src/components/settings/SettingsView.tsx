import React, { useRef, useState } from 'react';
import { Database, Download, KeyRound, Settings, ShieldCheck, Upload } from 'lucide-react';
import { api } from '../../services/api.ts';
import type { BackupPayload, LanguageCode, UserPreferences } from '../../types/index.ts';
import type { StringsSchema } from '../../strings/index.ts';
import { exportExpensesExcel, exportIncomesExcel, exportRepaymentsExcel } from '../../utils/export.ts';
import { Modal } from '../common/Modal.tsx';

interface SettingsViewProps {
  strings: StringsSchema;
  prefs: UserPreferences;
  dbMode: 'supabase' | 'local';
  envPinActive: boolean;
  onPreferencesUpdated: (prefs: UserPreferences) => void;
  onTokenUpdated: (token: string, expiresAt: number) => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

export function SettingsView({
  strings,
  prefs,
  dbMode,
  envPinActive,
  onPreferencesUpdated,
  onTokenUpdated,
  onSuccess,
  onError,
}: SettingsViewProps) {
  const [formPrefs, setFormPrefs] = useState<UserPreferences>(prefs);
  const [savingPrefs, setSavingPrefs] = useState(false);

  // PIN change state
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [changingPin, setChangingPin] = useState(false);

  // Backup / Restore state
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<BackupPayload | null>(null);
  const [restoring, setRestoring] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPrefs) return;
    setSavingPrefs(true);
    try {
      const { pinLength: _omitPinLength, ...payload } = formPrefs;
      void _omitPinLength;
      const res = await api.updateSettings(payload);
      onPreferencesUpdated(res.preferences);
      onSuccess(strings.settings.preferencesSaved);
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleLanguageImmediate = async (lang: LanguageCode) => {
    const next = { ...formPrefs, language: lang };
    setFormPrefs(next);
    try {
      const res = await api.updateSettings({ language: lang });
      onPreferencesUpdated(res.preferences);
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    }
  };

  const handleChangePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (changingPin) return;
    if (!/^\d{4,8}$/.test(currentPin) || !/^\d{4,8}$/.test(newPin)) {
      onError(strings.auth.invalidPinFormat);
      return;
    }
    if (newPin !== confirmPin) {
      onError(strings.auth.pinMismatch);
      return;
    }
    setChangingPin(true);
    try {
      const res = await api.changePin(currentPin, newPin, confirmPin);
      onTokenUpdated(res.token, res.expiresAt);
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      onSuccess(strings.settings.pinChangedSuccess);
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    } finally {
      setChangingPin(false);
    }
  };

  const handleDownloadBackup = async () => {
    if (downloadingBackup) return;
    setDownloadingBackup(true);
    try {
      const backup = await api.downloadBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `daily_expense_backup_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onSuccess(strings.settings.backupDownloaded);
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    } finally {
      setDownloadingBackup(false);
    }
  };

  const MAX_BACKUP_FILE_BYTES = 10 * 1024 * 1024;

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_BACKUP_FILE_BYTES) {
      onError(strings.common.unexpectedError);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as BackupPayload;
      if (
        !parsed?.data ||
        !Array.isArray(parsed.data.incomes) ||
        !Array.isArray(parsed.data.expenses) ||
        !Array.isArray(parsed.data.advance_repayments)
      ) {
        onError(strings.common.unexpectedError);
        return;
      }
      setPendingRestore(parsed);
    } catch {
      onError(strings.common.unexpectedError);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore || restoring) return;
    setRestoring(true);
    try {
      const res = await api.restoreBackup(pendingRestore);
      setPendingRestore(null);
      onSuccess(
        `${strings.settings.restoreSuccess} (${strings.settings.restoreSummaryPrefix} +${res.incomesAdded} / +${res.expensesAdded} / +${res.repaymentsAdded})`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    } finally {
      setRestoring(false);
    }
  };

  const handleQuickExport = async (kind: 'incomes' | 'expenses' | 'repayments') => {
    try {
      if (kind === 'incomes') {
        await exportIncomesExcel(await api.exportIncomes({}), strings, prefs);
      } else if (kind === 'expenses') {
        await exportExpensesExcel(await api.exportExpenses({}), strings, prefs);
      } else {
        await exportRepaymentsExcel(await api.exportRepayments({}), strings, prefs);
      }
      onSuccess(strings.reports.excelSuccess);
    } catch (err) {
      onError(err instanceof Error ? err.message : strings.common.unexpectedError);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-bold text-slate-900">
          <Settings className="h-5 w-5 shrink-0 text-slate-700" />
          <span>{strings.settings.title}</span>
        </h2>
        <p className="mt-1 text-xs text-slate-500">{strings.settings.subtitle}</p>
      </div>

      {/* Display & Language Preferences */}
      <form onSubmit={handleSavePrefs} className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
        <div className="border-b border-slate-100 pb-4">
          <h3 className="text-sm font-semibold text-slate-900">{strings.settings.languageSection}</h3>
          <div className="mt-3 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void handleLanguageImmediate('my')}
              className={`rounded-lg border px-4 py-2 text-xs font-semibold transition-colors ${
                formPrefs.language === 'my'
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {strings.settings.burmese}
            </button>
            <button
              type="button"
              onClick={() => void handleLanguageImmediate('en')}
              className={`rounded-lg border px-4 py-2 text-xs font-semibold transition-colors ${
                formPrefs.language === 'en'
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {strings.settings.english}
            </button>
          </div>
        </div>

        <div>
          <h3 className="mb-3 text-sm font-semibold text-slate-900">{strings.settings.displaySection}</h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">
                {strings.settings.decimalMode}
              </label>
              <select
                value={formPrefs.decimalMode}
                onChange={(e) =>
                  setFormPrefs({ ...formPrefs, decimalMode: e.target.value as UserPreferences['decimalMode'] })
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="auto">{strings.settings.decimalAuto}</option>
                <option value="always">{strings.settings.decimalAlways}</option>
                <option value="whole">{strings.settings.decimalWhole}</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">
                {strings.settings.timezoneLabel}
              </label>
              <select
                value={formPrefs.timezone}
                onChange={(e) => setFormPrefs({ ...formPrefs, timezone: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="Asia/Yangon">Asia/Yangon (MMT +06:30)</option>
                <option value="Asia/Bangkok">Asia/Bangkok (ICT +07:00)</option>
                <option value="Asia/Singapore">Asia/Singapore (SGT +08:00)</option>
                <option value="UTC">UTC (+00:00)</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">
                {strings.settings.timeFormatLabel}
              </label>
              <select
                value={formPrefs.timeFormat}
                onChange={(e) =>
                  setFormPrefs({ ...formPrefs, timeFormat: e.target.value as UserPreferences['timeFormat'] })
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="24h">{strings.settings.time24h}</option>
                <option value="12h">{strings.settings.time12h}</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">
                {strings.settings.defaultPageSize}
              </label>
              <select
                value={formPrefs.defaultPageSize}
                onChange={(e) =>
                  setFormPrefs({ ...formPrefs, defaultPageSize: Number(e.target.value) as 20 | 50 | 100 })
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value={20}>20</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">
                {strings.settings.autoLockMinutes}
              </label>
              <select
                value={formPrefs.autoLockMinutes}
                onChange={(e) =>
                  setFormPrefs({ ...formPrefs, autoLockMinutes: Number(e.target.value) as 5 | 15 | 30 | 60 })
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value={5}>5 {strings.settings.minutes}</option>
                <option value={15}>15 {strings.settings.minutes}</option>
                <option value={30}>30 {strings.settings.minutes}</option>
                <option value={60}>60 {strings.settings.minutes}</option>
              </select>
            </div>

            <div className="flex items-end pb-1.5">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formPrefs.showCurrencySymbol}
                  onChange={(e) => setFormPrefs({ ...formPrefs, showCurrencySymbol: e.target.checked })}
                  className="h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>{strings.settings.showCurrencySymbol}</span>
              </label>
            </div>
          </div>
        </div>

        <div className="flex justify-end border-t border-slate-100 pt-4">
          <button
            type="submit"
            disabled={savingPrefs}
            className="rounded-lg bg-slate-900 px-5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {savingPrefs ? strings.common.saving : strings.settings.savePreferences}
          </button>
        </div>
      </form>

      {/* PIN Change & Quick Export Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-slate-700" />
            <h3 className="text-sm font-semibold text-slate-900">{strings.settings.pinSection}</h3>
          </div>

          {envPinActive ? (
            <p className="text-xs leading-relaxed text-slate-600">{strings.settings.envPinManaged}</p>
          ) : (
            <form onSubmit={handleChangePin} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {strings.settings.currentPin}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={currentPin}
                  onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tracking-widest text-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {strings.settings.newPin}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tracking-widest text-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {strings.settings.confirmNewPin}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tracking-widest text-slate-900"
                />
              </div>
              <button
                type="submit"
                disabled={changingPin}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {changingPin ? strings.common.submitting : strings.settings.changePinButton}
              </button>
            </form>
          )}
        </div>

        {/* Quick Data Export */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="mb-3 text-sm font-semibold text-slate-900">{strings.settings.exportSection}</h3>
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => void handleQuickExport('incomes')}
              className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-4 py-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              <span>{strings.reports.exportIncomeExcel}</span>
              <Download className="h-3.5 w-3.5 text-slate-500" />
            </button>
            <button
              type="button"
              onClick={() => void handleQuickExport('expenses')}
              className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-4 py-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              <span>{strings.reports.exportExpensesExcel}</span>
              <Download className="h-3.5 w-3.5 text-slate-500" />
            </button>
            <button
              type="button"
              onClick={() => void handleQuickExport('repayments')}
              className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-4 py-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              <span>{strings.reports.exportRepaymentsExcel}</span>
              <Download className="h-3.5 w-3.5 text-slate-500" />
            </button>
          </div>
        </div>
      </div>

      {/* Backup & Restore */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-slate-700" />
          <h3 className="text-sm font-semibold text-slate-900">{strings.settings.backupSection}</h3>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs leading-relaxed text-slate-600">{strings.settings.backupDescription}</p>
            <button
              type="button"
              disabled={downloadingBackup}
              onClick={() => void handleDownloadBackup()}
              className="mt-3 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {strings.settings.downloadBackup}
            </button>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs leading-relaxed text-slate-600">{strings.settings.restoreDescription}</p>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={(e) => void handleFilePick(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-3 inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              <Upload className="h-3.5 w-3.5" />
              {strings.settings.restoreLabel}
            </button>
          </div>
        </div>

        <p className="text-xs text-slate-500">{strings.settings.supabaseBackupNote}</p>
      </div>

      {/* App Info */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-700" />
          <h3 className="text-sm font-semibold text-slate-900">{strings.settings.appInfoSection}</h3>
        </div>
        <div className="text-xs text-slate-700">
          <span className="font-medium text-slate-500">{strings.settings.storageEngine}: </span>
          <span className="font-semibold text-slate-900">
            {dbMode === 'supabase' ? strings.settings.supabaseConnected : strings.settings.localEngine}
          </span>
        </div>
        <div className="pt-2">
          <p className="mb-1.5 text-xs font-semibold text-slate-700">{strings.settings.securityChecklistTitle}</p>
          <ul className="space-y-1 text-xs text-slate-600">
            <li>· {strings.settings.safeguard1}</li>
            <li>· {strings.settings.safeguard2}</li>
            <li>· {strings.settings.safeguard3}</li>
          </ul>
        </div>
      </div>

      {/* Restore Confirmation Modal */}
      <Modal
        open={Boolean(pendingRestore)}
        title={strings.settings.restoreConfirmTitle}
        onClose={() => setPendingRestore(null)}
        maxWidthClass="max-w-md"
      >
        <p className="text-sm leading-relaxed text-slate-600">{strings.settings.restoreConfirmMessage}</p>
        {pendingRestore && (
          <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-700">
            <div>Incomes: {pendingRestore.data.incomes.length}</div>
            <div>Expenses: {pendingRestore.data.expenses.length}</div>
            <div>Repayments: {pendingRestore.data.advance_repayments.length}</div>
          </div>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setPendingRestore(null)}
            className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {strings.common.cancel}
          </button>
          <button
            type="button"
            disabled={restoring}
            onClick={() => void handleConfirmRestore()}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {restoring ? strings.common.submitting : strings.settings.restoreButton}
          </button>
        </div>
      </Modal>
    </div>
  );
}
