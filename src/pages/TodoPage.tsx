import { CheckCircle2, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import { PageShell } from '../components/layout/PageShell';
import { ActionFeedbackDialog } from '../components/feedback/ActionFeedbackDialog';
import { ConfirmDialog, IconButton } from '../components/ui/Actions';
import { EmptyState, FeedbackBanner, SkeletonCard, StatusBadge } from '../components/ui/Feedback';
import { SectionCard, SectionHeader } from '../components/ui/Surface';
import { useAuth } from '../features/auth/AuthContext';
import { formatV2TaskDueAt, getV2TaskDisplayStatus, isV2TaskOverdue, v2TaskStatusClass, v2TaskStatusLabel } from '../features/v2-tasks/taskPresentation';
import { useTaskDeadlineClock } from '../features/v2-tasks/useTaskDeadlineClock';
import { TaskSubmissionTimeline } from '../features/v2-tasks/TaskSubmissionTimeline';
import { reviewV2TasksBatch, type BatchTaskDecision } from '../features/v2-tasks/batchReview';
import { fetchWithCache, getCachedQuery, getCachedQueryAge, invalidateQueryCache, setCachedQuery, todoSummaryCacheKey } from '../lib/queryCache';
import { supabase } from '../lib/supabase';
import { isV2TaskExecutionTodoForProfile, loadV2TaskRecipients, loadV2TaskTimeline, loadV2Tasks, type V2TaskListRow, type V2TaskTimelineEvent } from '../services/v2-tasks.service';
import { loadNotices, type NoticeListItem } from '../services/v2-content.service';
import { completeAdminManagerPenaltyTodo, completeAdminPayrollConfirmationTodo, completeAttendanceCorrectionTodo, loadAdminManagerPenaltyTodos, loadAdminPayrollConfirmationTodos, loadMyAttendanceCorrectionTodos, loadMyPayrollPayslipTodos, loadTodoSummary } from '../services/todo.service';
import { loadAllOvertimeRequests, loadManagerOvertimeRequests, loadOvertimeProfiles, reviewOvertimeRequest } from '../services/payroll.service';
import type { Database } from '../types/database';
import {
  feedbackProductText,
  handleProductFeedbackAction,
  handleProductFeedbackBatchActions,
  loadProductCreationRequests,
  loadProductFeedbackRecords,
  reviewProductCreationRequest,
  type ProductCreationReviewDraft,
  type ProductCreationRequestRecord,
  type ProductFeedbackRecord,
} from '../features/admin/adminProductsService';
import { PRODUCT_CATEGORIES, productCategoryLabel } from '../features/products/productCategories';
import { loadPendingArrivalCorrections, type ArrivalCorrectionListItem } from '../services/arrivals.service';
import {
  adminReviewInTransitItem,
  listStoreInTransitItems,
  loadPendingOrderTasksForAdmin,
  resolveOverdueInTransitItem,
  type PendingOrderTaskTodo,
  type ProcurementInTransitItem,
} from '../services/procurement.service';
import type { AiProductCreationReviewDraft } from '../features/ai-review/aiReviewDrafts';

const productCreationPatch = (value: unknown): Partial<ProductCreationReviewDraft> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const row = value as Record<string, unknown>;
  const result: Partial<ProductCreationReviewDraft> = {};
  if (typeof row.name === 'string') result.name = row.name;
  if (typeof row.spec === 'string') result.spec = row.spec;
  if (typeof row.count_unit === 'string') result.count_unit = row.count_unit;
  if (typeof row.category_code === 'string' && PRODUCT_CATEGORIES.some((category) => category.code === row.category_code)) {
    result.category_code = row.category_code as ProductCreationReviewDraft['category_code'];
  }
  return result;
};

interface TodoPageSnapshot {
  adminInTransitAlerts?: ProcurementInTransitItem[];
  arrivalCorrections: ArrivalCorrectionListItem[];
  corrections: Database['public']['Tables']['attendance_missing_punch_todos']['Row'][];
  feedback: ProductFeedbackRecord[];
  feedbackCount: number;
  managerPenalties: Database['public']['Tables']['notifications']['Row'][];
  notices: NoticeListItem[];
  overdueInTransit?: ProcurementInTransitItem[];
  overtime: Database['public']['Tables']['payroll_overtime_requests']['Row'][];
  overtimeNames: Record<string, string>;
  overtimeTerms: Record<string, string>;
  payrollConfirmations: Database['public']['Tables']['notifications']['Row'][];
  payslips: Database['public']['Tables']['payroll_payslips']['Row'][];
  pendingOrderTasks?: PendingOrderTaskTodo[];
  productCreationRequests: ProductCreationRequestRecord[];
  taskSubmitterNames: Record<string, string>;
  taskTimeline: V2TaskTimelineEvent[];
  tasks: V2TaskListRow[];
}

const TODO_PAGE_STALE_MS = 20_000;

