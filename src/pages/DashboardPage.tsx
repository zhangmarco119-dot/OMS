import { Bell, CalendarClock, CalendarDays, ChevronRight, CircleDollarSign, ClipboardList, Clock3, ListTodo, LogOut, RefreshCw, Store, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { IconButton } from '../components/ui/Actions';
import { FeedbackBanner, SkeletonCard, StatusBadge } from '../components/ui/Feedback';
import { SectionCard } from '../components/ui/Surface';
import { useAuth } from '../features/auth/AuthContext';
import { AdminOperationBoard } from '../features/dashboard/AdminOperationBoard';
import { formatMoney, todayInChina, type PayrollEstimate } from '../features/payroll/model';
import { formatV2TaskDueAt, getV2TaskDisplayStatus, isV2TaskOverdue, v2TaskStatusLabel } from '../features/v2-tasks/taskPresentation';
import { useTaskDeadlineClock } from '../features/v2-tasks/useTaskDeadlineClock';
import { fetchWithCache, getCachedQuery, invalidateQueryCache, todoSummaryCacheKey } from '../lib/queryCache';
import { supabase } from '../lib/supabase';
import { loadNotifications, markNotificationRead, type UserNotification } from '../services/notifications.service';
import { loadMyPayrollEstimate } from '../services/payroll.service';
import { loadPublicScheduleBoard, type PublicScheduleBoard } from '../services/schedule-board.service';
import { loadTodoSummary, type TodoSummary } from '../services/todo.service';
import { loadNotices, type NoticeListItem } from '../services/v2-content.service';
import { loadV2Tasks, type V2TaskListRow } from '../services/v2-tasks.service';

const notificationLink = (notification: UserNotification) => {
  if (notification.entity_type === 'v2_notice') return `/app/notices/${notification.entity_id}`;
  if (notification.entity_type === 'v2_task') return notification.type === 'v2_task_submitted'
    ? `/app/admin/tasks/${notification.entity_id}`
    : `/app/tasks/${notification.entity_id}`;
  if (notification.entity_type === 'v2_sop') return `/app/sops/${notification.entity_id}`;
  if (notification.entity_type === 'payroll_penalty') return '/app/payroll';
  if (notification.entity_type === 'payroll_overtime') return notification.type === 'payroll_overtime_approved' || notification.type === 'payroll_overtime_rejected' ? '/app/overtime?tab=records' : '/app/overtime?tab=submit';
  if (notification.entity_type === 'payroll_payslip') return `/app/payroll?tab=payslips&payslip=${notification.entity_id}`;
  if (notification.entity_type === 'operation_report') return `/app/operation-reports/${notification.entity_id}`;
  return '/app/todos';
};

const formatTodayLabel = () => {
  const iso = todayInChina();
  const date = new Date(`${iso}T12:00:00+08:00`);
  if (Number.isNaN(date.getTime())) return iso;
  const weekday = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', weekday: 'long' }).format(date);
  const [year, month, day] = iso.split('-');
  return `${year}年${Number(month)}月${Number(day)}日 · ${weekday}`;
};

export function DashboardPage() {
  return useAuth().profile?.role === 'admin' ? <AdminOperationBoard /> : <StaffDashboard />;
}

interface StaffHomeSnapshot {
  notices: NoticeListItem[];
  notifications: UserNotification[];
  partTimePayroll: PayrollEstimate | null;
  scheduleBoard: PublicScheduleBoard | null;
  summary: TodoSummary;
  tasks: V2TaskListRow[];
}

interface PersonalScheduleTile {
  date: string;
  dateLabel: string;
  fullLabel: string;
  isToday: boolean;
  shiftLabel: string;
  tileClass: string;
  shiftClass: string;
  weekday: string;
}

const STAFF_HOME_STALE_MS = 25_000;
const STAFF_HOME_FOCUS_COOLDOWN_MS = 10_000;
const PERSONAL_SCHEDULE_DAYS = 6;

const normalizePersonName = (value: string | null | undefined) => (
  (value ?? '').trim().replace(/\s+/g, '').toLowerCase()
);

const addIsoDays = (isoDate: string, delta: number) => {
  const base = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(base)) return isoDate;
  return new Date(base + delta * 86_400_000).toISOString().slice(0, 10);
};

