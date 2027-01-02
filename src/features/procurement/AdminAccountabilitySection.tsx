import { BookOpen, ShieldAlert, Undo2, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { SectionCard } from '../../components/ui/Surface';
import { INVENTORY_PENALTY_ALGORITHM_GUIDE } from '../inventory-analytics/anomalyResolution';
import { supabase } from '../../lib/supabase';
import {
  loadAdminInventoryAccountability,
  manageInventoryAccountability,
  type InventoryAccountabilityRecord,
  type ProcurementTrackingSettings,
} from '../../services/procurement.service';

interface AdminAccountabilitySectionProps {
  compact?: boolean;
  month?: string | null;
  storeId?: string | null;
  taskId?: string | null;
  title?: string;
}

const sourceTypeLabel: Record<InventoryAccountabilityRecord['source_type'], string> = {
  in_transit_late_arrival: '在途超期漏登到货',
  inventory_count_error: '盘点数据失误',
  inventory_missed_arrival: '盘点暴露漏记到货',
};

export function AdminAccountabilitySection({
  compact = false,
  month = null,
  storeId = null,
  taskId = null,
  title = '后台库存绩效自动登记（仅管理员可见）',
}: AdminAccountabilitySectionProps) {
  const [records, setRecords] = useState<InventoryAccountabilityRecord[]>([]);
  const [settings, setSettings] = useState<ProcurementTrackingSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showAlgorithm, setShowAlgorithm] = useState(false);

  const load = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setError(null);
    try {
      const res = await loadAdminInventoryAccountability(supabase, { month, storeId, taskId });
      setRecords(res.records);
      setSettings(res.settings);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载库存绩效登记记录失败。');
    } finally {
      setLoading(false);
    }
  }, [month, storeId, taskId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleWaive = async (record: InventoryAccountabilityRecord) => {
    if (!supabase || busyId) return;
    const note = window.prompt(`确认免扣「${record.target_profile_name}」本笔 ${record.applied_points} 分绩效？可填写备注（选填）：`, '管理员复核后免扣');
    if (note === null) return;
    setBusyId(record.id);
    try {
      await manageInventoryAccountability(supabase, {
        action: 'waive',
        note: note.trim() || '管理员复核免扣',
        recordId: record.id,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '免扣操作失败。');
    } finally {
      setBusyId(null);
    }
  };

  const handleAdjust = async (record: InventoryAccountabilityRecord) => {
    if (!supabase || busyId) return;
    const raw = window.prompt(`调整「${record.target_profile_name}」的扣分值（0~15分，0分等同撤销）：`, String(record.applied_points));
    if (raw === null) return;
    const nextPoints = Number(raw);
    if (!Number.isFinite(nextPoints) || nextPoints < 0 || nextPoints > 15) {
      setError('请输入 0 至 15 之间的有效分值。');
      return;
    }
    setBusyId(record.id);
    try {
      await manageInventoryAccountability(supabase, {
        action: 'adjust_points',
        note: `管理员手动调整为 ${nextPoints} 分`,
        points: nextPoints,
        recordId: record.id,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '调整扣分失败。');
    } finally {
      setBusyId(null);
    }
  };

  // In compact task detail mode, hide card only if empty & not loading & no error (still provide algorithm doc button if desired)
  if (compact && !loading && !error && records.length === 0) {
    return null;
  }

  return (
    <>
      <SectionCard className="border-amber-200/80 bg-amber-50/25 p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <h2 className="truncate text-sm font-bold text-slate-900">{title}</h2>
            {!loading ? (
              <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900 tabular-nums">
                {records.length} 条
              </span>
            ) : null}
          </div>
          <button
            className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-amber-200 bg-white px-2.5 text-xs font-semibold text-amber-900 transition hover:bg-amber-50"
            onClick={() => setShowAlgorithm(true)}
            type="button"
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            扣分算法说明
          </button>
        </div>

        {error ? <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p> : null}
        {loading ? <p className="mt-2 text-xs text-slate-500">正在加载库存绩效自动登记记录…</p> : null}
        {!loading && records.length === 0 ? (
          <p className="mt-2 rounded-lg bg-white/80 px-3 py-3 text-xs text-slate-500">当前筛选条件下暂无自动触发的库存绩效扣分记录。</p>
        ) : null}

        {!loading && records.length > 0 ? (
          <div className="mt-2.5 space-y-2">
            {records.map((rec) => (
              <article className="rounded-xl border border-slate-200/80 bg-white p-3 text-xs" key={rec.id}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <b className="text-sm text-slate-900">{rec.target_profile_name}</b>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${rec.responsibility_scope === 'all_store_staff' ? 'bg-purple-50 text-purple-700' : 'bg-sky-50 text-sky-700'}`}>
                        {rec.responsibility_scope === 'all_store_staff' ? '门店全员连带' : '谁点货谁担责'}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                        {sourceTypeLabel[rec.source_type]}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-600">{rec.reason_summary}</p>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {rec.store_name} · {rec.event_date}
                      {rec.trigger_actor_name ? ` · 触发提交人：${rec.trigger_actor_name}` : ''}
                    </p>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    {rec.status === 'waived' ? (
                      <span className="inline-block rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-500 line-through">
                        已免扣
                      </span>
                    ) : rec.status === 'capped_zero' ? (
                      <span className="inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                        达月上限 0分
                      </span>
                    ) : (
                      <strong className="block text-sm font-bold text-rose-700">-{rec.applied_points} 分</strong>
                    )}
                    {rec.computed_points !== rec.applied_points && rec.status === 'applied' ? (
                      <span className="block text-[10px] text-slate-400">原算 {rec.computed_points} 分（月封顶截断）</span>
                    ) : null}
                  </div>
                </div>
                {rec.admin_note ? <p className="mt-1.5 rounded bg-slate-50 px-2 py-1 text-[11px] text-slate-500">管理员备注：{rec.admin_note}</p> : null}
                <div className="mt-2 flex flex-wrap justify-end gap-1.5 border-t border-slate-100 pt-2">
                  <button
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    disabled={busyId === rec.id}
                    onClick={() => void handleAdjust(rec)}
                    type="button"
                  >
                    调整分值
                  </button>
                  {rec.status === 'applied' ? (
                    <button
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                      disabled={busyId === rec.id}
                      onClick={() => void handleWaive(rec)}
                      type="button"
                    >
                      <Undo2 className="h-3 w-3" aria-hidden="true" />
                      免扣撤销
                    </button>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
        ) : null}
      </SectionCard>

      {showAlgorithm ? (
        <InventoryPenaltyAlgorithmModal
          monthlyCap={settings?.monthly_penalty_cap ?? 10}
          onClose={() => setShowAlgorithm(false)}
          open={showAlgorithm}
        />
      ) : null}
    </>
  );
}

export function InventoryPenaltyAlgorithmModal({
  monthlyCap = 10,
  onClose,
  open,
}: {
  monthlyCap?: number;
  onClose: () => void;
  open: boolean;
}) {
  if (!open) return null;

  return (
    <div className="ui-dialog-overlay" role="dialog" aria-modal="true" aria-labelledby="penalty-algo-title">
      <section className="ui-dialog-panel flex max-h-[85vh] max-w-xl flex-col p-4 sm:p-5">
        <header className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900" id="penalty-algo-title">库存数据绩效自动扣分算法说明</h2>
            <p className="mt-1 text-xs text-slate-500">
              仅管理员可见 · 当前配置单人月度自动扣分上限：{monthlyCap} 分（纪律分满分 15 分）
            </p>
          </div>
          <button aria-label="关闭算法说明" className="ui-icon-button h-9 w-9 shrink-0" onClick={onClose} type="button">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          {INVENTORY_PENALTY_ALGORITHM_GUIDE.map((section) => (
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3" key={section.title}>
              <h3 className="text-xs font-bold text-slate-900">{section.title}</h3>
              <ul className="mt-1.5 space-y-1.5 text-xs leading-5 text-slate-600">
                {section.bullets.map((bullet) => (
                  <li className="flex gap-1.5" key={bullet}>
                    <span className="shrink-0 text-brand-600">•</span>
                    <span>{bullet}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <button className="ui-button-primary mt-4 min-h-11 w-full" onClick={onClose} type="button">
          我知道了
        </button>
      </section>
    </div>
  );
}
