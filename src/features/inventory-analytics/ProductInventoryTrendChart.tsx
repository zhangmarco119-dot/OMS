import { BarChart3, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { fetchWithCache } from '../../lib/queryCache';
import { supabase } from '../../lib/supabase';
import { loadProductInventoryTrend } from '../../services/inventory-analytics.service';
import {
  computeProductInventoryTrend,
  TREND_RANGE_LABEL,
  type ProductInventoryTrendDataset,
  type ProductTrendPoint,
  type ProductTrendRange,
} from './trendCalculator';
import { formatCompactQty } from './unitConversion';

export interface ProductInventoryTrendChartProps {
  countUnit?: string;
  dataset?: ProductInventoryTrendDataset | null;
  defaultRange?: ProductTrendRange;
  livePoint?: {
    quantity: number;
    submittedAt: string;
    submitterName?: string;
    taskId?: string;
  } | null;
  productId?: string | null;
  productName?: string | null;
  referenceAt?: string | null;
  spec?: string;
  storeId?: string | null;
}

const RANGES: ProductTrendRange[] = ['1m', '3m', '6m'];

const CHART_WIDTH = 360;
const CHART_HEIGHT = 168;
const PAD_LEFT = 34;
const PAD_RIGHT = 12;
const PAD_TOP = 14;
const PAD_BOTTOM = 24;
const PLOT_W = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_H = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

const niceAxisMax = (rawMax: number): number => {
  if (!Number.isFinite(rawMax) || rawMax <= 0) return 10;
  const exp = Math.floor(Math.log10(rawMax));
  const base = Math.pow(10, exp);
  const frac = rawMax / base;
  const mult = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 2.5 ? 2.5 : frac <= 5 ? 5 : 10;
  return mult * base;
};

const buildPolylinePath = (coords: Array<{ x: number; y: number }>) => (
  coords.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ')
);

export function ProductInventoryTrendChart({
  countUnit = '',
  dataset: externalDataset,
  defaultRange = '3m',
  livePoint,
  productId,
  productName,
  referenceAt,
  spec = '',
  storeId,
}: ProductInventoryTrendChartProps) {
  const [range, setRange] = useState<ProductTrendRange>(defaultRange);
  const [fetchedDataset, setFetchedDataset] = useState<ProductInventoryTrendDataset | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  const hasExternalDataset = externalDataset !== undefined;

  const loadTrend = useCallback(async (force = false) => {
    if (hasExternalDataset || !supabase || (!productId && !productName)) return;
    const cacheKey = `product-trend:${storeId ?? 'auto'}:${productId ?? productName}:${referenceAt?.slice(0, 13) ?? 'now'}`;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchWithCache(
        cacheKey,
        () => loadProductInventoryTrend(supabase!, {
          days: 180,
          productId,
          productName,
          referenceAt,
          storeId,
        }),
        { force, staleTimeMs: 45_000 },
      );
      setFetchedDataset(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '库存与消耗趋势加载失败。');
    } finally {
      setLoading(false);
    }
  }, [hasExternalDataset, productId, productName, referenceAt, storeId]);

  useEffect(() => {
    if (!hasExternalDataset) {
      void loadTrend(false);
    }
  }, [hasExternalDataset, loadTrend]);

  const activeDataset = hasExternalDataset ? externalDataset : fetchedDataset;

  const summary = useMemo(() => {
    if (!activeDataset) return null;
    return computeProductInventoryTrend({
      countUnit,
      dataset: activeDataset,
      livePoint,
      range,
      spec,
    });
  }, [activeDataset, countUnit, livePoint, range, spec]);

  const points = useMemo(() => summary?.points ?? [], [summary]);
  const unit = summary?.countUnit || countUnit || '';

  // Keep selected index synced to the latest point whenever range or data changes
  useEffect(() => {
    setSelectedIndex(points.length > 0 ? points.length - 1 : null);
  }, [points.length, range]);

  const activePoint: ProductTrendPoint | null = (
    selectedIndex !== null && points[selectedIndex]
      ? points[selectedIndex]
      : points[points.length - 1] ?? null
  );

  const chartGeometry = useMemo(() => {
    if (points.length === 0) return null;
    const maxRaw = Math.max(
      1,
      ...points.flatMap((p) => [
        p.stockQty,
        p.actualConsumption ?? 0,
        p.expectedConsumption ?? 0,
      ]),
    );
    const yMax = niceAxisMax(maxRaw * 1.12);
    const yTicks = [0, yMax / 2, yMax];
    const slotW = PLOT_W / Math.max(1, points.length);
    const barW = Math.max(6, Math.min(22, slotW * 0.48));
    const xAt = (i: number) => PAD_LEFT + slotW * (i + 0.5);
    const yAt = (v: number) => PAD_TOP + PLOT_H - (Math.max(0, v) / yMax) * PLOT_H;

    const stockCoords = points.map((p, i) => ({ x: xAt(i), y: yAt(p.stockQty) }));
    const expectedCoords = points.flatMap((p, i) => (
      p.expectedConsumption !== null ? [{ index: i, x: xAt(i), y: yAt(p.expectedConsumption) }] : []
    ));

    // Decide X-axis label stride so labels never overlap
    const maxLabels = 6;
    const stride = Math.max(1, Math.ceil(points.length / maxLabels));

    return {
      barW,
      expectedCoords,
      expectedPath: expectedCoords.length >= 2 ? buildPolylinePath(expectedCoords) : '',
      slotW,
      stockCoords,
      stockPath: stockCoords.length >= 2 ? buildPolylinePath(stockCoords) : '',
      stride,
      xAt,
      yAt,
      yMax,
      yTicks,
    };
  }, [points]);

  const deviationTone = summary?.deviationPercent == null
    ? 'text-slate-500'
    : Math.abs(summary.deviationPercent) <= 25
      ? 'text-emerald-700'
      : summary.deviationPercent > 25
        ? 'text-red-600'
        : 'text-amber-700';

  return (
    <section aria-label="库存与消耗趋势" className="rounded-xl border border-slate-200 bg-white p-3">
      {/* Header + 1m/3m/6m Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
            <BarChart3 aria-hidden="true" className="h-3.5 w-3.5" />
          </span>
          <h3 className="text-xs font-bold text-slate-900 sm:text-sm">库存与消耗趋势</h3>
        </div>
        <div aria-label="趋势时间范围" className="inline-flex rounded-lg bg-slate-100 p-0.5" role="tablist">
          {RANGES.map((item) => {
            const active = range === item;
            return (
              <button
                aria-selected={active}
                className={`rounded-md px-2 py-0.5 text-[11px] font-bold transition ${
                  active ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                }`}
                key={item}
                onClick={() => setRange(item)}
                role="tab"
                type="button"
              >
                {TREND_RANGE_LABEL[item]}
              </button>
            );
          })}
        </div>
      </div>

      {/* Loading / Error / Empty / Chart Body */}
      {loading && !activeDataset ? (
        <div className="mt-2.5 space-y-2">
          <div className="grid grid-cols-3 gap-1.5">
            <div className="ui-skeleton h-12 rounded-lg" />
            <div className="ui-skeleton h-12 rounded-lg" />
            <div className="ui-skeleton h-12 rounded-lg" />
          </div>
          <div className="ui-skeleton h-40 rounded-lg" />
        </div>
      ) : error ? (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <span className="truncate">{error}</span>
          <button
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1 text-[11px] font-bold text-amber-900"
            onClick={() => void loadTrend(true)}
            type="button"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            重试
          </button>
        </div>
      ) : points.length === 0 ? (
        <p className="mt-2.5 rounded-lg bg-slate-50 py-6 text-center text-xs text-slate-500">
          {TREND_RANGE_LABEL[range]}内暂无该货品的已提交盘点记录，可切换更长时间范围查看。
        </p>
      ) : (
        <>
          {/* 3-Column Range Summary KPI Strip */}
          <div className="mt-2.5 grid grid-cols-3 gap-1.5">
            <div className="rounded-lg bg-slate-50 px-2 py-1.5">
              <p className="text-[10px] font-semibold text-slate-500">最新结存</p>
              <p className="mt-0.5 truncate text-xs font-extrabold tabular-nums text-slate-900 sm:text-sm">
                {summary?.latestStock !== null && summary?.latestStock !== undefined
                  ? `${formatCompactQty(summary.latestStock)}${unit}`
                  : '—'}
              </p>
              <p className="truncate text-[10px] text-slate-400">{points.length} 次盘点</p>
            </div>
            <div className="rounded-lg bg-emerald-50/60 px-2 py-1.5">
              <p className="text-[10px] font-semibold text-emerald-800">实际消耗</p>
              <p className="mt-0.5 truncate text-xs font-extrabold tabular-nums text-emerald-900 sm:text-sm">
                {summary && summary.periodCount > 0
                  ? `${formatCompactQty(summary.totalActualConsumption)}${unit}`
                  : '—'}
              </p>
              <p className="truncate text-[10px] text-emerald-700/80 tabular-nums">
                {summary?.avgDailyActual !== null && summary?.avgDailyActual !== undefined
                  ? `日均 ${formatCompactQty(summary.avgDailyActual)}${unit}`
                  : '需 2 次以上盘点'}
              </p>
            </div>
            <div className="rounded-lg bg-amber-50/65 px-2 py-1.5">
              <p className="text-[10px] font-semibold text-amber-800">预估消耗</p>
              <p className="mt-0.5 truncate text-xs font-extrabold tabular-nums text-amber-950 sm:text-sm">
                {summary?.totalExpectedConsumption !== null && summary?.totalExpectedConsumption !== undefined
                  ? `${formatCompactQty(summary.totalExpectedConsumption)}${unit}`
                  : '—'}
              </p>
              <p className={`truncate text-[10px] font-semibold tabular-nums ${deviationTone}`}>
                {summary?.deviationPercent !== null && summary?.deviationPercent !== undefined
                  ? `偏差 ${summary.deviationPercent > 0 ? '+' : ''}${summary.deviationPercent}%`
                  : '待更多周期基准'}
              </p>
            </div>
          </div>

          {/* Legend */}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-0.5 text-[10px] font-semibold text-slate-500">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span aria-hidden="true" className="h-0.5 w-3 rounded-full bg-brand-600" />
                库存结存
              </span>
              <span className="inline-flex items-center gap-1">
                <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-emerald-400/70" />
                实际消耗
              </span>
              <span className="inline-flex items-center gap-1">
                <span aria-hidden="true" className="w-3 border-t-2 border-dashed border-amber-500" />
                预估消耗
              </span>
            </div>
            <span className="text-slate-400">单位：{unit || '盘点单位'}</span>
          </div>

          {/* Combo SVG Chart */}
          {chartGeometry ? (
            <div className="mt-1.5 overflow-hidden rounded-lg border border-slate-100 bg-slate-50/40 px-1 pt-1">
              <svg
                aria-label={`${TREND_RANGE_LABEL[range]}库存与消耗趋势图`}
                className="block h-auto w-full select-none"
                role="img"
                viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
              >
                {/* Horizontal gridlines & Y ticks */}
                {chartGeometry.yTicks.map((tick) => {
                  const y = chartGeometry.yAt(tick);
                  return (
                    <g key={tick}>
                      <line
                        stroke="#e2e8f0"
                        strokeDasharray={tick === 0 ? undefined : '2 2'}
                        strokeWidth="1"
                        x1={PAD_LEFT}
                        x2={CHART_WIDTH - PAD_RIGHT}
                        y1={y}
                        y2={y}
                      />
                      <text
                        dominantBaseline="middle"
                        fill="#94a3b8"
                        fontSize="9"
                        textAnchor="end"
                        x={PAD_LEFT - 5}
                        y={y}
                      >
                        {formatCompactQty(tick, tick >= 10 ? 0 : 1)}
                      </text>
                    </g>
                  );
                })}

                {/* Active column highlight & actual consumption bars */}
                {points.map((pt, i) => {
                  const cx = chartGeometry.xAt(i);
                  const isSelected = activePoint?.taskId === pt.taskId && i === (selectedIndex ?? points.length - 1);
                  const barHeight = pt.actualConsumption !== null
                    ? Math.max(2, PLOT_H - (chartGeometry.yAt(pt.actualConsumption) - PAD_TOP))
                    : 0;
                  const barY = PAD_TOP + PLOT_H - barHeight;
                  const showXLabel = i === 0 || i === points.length - 1 || i % chartGeometry.stride === 0;

                  return (
                    <g
                      className="cursor-pointer"
                      key={`${pt.taskId}-${i}`}
                      onClick={() => setSelectedIndex(i)}
                    >
                      {isSelected ? (
                        <rect
                          fill="#ecfdf5"
                          height={PLOT_H}
                          rx="4"
                          width={Math.max(16, chartGeometry.slotW * 0.85)}
                          x={cx - Math.max(16, chartGeometry.slotW * 0.85) / 2}
                          y={PAD_TOP}
                        />
                      ) : null}

                      {pt.actualConsumption !== null ? (
                        <rect
                          fill={isSelected ? '#10b981' : '#6ee7b7'}
                          fillOpacity={isSelected ? 0.72 : 0.65}
                          height={barHeight}
                          rx="3"
                          width={chartGeometry.barW}
                          x={cx - chartGeometry.barW / 2}
                          y={barY}
                        />
                      ) : null}

                      {/* Invisible wide touch target */}
                      <rect
                        fill="transparent"
                        height={PLOT_H + PAD_BOTTOM}
                        width={Math.max(20, chartGeometry.slotW)}
                        x={cx - Math.max(20, chartGeometry.slotW) / 2}
                        y={PAD_TOP}
                      />

                      {showXLabel ? (
                        <text
                          fill={isSelected ? '#047857' : '#94a3b8'}
                          fontSize="9"
                          fontWeight={isSelected ? '700' : '500'}
                          textAnchor="middle"
                          x={cx}
                          y={CHART_HEIGHT - 7}
                        >
                          {pt.dateLabel}
                        </text>
                      ) : null}
                    </g>
                  );
                })}

                {/* Expected consumption dashed line + hollow dots */}
                {chartGeometry.expectedPath ? (
                  <path
                    d={chartGeometry.expectedPath}
                    fill="none"
                    stroke="#f59e0b"
                    strokeDasharray="4 3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="1.8"
                  />
                ) : null}
                {chartGeometry.expectedCoords.map((pt) => {
                  const isSelected = pt.index === (selectedIndex ?? points.length - 1);
                  return (
                    <circle
                      className="cursor-pointer"
                      cx={pt.x}
                      cy={pt.y}
                      fill="#ffffff"
                      key={`exp-${pt.index}`}
                      onClick={() => setSelectedIndex(pt.index)}
                      r={isSelected ? 3.5 : 2.5}
                      stroke="#f59e0b"
                      strokeWidth="1.6"
                    />
                  );
                })}

                {/* Stock remaining solid line + filled dots */}
                {chartGeometry.stockPath ? (
                  <path
                    d={chartGeometry.stockPath}
                    fill="none"
                    stroke="#15803d"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2.1"
                  />
                ) : null}
                {chartGeometry.stockCoords.map((pt, i) => {
                  const isSelected = i === (selectedIndex ?? points.length - 1);
                  return (
                    <circle
                      className="cursor-pointer"
                      cx={pt.x}
                      cy={pt.y}
                      fill={isSelected ? '#15803d' : '#22c55e'}
                      key={`stk-${i}`}
                      onClick={() => setSelectedIndex(i)}
                      r={isSelected ? 4 : 2.8}
                      stroke="#ffffff"
                      strokeWidth="1.5"
                    />
                  );
                })}
              </svg>
            </div>
          ) : null}

          {/* Selected Data Point Detail Strip */}
          {activePoint ? (
            <div className="mt-2 rounded-lg border border-slate-200/80 bg-slate-50/75 px-2.5 py-2 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-1 text-slate-600">
                <span className="font-bold text-slate-800">
                  {activePoint.fullDateLabel}
                  {activePoint.isLiveDraft ? '（当前盘点）' : ''}
                </span>
                <span className="text-[10px] text-slate-400">
                  {activePoint.submitterName ? `盘点人：${activePoint.submitterName}` : ''}
                  {activePoint.periodDays !== null ? `${activePoint.submitterName ? ' · ' : ''}间隔 ${formatCompactQty(activePoint.periodDays, 1)} 天` : ''}
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 tabular-nums sm:grid-cols-4">
                <div>
                  <span className="text-slate-400">库存结存：</span>
                  <b className="text-brand-800">{formatCompactQty(activePoint.stockQty)}{unit}</b>
                </div>
                <div>
                  <span className="text-slate-400">周期到货：</span>
                  <b className="text-slate-800">+{formatCompactQty(activePoint.arrivalQty)}{unit}</b>
                </div>
                <div>
                  <span className="text-slate-400">实际消耗：</span>
                  <b className={activePoint.rawConsumption !== null && activePoint.rawConsumption < 0 ? 'text-red-600' : 'text-emerald-800'}>
                    {activePoint.actualConsumption !== null ? `${formatCompactQty(activePoint.actualConsumption)}${unit}` : '首次基准'}
                  </b>
                  {activePoint.rawConsumption !== null && activePoint.rawConsumption < 0 ? (
                    <span className="ml-0.5 text-[10px] text-red-500">(负差)</span>
                  ) : null}
                </div>
                <div>
                  <span className="text-slate-400">预估消耗：</span>
                  <b className="text-amber-800">
                    {activePoint.expectedConsumption !== null ? `${formatCompactQty(activePoint.expectedConsumption)}${unit}` : '—'}
                  </b>
                </div>
              </div>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
