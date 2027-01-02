import { asProductSnapshot, type TaskItemRow } from '../tasks/taskCalculations';

export type OrderableItem = Pick<TaskItemRow, 'id' | 'product_id' | 'product_snapshot'> & {
  quantity?: number | null;
};

export const isZeroInventoryQuantity = (item: Pick<OrderableItem, 'quantity'>): boolean => (
  typeof item.quantity === 'number' && Number.isFinite(item.quantity) && item.quantity === 0
);

const normalizeName = (value: string | null | undefined) => (value ?? '')
  .normalize('NFKC')
  .trim()
  .replace(/\s+/g, ' ')
  .toLocaleLowerCase('zh-CN');

/**
 * Stable cross-sheet identifier for an inventory item so saved viewing orders
 * survive across different weeks, partial category counts, recounts, and product edits.
 */
export const inventoryItemOrderKey = (item: OrderableItem): string => {
  if (item.product_id) return `p:${item.product_id}`;
  const snapshot = asProductSnapshot(item.product_snapshot);
  const nameKey = normalizeName(snapshot.name);
  return nameKey ? `n:${nameKey}` : `i:${item.id}`;
};

/**
 * Applies the store's shared viewing order to any inventory sheet item list:
 * - Upper zone (zone 0): All non-zero (or uncounted) items PLUS any item explicitly
 *   manually dragged (`pinnedKeys`), ordered by saved relative `orderedKeys` then original index.
 * - Bottom zone (zone 1): All other untouched items whose current `quantity === 0`,
 *   automatically placed at the bottom in their saved/original relative order.
 */
export const applyInventoryViewOrder = <T extends OrderableItem>(
  items: T[],
  savedKeys: readonly string[],
  pinnedKeys: readonly string[] = [],
): T[] => {
  if (items.length <= 1) return items;
  const rankMap = new Map<string, number>();
  savedKeys.forEach((key, index) => {
    if (!rankMap.has(key)) rankMap.set(key, index);
  });
  const pinnedSet = new Set(pinnedKeys);

  return items
    .map((item, originalIndex) => {
      const key = inventoryItemOrderKey(item);
      const rank = rankMap.get(key) ?? Number.MAX_SAFE_INTEGER;
      const sinkToBottom = isZeroInventoryQuantity(item) && !pinnedSet.has(key);
      return {
        item,
        originalIndex,
        rank,
        zone: sinkToBottom ? 1 : 0,
      };
    })
    .sort((a, b) => a.zone - b.zone || a.rank - b.rank || a.originalIndex - b.originalIndex)
    .map((entry) => entry.item);
};

/**
 * Updates the set of explicitly manually-positioned (`pinned`) item keys after a drag:
 * - Normally, dragging an item pins that moved item so its manual placement takes
 *   higher priority than the default zero-quantity bottom rule.
 * - Exception: if a zero-quantity item is dragged down into the bottom zero-quantity zone
 *   (no non-zero item appears after its drop slot, and the item right before it is also
 *   an unpinned zero-quantity item), unpin it so it naturally belongs to the bottom zone.
 */
export const updatePinnedKeysAfterDrag = <T extends OrderableItem>(
  currentPinnedKeys: readonly string[],
  currentVisibleItems: readonly T[],
  fromIndex: number,
  toIndex: number,
): string[] => {
  if (
    fromIndex === toIndex
    || fromIndex < 0
    || toIndex < 0
    || fromIndex >= currentVisibleItems.length
    || toIndex >= currentVisibleItems.length
  ) {
    return [...currentPinnedKeys];
  }

  const nextVisible = [...currentVisibleItems];
  const [movedItem] = nextVisible.splice(fromIndex, 1);
  nextVisible.splice(toIndex, 0, movedItem);
  const movedKey = inventoryItemOrderKey(movedItem);

  const pinnedSet = new Set(currentPinnedKeys);
  const movedIsZero = isZeroInventoryQuantity(movedItem);
  const hasNonZeroAfter = nextVisible.slice(toIndex + 1).some((item) => !isZeroInventoryQuantity(item));
  const prevItem = toIndex > 0 ? nextVisible[toIndex - 1] : null;
  const prevIsUnpinnedZero = Boolean(
    prevItem && isZeroInventoryQuantity(prevItem) && !pinnedSet.has(inventoryItemOrderKey(prevItem)),
  );

  if (movedIsZero && !hasNonZeroAfter && prevIsUnpinnedZero) {
    pinnedSet.delete(movedKey);
  } else {
    pinnedSet.add(movedKey);
  }

  return [...pinnedSet];
};

/**
 * Merges a single drag-reorder action `(fromIndex -> toIndex)` on the currently visible
 * (possibly partial or filtered) list back into the full persisted `savedKeys` list
 * WITHOUT losing the relative positions of items absent from the current sheet.
 */
export const mergeReorderedSubset = (
  savedKeys: readonly string[],
  currentVisibleKeys: readonly string[],
  fromIndex: number,
  toIndex: number,
): string[] => {
  if (
    fromIndex === toIndex
    || fromIndex < 0
    || toIndex < 0
    || fromIndex >= currentVisibleKeys.length
    || toIndex >= currentVisibleKeys.length
  ) {
    return [...savedKeys];
  }

  const movedKey = currentVisibleKeys[fromIndex];
  const nextVisible = [...currentVisibleKeys];
  nextVisible.splice(fromIndex, 1);
  nextVisible.splice(toIndex, 0, movedKey);

  // Start with existing saved order and append any previously unseen visible keys
  // in their pre-drag order so every visible neighbor has a concrete anchor slot.
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const key of savedKeys) {
    if (key && !seen.has(key)) {
      seen.add(key);
      merged.push(key);
    }
  }
  for (const key of currentVisibleKeys) {
    if (key && !seen.has(key)) {
      seen.add(key);
      merged.push(key);
    }
  }

  // Remove movedKey from its previous position in merged
  const existingIdx = merged.indexOf(movedKey);
  if (existingIdx !== -1) {
    merged.splice(existingIdx, 1);
  }

  // Anchor movedKey against its new immediate neighbor in nextVisible
  if (toIndex === 0) {
    const nextNeighbor = nextVisible[1];
    const anchorIdx = nextNeighbor ? merged.indexOf(nextNeighbor) : 0;
    merged.splice(anchorIdx >= 0 ? anchorIdx : 0, 0, movedKey);
  } else {
    const prevNeighbor = nextVisible[toIndex - 1];
    const anchorIdx = prevNeighbor ? merged.indexOf(prevNeighbor) : merged.length - 1;
    merged.splice(anchorIdx >= 0 ? anchorIdx + 1 : merged.length, 0, movedKey);
  }

  return merged;
};
