import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  Globe,
  HandCoins,
  History,
  LayoutDashboard,
  Lock,
  Menu,
  Settings,
  X,
} from 'lucide-react';
import { api, setAuthToken, setUnauthorizedHandler } from './services/api.ts';
import { getStrings } from './strings/index.ts';
import type { LanguageCode, PageRoute, UserPreferences } from './types/index.ts';
import { PinLockScreen } from './components/common/PinLockScreen.tsx';
import { PWAInstallButton } from './components/common/PWAInstallButton.tsx';
import { ToastContainer, type ToastMessage } from './components/common/Toast.tsx';
const DashboardView = lazy(() =>
  import('./components/dashboard/DashboardView.tsx').then((m) => ({ default: m.DashboardView }))
);
const IncomeView = lazy(() =>
  import('./components/income/IncomeView.tsx').then((m) => ({ default: m.IncomeView }))
);
const ExpensesView = lazy(() =>
  import('./components/expenses/ExpensesView.tsx').then((m) => ({ default: m.ExpensesView }))
);
const RepaymentsView = lazy(() =>
  import('./components/repayments/RepaymentsView.tsx').then((m) => ({ default: m.RepaymentsView }))
);
const ReportsView = lazy(() =>
  import('./components/reports/ReportsView.tsx').then((m) => ({ default: m.ReportsView }))
);
const AuditView = lazy(() =>
  import('./components/audit/AuditView.tsx').then((m) => ({ default: m.AuditView }))
);
const SettingsView = lazy(() =>
  import('./components/settings/SettingsView.tsx').then((m) => ({ default: m.SettingsView }))
);

const DEFAULT_PREFS: UserPreferences = {
  language: 'my',
  decimalMode: 'auto',
  showCurrencySymbol: true,
  timezone: 'Asia/Yangon',
  timeFormat: '24h',
  defaultPageSize: 20,
  autoLockMinutes: 15,
};

