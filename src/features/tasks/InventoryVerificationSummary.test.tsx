import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import {
  InventoryVerificationSummary,
  type ItemAnomalyResolutionDraft,
} from './InventoryVerificationSummary';
import type { InventoryItemInsight } from '../inventory-analytics/useInventoryPeriodInsights';
import type { TaskItemRow } from './taskCalculations';

const makeTaskItem = (overrides: Partial<TaskItemRow> & { name?: string }): TaskItemRow => ({
  created_at: '2027-01-02T00:00:00Z',
  id: overrides.id ?? 'item-1',
  is_extra_item: false,
  product_action_status: null,
  product_id: overrides.product_id ?? 'prod-1',
  product_snapshot: {
    count_unit: '袋',
    name: overrides.name ?? '酒酿米',
    product_code: null,
    product_id: overrides.product_id ?? 'prod-1',
    spec: '1kg/袋',
  },
  quantity: overrides.quantity ?? 20,
  sort_order: 1,
  staff_note: null,
  status: 'completed',
  store_id: 'store-1',
  task_id: 'task-1',
  updated_at: '2027-01-02T00:00:00Z',
  ...overrides,
});

const makeCriticalInsight = (itemId: string): InventoryItemInsight => ({
  diagnosis: {
    flags: [{
      code: 'negative_consumption',
      explanation: '期末库存比上期结存+期间到货多出 10 袋，消耗为负。',
      severity: 'critical',
      shortLabel: '消耗为负',
    }],
    isLowStock: false,
    primaryReason: '期末库存比上期结存+期间到货多出 10 袋，消耗为负。',
    primaryShortLabel: '消耗为负',
    severity: 'critical',
  },
  stats: {
    activeInTransit: [{
      deadline_at: '2027-01-06T00:00:00Z',
      id: 'transit-99',
      ordered_at: '2027-01-01T00:00:00Z',
      product_id: 'prod-1',
      product_name: '酒酿米',
      source_platform: 'mendian_guanjia',
      status: 'in_transit',
    }],
    arrivalCount: 0,
    arrivalEntries: [],
    arrivalTotalConverted: 0,
    benchmark: null,
    consumptionPer10kRevenue: null,
    countUnit: '袋',
    currentQuantity: 20,
    dailyConsumption: -2,
    estimatedConsumption: -10,
    estimatedDaysLeft: null,
    hasUnconvertedArrivals: false,
    historicalMedianDaily: null,
    historicalMedianPer10kRevenue: null,
    historicalPeriods: [],
    itemId,
    periodDays: 5,
    periodRevenue: { amount: null, dailyAverage: null, label: '', source: 'none' },
    prevCount: {
      conversionFormula: '',
      converted: true,
      convertedQuantity: 10,
      rawQuantity: 10,
      rawUnit: '袋',
      submittedAt: '2026-12-28T00:00:00Z',
      submitterName: '员工A',
      taskId: 'prev-1',
    },
    productId: 'prod-1',
    productName: '酒酿米',
    recentCounts: [],
    spec: '1kg/袋',
    stockDelta: 10,
    unconvertedArrivals: [],
  },
});

function Wrapper({ onSubmit }: { onSubmit: ReturnType<typeof vi.fn> }) {
  const [resolutions, setResolutions] = useState<Record<string, ItemAnomalyResolutionDraft>>({});
  const [selectedArchiveIds, setSelectedArchiveIds] = useState<string[]>([]);
  const items = [
    makeTaskItem({ id: 'item-1', name: '酒酿米', product_id: 'prod-1', quantity: 20 }),
    makeTaskItem({ id: 'item-2', name: '停用糖浆', product_id: 'prod-2', quantity: 0 }),
  ];

  return (
    <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
      <InventoryVerificationSummary
        canRequestArchive
        insightsByItemId={{ 'item-1': makeCriticalInsight('item-1') }}
        inventoryRecountOnly={false}
        isSubmitting={false}
        items={items}
        linkedV2TaskId={null}
        onAddExtra={vi.fn()}
        onBackToEdit={vi.fn()}
        onJumpToItem={vi.fn()}
        onSubmit={onSubmit}
        onUpdateItemQuantity={vi.fn().mockResolvedValue(undefined)}
        pendingCount={0}
        processedCount={2}
        resolutions={resolutions}
        selectedArchiveIds={selectedArchiveIds}
        setResolutions={setResolutions}
        setSelectedArchiveIds={setSelectedArchiveIds}
        submitMessage={null}
        submitted={false}
        totalCount={2}
      />
    </MemoryRouter>
  );
}

describe('InventoryVerificationSummary', () => {
  it('blocks submission until critical anomaly has a reason, hides penalty wording, and passes zero-archive selections', () => {
    const onSubmit = vi.fn();
    render(<Wrapper onSubmit={onSubmit} />);

    // Submit button is disabled while critical item is unresolved
    const blockedButton = screen.getByRole('button', { name: /请先处理 1 项高危异常/ });
    expect(blockedButton).toBeDisabled();
    // In-transit quick link appears for negative consumption with active in-transit order
    expect(screen.getByRole('link', { name: '去补登到货' })).toHaveAttribute('href', '/app/arrivals?inTransitId=transit-99');
    // Zero penalty wording anywhere on staff verification summary
    expect(document.body.textContent).not.toMatch(/扣绩效|扣分|罚款/);

    // Select a neutral reason -> unlocks submit
    fireEvent.click(screen.getByRole('button', { name: '期间到货漏登记' }));
    const submitButton = screen.getByRole('button', { name: '提交本次盘点' });
    expect(submitButton).toBeEnabled();

    // Open zero-quantity section and select item-2 for archive
    fireEvent.click(screen.getByRole('button', { name: /本次盘点为 0/ }));
    fireEvent.click(screen.getByLabelText(/停用糖浆/));

    fireEvent.click(submitButton);
    expect(onSubmit).toHaveBeenCalledWith({
      archiveItemIds: ['item-2'],
      resolutions: {
        'item-1': { reasonCode: 'missed_arrival', reasonNote: '' },
      },
    });
  });
});
