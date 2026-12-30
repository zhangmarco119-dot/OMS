import type { ComputedItemPeriodStats } from './periodCalculator';
import { formatCompactQty, getPackagingSuspicionFactors, roundQty } from './unitConversion';

export type AnomalySeverity = 'normal' | 'warning' | 'critical';

export interface InventoryAnomalyFlag {
  code:
    | 'negative_consumption'
    | 'suspected_unit_mixup'
    | 'unconverted_arrival_unit'
    | 'unit_changed_unconvertible'
    | 'consumption_critical_high'
    | 'consumption_high'
    | 'consumption_low'
    | 'zero_consumption_active_item'
    | 'missing_count';
  explanation: string;
  severity: Exclude<AnomalySeverity, 'normal'>;
  shortLabel: string;
}

export interface ItemDiagnosis {
  flags: InventoryAnomalyFlag[];
  isLowStock: boolean;
  primaryReason: string | null;
  primaryShortLabel: string | null;
  severity: AnomalySeverity;
}

const nearRatio = (actual: number, target: number, tolerance = 0.18): boolean => {
  if (!Number.isFinite(actual) || !Number.isFinite(target) || target <= 0) return false;
  return Math.abs(actual - target) / target <= tolerance;
};

/**
 * Pure deterministic, zero-token diagnostic engine for inventory items.
 * Combines physical conservation laws, packaging-spec unit-mixup checks,
 * AI-calibrated revenue/daily benchmarks, and historical median fallbacks.
 */