export default function App() {
  const [booting, setBooting] = useState(true);
  const [pinConfigured, setPinConfigured] = useState(true);
  const [pinLength, setPinLength] = useState<number | undefined>(undefined);
  const [envPinActive, setEnvPinActive] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);
  const [dbMode, setDbMode] = useState<'supabase' | 'local'>('local');
  const [expiresAt, setExpiresAt] = useState<number | null>(null);

  const [prefs, setPrefs] = useState<UserPreferences>(DEFAULT_PREFS);
  const [route, setRoute] = useState<PageRoute>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const toastCounter = useRef(0);
  const lastActivityRef = useRef<number>(Date.now());
  const drawerRef = useRef<HTMLElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);

  const strings = getStrings(prefs.language);

  const addToast = useCallback((type: 'success' | 'error', message: string) => {
    toastCounter.current += 1;
    const id = toastCounter.current;
    setToasts((prev) => [...prev, { id, type, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const handleSuccess = useCallback((msg: string) => addToast('success', msg), [addToast]);
  const handleError = useCallback((msg: string) => addToast('error', msg), [addToast]);

  const handleSessionExpired = useCallback(() => {
    setAuthToken(null);
    setAuthenticated(false);
    setExpiresAt(null);
    setSessionExpiredNotice(true);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(handleSessionExpired);
  }, [handleSessionExpired]);

  const checkAuthStatus = useCallback(async () => {
    try {
      const status = await api.getAuthStatus();
      setPinConfigured(status.pinConfigured);
      setPinLength(status.pinLength);
      setEnvPinActive(status.envPinActive);
      if (status.dbMode) {
        setDbMode(status.dbMode);
      }
      if (status.language) {
        setPrefs((p) => ({ ...p, language: status.language! }));
      }
      if (status.authenticated) {
        setAuthenticated(true);
        setExpiresAt(status.expiresAt ?? null);
      }
    } catch (err) {
      handleError(err instanceof Error ? err.message : strings.common.networkError);
    } finally {
      setBooting(false);
    }
  }, [handleError, strings.common.networkError]);

  useEffect(() => {
    void checkAuthStatus();
  }, [checkAuthStatus]);

  const loadSettings = useCallback(async () => {
    try {
      const res = await api.getSettings();
      setPrefs(res.preferences);
      if (res.preferences.pinLength) {
        setPinLength(res.preferences.pinLength);
      }
      setDbMode(res.dbMode);
      setEnvPinActive(res.envPinActive);
    } catch {
      // handled by unauthorized handler if 401
    }
  }, []);

  const handleAuthenticated = useCallback(
    async (token: string, tokenExp: number) => {
      setAuthToken(token);
      setAuthenticated(true);
      setPinConfigured(true);
      setSessionExpiredNotice(false);
      setExpiresAt(tokenExp);
      lastActivityRef.current = Date.now();
      await loadSettings();
    },
    [loadSettings]
  );

  const handleLockApp = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // ignore if already expired
    } finally {
      setAuthToken(null);
      setAuthenticated(false);
      setExpiresAt(null);
      setSessionExpiredNotice(false);
      setMobileNavOpen(false);
    }
  }, []);

  // Track user activity for auto-lock & server token expiration
  useEffect(() => {
    if (!authenticated) return;

    const bumpActivity = () => {
      lastActivityRef.current = Date.now();
    };
    const events = ['mousedown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, bumpActivity, { passive: true }));

    const interval = window.setInterval(() => {
      const now = Date.now();
      const idleMs = prefs.autoLockMinutes * 60 * 1000;
      if (now - lastActivityRef.current >= idleMs) {
        void handleLockApp();
        setSessionExpiredNotice(true);
        return;
      }
      if (expiresAt && now >= expiresAt) {
        handleSessionExpired();
      }
    }, 15000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, bumpActivity));
      window.clearInterval(interval);
    };
  }, [authenticated, prefs.autoLockMinutes, expiresAt, handleLockApp, handleSessionExpired]);

  // Close mobile navigation drawer on Escape key
  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileNavOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileNavOpen]);

  // Touch swipe gestures: left-to-right opens mobile nav drawer, right-to-left closes it
  useEffect(() => {
    if (!authenticated) return;

    let startX = 0;
    let startY = 0;
    let latestDx = 0;
    let tracking = false;
    let dragging = false;
    let isEdgeStart = false;
    let axisLock: 'x' | 'y' | null = null;
    let drawerWidth = 288;

    const isBlockedTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof Element)) return false;
      if (target.closest('input, textarea, select, [contenteditable="true"], .recharts-wrapper')) {
        return true;
      }
      let el: Element | null = target;
      while (el && el !== document.body) {
        const style = window.getComputedStyle(el);
        const overflowX = style.overflowX;
        if (
          (overflowX === 'auto' || overflowX === 'scroll') &&
          el.scrollWidth > el.clientWidth + 2
        ) {
          return true;
        }
        el = el.parentElement;
      }
      return false;
    };

    const clearInlineStyles = () => {
      if (drawerRef.current) {
        drawerRef.current.style.transition = '';
        drawerRef.current.style.transform = '';
      }
      if (backdropRef.current) {
        backdropRef.current.style.transition = '';
        backdropRef.current.style.opacity = '';
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || window.innerWidth >= 1024) {
        tracking = false;
        return;
      }
      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      latestDx = 0;
      dragging = false;
      axisLock = null;
      isEdgeStart = startX <= 48;
      drawerWidth = Math.min(288, window.innerWidth * 0.82);

      if (mobileNavOpen) {
        tracking = true;
      } else {
        tracking = isEdgeStart || !isBlockedTarget(e.target);
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (!axisLock) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        axisLock = Math.abs(dx) > Math.abs(dy) * 1.25 ? 'x' : 'y';
        if (axisLock === 'y') {
          tracking = false;
          return;
        }
      }

      if (!mobileNavOpen && dx <= 0) return;
      if (mobileNavOpen && dx >= 0) return;

      latestDx = dx;
      const showLiveDrag = mobileNavOpen || isEdgeStart || dx > 20;
      if (!showLiveDrag) return;

      dragging = true;
      const rawOffset = mobileNavOpen
        ? Math.max(-drawerWidth, Math.min(0, dx))
        : Math.max(-drawerWidth, Math.min(0, dx - drawerWidth));
      const progress = Math.max(0, Math.min(1, 1 + rawOffset / drawerWidth));

      if (drawerRef.current) {
        drawerRef.current.style.transition = 'none';
        drawerRef.current.style.transform = `translate3d(${rawOffset}px, 0, 0)`;
      }
      if (backdropRef.current) {
        backdropRef.current.style.transition = 'none';
        backdropRef.current.style.opacity = String(progress);
      }
    };

    const onTouchEnd = () => {
      if (!tracking) return;
      const wasDragging = dragging;
      const dx = latestDx;
      tracking = false;
      dragging = false;
      axisLock = null;

      clearInlineStyles();

      if (!wasDragging) return;
      if (!mobileNavOpen && dx >= 65) {
        setMobileNavOpen(true);
      } else if (mobileNavOpen && dx <= -65) {
        setMobileNavOpen(false);
      }
    };

    const onTouchCancel = () => {
      tracking = false;
      dragging = false;
      axisLock = null;
      clearInlineStyles();
    };

    document.addEventListener('touchstart', onTouchStart, { passive: true });
    document.addEventListener('touchmove', onTouchMove, { passive: true });
    document.addEventListener('touchend', onTouchEnd, { passive: true });
    document.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      clearInlineStyles();
      document.removeEventListener('touchstart', onTouchStart);
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [authenticated, mobileNavOpen]);

  const handleToggleLanguage = async (lang: LanguageCode) => {
    setPrefs((prev) => ({ ...prev, language: lang }));
    if (authenticated) {
      try {
        const res = await api.updateSettings({ language: lang });
        setPrefs(res.preferences);
      } catch {
        // ignore
      }
    }
  };

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-900 text-sm font-medium text-slate-200">
        {strings.common.loading}
      </div>
    );
  }

  if (!authenticated) {
    return (
      <>
        <PinLockScreen
          pinConfigured={pinConfigured}
          pinLength={pinLength}
          envPinActive={envPinActive}
          language={prefs.language}
          sessionExpiredNotice={sessionExpiredNotice}
          onLanguageChange={(lang) => setPrefs((p) => ({ ...p, language: lang }))}
          onAuthenticated={(tok, exp) => void handleAuthenticated(tok, exp)}
        />
        <ToastContainer
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </>
    );
  }

  const navItems: Array<{ id: PageRoute; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dashboard', label: strings.nav.dashboard, icon: LayoutDashboard },
    { id: 'income', label: strings.nav.income, icon: ArrowDownLeft },
    { id: 'expenses', label: strings.nav.expenses, icon: ArrowUpRight },
    { id: 'repayments', label: strings.nav.repayments, icon: HandCoins },
    { id: 'reports', label: strings.nav.reports, icon: BarChart3 },
    { id: 'audit', label: strings.nav.audit, icon: History },
    { id: 'settings', label: strings.nav.settings, icon: Settings },
  ];

  const activeNav = navItems.find((n) => n.id === route) ?? navItems[0];
  const ActiveIcon = activeNav.icon;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Left Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-slate-200 bg-slate-50 text-slate-900 lg:flex no-print">
        <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-5">
          <img
            src="/pwa-192x192.png"
            alt={strings.appName}
            className="h-9 w-9 shrink-0 rounded-lg border border-slate-200 bg-white object-cover"
          />
          <div className="min-w-0">
            <h1 className="truncate text-base font-bold tracking-tight text-slate-900">{strings.appName}</h1>
            <p className="mt-0.5 truncate text-[11px] leading-snug text-slate-500">{strings.appSubtitle}</p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = route === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setRoute(item.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium transition-colors ${
                  active
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-200/60 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="space-y-2 border-t border-slate-200 p-3">
          <PWAInstallButton strings={strings} variant="sidebar" />
          <button
            type="button"
            onClick={() => void handleToggleLanguage(prefs.language === 'my' ? 'en' : 'my')}
            className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100"
          >
            <span className="inline-flex items-center gap-2">
              <Globe className="h-3.5 w-3.5" />
              <span>{strings.auth.languageToggle}</span>
            </span>
            <span className="font-semibold text-slate-900">
              {prefs.language === 'my' ? 'မြန်မာ' : 'EN'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleLockApp()}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-50 hover:text-rose-700"
          >
            <Lock className="h-3.5 w-3.5" />
            <span>{strings.nav.lockApp}</span>
          </button>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 lg:hidden no-print">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            className="rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50"
            aria-label="Open navigation"
          >
            <Menu className="h-4 w-4" />
          </button>
          <div className="flex min-w-0 items-center gap-2">
            <ActiveIcon className="h-4 w-4 shrink-0 text-slate-700" />
            <span className="truncate text-sm font-bold text-slate-900">{activeNav.label}</span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton strings={strings} variant="header" />
          <button
            type="button"
            onClick={() => void handleToggleLanguage(prefs.language === 'my' ? 'en' : 'my')}
            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            {prefs.language === 'my' ? 'EN' : 'မြန်မာ'}
          </button>
          <button
            type="button"
            onClick={() => void handleLockApp()}
            className="rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50"
            aria-label={strings.nav.lockApp}
          >
            <Lock className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Mobile Slide-Out Drawer */}
      <div
        aria-hidden={!mobileNavOpen}
        className={`fixed inset-0 z-50 flex lg:hidden no-print ${
          mobileNavOpen ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        <div
          ref={backdropRef}
          onClick={() => setMobileNavOpen(false)}
          className={`fixed inset-0 bg-slate-900/40 transition-opacity duration-300 ease-out ${
            mobileNavOpen ? 'opacity-100' : 'opacity-0'
          }`}
        />
        <aside
          ref={drawerRef}
          className={`relative z-10 flex w-72 max-w-[82vw] transform flex-col border-r border-slate-200 bg-slate-50 text-slate-900 shadow-2xl transition-transform duration-300 ease-out ${
            mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <img
                src="/pwa-192x192.png"
                alt={strings.appName}
                className="h-8 w-8 shrink-0 rounded-lg border border-slate-200 bg-white object-cover"
              />
              <span className="truncate text-sm font-bold text-slate-900">{strings.appName}</span>
            </div>
            <button
              type="button"
              tabIndex={mobileNavOpen ? 0 : -1}
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation"
              className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = route === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  tabIndex={mobileNavOpen ? 0 : -1}
                  onClick={() => {
                    setRoute(item.id);
                    setMobileNavOpen(false);
                  }}
                  className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-3 text-left text-sm font-medium transition-colors ${
                    active
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-200/60 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
          <div className="space-y-2 border-t border-slate-200 p-3">
            <PWAInstallButton strings={strings} variant="sidebar" />
            <button
              type="button"
              tabIndex={mobileNavOpen ? 0 : -1}
              onClick={() => void handleLockApp()}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-50 hover:text-rose-700"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>{strings.nav.lockApp}</span>
            </button>
          </div>
        </aside>
      </div>

      {/* Main Content Area */}
      <div className="lg:pl-64">
        {/* Desktop Breadcrumb Bar */}
        <header className="hidden items-center justify-between gap-8 border-b border-slate-200 bg-white px-8 py-4 lg:flex no-print">
          <div className="flex items-center gap-2 text-sm text-slate-600 whitespace-nowrap shrink-0">
            <span className="font-medium text-slate-400">{strings.appName}</span>
            <span aria-hidden="true">/</span>
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
              <ActiveIcon className="h-4 w-4 shrink-0 text-slate-700" />
              <span>{activeNav.label}</span>
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton strings={strings} variant="header" />
            <button
              type="button"
              onClick={() => setRoute('expenses')}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              {strings.expenses.formTitle}
            </button>
          </div>
        </header>

        <main className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8">
          <Suspense
            fallback={
              <div className="flex min-h-[240px] items-center justify-center text-sm font-medium text-slate-500">
                {strings.common.loading}
              </div>
            }
          >
            {route === 'dashboard' && (
              <DashboardView strings={strings} prefs={prefs} onError={handleError} />
            )}
            {route === 'income' && (
              <IncomeView
                strings={strings}
                prefs={prefs}
                onSuccess={handleSuccess}
                onError={handleError}
              />
            )}
            {route === 'expenses' && (
              <ExpensesView
                strings={strings}
                prefs={prefs}
                onSuccess={handleSuccess}
                onError={handleError}
              />
            )}
            {route === 'repayments' && (
              <RepaymentsView
                strings={strings}
                prefs={prefs}
                onSuccess={handleSuccess}
                onError={handleError}
              />
            )}
            {route === 'reports' && (
              <ReportsView
                strings={strings}
                prefs={prefs}
                onSuccess={handleSuccess}
                onError={handleError}
              />
            )}
            {route === 'audit' && (
              <AuditView strings={strings} prefs={prefs} onError={handleError} />
            )}
            {route === 'settings' && (
              <SettingsView
                strings={strings}
                prefs={prefs}
                dbMode={dbMode}
                envPinActive={envPinActive}
                onPreferencesUpdated={(updated) => setPrefs(updated)}
                onTokenUpdated={(tok, exp) => {
                  setAuthToken(tok);
                  setExpiresAt(exp);
                }}
                onSuccess={handleSuccess}
                onError={handleError}
              />
            )}
          </Suspense>
        </main>
      </div>

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
