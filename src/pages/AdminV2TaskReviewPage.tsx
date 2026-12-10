import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  BookOpenCheck,
  CalendarClock,
  Camera,
  CheckSquare,
  ClipboardCheck,
  ClipboardList,
  Copy,
  FileText,
  Layers,
  ListChecks,
  Megaphone,
  ShieldCheck,
  Store,
  Users,
} from 'lucide-react';

import { PageShell } from '../components/layout/PageShell';
import { ActionFeedbackDialog } from '../components/feedback/ActionFeedbackDialog';
import { ConfirmDialog, MobileActionBar } from '../components/ui/Actions';
import { FeedbackBanner, LoadingState } from '../components/ui/Feedback';
import { TaskImagePreview } from '../features/v2-tasks/TaskImagePreview';
import { TaskReferenceImagePreview } from '../features/v2-tasks/TaskReferenceImagePreview';
import { taskContentFromSnapshot } from '../features/v2-tasks/taskContent';
import { cloneTaskContentForCopy, saveTaskDuplicateDraft } from '../features/v2-tasks/taskDuplicateDraft';
import { formatImageRequirementLabel, isV2TaskOverdue, v2TaskStatusClass, v2TaskStatusLabel } from '../features/v2-tasks/taskPresentation';
import { useAuth } from '../features/auth/AuthContext';
import { productCategoryLabel, type ProductCategoryCode } from '../features/products/productCategories';
import { fieldTypeLabel, type ImageRequirement, type TaskTemplateFieldType } from '../features/task-templates/templateForm';
import { asProductSnapshot } from '../features/tasks/taskCalculations';
import { supabase } from '../lib/supabase';
import {
  asTaskItemSnapshot,
  canReviewV2Task,
  getV2TaskAnswerPositions,
  isProductSpecCorrectionSnapshot,
  loadV2TaskDetail,
  loadV2TaskImageUrls,
  loadV2TaskReferenceImageUrls,
  loadSubmittedLinkedInventoryTask,
  reviewV2TaskItems,
  reviewV2TaskItemsWithInventory,
  withdrawV2Task,
  type TaskAudience,
  type V2TaskDetail,
  type V2TaskItemDecision,
  type LinkedInventorySubmission,
} from '../services/v2-tasks.service';

type ReviewDecision = V2TaskItemDecision['decision'];

const audienceLabels: Record<TaskAudience, string> = {
  manager: '店长',
  part_time: '兼职',
  staff: '员工',
};

const formatDateTime = (iso: string | null | undefined) => {
  if (!iso) return '未设置';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '未设置' : date.toLocaleString('zh-CN');
};

const extractGroupDescriptions = (snapshot: unknown): Record<number, string> => {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return {};
  const groups = (snapshot as { groups?: unknown }).groups;
  if (!Array.isArray(groups)) return {};
  const ordered = groups
    .map((value, index) => ({ index, value: value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null }))
    .filter((entry): entry is { index: number; value: Record<string, unknown> } => entry.value !== null)
    .sort((left, right) => Number(left.value.sort_order ?? left.index) - Number(right.value.sort_order ?? right.index));
  const map: Record<number, string> = {};
  ordered.forEach((entry, idx) => {
    if (typeof entry.value.description === 'string' && entry.value.description.trim()) {
      map[idx + 1] = entry.value.description.trim();
    }
  });
  return map;
};

const extractItemOptions = (options: unknown): string[] => Array.isArray(options)
  ? options.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
  : [];

const extractItemReferencePaths = (item: ReturnType<typeof asTaskItemSnapshot>): string[] => {
  const plural = Array.isArray(item.reference_image_paths) ? item.reference_image_paths.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0) : [];
  const legacy = typeof item.reference_image_path === 'string' && item.reference_image_path ? [item.reference_image_path] : [];
  return [...new Set([...plural, ...legacy])];
};

