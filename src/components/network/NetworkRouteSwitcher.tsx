import { ArrowLeftRight, CheckCircle2, Globe, Info, ShieldCheck, X } from 'lucide-react';
import { useState } from 'react';

import {
  buildRouteSwitchUrl,
  currentAppEnvironment,
  detectCurrentNetworkRoute,
  getEnvironmentNetworkRoutes,
  type NetworkRouteOption,
} from '../../config/networkRoutes';

interface NetworkRouteSwitcherProps {
  className?: string;
  isAuthenticated?: boolean;
  onNavigate?: (url: string) => void;
  variant?: 'card' | 'pill';
}

export function NetworkRouteSwitcher({
  className = '',
  isAuthenticated = false,
  onNavigate,
  variant = 'pill',
}: NetworkRouteSwitcherProps) {
  const [open, setOpen] = useState(false);
  const environment = currentAppEnvironment();
  const routes = getEnvironmentNetworkRoutes(environment);
  const activeRoute = detectCurrentNetworkRoute(undefined, environment);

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
    window.location.assign(targetUrl);
  };

  const currentLabel = activeRoute ? activeRoute.shortLabel : '本地/自定义线路';
  const isDirect = activeRoute?.id === 'tencent-direct';

  return (
    <>
      {variant === 'card' ? (
        <div className={`flex w-full max-w-md items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white/90 px-4 py-2.5 shadow-card ${className}`}>
          <div className="flex min-w-0 items-center gap-2.5">
            <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${isDirect ? 'bg-emerald-50 text-emerald-700' : 'bg-brand-50 text-brand-700'}`}>
              <Globe aria-hidden="true" className="h-4 w-4" />
            </span>
            <div className="min-w-0 text-left">
              <p className="text-[11px] font-medium text-slate-500">当前访问线路</p>
              <p className="truncate text-xs font-bold text-slate-800">
                {activeRoute ? `${activeRoute.label}` : currentLabel}
              </p>
            </div>
          </div>
          <button
            className="ui-interactive inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50/80 px-3 text-xs font-bold text-brand-700 hover:bg-brand-100/80"
            onClick={() => setOpen(true)}
            type="button"
          >
            <ArrowLeftRight aria-hidden="true" className="h-3.5 w-3.5" />
            切换线路
          </button>
        </div>
      ) : (
        <button
          aria-label="切换访问线路"
          className={`ui-interactive inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
            isDirect
              ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800 hover:bg-emerald-100/80'
              : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700'
          } ${className}`}
          onClick={() => setOpen(true)}
          type="button"
        >
          <Globe aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{currentLabel}</span>
          <span className="text-[11px] font-bold opacity-80">· 切换线路</span>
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
          <div className="ui-card w-full max-w-md overflow-hidden p-4 shadow-xl sm:p-5">
            <header className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-brand-700">
                  {environment === 'production' ? '正式环境 · 双线路切换' : '测试环境 · 双线路切换'}
                </p>
                <h2 className="mt-0.5 text-lg font-bold text-slate-900" id="network-route-switcher-title">
                  切换访问线路
                </h2>
              </div>
              <button
                aria-label="关闭切换线路弹窗"
                className="ui-icon-button"
                onClick={() => setOpen(false)}
                type="button"
              >
                <X className="h-5 w-5" />
              </button>
            </header>

            <p className="mt-2 text-xs leading-5 text-slate-500">
              两条线路连接同一个{environment === 'production' ? '正式' : '测试'}数据库，业务数据实时同步。国内无代理网络推荐优先使用「线路一 · 腾讯云直连」。
            </p>

            <div className="mt-3.5 space-y-2.5">
              {routes.map((route) => {
                const isCurrent = activeRoute?.id === route.id;
                return (
                  <button
                    className={`w-full rounded-xl border p-3.5 text-left transition ${
                      isCurrent
                        ? 'border-brand-500 bg-brand-50/70 ring-1 ring-brand-200'
                        : 'border-slate-200 bg-white hover:border-brand-300 hover:bg-slate-50/80'
                    }`}
                    key={route.id}
                    onClick={() => handleSelectRoute(route)}
                    type="button"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-bold text-slate-900">{route.label}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                            route.recommended
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}>
                            {route.badge}
                          </span>
                        </div>
                        <p className="mt-1 text-xs leading-5 text-slate-600">{route.description}</p>
                        <p className="mt-1 truncate font-mono text-[11px] text-slate-400">{route.origin.replace(/^https:\/\//, '')}</p>
                      </div>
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
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-3.5 flex items-start gap-2 rounded-xl border border-amber-200/80 bg-amber-50/80 p-3 text-xs leading-5 text-amber-900">
              <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <p>
                {isAuthenticated
                  ? '两条线路域名不同，浏览器登录状态相互独立。切换后可能需要重新登录一次，已保存的门店数据不受影响。'
                  : '两条线路域名不同，浏览器登录状态各自独立；如在当前线路加载缓慢，可直接切换后登录使用。'}
              </p>
            </div>

            <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 text-emerald-600" />
                严格隔离{environment === 'production' ? '正式' : '测试'}环境数据
              </span>
              <button
                className="font-semibold text-slate-600 hover:text-slate-900"
                onClick={() => setOpen(false)}
                type="button"
              >
                保持当前线路
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
