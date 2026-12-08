import { ClipboardList, Home, ListTodo, UserRound } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';

import { useAuth } from '../../features/auth/AuthContext';
import { fetchWithCache, getCachedQuery, invalidateQueryCache, todoSummaryCacheKey } from '../../lib/queryCache';
import { prefetchRoute } from '../../lib/routePrefetch';
import { supabase } from '../../lib/supabase';
import { loadTodoSummary, type TodoSummary } from '../../services/todo.service';
import { HierarchicalBackGuard } from './HierarchicalBackGuard';
import { RouteScrollReset } from './RouteScrollReset';

const staffNavItems = [
  { to: '/app', label: '首页', icon: Home },
  { to: '/app/workbench', label: '工作台', icon: ClipboardList },
  { to: '/app/todos', label: '待办', icon: ListTodo },
  { to: '/app/account', label: '我的', icon: UserRound },
];

const adminNavItems = [
  { to: '/app', label: '首页', icon: Home },
  { to: '/app/workbench', label: '工作台', icon: ClipboardList },
  { to: '/app/todos', label: '待办', icon: ListTodo },
  { to: '/app/account', label: '我的', icon: UserRound },
];

const isItemActive = (pathname: string, to: string) => {
  if (to === '/app') return pathname === '/app' || pathname === '/app/messages';
  if (to === '/app/todos') return pathname.startsWith('/app/todos');
  if (to === '/app/account') return pathname.startsWith('/app/account');
  return !['/app', '/app/messages'].includes(pathname)
    && !pathname.startsWith('/app/todos')
    && !pathname.startsWith('/app/account');
};

const TODO_BADGE_STALE_MS = 20_000;
const FOCUS_REFRESH_COOLDOWN_MS = 10_000;
const REALTIME_DEBOUNCE_MS = 350;

export function AppLayout() {
  const auth = useAuth();
  const location = useLocation();
  const storeIds = useMemo(() => auth.availableStores.map((store) => store.id), [auth.availableStores]);
  const summaryInput = useMemo(() => (
    auth.profile
      ? {
          isAdmin: auth.profile.role === 'admin',
          isManager: auth.profile.role === 'manager',
          profileId: auth.profile.id,
          storeId: auth.store?.id,
          storeIds,
        }
      : null
  ), [auth.profile, auth.store?.id, storeIds]);
  const summaryKey = summaryInput ? todoSummaryCacheKey(summaryInput) : '';
  const [todoCount, setTodoCount] = useState<number>(() => (
    summaryKey ? (getCachedQuery<TodoSummary>(summaryKey)?.count ?? 0) : 0
  ));
  const lastFocusRefreshRef = useRef(0);
  const realtimeTimerRef = useRef<number | null>(null);

  const navItems = auth.profile?.role === 'admin'
    ? adminNavItems
    : staffNavItems;

  const refreshTodoCount = useCallback(async (force = false) => {
    if (!supabase || !summaryInput || !summaryKey) {
      setTodoCount(0);
      return;
    }
    try {
      const summary = await fetchWithCache(
        summaryKey,
        () => loadTodoSummary(supabase!, summaryInput),
        { force, staleTimeMs: TODO_BADGE_STALE_MS },
      );
      setTodoCount(summary.count);
    } catch {
      // Keep the last known count on transient network hiccups instead of flashing to 0.
    }
  }, [summaryInput, summaryKey]);

  // Passive navigation check uses SWR cache (zero extra calls if refreshed within 20s).
  useEffect(() => {
    void refreshTodoCount(false);
  }, [location.pathname, refreshTodoCount]);

  useEffect(() => {
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < FOCUS_REFRESH_COOLDOWN_MS) return;
      lastFocusRefreshRef.current = now;
      void refreshTodoCount(false);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshTodoCount]);

  useEffect(() => {
    const onTodoChanged = () => {
      invalidateQueryCache('todo-summary:');
      invalidateQueryCache('todo-page:');
      void refreshTodoCount(true);
    };
    window.addEventListener('storehub:todos-changed', onTodoChanged);
    return () => window.removeEventListener('storehub:todos-changed', onTodoChanged);
  }, [refreshTodoCount]);

  useEffect(() => {
    const client = supabase;
    if (!client || !auth.profile) return undefined;
    const scheduleRealtimeRefresh = () => {
      if (realtimeTimerRef.current !== null) window.clearTimeout(realtimeTimerRef.current);
      realtimeTimerRef.current = window.setTimeout(() => {
        realtimeTimerRef.current = null;
        invalidateQueryCache('todo-summary:');
        void refreshTodoCount(true);
      }, REALTIME_DEBOUNCE_MS);
    };
    const channel = client.channel(`todo-badge:${auth.profile.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'v2_tasks' }, scheduleRealtimeRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'product_feedback' }, scheduleRealtimeRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'v2_notice_recipients' }, scheduleRealtimeRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payroll_overtime_requests' }, scheduleRealtimeRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_missing_punch_todos' }, scheduleRealtimeRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payroll_payslips' }, scheduleRealtimeRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, scheduleRealtimeRefresh)
      .subscribe();
    return () => {
      if (realtimeTimerRef.current !== null) {
        window.clearTimeout(realtimeTimerRef.current);
        realtimeTimerRef.current = null;
      }
      void client.removeChannel(channel);
    };
  }, [auth.profile, refreshTodoCount]);

  // Gently warm the lazy primary tabs during browser idle time so tab switching is instant.
  useEffect(() => {
    if (!auth.profile) return undefined;
    const warmPrimaryTabs = () => {
      prefetchRoute('/app/todos');
      prefetchRoute('/app/account');
      prefetchRoute('/app/schedules');
    };
    const timer = window.setTimeout(warmPrimaryTabs, 1200);
    return () => window.clearTimeout(timer);
  }, [auth.profile]);

  return (
    <div className="min-h-[100dvh] bg-canvas">
      <RouteScrollReset />
      <HierarchicalBackGuard />
      <main className="app-content mx-auto w-full max-w-5xl">
        <Outlet />
      </main>
      <nav aria-label="主导航" className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-slate-200/80 bg-white/90 px-3 pt-1.5 shadow-nav backdrop-blur-md">
        <div
          className="mx-auto grid max-w-lg gap-1"
          style={{ gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}
        >
          {navItems.map(({ to, label, icon: Icon }) => {
            const active = isItemActive(location.pathname, to);
            const warm = () => prefetchRoute(to);
            return (
              <Link
                aria-current={active ? 'page' : undefined}
                key={to}
                onFocus={warm}
                onPointerEnter={warm}
                onTouchStart={warm}
                replace
                to={to}
                className={`group flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold transition-colors ${active ? 'text-brand-700' : 'text-slate-500 hover:text-slate-800'}`}
              >
                <span className={`relative flex h-7 min-w-12 items-center justify-center rounded-full transition-all duration-150 ${active ? 'bg-brand-50 text-brand-700 ring-1 ring-brand-200/70' : 'group-hover:bg-slate-100/80'}`}><Icon aria-hidden="true" className={active ? 'h-[19px] w-[19px] stroke-[2.25]' : 'h-[19px] w-[19px]'} />{to === '/app/todos' && todoCount > 0 ? <span aria-label={`${todoCount} 条待办`} className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-[18px] text-white shadow-sm ring-2 ring-white">{todoCount > 99 ? '99+' : todoCount}</span> : null}</span>
                <span className={active ? 'font-bold' : ''}>{label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
