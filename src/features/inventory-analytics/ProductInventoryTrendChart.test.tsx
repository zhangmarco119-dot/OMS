import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ProductInventoryTrendChart } from './ProductInventoryTrendChart';
import type { ProductInventoryTrendDataset } from './trendCalculator';

const dataset: ProductInventoryTrendDataset = {
  arrivals: [
    {
      arrival_date: '2026-12-22',
      arrival_time: '09:30:00',
      effective_at: '2026-12-22T01:30:00Z',
      item_id: 'a-1',
      note: null,
      product_id: 'p-1',
      product_name: '原味酸奶',
      quantity: 20,
      report_id: 'r-1',
      report_no: 'ARR-100',
      reporter_name: '测试员',
      submitted_at: '2026-12-22T01:35:00Z',
      unit: '杯',
    },
  ],
  benchmark: {
    calibrated_at: '2026-12-01T00:00:00Z',
    calibration_note: '',
    calibration_source: 'script',
    count_unit: '杯',
    critical_max_ratio: 2.8,
    expected_daily_consumption: 2.5,
    expected_per_10k_revenue: null,
    is_revenue_correlated: false,
    max_ratio: 1.85,
    min_ratio: 0.35,
    product_id: 'p-1',
    sample_periods: 3,
  },
  counts: [
    {
      count_unit: '杯',
      product_id: 'p-1',
      product_name: '原味酸奶',
      quantity: 30,
      spec: '120g',
      submitted_at: '2026-09-10T10:00:00Z',
      submitter_name: '员工甲',
      task_id: 't-old',
    },
    {
      count_unit: '杯',
      product_id: 'p-1',
      product_name: '原味酸奶',
      quantity: 18,
      spec: '120g',
      submitted_at: '2026-12-18T10:00:00Z',
      submitter_name: '员工甲',
      task_id: 't-1',
    },
    {
      count_unit: '杯',
      product_id: 'p-1',
      product_name: '原味酸奶',
      quantity: 13,
      spec: '120g',
      submitted_at: '2026-12-28T10:00:00Z',
      submitter_name: '员工乙',
      task_id: 't-2',
    },
  ],
  daily_revenues: [],
  product: {
    category_code: 'dairy',
    count_unit: '杯',
    created_at: '2026-01-01T00:00:00Z',
    id: 'p-1',
    is_active: true,
    name: '原味酸奶',
    product_code: null,
    sort_order: 1,
    spec: '120g',
    store_id: 's-1',
    store_name: '测试门店',
    updated_at: '2026-12-28T00:00:00Z',
  },
  reference_at: '2027-01-02T00:00:00Z',
  revenue_inputs: [],
  store_id: 's-1',
};

describe('ProductInventoryTrendChart', () => {
  it('renders combo chart metrics and switches between 1m, 3m, and 6m ranges', () => {
    render(
      <ProductInventoryTrendChart
        countUnit="杯"
        dataset={dataset}
        defaultRange="1m"
        productId="p-1"
        productName="原味酸奶"
        spec="120g"
        storeId="s-1"
      />,
    );

    expect(screen.getByText('库存与消耗趋势')).toBeInTheDocument();
    expect(screen.getByText('2 次盘点')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '近1月库存与消耗趋势图' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '近6月' }));
    expect(screen.getByText('3 次盘点')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '近6月库存与消耗趋势图' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '近3月' }));
    expect(screen.getByRole('img', { name: '近3月库存与消耗趋势图' })).toBeInTheDocument();
  });
});
