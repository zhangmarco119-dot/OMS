import { asProductSnapshot, type TaskItemRow } from '../tasks/taskCalculations';
import { convertQuantity, normalizeUnitToken, roundQty } from './unitConversion';

export interface PriorCountRecord {
  anomaly_reason_code?: string | null;
  count_unit: string;
  exclude_from_baseline?: boolean;
  product_id: string | null;
  product_name: string;
  quantity: number;
  rank: number;
  spec: string;
  submitted_at: string;
  submitter_name: string;
  task_id: string;
}

export interface ContextInTransitRecord {
  deadline_at: string;
  id: string;
  ordered_at: string;
  product_id: string | null;
  product_name: string;
  source_platform: string;
  status: string;
}

export interface PeriodArrivalRecord {
  arrival_date: string;
  arrival_time: string | null;
  effective_at: string;
  item_id: string;
  note: string | null;
  product_id: string | null;
  product_name: string;
  quantity: number;
  report_id: string;
  report_no: string;
  reporter_name: string;
  submitted_at: string | null;
  unit: string;
}

export interface DailyRevenueRecord {
  confirmed_amount: number;
  revenue_date: string;
  source: string;
}

export interface ManualRevenueInputRecord {
  as_of_date: string;
  input_mode: string;
  manual_cumulative_amount: number | null;
}

export interface InventoryProductBenchmark {
  calibrated_at: string;
  calibration_note: string;
  calibration_source: 'script' | 'ai' | 'manual';
  count_unit: string;
  critical_max_ratio: number;
  expected_daily_consumption: number | null;
  expected_per_10k_revenue: number | null;
  is_revenue_correlated: boolean;
  max_ratio: number;
  min_ratio: number;
  product_id: string;
  sample_periods: number;
}

export interface InventoryAiSettings {
  anomaly_alerts_enabled: boolean;
  api_key_configured: boolean;
  calibration_cycle_interval: number;
  item_ai_analysis_enabled: boolean;
  min_calibration_days: number;
  periodic_calibration_enabled: boolean;
  updated_at: string | null;
}

export interface InventoryPeriodContext {
  arrivals: PeriodArrivalRecord[];
  benchmarks: InventoryProductBenchmark[];
  daily_revenues: DailyRevenueRecord[];
  in_transit_items?: ContextInTransitRecord[];
  prior_counts: PriorCountRecord[];
  reference_at: string;
  revenue_inputs: ManualRevenueInputRecord[];
  settings: InventoryAiSettings;
  store_id: string;
  store_prev_submitted_at: string | null;
  task_id: string | null;
}

export interface ConvertedArrivalEntry {
  arrivalDate: string;
  arrivalTime: string | null;
  conversionFormula: string;
  converted: boolean;
  convertedQuantity: number | null;
  effectiveAt: string;
  note: string | null;
  rawQuantity: number;
  rawUnit: string;
  reportId: string;
  reportNo: string;
  reporterName: string;
}

export interface HistoricalPeriodSample {
  arrivalTotal: number;
  consumption: number;
  dailyConsumption: number | null;
  endAt: string;
  endQty: number;
  periodDays: number;
  per10kRevenue: number | null;
  revenueAmount: number | null;
  startAt: string;
  startQty: number;
}

export interface PeriodRevenueEstimate {
  amount: number | null;
  dailyAverage: number | null;
  label: string;
  source: 'daily' | 'manual_estimate' | 'none';
}

export interface ComputedItemPeriodStats {
  activeInTransit: ContextInTransitRecord[];
  arrivalCount: number;
  arrivalEntries: ConvertedArrivalEntry[];
  arrivalTotalConverted: number;
  benchmark: InventoryProductBenchmark | null;
  consumptionPer10kRevenue: number | null;
  countUnit: string;
  currentQuantity: number | null;
  dailyConsumption: number | null;
  estimatedConsumption: number | null;
  estimatedDaysLeft: number | null;
  hasUnconvertedArrivals: boolean;
  historicalMedianDaily: number | null;
  historicalMedianPer10kRevenue: number | null;
  historicalPeriods: HistoricalPeriodSample[];
  itemId: string;
  periodDays: number | null;
  periodRevenue: PeriodRevenueEstimate;
  prevCount: {
    converted: boolean;
    conversionFormula: string;
    convertedQuantity: number | null;
    rawQuantity: number;
    rawUnit: string;
    submittedAt: string;
    submitterName: string;
    taskId: string;
  } | null;
  productId: string | null;
  productName: string;
  recentCounts: PriorCountRecord[];
  spec: string;
  stockDelta: number | null;
  unconvertedArrivals: Array<{ quantity: number; unit: string }>;
}

