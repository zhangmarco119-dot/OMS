import { CalendarDays, ChevronDown, ChevronUp, Clock3, RefreshCw, Settings2, Store, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { PageShell } from '../components/layout/PageShell';
import { IconButton } from '../components/ui/Actions';
import { ErrorState, FeedbackBanner, SkeletonCard, StatusBadge } from '../components/ui/Feedback';
import { SegmentedControl } from '../components/ui/FormField';
import { SectionCard } from '../components/ui/Surface';
import { useAuth } from '../features/auth/AuthContext';
import { fetchWithCache, getCachedQuery, invalidateQueryCache } from '../lib/queryCache';
import { supabase } from '../lib/supabase';
import { useRememberedPageState } from '../lib/useRememberedPageState';
import {
  loadPublicScheduleBoard,
  loadScheduleBoardSyncSettings,
  saveScheduleBoardSyncSettings,
  syncScheduleBoard,
  type PublicScheduleBoard,
  type ScheduleBoardDay,
  type ScheduleBoardSyncSettings,
  type ScheduleSyncIntervalHours,
} from '../services/schedule-board.service';

type ViewMode = 'daily' | 'matrix';

const INTERVAL_OPTIONS: Array<{ label: string; shortLabel: string; value: ScheduleSyncIntervalHours }> = [
  { label: '每 6 小时同步一次', shortLabel: '每 6 小时', value: 6 },
  { label: '每 12 小时同步一次', shortLabel: '每 12 小时', value: 12 },
  { label: '每天同步一次（推荐）', shortLabel: '每天 1 次', value: 24 },
  { label: '每 2 天同步一次', shortLabel: '每 2 天 1 次', value: 48 },
  { label: '每 3 天同步一次', shortLabel: '每 3 天 1 次', value: 72 },
  { label: '每周同步一次', shortLabel: '每周 1 次', value: 168 },
];

const LOOKAHEAD_OPTIONS = [
  { label: '未来 3 天（最省接口）', value: 3 },
  { label: '未来 5 天', value: 5 },
  { label: '未来 7 天（推荐）', value: 7 },
  { label: '未来 10 天', value: 10 },
  { label: '未来 14 天', value: 14 },
];

const DEFAULT_SYNC_SETTINGS: ScheduleBoardSyncSettings = {
  configured: false,
  configuredAt: null,
  enabled: true,
  intervalHours: 24,
  lastApiCalls: 0,
  lastDispatchedAt: null,
  lastError: null,
  lastStatus: null,
  lastSyncedAt: null,
  lookaheadDays: 7,
  syncTime: '08:00',
};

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

const addIsoDays = (isoDate: string, delta: number) => {
  const base = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(base)) return isoDate;
  return new Date(base + delta * 86_400_000).toISOString().slice(0, 10);
};

const buildIsoDateRange = (startIso: string, count: number) => (
  Array.from({ length: Math.max(1, count) }, (_, index) => addIsoDays(startIso, index))
);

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

const summarizeCycle = (settings: ScheduleBoardSyncSettings) => {
  if (!settings.enabled) return '后台自动同步已暂停';
  const option = INTERVAL_OPTIONS.find((item) => item.value === settings.intervalHours);
  const cadence = settings.intervalHours >= 24
    ? `${option?.shortLabel ?? '每天 1 次'}（${settings.syncTime}）`
    : (option?.shortLabel ?? `每 ${settings.intervalHours} 小时`);
  return `自动同步：${cadence} · 未来 ${settings.lookaheadDays} 天`;
};

const SCHEDULE_BOARD_STALE_MS = 60_000;
const SCHEDULE_SETTINGS_STALE_MS = 60_000;

