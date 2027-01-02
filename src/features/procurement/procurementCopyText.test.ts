import { describe, expect, it } from 'vitest';

import {
  buildAdminOrderConfirmationCopyText,
  buildStaffOrderCopyText,
} from './procurementCopyText';

const makeItem = (overrides: Partial<{
  id: string;
  name: string;
  order_confirmed: boolean | null;
  quantity: number | null;
  spec: string;
  staff_note: string | null;
  status: 'pending' | 'completed' | 'no_order_needed';
  unit: string;
}> = {}) => ({
  id: overrides.id ?? 'item-1',
  order_confirmed: overrides.order_confirmed ?? null,
  product_snapshot: {
    count_unit: overrides.unit ?? '袋',
    name: overrides.name ?? '酒酿米',
    product_code: null,
    product_id: 'prod-1',
    spec: overrides.spec ?? '1kg/袋',
  },
  quantity: overrides.quantity === undefined ? 10 : overrides.quantity,
  staff_note: overrides.staff_note ?? null,
  status: overrides.status ?? 'completed',
});

describe('procurementCopyText', () => {
  it('builds WeChat-group-ready staff order request text with optional quantities', () => {
    const text = buildStaffOrderCopyText({
      items: [
        makeItem({ id: '1', name: '酒酿米', quantity: 10, spec: '1kg/袋', unit: '袋' }),
        makeItem({ id: '2', name: '半干奶皮子', quantity: null, spec: '100g/包', unit: '包' }),
        makeItem({ id: '3', name: '未勾选货品', quantity: null, status: 'pending' }),
        makeItem({ id: '4', name: '无需订货品', quantity: null, status: 'no_order_needed' }),
      ],
      storeName: '五道口店',
      submittedAt: '2027-01-02T02:30:00Z',
      submitterName: '张贺阳',
    });

    expect(text).toContain('【五道口店 · 订货申请】');
    expect(text).toContain('申请人：张贺阳');
    expect(text).toContain('共 2 项货品：');
    expect(text).toContain('1. 酒酿米（1kg/袋） × 10袋');
    expect(text).toContain('2. 半干奶皮子（100g/包）');
    expect(text).not.toContain('未勾选货品');
    expect(text).not.toContain('无需订货品');
  });

  it('builds admin order confirmation text with ✓ after confirmed names and ✗ after unconfirmed names', () => {
    const text = buildAdminOrderConfirmationCopyText({
      confirmedItemIds: ['1', '3'],
      expectedDays: 6,
      items: [
        makeItem({ id: '1', name: '酒酿米', quantity: 10, unit: '袋' }),
        makeItem({ id: '2', name: '玫瑰原浆B', quantity: null, unit: '袋' }),
        makeItem({ id: '3', name: '90-375U塑杯', quantity: null, unit: '条' }),
      ],
      platform: 'mendian_guanjia',
      reviewedAt: '2027-01-02T03:00:00Z',
      storeName: '五道口店',
    });

    expect(text).toContain('【五道口店 · 订货确认公示】');
    expect(text).toContain('渠道：门店管家 · 预计最长6天内到货');
    expect(text).toContain('已订 2 项 ✓ / 未订 1 项 ✗：');
    expect(text).toContain('1. 酒酿米 ✓（10袋）');
    expect(text).toContain('2. 玫瑰原浆B ✗');
    expect(text).toContain('3. 90-375U塑杯 ✓');
  });
});
