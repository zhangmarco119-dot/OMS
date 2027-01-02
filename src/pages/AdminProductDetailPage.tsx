import { ClipboardList, PackageCheck, Save, Store, TrendingUp } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';

import { PageShell } from '../components/layout/PageShell';
import { ErrorState, FeedbackBanner, SkeletonCard, StatusBadge } from '../components/ui/Feedback';
import { updateProduct, type ProductDraft } from '../features/admin/adminProductsService';
import { ProductInventoryTrendChart } from '../features/inventory-analytics/ProductInventoryTrendChart';
import type { ProductInventoryTrendDataset } from '../features/inventory-analytics/trendCalculator';
import { formatCompactQty } from '../features/inventory-analytics/unitConversion';
import { PRODUCT_CATEGORIES, productCategoryLabel, type ProductCategoryCode } from '../features/products/productCategories';
import { supabase } from '../lib/supabase';
import { loadProductInventoryTrend } from '../services/inventory-analytics.service';

const formatShortDateTime = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('zh-CN', {
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
    minute: '2-digit',
    month: '2-digit',
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
  }).format(date);
};

export function AdminProductDetailPage() {
  const { productId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const storeIdParam = searchParams.get('storeId');

  const [dataset, setDataset] = useState<ProductInventoryTrendDataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ProductDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'danger' } | null>(null);

  const load = useCallback(async () => {
    if (!supabase || !productId) {
      setError('缺少货品编号。');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const next = await loadProductInventoryTrend(supabase, {
        days: 180,
        productId,
        storeId: storeIdParam || null,
      });
      if (!next || !next.product) {
        setError('未找到该货品或无访问权限。');
        setDataset(null);
      } else {
        setDataset(next);
        setDraft({
          category_code: (next.product.category_code as ProductCategoryCode) || 'other_food',
          count_unit: next.product.count_unit,
          name: next.product.name,
          product_code: next.product.product_code ?? '',
          sort_order: next.product.sort_order,
          spec: next.product.spec,
          store_id: next.product.store_id,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '货品详情加载失败。');
    } finally {
      setLoading(false);
    }
  }, [productId, storeIdParam]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async () => {
    if (!draft || !productId || saving) return;
    setSaving(true);
    setNotice(null);
    try {
      await updateProduct(productId, draft);
      setNotice({ text: '货品信息已保存。', tone: 'success' });
      await load();
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : '保存货品失败。', tone: 'danger' });
    } finally {
      setSaving(false);
    }
  };

  const product = dataset?.product ?? null;
  const recentCounts = [...(dataset?.counts ?? [])].reverse().slice(0, 10);
  const recentArrivals = [...(dataset?.arrivals ?? [])].reverse().slice(0, 10);

  return (
    <PageShell backTo="/app/admin/products" eyebrow="门店运营系统 · 货品管理" title={product?.name || '货品详情'}>
      {loading && !dataset ? (
        <div className="space-y-2.5">
          <SkeletonCard lines={3} />
          <SkeletonCard lines={5} />
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : product && dataset ? (
        <div className="space-y-2.5">
          {notice ? <FeedbackBanner tone={notice.tone}>{notice.text}</FeedbackBanner> : null}

          {/* Product Summary Header */}
          <section className="ui-card p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h2 className="truncate text-base font-bold text-slate-900">{product.name}</h2>
                  <StatusBadge className="shrink-0 whitespace-nowrap !px-2 !py-0.5 !text-[11px] !leading-4" tone={product.is_active ? 'success' : 'neutral'}>
                    {product.is_active ? '使用中' : '已归档'}
                  </StatusBadge>
                  <StatusBadge className="shrink-0 whitespace-nowrap !px-2 !py-0.5 !text-[11px] !leading-4" tone="info">
                    {productCategoryLabel(product.category_code)}
                  </StatusBadge>
                </div>
                <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <Store aria-hidden="true" className="h-3.5 w-3.5 text-brand-600" />
                    {product.store_name || '当前门店'}
                  </span>
                  <span>规格：{product.spec || '无规格'}</span>
                  <span>盘点单位：{product.count_unit || '未设'}</span>
                </p>
              </div>
            </div>

            {draft ? (
              <div className="mt-3 border-t border-slate-100 pt-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <label className="text-[11px] font-semibold text-slate-500">
                    名称
                    <input
                      aria-label="货品名称"
                      className="ui-input mt-1 !min-h-9 px-2.5 text-xs sm:text-sm"
                      onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                      value={draft.name}
                    />
                  </label>
                  <label className="text-[11px] font-semibold text-slate-500">
                    规格
                    <input
                      aria-label="货品规格"
                      className="ui-input mt-1 !min-h-9 px-2.5 text-xs sm:text-sm"
                      onChange={(event) => setDraft({ ...draft, spec: event.target.value })}
                      value={draft.spec}
                    />
                  </label>
                  <label className="text-[11px] font-semibold text-slate-500">
                    单位
                    <input
                      aria-label="货品单位"
                      className="ui-input mt-1 !min-h-9 px-2.5 text-xs sm:text-sm"
                      onChange={(event) => setDraft({ ...draft, count_unit: event.target.value })}
                      value={draft.count_unit}
                    />
                  </label>
                  <label className="text-[11px] font-semibold text-slate-500">
                    分类
                    <select
                      aria-label="货品分类"
                      className="ui-input mt-1 !min-h-9 bg-white px-2 text-xs sm:text-sm"
                      onChange={(event) => setDraft({ ...draft, category_code: event.target.value as ProductCategoryCode })}
                      value={draft.category_code}
                    >
                      {PRODUCT_CATEGORIES.map((category) => (
                        <option key={category.code} value={category.code}>{category.label}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="mt-2.5 flex justify-end">
                  <button
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 text-xs font-bold text-white transition active:scale-[0.98] disabled:opacity-50"
                    disabled={saving}
                    onClick={() => void handleSave()}
                    type="button"
                  >
                    <Save aria-hidden="true" className="h-3.5 w-3.5" />
                    {saving ? '保存中…' : '保存修改'}
                  </button>
                </div>
              </div>
            ) : null}
          </section>

          {/* Shared Stock & Consumption Trend Chart (identical to Inventory Item Detail Modal) */}
          <ProductInventoryTrendChart
            countUnit={product.count_unit}
            dataset={dataset}
            defaultRange="3m"
            productId={product.id}
            productName={product.name}
            spec={product.spec}
            storeId={product.store_id}
          />

          {/* Benchmark Summary (when available) */}
          {dataset.benchmark ? (
            <section className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <TrendingUp aria-hidden="true" className="h-3.5 w-3.5 text-brand-700" />
                <span>标定消耗基准</span>
                <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-semibold text-brand-700">
                  {dataset.benchmark.calibration_source === 'ai' ? 'AI标定' : '脚本标定'}
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-5 text-slate-600">
                {dataset.benchmark.is_revenue_correlated && dataset.benchmark.expected_per_10k_revenue !== null
                  ? `每万元营收参考消耗 ${formatCompactQty(dataset.benchmark.expected_per_10k_revenue)} ${product.count_unit}`
                  : dataset.benchmark.expected_daily_consumption !== null
                    ? `日均参考消耗 ${formatCompactQty(dataset.benchmark.expected_daily_consumption)} ${product.count_unit}/天`
                    : '已标定'}
                {` · 正常区间 ${dataset.benchmark.min_ratio}~${dataset.benchmark.max_ratio}x`}
                {dataset.benchmark.calibration_note ? ` · ${dataset.benchmark.calibration_note}` : ''}
              </p>
            </section>
          ) : null}

          {/* Recent Inventory Counts & Arrivals */}
          <div className="grid gap-2.5 lg:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-800">
                <span className="inline-flex items-center gap-1.5">
                  <ClipboardList aria-hidden="true" className="h-3.5 w-3.5 text-brand-700" />
                  近期盘点记录（{dataset.counts.length} 条）
                </span>
              </div>
              {recentCounts.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">近 6 个月暂无盘点记录。</p>
              ) : (
                <ul className="mt-2 space-y-1.5 text-xs">
                  {recentCounts.map((row) => (
                    <li className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5" key={row.task_id}>
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800">{formatShortDateTime(row.submitted_at)}</p>
                        <p className="truncate text-[11px] text-slate-500">
                          {row.submitter_name || '门店员工'}{row.staff_note ? ` · ${row.staff_note}` : ''}
                        </p>
                      </div>
                      <strong className="shrink-0 tabular-nums text-brand-800">
                        {formatCompactQty(row.quantity)} {row.count_unit || product.count_unit}
                      </strong>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-800">
                <span className="inline-flex items-center gap-1.5">
                  <PackageCheck aria-hidden="true" className="h-3.5 w-3.5 text-brand-700" />
                  近期到货记录（{dataset.arrivals.length} 条）
                </span>
              </div>
              {recentArrivals.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">近 6 个月暂无到货记录。</p>
              ) : (
                <ul className="mt-2 space-y-1.5 text-xs">
                  {recentArrivals.map((entry, idx) => (
                    <li className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5" key={`${entry.report_id}-${idx}`}>
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800">
                          {entry.arrival_date} {entry.arrival_time?.slice(0, 5) ?? ''}
                        </p>
                        <p className="truncate text-[11px] text-slate-500">
                          {entry.reporter_name} · {entry.report_no}
                        </p>
                      </div>
                      <strong className="shrink-0 tabular-nums text-emerald-700">
                        +{formatCompactQty(entry.quantity)} {entry.unit}
                      </strong>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      ) : null}
    </PageShell>
  );
}