export function ScheduleBoardPage() {
  const auth = useAuth();
  const isAdmin = auth.profile?.role === 'admin';
  const [selectedStoreId, setSelectedStoreId] = useRememberedPageState<string>('schedule-store-id', '');
  const [viewMode, setViewMode] = useRememberedPageState<ViewMode>('schedule-view-mode', 'daily');
  const initialBoardKey = `schedule-board:${selectedStoreId || 'default'}:14`;
  const initialBoard = getCachedQuery<PublicScheduleBoard>(initialBoardKey) ?? null;
  const [board, setBoard] = useState<PublicScheduleBoard | null>(() => initialBoard);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(() => (initialBoard ? 'ready' : 'loading'));
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  // Admin-only background sync cycle configuration
  const settingsCacheKey = isAdmin && auth.profile ? `schedule-sync-settings:${auth.profile.id}` : '';
  const [syncSettings, setSyncSettings] = useState<ScheduleBoardSyncSettings>(() => (
    (settingsCacheKey ? getCachedQuery<ScheduleBoardSyncSettings>(settingsCacheKey) : undefined) ?? DEFAULT_SYNC_SETTINGS
  ));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<{ text: string; tone: 'success' | 'warning' } | null>(null);

  const load = useCallback(async (storeOverride?: string | null, force = false) => {
    if (!supabase || !auth.profile) {
      setStatus('error');
      setErrorMessage('账号或服务配置尚未就绪。');
      return;
    }
    const targetStore = storeOverride !== undefined ? storeOverride : selectedStoreId || null;
    const cacheKey = `schedule-board:${targetStore || 'default'}:14`;
    const cached = getCachedQuery<PublicScheduleBoard>(cacheKey);
    if (cached) {
      setBoard(cached);
      setStatus('ready');
    } else if (!board) {
      setStatus('loading');
    }
    if (force) setRefreshing(true);
    try {
      const next = await fetchWithCache(
        cacheKey,
        () => loadPublicScheduleBoard(supabase!, { days: 14, storeId: targetStore }),
        { force, staleTimeMs: SCHEDULE_BOARD_STALE_MS },
      );
      setBoard(next);
      if (!targetStore && next.selectedStoreId) setSelectedStoreId(next.selectedStoreId);
      setErrorMessage('');
      setStatus('ready');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '排班信息加载失败，请稍后重试。');
      if (!cached && !board) setStatus('error');
    } finally {
      setRefreshing(false);
    }
  }, [auth.profile, board, selectedStoreId, setSelectedStoreId]);

  const loadSettings = useCallback(async (force = false) => {
    if (!supabase || !isAdmin || !settingsCacheKey) return;
    try {
      const loaded = await fetchWithCache(
        settingsCacheKey,
        () => loadScheduleBoardSyncSettings(supabase!),
        { force, staleTimeMs: SCHEDULE_SETTINGS_STALE_MS },
      );
      setSyncSettings(loaded);
    } catch {
      /* Settings RPC falls back gracefully if migration is still rolling out. */
    }
  }, [isAdmin, settingsCacheKey]);

  useEffect(() => {
    void load(undefined, false);
  }, [auth.profile?.id, selectedStoreId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void loadSettings(false);
  }, [loadSettings]);

  const handleSaveSettings = async () => {
    if (!supabase || !isAdmin || savingSettings) return;
    setSavingSettings(true);
    setSyncNotice(null);
    try {
      const saved = await saveScheduleBoardSyncSettings(supabase, {
        enabled: syncSettings.enabled,
        intervalHours: syncSettings.intervalHours,
        lookaheadDays: syncSettings.lookaheadDays,
        syncTime: syncSettings.syncTime,
      });
      invalidateQueryCache('schedule-sync-settings:');
      setSyncSettings(saved);
      setSyncNotice({
        text: saved.enabled
          ? `排班自动同步周期已保存（${summarizeCycle(saved)}）。`
          : '排班自动同步已关闭，管理员仍可按需手动触发同步。',
        tone: 'success',
      });
    } catch (error) {
      setSyncNotice({ text: error instanceof Error ? error.message : '设置保存失败，请稍后重试。', tone: 'warning' });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSync = async (forceMemberRefresh = false) => {
    if (!supabase || !isAdmin || syncing) return;
    setSyncing(true);
    setSyncNotice(null);
    try {
      const result = await syncScheduleBoard(supabase, {
        days: syncSettings.lookaheadDays,
        forceMemberRefresh,
        storeId: board?.selectedStoreId ?? (selectedStoreId || null),
      });
      setSyncNotice({ text: result.message, tone: 'success' });
      invalidateQueryCache('schedule-board:');
      invalidateQueryCache('schedule-sync-settings:');
      await Promise.all([load(board?.selectedStoreId ?? (selectedStoreId || null), true), loadSettings(true)]);
    } catch (error) {
      setSyncNotice({ text: error instanceof Error ? error.message : '排班同步失败，请稍后重试。', tone: 'warning' });
    } finally {
      setSyncing(false);
    }
  };

  const visibleDays = useMemo<ScheduleBoardDay[]>(() => {
    if (!board) return [];
    const startDate = board.fromDate || board.today;
    if (!startDate) return board.days;
    const byDate = new Map(board.days.map((day) => [day.date, day]));
    const furthestScheduled = board.days.reduce((latest, day) => (day.date > latest ? day.date : latest), startDate);
    const scheduledSpan = Math.round((Date.parse(`${furthestScheduled}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000) + 1;
    const targetSpan = Math.min(14, Math.max(7, isAdmin ? syncSettings.lookaheadDays : 7, scheduledSpan));
    return buildIsoDateRange(startDate, targetSpan).map((date) => byDate.get(date) ?? { date, entries: [] });
  }, [board, isAdmin, syncSettings.lookaheadDays]);

  const matrixMembers = useMemo(() => {
    const names = new Set<string>();
    for (const day of visibleDays) {
      for (const entry of day.entries) names.add(entry.employeeName);
    }
    return [...names].sort((left, right) => left.localeCompare(right, 'zh-CN'));
  }, [visibleDays]);

  const entryLookup = useMemo(() => {
    const map = new Map<string, { isRest: boolean; shiftName: string }>();
    for (const day of visibleDays) {
      for (const entry of day.entries) {
        map.set(`${entry.employeeName}|${day.date}`, { isRest: entry.isRest, shiftName: entry.shiftName });
      }
    }
    return map;
  }, [visibleDays]);

  const selectedStore = useMemo(
    () => board?.stores.find((store) => store.id === board.selectedStoreId) ?? null,
    [board],
  );
  const syncedText = formatSyncTime(board?.lastSyncedAt ?? null);

  return (
    <PageShell
      action={(
        <IconButton aria-label="刷新排班" disabled={status === 'loading' || refreshing} onClick={() => void load(undefined, true)}>
          <RefreshCw className={`h-4 w-4 ${status === 'loading' || refreshing ? 'animate-spin text-brand-600' : ''}`} />
        </IconButton>
      )}
      backTo="/app/workbench"
      contentGapClassName="gap-3.5"
      eyebrow="门店排班"
      title="排班公示"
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
              后台自动同步展示当天及未来排班{syncedText ? ` · 更新于 ${syncedText}` : ''}
            </p>
          </div>

          {isAdmin ? (
            <button
              aria-expanded={settingsOpen}
              className="ui-button-secondary min-h-10 shrink-0 px-3 text-xs sm:text-sm"
              onClick={() => setSettingsOpen((current) => !current)}
              type="button"
            >
              <Settings2 aria-hidden="true" className="h-4 w-4" />
              同步周期设置
              {settingsOpen ? <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" /> : <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />}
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

      {/* Admin-only Auto-Sync Cycle Settings */}
      {isAdmin ? (
        <SectionCard className="space-y-3 border-slate-200/90 bg-slate-50/70">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
              <Clock3 aria-hidden="true" className="h-3.5 w-3.5 text-brand-700" />
              {summarizeCycle(syncSettings)}
            </span>
            <span className="tabular-nums text-slate-500">
              {syncSettings.lastSyncedAt
                ? `上次同步 ${formatSyncTime(syncSettings.lastSyncedAt)} · 消耗 ${syncSettings.lastApiCalls} 次接口`
                : '尚未执行排班同步'}
            </span>
          </div>

          {settingsOpen ? (
            <div className="space-y-3 border-t border-slate-200/80 pt-3">
              <label className="flex items-center justify-between rounded-xl bg-white px-3.5 py-2.5 text-sm font-bold text-slate-800 ring-1 ring-slate-200/80">
                <span>启用后台自动同步排班</span>
                <input
                  checked={syncSettings.enabled}
                  className="h-5 w-5 accent-brand-700"
                  onChange={(event) => setSyncSettings((current) => ({ ...current, enabled: event.target.checked }))}
                  type="checkbox"
                />
              </label>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <label className="text-xs font-semibold text-slate-600">
                  自动同步周期
                  <select
                    aria-label="自动同步周期"
                    className="ui-input mt-1 bg-white text-sm"
                    onChange={(event) => setSyncSettings((current) => ({
                      ...current,
                      intervalHours: Number(event.target.value) as ScheduleSyncIntervalHours,
                    }))}
                    value={syncSettings.intervalHours}
                  >
                    {INTERVAL_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </label>

                {syncSettings.intervalHours >= 24 ? (
                  <label className="text-xs font-semibold text-slate-600">
                    执行时间（北京时间）
                    <input
                      aria-label="执行时间"
                      className="ui-input mt-1 bg-white text-sm"
                      onChange={(event) => setSyncSettings((current) => ({ ...current, syncTime: event.target.value }))}
                      type="time"
                      value={syncSettings.syncTime}
                    />
                  </label>
                ) : null}

                <label className="text-xs font-semibold text-slate-600">
                  查询未来天数
                  <select
                    aria-label="查询未来天数"
                    className="ui-input mt-1 bg-white text-sm"
                    onChange={(event) => setSyncSettings((current) => ({
                      ...current,
                      lookaheadDays: Number(event.target.value),
                    }))}
                    value={syncSettings.lookaheadDays}
                  >
                    {LOOKAHEAD_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  className="ui-button-primary min-h-10 px-4 text-xs sm:text-sm"
                  disabled={savingSettings}
                  onClick={() => void handleSaveSettings()}
                  type="button"
                >
                  {savingSettings ? '保存中' : '保存周期设置'}
                </button>
                <button
                  className="ui-button-secondary min-h-10 px-3.5 text-xs sm:text-sm"
                  disabled={syncing}
                  onClick={() => void handleSync(false)}
                  type="button"
                >
                  <RefreshCw aria-hidden="true" className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  {syncing ? '同步中' : '立即同步排班'}
                </button>
                <button
                  className="ml-auto text-xs font-semibold text-slate-500 underline-offset-2 hover:text-brand-700 hover:underline disabled:opacity-50"
                  disabled={syncing}
                  onClick={() => void handleSync(true)}
                  type="button"
                >
                  同步并刷新考勤组成员
                </button>
              </div>

              <p className="text-[11px] leading-5 text-slate-500">
                极简接口策略：仅同步当天及未来排班（姓名与班次），连续 2 天无排班自动停止后续查询，考勤组成员与班次名称缓存 7 天。全体员工直接读取数据库展示，无需额外权限且不会触发钉钉接口调用。
              </p>
            </div>
          ) : null}
        </SectionCard>
      ) : null}

      {syncNotice ? <FeedbackBanner tone={syncNotice.tone}>{syncNotice.text}</FeedbackBanner> : null}
      {status === 'error' ? <ErrorState message={errorMessage} onRetry={() => void load(undefined, true)} /> : null}
      {status === 'loading' ? (
        <div className="space-y-3" role="status" aria-label="正在加载排班信息">
          <SkeletonCard lines={3} />
          <SkeletonCard lines={3} />
        </div>
      ) : null}

      {status === 'ready' && board ? (
        viewMode === 'daily' ? (
          <div className="space-y-3">
            {/* Quick Date Strip */}
            {visibleDays.length > 1 ? (
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {visibleDays.map((day) => {
                  const info = formatDayParts(day.date, board.today);
                  const isToday = day.date === board.today;
                  const hasSchedule = day.entries.length > 0;
                  return (
                    <a
                      className={`ui-interactive inline-flex min-h-10 shrink-0 items-center gap-1 rounded-xl border px-3 text-xs font-bold ${
                        isToday
                          ? 'border-brand-600 bg-brand-600 text-white shadow-sm'
                          : hasSchedule
                            ? 'border-slate-200/90 bg-white text-slate-700 hover:border-brand-200 hover:bg-brand-50/60'
                            : 'border-dashed border-slate-200 bg-slate-50/80 text-slate-400 hover:border-slate-300 hover:text-slate-600'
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
            {visibleDays.map((day) => (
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
                    {visibleDays.map((day) => {
                      const info = formatDayParts(day.date, board.today);
                      const isToday = day.date === board.today;
                      const hasSchedule = day.entries.length > 0;
                      return (
                        <th
                          className={`min-w-[74px] px-2.5 py-2.5 text-center text-xs font-bold ${isToday ? 'bg-brand-50/80 text-brand-700' : 'text-slate-600'}`}
                          key={day.date}
                        >
                          <div className="tabular-nums">{info.compactDate}</div>
                          <div className={`mt-0.5 text-[11px] font-semibold ${isToday ? 'text-brand-600' : 'text-slate-400'}`}>
                            {hasSchedule ? (info.relative ?? info.weekday) : '未排班'}
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {matrixMembers.length === 0 ? (
                    <tr>
                      <td className="px-4 py-8 text-center text-xs font-medium text-slate-400" colSpan={visibleDays.length + 1}>
                        当前查看的日期均还未排班
                      </td>
                    </tr>
                  ) : (
                    matrixMembers.map((employeeName) => (
                      <tr className="hover:bg-slate-50/60" key={employeeName}>
                        <td className="sticky left-0 z-10 whitespace-nowrap border-r border-slate-200/80 bg-white px-3.5 py-3 text-sm font-bold text-slate-900">
                          {employeeName}
                        </td>
                        {visibleDays.map((day) => {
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
                    ))
                  )}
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
  const hasSchedule = day.entries.length > 0;

  return (
    <SectionCard
      className={`scroll-mt-4 ${
        isToday
          ? 'border-brand-300/90 ring-1 ring-brand-100'
          : hasSchedule
            ? ''
            : 'border-dashed border-slate-200/90 bg-slate-50/40'
      }`}
      id={`schedule-day-${day.date}`}
    >
      <div className={`flex flex-wrap items-center justify-between gap-2 ${hasSchedule ? 'border-b border-slate-100 pb-3' : ''}`}>
        <div className="flex items-center gap-2">
          <h2 className={`text-base font-bold tabular-nums ${hasSchedule || isToday ? 'text-slate-900' : 'text-slate-600'}`}>
            {info.shortDate} · {info.weekday}
          </h2>
          {info.relative ? (
            <StatusBadge tone={isToday ? 'success' : 'info'}>{info.relative}</StatusBadge>
          ) : null}
        </div>
        {hasSchedule ? (
          <span className="text-xs font-semibold tabular-nums text-slate-500">
            排班 {workingEntries.length} 人{restEntries.length > 0 ? ` · 休息 ${restEntries.length} 人` : ''}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-500">
            <CalendarDays aria-hidden="true" className="h-3 w-3" />
            还未排班
          </span>
        )}
      </div>

      {hasSchedule ? (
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
      ) : null}
    </SectionCard>
  );
}