export function AdminV2TaskReviewPage() {
  const auth = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { taskId = '' } = useParams();
  const [detail, setDetail] = useState<V2TaskDetail | null>(null);
  const [linkedInventory, setLinkedInventory] = useState<LinkedInventorySubmission | null>(null);
  const [assigneeName, setAssigneeName] = useState<string | null>(null);
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const [imageUrlsLoading, setImageUrlsLoading] = useState(false);
  const [referenceImageUrls, setReferenceImageUrls] = useState<Record<string, string[]>>({});
  const [referenceImageUrlsLoading, setReferenceImageUrlsLoading] = useState(false);
  const [note, setNote] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [decisions, setDecisions] = useState<Record<string, ReviewDecision>>({});
  const [itemNotes, setItemNotes] = useState<Record<string, string>>({});
  const [inventorySelectionMode, setInventorySelectionMode] = useState(false);
  const [selectedInventoryIds, setSelectedInventoryIds] = useState<string[]>([]);
  const [rejectedInventoryIds, setRejectedInventoryIds] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showWithdrawConfirm, setShowWithdrawConfirm] = useState(false);
  const [reviewAllowed, setReviewAllowed] = useState(false);

  const load = useCallback(async () => {
    if (!supabase) return;
    try {
      const next = await loadV2TaskDetail(supabase, taskId);
      const [allowed, linkedInventoryTask] = await Promise.all([
        canReviewV2Task(supabase, taskId),
        next.task.requires_inventory
          ? loadSubmittedLinkedInventoryTask(supabase, taskId, next.task.inventory_correction_task_id)
          : Promise.resolve(null),
      ]);
      setDetail(next);
      setReviewAllowed(allowed);
      setLinkedInventory(linkedInventoryTask);
      setAssigneeName(null);
      if (next.task.assigned_profile_id && typeof supabase.from === 'function') {
        void Promise.resolve(
          supabase.from('profiles').select('display_name').eq('id', next.task.assigned_profile_id).maybeSingle(),
        ).then(({ data }) => {
          if (data?.display_name) setAssigneeName(data.display_name);
        }).catch(() => undefined);
      }
      setImageUrlsLoading(next.images.length > 0);
      const hasAnyReferenceImages = next.answers.some((answer) => extractItemReferencePaths(asTaskItemSnapshot(answer.item_snapshot)).length > 0);
      setReferenceImageUrlsLoading(hasAnyReferenceImages);
      void loadV2TaskImageUrls(supabase, next.images).then(setImageUrls).catch(() => undefined).finally(() => setImageUrlsLoading(false));
      void loadV2TaskReferenceImageUrls(supabase, next.answers).then(setReferenceImageUrls).catch(() => undefined).finally(() => setReferenceImageUrlsLoading(false));
      setSelectedIds([]);
      setDecisions({});
      setItemNotes({});
      setInventorySelectionMode(false);
      setSelectedInventoryIds([]);
      setRejectedInventoryIds([]);
      setMessage(null);
    } catch (error) {
      setImageUrlsLoading(false);
      setMessage(error instanceof Error ? error.message : '加载任务失败');
    }
  }, [taskId]);

  useEffect(() => { void load(); }, [load]);

  const answerPositions = useMemo(() => getV2TaskAnswerPositions(detail?.task.snapshot ?? null), [detail?.task.snapshot]);
  const groupDescriptions = useMemo(() => extractGroupDescriptions(detail?.task.snapshot), [detail?.task.snapshot]);
  const snapshotContent = useMemo(
    () => detail ? taskContentFromSnapshot(detail.task.name, detail.task.snapshot, referenceImageUrls) : null,
    [detail, referenceImageUrls],
  );
  const taskStats = useMemo(() => {
    const answers = detail?.answers ?? [];
    const groupNumbers = new Set<number>();
    let requiredCount = 0;
    let photoCount = 0;
    answers.forEach((answer, index) => {
      const item = asTaskItemSnapshot(answer.item_snapshot);
      const position = answerPositions[answer.item_id] ?? { groupNumber: 1, groupTitle: '任务项目', itemNumber: index + 1, number: `${index + 1}` };
      groupNumbers.add(position.groupNumber);
      if (item.is_required !== false) requiredCount += 1;
      const fieldType = (item.field_type || 'confirmation') as TaskTemplateFieldType;
      const imageRequirement = (item.image_requirement === 'single' || item.image_requirement === 'multiple' ? item.image_requirement : 'none') as ImageRequirement;
      if (formatImageRequirementLabel(fieldType, imageRequirement, item.minimum_image_count ?? 2)) photoCount += 1;
    });
    return {
      groupCount: Math.max(groupNumbers.size, snapshotContent?.groups.length ?? 0),
      itemCount: answers.length,
      photoCount,
      requiredCount,
    };
  }, [answerPositions, detail?.answers, snapshotContent?.groups.length]);

  const isReviewable = detail ? reviewAllowed && ['submitted', 'resubmitted'].includes(detail.task.status) : false;
  const isProductSpecCorrection = detail ? isProductSpecCorrectionSnapshot(detail.task.snapshot) : false;
  const reviewableStatus = detail?.task.status === 'resubmitted' ? 'resubmitted' : 'pending';
  const reviewableAnswers = useMemo(
    () => detail?.answers.filter((answer) => isReviewable && answer.review_status === reviewableStatus) ?? [],
    [detail?.answers, isReviewable, reviewableStatus],
  );
  const rejectedCount = reviewableAnswers.filter((answer) => decisions[answer.item_id] === 'rejected').length;
  const approvedCount = reviewableAnswers.length - rejectedCount;
  const inventoryRejectedCount = rejectedInventoryIds.length;

  const toggleSelected = (itemId: string) => setSelectedIds((current) => current.includes(itemId)
    ? current.filter((id) => id !== itemId)
    : [...current, itemId]);
  const rejectSelectedItems = (itemIds: string[]) => {
    if (itemIds.length === 0) { setMessage('请先勾选需要审核的项目。'); return; }
    setDecisions((current) => ({ ...current, ...Object.fromEntries(itemIds.map((itemId) => [itemId, 'rejected' as const])) }));
    setSelectedIds([]);
    setMessage(null);
  };
  const rejectSelectedInventoryItems = () => {
    if (selectedInventoryIds.length === 0) { setMessage('请先勾选需要重新点货的条目。'); return; }
    setRejectedInventoryIds((current) => [...new Set([...current, ...selectedInventoryIds])]);
    setSelectedInventoryIds([]);
    setInventorySelectionMode(false);
    setMessage(null);
  };

  const approveAllItems = () => {
    setDecisions({});
    setItemNotes({});
    setSelectedIds([]);
    setInventorySelectionMode(false);
    setSelectedInventoryIds([]);
    setRejectedInventoryIds([]);
    setMessage(null);
  };

  const submitReview = async () => {
    if (!supabase || !detail || busy) return;
    const hasFormRejection = reviewableAnswers.some((answer) => decisions[answer.item_id] === 'rejected');
    const hasRejection = hasFormRejection || rejectedInventoryIds.length > 0;
    if ((rejectedInventoryIds.length > 0 || (hasFormRejection && !isProductSpecCorrection)) && !note.trim()) {
      setMessage('包含驳回项目时，请填写具体的整改原因。');
      return;
    }
    setBusy(true);
    try {
      const itemDecisions = reviewableAnswers.map((answer) => {
        const decision = decisions[answer.item_id] === 'rejected' ? 'rejected' as const : 'approved' as const;
        return isProductSpecCorrection
          ? { decision, itemId: answer.item_id, note: decision === 'rejected' ? itemNotes[answer.item_id]?.trim() : '' }
          : { decision, itemId: answer.item_id };
      });
      if (detail.task.requires_inventory) {
        if (!linkedInventory) { setMessage('关联点货单尚未提交，暂时不能完成审核。'); setBusy(false); return; }
        await reviewV2TaskItemsWithInventory(supabase, taskId, itemDecisions, note.trim(), linkedInventory.id, rejectedInventoryIds);
      } else {
        await reviewV2TaskItems(supabase, taskId, itemDecisions, note.trim());
      }
      window.dispatchEvent(new Event('storehub:todos-changed'));
      await load();
      setMessage(hasRejection ? '审核已提交，驳回项目已退回员工整改。' : '审核已提交，任务全部通过。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '审核失败');
    } finally {
      setBusy(false);
    }
  };

  const withdraw = async () => {
    if (!supabase || !detail) return;
    setShowWithdrawConfirm(false);
    try {
      await withdrawV2Task(supabase, detail.task.id);
      await load();
      setMessage('任务已撤回。');
      window.dispatchEvent(new Event('storehub:todos-changed'));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '撤回任务失败');
    }
  };

  const duplicateThisTask = () => {
    if (!detail) return;
    const baseContent = taskContentFromSnapshot(detail.task.name, detail.task.snapshot, referenceImageUrls);
    const clonedContent = cloneTaskContentForCopy({
      ...baseContent,
      allowOverdue: detail.task.allow_overdue ?? baseContent.allowOverdue,
      category: detail.task.category || baseContent.category || 'temporary',
      requiresReview: detail.task.requires_review ?? baseContent.requiresReview,
    });
    const audiences = (detail.task.target_audiences?.length ? detail.task.target_audiences : ['staff', 'manager']) as TaskAudience[];
    saveTaskDuplicateDraft({
      completionMode: detail.task.assigned_profile_id ? 'single' : 'shared',
      content: clonedContent,
      creationMode: 'single',
      inventoryCategoryCodes: (detail.task.inventory_category_codes ?? []) as ProductCategoryCode[],
      inventoryLinkEnabled: Boolean(detail.task.requires_inventory),
      managerReviewEnabled: Boolean(detail.task.manager_review_enabled),
      profileIds: detail.task.assigned_profile_id ? [detail.task.assigned_profile_id] : [],
      relatedContentId: detail.task.related_sop_id ?? detail.task.related_notice_id ?? '',
      relatedContentType: detail.task.related_sop_id ? 'sop' : detail.task.related_notice_id ? 'notice' : 'none',
      sourceName: detail.task.name,
      sourceTemplateId: detail.task.template_id ?? null,
      sourceType: 'task',
      storeIds: detail.task.store_id ? [detail.task.store_id] : [],
      targetAudiences: audiences,
    });
    navigate('/app/admin/tasks/publish?duplicate=1');
  };

  const isAdmin = auth.profile?.role === 'admin';
  const storeName = detail
    ? (auth.availableStores ?? []).find((store) => store.id === detail.task.store_id)?.name ?? ''
    : '';
  const waitingForPublication = detail ? detail.task.publish_notified_at === null : false;
  const overdue = detail ? !waitingForPublication && isV2TaskOverdue(detail.task) : false;
  const audienceSummary = detail
    ? detail.task.assigned_profile_id
      ? `指定人员：${assigneeName ?? '已指定个人'}`
      : `门店全体（${((detail.task.target_audiences?.length ? detail.task.target_audiences : ['staff', 'manager']) as TaskAudience[]).map((item) => audienceLabels[item] ?? item).join('、')}）`
    : '';
  const hasAnySubmittedOrDraftProgress = detail
    ? ['in_progress', 'submitted', 'resubmitted', 'approved', 'rejected'].includes(detail.task.status)
      || detail.answers.some((answer) => answer.answer !== null && answer.answer !== undefined)
      || detail.images.length > 0
    : false;

  return <PageShell eyebrow={`门店运营系统 · ${isAdmin ? '任务详情与审核' : '店长审核'}`} title={detail?.task.name ?? '任务详情'} backTo={isAdmin ? '/app/admin/tasks' : '/app/todos'} contentGapClassName="gap-3">
    {detail ? <>
      <section className="ui-card space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-mono text-xs font-semibold text-slate-500">{detail.task.task_no}</p>
            <h2 className="mt-0.5 text-lg font-bold text-slate-900">{detail.task.name}</h2>
          </div>
          <div className="flex flex-wrap justify-end gap-1.5">
            {waitingForPublication ? (
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-900">定时待发布</span>
            ) : (
              <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${v2TaskStatusClass[detail.task.status]}`}>{v2TaskStatusLabel[detail.task.status]}</span>
            )}
            {overdue && detail.task.status !== 'overdue' ? (
              <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${v2TaskStatusClass.overdue}`}>{v2TaskStatusLabel.overdue}</span>
            ) : null}
            {detail.task.schedule_id ? (
              <span className="rounded-full border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-bold text-violet-800">周期任务</span>
            ) : null}
          </div>
        </div>

        <div className="grid gap-2 rounded-xl border border-slate-100 bg-slate-50/80 p-3 text-xs sm:grid-cols-2">
          {storeName ? (
            <div className="flex items-start gap-2">
              <Store className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              <div className="min-w-0">
                <span className="text-slate-500">适用门店</span>
                <p className="mt-0.5 font-semibold text-slate-800">{storeName}</p>
              </div>
            </div>
          ) : null}
          <div className="flex items-start gap-2">
            <Users className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
            <div className="min-w-0">
              <span className="text-slate-500">接收对象</span>
              <p className="mt-0.5 font-semibold text-slate-800">{audienceSummary}</p>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
            <div className="min-w-0">
              <span className="text-slate-500">{waitingForPublication ? '计划发布 / 截止时间' : '验收截止时间'}</span>
              <p className="mt-0.5 font-semibold text-slate-800">
                {waitingForPublication && detail.task.publish_at ? `${formatDateTime(detail.task.publish_at)} 发布 · ` : ''}
                截止 {formatDateTime(detail.task.due_at)}
              </p>
              {detail.submitterName ? <p className="mt-0.5 text-slate-600">提交人：{detail.submitterName}</p> : null}
            </div>
          </div>
          <div className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
            <div className="min-w-0">
              <span className="text-slate-500">执行与审核规则</span>
              <p className="mt-0.5 font-semibold text-slate-800">
                {detail.task.requires_review === false ? '提交后直接通过' : '需要管理员审核'}
                {' · '}
                {detail.task.allow_overdue ? '允许逾期补交' : '不允许逾期补交'}
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-2">
          <div className="rounded-xl border border-slate-200/80 bg-white px-2 py-2 text-center">
            <p className="flex items-center justify-center gap-1 text-[11px] font-semibold text-slate-500"><Layers className="h-3.5 w-3.5 text-brand-600" />分组</p>
            <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">{taskStats.groupCount}</p>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-white px-2 py-2 text-center">
            <p className="flex items-center justify-center gap-1 text-[11px] font-semibold text-slate-500"><ListChecks className="h-3.5 w-3.5 text-brand-600" />检查项</p>
            <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">{taskStats.itemCount}</p>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-white px-2 py-2 text-center">
            <p className="flex items-center justify-center gap-1 text-[11px] font-semibold text-slate-500"><CheckSquare className="h-3.5 w-3.5 text-emerald-600" />必填</p>
            <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">{taskStats.requiredCount}</p>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-white px-2 py-2 text-center">
            <p className="flex items-center justify-center gap-1 text-[11px] font-semibold text-slate-500"><Camera className="h-3.5 w-3.5 text-amber-600" />需拍照</p>
            <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">{taskStats.photoCount}</p>
          </div>
        </div>

        {snapshotContent?.description?.trim() ? (
          <div className="rounded-xl border border-brand-100 bg-brand-50/60 p-3">
            <p className="flex items-center gap-1.5 text-xs font-bold text-brand-800"><FileText className="h-3.5 w-3.5" />任务说明</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">{snapshotContent.description.trim()}</p>
          </div>
        ) : null}

        {(detail.task.related_sop_id || detail.task.related_notice_id) && detail.task.related_content_title ? (
          <div className="flex items-center gap-2.5 rounded-xl border border-brand-100 bg-brand-50/70 px-3 py-2.5 text-xs">
            {detail.task.related_sop_id ? <BookOpenCheck className="h-4 w-4 shrink-0 text-brand-700" /> : <Megaphone className="h-4 w-4 shrink-0 text-brand-700" />}
            <span className="min-w-0 flex-1 text-brand-900">
              <b className="mr-1.5">{detail.task.related_sop_id ? '关联 SOP' : '关联公告'}</b>
              {detail.task.related_content_title}
            </span>
          </div>
        ) : null}

        {detail.task.requires_inventory && detail.task.inventory_category_codes?.length ? (
          <div className="flex items-center gap-2.5 rounded-xl border border-brand-100 bg-brand-50/70 px-3 py-2.5 text-xs">
            <ClipboardList className="h-4 w-4 shrink-0 text-brand-700" />
            <span className="min-w-0 flex-1 text-brand-900">
              <b className="mr-1.5">关联点货范围</b>
              {detail.task.inventory_category_codes.map(productCategoryLabel).join('、')}
            </span>
          </div>
        ) : null}

        {linkedInventory ? <Link className="ui-button-primary w-full sm:w-auto" state={{ backTo: location.pathname }} to={`/app/history/${linkedInventory.id}`}>
          <ClipboardCheck className="h-5 w-5" />打开关联点货单
        </Link> : null}
        {detail.task.status === 'resubmitted' ? <FeedbackBanner title="整改内容已重新提交" tone="info">本轮只需复审标有“重新提交”的项目，其他项目保留原审核结果。</FeedbackBanner> : null}
        {detail.task.manager_review_enabled ? <p className="rounded-lg bg-brand-50 px-3 py-2 text-xs leading-5 text-brand-800">员工提交可由本门店店长或管理员审核；店长提交仍只允许管理员审核。</p> : null}
        {!isReviewable && ['submitted', 'resubmitted'].includes(detail.task.status) ? <FeedbackBanner title="等待管理员审核" tone="info">该任务由店长提交，或发布时未开放店长审核，当前账号只能查看。</FeedbackBanner> : null}

        {isAdmin ? (
          <div className="flex flex-wrap gap-2 pt-1">
            <button className="ui-button-primary flex-1 sm:flex-none" onClick={duplicateThisTask} type="button">
              <Copy className="h-4 w-4" />
              复制此任务
            </button>
            {!['approved', 'cancelled'].includes(detail.task.status) ? (
              <button className="ui-button-secondary border-red-200 text-red-700 hover:bg-red-50" onClick={() => setShowWithdrawConfirm(true)} type="button">
                撤回任务
              </button>
            ) : null}
          </div>
        ) : null}
      </section>

      {detail.task.requires_inventory ? <section className="ui-card p-4">
        <div className="flex items-start justify-between gap-3"><div><h2 className="font-bold text-slate-900">{detail.task.inventory_correction_task_id ? '本轮重新点货结果' : '关联点货清单'}</h2><p className="mt-1 text-xs leading-5 text-slate-500">{inventorySelectionMode ? '勾选数量有误、需要员工重新点货的条目；未驳回条目自动通过。' : '请核对各货品数量；只有选择部分驳回时才会显示勾选框。'}</p></div>{linkedInventory ? <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600">{linkedInventory.items.length} 项</span> : null}</div>
        {isReviewable && linkedInventory && !inventorySelectionMode ? <button className="ui-button-secondary mt-3 w-full" onClick={() => setInventorySelectionMode(true)} type="button">选择需要重新点货的货品</button> : null}
        {!linkedInventory ? <FeedbackBanner className="mt-3" title="点货单尚未提交" tone="warning">员工提交关联点货单后，才可以逐项审核点货数量。</FeedbackBanner> : <div className="mt-3 space-y-2">{linkedInventory.items.map((inventoryItem) => {
          const product = asProductSnapshot(inventoryItem.product_snapshot);
          const selected = selectedInventoryIds.includes(inventoryItem.id);
          const rejected = rejectedInventoryIds.includes(inventoryItem.id);
          return <article className={`flex items-start gap-3 rounded-xl border p-3 ${inventorySelectionMode ? 'cursor-pointer select-none' : ''} ${rejected ? 'border-red-300 bg-red-50' : selected ? 'border-brand-400 bg-brand-50' : 'border-slate-200 bg-white'}`} key={inventoryItem.id} onClick={(event) => {
            if (!inventorySelectionMode || (event.target as HTMLElement).closest('input, button, a')) return;
            setSelectedInventoryIds((current) => current.includes(inventoryItem.id) ? current.filter((id) => id !== inventoryItem.id) : [...current, inventoryItem.id]);
          }}>
            {isReviewable && inventorySelectionMode ? <input aria-label={`选择重新点货：${product.name}`} checked={selected} className="mt-1 h-5 w-5" onChange={() => setSelectedInventoryIds((current) => current.includes(inventoryItem.id) ? current.filter((id) => id !== inventoryItem.id) : [...current, inventoryItem.id])} type="checkbox" /> : null}
            <span className="min-w-0 flex-1"><b className="block text-slate-900">{product.name}</b><span className="mt-1 block text-xs text-slate-500">{product.spec || '无规格'} · {product.count_unit || '单位'}</span></span>
            <span className="shrink-0 text-right"><b className="block text-lg tabular-nums text-brand-800">{inventoryItem.quantity == null ? '未填写' : inventoryItem.quantity}</b><span className="text-xs text-slate-500">{product.count_unit || ''}</span>{rejected ? <span className="mt-1 block text-xs font-bold text-red-700">本轮驳回</span> : null}</span>
          </article>;
        })}</div>}
        {isReviewable && linkedInventory && inventorySelectionMode ? <div className="mt-3 grid grid-cols-2 gap-2"><button className="ui-button-secondary" onClick={() => { setInventorySelectionMode(false); setSelectedInventoryIds([]); }} type="button">取消选择</button><button className="ui-button-secondary border-red-200 text-red-700" onClick={rejectSelectedInventoryItems} type="button">部分驳回所选项</button></div> : null}
        {isReviewable && linkedInventory && rejectedInventoryIds.length > 0 && !inventorySelectionMode ? <button className="mt-3 text-sm font-bold text-brand-700" onClick={() => { setSelectedInventoryIds([]); setRejectedInventoryIds([]); }} type="button">撤销全部点货驳回</button> : null}
        {isReviewable && linkedInventory ? <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700">点货审核：通过 {linkedInventory.items.length - inventoryRejectedCount} 项，部分驳回 {inventoryRejectedCount} 项</p> : null}
      </section> : null}

      <div className="space-y-3">{detail.answers.map((answer, index) => {
        const item = asTaskItemSnapshot(answer.item_snapshot);
        const images = detail.images.filter((image) => image.item_id === answer.item_id);
        const position = answerPositions[answer.item_id] ?? { groupNumber: 1, groupTitle: '任务项目', itemNumber: index + 1, number: `${index + 1}` };
        const previous = index > 0 ? answerPositions[detail.answers[index - 1].item_id] : null;
        const showGroup = index === 0 || previous?.groupNumber !== position.groupNumber;
        const groupDesc = groupDescriptions[position.groupNumber];
        const canReview = isReviewable && answer.review_status === reviewableStatus;
        const decision = decisions[answer.item_id];
        const fieldType = (item.field_type || 'confirmation') as TaskTemplateFieldType;
        const imageRequirement = (item.image_requirement === 'single' || item.image_requirement === 'multiple' ? item.image_requirement : 'none') as ImageRequirement;
        const photoLabel = formatImageRequirementLabel(fieldType, imageRequirement, item.minimum_image_count ?? 2);
        const options = extractItemOptions(item.options);
        const refPaths = extractItemReferencePaths(item);
        const formattedAnswer = formatAnswer(answer.answer, item.answer_schema);
        const hasAnswerValue = answer.answer !== null && answer.answer !== undefined && answer.answer !== '';
        return <div key={answer.id}>
          {showGroup ? (
            <div className="mb-2 flex items-start gap-2 px-1">
              <span className="mt-0.5 shrink-0 rounded-md bg-brand-600 px-2 py-1 text-xs font-bold text-white">分组 {position.groupNumber}</span>
              <div className="min-w-0">
                <h2 className="font-bold text-slate-800">{position.groupTitle}</h2>
                {groupDesc ? <p className="mt-0.5 whitespace-pre-wrap text-xs leading-5 text-slate-500">{groupDesc}</p> : null}
              </div>
            </div>
          ) : null}
          <article className={`ui-card block p-4 ${canReview ? 'cursor-pointer select-none' : ''} ${selectedIds.includes(answer.item_id) ? 'ring-2 ring-brand-500 ring-offset-1' : ''} ${decision === 'rejected' || answer.review_status === 'rejected' ? 'border-red-300 bg-red-50/20' : decision === 'approved' || answer.review_status === 'approved' ? 'border-emerald-200 bg-emerald-50/20' : answer.review_status === 'resubmitted' ? 'border-amber-300 bg-amber-50/30' : ''}`} onClick={(event) => {
            if (!canReview || (event.target as HTMLElement).closest('button, input, textarea, select, a, [role="button"]')) return;
            toggleSelected(answer.item_id);
          }}>
            <div className="flex gap-3">
              {canReview ? <input aria-label={`选择审核项目：${position.number} ${item.label}`} checked={selectedIds.includes(answer.item_id)} className="mt-1 h-5 w-5" onChange={() => toggleSelected(answer.item_id)} type="checkbox" /> : <span className="mt-0.5 inline-flex h-6 min-w-10 items-center justify-center rounded-md bg-slate-100 px-1.5 text-xs font-bold text-slate-600">{position.number}</span>}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <b>{canReview ? `${position.number} ${item.label}` : item.label}{item.is_required !== false ? <span className="ml-0.5 text-red-600">*</span> : null}</b>
                  {(hasAnySubmittedOrDraftProgress || answer.review_status !== 'pending' || decision) ? (
                    <ReviewStatusBadge decision={decision} status={answer.review_status} />
                  ) : null}
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                    {fieldTypeLabel[fieldType] ?? fieldType}
                  </span>
                  {item.is_required === false ? (
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">选填</span>
                  ) : null}
                  {photoLabel ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                      <Camera className="h-3 w-3" />
                      {photoLabel}
                    </span>
                  ) : null}
                </div>

                {item.guidance?.trim() ? (
                  <div className="mt-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-700">
                    <span className="font-semibold text-slate-500">标准说明：</span>
                    <span className="whitespace-pre-wrap break-words">{item.guidance.trim()}</span>
                  </div>
                ) : null}

                {['single_choice', 'multi_choice'].includes(fieldType) && options.length > 0 ? (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-slate-500">可选项：</span>
                    {options.map((option) => (
                      <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs text-slate-700" key={option}>{option}</span>
                    ))}
                  </div>
                ) : null}

                <TaskReferenceImagePreview loading={referenceImageUrlsLoading && refPaths.length > 0} urls={referenceImageUrls[answer.item_id] ?? []} />

                <div className={`mt-2.5 rounded-lg px-3 py-2 ${hasAnswerValue ? 'border border-slate-200/80 bg-white' : 'bg-slate-50/70'}`}>
                  <p className="text-[11px] font-semibold text-slate-500">执行反馈</p>
                  <p className={`mt-0.5 whitespace-pre-wrap break-words text-sm leading-6 ${hasAnswerValue ? 'font-medium text-slate-800' : 'text-slate-400'}`}>
                    {formattedAnswer}
                  </p>
                  {answer.note?.trim() ? <p className="mt-1 text-xs text-slate-500">备注：{answer.note.trim()}</p> : null}
                </div>

                {canReview && isProductSpecCorrection && decision === 'rejected' ? <textarea aria-label={`驳回原因：${item.label}（选填）`} className="ui-input mt-3 min-h-20 py-3" onChange={(event) => setItemNotes((current) => ({ ...current, [answer.item_id]: event.target.value }))} onClick={(event) => event.stopPropagation()} placeholder="驳回原因（选填）" value={itemNotes[answer.item_id] ?? ''} /> : null}
                <div className="mt-3"><TaskImagePreview imageUrls={imageUrls} images={images} loading={imageUrlsLoading} /></div>
              </div>
            </div>
          </article>
        </div>;
      })}</div>

      {isReviewable ? <section className="ui-card space-y-3 p-4">
        <div className="flex items-center justify-between gap-3"><div><h2 className="font-bold text-slate-900">逐项审核</h2><p className="mt-1 text-xs leading-5 text-slate-500">勾选需要整改的项目；未标记项目提交时自动通过</p></div><button className="shrink-0 text-sm font-bold text-brand-700" onClick={() => setSelectedIds(selectedIds.length === reviewableAnswers.length ? [] : reviewableAnswers.map((answer) => answer.item_id))} type="button">{selectedIds.length === reviewableAnswers.length ? '取消全选' : '全选待审项'}</button></div>
        <div className="grid grid-cols-2 gap-2"><button className="ui-button-secondary border-red-200 text-red-700" onClick={() => rejectSelectedItems(selectedIds)} type="button">所选项驳回</button><button className="ui-button-primary" onClick={approveAllItems} type="button">一键全部通过</button></div>
        <div className="rounded-xl bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700">任务表单：通过 {approvedCount} 项，驳回 {rejectedCount} 项{detail.task.requires_inventory ? `；点货条目：通过 ${(linkedInventory?.items.length ?? 0) - inventoryRejectedCount} 项，部分驳回 ${inventoryRejectedCount} 项` : ''}</div>
        <textarea className="ui-input min-h-24 py-3" onChange={(event) => setNote(event.target.value)} placeholder={isProductSpecCorrection ? '整体审核意见（选填）' : '审核意见；有驳回项目时请填写整改原因'} value={note} />
        <p className="text-xs leading-5 text-slate-500">重新提交时，已通过项目仅供查看，不会重复审核；本轮未勾选驳回的项目会自动通过。</p>
        <MobileActionBar><button className="ui-button-primary w-full" disabled={busy || (detail.task.requires_inventory && !linkedInventory)} onClick={() => void submitReview()} type="button">{busy ? '正在提交审核…' : `提交审核结果（共驳回 ${rejectedCount + inventoryRejectedCount} 项）`}</button></MobileActionBar>
      </section> : null}
    </> : message ? <FeedbackBanner title="任务加载失败" tone="danger">{message}</FeedbackBanner> : <LoadingState label="正在加载任务" />}
    <ActionFeedbackDialog message={message ?? ''} onClose={() => setMessage(null)} open={Boolean(detail && message)} title={message?.includes('审核已提交') || message?.includes('任务已撤回') ? '操作成功' : message?.includes('失败') ? '操作失败' : '请完善审核信息'} tone={message?.includes('审核已提交') || message?.includes('任务已撤回') ? 'success' : message?.includes('失败') ? 'danger' : 'warning'} />
    <ConfirmDialog confirmLabel="确认撤回" danger onCancel={() => setShowWithdrawConfirm(false)} onConfirm={() => void withdraw()} open={showWithdrawConfirm} title="撤回任务"><p>撤回后，员工和店长将无法继续执行该任务。此操作会同步更新待办列表。</p></ConfirmDialog>
  </PageShell>;
}

