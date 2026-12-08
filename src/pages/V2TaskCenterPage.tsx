import { ClipboardCheck, RefreshCw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { PageShell } from '../components/layout/PageShell';
import { IconButton } from '../components/ui/Actions';
import { EmptyState, FeedbackBanner, SkeletonCard } from '../components/ui/Feedback';
import { SectionCard, SectionHeader } from '../components/ui/Surface';
import { featureFlags } from '../config/featureFlags';
import { useAuth } from '../features/auth/AuthContext';
import { formatV2TaskDueAt, getV2TaskDisplayStatus, isV2TaskOverdue, v2TaskStatusClass, v2TaskStatusLabel } from '../features/v2-tasks/taskPresentation';
import { useTaskDeadlineClock } from '../features/v2-tasks/useTaskDeadlineClock';
import { fetchWithCache, getCachedQuery } from '../lib/queryCache';
import { supabase } from '../lib/supabase';
import { loadV2Tasks, type V2TaskListRow } from '../services/v2-tasks.service';

const V2_TASKS_STALE_MS = 25_000;

export function V2TaskCenterPage() {
  const auth = useAuth();
  const storeId = auth.store?.id ?? '';
  const cacheKey = storeId ? `v2-tasks:${storeId}` : '';
  const cachedTasks = cacheKey ? getCachedQuery<V2TaskListRow[]>(cacheKey) : undefined;
  const [tasks, setTasks] = useState<V2TaskListRow[]>(() => cachedTasks ?? []);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(() => (cachedTasks ? 'ready' : 'loading'));
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [searchParams] = useSearchParams();
  const historyOnly = searchParams.get('view') === 'history';
  const deadlineNow = useTaskDeadlineClock();

  const load = useCallback(async (force = false) => {
    if (!supabase || !auth.store || !cacheKey) { setStatus('error'); setMessage('需要先登录并选择门店。'); return; }
    const hasCached = Boolean(getCachedQuery<V2TaskListRow[]>(cacheKey));
    if (!hasCached && tasks.length === 0) setStatus('loading');
    if (force) setRefreshing(true);
    try {
      const loaded = await fetchWithCache(
        cacheKey,
        () => loadV2Tasks(supabase!, auth.store!.id),
        { force, staleTimeMs: V2_TASKS_STALE_MS },
      );
      setTasks(loaded);
      setStatus('ready');
      setMessage(null);
    } catch (error) {
      if (!hasCached && tasks.length === 0) setStatus('error');
      setMessage(error instanceof Error ? error.message : '加载任务中心失败。');
    } finally {
      setRefreshing(false);
    }
  }, [auth.store, cacheKey, tasks.length]);
  useEffect(() => { void load(false); }, [cacheKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!featureFlags.taskTemplates) {
    return <PageShell eyebrow="门店运营系统" title="任务中心暂未开放" backTo="/app"><FeedbackBanner>当前环境已关闭任务中心功能。</FeedbackBanner></PageShell>;
  }
  if (auth.profile?.role === 'admin') {
    return <PageShell eyebrow="门店运营系统 · 管理员" title="任务中心" backTo="/app"><SectionCard><p className="text-sm leading-6 text-slate-600">管理员负责配置模板、创建任务、发布任务和审核结果。模板不会显示给员工或店长。</p><Link className="ui-button-primary mt-4 w-full" to="/app/admin/tasks">进入任务管理</Link></SectionCard></PageShell>;
  }

  const visibleTasks = historyOnly ? tasks.filter((task) => ['submitted', 'resubmitted', 'approved'].includes(task.status)) : tasks;
  return <PageShell
    action={<IconButton aria-label="刷新任务" disabled={refreshing} onClick={() => void load(true)}><RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin text-brand-600' : ''}`} /></IconButton>}
    eyebrow="门店运营系统 · 任务执行"
    title={historyOnly ? '已提交任务' : '任务中心'}
    backTo="/app"
    contentGapClassName="gap-3"
  >
    <SectionCard><SectionHeader description="仅显示已发布到当前门店的任务；填写会自动保存，退回后按指定项目整改。" icon={ShieldCheck} title="门店任务" /></SectionCard>
    {message ? <FeedbackBanner tone="danger">{message}</FeedbackBanner> : null}
    {status === 'loading' ? <div className="space-y-2.5" role="status" aria-label="正在加载任务"><SkeletonCard lines={3} /><SkeletonCard lines={3} /></div> : null}
    {status === 'ready' && visibleTasks.length === 0 ? <EmptyState description={historyOnly ? '提交任务后，记录会显示在这里。' : '管理员发布任务后，会显示在这里。'} icon={ClipboardCheck} title={historyOnly ? '暂无已提交任务' : '当前门店暂无任务'} /> : null}
    {status === 'ready' ? <div className="space-y-2.5">{visibleTasks.map((task) => {
      const displayStatus = getV2TaskDisplayStatus(task, deadlineNow);
      const overdue = isV2TaskOverdue(task, deadlineNow);
      return <Link className="ui-card ui-interactive block p-4" key={task.id} to={`/app/tasks/${task.id}`}><div className="flex items-start justify-between gap-3"><b className="min-w-0 line-clamp-2 leading-6">{task.name}</b><span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${v2TaskStatusClass[displayStatus]}`}>{v2TaskStatusLabel[displayStatus]}</span></div><p className={`mt-2 text-sm font-semibold ${overdue ? 'text-red-700' : 'text-slate-600'}`}>截止时间：{formatV2TaskDueAt(task.due_at)}</p>{overdue ? <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-bold text-red-800">已逾期 · 任务尚未提交</p> : null}{task.status === 'rejected' ? <FeedbackBanner className="mt-2" title="退回整改" tone="danger">{task.review_note?.trim() || '请打开任务查看需要整改的项目。'}</FeedbackBanner> : null}</Link>;
    })}</div> : null}
  </PageShell>;
}
