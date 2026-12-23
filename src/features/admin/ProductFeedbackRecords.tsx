import { ArrowRight, ChevronDown, Maximize2, RefreshCw, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useOverlayBackGuard } from '../../lib/useOverlayBackGuard';
import { productCategoryLabel } from '../products/productCategories';
import type { ProductSnapshot } from '../tasks/taskCalculations';
import {
  feedbackProductSnapshots,
  feedbackProductText,
  handleProductFeedbackAction,
  isAppliedProductCorrection,
  loadProductFeedbackRecords,
  type AdminFeedbackAction,
  type ProductFeedbackRecord,
  type ProductFeedbackRow,
} from './adminProductsService';

type FeedbackFilter = 'all' | ProductFeedbackRow['feedback_type'];

const typeLabels: Record<ProductFeedbackRow['feedback_type'], string> = {
  archived: '归档申请',
  discontinued: '删除申请',
  incorrect: '修改',
  new: '新增',
};

const filterOptions: ReadonlyArray<readonly [FeedbackFilter, string]> = [
  ['all', '全部'],
  ['incorrect', '修改'],
  ['new', '新增'],
  ['discontinued', '删除'],
  ['archived', '归档'],
];

const feedbackStatus = (item: ProductFeedbackRow) => {
  const lifecycleResolution = item.suggested_changes && typeof item.suggested_changes === 'object' && !Array.isArray(item.suggested_changes)
    ? item.suggested_changes._resolution
    : null;
  if (item.status === 'resolved' && lifecycleResolution === 'confirm_archive') {
    return { label: '已归档', className: 'bg-amber-50 text-amber-700' };
  }
  if (item.status === 'resolved' && (item.feedback_type === 'discontinued' || item.feedback_type === 'archived')) {
    return { label: '已接受并删除', className: 'bg-red-50 text-red-700' };
  }
  if (item.status === 'resolved') {
    return { label: '已读', className: 'bg-emerald-50 text-emerald-700' };
  }
  if (item.status === 'open') {
    return { label: '待处理', className: 'bg-amber-50 text-amber-700' };
  }
  if (item.status === 'reverted') {
    return { label: '已撤回', className: 'bg-slate-100 text-slate-600' };
  }
  return item.feedback_type === 'discontinued' || item.feedback_type === 'archived'
    ? { label: '已拒绝', className: 'bg-slate-100 text-slate-600' }
    : { label: '已忽略', className: 'bg-slate-100 text-slate-600' };
};

const formatDateTime = (value: string) => new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'short',
  timeStyle: 'short',
}).format(new Date(value));

const formatCategory = (code?: string) => (code ? productCategoryLabel(code) : '（未设置）');

interface DiffRow {
  after: string;
  before: string;
  changed: boolean;
  label: string;
}

const buildDiffRows = (original: ProductSnapshot, suggested: ProductSnapshot): DiffRow[] => {
  const rows: DiffRow[] = [
    {
      after: suggested.name || '（空）',
      before: original.name || '（空）',
      changed: (original.name || '') !== (suggested.name || ''),
      label: '货品名称',
    },
    {
      after: suggested.spec || '（空）',
      before: original.spec || '（空）',
      changed: (original.spec || '') !== (suggested.spec || ''),
      label: '规格',
    },
    {
      after: suggested.count_unit || '（空）',
      before: original.count_unit || '（空）',
      changed: (original.count_unit || '') !== (suggested.count_unit || ''),
      label: '点货单位',
    },
  ];
  if (original.category_code || suggested.category_code) {
    const before = formatCategory(original.category_code);
    const after = formatCategory(suggested.category_code);
    rows.push({ after, before, changed: before !== after, label: '分类' });
  }
  if (original.product_code || suggested.product_code) {
    const before = original.product_code || '（空）';
    const after = suggested.product_code || '（空）';
    rows.push({ after, before, changed: before !== after, label: '编码' });
  }
  return rows;
};