function ReviewStatusBadge({ decision, status }: { decision?: ReviewDecision; status: V2TaskDetail['answers'][number]['review_status'] }) {
  if (decision === 'approved') return <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-800">本轮通过</span>;
  if (decision === 'rejected') return <span className="rounded-full bg-red-100 px-2 py-1 text-xs font-bold text-red-700">本轮驳回</span>;
  if (status === 'resubmitted') return <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-800">重新提交 · 待复审</span>;
  if (status === 'approved') return <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-800">已通过 · 无需复审</span>;
  if (status === 'rejected') return <span className="rounded-full bg-red-100 px-2 py-1 text-xs font-bold text-red-700">已驳回 · 待整改</span>;
  return <span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-bold text-slate-600">待审核</span>;
}

const formatAnswer = (answer: unknown, answerSchema?: string) => {
  if (answer === null || answer === undefined) return '尚未填写';
  if (typeof answer === 'string') return answer || '尚未填写';
  if (typeof answer === 'boolean') return answer ? '已确认' : '未确认';
  if (Array.isArray(answer)) return answer.join('、') || '尚未选择';
  if (answerSchema === 'product_spec' && typeof answer === 'object') {
    const value = answer as { count_unit?: unknown; spec?: unknown };
    return `规格：${typeof value.spec === 'string' && value.spec.trim() ? value.spec : '尚未填写'}\n点货单位：${typeof value.count_unit === 'string' && value.count_unit.trim() ? value.count_unit : '尚未填写'}`;
  }
  if (answerSchema === 'product_correction' && typeof answer === 'object') {
    const value = answer as { category_code?: unknown; count_unit?: unknown; name?: unknown; spec?: unknown };
    const text = (entry: unknown) => typeof entry === 'string' && entry.trim() ? entry : '尚未填写';
    return `名称：${text(value.name)}\n规格：${text(value.spec)}\n点货单位：${text(value.count_unit)}\n分类：${typeof value.category_code === 'string' ? productCategoryLabel(value.category_code) : '尚未填写'}`;
  }
  return String(answer);
};
