import React, { useEffect, useState } from 'react';
import { Delete, Globe, Loader2, Lock, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../../services/api.ts';
import type { LanguageCode } from '../../types/index.ts';
import { getStrings } from '../../strings/index.ts';

interface PinLockScreenProps {
  pinConfigured: boolean;
  pinLength?: number;
  envPinActive: boolean;
  language: LanguageCode;
  sessionExpiredNotice: boolean;
  onLanguageChange: (lang: LanguageCode) => void;
  onAuthenticated: (token: string, expiresAt: number) => void;
}

export function PinLockScreen({
  pinConfigured,
  pinLength,
  envPinActive,
  language,
  sessionExpiredNotice,
  onLanguageChange,
  onAuthenticated,
}: PinLockScreenProps) {
  const strings = getStrings(language);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [lockSeconds, setLockSeconds] = useState(0);

  useEffect(() => {
    if (lockSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setLockSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockSeconds]);

  const executeVerify = async (pinValue: string) => {
    if (loading || lockSeconds > 0) return;
    if (!/^\d{4,8}$/.test(pinValue)) {
      setError(strings.auth.invalidPinFormat);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await api.verifyPin(pinValue);
      onAuthenticated(res.token, res.expiresAt);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429 && err.retryAfterSeconds) {
          setLockSeconds(err.retryAfterSeconds);
          setError(`${strings.auth.lockedWait} ${err.retryAfterSeconds} ${strings.auth.seconds}`);
        } else if (err.remainingAttempts !== undefined) {
          setError(`${err.message} (${strings.auth.remainingAttempts} ${err.remainingAttempts})`);
        } else {
          setError(err.message);
        }
      } else {
        setError(strings.common.networkError);
      }
      setPin('');
    } finally {
      setLoading(false);
    }
  };

  const appendDigit = (digit: string) => {
    if (lockSeconds > 0 || loading) return;
    setError(null);
    const maxLen = pinConfigured && pinLength ? pinLength : 8;
    if (pin.length >= maxLen) return;
    const nextPin = pin + digit;
    setPin(nextPin);

    // Auto verify once target PIN length is reached
    if (pinConfigured && pinLength && nextPin.length === pinLength) {
      void executeVerify(nextPin);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || lockSeconds > 0) return;
    setError(null);

    if (pinConfigured) {
      await executeVerify(pin);
      return;
    }

    if (!/^\d{4,8}$/.test(pin)) {
      setError(strings.auth.invalidPinFormat);
      return;
    }

    if (pin !== confirmPin) {
      setError(strings.auth.pinMismatch);
      return;
    }

    setLoading(true);
    try {
      const res = await api.setupPin(pin, confirmPin);
      onAuthenticated(res.token, res.expiresAt);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError(strings.common.networkError);
      }
      setPin('');
      setConfirmPin('');
    } finally {
      setLoading(false);
    }
  };

  const effectiveMaxLen = pinConfigured && pinLength ? pinLength : 8;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-900 px-4 py-8">
      <div className="mb-6 flex items-center gap-2">
        <button
          type="button"
          onClick={() => onLanguageChange(language === 'my' ? 'en' : 'my')}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700"
        >
          <Globe className="h-3.5 w-3.5" />
          <span>{language === 'my' ? 'English' : 'မြန်မာ'}</span>
        </button>
      </div>

      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-white p-6 shadow-2xl sm:p-8">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-slate-900 text-white">
            {pinConfigured ? <Lock className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />}
          </div>
          <h1 className="text-xl font-bold text-slate-900 text-balance">
            {pinConfigured ? strings.auth.unlockTitle : strings.auth.setupTitle}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            {pinConfigured ? strings.auth.unlockSubtitle : strings.auth.setupSubtitle}
          </p>
        </div>

        {sessionExpiredNotice && (
          <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            {strings.auth.sessionExpired}
          </div>
        )}

        {envPinActive && (
          <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-600">
            {strings.auth.envManagedNotice}
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
            {lockSeconds > 0 ? `${strings.auth.lockedWait} ${lockSeconds} ${strings.auth.seconds}` : error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              {strings.auth.pinLabel}
            </label>
            <input
              type="password"
              inputMode="numeric"
              pattern="\d*"
              maxLength={effectiveMaxLen}
              value={pin}
              disabled={loading || lockSeconds > 0}
              onChange={(e) => {
                setError(null);
                const nextVal = e.target.value.replace(/\D/g, '').slice(0, effectiveMaxLen);
                setPin(nextVal);
                if (pinConfigured && pinLength && nextVal.length === pinLength) {
                  void executeVerify(nextVal);
                }
              }}
              placeholder={
                pinConfigured && pinLength
                  ? `${pinLength} ${language === 'my' ? 'လုံး ထည့်ပါ' : 'digits'}`
                  : strings.auth.pinPlaceholder
              }
              autoFocus
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-3 text-center font-mono text-lg tracking-[0.35em] text-slate-900 placeholder:font-sans placeholder:text-sm placeholder:tracking-normal focus:border-slate-900 focus:bg-white focus:outline-none disabled:opacity-50"
            />

            {pinConfigured && pinLength && (
              <div className="mt-2.5 flex items-center justify-center gap-2" aria-hidden="true">
                {Array.from({ length: pinLength }).map((_, idx) => (
                  <span
                    key={idx}
                    className={`inline-block h-2.5 w-2.5 rounded-full transition-all duration-150 ${
                      idx < pin.length
                        ? 'scale-115 bg-slate-900'
                        : 'border border-slate-300 bg-slate-100'
                    }`}
                  />
                ))}
              </div>
            )}
          </div>

          {!pinConfigured && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">
                {strings.auth.confirmPinLabel}
              </label>
              <input
                type="password"
                inputMode="numeric"
                pattern="\d*"
                maxLength={8}
                value={confirmPin}
                disabled={loading || lockSeconds > 0}
                onChange={(e) => {
                  setError(null);
                  setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 8));
                }}
                placeholder={strings.auth.pinPlaceholder}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-3 text-center font-mono text-lg tracking-[0.35em] text-slate-900 placeholder:font-sans placeholder:text-sm placeholder:tracking-normal focus:border-slate-900 focus:bg-white focus:outline-none disabled:opacity-50"
              />
            </div>
          )}

          {pinConfigured && (
            <div className="grid grid-cols-3 gap-2 pt-1">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                <button
                  key={digit}
                  type="button"
                  onClick={() => appendDigit(digit)}
                  disabled={lockSeconds > 0 || loading || (pinLength !== undefined && pin.length >= pinLength)}
                  className="rounded-xl border border-slate-200 bg-slate-50 py-3 font-mono text-base font-semibold text-slate-900 transition-colors hover:bg-slate-100 active:bg-slate-200 disabled:opacity-40"
                >
                  {digit}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPin('')}
                disabled={lockSeconds > 0 || loading}
                className="rounded-xl border border-slate-200 bg-white py-3 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-40"
              >
                {strings.auth.clearButton}
              </button>
              <button
                type="button"
                onClick={() => appendDigit('0')}
                disabled={lockSeconds > 0 || loading || (pinLength !== undefined && pin.length >= pinLength)}
                className="rounded-xl border border-slate-200 bg-slate-50 py-3 font-mono text-base font-semibold text-slate-900 transition-colors hover:bg-slate-100 active:bg-slate-200 disabled:opacity-40"
              >
                0
              </button>
              <button
                type="button"
                onClick={() => setPin((prev) => prev.slice(0, -1))}
                disabled={lockSeconds > 0 || loading || pin.length === 0}
                className="flex items-center justify-center rounded-xl border border-slate-200 bg-white py-3 text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-40"
                aria-label="Backspace"
              >
                <Delete className="h-4 w-4" />
              </button>
            </div>
          )}

          <button
            type="submit"
            disabled={loading || lockSeconds > 0 || (pinConfigured && pin.length < 4)}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{strings.common.submitting}</span>
              </>
            ) : pinConfigured ? (
              strings.auth.unlockButton
            ) : (
              strings.auth.setupButton
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
