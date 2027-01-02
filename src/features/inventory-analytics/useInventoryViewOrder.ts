import { useCallback, useEffect, useRef, useState } from 'react';

import { supabase } from '../../lib/supabase';
import {
  inventoryItemOrderKey,
  mergeReorderedSubset,
  updatePinnedKeysAfterDrag,
  type OrderableItem,
} from './inventoryOrder';

interface StoredOrderState {
  orderedKeys: string[];
  pinnedKeys: string[];
}

const EMPTY_STATE: StoredOrderState = { orderedKeys: [], pinnedKeys: [] };

const storageKeyFor = (storeId: string) => `storehub:inv-store-view-order-v2:${storeId}`;

const toStringList = (value: unknown): string[] => (
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
    : []
);

const parseOrderPayload = (raw: unknown): StoredOrderState => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY_STATE;
  const record = raw as Record<string, unknown>;
  return {
    orderedKeys: toStringList(record.ordered_keys ?? record.orderedKeys),
    pinnedKeys: toStringList(record.pinned_keys ?? record.pinnedKeys),
  };
};

const readCachedOrder = (storeId: string | null | undefined): StoredOrderState => {
  if (!storeId) return EMPTY_STATE;
  try {
    const raw = window.localStorage.getItem(storageKeyFor(storeId));
    if (!raw) return EMPTY_STATE;
    return parseOrderPayload(JSON.parse(raw));
  } catch {
    return EMPTY_STATE;
  }
};

const writeCachedOrder = (storeId: string | null | undefined, state: StoredOrderState) => {
  if (!storeId) return;
  try {
    window.localStorage.setItem(storageKeyFor(storeId), JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
};

export interface UseInventoryViewOrderResult {
  orderedKeys: string[];
  pinnedKeys: string[];
  reorderVisibleItems: <T extends OrderableItem>(currentVisibleItems: readonly T[], fromIndex: number, toIndex: number) => void;
  saving: boolean;
}

/**
 * Loads and persists the shared per-store inventory sheet viewing order.
 * - Shared across all authorized accounts in the same store (`inventory_store_view_orders`).
 * - Tracks `pinnedKeys` separately so only explicitly dragged items override the default
 *   zero-quantity bottom rule.
 */
export const useInventoryViewOrder = (
  storeId: string | null | undefined,
  enabled = true,
): UseInventoryViewOrderResult => {
  const [state, setState] = useState<StoredOrderState>(() => (
    enabled ? readCachedOrder(storeId) : EMPTY_STATE
  ));
  const [saving, setSaving] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const saveSeqRef = useRef(0);

  useEffect(() => {
    if (!enabled || !storeId) {
      setState(EMPTY_STATE);
      return;
    }

    const cached = readCachedOrder(storeId);
    setState(cached);
    saveSeqRef.current = 0;

    if (!supabase || typeof supabase.rpc !== 'function') return;
    let cancelled = false;
    const rpc = supabase.rpc.bind(supabase) as unknown as (
      name: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: { message: string } | null }>;

    Promise.resolve(rpc('get_store_inventory_view_order', { p_store_id: storeId }))
      .then((result) => {
        if (cancelled || !result || result.error) return;
        if (saveSeqRef.current > 0) return;
        const remote = parseOrderPayload(result.data);
        setState(remote);
        writeCachedOrder(storeId, remote);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [enabled, storeId]);

  const reorderVisibleItems = useCallback(<T extends OrderableItem>(
    currentVisibleItems: readonly T[],
    fromIndex: number,
    toIndex: number,
  ) => {
    if (!storeId || fromIndex === toIndex) return;
    const visibleKeys = currentVisibleItems.map(inventoryItemOrderKey);
    const nextOrdered = mergeReorderedSubset(stateRef.current.orderedKeys, visibleKeys, fromIndex, toIndex);
    const nextPinned = updatePinnedKeysAfterDrag(stateRef.current.pinnedKeys, currentVisibleItems, fromIndex, toIndex);
    const nextState: StoredOrderState = { orderedKeys: nextOrdered, pinnedKeys: nextPinned };
    const seq = ++saveSeqRef.current;

    setState(nextState);
    stateRef.current = nextState;
    writeCachedOrder(storeId, nextState);

    if (!supabase || typeof supabase.rpc !== 'function') return;
    const rpc = supabase.rpc.bind(supabase) as unknown as (
      name: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: { message: string } | null }>;
    setSaving(true);
    Promise.resolve(rpc('save_store_inventory_view_order', {
      p_ordered_keys: nextOrdered,
      p_pinned_keys: nextPinned,
      p_store_id: storeId,
    }))
      .then((result) => {
        if (seq !== saveSeqRef.current) return;
        if (result && !result.error && result.data) {
          const confirmed = parseOrderPayload(result.data);
          setState(confirmed);
          writeCachedOrder(storeId, confirmed);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (seq === saveSeqRef.current) setSaving(false);
      });
  }, [storeId]);

  return {
    orderedKeys: state.orderedKeys,
    pinnedKeys: state.pinnedKeys,
    reorderVisibleItems,
    saving,
  };
};
