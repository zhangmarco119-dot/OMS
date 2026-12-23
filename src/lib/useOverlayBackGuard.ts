import { useEffect, useRef } from 'react';

interface OverlayEntry {
  id: string;
  onClose: () => void;
}

const OVERLAY_STATE_KEY = '__storehubOverlayId';
let nextOverlaySeq = 0;
const overlayStack: OverlayEntry[] = [];
let suppressingProgrammaticPopCount = 0;
let popListenerAttached = false;

const getCurrentOverlayId = (): string | null => {
  if (typeof window === 'undefined') return null;
  const state = window.history.state;
  if (!state || typeof state !== 'object') return null;
  const value = (state as Record<string, unknown>)[OVERLAY_STATE_KEY];
  return typeof value === 'string' ? value : null;
};

const handlePopState = () => {
  if (suppressingProgrammaticPopCount > 0) {
    suppressingProgrammaticPopCount -= 1;
    return;
  }
  const top = overlayStack[overlayStack.length - 1];
  if (!top) return;
  if (getCurrentOverlayId() === top.id) return;
  overlayStack.pop();
  top.onClose();
};

const ensurePopListener = () => {
  if (popListenerAttached || typeof window === 'undefined') return;
  window.addEventListener('popstate', handlePopState);
  popListenerAttached = true;
};

/**
 * Registers a full-screen overlay/modal with browser history so Android
 * edge-swipe / hardware Back closes the overlay instead of jumping out of the
 * underlying list page back to the workbench.
 */
export function useOverlayBackGuard(isOpen: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  const entryRef = useRef<OverlayEntry | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    if (!isOpen) return undefined;

    ensurePopListener();
    const entry: OverlayEntry = {
      id: `storehub-overlay-${++nextOverlaySeq}`,
      onClose: () => onCloseRef.current(),
    };
    const baseState = window.history.state && typeof window.history.state === 'object'
      ? { ...(window.history.state as Record<string, unknown>) }
      : {};
    const existingOverlayId = getCurrentOverlayId();
    const isStaleOverlayEntry = Boolean(
      existingOverlayId && !overlayStack.some((item) => item.id === existingOverlayId),
    );

    overlayStack.push(entry);
    entryRef.current = entry;
    baseState[OVERLAY_STATE_KEY] = entry.id;

    try {
      if (isStaleOverlayEntry) {
        window.history.replaceState(baseState, '', window.location.href);
      } else {
        window.history.pushState(baseState, '', window.location.href);
      }
    } catch {
      // Restricted history contexts simply skip native back integration.
    }

    return () => {
      const currentEntry = entryRef.current;
      entryRef.current = null;
      if (!currentEntry) return;
      const index = overlayStack.findIndex((item) => item.id === currentEntry.id);
      if (index === -1) return;
      overlayStack.splice(index, 1);

      const closedUrl = window.location.href;
      window.setTimeout(() => {
        if (window.location.href === closedUrl && getCurrentOverlayId() === currentEntry.id) {
          suppressingProgrammaticPopCount += 1;
          window.history.back();
        }
      }, 0);
    };
  }, [isOpen]);
}
