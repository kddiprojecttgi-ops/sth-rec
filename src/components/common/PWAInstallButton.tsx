import React, { useState } from 'react';
import { Download, Share, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall.ts';
import type { StringsSchema } from '../../strings/en.ts';

interface PWAInstallButtonProps {
  strings: StringsSchema;
  variant?: 'sidebar' | 'header';
}

export function PWAInstallButton({ strings, variant = 'header' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const baseClass =
    variant === 'sidebar'
      ? 'flex w-full items-center gap-2 rounded-lg border border-slate-700/80 bg-slate-800/70 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800'
      : 'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0';

  if (isInstallable) {
    return (
      <button type="button" onClick={() => void install()} className={baseClass}>
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>{strings.pwa.installApp}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button type="button" onClick={() => setShowIOSGuide(true)} className={baseClass}>
          <Smartphone className="h-3.5 w-3.5 shrink-0" />
          <span>{strings.pwa.installIOS}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
            <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl">
              <div className="mb-4 flex items-center gap-3">
                <img
                  src="/apple-touch-icon.png"
                  alt={strings.appName}
                  className="h-12 w-12 rounded-xl border border-slate-200 object-cover"
                />
                <h3 className="text-base font-bold text-slate-900">{strings.pwa.iosModalTitle}</h3>
              </div>
              <div className="space-y-2.5 text-sm text-slate-700">
                <p className="flex items-center gap-2">
                  <Share className="h-4 w-4 shrink-0 text-slate-500" />
                  <span>{strings.pwa.iosStep1}</span>
                </p>
                <p>{strings.pwa.iosStep2}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-xl bg-slate-900 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
              >
                {strings.pwa.close}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