const normalizeName = (value: string | null | undefined) => (value ?? '')
  .normalize('NFKC')
  .trim()
  .replace(/\s+/g, ' ')
  .toLocaleLowerCase('zh-CN');

const toChinaIsoDate = (isoTimestamp: string): string => {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return isoTimestamp.slice(0, 10);
  const parts = new Intl.DateTimeFormat('en-CA', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
  }).formatToParts(date);
  const at = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${at('year')}-${at('month')}-${at('day')}`;
};

const daysBetweenIso = (startIso: string, endIso: string): number | null => {
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  return roundQty((end - start) / 86_400_000, 2);
};

const median = (values: number[]): number | null => {
  const valid = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 1 ? valid[mid] : (valid[mid - 1] + valid[mid]) / 2;
};

/**
 * Estimates store revenue over `(startIso, endIso]` using daily POS/manual revenue first,
 * falling back to manual monthly cumulative revenue snapshots (e.g. Wudaokou store).
 */
export const estimatePeriodRevenue = (
  startIso: string,
  endIso: string,
  dailyRevenues: DailyRevenueRecord[],
  revenueInputs: ManualRevenueInputRecord[],
): PeriodRevenueEstimate => {
  const days = daysBetweenIso(startIso, endIso);
  if (!days || days <= 0) {
    return { amount: null, dailyAverage: null, label: '无周期营收数据', source: 'none' };
  }

  const startDate = toChinaIsoDate(startIso);
  const endDate = toChinaIsoDate(endIso);

  // 1. Prefer daily revenues inside (startDate, endDate] (inclusive of endDate, excluding startDate if multi-day)
  const matchingDaily = dailyRevenues.filter((row) => (
    startDate === endDate
      ? row.revenue_date === endDate
      : row.revenue_date > startDate && row.revenue_date <= endDate
  ));
  const positiveDaily = matchingDaily.filter((row) => Number(row.confirmed_amount) > 0);
  if (positiveDaily.length > 0) {
    const sum = positiveDaily.reduce((acc, row) => acc + Number(row.confirmed_amount), 0);
    const dailyAverage = sum / Math.max(1, positiveDaily.length);
    // If daily records cover most of the window, use exact sum; otherwise scale cleanly
    const coverageRatio = positiveDaily.length / Math.max(1, Math.round(days));
    const estimatedAmount = coverageRatio >= 0.65 ? sum : dailyAverage * days;
    return {
      amount: roundQty(estimatedAmount, 2),
      dailyAverage: roundQty(dailyAverage, 2),
      label: coverageRatio >= 0.65 ? `同期日营收汇总（${positiveDaily.length}天）` : `按同期日均营收估算`,
      source: 'daily',
    };
  }

  // 2. Fallback to manual cumulative monthly revenue inputs (`payroll_store_revenue_inputs`)
  const manualPoints = revenueInputs
    .filter((row) => row.input_mode === 'manual' && row.manual_cumulative_amount !== null && Number(row.manual_cumulative_amount) > 0)
    .sort((a, b) => a.as_of_date.localeCompare(b.as_of_date));

  if (manualPoints.length > 0) {
    // Find latest snapshot on or before endDate, or latest available snapshot overall
    const beforeOrOnEnd = manualPoints.filter((row) => row.as_of_date <= endDate);
    const latest = beforeOrOnEnd[beforeOrOnEnd.length - 1] ?? manualPoints[manualPoints.length - 1];
    const dayOfMonth = Number(latest.as_of_date.slice(8, 10)) || 1;
    const dailyAvg = Number(latest.manual_cumulative_amount) / Math.max(1, dayOfMonth);
    const estAmount = dailyAvg * days;
    return {
      amount: roundQty(estAmount, 2),
      dailyAverage: roundQty(dailyAvg, 2),
      label: `按 ${latest.as_of_date.slice(0, 7)} 录入营收日均估算`,
      source: 'manual_estimate',
    };
  }

  return { amount: null, dailyAverage: null, label: '暂无门店营收数据', source: 'none' };
};

export interface ComputeItemStatsInput {
  context: InventoryPeriodContext;
  items: Pick<TaskItemRow, 'id' | 'product_id' | 'product_snapshot' | 'quantity' | 'status' | 'is_extra_item' | 'staff_note'>[];
  liveQuantityOverrides?: Record<string, number | null>;
}

export const computeInventoryPeriodStats = ({
  context,
  items,
  liveQuantityOverrides,
}: ComputeItemStatsInput): Record<string, ComputedItemPeriodStats> => {
  const priorByProductId = new Map<string, PriorCountRecord[]>();
  const priorByName = new Map<string, PriorCountRecord[]>();

  for (const record of context.prior_counts) {
    if (record.product_id) {
      const list = priorByProductId.get(record.product_id) ?? [];
      list.push(record);
      priorByProductId.set(record.product_id, list);
    }
    const nameKey = normalizeName(record.product_name);
    if (nameKey) {
      const list = priorByName.get(nameKey) ?? [];
      list.push(record);
      priorByName.set(nameKey, list);
    }
  }

  for (const list of priorByProductId.values()) {
    list.sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at));
  }
  for (const list of priorByName.values()) {
    list.sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at));
  }

  const arrivalsByProductId = new Map<string, PeriodArrivalRecord[]>();
  const unmatchedArrivalsByName = new Map<string, PeriodArrivalRecord[]>();

  for (const arr of context.arrivals) {
    if (arr.product_id) {
      const list = arrivalsByProductId.get(arr.product_id) ?? [];
      list.push(arr);
      arrivalsByProductId.set(arr.product_id, list);
    } else {
      const nameKey = normalizeName(arr.product_name);
      if (nameKey) {
        const list = unmatchedArrivalsByName.get(nameKey) ?? [];
        list.push(arr);
        unmatchedArrivalsByName.set(nameKey, list);
      }
    }
  }

  const benchmarkByProductId = new Map<string, InventoryProductBenchmark>();
  for (const benchmark of context.benchmarks) {
    benchmarkByProductId.set(benchmark.product_id, benchmark);
  }

  const inTransitByProductId = new Map<string, ContextInTransitRecord[]>();
  const inTransitByName = new Map<string, ContextInTransitRecord[]>();
  for (const transit of context.in_transit_items ?? []) {
    if (transit.product_id) {
      const list = inTransitByProductId.get(transit.product_id) ?? [];
      list.push(transit);
      inTransitByProductId.set(transit.product_id, list);
    }
    const tName = normalizeName(transit.product_name);
    if (tName) {
      const list = inTransitByName.get(tName) ?? [];
      list.push(transit);
      inTransitByName.set(tName, list);
    }
  }

  const endMs = Date.parse(context.reference_at);
  const result: Record<string, ComputedItemPeriodStats> = {};

  for (const item of items) {
    const snapshot = asProductSnapshot(item.product_snapshot);
    const nameKey = normalizeName(snapshot.name);
    const currentQty = liveQuantityOverrides && Object.prototype.hasOwnProperty.call(liveQuantityOverrides, item.id)
      ? liveQuantityOverrides[item.id]
      : item.quantity;

    const recentCounts = (item.product_id ? priorByProductId.get(item.product_id) : undefined)
      ?? (nameKey ? priorByName.get(nameKey) : undefined)
      ?? [];
    const latestPrior = recentCounts[0] ?? null;

    // Collect candidate arrivals matching this item (by product_id + unmatched legacy exact name)
    const matchedArrivals = [
      ...(item.product_id ? (arrivalsByProductId.get(item.product_id) ?? []) : []),
      ...(nameKey ? (unmatchedArrivalsByName.get(nameKey) ?? []) : []),
    ];

    // Determine arrival time window start:
    // Prefer this product's own prior inventory time; fallback to store's prior inventory time if brand new item.
    const windowStartIso = latestPrior?.submitted_at ?? context.store_prev_submitted_at;
    const windowStartMs = windowStartIso ? Date.parse(windowStartIso) : null;

    const periodRawArrivals = matchedArrivals.filter((arr) => {
      const ts = Date.parse(arr.effective_at);
      if (!Number.isFinite(ts)) return false;
      if (Number.isFinite(endMs) && ts > endMs) return false;
      if (windowStartMs !== null && Number.isFinite(windowStartMs)) {
        return ts > windowStartMs;
      }
      // First ever inventory for this store: look back up to 30 days
      return Number.isFinite(endMs) ? ts > endMs - 30 * 86_400_000 : true;
    });

    const arrivalEntries: ConvertedArrivalEntry[] = [];
    const unconvertedMap = new Map<string, number>();
    let arrivalTotalConverted = 0;

    for (const arr of periodRawArrivals) {
      const conv = convertQuantity(arr.quantity, arr.unit, snapshot.count_unit, snapshot.spec, latestPrior?.spec);
      if (conv.converted && conv.value !== null) {
        arrivalTotalConverted += conv.value;
      } else {
        const unitLabel = arr.unit.trim() || '未知单位';
        unconvertedMap.set(unitLabel, roundQty((unconvertedMap.get(unitLabel) ?? 0) + Number(arr.quantity), 3));
      }
      arrivalEntries.push({
        arrivalDate: arr.arrival_date,
        arrivalTime: arr.arrival_time,
        conversionFormula: conv.formula,
        converted: conv.converted,
        convertedQuantity: conv.value,
        effectiveAt: arr.effective_at,
        note: arr.note,
        rawQuantity: Number(arr.quantity),
        rawUnit: arr.unit,
        reportId: arr.report_id,
        reportNo: arr.report_no,
        reporterName: arr.reporter_name,
      });
    }

    arrivalTotalConverted = roundQty(arrivalTotalConverted, 3);
    const unconvertedArrivals = [...unconvertedMap.entries()].map(([unit, quantity]) => ({ quantity, unit }));
    const hasUnconvertedArrivals = unconvertedArrivals.length > 0;

    // Convert previous count into current count_unit
    let prevCount: ComputedItemPeriodStats['prevCount'] = null;
    if (latestPrior) {
      const convPrev = convertQuantity(
        Number(latestPrior.quantity),
        latestPrior.count_unit,
        snapshot.count_unit,
        snapshot.spec,
        latestPrior.spec,
      );
      prevCount = {
        converted: convPrev.converted,
        conversionFormula: convPrev.formula,
        convertedQuantity: convPrev.value,
        rawQuantity: Number(latestPrior.quantity),
        rawUnit: latestPrior.count_unit,
        submittedAt: latestPrior.submitted_at,
        submitterName: latestPrior.submitter_name,
        taskId: latestPrior.task_id,
      };
    }

    const periodDays = latestPrior ? daysBetweenIso(latestPrior.submitted_at, context.reference_at) : null;
    const periodRevenue = latestPrior
      ? estimatePeriodRevenue(latestPrior.submitted_at, context.reference_at, context.daily_revenues, context.revenue_inputs)
      : { amount: null, dailyAverage: null, label: '首次盘点无周期营收', source: 'none' as const };

    const canComputeConsumption = Boolean(
      prevCount
      && prevCount.converted
      && prevCount.convertedQuantity !== null
      && currentQty !== null
      && !hasUnconvertedArrivals,
    );

    const estimatedConsumption = canComputeConsumption
      ? roundQty((prevCount!.convertedQuantity ?? 0) + arrivalTotalConverted - (currentQty ?? 0), 3)
      : null;

    const dailyConsumption = estimatedConsumption !== null && periodDays !== null && periodDays >= 0.25
      ? roundQty(estimatedConsumption / periodDays, 3)
      : null;

    const estimatedDaysLeft = dailyConsumption !== null && dailyConsumption > 0 && currentQty !== null
      ? roundQty(currentQty / dailyConsumption, 1)
      : null;

    const stockDelta = prevCount?.converted && prevCount.convertedQuantity !== null && currentQty !== null
      ? roundQty(currentQty - prevCount.convertedQuantity, 3)
      : null;

    const consumptionPer10kRevenue = estimatedConsumption !== null
      && periodRevenue.amount !== null
      && periodRevenue.amount >= 500
      ? roundQty(estimatedConsumption / (periodRevenue.amount / 10_000), 3)
      : null;

    // Build historical period samples from recentCounts[i+1] -> recentCounts[i]
    const historicalPeriods: HistoricalPeriodSample[] = [];
    for (let idx = 0; idx + 1 < recentCounts.length; idx += 1) {
      const endRec = recentCounts[idx];
      const startRec = recentCounts[idx + 1];
      // Dirty-data isolation: skip cycles flagged as distorted (missed arrival / count error)
      if (endRec.exclude_from_baseline) continue;
      const startConv = convertQuantity(Number(startRec.quantity), startRec.count_unit, snapshot.count_unit, snapshot.spec, startRec.spec);
      const endConv = convertQuantity(Number(endRec.quantity), endRec.count_unit, snapshot.count_unit, snapshot.spec, endRec.spec);
      if (!startConv.converted || !endConv.converted || startConv.value === null || endConv.value === null) continue;

      const pDays = daysBetweenIso(startRec.submitted_at, endRec.submitted_at);
      if (!pDays || pDays < 0.5) continue;

      const sMs = Date.parse(startRec.submitted_at);
      const eMs = Date.parse(endRec.submitted_at);
      let histArrival = 0;
      let histInvalid = false;
      for (const arr of matchedArrivals) {
        const ts = Date.parse(arr.effective_at);
        if (!Number.isFinite(ts) || ts <= sMs || ts > eMs) continue;
        const c = convertQuantity(arr.quantity, arr.unit, snapshot.count_unit, snapshot.spec, endRec.spec);
        if (!c.converted || c.value === null) {
          histInvalid = true;
          break;
        }
        histArrival += c.value;
      }
      if (histInvalid) continue;

      const cons = roundQty(startConv.value + histArrival - endConv.value, 3);
      if (cons < 0) continue; // exclude past data anomalies from baseline medians
      const rev = estimatePeriodRevenue(startRec.submitted_at, endRec.submitted_at, context.daily_revenues, context.revenue_inputs);
      const dCons = roundQty(cons / pDays, 3);
      const per10k = rev.amount !== null && rev.amount >= 500
        ? roundQty(cons / (rev.amount / 10_000), 3)
        : null;

      historicalPeriods.push({
        arrivalTotal: roundQty(histArrival, 3),
        consumption: cons,
        dailyConsumption: dCons,
        endAt: endRec.submitted_at,
        endQty: endConv.value,
        periodDays: pDays,
        per10kRevenue: per10k,
        revenueAmount: rev.amount,
        startAt: startRec.submitted_at,
        startQty: startConv.value,
      });
    }

    const historicalMedianDaily = median(
      historicalPeriods.map((p) => p.dailyConsumption).filter((v): v is number => v !== null),
    );
    const historicalMedianPer10kRevenue = median(
      historicalPeriods.map((p) => p.per10kRevenue).filter((v): v is number => v !== null),
    );

    const rawBenchmark = item.product_id ? (benchmarkByProductId.get(item.product_id) ?? null) : null;
    const benchmark = rawBenchmark
      && (!rawBenchmark.count_unit || normalizeUnitToken(rawBenchmark.count_unit) === normalizeUnitToken(snapshot.count_unit))
      ? rawBenchmark
      : null;

    const activeInTransitMap = new Map<string, ContextInTransitRecord>();
    if (item.product_id) {
      for (const entry of inTransitByProductId.get(item.product_id) ?? []) {
        activeInTransitMap.set(entry.id, entry);
      }
    }
    if (nameKey) {
      for (const entry of inTransitByName.get(nameKey) ?? []) {
        activeInTransitMap.set(entry.id, entry);
      }
    }
    const activeInTransit = [...activeInTransitMap.values()];

    result[item.id] = {
      activeInTransit,
      arrivalCount: arrivalEntries.length,
      arrivalEntries,
      arrivalTotalConverted,
      benchmark,
      consumptionPer10kRevenue,
      countUnit: snapshot.count_unit,
      currentQuantity: currentQty,
      dailyConsumption,
      estimatedConsumption,
      estimatedDaysLeft,
      hasUnconvertedArrivals,
      historicalMedianDaily: historicalMedianDaily !== null ? roundQty(historicalMedianDaily, 3) : null,
      historicalMedianPer10kRevenue: historicalMedianPer10kRevenue !== null ? roundQty(historicalMedianPer10kRevenue, 3) : null,
      historicalPeriods,
      itemId: item.id,
      periodDays,
      periodRevenue,
      prevCount,
      productId: item.product_id,
      productName: snapshot.name,
      recentCounts,
      spec: snapshot.spec,
      stockDelta,
      unconvertedArrivals,
    };
  }

  return result;
};
