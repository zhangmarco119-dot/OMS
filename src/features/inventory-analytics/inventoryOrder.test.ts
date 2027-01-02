import { describe, expect, it } from 'vitest';

import {
  applyInventoryViewOrder,
  inventoryItemOrderKey,
  mergeReorderedSubset,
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
      makeItem('1', 'prod-a', '牛奶'),
      makeItem('2', 'prod-b', '蓝莓'),
      makeItem('3', 'prod-c', '燕麦'),
      makeItem('4', 'prod-new', '新品芒果'),
    ];
    const ordered = applyInventoryViewOrder(items, ['p:prod-c', 'p:prod-a', 'p:prod-b']);
    expect(ordered.map((item) => item.product_id)).toEqual(['prod-c', 'prod-a', 'prod-b', 'prod-new']);
  });

  it('handles partial sheets cleanly and merges reorders without breaking absent items order', () => {
    const saved = ['p:a', 'p:b', 'p:c', 'p:d', 'p:e'];
    // Subset sheet only has b, d, e
    const visible = ['p:b', 'p:d', 'p:e'];
    // Drag e (index 2) to top before b (index 0)
    const mergedUp = mergeReorderedSubset(saved, visible, 2, 0);
    expect(mergedUp).toEqual(['p:a', 'p:e', 'p:b', 'p:c', 'p:d']);

    // Next time full sheet opens, a stays first, e is right before b, c stays between b and d!
    const fullItems = [
      makeItem('1', 'a', 'A'),
      makeItem('2', 'b', 'B'),
      makeItem('3', 'c', 'C'),
      makeItem('4', 'd', 'D'),
      makeItem('5', 'e', 'E'),
    ];
    expect(applyInventoryViewOrder(fullItems, mergedUp).map((item) => item.product_id)).toEqual([
      'a', 'e', 'b', 'c', 'd',
    ]);
  });

  it('anchors a dragged item after its new previous neighbor when dragging downward', () => {
    const saved = ['p:a', 'p:b', 'p:c', 'p:d', 'p:e'];
    const visible = ['p:a', 'p:c', 'p:e'];
    // Drag a (0) after c (1) -> visible becomes [c, a, e]
    const mergedDown = mergeReorderedSubset(saved, visible, 0, 1);
    expect(mergedDown).toEqual(['p:b', 'p:c', 'p:a', 'p:d', 'p:e']);
  });

  it('uses normalized product name key for extra items without product_id', () => {
    const extra = makeItem('item-extra', null, '  临时  草莓  ');
    expect(inventoryItemOrderKey(extra)).toBe('n:临时 草莓');
  });

  it('places quantity === 0 items at the bottom by default when no manual order exists', () => {
    const items = [
      makeItem('1', 'prod-a', '牛奶', 0),
      makeItem('2', 'prod-b', '蓝莓', 5),
      makeItem('3', 'prod-c', '燕麦', 0),
      makeItem('4', 'prod-d', '酸奶', null),
      makeItem('5', 'prod-e', '糖浆', 2),
    ];
    const ordered = applyInventoryViewOrder(items, []);
    expect(ordered.map((item) => item.product_id)).toEqual([
      'prod-b',
      'prod-d',
      'prod-e',
      'prod-a',
      'prod-c',
    ]);
  });

  it('gives user manual saved order higher priority than the default zero-quantity bottom rule', () => {
    const items = [
      makeItem('1', 'prod-a', '牛奶', 0),
      makeItem('2', 'prod-b', '蓝莓', 5),
      makeItem('3', 'prod-unseen-zero', '新品零库存', 0),
      makeItem('4', 'prod-unseen-pos', '新品有库存', 3),
    ];
    // User manually placed prod-a (even though qty is 0) before prod-b
    const ordered = applyInventoryViewOrder(items, ['p:prod-a', 'p:prod-b']);
    expect(ordered.map((item) => item.product_id)).toEqual([
      'prod-a',
      'prod-b',
      'prod-unseen-pos',
      'prod-unseen-zero',
    ]);
  });
});
