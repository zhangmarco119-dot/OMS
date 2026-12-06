import { CalendarDays, RefreshCw, Store, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { PageShell } from '../components/layout/PageShell';
import { IconButton } from '../components/ui/Actions';
import { EmptyState, ErrorState, FeedbackBanner, LoadingState, StatusBadge } from '../components/ui/Feedback';
import { SegmentedControl } from '../components/ui/FormField';
import { SectionCard } from '../components/ui/Surface';
import { useAuth } from '../features/auth/AuthContext';
import { supabase } from '../lib/supabase';
import { useRememberedPageState } from '../lib/useRememberedPageState';
import {
  loadPublicScheduleBoard,
  syncScheduleBoard,
  type PublicScheduleBoard,
  type ScheduleBoardDay,
} from '../services/schedule-board.service';

type ViewMode = 'daily' | 'matrix';

const shiftColorClasses = (shiftName: string, isRest: boolean) => {
  if (isRest || shiftName === '休息') {
    return {
      badge: 'border-slate-200 bg-slate-100 text-slate-500',
      card: 'border-slate-200/70 bg-slate-50/70',
      name: 'text-slate-500',
    };
  }
  const normalized = shiftName.trim().toUpperCase();
  if (normalized.startsWith('A') || shiftName.includes('早')) {
    return {
      badge: 'border-emerald-200 bg-emerald-50 text-emerald-800',
      card: 'border-emerald-200/70 bg-emerald-50/35',
      name: 'text-slate-900',
    };
  }
  if (normalized.startsWith('B') || shiftName.includes('中')) {
    return {
      badge: 'border-sky-200 bg-sky-50 text-sky-800',
      card: 'border-sky-200/70 bg-sky-50/35',
      name: 'text-slate-900',
    };
  }
  if (normalized.startsWith('C')) {
    return {
      badge: 'border-indigo-200 bg-indigo-50 text-indigo-800',
      card: 'border-indigo-200/70 bg-indigo-50/35',
      name: 'text-slate-900',
    };
  }
  if (normalized.startsWith('D') || shiftName.includes('晚')) {
    return {
      badge: 'border-amber-200 bg-amber-50 text-amber-900',
      card: 'border-amber-200/70 bg-amber-50/40',
      name: 'text-slate-900',
    };
  }
  if (shiftName.includes('兼职')) {
    return {
      badge: 'border-purple-200 bg-purple-50 text-purple-800',
      card: 'border-purple-200/70 bg-purple-50/35',
      name: 'text-slate-900',
    };
  }
  return {
    badge: 'border-brand-200 bg-brand-50 text-brand-700',
    card: 'border-brand-200/70 bg-brand-50/35',
    name: 'text-slate-900',
  };
};

const formatDayParts = (isoDate: string, today: string) => {
  const date = new Date(`${isoDate}T12:00:00+08:00`);
  const weekday = Number.isNaN(date.getTime())
    ? ''
    : new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', weekday: 'short' }).format(date);
  const [, month, day] = isoDate.split('-');
  const shortDate = `${Number(month)}月${Number(day)}日`;
  const compactDate = `${month}/${day}`;
  const diffDays = Math.round((Date.parse(`${isoDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  const relative = diffDays === 0 ? '今天' : diffDays === 1 ? '明天' : diffDays === 2 ? '后天' : null;
  return { compactDate, relative, shortDate, weekday };
};

const formatSyncTime = (value: string | null) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('zh-CN', {
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    month: '2-digit',
    timeZone: 'Asia/Shanghai',
  }).format(date);
};

export function ScheduleBoardPage() {
  const auth = useAuth();
  const canSync = auth.profile?.role === 'admin' || auth.profile?.role === 'manager';
  const [selectedStoreId, setSelectedStoreId] = useRememberedPageState<string>('schedule-store-id', '');
  const [viewMode, setViewMode] = useRememberedPageState<ViewMode>('schedule-view-mode', 'daily');
  const [board, setBoard] = useState<PublicScheduleBoard | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<{ text: string; tone: 'success' | 'warning' } | null>(null);

  const load = useCallback(async (storeOverride?: string | null) => {
    if (!supabase || !auth.profile) {
      setStatus('error');
      setErrorMessage('账号或服务配置尚未就绪。');
      return;
    }
    setStatus((current) => (current === 'ready' && board ? 'ready' : 'loading'));
    try {
      const targetStore = storeOverride !== undefined ? storeOverride : selectedStoreId || null;
      const next = await loadPublicScheduleBoard(supabase, { days: 14, storeId: targetStore });
      setBoard(next);
      if (!targetStore && next.selectedStoreId) setSelectedStoreId(next.selectedStoreId);
      setErrorMessage('');
      setStatus('ready');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '排班信息加载失败，请稍后重试。');
      setStatus('error');
    }
  }, [auth.profile, board, selectedStoreId, setSelectedStoreId]);

  useEffect(() => {
    void load();
  }, [auth.profile?.id, selectedStoreId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSync = async () => {
    if (!supabase || !canSync || syncing) return;
    setSyncing(true);
    setSyncNotice(null);
    try {
      const result = await syncScheduleBoard(supabase, {
        days: 14,
        storeId: board?.selectedStoreId ?? (selectedStoreId || null),
      });
      setSyncNotice({ text: result.message, tone: 'success' });
      await load(board?.selectedStoreId ?? (selectedStoreId || null));
    } catch (error) {
      setSyncNotice({ text: error instanceof Error ? error.message : '排班同步失败，请稍后重试。', tone: 'warning' });
    } finally {
      setSyncing(false);
    }
  };

  const matrixMembers = useMemo(() => {
    if (!board) return [];
    const names = new Set<string>();
    for (const member of board.members) names.add(member.employeeName);
    for (const day of board.days) {
      for (const entry of day.entries) names.add(entry.employeeName);
    }
    return [...names].sort((left, right) => left.localeCompare(right, 'zh-CN'));
  }, [board]);

  const entryLookup = useMemo(() => {
    const map = new Map<string, { isRest: boolean; shiftName: string }>();
    for (const day of board?.days ?? []) {
      for (const entry of day.entries) {
        map.set(`${entry.employeeName}|${day.date}`, { isRest: entry.isRest, shiftName: entry.shiftName });
      }
    }
    return map;
  }, [board]);

  const selectedStore = useMemo(
    () => board?.stores.find((store) => store.id === board.selectedStoreId) ?? null,
    [board],
  );
  const syncedText = formatSyncTime(board?.lastSyncedAt ?? null);

  return (
    <PageShell
      action={(
        <IconButton aria-label="刷新排班" disabled={status === 'loading'} onClick={() => void load()}>
          <RefreshCw className={`h-4 w-4 ${status === 'loading' ? 'animate-spin text-brand-600' : ''}`} />
        </IconButton>
      )}
      backTo="/app/workbench"
      contentGapClassName="gap-3.5"
      eyebrow="门店排班"
      title="排班信息公示"
    >
      {/* Top Toolbar */}
      <SectionCard className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            {board && board.stores.length > 1 ? (
              <label className="block">
                <span className="sr-only">选择门店</span>
                <select
                  aria-label="选择门店"
                  className="ui-input max-w-xs text-sm font-bold"
                  onChange={(event) => {
                    setSelectedStoreId(event.target.value);
                    void load(event.target.value);
                  }}
                  value={board.selectedStoreId ?? ''}
                >
                  {board.stores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name}{store.isOperating ? '' : '（已关店）'}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <Store aria-hidden="true" className="h-4 w-4 text-brand-700" />
                  {selectedStore?.name ?? auth.store?.name ?? '当前门店'}
                </span>
                {board && board.members.length > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700 ring-1 ring-brand-100">
                    <Users aria-hidden="true" className="h-3 w-3" />
                    考勤组 {board.members.length} 人
                  </span>
                ) : null}
              </div>
            )}
            <p className="mt-1 text-xs text-slate-500">
              展示当天及未来已发布排班{syncedText ? ` · 更新于 ${syncedText}` : ''}
            </p>
          </div>

          {canSync ? (
            <button
              className="ui-button-primary min-h-10 shrink-0 px-3.5 text-xs sm:text-sm"
              disabled={syncing}
              onClick={() => void handleSync()}
              type="button"
            >
              <RefreshCw aria-hidden="true" className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? '同步中' : '同步排班'}
            </button>
          ) : null}
        </div>

        <SegmentedControl
          className="grid-cols-2"
          items={[
            { active: viewMode === 'daily', label: '按日期查看', onClick: () => setViewMode('daily') },
            { active: viewMode === 'matrix', label: '排班总表', onClick: () => setViewMode('matrix') },
          ]}
        />
      </SectionCard>

      {syncNotice ? <FeedbackBanner tone={syncNotice.tone}>{syncNotice.text}</FeedbackBanner> : null}
      {status === 'error' ? <ErrorState message={errorMessage} onRetry={() => void load()} /> : null}
      {status === 'loading' ? <LoadingState label="正在加载排班信息" /> : null}

      {status === 'ready' && board ? (
        board.days.length === 0 ? (
          <EmptyState
            action={canSync ? (
              <button className="ui-button-primary" disabled={syncing} onClick={() => void handleSync()} type="button">
                <RefreshCw aria-hidden="true" className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? '正在同步钉钉排班' : '立即同步排班'}
              </button>
            ) : undefined}
            description="当天及未来日期暂未查询到已发布的排班计划，门店在钉钉排班后将自动同步公示。"
            icon={CalendarDays}
            title="暂无已发布排班"
          />
        ) : viewMode === 'daily' ? (
          <div className="space-y-3">
            {/* Quick Date Strip */}
            {board.days.length > 1 ? (
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {board.days.map((day) => {
                  const info = formatDayParts(day.date, board.today);
                  const isToday = day.date === board.today;
                  return (
                    <a
                      className={`ui-interactive inline-flex min-h-10 shrink-0 items-center gap-1 rounded-xl border px-3 text-xs font-bold ${
                        isToday
                          ? 'border-brand-600 bg-brand-600 text-white shadow-sm'
                          : 'border-slate-200/90 bg-white text-slate-700 hover:border-brand-200 hover:bg-brand-50/60'
                      }`}
                      href={`#schedule-day-${day.date}`}
                      key={day.date}
                    >
                      <span>{info.relative ?? info.compactDate}</span>
                      <span className={isToday ? 'text-brand-100' : 'text-slate-400'}>{info.weekday}</span>
                    </a>
                  );
                })}
              </div>
            ) : null}

            {/* Daily Cards */}
            {board.days.map((day) => (
              <ScheduleDayCard day={day} key={day.date} today={board.today} />
            ))}
          </div>
        ) : (
          /* Matrix Table View */
          <SectionCard className="overflow-hidden p-0 sm:p-0">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/90">
                    <th className="sticky left-0 z-10 min-w-[84px] border-r border-slate-200/80 bg-slate-50 px-3.5 py-3 text-xs font-bold text-slate-600">
                      姓名
                    </th>
                    {board.days.map((day) => {
                      const info = formatDayParts(day.date, board.today);
                      const isToday = day.date === board.today;
                      return (
                        <th
                          className={`min-w-[72px] px-2.5 py-2.5 text-center text-xs font-bold ${isToday ? 'bg-brand-50/80 text-brand-700' : 'text-slate-600'}`}
                          key={day.date}
                        >
                          <div className="tabular-nums">{info.compactDate}</div>
                          <div className={`mt-0.5 text-[11px] font-semibold ${isToday ? 'text-brand-600' : 'text-slate-400'}`}>
                            {info.relative ?? info.weekday}
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {matrixMembers.map((employeeName) => (
                    <tr className="hover:bg-slate-50/60" key={employeeName}>
                      <td className="sticky left-0 z-10 whitespace-nowrap border-r border-slate-200/80 bg-white px-3.5 py-3 text-sm font-bold text-slate-900">
                        {employeeName}
                      </td>
                      {board.days.map((day) => {
                        const cell = entryLookup.get(`${employeeName}|${day.date}`);
                        const isToday = day.date === board.today;
                        if (!cell) {
                          return (
                            <td className={`px-2 py-2.5 text-center text-xs text-slate-300 ${isToday ? 'bg-brand-50/25' : ''}`} key={day.date}>
                              —
                            </td>
                          );
                        }
                        const style = shiftColorClasses(cell.shiftName, cell.isRest);
                        return (
                          <td className={`px-2 py-2.5 text-center ${isToday ? 'bg-brand-50/25' : ''}`} key={day.date}>
                            <span className={`inline-flex min-w-[44px] justify-center rounded-lg border px-2 py-1 text-xs font-bold ${style.badge}`}>
                              {cell.shiftName}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        )
      ) : null}
    </PageShell>
  );
}

function ScheduleDayCard({ day, today }: { day: ScheduleBoardDay; today: string }) {
  const info = formatDayParts(day.date, today);
  const isToday = day.date === today;
  const workingEntries = day.entries.filter((entry) => !entry.isRest && entry.shiftName !== '休息');
  const restEntries = day.entries.filter((entry) => entry.isRest || entry.shiftName === '休息');

  return (
    <SectionCard
      className={`scroll-mt-4 ${isToday ? 'border-brand-300/90 ring-1 ring-brand-100' : ''}`}
      id={`schedule-day-${day.date}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-bold tabular-nums text-slate-900">
            {info.shortDate} · {info.weekday}
          </h2>
          {info.relative ? (
            <StatusBadge tone={isToday ? 'success' : 'info'}>{info.relative}</StatusBadge>
          ) : null}
        </div>
        <span className="text-xs font-semibold tabular-nums text-slate-500">
          排班 {workingEntries.length} 人{restEntries.length > 0 ? ` · 休息 ${restEntries.length} 人` : ''}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {[...workingEntries, ...restEntries].map((entry) => {
          const style = shiftColorClasses(entry.shiftName, entry.isRest);
          return (
            <div
              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 ${style.card}`}
              key={`${day.date}-${entry.employeeName}`}
            >
              <span className={`min-w-0 truncate text-sm font-bold ${style.name}`}>{entry.employeeName}</span>
              <span className={`shrink-0 rounded-lg border px-2 py-0.5 text-xs font-bold ${style.badge}`}>
                {entry.shiftName}
              </span>
            </div>
          );
        })}
      </div>
    </SectionCard>
  );
}
