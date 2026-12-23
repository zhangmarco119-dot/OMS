import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ProductFeedbackRecords } from './ProductFeedbackRecords';

const mocks = vi.hoisted(() => ({
  handleProductFeedbackAction: vi.fn(),
  loadProductFeedbackRecords: vi.fn(),
}));

vi.mock('./adminProductsService', async (importOriginal) => {
  const original = await importOriginal<typeof import('./adminProductsService')>();
  return {
    ...original,
    handleProductFeedbackAction: mocks.handleProductFeedbackAction,
    loadProductFeedbackRecords: mocks.loadProductFeedbackRecords,
  };
});

describe('ProductFeedbackRecords', () => {
  beforeEach(() => {
    mocks.loadProductFeedbackRecords.mockResolvedValue([{
      creatorName: '李天欣',
      feedback: {
        created_at: '2026-12-23T05:00:00.000Z',
        created_by: 'profile-1',
        feedback_type: 'incorrect',
        id: 'fb-1',
        note: '实际到货规格有调整',
        original_snapshot: {
          category_code: 'dairy',
          count_unit: '袋',
          name: '奶皮子',
          product_code: 'P001',
          product_id: 'prod-1',
          spec: '1千克/袋',
        },
        product_id: 'prod-1',
        resolution_note: null,
        resolved_at: null,
        resolved_by: null,
        status: 'open',
        store_id: 'store-1',
        suggested_changes: {
          category_code: 'dairy',
          count_unit: '包',
          name: '奶皮子',
          product_code: 'P001',
          product_id: 'prod-1',
          spec: '1.5千克/包',
        },
      },
      storeName: '宝珠奶酪（五道口店）',
    }]);
    mocks.handleProductFeedbackAction.mockResolvedValue({});
  });

  it('shows full non-truncated before/after field diffs and opens a detail view', async () => {
    render(<ProductFeedbackRecords />);

    expect(await screen.findByRole('button', { name: '全部' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '修改' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新增' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '归档' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /奶皮子 1千克\/袋 袋/ }));

    expect(screen.getByText('修改前后对比')).toBeInTheDocument();
    expect(screen.getByText('2 项有改动')).toBeInTheDocument();
    expect(screen.getByText('1千克/袋')).toBeInTheDocument();
    expect(screen.getByText('1.5千克/包')).toBeInTheDocument();
    expect(screen.getByText('袋')).toBeInTheDocument();
    expect(screen.getByText('包')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '查看详情' }));
    const dialog = await screen.findByRole('dialog', { name: '货品反馈详情' });
    expect(within(dialog).getByText('1千克/袋')).toBeInTheDocument();
    expect(within(dialog).getByText('1.5千克/包')).toBeInTheDocument();
    expect(within(dialog).getByText('实际到货规格有调整')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '关闭反馈详情' }));
    expect(screen.queryByRole('dialog', { name: '货品反馈详情' })).not.toBeInTheDocument();
  });
});