const getPersonalShiftStyle = (shiftName: string | null, isRest: boolean) => {
  if (!shiftName) {
    return {
      shiftClass: 'text-slate-400 font-medium',
      tileClass: 'border-dashed border-slate-200 bg-slate-50/60',
    };
  }
  if (isRest || shiftName === '休息') {
    return {
      shiftClass: 'text-slate-500 font-semibold',
      tileClass: 'border-slate-200/80 bg-slate-50/90',
    };
  }
  const normalized = shiftName.trim().toUpperCase();
  if (normalized.startsWith('A') || shiftName.includes('早')) {
    return {
      shiftClass: 'text-emerald-800 font-bold',
      tileClass: 'border-emerald-200/80 bg-emerald-50/55',
    };
  }
  if (normalized.startsWith('B') || shiftName.includes('中')) {
    return {
      shiftClass: 'text-sky-800 font-bold',
      tileClass: 'border-sky-200/80 bg-sky-50/55',
    };
  }
  if (normalized.startsWith('C')) {
    return {
      shiftClass: 'text-indigo-800 font-bold',
      tileClass: 'border-indigo-200/80 bg-indigo-50/55',
    };
  }
  if (normalized.startsWith('D') || shiftName.includes('晚')) {
    return {
      shiftClass: 'text-amber-900 font-bold',
      tileClass: 'border-amber-200/80 bg-amber-50/60',
    };
  }
  if (shiftName.includes('兼职')) {
    return {
      shiftClass: 'text-purple-800 font-bold',
      tileClass: 'border-purple-200/80 bg-purple-50/55',
    };
  }
  return {
    shiftClass: 'text-brand-800 font-bold',
    tileClass: 'border-brand-200/80 bg-brand-50/55',
  };
};

const buildPersonalScheduleTiles = (
  board: PublicScheduleBoard | null,
  displayName: string | null | undefined,
): PersonalScheduleTile[] => {
  const today = board?.today || todayInChina();
  const selfName = normalizePersonName(displayName);
  const dayMap = new Map((board?.days ?? []).map((day) => [day.date, day]));

  return Array.from({ length: PERSONAL_SCHEDULE_DAYS }, (_, index) => {
    const isoDate = addIsoDays(today, index);
    const dateObj = new Date(`${isoDate}T12:00:00+08:00`);
    const weekday = Number.isNaN(dateObj.getTime())
      ? ''
      : new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', weekday: 'short' }).format(dateObj);
    const [, month, day] = isoDate.split('-');
    const shortDate = `${Number(month)}/${Number(day)}`;
    const dateLabel = index === 0 ? '今天' : index === 1 ? '明天' : shortDate;
    const fullLabel = `${Number(month)}月${Number(day)}日 ${weekday}`;

    const dayData = dayMap.get(isoDate);
    const matchedEntry = selfName
      ? dayData?.entries.find((entry) => normalizePersonName(entry.employeeName) === selfName)
      : undefined;

    if (matchedEntry) {
      const isRest = matchedEntry.isRest || matchedEntry.shiftName === '休息';
      const shiftLabel = isRest ? '休息' : matchedEntry.shiftName;
      const style = getPersonalShiftStyle(shiftLabel, isRest);
      return {
        date: isoDate,
        dateLabel,
        fullLabel,
        isToday: index === 0,
        shiftClass: style.shiftClass,
        shiftLabel,
        tileClass: style.tileClass,
        weekday,
      };
    }

    const emptyLabel = !dayData || dayData.entries.length === 0 ? '还未排班' : '未排班';
    const style = getPersonalShiftStyle(null, false);
    return {
      date: isoDate,
      dateLabel,
      fullLabel,
      isToday: index === 0,
      shiftClass: style.shiftClass,
      shiftLabel: emptyLabel,
      tileClass: style.tileClass,
      weekday,
    };
  });
};