export function TodoPage() {
  const auth = useAuth(); const isAdmin = auth.profile?.role === 'admin'; const isManager = auth.profile?.role === 'manager';
  const location = useLocation(); const navigate = useNavigate();
  const deadlineNow = useTaskDeadlineClock();
  const storeIds = auth.availableStores.map((store) => store.id);
  const todoPageKey = auth.profile?.id
    ? `todo-page:${auth.profile.id}:${isAdmin ? 'admin' : isManager ? 'manager' : 'staff'}:${auth.store?.id ?? 'none'}`
    : '';
  const summaryKey = auth.profile?.id
    ? todoSummaryCacheKey({ isAdmin, isManager, profileId: auth.profile.id, storeId: auth.store?.id, storeIds })
    : '';
  const cachedSnapshot = todoPageKey ? getCachedQuery<TodoPageSnapshot>(todoPageKey) : undefined;

  const [tasks, setTasks] = useState<V2TaskListRow[]>(() => cachedSnapshot?.tasks ?? []);
  const [feedbackCount, setFeedbackCount] = useState(() => cachedSnapshot?.feedbackCount ?? 0);
  const [feedback, setFeedback] = useState<ProductFeedbackRecord[]>(() => cachedSnapshot?.feedback ?? []);
  const [notices, setNotices] = useState<NoticeListItem[]>(() => cachedSnapshot?.notices ?? []);
  const [overtime, setOvertime] = useState<Database['public']['Tables']['payroll_overtime_requests']['Row'][]>(() => cachedSnapshot?.overtime ?? []);
  const [overtimeNames, setOvertimeNames] = useState<Record<string, string>>(() => cachedSnapshot?.overtimeNames ?? {});
  const [overtimeTerms, setOvertimeTerms] = useState<Record<string, string>>(() => cachedSnapshot?.overtimeTerms ?? {});
  const [message, setMessage] = useState<string | null>(null);
  const [corrections, setCorrections] = useState<Database['public']['Tables']['attendance_missing_punch_todos']['Row'][]>(() => cachedSnapshot?.corrections ?? []);
  const [payslips, setPayslips] = useState<Database['public']['Tables']['payroll_payslips']['Row'][]>(() => cachedSnapshot?.payslips ?? []);
  const [payrollConfirmations, setPayrollConfirmations] = useState<Database['public']['Tables']['notifications']['Row'][]>(() => cachedSnapshot?.payrollConfirmations ?? []);
  const [managerPenalties, setManagerPenalties] = useState<Database['public']['Tables']['notifications']['Row'][]>(() => cachedSnapshot?.managerPenalties ?? []);
  const [completionMessage, setCompletionMessage] = useState('');
  const [feedbackBatchAction, setFeedbackBatchAction] = useState<'acknowledge' | 'confirm_delete' | null>(null);
  const [feedbackBatchBusy, setFeedbackBatchBusy] = useState(false);
  const [lifecycleReview, setLifecycleReview] = useState<{ action: 'confirm_archive' | 'confirm_delete' | 'ignore'; item: ProductFeedbackRecord } | null>(null);
  const [lifecycleReviewBusy, setLifecycleReviewBusy] = useState(false);
  const [productCreationRequests, setProductCreationRequests] = useState<ProductCreationRequestRecord[]>(() => cachedSnapshot?.productCreationRequests ?? []);
  const [arrivalCorrections, setArrivalCorrections] = useState<ArrivalCorrectionListItem[]>(() => cachedSnapshot?.arrivalCorrections ?? []);
  const [pendingOrderTasks, setPendingOrderTasks] = useState<PendingOrderTaskTodo[]>(() => cachedSnapshot?.pendingOrderTasks ?? []);
  const [overdueInTransit, setOverdueInTransit] = useState<ProcurementInTransitItem[]>(() => cachedSnapshot?.overdueInTransit ?? []);
  const [adminInTransitAlerts, setAdminInTransitAlerts] = useState<ProcurementInTransitItem[]>(() => cachedSnapshot?.adminInTransitAlerts ?? []);
  const [inTransitActionItem, setInTransitActionItem] = useState<{ action: 'delay' | 'request_cancel' | 'confirm_missed_arrival'; item: ProcurementInTransitItem; note: string } | null>(null);
  const [inTransitBusyId, setInTransitBusyId] = useState<string | null>(null);
  const [taskSubmitterNames, setTaskSubmitterNames] = useState<Record<string, string>>(() => cachedSnapshot?.taskSubmitterNames ?? {});
  const [taskTimeline, setTaskTimeline] = useState<V2TaskTimelineEvent[]>(() => cachedSnapshot?.taskTimeline ?? []);
  const [taskBatchMode, setTaskBatchMode] = useState(false);
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [taskBatchAction, setTaskBatchAction] = useState<BatchTaskDecision | null>(null);
  const [taskBatchNote, setTaskBatchNote] = useState('');
  const [taskBatchBusy, setTaskBatchBusy] = useState(false);
  const taskBatchInFlight = useRef(false);
  const overtimeInFlight = useRef(new Set<string>());
  const [overtimeBusyIds, setOvertimeBusyIds] = useState<string[]>([]);
  const loadSequence = useRef(0);
  const [todoDataLoaded, setTodoDataLoaded] = useState(() => Boolean(cachedSnapshot));
  const [refreshing, setRefreshing] = useState(false);
  const [creationReview, setCreationReview] = useState<{ aiSuggestionId?: string; approve: boolean; draft: ProductCreationReviewDraft; id: string; note: string } | null>(null);

  const load = useCallback(async (force = false) => {
    if (!supabase) return;
    const sequence = ++loadSequence.current;
    if (force) {
      setRefreshing(true);
      invalidateQueryCache('todo-page:');
      invalidateQueryCache('todo-summary:');
    } else if (todoPageKey) {
      const freshAge = getCachedQueryAge(todoPageKey);
      const cached = freshAge !== null && freshAge < TODO_PAGE_STALE_MS ? getCachedQuery<TodoPageSnapshot>(todoPageKey) : undefined;
      if (cached) {
        setTasks(cached.tasks);
        setSelectedTaskIds((current) => current.filter((id) => cached.tasks.some((task) => task.id === id)));
        setFeedbackCount(cached.feedbackCount);
        setFeedback(cached.feedback);
        setNotices(cached.notices);
        setOvertime(cached.overtime);
        setOvertimeNames(cached.overtimeNames);
        setOvertimeTerms(cached.overtimeTerms);
        setCorrections(cached.corrections);
        setPayslips(cached.payslips);
        setMessage(null);
        setProductCreationRequests(cached.productCreationRequests);
        setTaskSubmitterNames(cached.taskSubmitterNames);
        setTaskTimeline(cached.taskTimeline);
        setArrivalCorrections(cached.arrivalCorrections);
        setPendingOrderTasks(cached.pendingOrderTasks ?? []);
        setOverdueInTransit(cached.overdueInTransit ?? []);
        setAdminInTransitAlerts(cached.adminInTransitAlerts ?? []);
        setPayrollConfirmations(cached.payrollConfirmations);
        setManagerPenalties(cached.managerPenalties);
        setTodoDataLoaded(true);
        return;
      }
    }
    try {
      const currentStoreIds = auth.availableStores.map((store) => store.id);
      const [nextTasks, summary, nextNotices, nextFeedback, nextOvertime, nextCorrections, nextPayslips, nextCreationRequests, nextTaskRecipients, nextTaskTimeline, nextArrivalCorrections, nextPayrollConfirmations, nextManagerPenalties, nextPendingOrders, nextInTransitResult] = await Promise.all([
        loadV2Tasks(supabase, isAdmin || isManager ? undefined : auth.store?.id),
        summaryKey
          ? fetchWithCache(
              summaryKey,
              () => loadTodoSummary(supabase!, { isAdmin, isManager, profileId: auth.profile?.id ?? '', storeId: auth.store?.id, storeIds: currentStoreIds }),
              { force, staleTimeMs: TODO_PAGE_STALE_MS },
            )
          : loadTodoSummary(supabase, { isAdmin, isManager, profileId: auth.profile?.id ?? '', storeId: auth.store?.id, storeIds: currentStoreIds }),
        isAdmin ? Promise.resolve([] as NoticeListItem[]) : loadNotices(supabase),
        isAdmin ? loadProductFeedbackRecords() : Promise.resolve([] as ProductFeedbackRecord[]),
        isAdmin ? loadAllOvertimeRequests(supabase) : isManager ? loadManagerOvertimeRequests(supabase, currentStoreIds) : Promise.resolve([]),
        !isAdmin && auth.profile?.id ? loadMyAttendanceCorrectionTodos(supabase, auth.profile.id) : Promise.resolve([]),
        !isAdmin && auth.profile?.id ? loadMyPayrollPayslipTodos(supabase, auth.profile.id, isManager) : Promise.resolve([]),
        isAdmin || isManager ? loadProductCreationRequests(isManager ? currentStoreIds : undefined) : Promise.resolve([]),
        isAdmin || isManager ? loadV2TaskRecipients(supabase) : Promise.resolve([]),
        isAdmin || isManager ? loadV2TaskTimeline(supabase) : Promise.resolve([]),
        isAdmin || isManager ? loadPendingArrivalCorrections(supabase) : Promise.resolve([] as ArrivalCorrectionListItem[]),
        isAdmin && auth.profile?.id ? loadAdminPayrollConfirmationTodos(supabase, auth.profile.id) : Promise.resolve([]),
        isAdmin ? loadAdminManagerPenaltyTodos(supabase) : Promise.resolve([]),
        isAdmin ? loadPendingOrderTasksForAdmin(supabase).catch(() => [] as PendingOrderTaskTodo[]) : Promise.resolve([] as PendingOrderTaskTodo[]),
        listStoreInTransitItems(supabase, { includeResolved: false, storeId: isAdmin ? null : (auth.store?.id ?? null) })
          .then((res) => res.items)
          .catch(() => [] as ProcurementInTransitItem[]),
      ]);
      const overtimeProfiles = await loadOvertimeProfiles(supabase, nextOvertime.map((item) => item.profile_id));
      if (sequence !== loadSequence.current) return;
      const profileMap = Object.fromEntries(overtimeProfiles.map((profile) => [profile.id, profile]));
      const approvableOvertime = nextOvertime.filter((item) => item.status === 'pending' && item.profile_id !== auth.profile?.id && (isAdmin ? profileMap[item.profile_id]?.role === 'manager' : isManager ? profileMap[item.profile_id]?.role === 'staff' : false));
      const pendingTasks = nextTasks.filter((task) => {
        if (isAdmin) return ['submitted', 'resubmitted'].includes(task.status);
        if (isManager && ['submitted', 'resubmitted'].includes(task.status)) {
          return task.manager_review_enabled && task.submitted_by_role === 'staff';
        }
        return isV2TaskExecutionTodoForProfile(task, auth.profile?.id ?? '');
      });
      const snapshot: TodoPageSnapshot = {
        adminInTransitAlerts: isAdmin ? nextInTransitResult.filter((it) => it.status === 'cancel_requested' || it.escalated_to_admin) : [],
        arrivalCorrections: nextArrivalCorrections,
        corrections: nextCorrections,
        feedback: nextFeedback.filter((item) => item.feedback.status === 'open'),
        feedbackCount: summary.productFeedback,
        managerPenalties: nextManagerPenalties,
        notices: nextNotices.filter((notice) => notice.requires_acknowledgment && notice.recipients.some((recipient) => recipient.profileId === auth.profile?.id && !recipient.acknowledgedAt)),
        overdueInTransit: !isAdmin ? nextInTransitResult.filter((it) => it.status === 'overdue_pending') : [],
        overtime: approvableOvertime,
        overtimeNames: Object.fromEntries(overtimeProfiles.map((profile) => [profile.id, profile.display_name])),
        overtimeTerms: Object.fromEntries(overtimeProfiles.map((profile) => [profile.id, profile.employment_type === 'part_time' ? '兼职工时' : '自主延时工作登记'])),
        payrollConfirmations: nextPayrollConfirmations,
        payslips: nextPayslips,
        pendingOrderTasks: nextPendingOrders,
        productCreationRequests: nextCreationRequests,
        taskSubmitterNames: Object.fromEntries(nextTaskRecipients.map((profile) => [profile.id, profile.display_name])),
        taskTimeline: nextTaskTimeline,
        tasks: pendingTasks,
      };
      if (todoPageKey) setCachedQuery(todoPageKey, snapshot);
      setTasks(snapshot.tasks);
      setSelectedTaskIds((current) => current.filter((id) => snapshot.tasks.some((task) => task.id === id)));
      setFeedbackCount(snapshot.feedbackCount);
      setFeedback(snapshot.feedback);
      setNotices(snapshot.notices);
      setOvertime(snapshot.overtime);
      setOvertimeNames(snapshot.overtimeNames);
      setOvertimeTerms(snapshot.overtimeTerms);
      setCorrections(snapshot.corrections);
      setPayslips(snapshot.payslips);
      setMessage(null);
      setProductCreationRequests(snapshot.productCreationRequests);
      setTaskSubmitterNames(snapshot.taskSubmitterNames);
      setTaskTimeline(snapshot.taskTimeline);
      setArrivalCorrections(snapshot.arrivalCorrections);
      setPendingOrderTasks(snapshot.pendingOrderTasks ?? []);
      setOverdueInTransit(snapshot.overdueInTransit ?? []);
      setAdminInTransitAlerts(snapshot.adminInTransitAlerts ?? []);
      setPayrollConfirmations(snapshot.payrollConfirmations);
      setManagerPenalties(snapshot.managerPenalties);
      setTodoDataLoaded(true);
    } catch (error) {
      if (sequence === loadSequence.current) setMessage(error instanceof Error ? error.message : '加载待办失败。');
    } finally {
      if (sequence === loadSequence.current) setRefreshing(false);
    }
  }, [auth.availableStores, auth.profile?.id, auth.store?.id, isAdmin, isManager, summaryKey, todoPageKey]);
  useEffect(() => { void load(false); return () => { loadSequence.current += 1; }; }, [load]);
  useEffect(() => {
    const routeState = location.state as { aiProductCreationReview?: AiProductCreationReviewDraft } | null;
    const aiDraft = isAdmin ? routeState?.aiProductCreationReview : null;
    if (!aiDraft || !todoDataLoaded) return;
    const record = productCreationRequests.find(({ request }) => request.id === aiDraft.requestId && request.store_id === aiDraft.storeId);
    if (!record) {
      setMessage('AI 对应的新增货品申请已处理或不在当前管理员范围内。');
      navigate(location.pathname, { replace: true, state: null });
      return;
    }
    setCreationReview({
      aiSuggestionId: aiDraft.suggestionId,
      approve: true,
      draft: {
        category_code: record.request.category_code,
        count_unit: record.request.count_unit,
        name: record.request.name,
        spec: record.request.spec,
        ...productCreationPatch(aiDraft.draftPatch),
      },
      id: record.request.id,
      note: '',
    });
    navigate(location.pathname, { replace: true, state: null });
  }, [isAdmin, location.pathname, location.state, navigate, productCreationRequests, todoDataLoaded]);
  const completeCorrection = async (id: string) => {
    if (!supabase) return;
    try {
      await completeAttendanceCorrectionTodo(supabase, id);
      setCorrections((current) => current.filter((item) => item.id !== id));
      setCompletionMessage('补卡提醒已完成。此待办仅用于提醒，不需要管理员审批。');
      window.dispatchEvent(new Event('storehub:todos-changed'));
    } catch (error) { setMessage(error instanceof Error ? error.message : '补卡提醒暂时无法完成。'); }
  };
  const completePayrollConfirmation = async (id: string) => {
    if (!supabase) return;
    try {
      await completeAdminPayrollConfirmationTodo(supabase, id);
      setPayrollConfirmations((current) => current.filter((item) => item.id !== id));
      setCompletionMessage('员工工资单确认提醒已标记为已读。');
      window.dispatchEvent(new Event('storehub:todos-changed'));
    } catch (error) { setMessage(error instanceof Error ? error.message : '工资单确认提醒暂时无法完成。'); }
  };
  const completeManagerPenalty = async (id: string) => {
    if (!supabase) return;
    try {
      await completeAdminManagerPenaltyTodo(supabase, id);
      setManagerPenalties((current) => current.filter((item) => item.id !== id));
      setCompletionMessage('店长罚单提醒已标记为已读。');
      window.dispatchEvent(new Event('storehub:todos-changed'));
      window.dispatchEvent(new Event('storehub:notifications-changed'));
    } catch (error) { setMessage(error instanceof Error ? error.message : '店长罚单提醒暂时无法完成。'); }
  };
  const productCorrections = feedback.filter((item) => item.feedback.feedback_type === 'incorrect');
  const productDeletions = feedback.filter((item) => item.feedback.feedback_type === 'discontinued');
  const productArchives = feedback.filter((item) => item.feedback.feedback_type === 'archived');
  const newProductRequests = feedback.filter((item) => item.feedback.feedback_type === 'new');
  const productReadRequests = [...newProductRequests, ...productCorrections];
  const productLifecycleRequests = [...productDeletions, ...productArchives];
  const runFeedbackBatch = async () => {
    if (!feedbackBatchAction) return;
    const targets = feedbackBatchAction === 'acknowledge'
      ? [
          ...newProductRequests.map((item) => ({ action: 'resolve' as const, id: item.feedback.id })),
          ...productCorrections.map((item) => ({ action: 'acknowledge' as const, id: item.feedback.id })),
        ]
      : productDeletions.map((item) => ({ action: 'confirm_delete' as const, id: item.feedback.id }));
    setFeedbackBatchBusy(true);
    try {
      const result = await handleProductFeedbackBatchActions(targets);
      const failureMessage = result.failed.length
        ? `已处理 ${result.succeeded}/${result.total} 条，另有 ${result.failed.length} 条处理失败，请打开货品申请逐项检查。`
        : null;
      const successMessage = feedbackBatchAction === 'acknowledge'
        ? `已将 ${result.succeeded} 条货品新增/修改申请全部标记为已读。`
        : `已同意 ${result.succeeded} 条货品删除申请。`;
      setFeedbackBatchAction(null);
      window.dispatchEvent(new Event('storehub:todos-changed'));
      await load(true);
      if (failureMessage) setMessage(failureMessage);
      else setCompletionMessage(successMessage);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '批量处理货品申请失败。');
    } finally {
      setFeedbackBatchBusy(false);
    }
  };
  const reviewLifecycleRequest = async () => {
    if (!lifecycleReview) return;
    setLifecycleReviewBusy(true);
    try {
      await handleProductFeedbackAction(lifecycleReview.item.feedback.id, lifecycleReview.action);
      const message = lifecycleReview.action === 'confirm_archive'
        ? `“${feedbackProductText(lifecycleReview.item.feedback)}”已归档，可在货品库恢复。`
        : lifecycleReview.action === 'confirm_delete'
          ? `“${feedbackProductText(lifecycleReview.item.feedback)}”已删除。`
          : `“${feedbackProductText(lifecycleReview.item.feedback)}”的申请已拒绝。`;
      setLifecycleReview(null);
      window.dispatchEvent(new Event('storehub:todos-changed'));
      await load(true);
      setCompletionMessage(message);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '处理货品申请失败。');
    } finally {
      setLifecycleReviewBusy(false);
    }
  };
  const reviewCreationRequest = async () => {
    if (!creationReview) return;
    if (creationReview.approve && (!creationReview.draft.name.trim() || !creationReview.draft.spec.trim() || !creationReview.draft.count_unit.trim())) {
      setMessage('同意新增前，请填写完整的货品名称、规格和单位。');
      return;
    }
    try {
      await reviewProductCreationRequest(creationReview.id, creationReview.approve, creationReview.draft, creationReview.note);
      setCreationReview(null);
      setCompletionMessage(creationReview.approve ? '新增货品申请已通过，货品已加入货品库。' : '新增货品申请已拒绝。');
      window.dispatchEvent(new Event('storehub:todos-changed'));
      await load(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '处理新增货品申请失败。');
    }
  };
  const runTaskBatch = async () => {
    if (!supabase || !isAdmin || !taskBatchAction || taskBatchInFlight.current) return;
    const targets = tasks.filter((task) => selectedTaskIds.includes(task.id)).map(({ id, name }) => ({ id, name }));
    if (targets.length === 0) { setTaskBatchAction(null); return; }
    if (taskBatchAction === 'rejected' && !taskBatchNote.trim()) {
      setMessage('批量拒绝时请填写整改原因。');
      return;
    }
    taskBatchInFlight.current = true;
    setTaskBatchBusy(true);
    try {
      const result = await reviewV2TasksBatch(supabase, targets, taskBatchAction, taskBatchNote);
      loadSequence.current += 1;
      const completedIds = new Set(result.succeeded.map((item) => item.id));
      setTasks((current) => current.filter((item) => !completedIds.has(item.id)));
      setSelectedTaskIds(result.failed.map((item) => item.id));
      setTaskBatchMode(result.failed.length > 0);
      setTaskBatchAction(null);
      setTaskBatchNote('');
      window.dispatchEvent(new Event('storehub:todos-changed'));
      if (result.failed.length) {
        setMessage(`已处理 ${result.succeeded.length}/${targets.length} 项；${result.failed.map((item) => `${item.name}：${item.reason}`).join('；')}`);
      } else {
        setCompletionMessage(`已${taskBatchAction === 'approved' ? '通过' : '拒绝'}所选 ${result.succeeded.length} 项任务。`);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '批量审核失败。');
    } finally {
      taskBatchInFlight.current = false;
      setTaskBatchBusy(false);
    }
  };
  const approveOvertime = async (id: string) => {
    if (!supabase || !(isAdmin || isManager) || overtimeInFlight.current.has(id)) return;
    overtimeInFlight.current.add(id);
    setOvertimeBusyIds((current) => [...current, id]);
    try {
      await reviewOvertimeRequest(supabase, id, 'approved', '');
      loadSequence.current += 1;
      invalidateQueryCache('todo-page:');
      invalidateQueryCache('todo-summary:');
      setOvertime((current) => current.filter((item) => item.id !== id));
      window.dispatchEvent(new Event('storehub:todos-changed'));
      window.dispatchEvent(new Event('storehub:notifications-changed'));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '审批未完成，请稍后重试。');
    } finally {
      overtimeInFlight.current.delete(id);
      setOvertimeBusyIds((current) => current.filter((item) => item !== id));
    }
  };
  const submitInTransitResolution = async () => {
    if (!supabase || !inTransitActionItem || inTransitBusyId) return;
    if ((inTransitActionItem.action === 'delay' || inTransitActionItem.action === 'request_cancel') && !inTransitActionItem.note.trim()) {
      setMessage('请先填写简短情况说明。');
      return;
    }
    setInTransitBusyId(inTransitActionItem.item.id);
    try {
      const res = await resolveOverdueInTransitItem(supabase, {
        action: inTransitActionItem.action,
        itemId: inTransitActionItem.item.id,
        note: inTransitActionItem.note.trim() || null,
      });
      setInTransitActionItem(null);
      setCompletionMessage(
        inTransitActionItem.action === 'delay'
          ? (res.escalated ? '已记录说明并转交管理员复核处理。' : '已申报物流延迟并顺延最晚到货期限。')
          : inTransitActionItem.action === 'request_cancel'
            ? '已提交缺货/退订说明，等待管理员确认关闭。'
            : '已登记情况并关闭该条核查提醒。',
      );
      window.dispatchEvent(new Event('storehub:todos-changed'));
      await load(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '提交处置失败，请重试。');
    } finally {
      setInTransitBusyId(null);
    }
  };

  const handleAdminInTransitDecision = async (item: ProcurementInTransitItem, action: 'approve_cancel' | 'reject_cancel') => {
    if (!supabase || inTransitBusyId) return;
    setInTransitBusyId(item.id);
    try {
      await adminReviewInTransitItem(supabase, { action, itemId: item.id });
      setCompletionMessage(action === 'approve_cancel' ? `已确认关闭「${item.product_name_snapshot}」。` : `已驳回关闭申请，「${item.product_name_snapshot}」继续核查。`);
      window.dispatchEvent(new Event('storehub:todos-changed'));
      await load(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '处理在途申请失败。');
    } finally {
      setInTransitBusyId(null);
    }
  };

  const todoQuickChips = [
    pendingOrderTasks.length > 0 ? { count: pendingOrderTasks.length, href: '#todo-orders', label: '订货确认', tone: 'brand' as const } : null,
    overdueInTransit.length > 0 ? { count: overdueInTransit.length, href: '#todo-in-transit-overdue', label: '在途超期', tone: 'danger' as const } : null,
    adminInTransitAlerts.length > 0 ? { count: adminInTransitAlerts.length, href: '#todo-in-transit-admin', label: '在途关闭审', tone: 'warning' as const } : null,
    notices.length > 0 ? { count: notices.length, href: '#todo-notices', label: '公告确认', tone: 'brand' as const } : null,
    productReadRequests.length + productLifecycleRequests.length > 0 ? { count: productReadRequests.length + productLifecycleRequests.length, href: '#todo-feedback', label: '货品变更', tone: 'warning' as const } : null,
    productCreationRequests.length > 0 ? { count: productCreationRequests.length, href: '#todo-creations', label: '新品申请', tone: 'warning' as const } : null,
    arrivalCorrections.length > 0 ? { count: arrivalCorrections.length, href: '#todo-arrivals', label: '到货更正', tone: 'warning' as const } : null,
    payrollConfirmations.length > 0 ? { count: payrollConfirmations.length, href: '#todo-payroll-confirm', label: '工资确认', tone: 'brand' as const } : null,
    managerPenalties.length > 0 ? { count: managerPenalties.length, href: '#todo-penalties', label: '罚单待阅', tone: 'danger' as const } : null,
    overtime.length > 0 ? { count: overtime.length, href: '#todo-overtime', label: '工时审批', tone: 'warning' as const } : null,
    corrections.length > 0 ? { count: corrections.length, href: '#todo-corrections', label: '补卡待办', tone: 'danger' as const } : null,
    payslips.length > 0 ? { count: payslips.length, href: '#todo-payslips', label: '工资单', tone: 'brand' as const } : null,
    tasks.length > 0 ? { count: tasks.length, href: '#todo-tasks', label: isAdmin ? '任务审核' : '任务处理', tone: 'danger' as const } : null,
  ].filter((item): item is NonNullable<typeof item> => Boolean(item));
  const totalVisibleTodos = todoQuickChips.reduce((sum, item) => sum + item.count, 0);
  return <PageShell eyebrow="门店运营系统" title="待办" contentGapClassName="gap-3.5">
    <SectionCard>
      <SectionHeader
        action={<IconButton aria-label="刷新待办" disabled={refreshing} onClick={() => void load(true)}><RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin text-brand-600' : ''}`} /></IconButton>}
        description={totalVisibleTodos > 0 ? `当前共 ${totalVisibleTodos} 项待处理事项，点击下方标签可快速定位。` : '这里只显示需要实际处理的事项，普通历史通知不会计入。'}
        title="需要处理"
      />
      {todoQuickChips.length > 1 ? (
        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-100 pt-3">
          {todoQuickChips.map((chip) => (
            <a
              className={`ui-interactive inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${
                chip.tone === 'danger'
                  ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100/70'
                  : chip.tone === 'warning'
                    ? 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100/70'
                    : 'border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100/70'
              }`}
              href={chip.href}
              key={chip.href}
            >
              <span>{chip.label}</span>
              <span className="rounded-full bg-white/90 px-1.5 py-0.5 text-[11px] tabular-nums leading-none text-slate-900">{chip.count}</span>
            </a>
          ))}
        </div>
      ) : null}
    </SectionCard>
    {message ? <FeedbackBanner tone="danger">{message}</FeedbackBanner> : null}
    {!todoDataLoaded ? <div className="space-y-2.5" role="status" aria-label="正在加载待办"><SkeletonCard lines={3} /><SkeletonCard lines={3} /></div> : null}
    {pendingOrderTasks.length > 0 ? <section className="space-y-2 scroll-mt-4" id="todo-orders">
      <h2 className="text-sm font-bold text-slate-700">订货申请待确认采购</h2>
      {pendingOrderTasks.map((order) => (
        <Link className="ui-card ui-interactive block border-l-4 border-brand-200 border-l-brand-600 p-4" key={order.id} to={`/app/history/${order.id}`}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <b className="block truncate text-slate-900">{order.storeName} · 订货申请（{order.itemCount} 项）</b>
              <p className="mt-1 text-xs text-slate-500">申请人：{order.submitterName} · {formatV2TaskDueAt(order.submittedAt)}</p>
              <p className="mt-1 text-xs text-brand-700">点开勾选已订货品转入在途，并一键复制 ✓/✗ 群公示内容</p>
            </div>
            <StatusBadge tone="warning">待确认</StatusBadge>
          </div>
        </Link>
      ))}
    </section> : null}
    {overdueInTransit.length > 0 ? <section className="space-y-2 scroll-mt-4" id="todo-in-transit-overdue">
      <h2 className="text-sm font-bold text-slate-700">在途货品超期未登记核查</h2>
      <article className="ui-card border-l-4 border-red-200 border-l-red-500 p-3.5">
        <p className="text-xs leading-5 text-slate-600">以下已订货品已超过预计最晚到货日期且尚未查到到货登记，请逐项核实并处理：</p>
        <div className="mt-2.5 space-y-2.5">
          {overdueInTransit.map((item) => (
            <div className="rounded-xl border border-red-100 bg-red-50/40 p-3" key={item.id}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <b className="block truncate text-sm text-slate-900">{item.product_name_snapshot}</b>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    下单：{formatV2TaskDueAt(item.ordered_at)} · 期限：{formatV2TaskDueAt(item.deadline_at)}
                  </p>
                </div>
                <StatusBadge tone="danger">超期未登</StatusBadge>
              </div>
              <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                <Link
                  className="inline-flex min-h-9 items-center justify-center rounded-lg bg-brand-600 px-2 text-center text-xs font-bold text-white"
                  to={`/app/arrivals?inTransitId=${encodeURIComponent(item.id)}`}
                >
                  去补录到货
                </Link>
                <button
                  className="min-h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs font-bold text-slate-700"
                  disabled={inTransitBusyId === item.id}
                  onClick={() => setInTransitActionItem({ action: 'delay', item, note: '' })}
                  type="button"
                >
                  未到/延迟
                </button>
                <button
                  className="min-h-9 rounded-lg border border-amber-200 bg-amber-50 px-2 text-xs font-bold text-amber-900"
                  disabled={inTransitBusyId === item.id}
                  onClick={() => setInTransitActionItem({ action: 'request_cancel', item, note: '' })}
                  type="button"
                >
                  缺货/退订
                </button>
              </div>
              <button
                className="mt-1.5 text-[11px] font-medium text-slate-500 underline"
                disabled={inTransitBusyId === item.id}
                onClick={() => setInTransitActionItem({ action: 'confirm_missed_arrival', item, note: '' })}
                type="button"
              >
                实际已到货且已使用完毕（无法补录照片）
              </button>
            </div>
          ))}
        </div>
      </article>
    </section> : null}
    {adminInTransitAlerts.length > 0 ? <section className="space-y-2 scroll-mt-4" id="todo-in-transit-admin">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-700">在途货品待确认关闭 / 异常升级</h2>
        <Link className="text-xs font-bold text-brand-700" to="/app/admin/arrivals/in-transit">进入在途监控</Link>
      </div>
      {adminInTransitAlerts.map((item) => (
        <article className="ui-card border-l-4 border-amber-200 border-l-amber-500 p-3.5" key={item.id}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <b className="block truncate text-sm text-slate-900">{item.store_name} · {item.product_name_snapshot}</b>
              <p className="mt-1 text-xs text-slate-600">{item.resolution_note || '员工申请关闭或多次顺延仍未核销'}</p>
            </div>
            <StatusBadge tone={item.status === 'cancel_requested' ? 'warning' : 'danger'}>
              {item.status === 'cancel_requested' ? '待确认关闭' : '多次超期'}
            </StatusBadge>
          </div>
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <button
              className="ui-button-primary min-h-9 text-xs"
              disabled={inTransitBusyId === item.id}
              onClick={() => void handleAdminInTransitDecision(item, 'approve_cancel')}
              type="button"
            >
              同意关闭
            </button>
            <button
              className="ui-button-secondary min-h-9 text-xs text-amber-900"
              disabled={inTransitBusyId === item.id}
              onClick={() => void handleAdminInTransitDecision(item, 'reject_cancel')}
              type="button"
            >
              驳回继续追查
            </button>
          </div>
        </article>
      ))}
    </section> : null}
    {notices.length > 0 ? <section className="space-y-2 scroll-mt-4" id="todo-notices"><h2 className="text-sm font-bold text-slate-700">待确认公告</h2>{notices.map((notice) => <Link className="ui-card ui-interactive block border-l-4 border-brand-200 border-l-brand-500 bg-brand-50/30 p-4" key={notice.id} to={`/app/notices/${notice.id}`}><div className="flex items-start justify-between gap-3"><div className="min-w-0"><b className="line-clamp-2 text-slate-900">{notice.title}</b><p className="mt-1 text-sm leading-5 text-slate-600">阅读公告后点击“确认已阅读”。</p></div><StatusBadge tone="success">待确认</StatusBadge></div></Link>)}</section> : null}
    {productReadRequests.length + productLifecycleRequests.length > 0 ? <section className="space-y-2 scroll-mt-4" id="todo-feedback">
      <h2 className="text-sm font-bold text-slate-700">货品新增、修改、归档与删除审核</h2>
      <article className="ui-card p-4">
        <div className="flex items-start justify-between gap-3"><div><b>待处理申请</b><p className="mt-1 text-xs text-slate-500">新增 {newProductRequests.length} 条 · 修改 {productCorrections.length} 条 · 归档 {productArchives.length} 条 · 删除 {productDeletions.length} 条</p></div><StatusBadge tone="warning">{productReadRequests.length + productLifecycleRequests.length} 条</StatusBadge></div>
        <div className="mt-3 max-h-72 space-y-2 overflow-y-auto">
          {[...productReadRequests, ...productLifecycleRequests].map((item) => {
            const lifecycleRequest = item.feedback.feedback_type === 'discontinued' || item.feedback.feedback_type === 'archived';
            return <article className="rounded-xl border border-slate-200/70 bg-slate-50/80 px-3 py-2.5 text-sm" key={item.feedback.id}>
              <Link className="block" to={`/app/history?view=feedback&feedback=${item.feedback.id}`}>
                <span className="flex items-center justify-between gap-2"><b className="min-w-0 truncate">{item.feedback.feedback_type === 'new' ? '新增' : item.feedback.feedback_type === 'incorrect' ? '修改' : item.feedback.feedback_type === 'archived' ? '归档' : '删除'} · {feedbackProductText(item.feedback)}</b><span className="shrink-0 text-xs text-brand-700">查看详情</span></span>
                <span className="mt-0.5 block text-xs text-slate-500">{item.storeName} · {item.creatorName}</span>
              </Link>
              {lifecycleRequest ? <div className="mt-2 grid grid-cols-3 gap-2"><button className="min-h-9 rounded-lg border border-slate-200 bg-white text-xs font-bold" disabled={lifecycleReviewBusy} onClick={() => setLifecycleReview({ action: 'ignore', item })} type="button">拒绝</button><button className="min-h-9 rounded-lg bg-amber-600 text-xs font-bold text-white" disabled={lifecycleReviewBusy} onClick={() => setLifecycleReview({ action: 'confirm_archive', item })} type="button">归档</button><button className="min-h-9 rounded-lg bg-red-700 text-xs font-bold text-white" disabled={lifecycleReviewBusy} onClick={() => setLifecycleReview({ action: 'confirm_delete', item })} type="button">删除</button></div> : null}
            </article>;
          })}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button className="ui-button-secondary px-2 text-sm" disabled={feedbackBatchBusy || productReadRequests.length === 0} onClick={() => setFeedbackBatchAction('acknowledge')} type="button">一键已读新增/修改</button>
          <button className="ui-button-primary px-2 text-sm" disabled={feedbackBatchBusy || productDeletions.length === 0} onClick={() => setFeedbackBatchAction('confirm_delete')} type="button">一键同意删除</button>
        </div>
      </article>
    </section> : null}
    {productCreationRequests.length > 0 ? <section className="space-y-2 scroll-mt-4" id="todo-creations">
      <h2 className="text-sm font-bold text-slate-700">到货/订货新增货品审核</h2>
      {productCreationRequests.map(({ creatorName, request, storeName }) => <article className="ui-card p-4" key={request.id}>
        <div className="flex items-start justify-between gap-3"><div className="min-w-0"><b className="block truncate">{request.name}</b><p className="mt-1 text-sm text-slate-600">{request.spec} · {request.count_unit} · {productCategoryLabel(request.category_code)}</p><p className="mt-1 text-xs text-slate-500">{storeName} · {creatorName}</p></div><StatusBadge tone="warning">待审核</StatusBadge></div>
        <div className="mt-3 grid grid-cols-2 gap-2"><button className="ui-button-secondary text-red-700" onClick={() => setCreationReview({ approve: false, draft: { category_code: request.category_code, count_unit: request.count_unit, name: request.name, spec: request.spec }, id: request.id, note: '' })} type="button">拒绝</button><button className="ui-button-primary" onClick={() => setCreationReview({ approve: true, draft: { category_code: request.category_code, count_unit: request.count_unit, name: request.name, spec: request.spec }, id: request.id, note: '' })} type="button">编辑并同意新增</button></div>
      </article>)}
    </section> : null}
    {arrivalCorrections.length > 0 ? <section className="space-y-2 scroll-mt-4" id="todo-arrivals">
      <h2 className="text-sm font-bold text-slate-700">到货信息更正审核</h2>
      {arrivalCorrections.map(({ report, request, requesterName }) => <Link className="ui-card ui-interactive block p-4" key={request.id} to={`/app/arrivals/corrections/${request.id}/review`}><div className="flex items-start justify-between gap-3"><div className="min-w-0"><b className="block truncate">{report.report_no}</b><p className="mt-1 line-clamp-2 text-sm text-slate-600">{report.generated_summary}</p><p className="mt-1 text-xs text-slate-500">{requesterName} · {request.requester_role === 'manager' ? '店长提交，需管理员审核' : '员工提交'}</p></div><StatusBadge tone="warning">更正待审核</StatusBadge></div><p className="mt-2 text-xs text-slate-400">申请时间：{formatV2TaskDueAt(request.created_at)}</p></Link>)}
    </section> : null}
    {payrollConfirmations.length > 0 ? <section className="space-y-2 scroll-mt-4" id="todo-payroll-confirm"><h2 className="text-sm font-bold text-slate-700">员工工资单确认提醒</h2>{payrollConfirmations.map((item) => <article className="ui-card border-l-4 border-emerald-200 border-l-emerald-500 bg-emerald-50/35 p-4" key={item.id}><div className="flex items-start justify-between gap-3"><div className="min-w-0"><b className="block truncate text-slate-900">{item.title}</b><p className="mt-1 text-sm leading-5 text-slate-600">{item.body}</p><p className="mt-1 text-xs text-slate-400">提醒时间：{formatV2TaskDueAt(item.created_at)}</p></div><StatusBadge tone="success">待阅读</StatusBadge></div><div className="mt-3 grid grid-cols-2 gap-2"><Link className="ui-button-secondary" to="/app/admin/payroll?tab=payslips">查看工资单</Link><button className="ui-button-primary" onClick={() => void completePayrollConfirmation(item.id)} type="button">我已阅读</button></div></article>)}</section> : null}
    {managerPenalties.length > 0 ? <section className="space-y-2 scroll-mt-4" id="todo-penalties"><h2 className="text-sm font-bold text-slate-700">店长罚单提醒</h2>{managerPenalties.map((item) => <article className="ui-card border-l-4 border-rose-200 border-l-rose-500 bg-rose-50/30 p-4" key={item.id}><div className="flex items-start justify-between gap-3"><div className="min-w-0"><b className="block truncate text-slate-900">{item.title}</b><p className="mt-1 text-sm leading-5 text-slate-600">{item.body}</p><p className="mt-1 text-xs text-slate-400">开单时间：{formatV2TaskDueAt(item.created_at)}</p></div><StatusBadge tone="danger">待阅读</StatusBadge></div><div className="mt-3 grid grid-cols-2 gap-2"><Link className="ui-button-secondary" to="/app/admin/payroll?tab=penalties">查看处罚记录</Link><button className="ui-button-primary" onClick={() => void completeManagerPenalty(item.id)} type="button">我已阅读</button></div></article>)}</section> : null}
    {overtime.length > 0 ? <section className="space-y-2 scroll-mt-4" id="todo-overtime"><h2 className="text-sm font-bold text-slate-700">工时审批</h2>{overtime.map((item) => <article className="ui-card overflow-hidden" key={item.id}><Link className="ui-interactive block p-4" to={`${isAdmin ? '/app/admin/payroll?tab=overtime' : '/app/overtime?tab=submit'}&request=${item.id}&month=${item.overtime_date.slice(0, 7)}`}><div className="flex items-start justify-between gap-3"><b>{overtimeNames[item.profile_id] ?? '员工'} · {overtimeTerms[item.profile_id] ?? '自主延时工作登记'} · {item.overtime_date} · {item.hours} 小时</b><StatusBadge tone="warning">待审批</StatusBadge></div>{item.reason ? <p className="mt-2 text-sm text-slate-500">{item.reason}</p> : null}</Link><div className="px-4 pb-4"><button aria-label={`同意 ${overtimeNames[item.profile_id] ?? '员工'} ${item.overtime_date} 的工时登记`} className="ui-button-primary min-h-10 w-full" disabled={overtimeBusyIds.includes(item.id)} onClick={() => void approveOvertime(item.id)} type="button">{overtimeBusyIds.includes(item.id) ? '正在审批' : '同意'}</button></div></article>)}</section> : null}
    {corrections.length > 0 ? <section className="space-y-2 scroll-mt-4" id="todo-corrections"><h2 className="text-sm font-bold text-slate-700">补卡提醒</h2>{corrections.map((item) => { const overdue = new Date(item.due_at).getTime() <= deadlineNow; return <article className={`ui-card border-l-4 p-4 ${overdue ? 'border-l-red-500' : 'border-l-amber-400'}`} key={item.id}><div className="flex items-start justify-between gap-3"><div><b>{item.attendance_date} · {item.missing_punch === 'on' ? '缺上班卡' : item.missing_punch === 'off' ? '缺下班卡' : '上下班均缺卡'}</b><p className={`mt-1 text-xs font-semibold ${overdue ? 'text-red-700' : 'text-slate-600'}`}>截止时间：{formatV2TaskDueAt(item.due_at)} · 请在钉钉提交补卡</p>{overdue ? <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-bold text-red-800">已逾期 · 补卡提醒尚未完成</p> : null}{item.missing_punch === 'on' || item.missing_punch === 'both' ? <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-bold text-amber-900">请按实际到岗时间补上班卡，切勿虚假填报！</p> : null}</div><StatusBadge tone="danger">{overdue ? '已逾期' : '待补卡'}</StatusBadge></div><label className="mt-3 flex min-h-11 cursor-pointer items-center rounded-xl bg-emerald-50 px-3 text-sm font-bold text-emerald-900"><input className="mr-2 h-4 w-4" onChange={() => void completeCorrection(item.id)} type="checkbox" />我已提交补卡，完成提醒</label></article>; })}</section> : null}
    {payslips.length > 0 ? <section className="space-y-2 scroll-mt-4" id="todo-payslips"><h2 className="text-sm font-bold text-slate-700">工资单确认</h2>{payslips.map((item) => { const delegated = item.confirmation_target === 'manager'; const snapshot = item.estimate_snapshot && typeof item.estimate_snapshot === 'object' && !Array.isArray(item.estimate_snapshot) ? item.estimate_snapshot : {}; const employeeName = typeof snapshot.displayName === 'string' ? snapshot.displayName : '员工'; return <Link className="ui-card ui-interactive block border-l-4 border-brand-200 border-l-brand-500 p-4" key={item.id} to={delegated ? `/app/payroll-confirmations/${item.id}` : `/app/payroll?tab=payslips&payslip=${item.id}`}><div className="flex items-start justify-between gap-3"><div><b>{delegated ? `${employeeName} · ` : ''}{item.payroll_month.slice(0, 4)}年{Number(item.payroll_month.slice(5, 7))}月工资单</b><p className="mt-1 text-sm text-slate-500">{delegated ? '请先在线下与员工核对全部明细，再由店长确认薪资。' : '请核对工资明细并确认工资单内容。'}</p></div><StatusBadge tone="warning">{delegated ? '待店长确认' : '待确认'}</StatusBadge></div></Link>; })}</section> : null}
    {tasks.length > 0 ? <section className="space-y-2 scroll-mt-4" id="todo-tasks">
      <div className="flex items-center justify-between gap-3"><h2 className="text-sm font-bold text-slate-700">{isAdmin ? '任务审批' : '任务待办'}</h2>{isAdmin && !taskBatchMode ? <button className="rounded-lg px-2.5 py-1 text-sm font-bold text-brand-700 hover:bg-brand-50" onClick={() => setTaskBatchMode(true)} type="button">批量审批</button> : null}</div>
      {isAdmin && taskBatchMode ? <div className="ui-card space-y-3 border-brand-200 bg-brand-50/25 p-3.5">
        <div className="flex items-center justify-between gap-2 text-sm"><span className="font-semibold text-slate-700">已选 {selectedTaskIds.length}/{tasks.length} 项</span><div className="flex items-center gap-3"><button className="text-brand-700" disabled={taskBatchBusy} onClick={() => setSelectedTaskIds(selectedTaskIds.length === tasks.length ? [] : tasks.map((task) => task.id))} type="button">{selectedTaskIds.length === tasks.length ? '取消全选' : '全选待审批任务'}</button><button className="text-slate-500" disabled={taskBatchBusy} onClick={() => { setTaskBatchMode(false); setSelectedTaskIds([]); setTaskBatchAction(null); setTaskBatchNote(''); }} type="button">退出批量审批</button></div></div>
        <div className="grid grid-cols-2 gap-2"><button className="ui-button-secondary" disabled={taskBatchBusy || selectedTaskIds.length === 0} onClick={() => setTaskBatchAction('rejected')} type="button">批量拒绝</button><button className="ui-button-primary" disabled={taskBatchBusy || selectedTaskIds.length === 0} onClick={() => setTaskBatchAction('approved')} type="button">批量通过</button></div>
      </div> : null}
      {tasks.map((task) => {
        const reviewTask = isAdmin || (isManager && ['submitted', 'resubmitted'].includes(task.status));
        const submitterName = task.submitted_by ? taskSubmitterNames[task.submitted_by] ?? '已提交账号' : '';
        const displayStatus = getV2TaskDisplayStatus(task, deadlineNow);
        const overdue = isV2TaskOverdue(task, deadlineNow);
        const timeline = taskTimeline.filter((event) => event.task_id === task.id);
        return <article className={`ui-card flex items-start gap-3 border-l-4 p-4 ${overdue || task.status === 'rejected' ? 'border-l-red-500' : 'border-l-brand-500'}`} key={task.id}>
          {isAdmin && taskBatchMode ? <input aria-label={`选择任务：${task.name}`} checked={selectedTaskIds.includes(task.id)} className="mt-1 h-5 w-5 shrink-0" disabled={taskBatchBusy} onChange={() => setSelectedTaskIds((current) => current.includes(task.id) ? current.filter((id) => id !== task.id) : [...current, task.id])} type="checkbox" /> : null}
          <Link className="ui-interactive min-w-0 flex-1" to={reviewTask ? `/app/admin/tasks/${task.id}` : `/app/tasks/${task.id}`}><div className="flex items-start justify-between gap-3"><b className="min-w-0 line-clamp-2">{task.name}</b><span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${v2TaskStatusClass[displayStatus]}`}>{task.status === 'resubmitted' ? '已重新提交 · 待审核' : v2TaskStatusLabel[displayStatus]}</span></div><p className={`mt-2 text-sm font-semibold ${overdue ? 'text-red-700' : 'text-slate-600'}`}>截止时间：{formatV2TaskDueAt(task.due_at)}</p>{overdue ? <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-bold text-red-800">已逾期 · 任务尚未提交</p> : null}{reviewTask && submitterName ? <p className="mt-1 text-xs text-slate-500">提交人：{submitterName}</p> : null}{reviewTask ? <TaskSubmissionTimeline events={timeline} fallbackSubmittedAt={task.submitted_at} /> : null}{reviewTask && isManager ? <p className="mt-1 text-xs font-semibold text-brand-700">员工提交 · 等待店长或管理员审核</p> : null}{task.status === 'rejected' ? <FeedbackBanner className="mt-2" title="需要整改" tone="danger">{task.review_note || '请打开任务查看整改项目。'}</FeedbackBanner> : null}</Link>
        </article>;
      })}
    </section> : null}
    {todoDataLoaded && pendingOrderTasks.length === 0 && overdueInTransit.length === 0 && adminInTransitAlerts.length === 0 && tasks.length === 0 && feedbackCount === 0 && productCreationRequests.length === 0 && arrivalCorrections.length === 0 && payrollConfirmations.length === 0 && managerPenalties.length === 0 && notices.length === 0 && overtime.length === 0 && corrections.length === 0 && payslips.length === 0 ? <EmptyState description="新的订货确认、在途超期核查、任务审核、到货更正、货品申请、补卡提醒、店长罚单提醒、员工工资单确认提醒、工时审批或需确认公告会显示在这里。" icon={CheckCircle2} title="当前没有待办" /> : null}
    <ConfirmDialog
      confirmLabel={inTransitBusyId ? '正在提交…' : '确认提交'}
      onCancel={() => setInTransitActionItem(null)}
      onConfirm={() => void submitInTransitResolution()}
      open={Boolean(inTransitActionItem)}
      title={
        inTransitActionItem?.action === 'delay'
          ? '申报物流延迟'
          : inTransitActionItem?.action === 'request_cancel'
            ? '申报缺货 / 退订 / 未到'
            : '确认漏登记到货'
      }
    >
      {inTransitActionItem ? (
        <div className="space-y-3">
          <p className="text-sm font-semibold text-slate-800">货品：{inTransitActionItem.item.product_name_snapshot}</p>
          <p className="text-xs leading-5 text-slate-600">
            {inTransitActionItem.action === 'delay'
              ? '填写延迟说明后，系统将自动顺延最晚到货期限（最多顺延 1 次，再次超期将转交管理员处理）。'
              : inTransitActionItem.action === 'request_cancel'
                ? '提交后将进入管理员待办确认队列，由管理员核实并关闭追踪。'
                : '如果货品已拆封用完确实无法补拍面单和到货照片，可在此登记情况以关闭本条核查。'}
          </p>
          <label className="block text-sm font-semibold text-slate-700">
            情况说明{inTransitActionItem.action === 'confirm_missed_arrival' ? '（选填）' : '（必填）'}
            <textarea
              className="ui-input mt-1 min-h-20 py-2 text-sm"
              onChange={(e) => setInTransitActionItem((curr) => (curr ? { ...curr, note: e.target.value } : null))}
              placeholder={
                inTransitActionItem.action === 'delay'
                  ? '例如：快递仍在派送中，预计后天到达'
                  : inTransitActionItem.action === 'request_cancel'
                    ? '例如：供应商通知缺货已取消订单'
                    : '例如：前两天已到货拆封使用，当时忘登记'
              }
              value={inTransitActionItem.note}
            />
          </label>
        </div>
      ) : null}
    </ConfirmDialog>
    <ConfirmDialog confirmLabel={feedbackBatchAction === 'confirm_delete' ? '一键同意删除' : '一键标记已读'} danger={feedbackBatchAction === 'confirm_delete'} onCancel={() => setFeedbackBatchAction(null)} onConfirm={() => void runFeedbackBatch()} open={Boolean(feedbackBatchAction)} title={feedbackBatchAction === 'confirm_delete' ? '确认批量删除货品' : '确认批量已读'}>
      <p>{feedbackBatchAction === 'confirm_delete'
        ? `将同意当前 ${productDeletions.length} 条删除申请，并删除对应货品。此操作无法撤销。`
        : `将当前 ${newProductRequests.length} 条新增和 ${productCorrections.length} 条已生效修改申请全部标记为已读。`}</p>
    </ConfirmDialog>
    <ConfirmDialog confirmLabel={taskBatchBusy ? '正在批量处理' : taskBatchAction === 'approved' ? '确认批量通过' : '确认批量拒绝'} danger={taskBatchAction === 'rejected'} onCancel={() => { if (!taskBatchBusy) { setTaskBatchAction(null); setTaskBatchNote(''); } }} onConfirm={() => void runTaskBatch()} open={Boolean(taskBatchAction)} title={taskBatchAction === 'approved' ? '批量通过任务' : '批量拒绝任务'}>
      <p>将{taskBatchAction === 'approved' ? '通过' : '拒绝'}选中的 {selectedTaskIds.length} 项任务；关联点货任务会同步处理对应点货清单。</p>
      {taskBatchAction === 'rejected' ? <label className="mt-3 block font-semibold">整改原因<textarea className="ui-input mt-1 min-h-20 py-2" disabled={taskBatchBusy} onChange={(event) => setTaskBatchNote(event.target.value)} placeholder="说明需要重新完成的原因" value={taskBatchNote} /></label> : null}
      {taskBatchBusy ? <p className="mt-2" role="status">服务器正在批量处理所选任务，请稍候。</p> : null}
    </ConfirmDialog>
    <ConfirmDialog confirmLabel={lifecycleReview?.action === 'confirm_archive' ? '确认归档' : lifecycleReview?.action === 'confirm_delete' ? '确认删除' : '确认拒绝'} danger={lifecycleReview?.action === 'confirm_delete'} onCancel={() => setLifecycleReview(null)} onConfirm={() => void reviewLifecycleRequest()} open={Boolean(lifecycleReview)} title={lifecycleReview?.action === 'confirm_archive' ? '确认归档货品' : lifecycleReview?.action === 'confirm_delete' ? '确认删除货品' : '确认拒绝申请'}>
      {lifecycleReview?.action === 'confirm_archive'
        ? <p>将“{feedbackProductText(lifecycleReview.item.feedback)}”归档。它会从当前货品清单隐藏，但仍保存在货品库中，之后可以恢复使用。</p>
        : lifecycleReview?.action === 'confirm_delete'
          ? <p>将永久删除“{feedbackProductText(lifecycleReview.item.feedback)}”。此操作无法撤销。</p>
          : <p>将拒绝“{lifecycleReview ? feedbackProductText(lifecycleReview.item.feedback) : '该货品'}”的申请，货品会继续保留在当前清单中。</p>}
    </ConfirmDialog>
    <ConfirmDialog confirmLabel={creationReview?.approve ? '按以上内容同意新增' : '确认拒绝'} danger={!creationReview?.approve} onCancel={() => setCreationReview(null)} onConfirm={() => void reviewCreationRequest()} open={Boolean(creationReview)} title={creationReview?.approve ? '编辑并审核新增货品' : '确认拒绝新增货品'}>
      {creationReview?.approve ? <div className="space-y-3">{creationReview.aiSuggestionId ? <FeedbackBanner title="已带入 AI 建议" tone="info">建议仅填入当前审核草稿，尚未同意申请或创建货品。请逐项核对后再确认。</FeedbackBanner> : null}<p className="text-sm leading-6 text-slate-600">请先核对或修改详细内容；通过后将按下列内容加入货品库，并回填本次到货记录。</p><label className="block text-sm font-semibold">货品名称<input className="ui-input mt-1" onChange={(event) => setCreationReview((current) => current ? { ...current, draft: { ...current.draft, name: event.target.value } } : current)} value={creationReview.draft.name} /></label><label className="block text-sm font-semibold">规格<input className="ui-input mt-1" onChange={(event) => setCreationReview((current) => current ? { ...current, draft: { ...current.draft, spec: event.target.value } } : current)} value={creationReview.draft.spec} /></label><label className="block text-sm font-semibold">单位<input className="ui-input mt-1" onChange={(event) => setCreationReview((current) => current ? { ...current, draft: { ...current.draft, count_unit: event.target.value } } : current)} value={creationReview.draft.count_unit} /></label><label className="block text-sm font-semibold">分类<select className="ui-input mt-1" onChange={(event) => setCreationReview((current) => current ? { ...current, draft: { ...current.draft, category_code: event.target.value as ProductCreationReviewDraft['category_code'] } } : current)} value={creationReview.draft.category_code}>{PRODUCT_CATEGORIES.map((category) => <option key={category.code} value={category.code}>{category.label}</option>)}</select></label><label className="block text-sm font-semibold">审核备注（选填）<textarea className="ui-input mt-1 min-h-20 py-2" onChange={(event) => setCreationReview((current) => current ? { ...current, note: event.target.value } : current)} value={creationReview.note} /></label></div> : <div><p>拒绝后不会创建货品，本次到货记录仍会保留。</p><label className="mt-3 block text-sm font-semibold">拒绝原因（选填）<textarea className="ui-input mt-1 min-h-20 py-2" onChange={(event) => setCreationReview((current) => current ? { ...current, note: event.target.value } : current)} value={creationReview?.note ?? ''} /></label></div>}
    </ConfirmDialog>
    <ActionFeedbackDialog message={completionMessage} onClose={() => setCompletionMessage('')} open={Boolean(completionMessage)} title="待办已完成" tone="success" />
  </PageShell>;
}
