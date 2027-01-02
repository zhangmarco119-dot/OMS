import { describe, expect, it } from 'vitest';

import {
  getAnomalyReasonLabel,
  INVENTORY_PENALTY_ALGORITHM_GUIDE,
  isDirtyBaselineReason,
  STAFF_ANOMALY_REASON_OPTIONS,
} from './anomalyResolution';
import { computeInventoryPeriodStats } from './periodCalculator';

describe('anomalyResolution & dirty-baseline isolation', () => {
  it('never exposes penalty or deduction wording in staff-facing anomaly reason options', () => {
    for (const option of STAFF_ANOMALY_REASON_OPTIONS) {
      expect(option.label).not.toMatch(/扣分|扣绩效|罚|扣钱|惩罚/);
      expect(option.helperText).not.toMatch(/扣分|扣绩效|罚|扣钱|惩罚/);
    }
    expect(getAnomalyReasonLabel('missed_arrival')).toBe('期间到货漏登记');
    expect(INVENTORY_PENALTY_ALGORITHM_GUIDE.length).toBeGreaterThanOrEqual(4);
  });

  it('flags only distorted historical error codes for dirty-baseline exclusion', () => {
    expect(isDirtyBaselineReason('missed_arrival')).toBe(true);
    expect(isDirtyBaselineReason('prev_count_error')).toBe(true);
    expect(isDirtyBaselineReason('missed_prev_count')).toBe(true);
    expect(isDirtyBaselineReason('actual_spoilage')).toBe(false);
    expect(isDirtyBaselineReason('store_transfer')).toBe(false);
    expect(isDirtyBaselineReason('sales_or_recipe_change')).toBe(false);
    expect(isDirtyBaselineReason('other_verified')).toBe(false);
  });

  it('skips exclude_from_baseline cycles in historical median and attaches active in-transit orders', () => {
    const statsByItem = computeInventoryPeriodStats({
      context: {
        arrivals: [],
        benchmarks: [],
        daily_revenues: [],
        in_transit_items: [{
          deadline_at: '2027-01-06T00:00:00Z',
          id: 'transit-1',
          ordered_at: '2026-12-31T00:00:00Z',
          product_id: 'prod-1',
          product_name: '鲜牛奶',
          source_platform: 'mendian_guanjia',
          status: 'in_transit',
        }],
        prior_counts: [
          {
            count_unit: '盒',
            exclude_from_baseline: true, // Distorted cycle (should be skipped!)
            product_id: 'prod-1',
            product_name: '鲜牛奶',
            quantity: 2,
            rank: 1,
            spec: '950ml/盒',
            submitted_at: '2026-12-30T00:00:00Z',
            submitter_name: '员工A',
            task_id: 't-3',
          },
          {
            count_unit: '盒',
            exclude_from_baseline: false, // Clean cycle: 20 -> 10 over 5 days = 2/day
            product_id: 'prod-1',
            product_name: '鲜牛奶',
            quantity: 10,
            rank: 2,
            spec: '950ml/盒',
            submitted_at: '2026-12-25T00:00:00Z',
            submitter_name: '员工A',
            task_id: 't-2',
          },
          {
            count_unit: '盒',
            exclude_from_baseline: false,
            product_id: 'prod-1',
            product_name: '鲜牛奶',
            quantity: 20,
            rank: 3,
            spec: '950ml/盒',
            submitted_at: '2026-12-20T00:00:00Z',
            submitter_name: '员工A',
            task_id: 't-1',
          },
        ],
        reference_at: '2027-01-02T00:00:00Z',
        revenue_inputs: [],
        settings: {
          anomaly_alerts_enabled: true,
          api_key_configured: false,
          calibration_cycle_interval: 4,
          item_ai_analysis_enabled: true,
          min_calibration_days: 14,
          periodic_calibration_enabled: false,
          updated_at: null,
        },
        store_id: 'store-1',
        store_prev_submitted_at: '2026-12-30T00:00:00Z',
        task_id: 't-curr',
      },
      items: [{
        id: 'item-1',
        is_extra_item: false,
        product_id: 'prod-1',
        product_snapshot: {
          count_unit: '盒',
          name: '鲜牛奶',
          product_code: null,
          product_id: 'prod-1',
          spec: '950ml/盒',
        },
        quantity: 12,
        staff_note: null,
        status: 'completed',
      }],
    });

    const stats = statsByItem['item-1'];
    expect(stats.activeInTransit).toHaveLength(1);
    expect(stats.activeInTransit[0].id).toBe('transit-1');
    // Only the clean cycle (t-1 -> t-2: 10 consumed over 5 days = 2/day) is included; distorted t-2 -> t-3 is skipped!
    expect(stats.historicalPeriods).toHaveLength(1);
    expect(stats.historicalMedianDaily).toBe(2);
  });
});