function StaffDashboard() {
  const auth = useAuth();
  const navigate = useNavigate();
  const deadlineNow = useTaskDeadlineClock();
  const todayLabel = useMemo(() => formatTodayLabel(), []);
  const storeIds = useMemo(() => auth.availableStores.map((store) => store.id), [auth.availableStores]);
  const homeCacheKey = auth.profile ? `staff-home:${auth.profile.id}:${auth.store?.id ?? 'none'}` : '';
  const todoKey = auth.profile
    ? todoSummaryCacheKey({
        isAdmin: false,
        isManager: auth.profile.role === 'manager',
        profileId: auth.profile.id,
        storeId: auth.store?.id,
        storeIds,
      })
    : '';
  const cachedHome = homeCacheKey ? getCachedQuery<StaffHomeSnapshot>(homeCacheKey) : undefined;

  const [notices, setNotices] = useState<NoticeListItem[]>(() => cachedHome?.notices ?? []);
  const [notifications, setNotifications] = useState<UserNotification[]>(() => cachedHome?.notifications ?? []);
  const [tasks, setTasks] = useState<V2TaskListRow[]>(() => cachedHome?.tasks ?? []);
  const [summary, setSummary] = useState<TodoSummary | null>(() => cachedHome?.summary ?? null);
  const [partTimePayroll, setPartTimePayroll] = useState<PayrollEstimate | null>(() => cachedHome?.partTimePayroll ?? null);
  const [scheduleBoard, setScheduleBoard] = useState<PublicScheduleBoard | null>(() => cachedHome?.scheduleBoard ?? null);
  const [initialLoading, setInitialLoading] = useState(() => !cachedHome);
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const loadRequestIdRef = useRef(0);
  const lastFocusRefreshRef = useRef(0);
  const readingNotificationIdsRef = useRef(new Set<string>());
  const [dismissedNoticeId, setDismissedNoticeId] = useState<string | null>(() => window.localStorage.getItem(`dismissed-home-notice:${auth.profile?.id ?? 'anonymous'}`));

  const load = useCallback(async (force = false) => {
    if (!supabase || !auth.profile || !homeCacheKey) return;
    const requestId = ++loadRequestIdRef.current;
    if (force) setRefreshing(true);
    try {
      const snapshot = await fetchWithCache<StaffHomeSnapshot>(
        homeCacheKey,
        async () => {
          const [nextNotices, nextNotifications, nextTasks, nextSummary, nextPartTimePayroll, nextScheduleBoard] = await Promise.all([
            loadNotices(supabase!),
            loadNotifications(supabase!),
            loadV2Tasks(supabase!, auth.store?.id),
            fetchWithCache(
              todoKey,
              () => loadTodoSummary(supabase!, {
                isAdmin: false,
                isManager: auth.profile!.role === 'manager',
                profileId: auth.profile!.id,
                storeId: auth.store?.id,
                storeIds,
              }),
              { force, staleTimeMs: 20_000 },
            ),
            auth.profile!.employment_type === 'part_time' ? loadMyPayrollEstimate(supabase!, auth.profile!.id, todayInChina()) : Promise.resolve(null),
            loadPublicScheduleBoard(supabase!, { days: PERSONAL_SCHEDULE_DAYS, storeId: auth.store?.id }).catch(() => null),
          ]);
          const now = Date.now();
          const pendingTasks = nextTasks
            .filter((task) => ['pending', 'in_progress', 'rejected', 'overdue'].includes(task.status))
            .sort((a, b) => {
              const aUrgent = isV2TaskOverdue(a, now) || a.status === 'rejected' ? 0 : 1;
              const bUrgent = isV2TaskOverdue(b, now) || b.status === 'rejected' ? 0 : 1;
              if (aUrgent !== bUrgent) return aUrgent - bUrgent;
              return new Date(a.due_at).getTime() - new Date(b.due_at).getTime();
            })
            .slice(0, 3);
          return {
            notices: nextNotices.filter((notice) => notice.status === 'published' && !notice.isRead && (!notice.expires_at || new Date(notice.expires_at).getTime() > now)),
            notifications: nextNotifications,
            partTimePayroll: nextPartTimePayroll,
            scheduleBoard: nextScheduleBoard,
            summary: nextSummary,
            tasks: pendingTasks,
          };
        },
        { force, staleTimeMs: STAFF_HOME_STALE_MS },
      );
      if (requestId !== loadRequestIdRef.current) return;
      setNotices(snapshot.notices);
      setNotifications(snapshot.notifications);
      setTasks(snapshot.tasks);
      setSummary(snapshot.summary);
      setPartTimePayroll(snapshot.partTimePayroll);
      setScheduleBoard(snapshot.scheduleBoard);
      setMessage(null);
      setInitialLoading(false);
    } catch (error) {
      if (requestId !== loadRequestIdRef.current) return;
      setMessage(error instanceof Error ? error.message : '首页信息加载失败。');
      setInitialLoading(false);
    } finally {
      if (requestId === loadRequestIdRef.current) setRefreshing(false);
    }
  }, [auth.profile, auth.store?.id, homeCacheKey, storeIds, todoKey]);

  useEffect(() => {
    void load(false);
    const passiveRefresh = () => {
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < STAFF_HOME_FOCUS_COOLDOWN_MS) return;
      lastFocusRefreshRef.current = now;
      void load(false);
    };
    const refreshWhenVisible = () => { if (document.visibilityState === 'visible') passiveRefresh(); };
    const immediateRefresh = () => {
      invalidateQueryCache('staff-home:');
      void load(true);
    };
    window.addEventListener('focus', passiveRefresh);
    window.addEventListener('pageshow', passiveRefresh);
    window.addEventListener('storehub:notifications-changed', immediateRefresh);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.removeEventListener('focus', passiveRefresh);
      window.removeEventListener('pageshow', passiveRefresh);
      window.removeEventListener('storehub:notifications-changed', immediateRefresh);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [load]);

  const changeStore = async (storeId: string) => {
    setSwitching(true);
    try { await auth.switchStore(storeId); }
    catch (error) { setMessage(error instanceof Error ? error.message : '切换门店失败。'); }
    finally { setSwitching(false); }
  };

  const openNotification = async (notification: UserNotification) => {
    const destination = notificationLink(notification);
    if (!supabase || notification.is_read) {
      navigate(destination);
      return;
    }
    if (readingNotificationIdsRef.current.has(notification.id)) return;
    readingNotificationIdsRef.current.add(notification.id);
    setNotifications((current) => current.map((item) => item.id === notification.id ? { ...item, is_read: true, read_at: new Date().toISOString() } : item));
    try {
      await markNotificationRead(supabase, notification.id);
      window.dispatchEvent(new Event('storehub:notifications-changed'));
      navigate(destination);
    } catch (error) {
      readingNotificationIdsRef.current.delete(notification.id);
      setNotifications((current) => current.map((item) => item.id === notification.id ? { ...item, is_read: false, read_at: null } : item));
      setMessage(error instanceof Error ? error.message : '通知已读状态更新失败，请重试。');
    }
  };

  const visibleNotifications = notifications.slice(0, 3);
  const visibleUnreadNotificationCount = visibleNotifications.filter((notification) => !notification.is_read).length;
  const visibleTickerNotices = notices.filter((notice) => notice.id !== dismissedNoticeId);
  const personalScheduleTiles = useMemo(
    () => buildPersonalScheduleTiles(scheduleBoard, auth.profile?.display_name),
    [auth.profile?.display_name, scheduleBoard],
  );
  const dismissTicker = () => {
    const id = visibleTickerNotices[0]?.id;
    if (!id) return;
    window.localStorage.setItem(`dismissed-home-notice:${auth.profile?.id ?? 'anonymous'}`, id);
    setDismissedNoticeId(id);
  };

  const roleText = auth.profile?.employment_type === 'part_time' ? '兼职员工' : auth.profile?.role === 'manager' ? '店长' : '员工';
  const todoCount = summary?.count ?? 0;

  return (
    <section className="app-page-min-height bg-canvas px-3.5 pb-7 pt-3 sm:px-6 sm:pb-8 sm:pt-4 lg:px-8">
      <div className="mx-auto flex max-w-5xl flex-col gap-3">
        <header className="ui-card relative overflow-hidden px-4 py-3 sm:px-5 sm:py-4">
          <div aria-hidden="true" className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-brand-700 via-brand-500 to-emerald-400" />
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {auth.availableStores.length > 1 ? (
                  <select aria-label="切换当前门店" className="ui-input !h-9 !min-h-0 max-w-[11.5rem] !px-2.5 !py-0.5 text-sm font-bold sm:max-w-xs sm:text-base" disabled={switching} onChange={(event) => void changeStore(event.target.value)} value={auth.store?.id ?? ''}>
                    {auth.availableStores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
                  </select>
                ) : (
                  <h1 className="truncate text-[17px] font-bold tracking-tight text-slate-900 sm:text-xl">{auth.store?.name ?? '未绑定门店'}</h1>
                )}
                <StatusBadge className="!px-2 !py-0.5 !text-[11px] !leading-4" tone="success">{roleText}</StatusBadge>
                <span className="truncate text-xs font-medium text-slate-600 sm:text-sm">{auth.profile?.display_name ?? auth.user?.email}</span>
              </div>
              <p className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-400">
                <Store aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-brand-600" />
                <span className="truncate">{todayLabel}</span>
              </p>
            </div>
            <IconButton aria-label="退出登录" className="!h-10 !w-10 shrink-0" onClick={() => void auth.signOut()}><LogOut className="h-[18px] w-[18px] sm:h-5 sm:w-5" /></IconButton>
          </div>
        </header>

        {visibleTickerNotices.length ? (
          <div className="notice-ticker flex min-h-10 items-center gap-1 overflow-hidden rounded-xl border border-brand-700 bg-gradient-to-r from-brand-700 to-brand-600 pl-3.5 text-xs font-semibold text-white shadow-sm sm:text-sm">
            <Link className="flex min-w-0 flex-1 items-center gap-2" to="/app/notices"><Bell className="h-4 w-4 shrink-0" /><span className="notice-ticker-text">未读公告：{visibleTickerNotices.map((notice) => notice.title).join('　·　')}</span><ChevronRight className="ml-auto h-4 w-4 shrink-0" /></Link>
            <button aria-label="暂时关闭当前公告提示" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg hover:bg-white/10" onClick={dismissTicker} type="button"><X className="h-4 w-4" /></button>
          </div>
        ) : null}

        {message ? <FeedbackBanner tone="danger">{message}</FeedbackBanner> : null}

        {auth.profile?.employment_type === 'part_time' ? (
          <section className="grid grid-cols-2 gap-2.5">
            <Link className="ui-card ui-interactive flex items-center justify-between gap-2 px-3.5 py-2.5 sm:px-4 sm:py-3" to="/app/overtime?tab=records">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><CalendarClock aria-hidden="true" className="h-4 w-4" /></span>
                <div className="min-w-0">
                  <p className="truncate text-[11px] font-semibold text-slate-500">本月兼职工时</p>
                  <p className="truncate text-sm font-extrabold text-brand-700 tabular-nums">{partTimePayroll ? `${partTimePayroll.partTimeHours} 小时` : '—'}</p>
                </div>
              </div>
            </Link>
            <Link className="ui-card ui-interactive flex items-center justify-between gap-2 px-3.5 py-2.5 sm:px-4 sm:py-3" to="/app/payroll">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><CircleDollarSign aria-hidden="true" className="h-4 w-4" /></span>
                <div className="min-w-0">
                  <p className="truncate text-[11px] font-semibold text-slate-500">本月累计薪资</p>
                  <p className="truncate text-sm font-extrabold text-brand-700 tabular-nums">{partTimePayroll ? formatMoney(partTimePayroll.estimatedNetPayable ?? partTimePayroll.knownEstimatedNetPayable ?? partTimePayroll.accruedPartTimeWage) : '—'}</p>
                </div>
              </div>
            </Link>
          </section>
        ) : null}

        <section className="grid grid-cols-2 gap-2.5">
          <Link className="ui-card ui-interactive flex items-center justify-between gap-2 px-3.5 py-2.5 sm:px-4 sm:py-3" to="/app/todos">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${todoCount > 0 ? 'bg-amber-50 text-amber-800' : 'bg-brand-50 text-brand-700'}`}>
                <ListTodo aria-hidden="true" className="h-[18px] w-[18px]" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-slate-900">今日待办</p>
                <p className="truncate text-[11px] text-slate-400">任务及公告</p>
              </div>
            </div>
            <span className={`shrink-0 text-xl font-extrabold leading-none tabular-nums ${todoCount > 0 ? 'text-amber-700' : 'text-brand-700'}`}>{summary ? summary.count : '—'}</span>
          </Link>
          {auth.profile?.employment_type === 'part_time' ? (
            <Link className="ui-card ui-interactive flex items-center justify-between gap-2 px-3.5 py-2.5 sm:px-4 sm:py-3" to="/app/overtime?tab=submit">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
                  <CalendarClock aria-hidden="true" className="h-[18px] w-[18px]" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900">工时填报</p>
                  <p className="truncate text-[11px] text-slate-400">提交兼职工时</p>
                </div>
              </div>
              <span className="inline-flex shrink-0 items-center text-xs font-bold text-sky-700">填报<ChevronRight aria-hidden="true" className="h-3.5 w-3.5" /></span>
            </Link>
          ) : (
            <Link className="ui-card ui-interactive flex items-center justify-between gap-2 px-3.5 py-2.5 sm:px-4 sm:py-3" to="/app/workbench">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
                  <ClipboardList aria-hidden="true" className="h-[18px] w-[18px]" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900">工作台</p>
                  <p className="truncate text-[11px] text-slate-400">点货与订货</p>
                </div>
              </div>
              <span className="inline-flex shrink-0 items-center text-xs font-bold text-sky-700">进入<ChevronRight aria-hidden="true" className="h-3.5 w-3.5" /></span>
            </Link>
          )}
        </section>

        <SectionCard className="!p-3.5 sm:!p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                <CalendarDays aria-hidden="true" className="h-4 w-4" />
              </span>
              <h2 className="text-[15px] font-bold text-slate-900 sm:text-base">排班计划</h2>
              <span className="text-xs text-slate-400">本人未来6天</span>
            </div>
            <Link className="inline-flex items-center gap-0.5 rounded-lg px-1.5 py-1 text-xs font-bold text-brand-700 hover:bg-brand-50" to="/app/schedules">
              全部排班<ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          </div>
          {initialLoading && !scheduleBoard ? (
            <div aria-hidden="true" className="mt-2.5 grid grid-cols-3 gap-2">
              {Array.from({ length: PERSONAL_SCHEDULE_DAYS }).map((_, index) => (
                <div className="ui-skeleton h-[52px] rounded-xl" key={index} />
              ))}
            </div>
          ) : (
            <div aria-label="本人未来6天排班计划" className="mt-2.5 grid grid-cols-3 gap-2">
              {personalScheduleTiles.map((tile) => (
                <div
                  className={`rounded-xl border px-2.5 py-2 ${tile.tileClass} ${tile.isToday ? 'ring-1 ring-brand-400/70' : ''}`}
                  key={tile.date}
                  title={`${tile.fullLabel}：${tile.shiftLabel}`}
                >
                  <div className="flex items-center justify-between gap-1 text-[11px] leading-none">
                    <span className={tile.isToday ? 'font-bold text-brand-700' : 'font-semibold text-slate-600'}>{tile.dateLabel}</span>
                    <span className="text-[10px] text-slate-400">{tile.weekday}</span>
                  </div>
                  <p className={`mt-1.5 truncate text-[13px] leading-tight ${tile.shiftClass}`}>{tile.shiftLabel}</p>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard className="!p-3.5 sm:!p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                <Clock3 aria-hidden="true" className="h-4 w-4" />
              </span>
              <h2 className="text-[15px] font-bold text-slate-900 sm:text-base">近期任务</h2>
            </div>
            <Link className="inline-flex items-center gap-0.5 rounded-lg px-1.5 py-1 text-xs font-bold text-brand-700 hover:bg-brand-50" to="/app/todos">
              全部待办<ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="mt-2.5 space-y-2">
            {tasks.map((task) => {
              const overdue = isV2TaskOverdue(task, deadlineNow);
              const displayStatus = getV2TaskDisplayStatus(task, deadlineNow);
              const urgent = overdue || task.status === 'rejected';
              return (
                <Link
                  className={`ui-interactive block rounded-xl border border-l-4 px-3 py-2.5 ${
                    urgent
                      ? 'border-red-300/90 border-l-red-500 bg-red-50/55 hover:bg-red-50/80'
                      : displayStatus === 'in_progress'
                        ? 'border-sky-200/70 border-l-sky-500 bg-sky-50/25 hover:bg-sky-50/50'
                        : 'border-slate-200/80 border-l-amber-400 bg-slate-50/70 hover:bg-slate-50'
                  }`}
                  key={task.id}
                  to={`/app/tasks/${task.id}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <b className={`min-w-0 flex-1 truncate text-[13px] font-bold leading-snug sm:text-sm ${urgent ? 'text-red-900' : 'text-slate-900'}`}>{task.name}</b>
                    <StatusBadge className="shrink-0 !px-2 !py-0.5 !text-[11px] !leading-4" tone={urgent ? 'danger' : displayStatus === 'in_progress' ? 'info' : 'warning'}>{v2TaskStatusLabel[displayStatus]}</StatusBadge>
                  </div>
                  <p className={`mt-1 truncate text-xs leading-snug ${urgent ? 'font-medium text-red-700' : 'text-slate-500'}`}>
                    {task.status === 'rejected'
                      ? `整改原因：${task.review_note || '请处理指定项目。'}${overdue ? ' · 已逾期' : ''}`
                      : overdue
                        ? `已逾期 · 截止 ${formatV2TaskDueAt(task.due_at)}`
                        : `截止：${formatV2TaskDueAt(task.due_at)}`}
                  </p>
                </Link>
              );
            })}
            {tasks.length === 0 ? (
              initialLoading ? <SkeletonCard className="border-0 !p-2 shadow-none" lines={2} /> : <p className="rounded-xl bg-slate-50/70 py-3.5 text-center text-xs text-slate-500 sm:text-sm">当前没有待处理任务。</p>
            ) : null}
          </div>
        </SectionCard>

        <SectionCard className="!p-3.5 sm:!p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                <Bell aria-hidden="true" className="h-4 w-4" />
              </span>
              <h2 className="text-[15px] font-bold text-slate-900 sm:text-base">通知中心</h2>
              <span className="text-xs text-slate-400">未读 {visibleUnreadNotificationCount} 条</span>
            </div>
            <IconButton aria-label="刷新首页" className="!h-8 !w-8 shrink-0" disabled={refreshing} onClick={() => void load(true)}>
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-brand-600' : ''}`} />
            </IconButton>
          </div>
          <div className="mt-2 divide-y divide-slate-100">
            {visibleNotifications.map((notification) => (
              <button className="ui-interactive block w-full rounded-xl px-2 py-2 text-left hover:bg-slate-50/90" key={notification.id} onClick={() => void openNotification(notification)} type="button">
                <div className="flex items-center gap-2">
                  <p className={`min-w-0 flex-1 truncate text-[13px] leading-snug sm:text-sm ${notification.is_read ? 'font-medium text-slate-700' : 'font-bold text-slate-900'}`}>{notification.title}</p>
                  {!notification.is_read ? <StatusBadge className="shrink-0 !px-2 !py-0.5 !text-[11px] !leading-4" tone="success">未读</StatusBadge> : null}
                </div>
                <p className="mt-0.5 line-clamp-1 text-xs text-slate-500">{notification.body} · {new Date(notification.created_at).toLocaleString('zh-CN')}</p>
              </button>
            ))}
            {notifications.length === 0 ? <p className="py-3 text-center text-xs text-slate-500 sm:text-sm">暂无通知。</p> : null}
          </div>
        </SectionCard>
      </div>
    </section>
  );
}
