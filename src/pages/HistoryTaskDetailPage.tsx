import { FileSpreadsheet } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';

import { PageShell } from '../components/layout/PageShell';
import { ErrorState, LoadingState, StatusBadge } from '../components/ui/Feedback';
import { SectionCard } from '../components/ui/Surface';
import { useAuth } from '../features/auth/AuthContext';
import { loadSubmittedTaskDetailView, type HistoryTask } from '../features/history/historyService';
import { InventoryItemDetailModal } from '../features/inventory-analytics/InventoryItemDetailModal';
import { formatCompactQty } from '../features/inventory-analytics/unitConversion';
import { useInventoryPeriodInsights } from '../features/inventory-analytics/useInventoryPeriodInsights';
import { asProductSnapshot } from '../features/tasks/taskCalculations';
import type { TaskWithItems } from '../features/tasks/taskService';
import { supabase } from '../lib/supabase';
import {
  formatCompactArrivalText,
  triggerStoreInventoryCalibration,
} from '../services/inventory-analytics.service';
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
  const [onlyAnomalies, setOnlyAnomalies] = useState(false);

  const isAdmin = auth.profile?.role === 'admin';
  const isInventory = view?.detail.task.task_type === 'inventory';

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

  const visibleItems = view?.detail.items.filter((item) => {
    if (!onlyAnomalies || !showAdminAlerts) return true;
    const diag = inventoryInsights.insightsByItemId[item.id]?.diagnosis;
    return diag ? diag.severity !== 'normal' : false;
  }) ?? [];

  return <PageShell eyebrow="提交记录" title={view ? taskTypeLabel[view.detail.task.task_type] : '单据明细'} backTo={reviewBackTo || '/app/history'} contentGapClassName="gap-3">
    {status === 'loading' ? <LoadingState label="正在加载单据明细" /> : null}
    {status === 'error' ? <ErrorState message={message} onRetry={() => void load()} /> : null}
    {status === 'ready' && view ? <>
      <SectionCard className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0"><p className="text-xs font-bold text-brand-700">{view.summary.storeName}</p><h2 className="mt-1 text-xl font-bold text-slate-900">{formatDateTime(view.detail.task.submitted_at)}</h2></div>
          <StatusBadge tone="success">已提交</StatusBadge>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-4">
          <Info label={isInventory ? '点货人' : '订货人'} value={view.summary.submitterName} />
          <Info label="货品数量" value={`${view.summary.itemCount} 项`} />
          <Info label="门店" value={view.summary.storeShortName} />
          <Info label="单据编号" value={view.detail.task.id.slice(0, 8)} />
        </div>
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

      <SectionCard className="p-3 sm:p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-brand-700" />
            <h2 className="font-bold text-slate-900">货品明细</h2>
            {isInventory && inventoryInsights.context ? (
              <span className="text-[11px] text-slate-400">点击条目看详情{isAdmin ? '与 AI 分析' : ''}</span>
            ) : null}
          </div>
          {showAdminAlerts && anomalyTotal > 0 ? (
            <div className="flex items-center gap-1.5">
              <button
                className={`min-h-7 rounded-full px-2.5 text-xs font-bold ${!onlyAnomalies ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}
                onClick={() => setOnlyAnomalies(false)}
                type="button"
              >
                全部({view.detail.items.length})
              </button>
              <button
                className={`min-h-7 rounded-full px-2.5 text-xs font-bold ${onlyAnomalies ? 'bg-red-600 text-white' : 'bg-red-50 text-red-700 ring-1 ring-red-200'}`}
                onClick={() => setOnlyAnomalies(true)}
                type="button"
              >
                异常({anomalyTotal})
              </button>
            </div>
          ) : null}
        </div>
        <div className="space-y-2">
          {visibleItems.map((item, visibleIndex) => {
            const index = view.detail.items.findIndex((entry) => entry.id === item.id);
            const snapshot = asProductSnapshot(item.product_snapshot);
            const isResolvedLifecycle = item.product_action_status === 'deletion_approved' || item.product_action_status === 'archive_approved';
            const startsResolvedSection = !onlyAnomalies && isResolvedLifecycle && (visibleIndex === 0 || (visibleItems[visibleIndex - 1]?.product_action_status !== 'deletion_approved' && visibleItems[visibleIndex - 1]?.product_action_status !== 'archive_approved'));
            const actionStatus = item.product_action_status === 'deletion_requested' ? '申请删除' : item.product_action_status === 'archive_requested' ? '申请归档' : item.product_action_status === 'deletion_approved' ? '已确认删除' : item.product_action_status === 'archive_approved' ? '已确认归档' : item.product_action_status === 'deletion_ignored' ? '删除已拒绝' : item.product_action_status === 'archive_ignored' ? '归档已拒绝' : '';
            const quantity = item.status === 'no_order_needed' ? '-' : `${item.quantity ?? '-'}${item.quantity === null ? '' : ` ${snapshot.count_unit}`}`;
            const insight = isInventory ? inventoryInsights.insightsByItemId[item.id] : undefined;
            const stats = insight?.stats;
            const diag = insight?.diagnosis;
            const itemHasAlert = Boolean(showAdminAlerts && diag && diag.severity !== 'normal');
            const cardTone = isResolvedLifecycle
              ? 'border-slate-200 bg-slate-50'
              : itemHasAlert && diag?.severity === 'critical'
                ? 'border-red-300 bg-red-50/75 hover:border-red-400'
                : itemHasAlert && diag?.severity === 'warning'
                  ? 'border-amber-300 bg-amber-50/75 hover:border-amber-400'
                  : 'border-slate-200 bg-white hover:border-slate-300';

            return <div key={item.id}>
              {startsResolvedSection ? <div className="mb-2 mt-3 rounded-lg bg-slate-200/80 px-3 py-2 text-xs font-bold text-slate-700">以下为本次点货中已确认归档或删除的货品（{lifecycleItemCount}）</div> : null}
              <article
                className={`rounded-xl border p-3 transition ${insight ? 'cursor-pointer active:scale-[0.995]' : ''} ${cardTone}`}
                onClick={insight ? () => setSelectedItemId(item.id) : undefined}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <b className="text-slate-900">{index + 1}. {snapshot.name}</b>
                      {item.is_extra_item ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">本次新增</span> : null}
                    </div>
                    <p className="mt-1 truncate text-xs text-slate-500">{snapshot.spec || '无规格'}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <strong className="block text-base leading-6 tabular-nums text-slate-900">{quantity}</strong>
                    {stats ? (
                      <span className="mt-0.5 block text-[11px] leading-4 tabular-nums">
                        {itemHasAlert && diag?.primaryShortLabel ? (
                          <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold leading-none ${diag.severity === 'critical' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}>
                            {diag.primaryShortLabel}
                          </span>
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
    </> : null}
  </PageShell>;
}

function Info({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0"><p className="text-xs text-slate-500">{label}</p><p className="mt-0.5 truncate font-semibold text-slate-900" title={value}>{value}</p></div>;
}