function FeedbackDiffView({
  compact = false,
  original,
  suggested,
}: {
  compact?: boolean;
  original: ProductSnapshot;
  suggested: ProductSnapshot;
}) {
  const rows = buildDiffRows(original, suggested);
  const changedCount = rows.filter((row) => row.changed).length;

  return (
    <div className={`space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/80 ${compact ? 'p-3' : 'p-4'}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-slate-700">修改前后对比</span>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${changedCount > 0 ? 'bg-amber-100 text-amber-800' : 'bg-slate-200 text-slate-600'}`}>
          {changedCount > 0 ? `${changedCount} 项有改动` : '内容无变化'}
        </span>
      </div>

      <div className="space-y-2">
        {rows.map((row) => (
          <div
            className={`rounded-lg border px-3 py-2 text-xs ${row.changed ? 'border-brand-200 bg-white' : 'border-slate-100 bg-white/70'}`}
            key={row.label}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-500">{row.label}</span>
              {row.changed ? (
                <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                  已修改
                </span>
              ) : (
                <span className="text-[10px] font-medium text-slate-400">未变</span>
              )}
            </div>
            {row.changed ? (
              <div className="mt-1.5 space-y-1">
                <p className="break-words text-slate-500">
                  <span className="mr-1.5 inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-500">修改前</span>
                  <span className="line-through decoration-slate-400">{row.before}</span>
                </p>
                <p className="break-words font-semibold text-brand-700">
                  <span className="mr-1.5 inline-flex items-center gap-0.5 rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-bold text-brand-700">
                    <ArrowRight aria-hidden="true" className="h-2.5 w-2.5" />
                    修改后
                  </span>
                  <span>{row.after}</span>
                </p>
              </div>
            ) : (
              <p className="mt-1 break-words text-slate-700">{row.after}</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function ProductFeedbackRecords() {
  const [records, setRecords] = useState<ProductFeedbackRecord[]>([]);
  const [filter, setFilter] = useState<FeedbackFilter>('all');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [resolutionDrafts, setResolutionDrafts] = useState<Record<string, string>>({});
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [detailRecord, setDetailRecord] = useState<ProductFeedbackRecord | null>(null);

  useOverlayBackGuard(Boolean(detailRecord), () => setDetailRecord(null));

  const refresh = useCallback(async () => {
    setLoading(true);
    setMessage(null);
    try {
      setRecords(await loadProductFeedbackRecords());
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '加载货品反馈失败。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const filtered = useMemo(
    () => records.filter(({ feedback }) => filter === 'all' || feedback.feedback_type === filter),
    [filter, records],
  );

  const handleFeedback = async (item: ProductFeedbackRow, action: AdminFeedbackAction) => {
    if (action === 'confirm_delete' && !window.confirm(`接受删除申请：确认从货品数据库删除“${feedbackProductText(item)}”？`)) {
      return;
    }
    if (action === 'revert' && !window.confirm(`确认撤回“${feedbackProductText(item)}”的修改？`)) {
      return;
    }

    setBusyId(item.id);
    setMessage(null);
    try {
      await handleProductFeedbackAction(item.id, action, resolutionDrafts[item.id]);
      setResolutionDrafts((current) => ({ ...current, [item.id]: '' }));
      setDetailRecord((current) => current?.feedback.id === item.id ? null : current);
      setMessage('反馈已处理。');
      window.dispatchEvent(new Event('storehub:todos-changed'));
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '处理反馈失败。');
    } finally {
      setBusyId(null);
    }
  };

  const renderActionButtons = (item: ProductFeedbackRow, appliedCorrection: boolean) => {
    const busy = busyId === item.id;
    if (item.feedback_type === 'discontinued' || item.feedback_type === 'archived') {
      return (
        <div className="mt-2.5 grid grid-cols-3 gap-2">
          <button className="ui-button-secondary min-h-10 px-2 text-xs sm:text-sm" disabled={busy} onClick={() => void handleFeedback(item, 'ignore')} type="button">拒绝</button>
          <button className="min-h-10 rounded-xl bg-amber-600 px-2 text-xs font-bold text-white transition hover:bg-amber-700 disabled:opacity-50 sm:text-sm" disabled={busy} onClick={() => void handleFeedback(item, 'confirm_archive')} type="button">归档</button>
          <button className="ui-button-danger min-h-10 px-2 text-xs sm:text-sm" disabled={busy} onClick={() => void handleFeedback(item, 'confirm_delete')} type="button">删除</button>
        </div>
      );
    }
    if (appliedCorrection) {
      return (
        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <button className="ui-button-secondary min-h-10 px-2 text-xs sm:text-sm" disabled={busy} onClick={() => void handleFeedback(item, 'revert')} type="button">撤回修改</button>
          <button className="ui-button-primary min-h-10 px-2 text-xs sm:text-sm" disabled={busy} onClick={() => void handleFeedback(item, 'acknowledge')} type="button">我知道了</button>
        </div>
      );
    }
    return (
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <button className="ui-button-secondary min-h-10 px-2 text-xs sm:text-sm" disabled={busy} onClick={() => void handleFeedback(item, 'ignore')} type="button">忽略</button>
        <button className="ui-button-primary min-h-10 px-2 text-xs sm:text-sm" disabled={busy} onClick={() => void handleFeedback(item, 'resolve')} type="button">我知道了</button>
      </div>
    );
  };

  return (
    <section className="space-y-3">
      <div className="rounded-xl border border-slate-200/80 bg-white p-3 shadow-card">
        <div className="grid grid-cols-5 gap-1 rounded-lg bg-slate-100 p-1">
          {filterOptions.map(([value, label]) => (
            <button
              className={`ui-button-compact rounded-md px-1 text-xs font-bold transition sm:text-sm ${filter === value ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-600'}`}
              key={value}
              onClick={() => setFilter(value)}
              type="button"
            >
              {label}
            </button>
          ))}
        </div>
        <div className="mt-2.5 flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500 sm:text-sm">{filtered.length} 条反馈记录</p>
          <button aria-label="刷新反馈" className="ui-button-compact flex w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200/70" onClick={() => void refresh()} type="button">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {message ? <p className="rounded-lg bg-accent-50 p-3 text-sm text-accent-700">{message}</p> : null}
      {loading ? <div className="rounded-xl bg-white p-4 text-sm font-semibold shadow-card">正在加载货品反馈</div> : null}
      {!loading && filtered.length === 0 ? <div className="rounded-xl bg-white p-6 text-center text-sm text-slate-500 shadow-card">当前筛选下暂无反馈。</div> : null}

      {filtered.map((record) => {
        const { creatorName, feedback: item, storeName } = record;
        const appliedCorrection = isAppliedProductCorrection(item);
        const snapshots = feedbackProductSnapshots(item);
        const status = feedbackStatus(item);
        const expanded = expandedIds.has(item.id);
        return (
          <article className="rounded-xl border border-slate-200/80 bg-white px-3.5 py-3 shadow-card" key={item.id}>
            <button
              aria-expanded={expanded}
              className="flex w-full items-start justify-between gap-3 text-left"
              onClick={() => setExpandedIds((current) => {
                const next = new Set(current);
                if (next.has(item.id)) next.delete(item.id); else next.add(item.id);
                return next;
              })}
              type="button"
            >
              <div className="min-w-0">
                <p className="text-xs font-bold text-brand-700">{typeLabels[item.feedback_type]} · {storeName}</p>
                <h2 className="mt-0.5 break-words text-sm font-bold text-slate-900 sm:text-base">{feedbackProductText(item)}</h2>
                <p className="mt-0.5 text-xs text-slate-500">{creatorName} · {formatDateTime(item.created_at)}</p>
              </div>
              <span className="flex shrink-0 items-center gap-1">
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${status.className}`}>{status.label}</span>
                <ChevronDown className={`h-4 w-4 text-slate-400 transition ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
              </span>
            </button>

            {expanded ? (
              <div className="mt-3 border-t border-slate-100 pt-3">
                <div className="flex items-start justify-between gap-2">
                  {item.note ? (
                    <p className="min-w-0 flex-1 break-words text-xs leading-5 text-slate-700 sm:text-sm">备注：{item.note}</p>
                  ) : (
                    <p className="text-xs text-slate-400 sm:text-sm">无备注</p>
                  )}
                  <button
                    className="ui-button-compact inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-brand-700 hover:bg-brand-50"
                    onClick={() => setDetailRecord(record)}
                    type="button"
                  >
                    <Maximize2 aria-hidden="true" className="h-3.5 w-3.5" />
                    查看详情
                  </button>
                </div>

                {appliedCorrection && snapshots.suggested ? (
                  <div className="mt-2.5">
                    <FeedbackDiffView compact original={snapshots.original} suggested={snapshots.suggested} />
                  </div>
                ) : (
                  <p className="mt-2.5 break-words rounded-lg bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-700 sm:text-sm">
                    货品信息：{feedbackProductText(item)}
                  </p>
                )}

                {item.status === 'open' ? (
                  <>
                    <input
                      className="ui-input mt-2.5 min-h-10 py-2 text-sm"
                      onChange={(event) => setResolutionDrafts((current) => ({ ...current, [item.id]: event.target.value }))}
                      placeholder="处理备注（选填）"
                      value={resolutionDrafts[item.id] ?? ''}
                    />
                    {renderActionButtons(item, appliedCorrection)}
                  </>
                ) : item.resolution_note ? (
                  <p className="mt-2.5 break-words text-xs text-slate-500 sm:text-sm">处理备注：{item.resolution_note}</p>
                ) : null}
              </div>
            ) : null}
          </article>
        );
      })}

      {detailRecord ? (() => {
        const { creatorName, feedback: item, storeName } = detailRecord;
        const appliedCorrection = isAppliedProductCorrection(item);
        const snapshots = feedbackProductSnapshots(item);
        const status = feedbackStatus(item);
        return (
          <div
            aria-label="货品反馈详情"
            aria-modal="true"
            className="fixed inset-0 z-50 h-[100dvh] overflow-y-auto overscroll-contain bg-canvas px-3 pt-3 sm:px-5 sm:pt-5"
            role="dialog"
          >
            <div className="mx-auto max-w-2xl space-y-3 pb-[calc(6.5rem+env(safe-area-inset-bottom))]">
              <header className="ui-card sticky top-0 z-20 flex items-center justify-between gap-3 p-3.5">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-brand-700">{typeLabels[item.feedback_type]} · {storeName}</p>
                  <h2 className="truncate text-lg font-bold text-slate-900">货品反馈详情</h2>
                </div>
                <button
                  aria-label="关闭反馈详情"
                  className="ui-icon-button"
                  onClick={() => setDetailRecord(null)}
                  type="button"
                >
                  <X className="h-5 w-5" />
                </button>
              </header>

              <section className="ui-card space-y-2 p-4 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="break-words text-base font-bold text-slate-900">{feedbackProductText(item)}</h3>
                  <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold ${status.className}`}>{status.label}</span>
                </div>
                <dl className="grid gap-1.5 rounded-xl bg-slate-50 p-3 text-xs text-slate-600 sm:grid-cols-2">
                  <div><dt className="inline text-slate-400">所属门店：</dt><dd className="inline font-semibold text-slate-800">{storeName}</dd></div>
                  <div><dt className="inline text-slate-400">提交人员：</dt><dd className="inline font-semibold text-slate-800">{creatorName}</dd></div>
                  <div className="sm:col-span-2"><dt className="inline text-slate-400">提交时间：</dt><dd className="inline font-semibold text-slate-800">{formatDateTime(item.created_at)}</dd></div>
                </dl>
                <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3 text-xs leading-5 text-slate-700 sm:text-sm">
                  <span className="font-semibold text-slate-500">反馈备注：</span>
                  <span className="whitespace-pre-wrap break-words">{item.note || '无备注'}</span>
                </div>
              </section>

              {appliedCorrection && snapshots.suggested ? (
                <FeedbackDiffView original={snapshots.original} suggested={snapshots.suggested} />
              ) : (
                <section className="ui-card p-4 text-sm">
                  <h3 className="font-bold text-slate-900">货品详情</h3>
                  <dl className="mt-2 space-y-1.5 text-xs text-slate-700 sm:text-sm">
                    <div><dt className="inline text-slate-500">货品名称：</dt><dd className="inline font-semibold">{snapshots.original.name || '（空）'}</dd></div>
                    <div><dt className="inline text-slate-500">规格：</dt><dd className="inline font-semibold">{snapshots.original.spec || '（空）'}</dd></div>
                    <div><dt className="inline text-slate-500">点货单位：</dt><dd className="inline font-semibold">{snapshots.original.count_unit || '（空）'}</dd></div>
                    {snapshots.original.category_code ? <div><dt className="inline text-slate-500">分类：</dt><dd className="inline font-semibold">{formatCategory(snapshots.original.category_code)}</dd></div> : null}
                  </dl>
                </section>
              )}

              {item.status === 'open' ? (
                <section className="ui-card p-4">
                  <label className="block text-xs font-semibold text-slate-600 sm:text-sm">
                    处理备注（选填）
                    <textarea
                      className="ui-input mt-1.5 min-h-20 py-2 text-sm"
                      onChange={(event) => setResolutionDrafts((current) => ({ ...current, [item.id]: event.target.value }))}
                      placeholder="填写处理说明（选填）"
                      value={resolutionDrafts[item.id] ?? ''}
                    />
                  </label>
                  {renderActionButtons(item, appliedCorrection)}
                </section>
              ) : item.resolution_note ? (
                <section className="ui-card p-4 text-xs leading-5 text-slate-600 sm:text-sm">
                  <b className="text-slate-800">处理备注：</b>{item.resolution_note}
                </section>
              ) : null}
            </div>
          </div>
        );
      })() : null}
    </section>
  );
}
