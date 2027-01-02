import {
  estimatePeriodRevenue,
  type DailyRevenueRecord,
  type InventoryProductBenchmark,
  type ManualRevenueInputRecord,
  type PeriodArrivalRecord,
} from './periodCalculator';
import { convertQuantity, roundQty } from './unitConversion';

export type ProductTrendRange = '1m' | '3m' | '6m';

export const TREND_RANGE_DAYS: Record<ProductTrendRange, number> = {
  '1m': 30,
  '3m': 90,
  '6m': 180,
};

export const TREND_RANGE_LABEL: Record<ProductTrendRange, string> = {
  '1m': '近1月',
  '3m': '近3月',
  '6m': '近6月',
};

export interface ProductTrendCountRow {
  count_unit: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  spec: string;
  staff_note?: string | null;
  submitted_at: string;
  submitter_name: string;
  task_id: string;
}

export interface ProductTrendProductMeta {
  category_code: string;
  count_unit: string;
  created_at: string;
  id: string;
  is_active: boolean;
  name: string;
  product_code: string | null;
  sort_order: number;
  spec: string;
  store_id: string;
  store_name: string;
  updated_at: string;
}

export interface ProductInventoryTrendDataset {
  arrivals: PeriodArrivalRecord[];
  benchmark: InventoryProductBenchmark | null;
  counts: ProductTrendCountRow[];
  daily_revenues: DailyRevenueRecord[];
  product: ProductTrendProductMeta | null;
  reference_at: string;
  revenue_inputs: ManualRevenueInputRecord[];
  store_id: string;
}

export interface ProductTrendPoint {
  actualConsumption: number | null;
  arrivalCount: number;
  arrivalQty: number;
  dateLabel: string;
  expectedConsumption: number | null;
  expectedSource: 'benchmark_revenue' | 'benchmark_daily' | 'median_revenue' | 'median_daily' | 'none';
  fullDateLabel: string;
  isLiveDraft?: boolean;
  periodDays: number | null;
  rawConsumption: number | null;
  stockQty: number;
  submittedAt: string;
  submitterName: string;
  taskId: string;
}

export interface ProductTrendSummary {
  avgDailyActual: number | null;
  countUnit: string;
  deviationPercent: number | null;
  latestStock: number | null;
  periodCount: number;
  points: ProductTrendPoint[];
  totalActualConsumption: number;
  totalArrivals: number;
  totalExpectedConsumption: number | null;
}

const median = (values: number[]): number | null => {
  const valid = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 1 ? valid[mid] : (valid[mid - 1] + valid[mid]) / 2;
};

const formatDateShortChina = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(5, 10);
  const parts = new Intl.DateTimeFormat('en-CA', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'Asia/Shanghai',
  }).formatToParts(date);
  const month = parts.find((p) => p.type === 'month')?.value ?? '';
  const day = parts.find((p) => p.type === 'day')?.value ?? '';
  return `${Number(month)}/${Number(day)}`;
};

const formatDateFullChina = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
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

export interface ComputeProductTrendInput {
  countUnit: string;
  dataset: ProductInventoryTrendDataset;
  livePoint?: {
    quantity: number;
    submittedAt: string;
    submitterName?: string;
    taskId?: string;
  } | null;
  range: ProductTrendRange;
  spec?: string;
}

