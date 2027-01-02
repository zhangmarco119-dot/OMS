import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ClipboardCheck } from 'lucide-react';

import { PageShell } from '../components/layout/PageShell';
import { ActionFeedbackDialog } from '../components/feedback/ActionFeedbackDialog';
import { ConfirmDialog, MobileActionBar } from '../components/ui/Actions';
import { FeedbackBanner, LoadingState } from '../components/ui/Feedback';
import { getAnomalyReasonLabel } from '../features/inventory-analytics/anomalyResolution';
import { InventoryItemDetailModal } from '../features/inventory-analytics/InventoryItemDetailModal';
import { InventoryStatusFilterBar } from '../features/inventory-analytics/InventoryStatusFilterBar';
import {
  buildInventoryStatusFilterOptions,
  matchesInventoryStatusFilter,
  type InventoryStatusFilterKey,
} from '../features/inventory-analytics/inventoryStatusFilter';
import { applyInventoryViewOrder } from '../features/inventory-analytics/inventoryOrder';
import { formatCompactQty } from '../features/inventory-analytics/unitConversion';
import { useInventoryPeriodInsights } from '../features/inventory-analytics/useInventoryPeriodInsights';
import { useInventoryViewOrder } from '../features/inventory-analytics/useInventoryViewOrder';
import { useLongPressReorder } from '../features/inventory-analytics/useLongPressReorder';
import { AdminAccountabilitySection } from '../features/procurement/AdminAccountabilitySection';
import { TaskImagePreview } from '../features/v2-tasks/TaskImagePreview';
import { TaskReferenceImagePreview } from '../features/v2-tasks/TaskReferenceImagePreview';
import { v2TaskStatusClass, v2TaskStatusLabel } from '../features/v2-tasks/taskPresentation';
import { useAuth } from '../features/auth/AuthContext';
import { productCategoryLabel } from '../features/products/productCategories';
import { asProductSnapshot } from '../features/tasks/taskCalculations';
import { supabase } from '../lib/supabase';
import { formatCompactArrivalText } from '../services/inventory-analytics.service';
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
  type V2TaskDetail,
  type V2TaskItemDecision,
  type LinkedInventorySubmission,
} from '../services/v2-tasks.service';

type ReviewDecision = V2TaskItemDecision['decision'];

