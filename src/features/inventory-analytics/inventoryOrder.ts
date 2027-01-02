import { asProductSnapshot, type TaskItemRow } from '../tasks/taskCalculations';

type OrderableItem = Pick<TaskItemRow, 'id' | 'product_id' | 'product_snapshot'> & {
  quantity?: number | null;
};

const isZeroInventoryQuantity = (item: OrderableItem): boolean => (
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
 * Applies a saved default viewing order to any inventory sheet item list.
 * - Priority 1: Items whose key exists in `savedKeys` appear first in their exact user-saved order
 *   (higher priority than the default zero-quantity rule).
 * - Priority 2: Unsaved items with non-zero (or uncounted) quantity appear next in their original order.
 * - Priority 3: Unsaved items with `quantity === 0` are placed at the very bottom in their original order.
 */
export const applyInventoryViewOrder = <T extends OrderableItem>(
  items: T[],
  savedKeys: readonly string[],
): T[] => {
  if (items.length <= 1) return items;
  const rankMap = new Map<string, number>();
  savedKeys.forEach((key, index) => {
    if (!rankMap.has(key)) rankMap.set(key, index);
  });

  return items
    .map((item, originalIndex) => {
      const rank = rankMap.get(inventoryItemOrderKey(item));
      return {
        group: rank !== undefined ? 0 : isZeroInventoryQuantity(item) ? 2 : 1,
        item,
        originalIndex,
        rank: rank ?? Number.MAX_SAFE_INTEGER,
      };
    })
    .sort((a, b) => a.group - b.group || a.rank - b.rank || a.originalIndex - b.originalIndex)
    .map((entry) => entry.item);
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
