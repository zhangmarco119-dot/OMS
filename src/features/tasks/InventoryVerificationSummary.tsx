import { AlertCircle, AlertTriangle, Archive, CheckCircle2, ChevronDown, ChevronUp, Truck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import {
  STAFF_ANOMALY_REASON_OPTIONS,
  type InventoryAnomalyReasonCode,
} from '../inventory-analytics/anomalyResolution';
import { formatCompactQty } from '../inventory-analytics/unitConversion';
import type { InventoryItemInsight } from '../inventory-analytics/useInventoryPeriodInsights';
import { asProductSnapshot, normalizeQuantityInput, type TaskItemRow } from './taskCalculations';
import { formatCompactArrivalText } from '../../services/inventory-analytics.service';

export interface ItemAnomalyResolutionDraft {
  reasonCode: InventoryAnomalyReasonCode;
  reasonNote: string;
}

interface InventoryVerificationSummaryProps {
  canRequestArchive: boolean;
  insightsByItemId: Record<string, InventoryItemInsight>;
  inventoryRecountOnly: boolean;
  isSubmitting: boolean;
  items: TaskItemRow[];
  linkedV2TaskId: string | null;
  onAddExtra: () => void;
  onBackToEdit: () => void;
  onJumpToItem: (itemId: string) => void;
  onReturnToLinkedTask?: () => void;
  onSubmit: (payload: {
    archiveItemIds: string[];
    resolutions: Record<string, ItemAnomalyResolutionDraft>;
  }) => void;
  onUpdateItemQuantity: (item: TaskItemRow, quantity: number) => Promise<void>;
  pendingCount: number;
  processedCount: number;
  resolutions: Record<string, ItemAnomalyResolutionDraft>;
  selectedArchiveIds: string[];
  setResolutions: React.Dispatch<React.SetStateAction<Record<string, ItemAnomalyResolutionDraft>>>;
  setSelectedArchiveIds: React.Dispatch<React.SetStateAction<string[]>>;
  submitMessage: string | null;
  submitted: boolean;
  totalCount: number;
}

export function InventoryVerificationSummary({
  canRequestArchive,
  insightsByItemId,
  inventoryRecountOnly,
  isSubmitting,
  items,
  linkedV2TaskId,
  onAddExtra,
  onBackToEdit,
  onJumpToItem,
  onReturnToLinkedTask,
  onSubmit,
  onUpdateItemQuantity,
  pendingCount,
  processedCount,
  resolutions,
  selectedArchiveIds,
  setResolutions,
  setSelectedArchiveIds,
  submitMessage,
  submitted,
  totalCount,
}: InventoryVerificationSummaryProps) {
  const [editingQtyById, setEditingQtyById] = useState<Record<string, string>>({});
  const [savingQtyId, setSavingQtyId] = useState<string | null>(null);
  const [qtyErrorById, setQtyErrorById] = useState<Record<string, string>>({});
  const [warningsAckedAll, setWarningsAckedAll] = useState(false);
  const [showWarnings, setShowWarnings] = useState(true);
  const [showZeroArchive, setShowZeroArchive] = useState(false);

  const { criticalItems, warningItems, zeroArchiveCandidates } = useMemo(() => {
    const critical: Array<{ insight: InventoryItemInsight; item: TaskItemRow }> = [];
    const warning: Array<{ insight: InventoryItemInsight; item: TaskItemRow }> = [];
    const zeros: Array<{ consecutiveZero: boolean; item: TaskItemRow }> = [];

    for (const item of items) {
      const insight = insightsByItemId[item.id];
      const locked = item.product_action_status === 'deletion_requested'
        || item.product_action_status === 'deletion_approved'
        || item.product_action_status === 'archive_requested'
        || item.product_action_status === 'archive_approved';

      if (insight && !locked) {
        if (insight.diagnosis.severity === 'critical') {
          critical.push({ insight, item });
        } else if (insight.diagnosis.severity === 'warning' && item.quantity !== null) {
          warning.push({ insight, item });
        }
      }

      if (!inventoryRecountOnly && !locked && item.product_id && item.quantity === 0) {
        const prevQty = insight?.stats.prevCount?.converted
          ? insight.stats.prevCount.convertedQuantity
          : insight?.stats.prevCount?.rawQuantity ?? null;
        zeros.push({ consecutiveZero: prevQty === 0, item });
      }
    }

    zeros.sort((a, b) => Number(b.consecutiveZero) - Number(a.consecutiveZero));
    return { criticalItems: critical, warningItems: warning, zeroArchiveCandidates: zeros };
  }, [insightsByItemId, inventoryRecountOnly, items]);

  const isResolutionComplete = (itemId: string) => {
    const res = resolutions[itemId];
    if (!res) return false;
    const option = STAFF_ANOMALY_REASON_OPTIONS.find((opt) => opt.code === res.reasonCode);
    if (!option) return false;
    if (option.requiresNote && !res.reasonNote.trim()) return false;
    return true;
  };

  const unresolvedCriticalCount = criticalItems.filter(({ item }) => !isResolutionComplete(item.id)).length;
  const unresolvedWarningCount = warningsAckedAll
    ? 0
    : warningItems.filter(({ item }) => !isResolutionComplete(item.id)).length;

  const canSubmit = !isSubmitting && unresolvedCriticalCount === 0;

  const saveInlineQuantity = async (item: TaskItemRow) => {
    const raw = editingQtyById[item.id];
    if (raw === undefined) return;
    try {
      const parsed = normalizeQuantityInput(raw);
      if (parsed === null) {
        setQtyErrorById((curr) => ({ ...curr, [item.id]: '请输入有效数量' }));
        return;
      }
      setSavingQtyId(item.id);
      setQtyErrorById((curr) => {
        const next = { ...curr };
        delete next[item.id];
        return next;
      });
      await onUpdateItemQuantity(item, parsed);
      setEditingQtyById((curr) => {
        const next = { ...curr };
        delete next[item.id];
        return next;
      });
    } catch (error) {
      setQtyErrorById((curr) => ({ ...curr, [item.id]: error instanceof Error ? error.message : '修改失败' }));
    } finally {
      setSavingQtyId(null);
    }
  };

  const pickReason = (itemId: string, reasonCode: InventoryAnomalyReasonCode) => {
    setResolutions((curr) => ({
      ...curr,
      [itemId]: {
        reasonCode,
        reasonNote: curr[itemId]?.reasonNote ?? '',
      },
    }));
  };

  const updateReasonNote = (itemId: string, reasonNote: string) => {
    setResolutions((curr) => {
      const existing = curr[itemId];
      if (!existing) return curr;
      return {
        ...curr,
        [itemId]: { ...existing, reasonNote },
      };
    });
  };

  const toggleArchiveCandidate = (itemId: string) => {
    setSelectedArchiveIds((curr) => (
      curr.includes(itemId) ? curr.filter((id) => id !== itemId) : [...curr, itemId]
    ));
  };

  return (
    <div className="space-y-3">
      <section className="rounded-2xl bg-white p-4 text-center shadow-sm sm:p-5">
        <CheckCircle2 className={`mx-auto h-11 w-11 ${unresolvedCriticalCount > 0 ? 'text-amber-500' : 'text-brand-600'}`} aria-hidden="true" />
        <p className="mt-2 text-xs font-semibold text-brand-700">盘点提交前核验</p>
        <h2 className="mt-1 text-lg font-bold text-slate-900">
          {unresolvedCriticalCount > 0
            ? `发现 ${unresolvedCriticalCount} 项高危数据异常，核对或说明原因后即可提交`
            : pendingCount > 0
              ? `还有 ${pendingCount} 项未盘点，可以直接提交或返回继续盘点`
              : '本次盘点数据核验已就绪'}
        </h2>
        <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
          <div className="rounded-xl bg-slate-50 p-2.5"><p className="text-[11px] text-slate-500">总数</p><p className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">{totalCount}</p></div>
          <div className="rounded-xl bg-brand-50/70 p-2.5"><p className="text-[11px] text-brand-700">已盘点</p><p className="mt-0.5 text-xl font-bold tabular-nums text-brand-700">{processedCount}</p></div>
          <div className="rounded-xl bg-slate-50 p-2.5"><p className="text-[11px] text-slate-500">未盘点</p><p className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">{pendingCount}</p></div>
        </div>
      </section>

      {/* Group 1: Critical Anomalies (Mandatory) */}
      {criticalItems.length > 0 ? (
        <section className="rounded-2xl border border-red-200 bg-white p-3.5 shadow-sm sm:p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-red-700">
              <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
              <h3 className="text-sm font-bold">【必须处理】高危异常项（{criticalItems.length} 项）</h3>
            </div>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${unresolvedCriticalCount === 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
              {unresolvedCriticalCount === 0 ? '已全部核验 ✓' : `待处理 ${unresolvedCriticalCount} 项`}
            </span>
          </div>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            如发现填错数字或单位，可直接在此改数量（改回正常自动消除）；若现场确认无误，请选择差异原因以便后台维护台账。
          </p>

          <div className="mt-3 space-y-3">
            {criticalItems.map(({ insight, item }) => {
              const snap = asProductSnapshot(item.product_snapshot);
              const resolution = resolutions[item.id];
              const complete = isResolutionComplete(item.id);
              const editingValue = editingQtyById[item.id];
              const selectedOption = STAFF_ANOMALY_REASON_OPTIONS.find((opt) => opt.code === resolution?.reasonCode);
              const hasInTransit = insight.stats.activeInTransit.length > 0;

              return (
                <article
                  className={`rounded-xl border p-3 text-left ${complete ? 'border-emerald-200 bg-emerald-50/20' : 'border-red-200 bg-red-50/35'}`}
                  key={item.id}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <b className="text-sm text-slate-900">{snap.name}</b>
                        <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                          {insight.diagnosis.primaryShortLabel || '异常'}
                        </span>
                        {complete ? <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">已说明 ✓</span> : null}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                        上期 {insight.stats.prevCount ? formatCompactQty(insight.stats.prevCount.converted ? insight.stats.prevCount.convertedQuantity : insight.stats.prevCount.rawQuantity) : '首次'}
                        {' · '}到货 {formatCompactArrivalText(insight.stats)}
                        {' · '}本次 <b>{item.quantity ?? '未填'}{snap.count_unit}</b>
                        {' · '}消耗 <b className="text-red-700">{formatCompactQty(insight.stats.estimatedConsumption)}</b>
                      </p>
                    </div>
                    <button
                      className="shrink-0 text-xs font-semibold text-brand-700 underline"
                      onClick={() => onJumpToItem(item.id)}
                      type="button"
                    >
                      去卡片
                    </button>
                  </div>

                  {insight.diagnosis.primaryReason ? (
                    <p className="mt-1.5 rounded-lg bg-white/85 px-2.5 py-1.5 text-xs leading-5 text-red-800">
                      {insight.diagnosis.primaryReason}
                    </p>
                  ) : null}

                  {hasInTransit ? (
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950">
                      <span className="flex items-center gap-1.5 font-semibold">
                        <Truck className="h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
                        该货品有 {insight.stats.activeInTransit.length} 笔在途记录尚未登记到货
                      </span>
                      <Link
                        className="rounded-md bg-amber-600 px-2 py-0.5 text-[11px] font-bold text-white"
                        to={`/app/arrivals?inTransitId=${encodeURIComponent(insight.stats.activeInTransit[0].id)}`}
                      >
                        去补登到货
                      </Link>
                    </div>
                  ) : null}

                  {/* Quick inline quantity correction */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold text-slate-600">修正数量：</span>
                    <input
                      aria-label={`修正 ${snap.name} 数量`}
                      className="min-h-8 w-24 rounded-lg border border-slate-200 bg-white px-2 text-center text-sm font-bold text-slate-900 outline-none focus:border-brand-500"
                      inputMode="decimal"
                      min="0"
                      onChange={(e) => setEditingQtyById((curr) => ({ ...curr, [item.id]: e.target.value }))}
                      type="number"
                      value={editingValue ?? (item.quantity === null ? '' : String(item.quantity))}
                    />
                    <span className="text-xs text-slate-500">{snap.count_unit}</span>
                    {editingValue !== undefined && editingValue !== String(item.quantity ?? '') ? (
                      <button
                        className="rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-bold text-white disabled:opacity-50"
                        disabled={savingQtyId === item.id}
                        onClick={() => void saveInlineQuantity(item)}
                        type="button"
                      >
                        {savingQtyId === item.id ? '保存中…' : '保存修正'}
                      </button>
                    ) : null}
                  </div>
                  {qtyErrorById[item.id] ? <p className="mt-1 text-[11px] text-red-700">{qtyErrorById[item.id]}</p> : null}

                  {/* Neutral reason selector */}
                  <div className="mt-2.5 border-t border-slate-200/70 pt-2">
                    <p className="text-[11px] font-semibold text-slate-600">若确认数量无误，请选择原因：</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {STAFF_ANOMALY_REASON_OPTIONS.map((option) => {
                        const active = resolution?.reasonCode === option.code;
                        return (
                          <button
                            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                              active
                                ? 'bg-brand-600 text-white shadow-sm'
                                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
                            }`}
                            key={option.code}
                            onClick={() => pickReason(item.id, option.code)}
                            type="button"
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                    {selectedOption ? (
                      <div className="mt-2 space-y-1.5">
                        <p className="text-[11px] text-slate-500">{selectedOption.helperText}</p>
                        <input
                          className="ui-input min-h-9 bg-white py-1.5 text-xs"
                          onChange={(e) => updateReasonNote(item.id, e.target.value)}
                          placeholder={selectedOption.requiresNote ? '请简短说明具体情况（必填）' : '补充说明（选填）'}
                          value={resolution?.reasonNote ?? ''}
                        />
                      </div>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Group 2: Warning Anomalies (Advisory + One-tap batch confirm) */}
      {warningItems.length > 0 ? (
        <section className="rounded-2xl border border-amber-200 bg-white p-3.5 shadow-sm sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              className="flex items-center gap-2 text-left text-amber-800"
              onClick={() => setShowWarnings((c) => !c)}
              type="button"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="text-sm font-bold">【建议复核】一般关注项（{warningItems.length} 项）</span>
              {showWarnings ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
            <button
              className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition ${
                warningsAckedAll || unresolvedWarningCount === 0
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-amber-100 text-amber-900 hover:bg-amber-200'
              }`}
              onClick={() => {
                setWarningsAckedAll(true);
                setShowWarnings(false);
              }}
              type="button"
            >
              {warningsAckedAll || unresolvedWarningCount === 0 ? '已全部确认无误 ✓' : '全部确认无误'}
            </button>
          </div>

          {showWarnings ? (
            <div className="mt-2.5 space-y-2">
              {warningItems.map(({ insight, item }) => {
                const snap = asProductSnapshot(item.product_snapshot);
                const resolution = resolutions[item.id];
                return (
                  <div className="rounded-xl border border-amber-100 bg-amber-50/35 p-2.5 text-left text-xs" key={item.id}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <b className="text-slate-900">{snap.name}</b>
                        <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                          {insight.diagnosis.primaryShortLabel}
                        </span>
                        <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                          本次 {item.quantity}{snap.count_unit} · 消耗 {formatCompactQty(insight.stats.estimatedConsumption)}
                        </p>
                      </div>
                      <button
                        className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700"
                        onClick={() => onJumpToItem(item.id)}
                        type="button"
                      >
                        去复核
                      </button>
                    </div>
                    {resolution ? (
                      <p className="mt-1 text-[11px] font-semibold text-brand-700">
                        已备注原因：{STAFF_ANOMALY_REASON_OPTIONS.find((o) => o.code === resolution.reasonCode)?.label}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Group 3: Zero-Quantity Archive Suggestions (Optional) */}
      {canRequestArchive && zeroArchiveCandidates.length > 0 ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
          <button
            className="flex w-full items-center justify-between gap-2 text-left"
            onClick={() => setShowZeroArchive((c) => !c)}
            type="button"
          >
            <span className="flex min-w-0 items-center gap-2 text-sm font-bold text-slate-800">
              <Archive className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              <span className="truncate">
                本次盘点为 0（{zeroArchiveCandidates.length} 项{zeroArchiveCandidates.some((z) => z.consecutiveZero) ? ` · 含 ${zeroArchiveCandidates.filter((z) => z.consecutiveZero).length} 项连续两期为0` : ''}）
              </span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-brand-700">
              {selectedArchiveIds.length > 0 ? `已选归档 ${selectedArchiveIds.length} 项` : '顺手归档停用品'}
              {showZeroArchive ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </span>
          </button>

          {showZeroArchive ? (
            <div className="mt-2.5 space-y-1.5 border-t border-slate-100 pt-2.5 text-left">
              <p className="text-[11px] text-slate-500">勾选以后不再使用的货品，提交盘点时将顺手提交归档申请（不勾选则保持正常在用，后续如有到货会自动恢复）。</p>
              <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                {zeroArchiveCandidates.map(({ consecutiveZero, item }) => {
                  const snap = asProductSnapshot(item.product_snapshot);
                  const checked = selectedArchiveIds.includes(item.id);
                  return (
                    <label
                      className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${checked ? 'border-amber-300 bg-amber-50/60' : 'border-slate-200 bg-slate-50/50'}`}
                      key={item.id}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <input
                          checked={checked}
                          className="h-4 w-4 shrink-0 accent-amber-600"
                          onChange={() => toggleArchiveCandidate(item.id)}
                          type="checkbox"
                        />
                        <span className="truncate font-semibold text-slate-800">{snap.name}</span>
                      </span>
                      {consecutiveZero ? (
                        <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">连续两期为0</span>
                      ) : (
                        <span className="shrink-0 text-[11px] text-slate-400">本次为0</span>
                      )}
                    </label>
                  );
                })}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Action Buttons */}
      <section className="rounded-2xl bg-white p-4 shadow-sm">
        <div className={`grid gap-2.5 ${inventoryRecountOnly ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
          <button className="min-h-12 rounded-xl border border-slate-200 px-4 font-semibold text-slate-700" onClick={onBackToEdit} type="button">
            返回修改
          </button>
          {!inventoryRecountOnly ? (
            <button className="min-h-12 rounded-xl border border-slate-200 px-4 font-semibold text-slate-700" onClick={onAddExtra} type="button">
              继续新增货品
            </button>
          ) : null}
          <button
            className="min-h-12 rounded-xl bg-brand-600 px-4 font-semibold text-white disabled:bg-slate-300 disabled:text-slate-500"
            disabled={!canSubmit}
            onClick={() => onSubmit({ archiveItemIds: selectedArchiveIds, resolutions })}
            type="button"
          >
            {isSubmitting
              ? '正在提交…'
              : unresolvedCriticalCount > 0
                ? `请先处理 ${unresolvedCriticalCount} 项高危异常`
                : submitted
                  ? '已提交盘点'
                  : '提交本次盘点'}
          </button>
        </div>
        {linkedV2TaskId && onReturnToLinkedTask ? (
          <button className="mt-3 min-h-12 w-full rounded-xl bg-brand-600 px-4 font-bold text-white" onClick={onReturnToLinkedTask} type="button">
            返回任务并提交检查
          </button>
        ) : null}
        {submitMessage ? <p className="mt-3 rounded-xl bg-slate-50 p-3 text-center text-sm leading-6 text-slate-700">{submitMessage}</p> : null}
      </section>
    </div>
  );
}
