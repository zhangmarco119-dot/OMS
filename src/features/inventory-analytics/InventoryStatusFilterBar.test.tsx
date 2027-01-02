import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { InventoryStatusFilterBar } from './InventoryStatusFilterBar';
import {
  buildInventoryStatusFilterOptions,
  matchesInventoryStatusFilter,
  type InventoryStatusFilterKey,
} from './inventoryStatusFilter';
import type { InventoryItemInsight } from './useInventoryPeriodInsights';

const makeInsight = (
  flags: InventoryItemInsight['diagnosis']['flags'],
  isLowStock = false,
): InventoryItemInsight => ({
  diagnosis: {
    flags,
    isLowStock,
    primaryReason: flags[0]?.explanation ?? null,
    primaryShortLabel: flags[0]?.shortLabel ?? null,
    severity: flags.some((f) => f.severity === 'critical')
      ? 'critical'
      : flags.length > 0
        ? 'warning'
        : 'normal',
  },
  stats: {} as InventoryItemInsight['stats'],
});

const insightsByItemId: Record<string, InventoryItemInsight> = {
  'item-normal': makeInsight([]),
  'item-zero': makeInsight([{
    code: 'zero_consumption_active_item',
    explanation: '零消耗',
    severity: 'warning',
    shortLabel: '零消耗疑点',
  }]),
  'item-high': makeInsight([{
    code: 'consumption_critical_high',
    explanation: '消耗极高',
    severity: 'critical',
    shortLabel: '消耗极高',
  }]),
};

function FilterHarness() {
  const [active, setActive] = useState<InventoryStatusFilterKey | null>(null);
  const itemIds = Object.keys(insightsByItemId);
  const options = buildInventoryStatusFilterOptions(itemIds, insightsByItemId);
  const visible = itemIds.filter((id) => matchesInventoryStatusFilter(insightsByItemId[id], active));
  return (
    <div>
      <InventoryStatusFilterBar
        activeStatus={active}
        onSelectStatus={setActive}
        options={options}
        totalCount={itemIds.length}
      />
      <div data-testid="visible-items">{visible.join(',')}</div>
    </div>
  );
}

describe('InventoryStatusFilterBar', () => {
  it('filters items by normal, zero-consumption, critical-high, and resets with 全选', () => {
    render(<FilterHarness />);

    expect(screen.getByTestId('visible-items')).toHaveTextContent('item-normal,item-zero,item-high');

    fireEvent.click(screen.getByRole('button', { name: /正常/ }));
    expect(screen.getByTestId('visible-items')).toHaveTextContent('item-normal');

    fireEvent.click(screen.getByRole('button', { name: /消耗极高/ }));
    expect(screen.getByTestId('visible-items')).toHaveTextContent('item-high');

    fireEvent.click(screen.getByRole('button', { name: /零消耗疑点/ }));
    expect(screen.getByTestId('visible-items')).toHaveTextContent('item-zero');

    fireEvent.click(screen.getByRole('button', { name: /全选/ }));
    expect(screen.getByTestId('visible-items')).toHaveTextContent('item-normal,item-zero,item-high');
  });
});
