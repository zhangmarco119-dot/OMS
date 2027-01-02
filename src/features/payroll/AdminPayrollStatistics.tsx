import { BarChart3, ChevronRight, Clock3, Download, RefreshCw, Search, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ActionFeedbackDialog, type ActionFeedbackTone } from '../../components/feedback/ActionFeedbackDialog';
import { MonthPicker } from '../../components/forms/MonthPicker';
import { EmptyState, ErrorState, SkeletonCard, StatusBadge } from '../../components/ui/Feedback';
import { SegmentedControl } from '../../components/ui/FormField';
import { SectionCard, SectionHeader } from '../../components/ui/Surface';
import { fetchWithCache, getCachedQuery, invalidateQueryCache } from '../../lib/queryCache';
import { supabase } from '../../lib/supabase';
import { useBusinessBack } from '../../lib/useBusinessBack';
import { useRememberedPageState } from '../../lib/useRememberedPageState';
import { loadPayrollStatistics, type PayrollStatistics, type PayrollStatisticsEmployee, type PayrollStatisticsPeriod } from '../../services/payroll-statistics.service';
import { PayrollEstimateView } from './PayrollEstimateView';
import { PayrollStatementView } from './PayrollStatementView';
import { defaultPayrollViewMonth, payrollMonthEndDate } from './monthSelection';
import { downloadPayrollStatisticsImage } from './payrollStatisticsImage';
import { formatMoney, todayInChina } from './model';

type RangeMode = 'day' | 'month' | 'range';
type Feedback = { message: string; title: string; tone: ActionFeedbackTone };

const STATS_STALE_MS = 45_000;
const percent = (value: number | null) => value == null ? '—' : `${(value * 100).toFixed(2)}%`;
const monthRange = (month: string) => ({ from: `${month}-01`, to: payrollMonthEndDate(month, todayInChina()) });

const formatHoursBreakdown = (attendanceHours: number, overtimeHours: number) => {
  if (overtimeHours > 0) {
    return `考勤 ${attendanceHours.toFixed(2)}h + 延时/兼职 ${overtimeHours.toFixed(2)}h`;
  }
  return `考勤 ${attendanceHours.toFixed(2)}h`;
};