export const diagnoseInventoryItem = (stats: ComputedItemPeriodStats): ItemDiagnosis => {
  const flags: InventoryAnomalyFlag[] = [];
  const unit = stats.countUnit || '';

  // 1. Missing count for an item that had prior stock or period arrivals
  if (stats.currentQuantity === null) {
    if ((stats.prevCount?.convertedQuantity ?? 0) > 0 || stats.arrivalTotalConverted > 0) {
      flags.push({
        code: 'missing_count',
        explanation: '该货品有上期库存或本周期到货记录，但本次盘点未填写数量。',
        severity: 'warning',
        shortLabel: '未盘点',
      });
    }
  }

  // 2. Unconvertible prior count unit change
  if (stats.prevCount && !stats.prevCount.converted) {
    flags.push({
      code: 'unit_changed_unconvertible',
      explanation: `上次盘点单位为「${stats.prevCount.rawUnit}」，与本次「${unit}」无法自动换算，暂无法自动计算周期消耗。`,
      severity: 'warning',
      shortLabel: '单位变更',
    });
  }

  // 3. Unconvertible arrival unit
  if (stats.hasUnconvertedArrivals) {
    const rawDesc = stats.unconvertedArrivals.map((entry) => `${formatCompactQty(entry.quantity)}${entry.unit}`).join('、');
    flags.push({
      code: 'unconverted_arrival_unit',
      explanation: `周期到货中存在无法换算为「${unit}」的单位（${rawDesc}），建议核对到货单位或商品规格。`,
      severity: 'warning',
      shortLabel: '到货未换算',
    });
  }

  // 4. Suspected unit mix-up (e.g. typing grams when counting in bags, or pieces when counting in sleeves)
  if (
    stats.currentQuantity !== null
    && stats.currentQuantity > 0
    && stats.prevCount?.converted
    && stats.prevCount.convertedQuantity !== null
    && stats.prevCount.convertedQuantity > 0
  ) {
    const expectedBaseline = stats.prevCount.convertedQuantity + stats.arrivalTotalConverted;
    const ratioToPrev = stats.currentQuantity / Math.max(0.1, stats.prevCount.convertedQuantity);
    const ratioToAvail = expectedBaseline > 0 ? stats.currentQuantity / expectedBaseline : ratioToPrev;

    const packagingFactors = getPackagingSuspicionFactors(stats.spec, stats.countUnit);
    let detectedUnitMixup = false;

    for (const candidate of packagingFactors) {
      if (candidate.factor >= 5 && (nearRatio(ratioToPrev, candidate.factor, 0.25) || nearRatio(ratioToAvail, candidate.factor, 0.25))) {
        flags.push({
          code: 'suspected_unit_mixup',
          explanation: `本期填报 ${formatCompactQty(stats.currentQuantity)}${unit}，约为正常水平的 ${roundQty(ratioToPrev, 1)} 倍，${candidate.label}。`,
          severity: 'critical',
          shortLabel: '疑单位错',
        });
        detectedUnitMixup = true;
        break;
      }
      if (candidate.factor < 1 && stats.prevCount.convertedQuantity >= 100 && nearRatio(ratioToPrev, candidate.factor, 0.25)) {
        flags.push({
          code: 'suspected_unit_mixup',
          explanation: `本期填报 ${formatCompactQty(stats.currentQuantity)}${unit}，远低于上期 ${formatCompactQty(stats.prevCount.convertedQuantity)}${unit}，${candidate.label}。`,
          severity: 'critical',
          shortLabel: '疑单位错',
        });
        detectedUnitMixup = true;
        break;
      }
    }

    // Generic 10x / 100x decimal-slip check when no spec factor matched
    if (!detectedUnitMixup && stats.currentQuantity > expectedBaseline * 5 && stats.currentQuantity - expectedBaseline >= 5) {
      const ratio = stats.currentQuantity / Math.max(1, expectedBaseline);
      if (nearRatio(ratio, 10, 0.15) || nearRatio(ratio, 100, 0.15) || nearRatio(ratio, 1000, 0.15)) {
        flags.push({
          code: 'suspected_unit_mixup',
          explanation: `本期盘点 ${formatCompactQty(stats.currentQuantity)}${unit} 约为「上期+到货」（${formatCompactQty(expectedBaseline)}${unit}）的 ${roundQty(ratio, 1)} 倍，高度怀疑多输零或单位填错。`,
          severity: 'critical',
          shortLabel: '疑多输零',
        });
      }
    }
  }

  // 5. Physical impossibility: negative consumption (currQty > prevQty + arrivals)
  if (stats.estimatedConsumption !== null && stats.estimatedConsumption < -0.05) {
    const excess = roundQty(Math.abs(stats.estimatedConsumption), 2);
    const available = roundQty((stats.prevCount?.convertedQuantity ?? 0) + stats.arrivalTotalConverted, 2);
    const relativeExcess = available > 0 ? excess / available : 1;
    // Small rounding variance (< 2% and < 0.5 unit) is ignored; larger negative consumption is flagged
    if (excess >= 0.5 || relativeExcess >= 0.03) {
      const isCritical = excess >= 1 || relativeExcess >= 0.1;
      flags.push({
        code: 'negative_consumption',
        explanation: `期末库存（${formatCompactQty(stats.currentQuantity)}${unit}）比「上期结存+期间到货」（${formatCompactQty(available)}${unit}）多出 ${formatCompactQty(excess)}${unit}，消耗为负，高度怀疑漏记到货、盘点多填或上期盘少。`,
        severity: isCritical ? 'critical' : 'warning',
        shortLabel: '消耗为负',
      });
    }
  }

  // 6. Sales-correlated / Calibrated Benchmark or Historical Median comparison
  if (
    stats.estimatedConsumption !== null
    && stats.estimatedConsumption >= 0
    && stats.periodDays !== null
    && stats.periodDays >= 1
  ) {
    const bm = stats.benchmark;
    const useRevenueModel = Boolean(
      stats.consumptionPer10kRevenue !== null
      && stats.periodRevenue.amount !== null
      && stats.periodRevenue.amount >= 1000
      && (bm ? bm.is_revenue_correlated && bm.expected_per_10k_revenue !== null && bm.expected_per_10k_revenue > 0
        : stats.historicalMedianPer10kRevenue !== null && stats.historicalMedianPer10kRevenue > 0 && stats.historicalPeriods.length >= 2),
    );

    if (useRevenueModel) {
      const expectedPer10k = bm?.expected_per_10k_revenue ?? stats.historicalMedianPer10kRevenue!;
      const minRatio = bm?.min_ratio ?? 0.3;
      const maxRatio = bm?.max_ratio ?? 2.0;
      const criticalMaxRatio = bm?.critical_max_ratio ?? 3.2;
      const actualPer10k = stats.consumptionPer10kRevenue!;
      const ratio = actualPer10k / expectedPer10k;
      const expectedTotal = roundQty(expectedPer10k * (stats.periodRevenue.amount! / 10_000), 2);
      const sourceLabel = bm?.calibration_source === 'ai' ? 'AI 营收标定基准' : '历史营收中位数';

      if (ratio >= criticalMaxRatio && stats.estimatedConsumption - expectedTotal >= 1) {
        flags.push({
          code: 'consumption_critical_high',
          explanation: `本期每万元营收消耗 ${formatCompactQty(actualPer10k)}${unit}，达${sourceLabel}（${formatCompactQty(expectedPer10k)}${unit}）的 ${roundQty(ratio, 1)} 倍（按同期营收预计消耗约 ${formatCompactQty(expectedTotal)}${unit}），高度怀疑登记错误或损耗异常。`,
          severity: 'critical',
          shortLabel: '消耗极高',
        });
      } else if (ratio > maxRatio && stats.estimatedConsumption - expectedTotal >= 0.8) {
        flags.push({
          code: 'consumption_high',
          explanation: `本期每万元营收消耗 ${formatCompactQty(actualPer10k)}${unit}，高于${sourceLabel}（${formatCompactQty(expectedPer10k)}${unit}，达 ${roundQty(ratio, 1)} 倍），建议核对盘点及报损情况。`,
          severity: 'warning',
          shortLabel: '消耗偏高',
        });
      } else if (stats.estimatedConsumption === 0 && expectedTotal >= 1.5 && stats.periodDays >= 4) {
        flags.push({
          code: 'zero_consumption_active_item',
          explanation: `本周期跨度 ${formatCompactQty(stats.periodDays, 1)} 天且门店有营业额，按${sourceLabel}预计应消耗约 ${formatCompactQty(expectedTotal)}${unit}，但本期推算消耗为 0，怀疑未实际复盘或直接沿用上期数字。`,
          severity: 'warning',
          shortLabel: '零消耗疑点',
        });
      } else if (ratio < minRatio && expectedTotal - stats.estimatedConsumption >= 1.5 && stats.periodDays >= 4) {
        flags.push({
          code: 'consumption_low',
          explanation: `本期每万元营收消耗 ${formatCompactQty(actualPer10k)}${unit}，显著低于${sourceLabel}（${formatCompactQty(expectedPer10k)}${unit}，仅占 ${Math.round(ratio * 100)}%），建议复核库存数或是否漏记退换。`,
          severity: 'warning',
          shortLabel: '消耗偏低',
        });
      }
    } else if (stats.dailyConsumption !== null) {
      // Fallback to daily consumption benchmark (non-revenue-correlated or no store revenue)
      const expectedDaily = bm?.expected_daily_consumption
        ?? (stats.historicalPeriods.length >= 2 ? stats.historicalMedianDaily : null);

      if (expectedDaily !== null && expectedDaily > 0) {
        const minRatio = bm?.min_ratio ?? 0.25;
        const maxRatio = bm?.max_ratio ?? 2.2;
        const criticalMaxRatio = bm?.critical_max_ratio ?? 3.5;
        const ratio = stats.dailyConsumption / expectedDaily;
        const expectedTotal = roundQty(expectedDaily * stats.periodDays, 2);
        const sourceLabel = bm?.calibration_source === 'ai' ? 'AI 标定日均基准' : '历史日均中位数';

        if (ratio >= criticalMaxRatio && stats.estimatedConsumption - expectedTotal >= 1) {
          flags.push({
            code: 'consumption_critical_high',
            explanation: `本期日均消耗 ${formatCompactQty(stats.dailyConsumption)}${unit}/天，达${sourceLabel}（${formatCompactQty(expectedDaily)}${unit}/天）的 ${roundQty(ratio, 1)} 倍，高度怀疑盘点或到货登记有误。`,
            severity: 'critical',
            shortLabel: '消耗极高',
          });
        } else if (ratio > maxRatio && stats.estimatedConsumption - expectedTotal >= 0.8) {
          flags.push({
            code: 'consumption_high',
            explanation: `本期日均消耗 ${formatCompactQty(stats.dailyConsumption)}${unit}/天，高于${sourceLabel}（${formatCompactQty(expectedDaily)}${unit}/天，达 ${roundQty(ratio, 1)} 倍），建议复核。`,
            severity: 'warning',
            shortLabel: '消耗偏高',
          });
        } else if (stats.estimatedConsumption === 0 && expectedTotal >= 1.5 && stats.periodDays >= 4) {
          flags.push({
            code: 'zero_consumption_active_item',
            explanation: `本周期 ${formatCompactQty(stats.periodDays, 1)} 天内推算消耗为 0，而${sourceLabel}预计应消耗约 ${formatCompactQty(expectedTotal)}${unit}，怀疑沿用上期数字未复盘。`,
            severity: 'warning',
            shortLabel: '零消耗疑点',
          });
        } else if (ratio < minRatio && expectedTotal - stats.estimatedConsumption >= 1.5 && stats.periodDays >= 4) {
          flags.push({
            code: 'consumption_low',
            explanation: `本期日均消耗 ${formatCompactQty(stats.dailyConsumption)}${unit}/天，远低于${sourceLabel}（${formatCompactQty(expectedDaily)}${unit}/天），建议复核。`,
            severity: 'warning',
            shortLabel: '消耗偏低',
          });
        }
      }
    }
  }

  const severity: AnomalySeverity = flags.some((f) => f.severity === 'critical')
    ? 'critical'
    : flags.some((f) => f.severity === 'warning')
      ? 'warning'
      : 'normal';

  const primaryFlag = flags.find((f) => f.severity === 'critical') ?? flags[0] ?? null;
  const isLowStock = Boolean(
    stats.estimatedDaysLeft !== null
    && stats.estimatedDaysLeft <= 3
    && stats.dailyConsumption !== null
    && stats.dailyConsumption > 0,
  );

  return {
    flags,
    isLowStock,
    primaryReason: primaryFlag?.explanation ?? null,
    primaryShortLabel: primaryFlag?.shortLabel ?? null,
    severity,
  };
};