export function AdminV2TaskReviewPage() {
  const auth = useAuth();
  const location = useLocation();
  const { taskId = '' } = useParams();
  const [detail, setDetail] = useState<V2TaskDetail | null>(null);
  const [linkedInventory, setLinkedInventory] = useState<LinkedInventorySubmission | null>(null);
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
  const [selectedInsightItemId, setSelectedInsightItemId] = useState<string | null>(null);
  const [activeStatusFilter, setActiveStatusFilter] = useState<InventoryStatusFilterKey | null>(null);

  const inventoryInsights = useInventoryPeriodInsights({
    enabled: Boolean(detail?.task.requires_inventory && linkedInventory && detail.task.store_id),
    items: linkedInventory?.items ?? [],
    referenceAt: linkedInventory?.submitted_at ?? null,
    storeId: detail?.task.store_id ?? null,
    taskId: linkedInventory?.id ?? null,
  });

  const inventoryViewOrder = useInventoryViewOrder(
    detail?.task.store_id,
    Boolean(detail?.task.requires_inventory && linkedInventory),
  );

  const inventoryStatusOptions = useMemo(() => {
    if (auth.profile?.role !== 'admin' || !inventoryInsights.settings.anomaly_alerts_enabled || !linkedInventory) return [];
    return buildInventoryStatusFilterOptions(
      linkedInventory.items.map((item) => item.id),
      inventoryInsights.insightsByItemId,
    );
  }, [auth.profile?.role, inventoryInsights.insightsByItemId, inventoryInsights.settings.anomaly_alerts_enabled, linkedInventory]);

  const visibleLinkedInventoryItems = useMemo(() => {
    const ordered = applyInventoryViewOrder(
      linkedInventory?.items ?? [],
      inventoryViewOrder.orderedKeys,
      inventoryViewOrder.pinnedKeys,
    );
    if (!activeStatusFilter) return ordered;
    return ordered.filter((inventoryItem) => (
      matchesInventoryStatusFilter(inventoryInsights.insightsByItemId[inventoryItem.id], activeStatusFilter)
    ));
  }, [activeStatusFilter, inventoryInsights.insightsByItemId, inventoryViewOrder.orderedKeys, inventoryViewOrder.pinnedKeys, linkedInventory?.items]);

  const linkedInventoryIds = useMemo(
    () => visibleLinkedInventoryItems.map((item) => item.id),
    [visibleLinkedInventoryItems],
  );

  const linkedInventoryReorder = useLongPressReorder({
    enabled: Boolean(linkedInventory && !inventorySelectionMode && visibleLinkedInventoryItems.length > 1),
    itemIds: linkedInventoryIds,
    onReorder: (fromIndex, toIndex) => {
      inventoryViewOrder.reorderVisibleItems(visibleLinkedInventoryItems, fromIndex, toIndex);
    },
  });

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
      setImageUrlsLoading(next.images.length > 0);
      setReferenceImageUrlsLoading(next.answers.length > 0);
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

  const isAdmin = auth.profile?.role === 'admin';
  return <PageShell eyebrow={`门店运营系统 · ${isAdmin ? '管理员' : '店长'}审核`} title={detail?.task.name ?? '任务'} backTo={isAdmin ? '/app/admin/tasks' : '/app/todos'} contentGapClassName="gap-3">
    {detail ? <>
      <section className="ui-card p-4">
        <div className="flex items-center justify-between gap-3"><p className="text-sm font-semibold text-slate-700">{detail.task.task_no}</p><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${v2TaskStatusClass[detail.task.status]}`}>{v2TaskStatusLabel[detail.task.status]}</span></div>
        <p className="mt-2 text-sm text-slate-500">截止 {new Date(detail.task.due_at).toLocaleString('zh-CN')}{detail.submitterName ? ` · 提交人：${detail.submitterName}` : ''}</p>
        {linkedInventory ? <Link className="ui-button-primary mt-3 w-full sm:w-auto" state={{ backTo: location.pathname }} to={`/app/history/${linkedInventory.id}`}>
          <ClipboardCheck className="h-5 w-5" />打开关联点货单
        </Link> : null}
        {detail.task.status === 'resubmitted' ? <FeedbackBanner className="mt-3" title="整改内容已重新提交" tone="info">本轮只需复审标有“重新提交”的项目，其他项目保留原审核结果。</FeedbackBanner> : null}
        {detail.task.manager_review_enabled ? <p className="mt-2 rounded-lg bg-brand-50 px-3 py-2 text-xs leading-5 text-brand-800">员工提交可由本门店店长或管理员审核；店长提交仍只允许管理员审核。</p> : null}
        {!isReviewable && ['submitted', 'resubmitted'].includes(detail.task.status) ? <FeedbackBanner className="mt-3" title="等待管理员审核" tone="info">该任务由店长提交，或发布时未开放店长审核，当前账号只能查看。</FeedbackBanner> : null}
        {isAdmin && !['approved', 'cancelled'].includes(detail.task.status) ? <button className="ui-button-secondary mt-3 border-red-200 text-red-700 hover:bg-red-50" onClick={() => setShowWithdrawConfirm(true)} type="button">撤回任务</button> : null}
      </section>

      {detail.task.requires_inventory ? <section className="ui-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-bold text-slate-900">{detail.task.inventory_correction_task_id ? '本轮重新点货结果' : '关联点货清单'}</h2>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              {inventorySelectionMode
                ? '勾选数量有误、需要员工重新点货的条目；未驳回条目自动通过。'
                : linkedInventoryReorder.isDragging
                  ? '上下拖动调整次序，松手即保存为默认查看顺序'
                  : linkedInventory
                    ? `长按拖动调序${inventoryInsights.summary.periodDays !== null ? ` · 周期约${formatCompactQty(inventoryInsights.summary.periodDays, 1)}天` : ''} · 点击条目看详情`
                    : '员工尚未提交关联点货单。'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {linkedInventory ? (
              <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold tabular-nums text-slate-600">
                {activeStatusFilter ? `${visibleLinkedInventoryItems.length} / ${linkedInventory.items.length} 项` : `${linkedInventory.items.length} 项`}
              </span>
            ) : null}
          </div>
        </div>
        {linkedInventory && inventoryStatusOptions.length > 0 ? (
          <div className="mt-2.5">
            <InventoryStatusFilterBar
              activeStatus={activeStatusFilter}
              onSelectStatus={setActiveStatusFilter}
              options={inventoryStatusOptions}
              totalCount={linkedInventory.items.length}
            />
          </div>
        ) : null}
        {isReviewable && linkedInventory && !inventorySelectionMode ? <button className="ui-button-secondary mt-2.5 w-full" onClick={() => setInventorySelectionMode(true)} type="button">选择需要重新点货的货品</button> : null}
        {isReviewable && linkedInventory && inventorySelectionMode && visibleLinkedInventoryItems.length > 0 ? (
          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl bg-brand-50/70 px-3 py-2 text-xs">
            <span className="font-semibold text-brand-900">已选 {selectedInventoryIds.length} 项</span>
            <button
              className="rounded-lg bg-white px-2.5 py-1 font-bold text-brand-700 ring-1 ring-brand-200 hover:bg-brand-50"
              onClick={() => {
                const visibleIds = visibleLinkedInventoryItems.map((item) => item.id);
                const allVisibleSelected = visibleIds.every((id) => selectedInventoryIds.includes(id));
                setSelectedInventoryIds((current) => (
                  allVisibleSelected
                    ? current.filter((id) => !visibleIds.includes(id))
                    : Array.from(new Set([...current, ...visibleIds]))
                ));
              }}
              type="button"
            >
              {visibleLinkedInventoryItems.every((item) => selectedInventoryIds.includes(item.id))
                ? '取消全选当前'
                : `全选当前 (${visibleLinkedInventoryItems.length})`}
            </button>
          </div>
        ) : null}
        {!linkedInventory ? <FeedbackBanner className="mt-3" title="点货单尚未提交" tone="warning">员工提交关联点货单后，才可以逐项审核点货数量。</FeedbackBanner> : <div className="mt-3 space-y-2" style={{ WebkitTouchCallout: 'none' }}>{visibleLinkedInventoryItems.map((inventoryItem, visibleIndex) => {
          const product = asProductSnapshot(inventoryItem.product_snapshot);
          const selected = selectedInventoryIds.includes(inventoryItem.id);
          const rejected = rejectedInventoryIds.includes(inventoryItem.id);
          const insight = inventoryInsights.insightsByItemId[inventoryItem.id];
          const stats = insight?.stats;
          const diag = insight?.diagnosis;
          const showAlert = isAdmin && inventoryInsights.settings.anomaly_alerts_enabled && diag && diag.severity !== 'normal';
          const dragHandle = linkedInventoryReorder.getItemProps(inventoryItem.id, visibleIndex);
          const floatingClass = dragHandle.isDragging
            ? 'shadow-[0_14px_30px_-8px_rgba(15,23,42,0.24),0_4px_12px_-4px_rgba(15,23,42,0.12)] ring-2 ring-brand-500/75 bg-white'
            : '';
          const cardTone = rejected
            ? 'border-red-300 bg-red-50'
            : selected
              ? 'border-brand-400 bg-brand-50'
              : showAlert && diag.severity === 'critical'
                ? 'border-red-300 bg-red-50/75 hover:border-red-400'
                : showAlert && diag.severity === 'warning'
                  ? 'border-amber-300 bg-amber-50/75 hover:border-amber-400'
                  : 'border-slate-200 bg-white hover:border-slate-300';
          return <div key={inventoryItem.id} {...dragHandle.props}>
            <article className={`flex items-start gap-2.5 rounded-xl border p-3 select-none ${dragHandle.isDragging ? '' : 'transition'} ${inventorySelectionMode ? 'cursor-pointer' : insight ? 'cursor-pointer' : ''} ${cardTone} ${floatingClass}`} onClick={(event) => {
              if (linkedInventoryReorder.wasJustDragged()) return;
              if ((event.target as HTMLElement).closest('input, button, a')) return;
              if (inventorySelectionMode) {
                setSelectedInventoryIds((current) => current.includes(inventoryItem.id) ? current.filter((id) => id !== inventoryItem.id) : [...current, inventoryItem.id]);
              } else if (insight) {
                setSelectedInsightItemId(inventoryItem.id);
              }
            }}>
              {isReviewable && inventorySelectionMode ? <input aria-label={`选择重新点货：${product.name}`} checked={selected} className="mt-1 h-5 w-5" onChange={() => setSelectedInventoryIds((current) => current.includes(inventoryItem.id) ? current.filter((id) => id !== inventoryItem.id) : [...current, inventoryItem.id])} type="checkbox" /> : null}
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex min-w-0 items-baseline gap-1.5">
                    <b className="truncate text-sm text-slate-900">{product.name}</b>
                    <span className="truncate text-xs text-slate-400">{product.spec || '无规格'}</span>
                  </div>
                  <span className="shrink-0 text-right tabular-nums">
                    <b className="text-base text-brand-800">{inventoryItem.quantity == null ? '未填写' : inventoryItem.quantity}</b>
                    {product.count_unit ? <span className="ml-0.5 text-xs text-slate-500">{product.count_unit}</span> : null}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[11px] leading-4 tabular-nums">
                  {stats ? (
                    <span className="min-w-0 truncate text-slate-600">
                      上期 {stats.prevCount ? (stats.prevCount.converted ? formatCompactQty(stats.prevCount.convertedQuantity) : `${formatCompactQty(stats.prevCount.rawQuantity)}${stats.prevCount.rawUnit}`) : '首次'}
                      {' · '}到货 <b className={stats.hasUnconvertedArrivals ? 'text-amber-700' : 'text-brand-700'}>{formatCompactArrivalText(stats)}</b>
                      {' · '}消耗 <b className={stats.estimatedConsumption !== null && stats.estimatedConsumption < 0 ? 'text-red-700' : 'text-slate-800'}>{formatCompactQty(stats.estimatedConsumption)}</b>
                    </span>
                  ) : (
                    <span className="min-w-0 truncate text-slate-500">{product.spec || '无规格'} · {product.count_unit || '单位'}</span>
                  )}
                  <span className="flex shrink-0 items-center gap-1.5">
                    {rejected ? <span className="font-bold text-red-700">本轮驳回</span> : null}
                    {!rejected && showAlert && diag.primaryShortLabel ? (
                      <button
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold leading-none transition hover:opacity-80 ${diag.severity === 'critical' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          const primaryCode = diag.flags.find((f) => f.severity === 'critical')?.code ?? diag.flags[0]?.code ?? null;
                          if (primaryCode) setActiveStatusFilter((curr) => (curr === primaryCode ? null : primaryCode));
                        }}
                        title="点击仅查看此状态的货品"
                        type="button"
                      >
                        {diag.primaryShortLabel}
                      </button>
                    ) : !rejected && stats?.dailyConsumption !== null && stats?.dailyConsumption !== undefined ? (
                      <span className={diag?.isLowStock ? 'font-semibold text-amber-700' : 'text-slate-500'}>
                        均{formatCompactQty(stats.dailyConsumption, 1)}{stats.estimatedDaysLeft !== null ? ` · 余${formatCompactQty(stats.estimatedDaysLeft, 1)}天` : ''}
                      </span>
                    ) : null}
                  </span>
                </div>
                {inventoryItem.anomaly_reason_code ? (
                  <p className="mt-1 text-[10px] font-semibold text-sky-800">
                    员工说明：{getAnomalyReasonLabel(inventoryItem.anomaly_reason_code)}
                    {inventoryItem.anomaly_reason_note ? `（${inventoryItem.anomaly_reason_note}）` : ''}
                  </p>
                ) : null}
              </div>
            </article>
          </div>;
        })}</div>}
        {isAdmin && linkedInventory ? (
          <div className="mt-3">
            <AdminAccountabilitySection compact taskId={linkedInventory.id} />
          </div>
        ) : null}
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
        const canReview = isReviewable && answer.review_status === reviewableStatus;
        const decision = decisions[answer.item_id];
        return <div key={answer.id}>
          {showGroup ? <div className="mb-2 flex items-center gap-2 px-1"><span className="rounded-md bg-brand-600 px-2 py-1 text-xs font-bold text-white">分组 {position.groupNumber}</span><h2 className="font-bold text-slate-800">{position.groupTitle}</h2></div> : null}
          <article className={`ui-card block p-4 ${canReview ? 'cursor-pointer select-none' : ''} ${selectedIds.includes(answer.item_id) ? 'ring-2 ring-brand-500 ring-offset-1' : ''} ${decision === 'rejected' || answer.review_status === 'rejected' ? 'border-red-300 bg-red-50/20' : decision === 'approved' || answer.review_status === 'approved' ? 'border-emerald-200 bg-emerald-50/20' : answer.review_status === 'resubmitted' ? 'border-amber-300 bg-amber-50/30' : ''}`} onClick={(event) => {
            if (!canReview || (event.target as HTMLElement).closest('button, input, textarea, select, a, [role="button"]')) return;
            toggleSelected(answer.item_id);
          }}>
            <div className="flex gap-3">
              {canReview ? <input aria-label={`选择审核项目：${position.number} ${item.label}`} checked={selectedIds.includes(answer.item_id)} className="mt-1 h-5 w-5" onChange={() => toggleSelected(answer.item_id)} type="checkbox" /> : <span className="mt-0.5 inline-flex h-6 min-w-10 items-center justify-center rounded-md bg-slate-100 px-1.5 text-xs font-bold text-slate-600">{position.number}</span>}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2"><b>{canReview ? `${position.number} ${item.label}` : item.label}</b><ReviewStatusBadge decision={decision} status={answer.review_status} /></div>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-slate-600">{formatAnswer(answer.answer, item.answer_schema)}</p>
                {canReview && isProductSpecCorrection && decision === 'rejected' ? <textarea aria-label={`驳回原因：${item.label}（选填）`} className="ui-input mt-3 min-h-20 py-3" onChange={(event) => setItemNotes((current) => ({ ...current, [answer.item_id]: event.target.value }))} onClick={(event) => event.stopPropagation()} placeholder="驳回原因（选填）" value={itemNotes[answer.item_id] ?? ''} /> : null}
                <TaskReferenceImagePreview loading={referenceImageUrlsLoading} urls={referenceImageUrls[answer.item_id] ?? []} />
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
    <InventoryItemDetailModal
      insight={selectedInsightItemId ? (inventoryInsights.insightsByItemId[selectedInsightItemId] ?? null) : null}
      isAdmin={isAdmin}
      onClose={() => setSelectedInsightItemId(null)}
      open={Boolean(selectedInsightItemId && inventoryInsights.insightsByItemId[selectedInsightItemId])}
      settings={inventoryInsights.settings}
      staffNote={linkedInventory?.items.find((item) => item.id === selectedInsightItemId)?.staff_note}
      storeId={detail?.task.store_id ?? ''}
      taskId={linkedInventory?.id ?? null}
    />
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
