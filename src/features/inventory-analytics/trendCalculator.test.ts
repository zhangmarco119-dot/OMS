import { describe, expect, it } from 'vitest';

import {
  computeProductInventoryTrend,
  type ProductInventoryTrendDataset,
} from './trendCalculator';

const makeDataset = (): ProductInventoryTrendDataset => ({
  arrivals: [
    {
      arrival_date: '2026-12-12',
      arrival_time: '09:00:00',
      effective_at: '2026-12-12T01:00:00Z',
      item_id: 'arr-1',
      note: null,
      product_id: 'prod-1',
      product_name: '鲜牛奶',
      quantity: 2,
      report_id: 'rep-1',
      report_no: 'ARR-001',
      reporter_name: '张三',
      submitted_at: '2026-12-12T01:05:00Z',
      unit: '箱',
    },
    {
      arrival_date: '2026-12-26',
      arrival_time: '09:00:00',
      effective_at: '2026-12-26T01:00:00Z',
      item_id: 'arr-2',
      note: null,
      product_id: 'prod-1',
      product_name: '鲜牛奶',
      quantity: 12,
      report_id: 'rep-2',
      report_no: 'ARR-002',
      reporter_name: '张三',
      submitted_at: '2026-12-26T01:05:00Z',
      unit: '盒',
    },
  ],
  benchmark: {
    calibrated_at: '2026-12-01T00:00:00Z',
    calibration_note: '测试基准',
    calibration_source: 'script',
    count_unit: '盒',
    critical_max_ratio: 2.8,
    expected_daily_consumption: 2,
    expected_per_10k_revenue: null,
    is_revenue_correlated: false,
    max_ratio: 1.85,
    min_ratio: 0.35,
    product_id: 'prod-1',
    sample_periods: 4,
  },
  counts: [
    {
      count_unit: '盒',
      product_id: 'prod-1',
      product_name: '鲜牛奶',
      quantity: 15,
      spec: '1L*12盒/箱',
      submitted_at: '2026-10-15T10:00:00Z',
      submitter_name: '李四',
      task_id: 'task-old',
    },
    {
      count_unit: '盒',
      product_id: 'prod-1',
      product_name: '鲜牛奶',
      quantity: 10,
      spec: '1L*12盒/箱',
      submitted_at: '2026-12-10T10:00:00Z',
      submitter_name: '李四',
      task_id: 'task-1',
    },
    {
      count_unit: '盒',
      product_id: 'prod-1',
      product_name: '鲜牛奶',
      quantity: 14,
      spec: '1L*12盒/箱',
      submitted_at: '2026-12-20T10:00:00Z',
      submitter_name: '王五',
      task_id: 'task-2',
    },
    {
      count_unit: '盒',
      product_id: 'prod-1',
      product_name: '鲜牛奶',
      quantity: 8,
      spec: '1L*12盒/箱',
      submitted_at: '2026-12-30T10:00:00Z',
      submitter_name: '王五',
      task_id: 'task-3',
    },
  ],
  daily_revenues: [],
  product: {
    category_code: 'dairy',
    count_unit: '盒',
    created_at: '2026-01-01T00:00:00Z',
    id: 'prod-1',
    is_active: true,
    name: '鲜牛奶',
    product_code: null,
    sort_order: 1,
    spec: '1L*12盒/箱',
    store_id: 'store-1',
    store_name: '五道口店',
    updated_at: '2026-12-30T00:00:00Z',
  },
  reference_at: '2027-01-02T00:00:00Z',
  revenue_inputs: [],
  store_id: 'store-1',
});

describe('computeProductInventoryTrend', () => {
  it('computes unit-converted arrivals, actual consumption, and expected consumption across 1m and 3m ranges', () => {
    const dataset = makeDataset();

    const oneMonth = computeProductInventoryTrend({
      countUnit: '盒',
      dataset,
      range: '1m',
      spec: '1L*12盒/箱',
    });

    // 1m window (Dec 3 -> Jan 2) includes task-1 (Dec 10), task-2 (Dec 20), task-3 (Dec 30)
    expect(oneMonth.points).toHaveLength(3);
    expect(oneMonth.latestStock).toBe(8);

    // Dec 10 -> Dec 20: prev=10 + arrival=2箱(24盒) - curr=14 = 20盒 actual; expected = 2/day * 10 days = 20盒
    const dec20 = oneMonth.points[1];
    expect(dec20.arrivalQty).toBe(24);
    expect(dec20.actualConsumption).toBe(20);
    expect(dec20.expectedConsumption).toBe(20);

    // Dec 20 -> Dec 30: prev=14 + arrival=12盒 - curr=8 = 18盒 actual; expected = 20盒
    const dec30 = oneMonth.points[2];
    expect(dec30.arrivalQty).toBe(12);
    expect(dec30.actualConsumption).toBe(18);
    expect(dec30.expectedConsumption).toBe(20);

    // 3m window also includes task-old (Oct 15)
    const threeMonth = computeProductInventoryTrend({
      countUnit: '盒',
      dataset,
      range: '3m',
      spec: '1L*12盒/箱',
    });
    expect(threeMonth.points).toHaveLength(4);
    expect(threeMonth.points[0].actualConsumption).toBeNull();
  });

  it('does not overwrite an already-submitted count when livePoint shares the same taskId', () => {
    const dataset = makeDataset();
    const result = computeProductInventoryTrend({
      countUnit: '盒',
      dataset,
      livePoint: {
        quantity: 8,
        submittedAt: '2027-01-02T00:00:00Z',
        taskId: 'task-3',
      },
      range: '1m',
      spec: '1L*12盒/箱',
    });
    expect(result.points).toHaveLength(3);
    expect(result.points[2].submittedAt).toBe('2026-12-30T10:00:00Z');
  });
});
