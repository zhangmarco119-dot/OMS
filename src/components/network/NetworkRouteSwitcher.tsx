import { AlertTriangle, ArrowLeftRight, CheckCircle2, ChevronRight, Download, X } from 'lucide-react';
import { useState } from 'react';

import {
  buildRouteSwitchUrl,
  currentAppEnvironment,
  detectCurrentNetworkRoute,
  getEnvironmentNetworkRoutes,
  type NetworkRouteOption,
} from '../../config/networkRoutes';
import { currentRelease } from '../../config/release';
import { getAndroidApkDownloadUrl, getAndroidShellInfo, navigateInsideAndroidApp } from '../../lib/androidShell';

interface NetworkRouteSwitcherProps {
  className?: string;
  isAuthenticated?: boolean;
  onNavigate?: (url: string) => void;
  variant?: 'compact' | 'row';
}

export function NetworkRouteSwitcher({
  className = '',
  isAuthenticated = false,
  onNavigate,
  variant = 'row',
}: NetworkRouteSwitcherProps) {
  const [open, setOpen] = useState(false);
  const environment = currentAppEnvironment();
  const routes = getEnvironmentNetworkRoutes(environment);
  const activeRoute = detectCurrentNetworkRoute(undefined, environment);
  const androidShell = getAndroidShellInfo();
  const needsAndroidApkUpdate = androidShell.isAndroidApp && !androidShell.supportsInAppRouteSwitch;
  const apkDownloadUrl = getAndroidApkDownloadUrl(environment, currentRelease.version, true);

  const handleSelectRoute = (route: NetworkRouteOption) => {
    if (activeRoute?.id === route.id) {
      setOpen(false);
      return;
    }
    const targetUrl = buildRouteSwitchUrl(route);
    setOpen(false);
    if (onNavigate) {
      onNavigate(targetUrl);
      return;
    }
    if (navigateInsideAndroidApp(targetUrl)) {
      return;
    }
    window.location.replace(targetUrl);
  };

  return (
    <>
      {variant === 'compact' ? (
        <button
          className={`ui-interactive inline-flex min-h-10 items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/90 px-4 text-xs font-semibold text-slate-600 shadow-card hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700 ${className}`}
          onClick={() => setOpen(true)}
          type="button"
        >
          <ArrowLeftRight aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
          <span>{activeRoute ? `切换线路（${activeRoute.label}）` : '切换线路'}</span>
        </button>
      ) : (
        <button
          className={`flex min-h-14 w-full items-center gap-3 border-t border-slate-100 px-4 text-left transition hover:bg-slate-50/80 sm:px-5 ${className}`}
          onClick={() => setOpen(true)}
          type="button"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
            <ArrowLeftRight aria-hidden="true" className="h-[18px] w-[18px]" />
          </span>
          <span className="flex-1 font-semibold text-ink">切换线路</span>
          {activeRoute ? <span className="text-xs font-medium text-slate-500">{activeRoute.label}</span> : null}
          <ChevronRight aria-hidden="true" className="h-5 w-5 text-slate-400" />
        </button>
      )}

      {open ? (
        <div
          aria-labelledby="network-route-switcher-title"
          aria-modal="true"
          className="fixed inset-0 z-[80] flex items-end justify-center bg-slate-950/45 p-3 sm:items-center sm:p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
          role="dialog"
        >
          <div className="ui-card w-full max-w-sm overflow-hidden p-4 shadow-xl sm:p-5">
            <header className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-bold text-slate-900" id="network-route-switcher-title">
                切换线路
              </h2>
              <button
                aria-label="关闭切换线路弹窗"
                className="ui-icon-button"
                onClick={() => setOpen(false)}
                type="button"
              >
                <X className="h-5 w-5" />
              </button>
            </header>

            <div className="mt-3.5 space-y-2.5">
              {routes.map((route) => {
                const isCurrent = activeRoute?.id === route.id;
                return (
                  <button
                    className={`flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition ${
                      isCurrent
                        ? 'border-brand-500 bg-brand-50/70 ring-1 ring-brand-200'
                        : 'border-slate-200 bg-white hover:border-brand-300 hover:bg-slate-50/80'
                    }`}
                    key={route.id}
                    onClick={() => handleSelectRoute(route)}
                    type="button"
                  >
                    <span className="text-sm font-bold text-slate-900">{route.label}</span>
                    {isCurrent ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-600 px-2.5 py-1 text-[11px] font-bold text-white">
                        <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
                        当前
                      </span>
                    ) : (
                      <span className="shrink-0 rounded-lg border border-brand-200 bg-white px-2.5 py-1 text-xs font-bold text-brand-700">
                        切换
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {isAuthenticated ? (
              <p className="mt-3 text-center text-xs text-slate-400">切换后需重新登录</p>
            ) : null}

            {needsAndroidApkUpdate ? (
              <div className="mt-3.5 rounded-xl border border-amber-200 bg-amber-50/90 p-3 text-xs leading-5 text-amber-900">
                <p className="flex items-start gap-1.5 font-semibold">
                  <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>当前安卓安装包为旧版，切换线路会跳转浏览器，请先下载覆盖安装新版 APP。</span>
                </p>
                <a
                  className="ui-interactive mt-2.5 inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-xs font-bold text-white hover:bg-brand-700"
                  download
                  href={apkDownloadUrl}
                >
                  <Download aria-hidden="true" className="h-3.5 w-3.5" />
                  下载新版安卓 APP（v{currentRelease.version}）
                </a>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
