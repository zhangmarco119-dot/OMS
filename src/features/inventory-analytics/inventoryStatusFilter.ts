import type { InventoryAnomalyFlag } from './anomalyEngine';
import type { InventoryItemInsight } from './useInventoryPeriodInsights';

export type InventoryStatusFilterKey = 'normal' | 'low_stock' | InventoryAnomalyFlag['code'];

export interface InventoryStatusFilterOption {
  count: number;
  key: InventoryStatusFilterKey;
  label: string;
  severity: 'normal' | 'warning' | 'critical';
}

const STATUS_META: Record<InventoryStatusFilterKey, { label: string; order: number; severity: 'normal' | 'warning' | 'critical' }> = {
  normal: { label: '正常', order: 0, severity: 'normal' },
  consumption_critical_high: { label: '消耗极高', order: 1, severity: 'critical' },
  negative_consumption: { label: '消耗为负', order: 2, severity: 'critical' },
  suspected_unit_mixup: { label: '疑单位错', order: 3, severity: 'critical' },
  consumption_high: { label: '消耗偏高', order: 4, severity: 'warning' },
  zero_consumption_active_item: { label: '零消耗疑点', order: 5, severity: 'warning' },
  consumption_low: { label: '消耗偏低', order: 6, severity: 'warning' },
  unconverted_arrival_unit: { label: '到货未换算', order: 7, severity: 'warning' },
  unit_changed_unconvertible: { label: '单位变更', order: 8, severity: 'warning' },
  missing_count: { label: '未盘点', order: 9, severity: 'warning' },
  low_stock: { label: '低库存', order: 10, severity: 'warning' },
};

export const getItemStatusKeys = (insight: InventoryItemInsight | undefined): InventoryStatusFilterKey[] => {
  if (!insight) return [];
  const diag = insight.diagnosis;
  const keys = new Set<InventoryStatusFilterKey>();
  if (diag.flags.length === 0) {
    keys.add('normal');
  } else {
    for (const flag of diag.flags) {
      keys.add(flag.code);
    }
  }
  if (diag.isLowStock) {
    keys.add('low_stock');
  }
  return [...keys];
};

export const matchesInventoryStatusFilter = (
  insight: InventoryItemInsight | undefined,
  activeStatus: InventoryStatusFilterKey | null,
): boolean => {
  if (!activeStatus) return true;
  return getItemStatusKeys(insight).includes(activeStatus);
};

export const buildInventoryStatusFilterOptions = (
  itemIds: string[],
  insightsByItemId: Record<string, InventoryItemInsight>,
): InventoryStatusFilterOption[] => {
  const counts = new Map<InventoryStatusFilterKey, number>();
  for (const id of itemIds) {
    const keys = getItemStatusKeys(insightsByItemId[id]);
    for (const key of keys) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .filter(([, count]) => count > 0)
    .sort(([a], [b]) => STATUS_META[a].order - STATUS_META[b].order)
    .map(([key, count]) => ({
      count,
      key,
      label: STATUS_META[key].label,
      severity: STATUS_META[key].severity,
    }));
};
