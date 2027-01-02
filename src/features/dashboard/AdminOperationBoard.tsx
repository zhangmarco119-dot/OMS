import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  ClipboardCheck,
  ClipboardList,
  PackageCheck,
  PlusCircle,
  Store,
  TrendingUp,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { FeedbackBanner, StatusBadge } from '../../components/ui/Feedback';
import { SegmentedControl } from '../../components/ui/FormField';
import { SectionCard } from '../../components/ui/Surface';
import { useAuth } from '../auth/AuthContext';
import { formatMoney, todayInChina, type AdminPayrollSummary } from '../payroll/model';
import { defaultPayrollViewMonth } from '../payroll/monthSelection';
import { fetchWithCache, getCachedQuery, invalidateQueryCache, todoSummaryCacheKey } from '../../lib/queryCache';
import { prefetchRoute } from '../../lib/routePrefetch';
import { supabase } from '../../lib/supabase';
import { loadAdminOperationOverview, type AdminOperationOverview } from '../../services/admin-operation-overview.service';
import { loadAdminPayrollEstimates } from '../../services/payroll.service';
import { loadPayrollStatistics, type PayrollStatistics } from '../../services/payroll-statistics.service';
import { loadStoreClosures, storeOperatesOn, type StoreClosure } from '../../services/store-business.service';
import { loadTodoSummary, type TodoSummary } from '../../services/todo.service';
import { loadV2Analytics, type V2Analytics } from '../../services/v2-analytics.service';

export type BoardPeriod = 'today' | '7d' | 'month';