export const computeProductInventoryTrend = ({
  countUnit,
  dataset,
  livePoint,
  range,
  spec = '',
}: ComputeProductTrendInput): ProductTrendSummary => {
  const canonicalUnit = countUnit || dataset.product?.count_unit || dataset.counts[dataset.counts.length - 1]?.count_unit || '';
  const canonicalSpec = spec || dataset.product?.spec || dataset.counts[dataset.counts.length - 1]?.spec || '';
  const refMs = Date.parse(dataset.reference_at) || Date.now();
  const rangeStartMs = refMs - TREND_RANGE_DAYS[range] * 86_400_000;

  // Deduplicate counts by task_id and merge optional live point
  const mergedCounts: Array<ProductTrendCountRow & { isLiveDraft?: boolean }> = [...dataset.counts];
  if (livePoint && Number.isFinite(livePoint.quantity)) {
    const liveTaskId = livePoint.taskId || '__live__';
    const existingIdx = mergedCounts.findIndex((c) => c.task_id === liveTaskId);
    const entry: ProductTrendCountRow & { isLiveDraft?: boolean } = {
      count_unit: canonicalUnit,
      isLiveDraft: true,
      product_id: dataset.product?.id ?? null,
      product_name: dataset.product?.name ?? '',
      quantity: livePoint.quantity,
      spec: canonicalSpec,
      submitted_at: livePoint.submittedAt,
      submitter_name: livePoint.submitterName ?? '本次盘点',
      task_id: liveTaskId,
    };
    if (existingIdx < 0) {
      mergedCounts.push(entry);
    }
  }

  mergedCounts.sort((a, b) => Date.parse(a.submitted_at) - Date.parse(b.submitted_at));

  // Convert each count to canonical unit
  const normalizedCounts = mergedCounts.flatMap((row) => {
    const conv = convertQuantity(row.quantity, row.count_unit || canonicalUnit, canonicalUnit, canonicalSpec, row.spec);
    if (!conv.converted || conv.value === null) return [];
    const ts = Date.parse(row.submitted_at);
    if (!Number.isFinite(ts)) return [];
    return [{
      ...row,
      convertedQty: roundQty(conv.value, 2),
      ts,
    }];
  });

  // Compute all consecutive intervals across the full dataset so historical medians are well-grounded
  interface RawInterval {
    actualConsumption: number | null;
    arrivalCount: number;
    arrivalQty: number;
    countRow: (typeof normalizedCounts)[number];
    periodDays: number | null;
    rawConsumption: number | null;
    revenueAmount: number | null;
  }

  const allIntervals: RawInterval[] = normalizedCounts.map((curr, index) => {
    if (index === 0) {
      return {
        actualConsumption: null,
        arrivalCount: 0,
        arrivalQty: 0,
        countRow: curr,
        periodDays: null,
        rawConsumption: null,
        revenueAmount: null,
      };
    }
    const prev = normalizedCounts[index - 1];
    const diffDays = (curr.ts - prev.ts) / 86_400_000;
    const periodDays = diffDays > 0.01 ? roundQty(diffDays, 2) : null;

    let arrivalQty = 0;
    let arrivalCount = 0;
    for (const arr of dataset.arrivals) {
      const arrTs = Date.parse(arr.effective_at);
      if (!Number.isFinite(arrTs)) continue;
      if (arrTs > prev.ts && arrTs <= curr.ts) {
        arrivalCount += 1;
        const conv = convertQuantity(arr.quantity, arr.unit, canonicalUnit, canonicalSpec, curr.spec);
        if (conv.converted && conv.value !== null) {
          arrivalQty += conv.value;
        }
      }
    }
    arrivalQty = roundQty(arrivalQty, 2);
    const rawConsumption = roundQty(prev.convertedQty + arrivalQty - curr.convertedQty, 2);
    const actualConsumption = roundQty(Math.max(0, rawConsumption), 2);
    const rev = estimatePeriodRevenue(prev.submitted_at, curr.submitted_at, dataset.daily_revenues, dataset.revenue_inputs);

    return {
      actualConsumption,
      arrivalCount,
      arrivalQty,
      countRow: curr,
      periodDays,
      rawConsumption,
      revenueAmount: rev.amount,
    };
  });

  // Fallback baseline medians across valid positive intervals
  const validDailyRates = allIntervals
    .filter((i) => i.rawConsumption !== null && i.rawConsumption > 0 && i.periodDays !== null && i.periodDays >= 0.5)
    .map((i) => i.rawConsumption! / i.periodDays!);
  const medianDaily = median(validDailyRates);

  const validPer10kRates = allIntervals
    .filter((i) => i.rawConsumption !== null && i.rawConsumption > 0 && i.revenueAmount !== null && i.revenueAmount >= 1000)
    .map((i) => i.rawConsumption! / (i.revenueAmount! / 10_000));
  const medianPer10k = median(validPer10kRates);

  const benchmark = dataset.benchmark;

  // Filter points to the requested range
  const inRange = allIntervals.filter((item) => item.countRow.ts >= rangeStartMs && item.countRow.ts <= refMs + 60_000);

  const points: ProductTrendPoint[] = inRange.map((item) => {
    let expectedConsumption: number | null = null;
    let expectedSource: ProductTrendPoint['expectedSource'] = 'none';

    if (item.periodDays !== null && item.periodDays > 0) {
      if (benchmark?.is_revenue_correlated && benchmark.expected_per_10k_revenue !== null && item.revenueAmount !== null && item.revenueAmount > 0) {
        expectedConsumption = roundQty((item.revenueAmount / 10_000) * benchmark.expected_per_10k_revenue, 2);
        expectedSource = 'benchmark_revenue';
      } else if (benchmark?.expected_daily_consumption !== null && benchmark?.expected_daily_consumption !== undefined) {
        expectedConsumption = roundQty(benchmark.expected_daily_consumption * item.periodDays, 2);
        expectedSource = 'benchmark_daily';
      } else if (medianPer10k !== null && item.revenueAmount !== null && item.revenueAmount > 0 && validPer10kRates.length >= 2) {
        expectedConsumption = roundQty((item.revenueAmount / 10_000) * medianPer10k, 2);
        expectedSource = 'median_revenue';
      } else if (medianDaily !== null) {
        expectedConsumption = roundQty(medianDaily * item.periodDays, 2);
        expectedSource = 'median_daily';
      }
    }

    return {
      actualConsumption: item.actualConsumption,
      arrivalCount: item.arrivalCount,
      arrivalQty: item.arrivalQty,
      dateLabel: formatDateShortChina(item.countRow.submitted_at),
      expectedConsumption,
      expectedSource,
      fullDateLabel: formatDateFullChina(item.countRow.submitted_at),
      isLiveDraft: item.countRow.isLiveDraft,
      periodDays: item.periodDays,
      rawConsumption: item.rawConsumption,
      stockQty: item.countRow.convertedQty,
      submittedAt: item.countRow.submitted_at,
      submitterName: item.countRow.submitter_name,
      taskId: item.countRow.task_id,
    };
  });

  const consumptionPoints = points.filter((p) => p.actualConsumption !== null);
  const totalActualConsumption = roundQty(
    consumptionPoints.reduce((acc, p) => acc + (p.actualConsumption ?? 0), 0),
    2,
  );
  const totalArrivals = roundQty(
    points.reduce((acc, p) => acc + p.arrivalQty, 0),
    2,
  );
  const totalDays = consumptionPoints.reduce((acc, p) => acc + (p.periodDays ?? 0), 0);
  const avgDailyActual = totalDays > 0 ? roundQty(totalActualConsumption / totalDays, 2) : null;

  const expectedPoints = consumptionPoints.filter((p) => p.expectedConsumption !== null);
  const totalExpectedConsumption = expectedPoints.length > 0
    ? roundQty(expectedPoints.reduce((acc, p) => acc + (p.expectedConsumption ?? 0), 0), 2)
    : null;

  const deviationPercent = totalExpectedConsumption !== null && totalExpectedConsumption > 0 && consumptionPoints.length > 0
    ? Math.round(((totalActualConsumption - totalExpectedConsumption) / totalExpectedConsumption) * 100)
    : null;

  return {
    avgDailyActual,
    countUnit: canonicalUnit,
    deviationPercent,
    latestStock: points.length > 0 ? points[points.length - 1].stockQty : null,
    periodCount: consumptionPoints.length,
    points,
    totalActualConsumption,
    totalArrivals,
    totalExpectedConsumption,
  };
};
