import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '../types/database';
import type {
  ComputedItemPeriodStats,
  InventoryAiSettings,
  InventoryPeriodContext,
  InventoryProductBenchmark,
} from '../features/inventory-analytics/periodCalculator';
import type {
  ProductInventoryTrendDataset,
  ProductTrendCountRow,
  ProductTrendProductMeta,
} from '../features/inventory-analytics/trendCalculator';
import type { ItemDiagnosis } from '../features/inventory-analytics/anomalyEngine';
import { formatCompactQty } from '../features/inventory-analytics/unitConversion';

type Client = SupabaseClient<Database>;
type RpcFn = (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;

const asRecord = (value: unknown): Record<string, unknown> => (
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
);

const callRpc = async (client: Client, name: string, args?: Record<string, unknown>) => {
  if (!client || typeof client.rpc !== 'function') {
    throw new Error('RPC client unavailable');
  }
  const rpc = client.rpc.bind(client) as unknown as RpcFn;
  const { data, error } = await rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
};

export const defaultInventoryAiSettings: InventoryAiSettings = {
  anomaly_alerts_enabled: true,
  api_key_configured: false,
  calibration_cycle_interval: 4,
  item_ai_analysis_enabled: true,
  min_calibration_days: 14,
  periodic_calibration_enabled: false,
  updated_at: null,
};

export const normalizeInventoryAiSettings = (raw: unknown): InventoryAiSettings => {
  const row = asRecord(raw);
  return {
    anomaly_alerts_enabled: row.anomaly_alerts_enabled !== false,
    api_key_configured: row.api_key_configured === true,
    calibration_cycle_interval: typeof row.calibration_cycle_interval === 'number' && Number.isFinite(row.calibration_cycle_interval)
      ? row.calibration_cycle_interval
      : 4,
    item_ai_analysis_enabled: row.item_ai_analysis_enabled !== false,
    min_calibration_days: typeof row.min_calibration_days === 'number' && Number.isFinite(row.min_calibration_days)
      ? row.min_calibration_days
      : 14,
    periodic_calibration_enabled: row.periodic_calibration_enabled === true,
    updated_at: typeof row.updated_at === 'string' ? row.updated_at : null,
  };
};

export const loadInventoryPeriodContext = async (
  client: Client,
  input: { storeId: string; taskId?: string | null; referenceAt?: string | null },
): Promise<InventoryPeriodContext | null> => {
  if (!client || typeof client.rpc !== 'function' || !input.storeId) return null;
  const data = asRecord(await callRpc(client, 'get_inventory_period_context', {
    p_reference_at: input.referenceAt ?? null,
    p_store_id: input.storeId,
    p_task_id: input.taskId ?? null,
  }));
  return {
    arrivals: Array.isArray(data.arrivals) ? data.arrivals as InventoryPeriodContext['arrivals'] : [],
    benchmarks: Array.isArray(data.benchmarks) ? data.benchmarks as InventoryPeriodContext['benchmarks'] : [],
    daily_revenues: Array.isArray(data.daily_revenues) ? data.daily_revenues as InventoryPeriodContext['daily_revenues'] : [],
    in_transit_items: Array.isArray(data.in_transit_items) ? data.in_transit_items as NonNullable<InventoryPeriodContext['in_transit_items']> : [],
    prior_counts: Array.isArray(data.prior_counts) ? data.prior_counts as InventoryPeriodContext['prior_counts'] : [],
    reference_at: typeof data.reference_at === 'string' ? data.reference_at : new Date().toISOString(),
    revenue_inputs: Array.isArray(data.revenue_inputs) ? data.revenue_inputs as InventoryPeriodContext['revenue_inputs'] : [],
    settings: normalizeInventoryAiSettings(data.settings),
    store_id: typeof data.store_id === 'string' ? data.store_id : input.storeId,
    store_prev_submitted_at: typeof data.store_prev_submitted_at === 'string' ? data.store_prev_submitted_at : null,
    task_id: typeof data.task_id === 'string' ? data.task_id : (input.taskId ?? null),
  };
};

export const loadProductInventoryTrend = async (
  client: Client,
  input: {
    days?: number;
    productId?: string | null;
    productName?: string | null;
    referenceAt?: string | null;
    storeId?: string | null;
  },
): Promise<ProductInventoryTrendDataset | null> => {
  if (!client || typeof client.rpc !== 'function') return null;
  if (!input.productId && !input.productName) return null;
  const data = asRecord(await callRpc(client, 'get_product_inventory_trend', {
    p_days: input.days ?? 180,
    p_product_id: input.productId ?? null,
    p_product_name: input.productName ?? null,
    p_reference_at: input.referenceAt ?? null,
    p_store_id: input.storeId ?? null,
  }));
  return {
    arrivals: Array.isArray(data.arrivals) ? data.arrivals as ProductInventoryTrendDataset['arrivals'] : [],
    benchmark: data.benchmark && typeof data.benchmark === 'object' ? data.benchmark as InventoryProductBenchmark : null,
    counts: Array.isArray(data.counts) ? data.counts as ProductTrendCountRow[] : [],
    daily_revenues: Array.isArray(data.daily_revenues) ? data.daily_revenues as ProductInventoryTrendDataset['daily_revenues'] : [],
    product: data.product && typeof data.product === 'object' ? data.product as ProductTrendProductMeta : null,
    reference_at: typeof data.reference_at === 'string' ? data.reference_at : new Date().toISOString(),
    revenue_inputs: Array.isArray(data.revenue_inputs) ? data.revenue_inputs as ProductInventoryTrendDataset['revenue_inputs'] : [],
    store_id: typeof data.store_id === 'string' ? data.store_id : (input.storeId ?? ''),
  };
};

export const loadInventoryAiSettings = async (client: Client): Promise<InventoryAiSettings> => {
  const data = await callRpc(client, 'get_inventory_ai_settings');
  return normalizeInventoryAiSettings(data);
};

export const saveInventoryAiSettings = async (
  client: Client,
  input: {
    anomalyAlertsEnabled: boolean;
    calibrationCycleInterval: number;
    itemAiAnalysisEnabled: boolean;
    minCalibrationDays: number;
    periodicCalibrationEnabled: boolean;
  },
): Promise<InventoryAiSettings> => {
  const data = await callRpc(client, 'admin_save_inventory_ai_settings', {
    p_anomaly_alerts_enabled: input.anomalyAlertsEnabled,
    p_calibration_cycle_interval: input.calibrationCycleInterval,
    p_item_ai_analysis_enabled: input.itemAiAnalysisEnabled,
    p_min_calibration_days: input.minCalibrationDays,
    p_periodic_calibration_enabled: input.periodicCalibrationEnabled,
  });
  return normalizeInventoryAiSettings(data);
};

export interface StoreCalibrationOverview {
  ai_benchmark_count: number;
  benchmark_count: number;
  cycles_since_last: number;
  last_calibrated_at: string | null;
  last_status: string | null;
  last_summary: string;
  store_id: string;
  store_name: string;
  total_tokens_used: number;
}

export interface CalibrationRunOverview {
  calibrated_count: number;
  created_at: string;
  error_message: string | null;
  id: string;
  model: string | null;
  status: 'succeeded' | 'failed' | 'skipped';
  store_id: string;
  store_name: string;
  summary: string;
  total_tokens: number | null;
  trigger_type: 'manual' | 'periodic';
}

export interface InventoryCalibrationOverview {
  recent_runs: CalibrationRunOverview[];
  settings: InventoryAiSettings;
  stores: StoreCalibrationOverview[];
}

export const loadInventoryCalibrationOverview = async (
  client: Client,
  storeId?: string | null,
): Promise<InventoryCalibrationOverview> => {
  const data = asRecord(await callRpc(client, 'admin_get_inventory_calibration_overview', {
    p_store_id: storeId ?? null,
  }));
  return {
    recent_runs: Array.isArray(data.recent_runs) ? data.recent_runs as CalibrationRunOverview[] : [],
    settings: normalizeInventoryAiSettings(data.settings),
    stores: Array.isArray(data.stores) ? data.stores as StoreCalibrationOverview[] : [],
  };
};

export interface InventoryAiChatMessage {
  content: string;
  fetchedScopes?: string[];
  role: 'user' | 'assistant';
  totalTokens?: number | null;
}

export interface AnalyzeInventoryItemResponse {
  fetchedScopes: string[];
  model: string;
  reply: string;
  usage: {
    completionTokens: number | null;
    promptTokens: number | null;
    totalTokens: number | null;
  };
}

/**
 * Builds a minimal, token-frugal single-item JSON snapshot sent to the AI endpoint.
 * Never sends unrelated catalog entries.
 */
export const buildCompactSingleItemPayload = (
  stats: ComputedItemPeriodStats,
  diagnosis: ItemDiagnosis,
  staffNote?: string | null,
) => ({
  arrivals: stats.arrivalEntries.slice(0, 12).map((entry) => ({
    converted: entry.converted,
    convertedQty: entry.convertedQuantity,
    date: `${entry.arrivalDate}${entry.arrivalTime ? ` ${entry.arrivalTime.slice(0, 5)}` : ''}`,
    formula: entry.conversionFormula,
    rawQty: entry.rawQuantity,
    rawUnit: entry.rawUnit,
  })),
  arrivalTotalConverted: stats.arrivalTotalConverted,
  benchmark: stats.benchmark ? {
    calibratedAt: stats.benchmark.calibrated_at,
    criticalMaxRatio: stats.benchmark.critical_max_ratio,
    expectedDaily: stats.benchmark.expected_daily_consumption,
    expectedPer10kRevenue: stats.benchmark.expected_per_10k_revenue,
    isRevenueCorrelated: stats.benchmark.is_revenue_correlated,
    maxRatio: stats.benchmark.max_ratio,
    minRatio: stats.benchmark.min_ratio,
    note: stats.benchmark.calibration_note,
    source: stats.benchmark.calibration_source,
  } : null,
  consumptionPer10kRevenue: stats.consumptionPer10kRevenue,
  countUnit: stats.countUnit,
  currentQuantity: stats.currentQuantity,
  dailyConsumption: stats.dailyConsumption,
  diagnosis: {
    flags: diagnosis.flags.map((flag) => ({
      code: flag.code,
      explanation: flag.explanation,
      severity: flag.severity,
    })),
    severity: diagnosis.severity,
  },
  estimatedConsumption: stats.estimatedConsumption,
  estimatedDaysLeft: stats.estimatedDaysLeft,
  historicalMedianDaily: stats.historicalMedianDaily,
  historicalMedianPer10kRevenue: stats.historicalMedianPer10kRevenue,
  historicalPeriods: stats.historicalPeriods.slice(0, 4).map((p) => ({
    arrivalTotal: p.arrivalTotal,
    consumption: p.consumption,
    daily: p.dailyConsumption,
    days: p.periodDays,
    endAt: p.endAt.slice(0, 10),
    per10kRev: p.per10kRevenue,
    revenue: p.revenueAmount,
  })),
  periodDays: stats.periodDays,
  periodRevenue: stats.periodRevenue.amount !== null ? {
    amount: stats.periodRevenue.amount,
    dailyAverage: stats.periodRevenue.dailyAverage,
    source: stats.periodRevenue.label,
  } : null,
  prevCount: stats.prevCount ? {
    converted: stats.prevCount.converted,
    convertedQty: stats.prevCount.convertedQuantity,
    date: stats.prevCount.submittedAt.slice(0, 16).replace('T', ' '),
    rawQty: stats.prevCount.rawQuantity,
    rawUnit: stats.prevCount.rawUnit,
    submitter: stats.prevCount.submitterName,
  } : null,
  productName: stats.productName,
  spec: stats.spec || '无规格',
  staffNote: staffNote || null,
  unconvertedArrivals: stats.unconvertedArrivals,
});

export const analyzeInventoryItemWithAi = async (
  client: Client,
  input: {
    diagnosis: ItemDiagnosis;
    messages: Array<{ content: string; role: 'user' | 'assistant' }>;
    staffNote?: string | null;
    stats: ComputedItemPeriodStats;
    storeId: string;
    taskId?: string | null;
  },
): Promise<AnalyzeInventoryItemResponse> => {
  const { data, error } = await client.functions.invoke('ai-review', {
    body: {
      action: 'analyze-inventory-item',
      itemContext: buildCompactSingleItemPayload(input.stats, input.diagnosis, input.staffNote),
      messages: input.messages.slice(-8),
      productId: input.stats.productId,
      productName: input.stats.productName,
      storeId: input.storeId,
      taskId: input.taskId ?? null,
    },
  });
  if (error) throw new Error(error.message);
  const payload = asRecord(data);
  if (typeof payload.error === 'string' && payload.error) {
    throw new Error(payload.error);
  }
  const usage = asRecord(payload.usage);
  return {
    fetchedScopes: Array.isArray(payload.fetchedScopes)
      ? payload.fetchedScopes.filter((entry): entry is string => typeof entry === 'string')
      : [],
    model: typeof payload.model === 'string' ? payload.model : '',
    reply: typeof payload.reply === 'string' ? payload.reply : '未返回分析说明。',
    usage: {
      completionTokens: typeof usage.completionTokens === 'number' ? usage.completionTokens : null,
      promptTokens: typeof usage.promptTokens === 'number' ? usage.promptTokens : null,
      totalTokens: typeof usage.totalTokens === 'number' ? usage.totalTokens : null,
    },
  };
};

export interface CalibrateStoreResult {
  calibratedCount: number;
  model: string | null;
  reason?: string;
  status: 'succeeded' | 'skipped' | 'failed';
  summary: string;
  totalTokens: number | null;
}

export const triggerStoreInventoryCalibration = async (
  client: Client,
  input: {
    force?: boolean;
    inventoryTaskId?: string | null;
    storeId: string;
  },
): Promise<CalibrateStoreResult> => {
  const { data, error } = await client.functions.invoke('ai-review', {
    body: {
      action: 'calibrate-inventory-rules',
      force: input.force === true,
      inventoryTaskId: input.inventoryTaskId ?? null,
      storeId: input.storeId,
    },
  });
  if (error) throw new Error(error.message);
  const payload = asRecord(data);
  if (typeof payload.error === 'string' && payload.error) {
    throw new Error(payload.error);
  }
  return {
    calibratedCount: typeof payload.calibratedCount === 'number' ? payload.calibratedCount : 0,
    model: typeof payload.model === 'string' ? payload.model : null,
    reason: typeof payload.reason === 'string' ? payload.reason : undefined,
    status: payload.status === 'succeeded' || payload.status === 'skipped' ? payload.status : 'failed',
    summary: typeof payload.summary === 'string' ? payload.summary : '',
    totalTokens: typeof payload.totalTokens === 'number' ? payload.totalTokens : null,
  };
};

export const formatCompactArrivalText = (stats: ComputedItemPeriodStats): string => {
  if (stats.hasUnconvertedArrivals) {
    const raw = stats.unconvertedArrivals.map((entry) => `${formatCompactQty(entry.quantity)}${entry.unit}`).join('+');
    return stats.arrivalTotalConverted > 0
      ? `+${formatCompactQty(stats.arrivalTotalConverted)}+${raw}(未换算)`
      : `+${raw}(未换算)`;
  }
  return stats.arrivalTotalConverted > 0 ? `+${formatCompactQty(stats.arrivalTotalConverted)}` : '0';
};
