import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

interface WindowWithHaptics extends Window {
  StoreHubHaptics?: {
    postMessage?: (message: string) => void;
  };
}

/**
 * Triggers a single crisp tactile vibration when an item lifts into drag mode.
 * Uses native Android WebView haptics bridge when running inside StoreHub APK,
 * and falls back to the standard Web Vibration API on mobile browsers.
 */
export const triggerLongPressHaptic = () => {
  try {
    const win = window as WindowWithHaptics;
    if (typeof win.StoreHubHaptics?.postMessage === 'function') {
      win.StoreHubHaptics.postMessage('long_press');
      return;
    }
  } catch {
    // Fall through to navigator.vibrate
  }
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(35);
    }
  } catch {
    // Ignore unsupported platforms
  }
};

interface MeasuredItem {
  centerDocY: number;
  height: number;
  id: string;
}

interface ActiveDragState {
  dragOffsetY: number;
  fromIndex: number;
  hoverIndex: number;
  itemId: string;
  shiftDistance: number;
}

interface UseLongPressReorderOptions {
  enabled: boolean;
  holdDelayMs?: number;
  itemIds: readonly string[];
  onReorder: (fromIndex: number, toIndex: number) => void;
}

const MOVE_CANCEL_THRESHOLD_PX = 8;
const EDGE_SCROLL_ZONE_PX = 84;
const MAX_EDGE_SCROLL_STEP_PX = 12;

