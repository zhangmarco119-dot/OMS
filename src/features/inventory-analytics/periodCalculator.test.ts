import { describe, expect, it } from 'vitest';

import { diagnoseInventoryItem } from './anomalyEngine';
import { computeInventoryPeriodStats, type InventoryPeriodContext } from './periodCalculator';

const baseContext = (overrides: Partial<InventoryPeriodContext> = {}): InventoryPeriodContext => ({
  arrivals: [],
  benchmarks: [],
  daily_revenues: [],
  prior_counts: [],
  reference_at: '2026-12-23T05:00:00Z',
  revenue_inputs: [],
  settings: {
    anomaly_alerts_enabled: true,
    api_key_configured: true,
    calibration_cycle_interval: 4,
    item_ai_analysis_enabled: true,
    min_calibration_days: 14,
    periodic_calibration_enabled: false,
    updated_at: null,
  },
  store_id: 'store-1',
  store_prev_submitted_at: '2026-12-16T05:00:00Z',
  task_id: 'task-curr',
  ...overrides,
});

describe('periodCalculator & anomalyEngine', () => {
  it('computes converted period arrivals, estimated consumption, daily average, days left, and revenue ratio', () => {
    const context = baseContext({
      arrivals: [
        {
          arrival_date: '2026-12-18',
          arrival_time: '14:00:00',
          effective_at: '2026-12-18T06:00:00Z',
          item_id: 'arr-1',
          note: null,
          product_id: 'prod-blueberry',
          product_name: '蓝莓',
          quantity: 2,
          report_id: 'rep-1',
          report_no: 'ARR-001',
          reporter_name: '小李',
          submitted_at: '2026-12-18T06:05:00Z',
          unit: '斤', // 2 斤 = 1000g = 8 盒 (125g/盒)
        },
        {
          arrival_date: '2026-12-20',
          arrival_time: '10:00:00',
          effective_at: '2026-12-20T02:00:00Z',
          item_id: 'arr-2',
          note: null,
          product_id: 'prod-blueberry',
          product_name: '蓝莓',
          quantity: 4,
          report_id: 'rep-2',
          report_no: 'ARR-002',
          reporter_name: '小王',
          submitted_at: '2026-12-20T02:05:00Z',
          unit: '盒',
        },
      ],
      daily_revenues: [
        { confirmed_amount: 4000, revenue_date: '2026-12-17', source: 'pospal' },
        { confirmed_amount: 4000, revenue_date: '2026-12-18', source: 'pospal' },
        { confirmed_amount: 4000, revenue_date: '2026-12-19', source: 'pospal' },
        { confirmed_amount: 4000, revenue_date: '2026-12-20', source: 'pospal' },
        { confirmed_amount: 4000, revenue_date: '2026-12-21', source: 'pospal' },
        { confirmed_amount: 4000, revenue_date: '2026-12-22', source: 'pospal' },
        { confirmed_amount: 4000, revenue_date: '2026-12-23', source: 'pospal' },
      ],
      prior_counts: [
        {
          count_unit: '盒',
          product_id: 'prod-blueberry',
          product_name: '蓝莓',
          quantity: 10,
          rank: 1,
          spec: '125g/盒',
          submitted_at: '2026-12-16T05:00:00Z',
          submitter_name: '店长',
          task_id: 'task-prev',
        },
      ],
    });

    const statsMap = computeInventoryPeriodStats({
      context,
      items: [{
        id: 'item-1',
        is_extra_item: false,
        product_id: 'prod-blueberry',
        product_snapshot: { count_unit: '盒', name: '蓝莓', product_code: null, product_id: 'prod-blueberry', spec: '125g/盒' },
        quantity: 8,
        staff_note: null,
        status: 'completed',
      }],
    });

    const stats = statsMap['item-1'];
    expect(stats.arrivalTotalConverted).toBe(12); // 8 + 4 盒
    expect(stats.estimatedConsumption).toBe(14); // 10 + 12 - 8
    expect(stats.periodDays).toBe(7);
    expect(stats.dailyConsumption).toBe(2);
    expect(stats.estimatedDaysLeft).toBe(4);
    expect(stats.periodRevenue.amount).toBe(28000);
    expect(stats.consumptionPer10kRevenue).toBe(5);
    expect(diagnoseInventoryItem(stats).severity).toBe('normal');
  });

  it('flags negative consumption and suspected unit mix-up as critical', () => {
    const context = baseContext({
      prior_counts: [
        {
          count_unit: '袋',
          product_id: 'prod-sugar',
          product_name: '糖粉',
          quantity: 4,
          rank: 1,
          spec: '500g/袋',
          submitted_at: '2026-12-16T05:00:00Z',
          submitter_name: '店长',
          task_id: 'task-prev',
        },
      ],
    });

    const statsMap = computeInventoryPeriodStats({
      context,
      items: [{
        id: 'item-sugar',
        is_extra_item: false,
        product_id: 'prod-sugar',
        product_snapshot: { count_unit: '袋', name: '糖粉', product_code: null, product_id: 'prod-sugar', spec: '500g/袋' },
        quantity: 2000, // Typed grams instead of 4 bags!
        staff_note: null,
        status: 'completed',
      }],
    });

    const diagnosis = diagnoseInventoryItem(statsMap['item-sugar']);
    expect(diagnosis.severity).toBe('critical');
    expect(diagnosis.flags.some((f) => f.code === 'suspected_unit_mixup')).toBe(true);
    expect(diagnosis.flags.some((f) => f.code === 'negative_consumption')).toBe(true);
  });

  it('uses AI-calibrated revenue benchmark to flag abnormally high consumption', () => {
    const context = baseContext({
      benchmarks: [{
        calibrated_at: '2026-12-15T00:00:00Z',
        calibration_note: '蓝莓与酸奶碗销量强相关',
        calibration_source: 'ai',
        count_unit: '盒',
        critical_max_ratio: 2.8,
        expected_daily_consumption: 2,
        expected_per_10k_revenue: 5,
        is_revenue_correlated: true,
        max_ratio: 1.8,
        min_ratio: 0.35,
        product_id: 'prod-blueberry',
        sample_periods: 4,
      }],
      prior_counts: [{
        count_unit: '盒',
        product_id: 'prod-blueberry',
        product_name: '蓝莓',
        quantity: 40,
        rank: 1,
        spec: '125g/盒',
        submitted_at: '2026-12-16T05:00:00Z',
        submitter_name: '店长',
        task_id: 'task-prev',
      }],
      revenue_inputs: [
        { as_of_date: '2026-11-30', input_mode: 'manual', manual_cumulative_amount: 90000 }, // 3000/day -> 21000 for 7 days -> expected ~10.5 boxes
      ],
    });

    const statsMap = computeInventoryPeriodStats({
      context,
      items: [{
        id: 'item-bb',
        is_extra_item: false,
        product_id: 'prod-blueberry',
        product_snapshot: { count_unit: '盒', name: '蓝莓', product_code: null, product_id: 'prod-blueberry', spec: '125g/盒' },
        quantity: 5, // consumed 35 boxes vs expected ~10.5 boxes (> 3x)
        staff_note: null,
        status: 'completed',
      }],
    });

    const diagnosis = diagnoseInventoryItem(statsMap['item-bb']);
    expect(diagnosis.severity).toBe('critical');
    expect(diagnosis.flags.some((f) => f.code === 'consumption_critical_high')).toBe(true);
  });

  it('flags unconverted arrival unit cleanly without corrupting consumption math', () => {
    const context = baseContext({
      arrivals: [{
        arrival_date: '2026-12-18',
        arrival_time: '12:00:00',
        effective_at: '2026-12-18T04:00:00Z',
        item_id: 'arr-bad',
        note: null,
        product_id: 'prod-rice',
        product_name: '酒酿米',
        quantity: 2,
        report_id: 'rep-x',
        report_no: 'ARR-X',
        reporter_name: '员工',
        submitted_at: '2026-12-18T04:05:00Z',
        unit: '罐',
      }],
      prior_counts: [{
        count_unit: '袋',
        product_id: 'prod-rice',
        product_name: '酒酿米',
        quantity: 5,
        rank: 1,
        spec: '1kg/袋×10袋/箱',
        submitted_at: '2026-12-16T05:00:00Z',
        submitter_name: '店长',
        task_id: 'task-prev',
      }],
    });

    const statsMap = computeInventoryPeriodStats({
      context,
      items: [{
        id: 'item-rice',
        is_extra_item: false,
        product_id: 'prod-rice',
        product_snapshot: { count_unit: '袋', name: '酒酿米', product_code: null, product_id: 'prod-rice', spec: '1kg/袋×10袋/箱' },
        quantity: 4,
        staff_note: null,
        status: 'completed',
      }],
    });

    const stats = statsMap['item-rice'];
    expect(stats.hasUnconvertedArrivals).toBe(true);
    expect(stats.estimatedConsumption).toBeNull();
    const diagnosis = diagnoseInventoryItem(stats);
    expect(diagnosis.severity).toBe('warning');
    expect(diagnosis.flags.some((f) => f.code === 'unconverted_arrival_unit')).toBe(true);
  });
});
