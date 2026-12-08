import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { PageShell } from '../components/layout/PageShell';
import { IconButton } from '../components/ui/Actions';
import { ErrorState, SkeletonCard } from '../components/ui/Feedback';
import { AttendanceMonthView } from '../features/attendance/AttendanceMonthView';
import { currentMonth, emptyAttendanceMonth, type AttendanceMonthDetail } from '../features/attendance/model';
import { useAuth } from '../features/auth/AuthContext';
import { fetchWithCache, getCachedQuery } from '../lib/queryCache';
import { supabase } from '../lib/supabase';
import { useRememberedPageState } from '../lib/useRememberedPageState';
import { loadAttendanceMonth } from '../services/attendance.service';
import { recordSystemActivity } from '../services/operation-logs.service';

const ATTENDANCE_STALE_MS = 60_000;

export function MyAttendancePage() {
  const auth = useAuth();
  const [month, setMonth] = useRememberedPageState('month', currentMonth());
  const cacheKey = auth.profile ? `my-attendance:${auth.profile.id}:${month}` : '';
  const initialDetail = cacheKey ? getCachedQuery<AttendanceMonthDetail>(cacheKey) : undefined;
  const [detail, setDetail] = useState<AttendanceMonthDetail>(() => initialDetail ?? emptyAttendanceMonth());
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(() => (initialDetail ? 'ready' : 'loading'));
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async (force = false) => {
    if (!supabase || !auth.profile || !cacheKey) { setStatus('error'); setMessage('账号或服务配置尚未就绪。'); return; }
    const cached = getCachedQuery<AttendanceMonthDetail>(cacheKey);
    if (cached) {
      setDetail(cached);
      setStatus('ready');
    } else {
      setStatus('loading');
    }
    if (force) setRefreshing(true);
    try {
      const next = await fetchWithCache(
        cacheKey,
        () => loadAttendanceMonth(supabase!, auth.profile!.id, month),
        { force, staleTimeMs: ATTENDANCE_STALE_MS },
      );
      setDetail(next);
      setMessage('');
      setStatus('ready');
      void recordSystemActivity(supabase, { module: 'attendance', view: 'month_detail', period: month, targetProfileId: auth.profile.id, context: { scope: 'self' } }).catch(() => undefined);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '加载考勤失败。');
      if (!cached) setStatus('error');
    } finally {
      setRefreshing(false);
    }
  }, [auth.profile, cacheKey, month]);

  useEffect(() => { void load(false); }, [load]);

  return <PageShell
    action={<IconButton aria-label="刷新考勤" disabled={refreshing} onClick={() => void load(true)}><RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin text-brand-600' : ''}`} /></IconButton>}
    eyebrow="个人考勤"
    title="我的考勤"
    backTo="/app/workbench"
    contentGapClassName="gap-3"
  >
    <label className="ui-card block p-3 text-sm font-semibold text-slate-700">查看月份<input className="ui-input mt-1" max={currentMonth()} onChange={(event) => setMonth(event.target.value)} type="month" value={month} /></label>
    {status === 'loading' ? <div className="space-y-2.5" role="status" aria-label="正在加载月度考勤"><SkeletonCard lines={3} /><SkeletonCard lines={4} /></div> : null}
    {status === 'error' ? <ErrorState message={message} onRetry={() => void load(true)} /> : null}
    {status === 'ready' ? <AttendanceMonthView detail={detail} /> : null}
  </PageShell>;
}