export const useLongPressReorder = ({
  enabled,
  holdDelayMs = 360,
  itemIds,
  onReorder,
}: UseLongPressReorderOptions) => {
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);

  const itemElementsRef = useRef(new Map<string, HTMLElement>());
  const itemIdsRef = useRef(itemIds);
  itemIdsRef.current = itemIds;
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;

  const holdTimerRef = useRef<number | null>(null);
  const autoScrollRafRef = useRef<number | null>(null);
  const justDraggedUntilRef = useRef(0);

  const sessionRef = useRef<{
    active: boolean;
    fromIndex: number;
    hoverIndex: number;
    itemId: string;
    lastClientY: number;
    measured: MeasuredItem[];
    originCenterDocY: number;
    pointerId: number;
    shiftDistance: number;
    startClientX: number;
    startClientY: number;
    startScrollY: number;
  } | null>(null);

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current !== null) {
      window.cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
  }, []);

  const computeHoverIndex = useCallback((
    measured: MeasuredItem[],
    fromIndex: number,
    dragCenterDocY: number,
  ): number => {
    let target = fromIndex;
    for (let i = 0; i < measured.length; i += 1) {
      if (i === fromIndex) continue;
      if (i < fromIndex && dragCenterDocY < measured[i].centerDocY) {
        target = Math.min(target, i);
      } else if (i > fromIndex && dragCenterDocY > measured[i].centerDocY) {
        target = Math.max(target, i);
      }
    }
    return target;
  }, []);

  const updateDragPosition = useCallback((clientY: number) => {
    const session = sessionRef.current;
    if (!session || !session.active) return;

    session.lastClientY = clientY;
    const scrollDelta = window.scrollY - session.startScrollY;
    const dragOffsetY = (clientY - session.startClientY) + scrollDelta;
    const dragCenterDocY = session.originCenterDocY + dragOffsetY;
    const nextHover = computeHoverIndex(session.measured, session.fromIndex, dragCenterDocY);
    session.hoverIndex = nextHover;

    setDragState({
      dragOffsetY,
      fromIndex: session.fromIndex,
      hoverIndex: nextHover,
      itemId: session.itemId,
      shiftDistance: session.shiftDistance,
    });
  }, [computeHoverIndex]);

  const startAutoScrollLoop = useCallback(() => {
    stopAutoScroll();
    const tick = () => {
      const session = sessionRef.current;
      if (!session || !session.active) return;

      const viewportH = window.innerHeight;
      let delta = 0;
      if (session.lastClientY < EDGE_SCROLL_ZONE_PX) {
        const ratio = (EDGE_SCROLL_ZONE_PX - session.lastClientY) / EDGE_SCROLL_ZONE_PX;
        delta = -Math.ceil(ratio * MAX_EDGE_SCROLL_STEP_PX);
      } else if (session.lastClientY > viewportH - EDGE_SCROLL_ZONE_PX) {
        const ratio = (session.lastClientY - (viewportH - EDGE_SCROLL_ZONE_PX)) / EDGE_SCROLL_ZONE_PX;
        delta = Math.ceil(ratio * MAX_EDGE_SCROLL_STEP_PX);
      }

      if (delta !== 0) {
        const before = window.scrollY;
        window.scrollBy(0, delta);
        if (window.scrollY !== before) {
          updateDragPosition(session.lastClientY);
        }
      }

      autoScrollRafRef.current = window.requestAnimationFrame(tick);
    };
    autoScrollRafRef.current = window.requestAnimationFrame(tick);
  }, [stopAutoScroll, updateDragPosition]);

  const finishDrag = useCallback((commit: boolean) => {
    clearHoldTimer();
    stopAutoScroll();
    const session = sessionRef.current;
    sessionRef.current = null;

    if (session?.active) {
      justDraggedUntilRef.current = Date.now() + 280;
      setDragState(null);
      if (commit && session.hoverIndex !== session.fromIndex) {
        onReorderRef.current(session.fromIndex, session.hoverIndex);
      }
    }
  }, [clearHoldTimer, stopAutoScroll]);

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      const session = sessionRef.current;
      if (!session) return;
      if (session.pointerId !== undefined && event.pointerId !== undefined && event.pointerId !== session.pointerId) return;

      if (!session.active) {
        const dx = Math.abs(event.clientX - session.startClientX);
        const dy = Math.abs(event.clientY - session.startClientY);
        if (dx > MOVE_CANCEL_THRESHOLD_PX || dy > MOVE_CANCEL_THRESHOLD_PX) {
          clearHoldTimer();
          sessionRef.current = null;
        }
        return;
      }

      event.preventDefault();
      updateDragPosition(event.clientY);
    };

    const onTouchMove = (event: TouchEvent) => {
      if (sessionRef.current?.active) {
        event.preventDefault();
      }
    };

    const onPointerUp = (event: PointerEvent) => {
      const session = sessionRef.current;
      if (!session) return;
      if (session.pointerId !== undefined && event.pointerId !== undefined && event.pointerId !== session.pointerId) return;
      finishDrag(true);
    };

    const onPointerCancel = (event: PointerEvent) => {
      const session = sessionRef.current;
      if (!session) return;
      if (session.pointerId !== undefined && event.pointerId !== undefined && event.pointerId !== session.pointerId) return;
      finishDrag(false);
    };

    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);

    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      clearHoldTimer();
      stopAutoScroll();
    };
  }, [clearHoldTimer, finishDrag, stopAutoScroll, updateDragPosition]);

  // Cancel any active drag cleanly if disabled dynamically
  useEffect(() => {
    if (!enabled) finishDrag(false);
  }, [enabled, finishDrag]);

  const registerItemElement = useCallback((id: string) => (element: HTMLElement | null) => {
    if (element) itemElementsRef.current.set(id, element);
    else itemElementsRef.current.delete(id);
  }, []);

  const handleItemPointerDown = useCallback((
    itemId: string,
    index: number,
    event: ReactPointerEvent<HTMLElement>,
  ) => {
    if (!enabled || itemIdsRef.current.length <= 1) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    const target = event.target as HTMLElement | null;
    if (target?.closest('input, button, a, select, textarea')) return;

    clearHoldTimer();
    const pointerId = event.pointerId;
    const startClientX = event.clientX;
    const startClientY = event.clientY;
    const startScrollY = window.scrollY;

    sessionRef.current = {
      active: false,
      fromIndex: index,
      hoverIndex: index,
      itemId,
      lastClientY: startClientY,
      measured: [],
      originCenterDocY: 0,
      pointerId,
      shiftDistance: 0,
      startClientX,
      startClientY,
      startScrollY,
    };

    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      const session = sessionRef.current;
      if (!session || session.itemId !== itemId || session.pointerId !== pointerId) return;

      const currentIds = itemIdsRef.current;
      const scrollNow = window.scrollY;
      const measured: MeasuredItem[] = [];
      let measuredGap = 8;

      for (let i = 0; i < currentIds.length; i += 1) {
        const el = itemElementsRef.current.get(currentIds[i]);
        const rect = el?.getBoundingClientRect();
        const topDoc = (rect?.top ?? i * 68) + scrollNow;
        const height = rect?.height ?? 60;
        measured.push({
          centerDocY: topDoc + height / 2,
          height,
          id: currentIds[i],
        });
        if (i === 1 && el) {
          const prevRect = itemElementsRef.current.get(currentIds[0])?.getBoundingClientRect();
          if (prevRect && rect) {
            const rawGap = rect.top - prevRect.bottom;
            if (rawGap >= 0 && rawGap <= 48) measuredGap = rawGap;
          }
        }
      }

      const activeMeasured = measured[index];
      if (!activeMeasured) {
        sessionRef.current = null;
        return;
      }

      session.active = true;
      session.startScrollY = scrollNow;
      session.measured = measured;
      session.originCenterDocY = activeMeasured.centerDocY;
      session.shiftDistance = activeMeasured.height + measuredGap;

      triggerLongPressHaptic();

      setDragState({
        dragOffsetY: 0,
        fromIndex: index,
        hoverIndex: index,
        itemId,
        shiftDistance: session.shiftDistance,
      });

      startAutoScrollLoop();
    }, holdDelayMs);
  }, [clearHoldTimer, enabled, holdDelayMs, startAutoScrollLoop]);

  const getItemProps = useCallback((itemId: string, index: number) => {
    const isDraggingThis = dragState?.itemId === itemId;
    const isAnyDragging = dragState !== null;

    let style: CSSProperties | undefined;
    if (dragState) {
      if (isDraggingThis) {
        style = {
          position: 'relative',
          touchAction: 'none',
          transform: `translate3d(0, ${dragState.dragOffsetY}px, 0) scale(1.024)`,
          transition: 'box-shadow 180ms ease',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          zIndex: 40,
        };
      } else {
        let shiftY = 0;
        if (dragState.fromIndex < dragState.hoverIndex && index > dragState.fromIndex && index <= dragState.hoverIndex) {
          shiftY = -dragState.shiftDistance;
        } else if (dragState.fromIndex > dragState.hoverIndex && index >= dragState.hoverIndex && index < dragState.fromIndex) {
          shiftY = dragState.shiftDistance;
        }
        style = {
          transform: shiftY === 0 ? 'translate3d(0, 0, 0)' : `translate3d(0, ${shiftY}px, 0)`,
          transition: 'transform 200ms cubic-bezier(0.2, 0.9, 0.25, 1)',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        };
      }
    }

    return {
      isDragging: isDraggingThis,
      props: {
        'data-dragging': isDraggingThis ? 'true' : undefined,
        onContextMenu: (event: React.MouseEvent) => {
          if (enabled && (sessionRef.current !== null || isAnyDragging)) {
            event.preventDefault();
          }
        },
        onPointerDown: (event: ReactPointerEvent<HTMLElement>) => handleItemPointerDown(itemId, index, event),
        ref: registerItemElement(itemId),
        style,
      },
    };
  }, [dragState, enabled, handleItemPointerDown, registerItemElement]);

  const wasJustDragged = useCallback(() => Date.now() < justDraggedUntilRef.current, []);

  return {
    activeDragItemId: dragState?.itemId ?? null,
    getItemProps,
    isDragging: dragState !== null,
    wasJustDragged,
  };
};
