import { CheckSquare, Copy, FileSpreadsheet, PackageCheck, Square } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';

import { PageShell } from '../components/layout/PageShell';
import { ErrorState, LoadingState, StatusBadge } from '../components/ui/Feedback';
import { SectionCard } from '../components/ui/Surface';
import { useAuth } from '../features/auth/AuthContext';
import { loadSubmittedTaskDetailView, type HistoryTask } from '../features/history/historyService';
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
import { OrderCopyPreviewModal } from '../features/procurement/OrderCopyPreviewModal';
import {
  buildAdminOrderConfirmationCopyText,
  buildStaffOrderCopyText,
  ORDER_PLATFORM_LABELS,
  type OrderPlatformCode,
} from '../features/procurement/procurementCopyText';
import { asProductSnapshot } from '../features/tasks/taskCalculations';
import type { TaskWithItems } from '../features/tasks/taskService';
import { supabase } from '../lib/supabase';
import {
  formatCompactArrivalText,
  triggerStoreInventoryCalibration,
} from '../services/inventory-analytics.service';
import {
  confirmOrderTask,
  defaultProcurementTrackingSettings,
  loadProcurementTrackingSettings,
  type ProcurementTrackingSettings,
} from '../services/procurement.service';
import type { TaskType } from '../types/domain';

const taskTypeLabel: Record<TaskType, string> = { inventory: '点货单', order: '订货单' };

const formatDateTime = (value: string | null) => {
  if (!value) return '未记录';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};

const itemStatusLabel = (status: TaskWithItems['items'][number]['status'], taskType: TaskType) => {
  if (status === 'no_order_needed') return '无需订货';
  if (status === 'pending') return taskType === 'inventory' ? '未盘点' : '未处理';
  return taskType === 'inventory' ? '已盘点' : '已填写';
};

type DetailView = { detail: TaskWithItems; summary: HistoryTask };

