import { describe, expect, it } from 'vitest';

import {
  applyInventoryViewOrder,
  inventoryItemOrderKey,
  mergeReorderedSubset,
  updatePinnedKeysAfterDrag,
} from './inventoryOrder';

const makeItem = (id: string, productId: string | null, name: string, quantity: number | null = 5) => ({
  id,
  product_id: productId,
  product_snapshot: { count_unit: '盒', name, product_code: null, product_id: productId, spec: '' },
  quantity,
});

describe('inventoryOrder', () => {
  it('orders items according to saved keys and appends newly added unseen items at the end', () => {
    const items = [
      makeItem('1', 'prod-a', '牛奶', 5),
      makeItem('2', 'prod-b', '蓝莓', 3),
      makeItem('3', 'prod-c', '燕麦', 4),
      makeItem('4', 'prod-new', '新品芒果', 2),
    ];
    const ordered = applyInventoryViewOrder(items, ['p:prod-c', 'p:prod-a', 'p:prod-b']);
    expect(ordered.map((item) => item.product_id)).toEqual(['prod-c', 'prod-a', 'prod-b', 'prod-new']);
  });

  it('handles partial sheets cleanly and merges reorders without breaking absent items order', () => {
    const saved = ['p:a', 'p:b', 'p:c', 'p:d', 'p:e'];
    const visible = ['p:b', 'p:d', 'p:e'];
    const mergedUp = mergeReorderedSubset(saved, visible, 2, 0);
    expect(mergedUp).toEqual(['p:a', 'p:e', 'p:b', 'p:c', 'p:d']);

    const fullItems = [
      makeItem('1', 'a', 'A', 4),
      makeItem('2', 'b', 'B', 3),
      makeItem('3', 'c', 'C', 2),
      makeItem('4', 'd', 'D', 5),
      makeItem('5', 'e', 'E', 1),
    ];
    expect(applyInventoryViewOrder(fullItems, mergedUp, ['p:e']).map((item) => item.product_id)).toEqual([
      'a', 'e', 'b', 'c', 'd',
    ]);
  });

  it('anchors a dragged item after its new previous neighbor when dragging downward', () => {
    const saved = ['p:a', 'p:b', 'p:c', 'p:d', 'p:e'];
    const visible = ['p:a', 'p:c', 'p:e'];
    const mergedDown = mergeReorderedSubset(saved, visible, 0, 1);
    expect(mergedDown).toEqual(['p:b', 'p:c', 'p:a', 'p:d', 'p:e']);
  });

  it('uses normalized product name key for extra items without product_id', () => {
    const extra = makeItem('item-extra', null, '  临时  草莓  ', 1);
    expect(inventoryItemOrderKey(extra)).toBe('n:临时 草莓');
  });

  it('sinks untouched zero-quantity items to the bottom even when orderedKeys contains the whole sheet', () => {
    const items = [
      makeItem('1', 'prod-a', '牛奶', 0),
      makeItem('2', 'prod-b', '蓝莓', 5),
      makeItem('3', 'prod-c', '燕麦', 0),
      makeItem('4', 'prod-d', '酸奶', null),
      makeItem('5', 'prod-e', '糖浆', 2),
    ];
    // Even if all 5 keys are in orderedKeys, ONLY prod-c was explicitly dragged (pinned).
    // Untouched prod-a (qty 0) MUST still sink to the bottom while pinned prod-c stays where user placed it!
    const ordered = applyInventoryViewOrder(
      items,
      ['p:prod-a', 'p:prod-c', 'p:prod-b', 'p:prod-d', 'p:prod-e'],
      ['p:prod-c'],
    );
    expect(ordered.map((item) => item.product_id)).toEqual([
      'prod-c', // pinned by user drag -> stays on top even with qty 0
      'prod-b',
      'prod-d',
      'prod-e',
      'prod-a', // untouched & qty 0 -> automatically sunk to bottom!
    ]);
  });

  it('pins a dragged item and unpins a zero-quantity item when dragged back into the bottom zero zone', () => {
    const items = [
      makeItem('1', 'a', 'A', 5),
      makeItem('2', 'b', 'B', 3),
      makeItem('3', 'z1', 'Z1', 0),
      makeItem('4', 'z2', 'Z2', 0),
    ];
    // Drag z1 (index 2) to top (index 0) -> z1 becomes pinned
    const pinnedAfterUp = updatePinnedKeysAfterDrag([], items, 2, 0);
    expect(pinnedAfterUp).toEqual(['p:z1']);

    // Now visible order is [z1(0), a(5), b(3), z2(0)]. Drag z1 (index 0) down to index 3 (after z2) -> unpinned!
    const afterUpItems = [items[2], items[0], items[1], items[3]];
    const pinnedAfterDown = updatePinnedKeysAfterDrag(pinnedAfterUp, afterUpItems, 0, 3);
    expect(pinnedAfterDown).toEqual([]);
  });
});
