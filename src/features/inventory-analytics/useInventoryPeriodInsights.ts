import { useEffect, useMemo, useRef, useState } from 'react';

import { supabase } from '../../lib/supabase';
import type { TaskItemRow } from '../tasks/taskCalculations';
import {
  defaultInventoryAiSettings,
  loadInventoryPeriodContext,
} from '../../services/inventory-analytics.service';
import { diagnoseInventoryItem, type ItemDiagnosis } from './anomalyEngine';
import {
  computeInventoryPeriodStats,
  type ComputedItemPeriodStats,
  type InventoryAiSettings,
  type InventoryPeriodContext,
} from './periodCalculator';

export interface InventoryItemInsight {
  diagnosis: ItemDiagnosis;
  stats: ComputedItemPeriodStats;
}

export interface InventorySheetSummaryStats {
  arrivalItemCount: number;
  criticalCount: number;
  matchedPriorCount: number;
  periodDays: number | null;
  periodRevenueAmount: number | null;
  periodRevenueLabel: string;
  warningCount: number;
}

export interface UseInventoryPeriodInsightsResult {
  context: InventoryPeriodContext | null;
  insightsByItemId: Record<string, InventoryItemInsight>;
  loading: boolean;
  settings: InventoryAiSettings;
  summary: InventorySheetSummaryStats;
}

type InsightItem = Pick<
  TaskItemRow,
  'id' | 'product_id' | 'product_snapshot' | 'quantity' | 'status' | 'is_extra_item' | 'staff_note'
>;

export const useInventoryPeriodInsights = (options: {
  enabled: boolean;
  items: InsightItem[];
  liveQuantityOverrides?: Record<string, number | null>;
  referenceAt?: string | null;
  storeId?: string | null;
  taskId?: string | null;
}): UseInventoryPeriodInsightsResult => {
  const { enabled, items, liveQuantityOverrides, referenceAt, storeId, taskId } = options;
  const [context, setContext] = useState<InventoryPeriodContext | null>(null);
  const [loading, setLoading] = useState(false);
  const generationRef = useRef(0);

  useEffect(() => {
    if (!enabled || !storeId || !supabase || typeof supabase.rpc !== 'function') {
      setContext(null);
      setLoading(false);
      return;
    }

    const generation = ++generationRef.current;
    setLoading(true);
    loadInventoryPeriodContext(supabase, {
      referenceAt: referenceAt ?? null,
      storeId,
      taskId: taskId ?? null,
    })
      .then((loaded) => {
        if (generation !== generationRef.current) return;
        setContext(loaded);
      })
      .catch(() => {
        if (generation !== generationRef.current) return;
        setContext(null);
      })
      .finally(() => {
        if (generation === generationRef.current) setLoading(false);
      });
  }, [enabled, referenceAt, storeId, taskId]);

  const insightsByItemId = useMemo(() => {
    if (!context || items.length === 0) return {};
    const statsMap = computeInventoryPeriodStats({
      context,
      items,
      liveQuantityOverrides,
    });
    const next: Record<string, InventoryItemInsight> = {};
    for (const [itemId, stats] of Object.entries(statsMap)) {
      next[itemId] = {
        diagnosis: diagnoseInventoryItem(stats),
        stats,
      };
    }
    return next;
  }, [context, items, liveQuantityOverrides]);

  const summary = useMemo<InventorySheetSummaryStats>(() => {
    const entries = Object.values(insightsByItemId);
    let matchedPriorCount = 0;
    let arrivalItemCount = 0;
    let criticalCount = 0;
    let warningCount = 0;
    const daysSamples: number[] = [];
    let periodRevenueAmount: number | null = null;
    let periodRevenueLabel = '';

    for (const entry of entries) {
      if (entry.stats.prevCount) matchedPriorCount += 1;
      if (entry.stats.arrivalTotalConverted > 0 || entry.stats.hasUnconvertedArrivals) arrivalItemCount += 1;
      if (entry.diagnosis.severity === 'critical') criticalCount += 1;
      else if (entry.diagnosis.severity === 'warning') warningCount += 1;
      if (entry.stats.periodDays !== null) daysSamples.push(entry.stats.periodDays);
      if (periodRevenueAmount === null && entry.stats.periodRevenue.amount !== null) {
        periodRevenueAmount = entry.stats.periodRevenue.amount;
        periodRevenueLabel = entry.stats.periodRevenue.label;
      }
    }

    daysSamples.sort((a, b) => a - b);
    const medianDays = daysSamples.length > 0 ? daysSamples[Math.floor(daysSamples.length / 2)] : null;

    return {
      arrivalItemCount,
      criticalCount,
      matchedPriorCount,
      periodDays: medianDays,
      periodRevenueAmount,
      periodRevenueLabel,
      warningCount,
    };
  }, [insightsByItemId]);

  return {
    context,
    insightsByItemId,
    loading,
    settings: context?.settings ?? defaultInventoryAiSettings,
    summary,
  };
};
