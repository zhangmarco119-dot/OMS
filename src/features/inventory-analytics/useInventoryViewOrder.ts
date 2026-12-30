import { useCallback, useEffect, useRef, useState } from 'react';

import { supabase } from '../../lib/supabase';
import { useAuth } from '../auth/AuthContext';
import { mergeReorderedSubset } from './inventoryOrder';

const storageKeyFor = (profileId: string, storeId: string) =>
  `storehub:inv-view-order:${profileId}:${storeId}`;

const readCachedOrder = (profileId: string | undefined, storeId: string | null | undefined): string[] => {
  if (!profileId || !storeId) return [];
  try {
    const raw = window.localStorage.getItem(storageKeyFor(profileId, storeId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0) : [];
  } catch {
    return [];
  }
};

const writeCachedOrder = (profileId: string | undefined, storeId: string | null | undefined, keys: string[]) => {
  if (!profileId || !storeId) return;
  try {
    window.localStorage.setItem(storageKeyFor(profileId, storeId), JSON.stringify(keys));
  } catch {
    // Ignore storage quota errors
  }
};

export interface UseInventoryViewOrderResult {
  orderedKeys: string[];
  reorderVisibleKeys: (currentVisibleKeys: readonly string[], fromIndex: number, toIndex: number) => void;
  saving: boolean;
}

/**
 * Loads and persists the user's default inventory sheet viewing order per store.
 * - Reads immediately from localStorage for zero-flicker rendering.
 * - Hydrates from Supabase (`get_inventory_view_order`) for cross-device consistency.
 * - Persists merged reorders optimistically to both localStorage and Supabase (`save_inventory_view_order`).
 */
export const useInventoryViewOrder = (
  storeId: string | null | undefined,
  enabled = true,
): UseInventoryViewOrderResult => {
  const auth = useAuth();
  const profileId = auth.profile?.id;

  const [orderedKeys, setOrderedKeys] = useState<string[]>(() =>
    enabled ? readCachedOrder(profileId, storeId) : [],
  );
  const [saving, setSaving] = useState(false);
  const orderedKeysRef = useRef(orderedKeys);
  orderedKeysRef.current = orderedKeys;
  const saveSeqRef = useRef(0);

  useEffect(() => {
    if (!enabled || !storeId || !profileId) {
      setOrderedKeys([]);
      return;
    }

    const cached = readCachedOrder(profileId, storeId);
    setOrderedKeys(cached);

    if (!supabase || typeof supabase.rpc !== 'function') return;
    let cancelled = false;

    Promise.resolve(supabase.rpc('get_inventory_view_order', { p_store_id: storeId }))
      .then((result) => {
        if (cancelled || !result || result.error || !Array.isArray(result.data)) return;
        const remoteKeys = result.data.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0);
        // Only overwrite local state if no newer local reorder has occurred in the meantime
        if (saveSeqRef.current > 0) return;
        if (remoteKeys.length > 0) {
          setOrderedKeys(remoteKeys);
          writeCachedOrder(profileId, storeId, remoteKeys);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [enabled, profileId, storeId]);

  const reorderVisibleKeys = useCallback((
    currentVisibleKeys: readonly string[],
    fromIndex: number,
    toIndex: number,
  ) => {
    if (!storeId || !profileId || fromIndex === toIndex) return;
    const nextKeys = mergeReorderedSubset(orderedKeysRef.current, currentVisibleKeys, fromIndex, toIndex);
    const seq = ++saveSeqRef.current;

    setOrderedKeys(nextKeys);
    orderedKeysRef.current = nextKeys;
    writeCachedOrder(profileId, storeId, nextKeys);

    if (!supabase || typeof supabase.rpc !== 'function') return;
    setSaving(true);
    Promise.resolve(supabase.rpc('save_inventory_view_order', {
      p_ordered_keys: nextKeys,
      p_store_id: storeId,
    }))
      .then((result) => {
        if (seq !== saveSeqRef.current) return;
        if (result && !result.error && Array.isArray(result.data)) {
          const confirmed = result.data.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0);
          setOrderedKeys(confirmed);
          writeCachedOrder(profileId, storeId, confirmed);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (seq === saveSeqRef.current) setSaving(false);
      });
  }, [profileId, storeId]);

  return {
    orderedKeys,
    reorderVisibleKeys,
    saving,
  };
};