export function HistoryTaskDetailPage() {
  const auth = useAuth();
  const location = useLocation();
  const { taskId = '' } = useParams();
  const [view, setView] = useState<DetailView | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [activeStatusFilter, setActiveStatusFilter] = useState<InventoryStatusFilterKey | null>(null);
  const [copyModal, setCopyModal] = useState<{ description?: string; text: string; title: string } | null>(null);
  const [trackingSettings, setTrackingSettings] = useState<ProcurementTrackingSettings>(defaultProcurementTrackingSettings);
  const [selectedOrderItemIds, setSelectedOrderItemIds] = useState<string[]>([]);
  const [orderPlatform, setOrderPlatform] = useState<OrderPlatformCode>('general');
  const [confirmingOrder, setConfirmingOrder] = useState(false);
  const [orderConfirmFeedback, setOrderConfirmFeedback] = useState<string | null>(null);

  const isAdmin = auth.profile?.role === 'admin';
  const isInventory = view?.detail.task.task_type === 'inventory';
  const isOrder = view?.detail.task.task_type === 'order';
  const isOrderConfirmed = view?.detail.task.order_review_status === 'confirmed';

  const load = useCallback(async () => {
    if (!supabase || !auth.profile || !taskId) {
      setStatus('error');
      setMessage('无法读取点货单，请重新登录后再试。');
      return;
    }
    setStatus('loading');
    try {
      setView(await loadSubmittedTaskDetailView(supabase, taskId));
      setStatus('ready');
    } catch (error) {
      setStatus('error');
      const reason = error instanceof Error ? error.message : '';
      setMessage(/<!doctype|<html|bad gateway|failed to fetch/i.test(reason)
        ? '单据服务连接暂时异常，请点击重新加载；已提交的点货记录仍然保留。'
        : reason || '点货单明细加载失败。');
    }
  }, [auth.profile, taskId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!supabase || !isOrder || !isAdmin) return;
    void loadProcurementTrackingSettings(supabase)
      .then(setTrackingSettings)
      .catch(() => undefined);
  }, [isAdmin, isOrder]);

  useEffect(() => {
    if (!view || view.detail.task.task_type !== 'order') return;
    const requested = view.detail.items.filter((item) => item.status === 'completed');
    const alreadyReviewed = view.detail.task.order_review_status === 'confirmed';
    setSelectedOrderItemIds(
      alreadyReviewed
        ? requested.filter((item) => item.order_confirmed === true).map((item) => item.id)
        : requested.map((item) => item.id),
    );
    const savedPlatform = view.detail.task.order_default_platform;
    if (savedPlatform === 'mendian_guanjia' || savedPlatform === 'taobao_ecommerce' || savedPlatform === 'other' || savedPlatform === 'general') {
      setOrderPlatform(savedPlatform);
    }
  }, [view]);

  const requestedOrderItems = useMemo(
    () => (isOrder ? (view?.detail.items.filter((item) => item.status === 'completed') ?? []) : []),
    [isOrder, view?.detail.items],
  );

  const expectedOrderDays = orderPlatform === 'mendian_guanjia'
    ? trackingSettings.mendian_guanjia_in_transit_days
    : trackingSettings.default_in_transit_days;

  const toggleOrderItemCheck = (itemId: string) => {
    setSelectedOrderItemIds((current) => (
      current.includes(itemId) ? current.filter((id) => id !== itemId) : [...current, itemId]
    ));
  };

  const openStaffOrderPreview = () => {
    if (!view) return;
    setCopyModal({
      description: '可直接一键复制后粘贴到门店微信群进行公示。',
      text: buildStaffOrderCopyText({
        items: view.detail.items,
        storeName: view.summary.storeName,
        submittedAt: view.detail.task.submitted_at,
        submitterName: view.summary.submitterName,
      }),
      title: '订货申请预览与复制',
    });
  };

  const openAdminConfirmPreview = (confirmedIds?: string[], platform?: OrderPlatformCode, days?: number) => {
    if (!view) return;
    const activePlatform = platform ?? orderPlatform;
    const activeDays = days ?? (activePlatform === 'mendian_guanjia'
      ? trackingSettings.mendian_guanjia_in_transit_days
      : trackingSettings.default_in_transit_days);
    setCopyModal({
      description: '已订货品标注 ✓，未订货品标注 ✗，可直接一键复制发微信群公示。',
      text: buildAdminOrderConfirmationCopyText({
        confirmedItemIds: confirmedIds ?? selectedOrderItemIds,
        expectedDays: activeDays,
        items: view.detail.items,
        platform: activePlatform,
        reviewedAt: view.detail.task.order_reviewed_at ?? new Date().toISOString(),
        storeName: view.summary.storeName,
      }),
      title: '采购确认公示预览（✓ / ✗）',
    });
  };

  const handleConfirmOrder = async () => {
    if (!supabase || !view || confirmingOrder) return;
    setConfirmingOrder(true);
    setOrderConfirmFeedback(null);
    try {
      const result = await confirmOrderTask(supabase, {
        confirmedItemIds: selectedOrderItemIds,
        expectedDays: expectedOrderDays,
        platform: orderPlatform,
        taskId: view.detail.task.id,
      });
      const confirmedCount = Number(result.confirmed_count ?? selectedOrderItemIds.length);
      const unconfirmedCount = Number(result.unconfirmed_count ?? (requestedOrderItems.length - selectedOrderItemIds.length));
      setOrderConfirmFeedback(`已确认订货 ${confirmedCount} 项（转入在途，最长 ${expectedOrderDays} 天内核查到货），未订 ${unconfirmedCount} 项。`);
      openAdminConfirmPreview(selectedOrderItemIds, orderPlatform, expectedOrderDays);
      window.dispatchEvent(new Event('storehub:todos-changed'));
      await load();
    } catch (error) {
      setOrderConfirmFeedback(error instanceof Error ? error.message : '确认订货失败，请重试。');
    } finally {
      setConfirmingOrder(false);
    }
  };

  const inventoryInsights = useInventoryPeriodInsights({
    enabled: Boolean(status === 'ready' && view && isInventory),
    items: view?.detail.items ?? [],
    referenceAt: view?.detail.task.submitted_at ?? null,
    storeId: view?.detail.task.store_id ?? null,
    taskId: view?.detail.task.id ?? null,
  });

  // Token-frugal periodic AI calibration check (server skips unless N cycles & min days have elapsed)
  useEffect(() => {
    if (
      !supabase
      || !isAdmin
      || !isInventory
      || !view?.detail.task.store_id
      || !inventoryInsights.context
      || !inventoryInsights.settings.periodic_calibration_enabled
      || !inventoryInsights.settings.api_key_configured
      || typeof supabase.functions?.invoke !== 'function'
    ) {
      return;
    }
    const guardKey = `storehub:inv-cal-check:${view.detail.task.store_id}`;
    try {
      if (window.sessionStorage.getItem(guardKey)) return;
      window.sessionStorage.setItem(guardKey, '1');
    } catch {
      return;
    }
    void triggerStoreInventoryCalibration(supabase, {
      force: false,
      inventoryTaskId: view.detail.task.id,
      storeId: view.detail.task.store_id,
    }).catch(() => undefined);
  }, [
    inventoryInsights.context,
    inventoryInsights.settings.api_key_configured,
    inventoryInsights.settings.periodic_calibration_enabled,
    isAdmin,
    isInventory,
    view?.detail.task.id,
    view?.detail.task.store_id,
  ]);

  const lifecycleItemCount = isInventory && view
    ? view.detail.items.filter((item) => item.product_action_status === 'deletion_approved' || item.product_action_status === 'archive_approved').length
    : 0;

  const reviewBackTo = typeof (location.state as { backTo?: unknown } | null)?.backTo === 'string'
    && /^\/app\/admin\/tasks\/[^/]+$/.test((location.state as { backTo: string }).backTo)
    ? (location.state as { backTo: string }).backTo
    : null;

  const anomalyTotal = inventoryInsights.summary.criticalCount + inventoryInsights.summary.warningCount;
  const showAdminAlerts = Boolean(isAdmin && isInventory && inventoryInsights.settings.anomaly_alerts_enabled);

  const viewOrder = useInventoryViewOrder(view?.detail.task.store_id, Boolean(isInventory));

  const { activeOrderedItems, resolvedLifecycleItems } = useMemo(() => {
    const source = view?.detail.items ?? [];
    if (!isInventory) {
      return { activeOrderedItems: source, resolvedLifecycleItems: [] as typeof source };
    }
    const active: typeof source = [];
    const resolved: typeof source = [];
    for (const item of source) {
      if (item.product_action_status === 'deletion_approved' || item.product_action_status === 'archive_approved') {
        resolved.push(item);
      } else {
        active.push(item);
      }
    }
    return {
      activeOrderedItems: applyInventoryViewOrder(active, viewOrder.orderedKeys, viewOrder.pinnedKeys),
      resolvedLifecycleItems: resolved,
    };
  }, [isInventory, view?.detail.items, viewOrder.orderedKeys, viewOrder.pinnedKeys]);

  const statusFilterOptions = useMemo(() => {
    if (!isInventory || !showAdminAlerts || !view) return [];
    return buildInventoryStatusFilterOptions(
      view.detail.items.map((item) => item.id),
      inventoryInsights.insightsByItemId,
    );
  }, [inventoryInsights.insightsByItemId, isInventory, showAdminAlerts, view]);

  const visibleActiveItems = useMemo(() => activeOrderedItems.filter((item) => {
    if (!activeStatusFilter || !showAdminAlerts) return true;
    return matchesInventoryStatusFilter(inventoryInsights.insightsByItemId[item.id], activeStatusFilter);
  }), [activeOrderedItems, activeStatusFilter, inventoryInsights.insightsByItemId, showAdminAlerts]);

  const visibleResolvedItems = useMemo(() => resolvedLifecycleItems.filter((item) => {
    if (!activeStatusFilter || !showAdminAlerts) return true;
    return matchesInventoryStatusFilter(inventoryInsights.insightsByItemId[item.id], activeStatusFilter);
  }), [activeStatusFilter, inventoryInsights.insightsByItemId, resolvedLifecycleItems, showAdminAlerts]);

  const visibleActiveIds = useMemo(() => visibleActiveItems.map((item) => item.id), [visibleActiveItems]);

  const dragReorder = useLongPressReorder({
    enabled: Boolean(isInventory && visibleActiveItems.length > 1),
    itemIds: visibleActiveIds,
    onReorder: (fromIndex, toIndex) => {
      viewOrder.reorderVisibleItems(visibleActiveItems, fromIndex, toIndex);
    },
  });

  return <PageShell eyebrow="提交记录" title={view ? taskTypeLabel[view.detail.task.task_type] : '单据明细'} backTo={reviewBackTo || '/app/history'} contentGapClassName="gap-3">
    {status === 'loading' ? <LoadingState label="正在加载单据明细" /> : null}
    {status === 'error' ? <ErrorState message={message} onRetry={() => void load()} /> : null}
    {status === 'ready' && view ? <>
      <SectionCard className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0"><p className="text-xs font-bold text-brand-700">{view.summary.storeName}</p><h2 className="mt-1 text-xl font-bold text-slate-900">{formatDateTime(view.detail.task.submitted_at)}</h2></div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
            {isOrder ? (
              <StatusBadge tone={isOrderConfirmed ? 'success' : 'warning'}>
                {isOrderConfirmed ? '已确认采购 · 在途追踪中' : '待管理员确认采购'}
              </StatusBadge>
            ) : (
              <StatusBadge tone="success">已提交</StatusBadge>
            )}
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-4">
          <Info label={isInventory ? '点货人' : '订货人'} value={view.summary.submitterName} />
          <Info label="货品数量" value={`${isOrder ? requestedOrderItems.length : view.summary.itemCount} 项`} />
          <Info label="门店" value={view.summary.storeShortName} />
          <Info label="单据编号" value={view.detail.task.id.slice(0, 8)} />
        </div>
        {isOrder ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className="ui-button-secondary min-h-9 gap-1.5 px-3 text-xs"
              onClick={openStaffOrderPreview}
              type="button"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              预览并复制订货申请
            </button>
            {isAdmin && isOrderConfirmed ? (
              <button
                className="ui-button-primary min-h-9 gap-1.5 px-3 text-xs"
                onClick={() => openAdminConfirmPreview()}
                type="button"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                复制确认公示（✓/✗）
              </button>
            ) : null}
          </div>
        ) : null}
        {isInventory && inventoryInsights.context ? (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-brand-50/50 px-3 py-2 text-xs text-slate-600 tabular-nums">
            <span>
              {inventoryInsights.summary.periodDays !== null ? `本周期约 ${formatCompactQty(inventoryInsights.summary.periodDays, 1)} 天` : '首次盘点周期'}
              {' · '}匹配上期 {inventoryInsights.summary.matchedPriorCount} 项
              {' · '}期间到货 {inventoryInsights.summary.arrivalItemCount} 项
              {inventoryInsights.summary.periodRevenueAmount !== null ? ` · 同期营收 ¥${Math.round(inventoryInsights.summary.periodRevenueAmount).toLocaleString('zh-CN')}` : ''}
            </span>
            {showAdminAlerts && anomalyTotal > 0 ? (
              <span className="font-bold text-red-700">
                {inventoryInsights.summary.criticalCount > 0 ? `高危 ${inventoryInsights.summary.criticalCount}` : ''}
                {inventoryInsights.summary.criticalCount > 0 && inventoryInsights.summary.warningCount > 0 ? ' · ' : ''}
                {inventoryInsights.summary.warningCount > 0 ? `关注 ${inventoryInsights.summary.warningCount}` : ''}
              </span>
            ) : null}
          </div>
        ) : null}
      </SectionCard>

      {isOrder && isAdmin ? (
        <SectionCard className="border-brand-200/80 bg-brand-50/35 p-3.5 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PackageCheck className="h-4 w-4 text-brand-700" aria-hidden="true" />
              <h2 className="text-sm font-bold text-slate-900">采购确认与在途登记（勾选已订货品）</h2>
            </div>
            <span className="text-xs font-bold text-brand-800 tabular-nums">
              已勾 {selectedOrderItemIds.length} / {requestedOrderItems.length} 项
            </span>
          </div>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            在下方逐条勾选本次实际已下单的货品，未订的不勾。提交后勾中货品自动进入在途追踪，并生成带 ✓ / ✗ 的群公示内容一键复制。
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {(['general', 'mendian_guanjia', 'taobao_ecommerce'] as OrderPlatformCode[]).map((code) => {
              const days = code === 'mendian_guanjia'
                ? trackingSettings.mendian_guanjia_in_transit_days
                : trackingSettings.default_in_transit_days;
              return (
                <button
                  className={`rounded-full px-3 py-1 text-xs font-bold transition ${orderPlatform === code ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}
                  key={code}
                  onClick={() => setOrderPlatform(code)}
                  type="button"
                >
                  {ORDER_PLATFORM_LABELS[code]}（{days}天）
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
              onClick={() => setSelectedOrderItemIds(requestedOrderItems.map((item) => item.id))}
              type="button"
            >
              全选已订
            </button>
            <button
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
              onClick={() => setSelectedOrderItemIds([])}
              type="button"
            >
              全部取消
            </button>
            <button
              className="ui-button-primary ml-auto min-h-9 px-4 text-xs"
              disabled={confirmingOrder || requestedOrderItems.length === 0}
              onClick={() => void handleConfirmOrder()}
              type="button"
            >
              {confirmingOrder ? '正在提交…' : isOrderConfirmed ? '更新已订勾选并生成公示' : '确认已订并转入在途'}
            </button>
          </div>
          {orderConfirmFeedback ? (
            <p className="mt-2.5 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-brand-800">{orderConfirmFeedback}</p>
          ) : null}
        </SectionCard>
      ) : null}

      {isInventory && isAdmin ? (
        <AdminAccountabilitySection compact taskId={view.detail.task.id} />
      ) : null}

      <SectionCard className="p-3 sm:p-4">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 shrink-0 text-brand-700" />
            <h2 className="shrink-0 font-bold text-slate-900">货品明细</h2>
            {isInventory ? (
              <span className="truncate text-[11px] text-slate-400">
                {dragReorder.isDragging ? '上下拖动调整顺序，松手保存' : `长按拖动调序${inventoryInsights.context ? ` · 点击看详情${isAdmin ? '与AI分析' : ''}` : ''}`}
              </span>
            ) : null}
          </div>
          {isInventory && activeStatusFilter ? (
            <span className="shrink-0 text-[11px] font-semibold tabular-nums text-slate-500">
              显示 {visibleActiveItems.length + visibleResolvedItems.length} / {view.detail.items.length} 项
            </span>
          ) : null}
        </div>
        {isInventory && showAdminAlerts && statusFilterOptions.length > 0 ? (
          <InventoryStatusFilterBar
            activeStatus={activeStatusFilter}
            onSelectStatus={setActiveStatusFilter}
            options={statusFilterOptions}
            totalCount={view.detail.items.length}
          />
        ) : null}
        <div className="space-y-2" style={isInventory ? { WebkitTouchCallout: 'none' } : undefined}>
          {visibleActiveItems.map((item, activeIndex) => {
            const snapshot = asProductSnapshot(item.product_snapshot);
            const actionStatus = item.product_action_status === 'deletion_requested' ? '申请删除' : item.product_action_status === 'archive_requested' ? '申请归档' : item.product_action_status === 'deletion_approved' ? '已确认删除' : item.product_action_status === 'archive_approved' ? '已确认归档' : item.product_action_status === 'deletion_ignored' ? '删除已拒绝' : item.product_action_status === 'archive_ignored' ? '归档已拒绝' : '';
            const quantity = item.status === 'no_order_needed'
              ? '-'
              : item.quantity === null
                ? (isOrder ? '未填数量' : '-')
                : `${item.quantity} ${snapshot.count_unit}`;
            const orderCheckable = Boolean(isOrder && isAdmin && item.status === 'completed');
            const orderChecked = orderCheckable ? selectedOrderItemIds.includes(item.id) : item.order_confirmed === true;
            const insight = isInventory ? inventoryInsights.insightsByItemId[item.id] : undefined;
            const stats = insight?.stats;
            const diag = insight?.diagnosis;
            const itemHasAlert = Boolean(showAdminAlerts && diag && diag.severity !== 'normal');
            const dragHandle = isInventory ? dragReorder.getItemProps(item.id, activeIndex) : null;
            const floatingClass = dragHandle?.isDragging
              ? 'shadow-[0_14px_30px_-8px_rgba(15,23,42,0.24),0_4px_12px_-4px_rgba(15,23,42,0.12)] ring-2 ring-brand-500/75 bg-white'
              : '';
            const cardTone = itemHasAlert && diag?.severity === 'critical'
              ? 'border-red-300 bg-red-50/75 hover:border-red-400'
              : itemHasAlert && diag?.severity === 'warning'
                ? 'border-amber-300 bg-amber-50/75 hover:border-amber-400'
                : orderCheckable && orderChecked
                  ? 'border-brand-300 bg-brand-50/35 hover:border-brand-400'
                  : 'border-slate-200 bg-white hover:border-slate-300';

            return <div key={item.id} {...(dragHandle?.props ?? {})}>
              <article
                className={`rounded-xl border p-3 select-none ${dragHandle?.isDragging ? '' : 'transition'} ${insight || orderCheckable ? 'cursor-pointer' : ''} ${cardTone} ${floatingClass}`}
                onClick={() => {
                  if (dragReorder.wasJustDragged()) return;
                  if (orderCheckable) {
                    toggleOrderItemCheck(item.id);
                    return;
                  }
                  if (insight) setSelectedItemId(item.id);
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    {orderCheckable ? (
                      <span className={`mt-0.5 shrink-0 ${orderChecked ? 'text-brand-600' : 'text-slate-300'}`} aria-hidden="true">
                        {orderChecked ? <CheckSquare className="h-5 w-5" /> : <Square className="h-5 w-5" />}
                      </span>
                    ) : null}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <b className="text-slate-900">{activeIndex + 1}. {snapshot.name}</b>
                        {item.is_extra_item ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">本次新增</span> : null}
                        {isOrder && item.status === 'completed' && (isOrderConfirmed || orderCheckable) ? (
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${orderChecked ? 'bg-brand-100 text-brand-800' : 'bg-slate-100 text-slate-500'}`}>
                            {orderChecked ? '已订 ✓' : '未订 ✗'}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 truncate text-xs text-slate-500">{snapshot.spec || '无规格'}</p>
                      {isInventory && item.anomaly_reason_code ? (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800">
                            员工说明：{getAnomalyReasonLabel(item.anomaly_reason_code)}
                            {item.anomaly_reason_note ? `（${item.anomaly_reason_note}）` : ''}
                          </span>
                          {item.exclude_from_baseline ? (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">已隔离出消耗基准</span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <strong className="block text-base leading-6 tabular-nums text-slate-900">{quantity}</strong>
                    {stats ? (
                      <span className="mt-0.5 block text-[11px] leading-4 tabular-nums">
                        {itemHasAlert && diag?.primaryShortLabel ? (
                          <button
                            className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold leading-none transition hover:opacity-80 ${diag.severity === 'critical' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}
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
                        ) : stats.dailyConsumption !== null ? (
                          <span className={diag?.isLowStock ? 'font-semibold text-amber-700' : 'text-slate-500'}>
                            日均{formatCompactQty(stats.dailyConsumption, 1)}{stats.estimatedDaysLeft !== null ? ` · 余${formatCompactQty(stats.estimatedDaysLeft, 1)}天` : ''}
                          </span>
                        ) : (
                          <span className="text-slate-400">{actionStatus || itemStatusLabel(item.status, view.detail.task.task_type)}</span>
                        )}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-100/80 pt-2 text-[11px] leading-4 tabular-nums">
                  {stats ? (
                    <>
                      <span className="min-w-0 truncate text-slate-600">
                        上期 {stats.prevCount ? (stats.prevCount.converted ? formatCompactQty(stats.prevCount.convertedQuantity) : `${formatCompactQty(stats.prevCount.rawQuantity)}${stats.prevCount.rawUnit}`) : '首次'}
                        {' · '}到货 <b className={stats.hasUnconvertedArrivals ? 'text-amber-700' : 'text-brand-700'}>{formatCompactArrivalText(stats)}</b>
                        {' · '}消耗 <b className={stats.estimatedConsumption !== null && stats.estimatedConsumption < 0 ? 'text-red-700' : 'text-slate-800'}>{formatCompactQty(stats.estimatedConsumption)}</b>
                      </span>
                      <span className="max-w-[40%] shrink-0 truncate text-right text-slate-500">
                        {item.staff_note || actionStatus || (item.status === 'pending' ? '未盘点' : item.is_extra_item ? '本次新增' : '详情 ›')}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="font-semibold text-brand-700">{actionStatus || itemStatusLabel(item.status, view.detail.task.task_type)}</span>
                      <span className="min-w-0 truncate text-right text-slate-500">{item.staff_note || (item.is_extra_item ? '本次新增货品' : '无备注')}</span>
                    </>
                  )}
                </div>
              </article>
            </div>;
          })}
          {visibleResolvedItems.length > 0 && !activeStatusFilter ? (
            <div className="mb-2 mt-3 rounded-lg bg-slate-200/80 px-3 py-2 text-xs font-bold text-slate-700">
              以下为本次点货中已确认归档或删除的货品（{lifecycleItemCount}）
            </div>
          ) : null}
          {visibleResolvedItems.map((item, resolvedIndex) => {
            const snapshot = asProductSnapshot(item.product_snapshot);
            const actionStatus = item.product_action_status === 'deletion_approved' ? '已确认删除' : '已确认归档';
            const quantity = item.status === 'no_order_needed' ? '-' : `${item.quantity ?? '-'}${item.quantity === null ? '' : ` ${snapshot.count_unit}`}`;
            const insight = isInventory ? inventoryInsights.insightsByItemId[item.id] : undefined;
            return <div key={item.id}>
              <article
                className={`rounded-xl border border-slate-200 bg-slate-50 p-3 transition ${insight ? 'cursor-pointer' : ''}`}
                onClick={insight ? () => setSelectedItemId(item.id) : undefined}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <b className="text-slate-900">{visibleActiveItems.length + resolvedIndex + 1}. {snapshot.name}</b>
                    </div>
                    <p className="mt-1 truncate text-xs text-slate-500">{snapshot.spec || '无规格'}</p>
                  </div>
                  <strong className="shrink-0 text-base leading-6 tabular-nums text-slate-900">{quantity}</strong>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-100/80 pt-2 text-[11px] leading-4">
                  <span className="font-semibold text-brand-700">{actionStatus}</span>
                  <span className="min-w-0 truncate text-right text-slate-500">{item.staff_note || '无备注'}</span>
                </div>
              </article>
            </div>;
          })}
        </div>
      </SectionCard>

      <InventoryItemDetailModal
        insight={selectedItemId ? (inventoryInsights.insightsByItemId[selectedItemId] ?? null) : null}
        isAdmin={isAdmin}
        onClose={() => setSelectedItemId(null)}
        open={Boolean(selectedItemId && inventoryInsights.insightsByItemId[selectedItemId])}
        settings={inventoryInsights.settings}
        staffNote={view.detail.items.find((item) => item.id === selectedItemId)?.staff_note}
        storeId={view.detail.task.store_id}
        taskId={view.detail.task.id}
      />

      <OrderCopyPreviewModal
        description={copyModal?.description}
        onClose={() => setCopyModal(null)}
        open={Boolean(copyModal)}
        text={copyModal?.text ?? ''}
        title={copyModal?.title ?? '预览与复制'}
      />
    </> : null}
  </PageShell>;
}

function Info({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0"><p className="text-xs text-slate-500">{label}</p><p className="mt-0.5 truncate font-semibold text-slate-900" title={value}>{value}</p></div>;
}