const shiftIsoDate = (isoDate: string, deltaDays: number) => {
  const date = new Date(`${isoDate}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + deltaDays);
  return date.toISOString().slice(0, 10);
};

const shiftYearMonth = (ym: string, deltaMonths: number) => {
  const [year, month] = ym.split('-').map(Number);
  const date = new Date(Date.UTC(year, (month - 1) + deltaMonths, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
};

const monthEndIso = (ym: string) => {
  const [year, month] = ym.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
};

const formatYearMonthLabel = (ym: string) => {
  const [year, month] = ym.split('-').map(Number);
  return `${year}年${month}月`;
};

const formatChinaDateLabel = (isoDate: string) => {
  const date = new Date(`${isoDate}T12:00:00+08:00`);
  if (Number.isNaN(date.getTime())) return isoDate;
  const weekday = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', weekday: 'short' }).format(date);
  const [year, month, day] = isoDate.split('-');
  return `${year}年${Number(month)}月${Number(day)}日 · ${weekday}`;
};

const periodDateRange = (today: string, period: BoardPeriod) => {
  if (period === 'today') return { dateFrom: today, dateTo: today };
  if (period === 'month') return { dateFrom: `${today.slice(0, 7)}-01`, dateTo: today };
  return { dateFrom: shiftIsoDate(today, -6), dateTo: today };
};

const formatPercent = (ratio: number | null) => (
  ratio === null || !Number.isFinite(ratio) ? '—' : `${(ratio * 100).toFixed(1)}%`
);

const ratioTone = (ratio: number | null) => {
  if (ratio === null || !Number.isFinite(ratio)) return { badge: 'neutral' as const, bar: 'bg-slate-300', label: '待营收数据' };
  const pct = ratio * 100;
  if (pct <= 25) return { badge: 'success' as const, bar: 'bg-brand-500', label: '健康区间' };
  if (pct <= 35) return { badge: 'warning' as const, bar: 'bg-amber-500', label: '需关注' };
  return { badge: 'danger' as const, bar: 'bg-red-500', label: '偏高预警' };
};

const quickActions = [
  { icon: PlusCircle, label: '发布任务', to: '/app/admin/tasks/publish', tint: 'bg-brand-50 text-brand-700' },
  { icon: PackageCheck, label: '到货汇总', to: '/app/admin/arrivals/summary', tint: 'bg-amber-50 text-amber-700' },
  { icon: CalendarClock, label: '考勤管理', to: '/app/admin/attendance', tint: 'bg-sky-50 text-sky-700' },
  { icon: CircleDollarSign, label: '薪资管理', to: '/app/admin/payroll', tint: 'bg-emerald-50 text-emerald-700' },
  { icon: Bell, label: '公告管理', to: '/app/admin/announcements', tint: 'bg-indigo-50 text-indigo-700' },
  { icon: BarChart3, label: '运营统计', to: '/app/admin/analytics', tint: 'bg-slate-100 text-slate-700' },
] as const;

interface AdminCoreSnapshot {
  closures: StoreClosure[];
  overview: AdminOperationOverview;
  summary: TodoSummary;
}

interface AdminPayrollMonthSnapshot {
  payrollStats: PayrollStatistics | null;
  payrollSummary: AdminPayrollSummary;
}

const ADMIN_CORE_STALE_MS = 30_000;
const ADMIN_PAYROLL_STALE_MS = 60_000;
const ADMIN_ANALYTICS_STALE_MS = 45_000;
const EARLIEST_PAYROLL_MONTH = '2024-01';

export function AdminOperationBoard() {
  const auth = useAuth();
  const today = useMemo(() => todayInChina(), []);
  const currentMonth = today.slice(0, 7);
  const profileId = auth.profile?.id ?? '';
  const coreCacheKey = profileId ? `admin-board-core-v2:${profileId}:${today}` : '';
  const todoKey = profileId ? todoSummaryCacheKey({ isAdmin: true, profileId }) : '';

  const [selectedPayrollMonth, setSelectedPayrollMonth] = useState<string>(() => defaultPayrollViewMonth(today));
  const [period, setPeriod] = useState<BoardPeriod>('7d');

  const payrollRange = useMemo(() => {
    const isCurrent = selectedPayrollMonth === currentMonth;
    return {
      from: `${selectedPayrollMonth}-01`,
      isCurrent,
      to: isCurrent ? today : monthEndIso(selectedPayrollMonth),
    };
  }, [currentMonth, selectedPayrollMonth, today]);

  const payrollCacheKey = profileId
    ? `admin-board-payroll:${profileId}:${selectedPayrollMonth}:${payrollRange.to}`
    : '';
  const initialAnalyticsKey = profileId
    ? `admin-board-analytics:${profileId}:${period}:${periodDateRange(today, period).dateFrom}:${periodDateRange(today, period).dateTo}`
    : '';

  const cachedCore = coreCacheKey ? getCachedQuery<AdminCoreSnapshot>(coreCacheKey) : undefined;
  const cachedPayroll = payrollCacheKey ? getCachedQuery<AdminPayrollMonthSnapshot>(payrollCacheKey) : undefined;
  const cachedInitialAnalytics = initialAnalyticsKey ? getCachedQuery<V2Analytics>(initialAnalyticsKey) : undefined;

  const [overview, setOverview] = useState<AdminOperationOverview | null>(() => cachedCore?.overview ?? null);
  const [summary, setSummary] = useState<TodoSummary | null>(() => cachedCore?.summary ?? null);
  const [closures, setClosures] = useState<StoreClosure[]>(() => cachedCore?.closures ?? []);
  const [payrollSummary, setPayrollSummary] = useState<AdminPayrollSummary | null>(() => cachedPayroll?.payrollSummary ?? null);
  const [payrollStats, setPayrollStats] = useState<PayrollStatistics | null>(() => cachedPayroll?.payrollStats ?? null);
  const [analytics, setAnalytics] = useState<V2Analytics | null>(() => cachedInitialAnalytics ?? null);

  const [coreLoading, setCoreLoading] = useState(() => !cachedCore);
  const [payrollLoading, setPayrollLoading] = useState(() => !cachedPayroll);
  const [analyticsLoading, setAnalyticsLoading] = useState(() => !cachedInitialAnalytics);

  const [message, setMessage] = useState<string | null>(null);
  const [payrollError, setPayrollError] = useState<string | null>(null);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  const coreSeqRef = useRef(0);
  const payrollSeqRef = useRef(0);
  const analyticsSeqRef = useRef(0);

  const loadCore = useCallback(async (force = false) => {
    if (!supabase || !auth.profile || !coreCacheKey) return;
    const seq = ++coreSeqRef.current;
    const hasCoreCache = Boolean(getCachedQuery<AdminCoreSnapshot>(coreCacheKey));
    if (!hasCoreCache && !overview) setCoreLoading(true);
    try {
      const next = await fetchWithCache<AdminCoreSnapshot>(
        coreCacheKey,
        async () => {
          const [nextOverview, nextSummary, closuresResult] = await Promise.all([
            loadAdminOperationOverview(supabase!),
            fetchWithCache(
              todoKey,
              () => loadTodoSummary(supabase!, { isAdmin: true, profileId: auth.profile!.id }),
              { force, staleTimeMs: 20_000 },
            ),
            loadStoreClosures(supabase!).catch(() => [] as StoreClosure[]),
          ]);
          return {
            closures: Array.isArray(closuresResult) ? closuresResult : [],
            overview: nextOverview,
            summary: nextSummary,
          };
        },
        { force, staleTimeMs: ADMIN_CORE_STALE_MS },
      );
      if (seq !== coreSeqRef.current) return;
      setOverview(next.overview);
      setSummary(next.summary);
      setClosures(next.closures);
      setMessage(null);
      setCoreLoading(false);
    } catch (error) {
      if (seq !== coreSeqRef.current) return;
      setMessage(error instanceof Error ? error.message : '运营概览加载失败。');
      setCoreLoading(false);
    }
  }, [auth.profile, coreCacheKey, overview, todoKey]);

  const loadPayrollForMonth = useCallback(async (targetMonth: string, force = false) => {
    if (!supabase || !auth.profile) return;
    const seq = ++payrollSeqRef.current;
    const isCurrent = targetMonth === currentMonth;
    const from = `${targetMonth}-01`;
    const to = isCurrent ? today : monthEndIso(targetMonth);
    const cacheKey = `admin-board-payroll:${auth.profile.id}:${targetMonth}:${to}`;
    const cached = getCachedQuery<AdminPayrollMonthSnapshot>(cacheKey);
    if (cached && !force) {
      setPayrollSummary(cached.payrollSummary);
      setPayrollStats(cached.payrollStats);
      setPayrollError(null);
      setPayrollLoading(false);
      return;
    }
    setPayrollLoading(true);
    try {
      const next = await fetchWithCache<AdminPayrollMonthSnapshot>(
        cacheKey,
        async () => {
          const [summaryResult, statsResult] = await Promise.all([
            loadAdminPayrollEstimates(supabase!, { asOf: to }),
            loadPayrollStatistics(supabase!, from, to).catch(() => null),
          ]);
          return {
            payrollStats: statsResult,
            payrollSummary: summaryResult,
          };
        },
        { force, staleTimeMs: ADMIN_PAYROLL_STALE_MS },
      );
      if (seq !== payrollSeqRef.current) return;
      setPayrollSummary(next.payrollSummary);
      setPayrollStats(next.payrollStats);
      setPayrollError(null);
    } catch (error) {
      if (seq !== payrollSeqRef.current) return;
      setPayrollError(error instanceof Error ? error.message : '该月薪资数据加载失败。');
    } finally {
      if (seq === payrollSeqRef.current) setPayrollLoading(false);
    }
  }, [auth.profile, currentMonth, today]);

  const loadAnalyticsForPeriod = useCallback(async (targetPeriod: BoardPeriod, force = false) => {
    if (!supabase || !auth.profile) return;
    const seq = ++analyticsSeqRef.current;
    const range = periodDateRange(today, targetPeriod);
    const cacheKey = `admin-board-analytics:${auth.profile.id}:${targetPeriod}:${range.dateFrom}:${range.dateTo}`;
    const cached = getCachedQuery<V2Analytics>(cacheKey);
    if (cached && !force) {
      setAnalytics(cached);
      setAnalyticsLoading(false);
      setAnalyticsError(null);
    } else {
      setAnalyticsLoading(true);
    }
    try {
      const next = await fetchWithCache(
        cacheKey,
        () => loadV2Analytics(supabase!, range),
        { force, staleTimeMs: ADMIN_ANALYTICS_STALE_MS },
      );
      if (seq !== analyticsSeqRef.current) return;
      setAnalytics(next);
      setAnalyticsError(null);
    } catch (error) {
      if (seq !== analyticsSeqRef.current) return;
      setAnalyticsError(error instanceof Error ? error.message : '趋势数据加载失败。');
    } finally {
      if (seq === analyticsSeqRef.current) setAnalyticsLoading(false);
    }
  }, [auth.profile, today]);

  useEffect(() => {
    void loadCore(false);
  }, [auth.profile, today]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void loadPayrollForMonth(selectedPayrollMonth, false);
  }, [loadPayrollForMonth, selectedPayrollMonth]);

  useEffect(() => {
    void loadAnalyticsForPeriod(period, false);
  }, [loadAnalyticsForPeriod, period]);

  useEffect(() => {
    const refresh = () => {
      invalidateQueryCache('admin-board-');
      void loadCore(true);
      void loadPayrollForMonth(selectedPayrollMonth, true);
      void loadAnalyticsForPeriod(period, true);
    };
    window.addEventListener('storehub:arrivals-changed', refresh);
    window.addEventListener('storehub:todos-changed', refresh);
    return () => {
      window.removeEventListener('storehub:arrivals-changed', refresh);
      window.removeEventListener('storehub:todos-changed', refresh);
    };
  }, [loadAnalyticsForPeriod, loadCore, loadPayrollForMonth, period, selectedPayrollMonth]);

  const storeStatusSummary = useMemo(() => {
    const stores = auth.availableStores ?? [];
    const operating = stores.filter((store) => storeOperatesOn(closures, store.id, today));
    const closed = stores.filter((store) => !storeOperatesOn(closures, store.id, today));
    return { closed, operating, total: stores.length };
  }, [auth.availableStores, closures, today]);

  const storeRows = useMemo(() => {
    const map = new Map<string, {
      approved: number;
      isOperating: boolean;
      name: string;
      rate: number | null;
      revenue: number | null;
      salaryCost: number | null;
      ratio: number | null;
      storeId: string;
      total: number;
    }>();

    for (const store of auth.availableStores ?? []) {
      map.set(store.id, {
        approved: 0,
        isOperating: storeOperatesOn(closures, store.id, today),
        name: store.name,
        rate: null,
        ratio: null,
        revenue: null,
        salaryCost: null,
        storeId: store.id,
        total: 0,
      });
    }

    for (const rate of analytics?.tasks.store_rates ?? []) {
      const existing = map.get(rate.store_id) ?? {
        approved: 0,
        isOperating: storeOperatesOn(closures, rate.store_id, today),
        name: rate.store_name,
        rate: null,
        ratio: null,
        revenue: null,
        salaryCost: null,
        storeId: rate.store_id,
        total: 0,
      };
      existing.approved = rate.approved;
      existing.total = rate.total;
      existing.rate = rate.rate;
      map.set(rate.store_id, existing);
    }

    for (const store of payrollStats?.stores ?? []) {
      const existing = map.get(store.storeId) ?? {
        approved: 0,
        isOperating: storeOperatesOn(closures, store.storeId, today),
        name: store.name,
        rate: null,
        ratio: null,
        revenue: null,
        salaryCost: null,
        storeId: store.storeId,
        total: 0,
      };
      existing.revenue = store.revenue;
      existing.salaryCost = store.salaryCost;
      existing.ratio = store.payrollToRevenueRatio;
      map.set(store.storeId, existing);
    }

    return [...map.values()].sort((a, b) => Number(b.isOperating) - Number(a.isOperating) || (b.revenue ?? -1) - (a.revenue ?? -1));
  }, [analytics?.tasks.store_rates, auth.availableStores, closures, payrollStats?.stores, today]);

  const taskDistribution = useMemo(() => {
    const t = analytics?.tasks;
    if (!t) return null;
    const total = t.approved + t.submitted + t.pending + t.rejected + t.overdue;
    return {
      completionRate: t.completion_rate,
      segments: [
        { color: 'bg-brand-500', count: t.approved, dot: 'bg-brand-500', label: '已通过' },
        { color: 'bg-sky-500', count: t.submitted, dot: 'bg-sky-500', label: '待审核' },
        { color: 'bg-amber-400', count: t.pending, dot: 'bg-amber-400', label: '待办' },
        { color: 'bg-orange-500', count: t.rejected, dot: 'bg-orange-500', label: '已退回' },
        { color: 'bg-red-500', count: t.overdue, dot: 'bg-red-500', label: '已逾期' },
      ],
      total,
    };
  }, [analytics?.tasks]);

  const trendBars = useMemo(() => {
    const raw = analytics?.arrival.trend ?? [];
    const sliced = raw.length > 14 ? raw.slice(-14) : raw;
    const max = Math.max(1, ...sliced.map((point) => point.count));
    return { max, points: sliced };
  }, [analytics?.arrival.trend]);

  const payrollCompleteness = payrollSummary && payrollSummary.employeeCount > 0
    ? Math.round((payrollSummary.completeCount / payrollSummary.employeeCount) * 100)
    : null;
  const laborRatioStyle = ratioTone(payrollStats?.overallPayrollRatio ?? null);
  const periodLabel = period === 'today' ? '今日' : period === 'month' ? '本月' : '近 7 天';
  const payrollMonthLabel = formatYearMonthLabel(selectedPayrollMonth);
  const canGoPrevMonth = selectedPayrollMonth > EARLIEST_PAYROLL_MONTH;
  const canGoNextMonth = selectedPayrollMonth < currentMonth;

  const alertItems = [
    (summary?.count ?? 0) > 0 ? { label: `待审批 ${summary!.count} 项`, to: '/app/todos', tone: 'danger' as const } : null,
    (overview?.arrival_pending ?? 0) > 0 ? { label: `未阅到货 ${overview!.arrival_pending} 单`, to: '/app/admin/arrivals', tone: 'warning' as const } : null,
    (analytics?.tasks.overdue ?? 0) > 0 ? { label: `逾期任务 ${analytics!.tasks.overdue} 项`, to: '/app/admin/tasks', tone: 'danger' as const } : null,
    (analytics?.tasks.rejected ?? 0) > 0 ? { label: `待整改 ${analytics!.tasks.rejected} 项`, to: '/app/admin/tasks', tone: 'warning' as const } : null,
  ].filter((item): item is NonNullable<typeof item> => Boolean(item));

  return (
    <section className="app-page-min-height bg-canvas px-3 pb-6 pt-2.5 sm:px-6 sm:pb-8 sm:pt-4 lg:px-8">
      <div className="mx-auto flex max-w-5xl flex-col gap-2.5 sm:gap-3">
        {/* 1. Compact Hero Header & Single-Row Priority Strip */}
        <header className="ui-card relative overflow-hidden px-3.5 py-2.5 sm:px-4 sm:py-3.5">
          <div aria-hidden="true" className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-brand-700 via-brand-500 to-emerald-400" />
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <h1 className="text-lg font-bold tracking-tight text-slate-900 sm:text-xl">运营概览</h1>
              <span className="text-[11px] font-medium text-slate-400 sm:text-xs">{formatChinaDateLabel(today)}</span>
            </div>
            {storeStatusSummary.total > 0 ? (
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700 ring-1 ring-brand-100">
                <Store aria-hidden="true" className="h-3 w-3 shrink-0" />
                在营 {storeStatusSummary.operating.length} 家
                {storeStatusSummary.closed.length > 0 ? ` · 关店 ${storeStatusSummary.closed.length}` : ''}
              </span>
            ) : null}
          </div>

          <div className="mt-2 border-t border-slate-100 pt-2">
            {alertItems.length > 0 ? (
              <div className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap pb-0.5">
                <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] font-bold text-slate-600">
                  <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                  优先关注
                </span>
                {alertItems.map((alert) => (
                  <Link
                    className={`ui-interactive inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                      alert.tone === 'danger'
                        ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100/70'
                        : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100/70'
                    }`}
                    key={alert.label}
                    to={alert.to}
                  >
                    <span>{alert.label}</span>
                    <ChevronRight aria-hidden="true" className="h-3 w-3 shrink-0" />
                  </Link>
                ))}
              </div>
            ) : !coreLoading && overview ? (
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-brand-700">
                <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span>当前门店运营平稳，暂无积压待办或未阅异常。</span>
              </div>
            ) : (
              <div aria-hidden="true" className="ui-skeleton h-4 w-44" />
            )}
          </div>
        </header>

        {message ? <FeedbackBanner tone="danger">{message}</FeedbackBanner> : null}

        {/* 2. Financial & Labor Efficiency Hero Cards (with Payroll Month Switcher) */}
        <section aria-label="经营与薪资概览" className="grid gap-2.5 md:grid-cols-2">
          <div className="ui-card relative flex flex-col justify-between overflow-hidden p-3 sm:p-4">
            <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[3px] bg-brand-500" />
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-brand-50 px-2 py-0.5 text-[11px] font-bold text-brand-700 ring-1 ring-brand-100">
                <CircleDollarSign aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                实时薪资成本
              </span>
              <div aria-label="薪资统计月份切换" className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-slate-200/90 bg-slate-50/80 p-0.5">
                <button
                  aria-label="查看上个月薪资"
                  className="flex h-6 w-6 items-center justify-center rounded-md text-slate-600 transition hover:bg-white hover:text-brand-700 disabled:opacity-35"
                  disabled={!canGoPrevMonth || payrollLoading}
                  onClick={() => setSelectedPayrollMonth((m) => shiftYearMonth(m, -1))}
                  type="button"
                >
                  <ChevronLeft aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[4.5rem] text-center text-[11px] font-bold tabular-nums text-slate-800">
                  {payrollMonthLabel}
                </span>
                <button
                  aria-label="查看下个月薪资"
                  className="flex h-6 w-6 items-center justify-center rounded-md text-slate-600 transition hover:bg-white hover:text-brand-700 disabled:opacity-35"
                  disabled={!canGoNextMonth || payrollLoading}
                  onClick={() => setSelectedPayrollMonth((m) => shiftYearMonth(m, 1))}
                  type="button"
                >
                  <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <Link
              aria-label={`实时薪资成本 ${payrollMonthLabel}`}
              className="group mt-2 block rounded-lg focus:outline-none"
              to={`/app/admin/payroll?date=${payrollRange.to}`}
            >
              {payrollError ? (
                <p className="py-2 text-xs text-red-600">{payrollError}</p>
              ) : (
                <div className={payrollLoading && !payrollSummary ? 'space-y-2' : payrollLoading ? 'opacity-60 transition-opacity' : ''}>
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-2xl font-bold tabular-nums tracking-tight text-slate-900">
                      {payrollSummary ? formatMoney(payrollSummary.knownEstimatedTotal) : '—'}
                    </p>
                    <span className="shrink-0 whitespace-nowrap text-[11px] font-semibold text-slate-500">
                      数据完整 {payrollSummary?.completeCount ?? '—'}/{payrollSummary?.employeeCount ?? '—'}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-brand-500 transition-all duration-300"
                      style={{ width: `${payrollCompleteness ?? 0}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-slate-500">
                    <span>{payrollRange.isCurrent ? '截至今日（本月预估）' : `${payrollMonthLabel}整月汇总`}</span>
                    <span className="inline-flex items-center gap-1 tabular-nums font-medium text-slate-600">
                      {payrollStats ? (
                        <>
                          总工时 {payrollStats.totalHours}h · 均时薪 {payrollStats.averageHourlyCost != null ? `${formatMoney(payrollStats.averageHourlyCost)}/h` : '—'}
                        </>
                      ) : (
                        <span className="text-brand-700 group-hover:underline">薪资管理</span>
                      )}
                      <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-slate-400 group-hover:text-brand-700" />
                    </span>
                  </div>
                </div>
              )}
            </Link>
          </div>

          <Link
            className="ui-card ui-interactive group relative flex flex-col justify-between overflow-hidden p-3 hover:border-brand-200 hover:shadow-card-hover sm:p-4"
            to={`/app/admin/payroll?tab=statistics&from=${payrollRange.from}&to=${payrollRange.to}`}
          >
            <span aria-hidden="true" className={`absolute inset-x-0 top-0 h-[3px] ${laborRatioStyle.bar}`} />
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-1 rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200/80">
                <TrendingUp aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-brand-700" />
                <span className="truncate">{payrollRange.isCurrent ? '本月累计营收与人效' : `${payrollMonthLabel}营收与人效`}</span>
              </span>
              <StatusBadge className="shrink-0 whitespace-nowrap !px-2 !py-0.5 !text-[11px] !leading-4" tone={laborRatioStyle.badge}>
                人力占比 {formatPercent(payrollStats?.overallPayrollRatio ?? null)}
              </StatusBadge>
            </div>
            {payrollLoading && !payrollStats ? (
              <div className="mt-2 space-y-2">
                <div className="ui-skeleton h-7 w-32" />
                <div className="ui-skeleton h-1.5 w-full" />
              </div>
            ) : (
              <div className={payrollLoading ? 'mt-2 opacity-60 transition-opacity' : 'mt-2'}>
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-2xl font-bold tabular-nums tracking-tight text-slate-900">
                    {payrollStats ? formatMoney(payrollStats.totalRevenue) : '—'}
                  </p>
                  <span className="shrink-0 whitespace-nowrap text-[11px] font-semibold text-slate-500">{laborRatioStyle.label}</span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${laborRatioStyle.bar}`}
                    style={{ width: `${Math.min(100, Math.max(0, (payrollStats?.overallPayrollRatio ?? 0) * 100))}%` }}
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span className="truncate">{payrollRange.isCurrent ? '本月在营及历史结算汇总' : `${payrollMonthLabel}在营及历史结算汇总`}</span>
                  <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap font-semibold text-brand-700">
                    综合统计
                    <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
                  </span>
                </div>
              </div>
            )}
          </Link>
        </section>

        {/* 3. Compact Today's Store Operations 4-Card Grid */}
        <section aria-label="今日作业概览" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <CompactAdminKpiCard
            icon={AlertTriangle}
            label="待处理"
            note="货品申请与任务审核"
            tone={(summary?.count ?? 0) > 0 ? 'danger' : 'brand'}
            to="/app/todos"
            value={summary?.count ?? '—'}
          />
          <CompactAdminKpiCard
            icon={PackageCheck}
            label="到货数量"
            note={overview && overview.arrival_pending > 0 ? `今日上报 · 未阅 ${overview.arrival_pending} 单` : '今日到货上报'}
            tone="warning"
            to="/app/admin/arrivals"
            value={overview?.arrival_today ?? '—'}
          />
          <CompactAdminKpiCard
            icon={ClipboardList}
            label="今日盘点"
            note={`进行中 ${overview?.inventory_pending ?? '—'}`}
            tone="info"
            to="/app/history"
            value={overview?.inventory_completed_today ?? '—'}
          />
          <CompactAdminKpiCard
            icon={ClipboardCheck}
            label="执行中任务"
            note={`已完成 ${overview?.v2_task_completed ?? '—'}`}
            tone="brand"
            to="/app/admin/tasks"
            value={overview?.v2_task_active ?? '—'}
          />
        </section>

        {/* 4. Interactive Store Execution & Visual Trends Board */}
        <SectionCard className="!p-3 sm:!p-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                <Activity aria-hidden="true" className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-[15px] font-bold text-slate-900 sm:text-base">门店执行与趋势看板</h2>
                <p className="truncate text-[11px] text-slate-400">按授权门店汇总{periodLabel}任务执行与到货趋势</p>
              </div>
            </div>
            <SegmentedControl
              className="grid-cols-3 sm:w-52"
              items={[
                { active: period === 'today', label: '今日', onClick: () => setPeriod('today') },
                { active: period === '7d', label: '近 7 天', onClick: () => setPeriod('7d') },
                { active: period === 'month', label: '本月', onClick: () => setPeriod('month') },
              ]}
            />
          </div>

          {analyticsError ? (
            <div className="mt-2.5">
              <FeedbackBanner tone="warning">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>{analyticsError}</span>
                  <button className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-bold text-amber-900" onClick={() => void loadAnalyticsForPeriod(period, true)} type="button">重试</button>
                </div>
              </FeedbackBanner>
            </div>
          ) : null}

          {analyticsLoading && !analytics ? (
            <div className="mt-3 grid gap-2.5 lg:grid-cols-2">
              <div className="ui-skeleton h-32 w-full" />
              <div className="ui-skeleton h-32 w-full" />
            </div>
          ) : (
            <div className="mt-3 grid gap-2.5 lg:grid-cols-2">
              {/* 4A. Per-store health & financial comparison (fixed horizontal layout) */}
              <div className="ui-card-muted flex flex-col justify-between p-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-slate-900 sm:text-sm">分门店健康度对比</h3>
                  <Link className="whitespace-nowrap text-[11px] font-bold text-brand-700 hover:underline" to="/app/admin/tasks">任务明细</Link>
                </div>
                <div className="mt-2 space-y-2">
                  {storeRows.length > 0 ? storeRows.map((store) => (
                    <Link
                      className="ui-interactive block rounded-xl border border-slate-200/80 bg-white p-2.5 hover:border-brand-200"
                      key={store.storeId}
                      to="/app/admin/tasks"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <b className="min-w-0 flex-1 truncate whitespace-nowrap text-xs font-bold text-slate-900 sm:text-sm">
                          {store.name}
                        </b>
                        <StatusBadge
                          className="shrink-0 whitespace-nowrap !px-2 !py-0.5 !text-[11px] !leading-4"
                          tone={store.isOperating ? 'success' : 'neutral'}
                        >
                          {store.isOperating ? '在营' : '已关店'}
                        </StatusBadge>
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              store.rate === null ? 'bg-slate-200' : store.rate >= 80 ? 'bg-brand-500' : store.rate >= 50 ? 'bg-amber-400' : 'bg-red-500'
                            }`}
                            style={{ width: `${Math.min(100, store.rate ?? 0)}%` }}
                          />
                        </div>
                        <span className="shrink-0 whitespace-nowrap text-[11px] font-bold tabular-nums text-brand-700">
                          {store.rate !== null ? `任务 ${store.approved}/${store.total} · ${store.rate}%` : `${periodLabel}暂无任务`}
                        </span>
                      </div>
                      {store.revenue !== null || store.salaryCost !== null ? (
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] tabular-nums text-slate-500">
                          <span className="whitespace-nowrap">营收 <b className="text-slate-800">{formatMoney(store.revenue ?? 0)}</b></span>
                          <span className="whitespace-nowrap">薪资 <b className="text-slate-800">{formatMoney(store.salaryCost ?? 0)}</b></span>
                          {store.ratio !== null ? <span className="whitespace-nowrap">占比 <b className="text-brand-700">{formatPercent(store.ratio)}</b></span> : null}
                        </div>
                      ) : null}
                    </Link>
                  )) : (
                    <p className="py-3 text-center text-xs text-slate-500">暂无门店执行数据。</p>
                  )}
                </div>
              </div>

              {/* 4B. Task status stacked bar + inspection issues */}
              <div className="ui-card-muted flex flex-col justify-between gap-2.5 p-3">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-slate-900 sm:text-sm">{periodLabel}任务状态分布</h3>
                    <span className="shrink-0 whitespace-nowrap rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-bold tabular-nums text-brand-700 ring-1 ring-brand-100">
                      完成率 {taskDistribution?.completionRate ?? 0}%
                    </span>
                  </div>
                  <div className="mt-2 flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200/80">
                    {taskDistribution && taskDistribution.total > 0 ? taskDistribution.segments.map((segment) => (
                      segment.count > 0 ? (
                        <div
                          className={`${segment.color} h-full transition-all duration-300`}
                          key={segment.label}
                          style={{ width: `${(segment.count / taskDistribution.total) * 100}%` }}
                          title={`${segment.label} ${segment.count}`}
                        />
                      ) : null
                    )) : null}
                  </div>
                  <div className="mt-2 grid grid-cols-5 gap-1 text-center">
                    {(taskDistribution?.segments ?? []).map((segment) => (
                      <Link className="rounded-lg border border-slate-200/70 bg-white px-0.5 py-1.5 hover:border-brand-200" key={segment.label} to="/app/admin/tasks">
                        <p className="text-xs font-bold tabular-nums text-slate-900 sm:text-sm">{segment.count}</p>
                        <p className="mt-0.5 flex items-center justify-center gap-0.5 whitespace-nowrap text-[10px] font-medium text-slate-500">
                          <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${segment.dot}`} />
                          <span>{segment.label}</span>
                        </p>
                      </Link>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200/80 bg-white p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="whitespace-nowrap text-[11px] font-bold text-slate-700">巡店整改与高频问题</span>
                    <span className="shrink-0 whitespace-nowrap text-[11px] font-semibold tabular-nums text-slate-500">
                      问题 {analytics?.inspection.issue_count ?? 0} · 整改率 {analytics?.inspection.correction_completion_rate ?? 0}%
                    </span>
                  </div>
                  {analytics?.inspection.frequent_issues.length ? (
                    <ol className="mt-1.5 space-y-1">
                      {analytics.inspection.frequent_issues.slice(0, 3).map((issue, index) => (
                        <li className="flex items-center justify-between gap-2 rounded-lg bg-red-50/70 px-2 py-1 text-[11px]" key={issue.label}>
                          <span className="truncate font-medium text-slate-800">{index + 1}. {issue.label}</span>
                          <b className="shrink-0 whitespace-nowrap tabular-nums text-red-700">{issue.count} 次</b>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="mt-1.5 flex items-center gap-1 text-[11px] font-medium text-brand-700">
                      <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                      {periodLabel}暂无高频巡店异常。
                    </p>
                  )}
                </div>
              </div>

              {/* 4C. Arrival Trend Mini Bar Chart */}
              <div className="ui-card-muted p-3 lg:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="min-w-0">
                    <h3 className="text-xs font-bold text-slate-900 sm:text-sm">{periodLabel}到货趋势</h3>
                    <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                      期间上报 <b className="text-slate-800">{analytics?.arrival.today ?? 0}</b> 单 · 覆盖 <b className="text-slate-800">{analytics?.arrival.stores ?? 0}</b> 家门店 · 货品 <b className="text-slate-800">{analytics?.arrival.product_kinds ?? 0}</b> 种 · 数量 <b className="text-slate-800">{analytics?.arrival.quantity_total ?? 0}</b>
                    </p>
                  </div>
                  <Link className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-[11px] font-bold text-brand-700 hover:underline" to="/app/admin/arrivals/summary">
                    单品到货汇总
                    <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
                  </Link>
                </div>

                {trendBars.points.length > 0 ? (
                  <div className="mt-2 flex h-20 items-end gap-1 rounded-xl border border-slate-200/70 bg-white px-2.5 pb-2 pt-2.5">
                    {trendBars.points.map((point) => {
                      const isToday = point.date === today;
                      const heightPx = Math.max(6, Math.round((point.count / trendBars.max) * 40));
                      return (
                        <div className="flex min-w-0 flex-1 flex-col items-center justify-end gap-0.5" key={point.date}>
                          <span className={`text-[10px] font-bold tabular-nums ${isToday ? 'text-brand-700' : 'text-slate-500'}`}>
                            {point.count}
                          </span>
                          <div
                            className={`w-full max-w-[24px] rounded-t-md transition-all duration-300 ${
                              isToday ? 'bg-brand-600' : 'bg-amber-400/85'
                            }`}
                            style={{ height: `${heightPx}px` }}
                          />
                          <span className={`truncate text-[10px] tabular-nums ${isToday ? 'font-bold text-brand-700' : 'text-slate-400'}`}>
                            {point.date.slice(5)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="mt-2 rounded-xl border border-slate-200/70 bg-white py-4 text-center text-xs text-slate-500">
                    {periodLabel}暂无到货趋势数据。
                  </p>
                )}
              </div>
            </div>
          )}
        </SectionCard>

        {/* 5. High-Frequency Admin Quick Actions */}
        <SectionCard className="!p-3 sm:!p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[15px] font-bold text-slate-900 sm:text-base">快捷操作</h2>
            <span className="text-[11px] text-slate-400">常用管理一键直达</span>
          </div>
          <div className="mt-2.5 grid grid-cols-3 gap-2 sm:grid-cols-6">
            {quickActions.map(({ icon: Icon, label, tint, to }) => {
              const warm = () => prefetchRoute(to);
              return (
                <Link
                  className="ui-interactive flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-xl border border-slate-200/80 bg-slate-50/70 px-1.5 py-2 text-center hover:border-brand-200 hover:bg-brand-50/40"
                  key={to}
                  onFocus={warm}
                  onPointerEnter={warm}
                  onTouchStart={warm}
                  to={to}
                >
                  <span className={`flex h-8 w-8 items-center justify-center rounded-xl ${tint}`}>
                    <Icon aria-hidden="true" className="h-4 w-4" />
                  </span>
                  <span className="line-clamp-1 text-[11px] font-bold text-slate-800 sm:text-xs">{label}</span>
                </Link>
              );
            })}
          </div>
        </SectionCard>
      </div>
    </section>
  );
}

function CompactAdminKpiCard({
  icon: Icon,
  label,
  note,
  to,
  tone,
  value,
}: {
  icon: typeof AlertTriangle;
  label: string;
  note: string;
  to: string;
  tone: 'brand' | 'danger' | 'info' | 'warning';
  value: number | string;
}) {
  const palette = tone === 'danger'
    ? { bar: 'bg-red-500', chip: 'bg-red-50 text-red-700', value: 'text-red-700' }
    : tone === 'warning'
      ? { bar: 'bg-amber-500', chip: 'bg-amber-50 text-amber-800', value: 'text-amber-800' }
      : tone === 'info'
        ? { bar: 'bg-sky-500', chip: 'bg-sky-50 text-sky-700', value: 'text-sky-800' }
        : { bar: 'bg-brand-500', chip: 'bg-brand-50 text-brand-700', value: 'text-brand-700' };

  return (
    <Link className="ui-card ui-interactive relative block overflow-hidden px-3 py-2.5 hover:border-brand-200" to={to}>
      <span aria-hidden="true" className={`absolute inset-x-0 top-0 h-[2.5px] ${palette.bar}`} />
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${palette.chip}`}>
            <Icon aria-hidden="true" className="h-3.5 w-3.5" />
          </span>
          <span className="truncate text-xs font-bold text-slate-800">{label}</span>
        </span>
        <span className={`shrink-0 text-lg font-extrabold leading-none tabular-nums ${palette.value}`}>
          {value}
        </span>
      </div>
      <p className="mt-1 truncate text-[11px] text-slate-500">{note}</p>
    </Link>
  );
}