export function AdminPayrollStatistics() {
  const today = todayInChina();
  const defaultMonth = defaultPayrollViewMonth(today);
  const [params, setParams] = useSearchParams();
  const backToEmployee = useBusinessBack('/app/admin/payroll?tab=statistics');
  const backToEmployeeList = useBusinessBack('/app/admin/payroll?tab=statistics');
  const [mode, setMode] = useRememberedPageState<RangeMode>('payroll-statistics-mode', 'month');
  const [month, setMonth] = useRememberedPageState('payroll-statistics-month', defaultMonth);
  const [day, setDay] = useRememberedPageState('payroll-statistics-day', today);
  const [customFrom, setCustomFrom] = useRememberedPageState('payroll-statistics-from', `${defaultMonth}-01`);
  const [customTo, setCustomTo] = useRememberedPageState('payroll-statistics-to', payrollMonthEndDate(defaultMonth, today));

  const computedInitialRange = useMemo(() => {
    const queryFrom = params.get('from');
    const queryTo = params.get('to');
    if (queryFrom && queryTo && /^\d{4}-\d{2}-\d{2}$/.test(queryFrom) && /^\d{4}-\d{2}-\d{2}$/.test(queryTo) && queryFrom <= queryTo && queryTo <= today) {
      return { from: queryFrom, to: queryTo };
    }
    const candidate = mode === 'day'
      ? { from: day, to: day }
      : mode === 'month'
        ? monthRange(month)
        : { from: customFrom, to: customTo };
    if (!candidate.from || !candidate.to || candidate.from > candidate.to || candidate.to > today) {
      return monthRange(defaultMonth);
    }
    return candidate;
  }, [customFrom, customTo, day, defaultMonth, mode, month, params, today]);

  const [range, setRange] = useState(computedInitialRange);
  const initialCacheKey = `payroll-stats:${computedInitialRange.from}:${computedInitialRange.to}`;
  const initialCached = getCachedQuery<PayrollStatistics>(initialCacheKey) ?? null;
  const [statistics, setStatistics] = useState<PayrollStatistics | null>(() => initialCached);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(() => (initialCached ? 'ready' : 'loading'));
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [search, setSearch] = useRememberedPageState('payroll-statistics-search', '');
  const [downloading, setDownloading] = useState(false);

  const load = useCallback(async (nextRange: { from: string; to: string }, force = false) => {
    if (!supabase) return;
    const cacheKey = `payroll-stats:${nextRange.from}:${nextRange.to}`;
    const cached = getCachedQuery<PayrollStatistics>(cacheKey);
    if (cached && !force) {
      setStatistics(cached);
      setRange(nextRange);
      setStatus('ready');
    } else if (!statistics) {
      setStatus('loading');
    } else {
      setRefreshing(true);
    }
    try {
      const next = await fetchWithCache(
        cacheKey,
        () => loadPayrollStatistics(supabase!, nextRange.from, nextRange.to),
        { force, staleTimeMs: STATS_STALE_MS },
      );
      setStatistics(next);
      setRange(nextRange);
      setStatus('ready');
    } catch (error) {
      if (!cached && !statistics) setStatus('error');
      setFeedback({ title: '综合统计加载失败', message: error instanceof Error ? error.message : '请稍后重试。', tone: 'danger' });
    } finally {
      setRefreshing(false);
    }
  }, [statistics]);

  // Automatically load when switching month or day mode/value; custom range applies on button click or valid initial mount.
  useEffect(() => {
    if (mode === 'month') {
      const next = monthRange(month);
      if (next.from <= next.to && next.to <= today) void load(next, false);
    } else if (mode === 'day') {
      if (day && day <= today) void load({ from: day, to: day }, false);
    } else if (!statistics) {
      void load(computedInitialRange, false);
    }
  }, [day, mode, month]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyRange = () => {
    const next = mode === 'day' ? { from: day, to: day } : mode === 'month' ? monthRange(month) : { from: customFrom, to: customTo };
    if (!next.from || !next.to || next.from > next.to || next.to > today) {
      setFeedback({ title: '请检查统计时间', message: '开始日期不能晚于结束日期，且不能包含未来日期。', tone: 'warning' });
      return;
    }
    invalidateQueryCache(`payroll-stats:${next.from}:${next.to}`);
    void load(next, true);
  };

  const download = async () => {
    if (!statistics) return;
    setDownloading(true);
    try {
      await downloadPayrollStatisticsImage(statistics);
      setFeedback({ title: '薪资统计图表已生成', message: '图表已保存为 PNG 图片，包含总览、门店对比和员工详细工资单。', tone: 'success' });
    } catch (error) {
      setFeedback({ title: '图表生成失败', message: error instanceof Error ? error.message : '请稍后重试。', tone: 'danger' });
    } finally { setDownloading(false); }
  };

  const visibleStores = useMemo(() => {
    const all = statistics?.stores ?? [];
    const active = all.filter((store) => store.salaryCost > 0 || store.revenue > 0 || store.hours > 0);
    return active.length ? active : all;
  }, [statistics]);

  const filteredEmployees = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return statistics?.employees.filter((employee) => !term || employee.displayName.toLocaleLowerCase().includes(term)) ?? [];
  }, [search, statistics]);
  const selectedEmployee = statistics?.employees.find((employee) => employee.profileId === params.get('statisticsEmployee')) ?? null;
  const selectedPeriod = selectedEmployee?.periods.find((period) => `${period.payrollMonth}|${period.from}|${period.to}` === params.get('statisticsPeriod')) ?? null;
  const openEmployee = (employee: PayrollStatisticsEmployee) => { const next = new URLSearchParams(params); next.set('statisticsEmployee', employee.profileId); next.delete('statisticsPeriod'); setParams(next); };
  const openPeriod = (period: PayrollStatisticsPeriod) => { const next = new URLSearchParams(params); next.set('statisticsPeriod', `${period.payrollMonth}|${period.from}|${period.to}`); setParams(next); };

  if (selectedPeriod && selectedEmployee) {
    return <div aria-labelledby="payroll-statistics-detail-title" aria-modal="true" className="fixed inset-0 z-50 h-[100dvh] overflow-y-auto overscroll-contain bg-canvas px-3 pt-3 sm:px-5 sm:pt-5" role="dialog"><div className="mx-auto max-w-2xl space-y-3 pb-[calc(7.5rem+env(safe-area-inset-bottom))]">
      <header className="ui-card sticky top-0 z-20 flex items-center justify-between p-3.5"><div><p className="text-xs font-bold text-brand-700">{selectedPeriod.from} 至 {selectedPeriod.to}</p><h2 className="text-xl font-bold" id="payroll-statistics-detail-title">{selectedEmployee.displayName}工资详情</h2></div><button aria-label="关闭工资详情" className="ui-icon-button" onClick={backToEmployee} type="button"><X className="h-5 w-5" /></button></header>
      <SectionCard className="grid grid-cols-2 gap-2"><Mini label="区间薪资成本" value={formatMoney(selectedPeriod.salaryCost)} /><Mini label="区间工时" note={formatHoursBreakdown(selectedPeriod.attendanceHours, selectedPeriod.overtimeHours)} value={`${selectedPeriod.hours.toFixed(2)} 小时`} /></SectionCard>
      {selectedPeriod.source === 'payslip' ? <><StatusBadge tone={selectedPeriod.payslipStatus === 'confirmed' ? 'success' : 'warning'}>{selectedPeriod.payslipStatus === 'confirmed' ? '工资单已确认' : selectedPeriod.payslipStatus === 'issued' ? '工资单已发送' : '工资单草稿'}</StatusBadge><PayrollStatementView estimate={selectedPeriod.estimate} payrollMonth={selectedPeriod.payrollMonth} /></> : <><p className="rounded-lg bg-blue-50 p-3 text-xs leading-5 text-blue-900">该区间尚无完整月正式工资单，以区间结束日的实时薪资明细作为计算依据。</p><PayrollEstimateView estimate={selectedPeriod.estimate} /></>}
    </div></div>;
  }

  if (selectedEmployee) {
    return <><button className="ui-button-secondary" onClick={backToEmployeeList} type="button">返回员工工资列表</button><SectionCard className="bg-gradient-to-br from-brand-700 to-emerald-800 text-white"><p className="text-sm font-bold">{selectedEmployee.displayName}{selectedEmployee.employmentType === 'part_time' ? ' · 兼职' : ''}</p><p className="mt-2 text-3xl font-bold tabular-nums">{formatMoney(selectedEmployee.salaryCost)}</p><p className="mt-1 text-xs text-emerald-100">{range.from} 至 {range.to} · 共 {selectedEmployee.hours.toFixed(2)} 小时（{formatHoursBreakdown(selectedEmployee.attendanceHours, selectedEmployee.overtimeHours)}）· 平均 {selectedEmployee.averageHourlyCost == null ? '—' : `${formatMoney(selectedEmployee.averageHourlyCost)}/h`}</p></SectionCard><SectionCard className="overflow-hidden p-0"><div className="border-b border-slate-100 p-4"><SectionHeader icon={Clock3} title="按月工资明细" description="点击查看正式工资单或实时计算明细。" /></div><div className="divide-y divide-slate-100">{selectedEmployee.periods.map((period) => <button className="ui-interactive flex w-full items-center justify-between gap-3 p-4 text-left" key={`${period.payrollMonth}:${period.from}`} onClick={() => openPeriod(period)} type="button"><div><b className="text-sm">{period.from === period.to ? period.from : `${period.from} 至 ${period.to}`}</b><p className="mt-1 text-xs text-slate-500">{period.source === 'payslip' ? '正式工资单' : '实时计算'} · {period.hours.toFixed(2)} 小时（{formatHoursBreakdown(period.attendanceHours, period.overtimeHours)}）</p></div><div className="flex items-center gap-2"><b className="tabular-nums text-brand-800">{formatMoney(period.salaryCost)}</b><ChevronRight className="h-4 w-4 text-slate-400" /></div></button>)}</div></SectionCard></>;
  }

  return <>
    <SectionCard className="p-3"><SegmentedControl className="grid-cols-3" items={[
      { active: mode === 'month', label: '按月', onClick: () => setMode('month') },
      { active: mode === 'day', label: '按天', onClick: () => setMode('day') },
      { active: mode === 'range', label: '时间段', onClick: () => setMode('range') },
    ]} />
      <div className="mt-3">{mode === 'month' ? <MonthPicker label="统计月份" maxMonth={today.slice(0, 7)} onChange={setMonth} value={month} /> : null}{mode === 'day' ? <label className="text-sm font-semibold">统计日期<input className="ui-input mt-1" max={today} onChange={(event) => setDay(event.target.value)} type="date" value={day} /></label> : null}{mode === 'range' ? <div className="grid grid-cols-2 gap-2"><label className="text-sm font-semibold">开始日期<input className="ui-input mt-1" max={today} onChange={(event) => setCustomFrom(event.target.value)} type="date" value={customFrom} /></label><label className="text-sm font-semibold">结束日期<input className="ui-input mt-1" max={today} onChange={(event) => setCustomTo(event.target.value)} type="date" value={customTo} /></label></div> : null}</div>
      <button className="ui-button-primary mt-3 w-full" disabled={status === 'loading' || refreshing} onClick={applyRange} type="button"><RefreshCw className={`h-4 w-4 ${status === 'loading' || refreshing ? 'animate-spin' : ''}`} />{refreshing ? '正在更新统计' : '更新统计'}</button>
    </SectionCard>
    {status === 'loading' ? <div className="space-y-3" role="status" aria-label="正在汇总工时、工资与营业收入"><SkeletonCard lines={4} /><SkeletonCard lines={3} /></div> : null}
    {status === 'error' ? <ErrorState message="薪资综合统计暂时无法加载。" onRetry={() => void load(range, true)} /> : null}
    {status === 'ready' && statistics ? <>
      <SectionCard className="border-brand-100 bg-gradient-to-br from-brand-700 to-emerald-800 text-white">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold text-emerald-100">{statistics.from} 至 {statistics.to}</p>
            <h2 className="mt-1 text-xl font-bold">薪资综合统计</h2>
          </div>
          <button className="shrink-0 rounded-lg bg-white/15 px-3 py-2 text-xs font-bold hover:bg-white/25" disabled={downloading} onClick={() => void download()} type="button">
            <Download className="mr-1 inline h-4 w-4" />{downloading ? '正在生成' : '生成统计图表'}
          </button>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <HeroMetric label="总薪资成本" note={`总营收 ${formatMoney(statistics.totalRevenue)}`} value={formatMoney(statistics.totalSalaryCost)} />
          <HeroMetric label="总计工时" note={formatHoursBreakdown(statistics.totalAttendanceHours, statistics.totalOvertimeHours)} value={`${statistics.totalHours.toFixed(2)} 小时`} />
          <HeroMetric label="平均工时成本" value={statistics.averageHourlyCost == null ? '—' : `${formatMoney(statistics.averageHourlyCost)}/h`} />
          <HeroMetric label="全部门店薪资占比" value={percent(statistics.overallPayrollRatio)} />
        </div>
        <p className="mt-3 text-xs leading-5 text-emerald-100">
          薪资成本按收入项减处罚统计，个税不作为门店用工成本；考勤工时按排班时长扣 1 小时用餐时间，另加已审批兼职/自主延时工时。
        </p>
      </SectionCard>
      <SectionCard className="overflow-hidden p-0">
        <div className="border-b border-slate-100 p-4">
          <SectionHeader icon={BarChart3} title="门店薪资占比" description={`全部门店营业收入 ${formatMoney(statistics.totalRevenue)} · 总薪资占营收 ${percent(statistics.overallPayrollRatio)}`} />
        </div>
        <div className="divide-y divide-slate-100">
          {visibleStores.map((store) => (
            <div className="p-3.5" key={store.storeId}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <b className="text-sm">{store.name}</b>
                  <p className="mt-1 text-xs text-slate-500">营收 {formatMoney(store.revenue)} · {store.hours.toFixed(2)} 小时（{formatHoursBreakdown(store.attendanceHours, store.overtimeHours)}）</p>
                </div>
                <div className="shrink-0 text-right">
                  <b className="text-sm tabular-nums text-brand-800">{formatMoney(store.salaryCost)}</b>
                  <p className="mt-1 text-xs font-semibold text-slate-500">占营收 {percent(store.payrollToRevenueRatio)}</p>
                </div>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full bg-emerald-600" style={{ width: `${Math.min((store.payrollShare ?? 0) * 100, 100)}%` }} />
              </div>
              <p className="mt-1 text-right text-[11px] text-slate-500">占全部薪资 {percent(store.payrollShare)} · 时均 {store.averageHourlyCost == null ? '—' : `${formatMoney(store.averageHourlyCost)}/h`}</p>
            </div>
          ))}
        </div>
      </SectionCard>
      <SectionCard className="overflow-hidden p-0">
        <div className="border-b border-slate-100 p-3">
          <SectionHeader icon={Clock3} title={`员工工资 · ${statistics.employees.length}人`} />
          <label className="relative mt-3 block">
            <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
            <input className="ui-input pl-9" onChange={(event) => setSearch(event.target.value)} placeholder="搜索员工" value={search} />
          </label>
        </div>
        {!filteredEmployees.length ? <EmptyState title="选定时间内暂无员工工资" /> : (
          <div className="divide-y divide-slate-100">
            {filteredEmployees.map((employee) => (
              <button className="ui-interactive grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 p-3 text-left" key={employee.profileId} onClick={() => openEmployee(employee)} type="button">
                <div className="min-w-0">
                  <b className="truncate text-sm">{employee.displayName}{employee.employmentType === 'part_time' ? ' · 兼职' : ''}</b>
                  <p className="mt-1 text-xs text-slate-500">{employee.hours.toFixed(2)} 小时（{formatHoursBreakdown(employee.attendanceHours, employee.overtimeHours)}）· 平均 {employee.averageHourlyCost == null ? '—' : `${formatMoney(employee.averageHourlyCost)}/h`}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <b className="tabular-nums text-brand-800">{formatMoney(employee.salaryCost)}</b>
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                </div>
              </button>
            ))}
          </div>
        )}
      </SectionCard>
    </> : null}
    <ActionFeedbackDialog message={feedback?.message ?? ''} onClose={() => setFeedback(null)} open={Boolean(feedback)} title={feedback?.title ?? ''} tone={feedback?.tone} />
  </>;
}

function HeroMetric({ label, note, value }: { label: string; note?: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-white/10 px-3 py-3">
      <span className="block text-[11px] font-semibold text-emerald-100">{label}</span>
      <b className="mt-1 block whitespace-nowrap text-base tabular-nums text-white sm:text-lg">{value}</b>
      {note ? <span className="mt-0.5 block truncate text-[10px] leading-4 text-emerald-100/90">{note}</span> : null}
    </div>
  );
}

function Mini({ label, note, value }: { label: string; note?: string; value: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-3 text-center">
      <b className="block text-base tabular-nums text-slate-900">{value}</b>
      <span className="mt-1 block text-xs text-slate-500">{label}</span>
      {note ? <span className="mt-0.5 block text-[11px] text-slate-400">{note}</span> : null}
    </div>
  );
}
