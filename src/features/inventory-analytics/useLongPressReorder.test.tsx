import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useLongPressReorder } from './useLongPressReorder';

function ReorderHarness({
  items,
  onReorder,
}: {
  items: string[];
  onReorder: (from: number, to: number) => void;
}) {
  const reorder = useLongPressReorder({
    enabled: true,
    holdDelayMs: 300,
    itemIds: items,
    onReorder,
  });

  return (
    <div>
      {items.map((id, index) => {
        const { isDragging, props } = reorder.getItemProps(id, index);
        return (
          <div data-testid={`item-${id}`} key={id} {...props}>
            {id}{isDragging ? ' (floating)' : ''}
          </div>
        );
      })}
    </div>
  );
}

describe('useLongPressReorder', () => {
  const mockRects = (ids: string[]) => {
    ids.forEach((id, index) => {
      const el = screen.getByTestId(`item-${id}`);
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
        bottom: index * 68 + 60,
        height: 60,
        left: 0,
        right: 320,
        toJSON: () => ({}),
        top: index * 68,
        width: 320,
        x: 0,
        y: index * 68,
      });
    });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const dispatchPointer = (
    target: Window | Element,
    type: 'pointerdown' | 'pointermove' | 'pointerup',
    coords: { clientX: number; clientY: number; pointerId?: number },
  ) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      button: 0,
      cancelable: true,
      clientX: coords.clientX,
      clientY: coords.clientY,
    });
    Object.defineProperty(event, 'pointerId', { value: coords.pointerId ?? 1 });
    Object.defineProperty(event, 'pointerType', { value: 'touch' });
    fireEvent(target, event);
  };

  it('triggers haptic vibration on long press, floats the card, displaces siblings, and commits reorder on drop', () => {
    const onReorder = vi.fn();
    render(<ReorderHarness items={['a', 'b', 'c']} onReorder={onReorder} />);
    mockRects(['a', 'b', 'c']);

    const itemA = screen.getByTestId('item-a');
    dispatchPointer(itemA, 'pointerdown', { clientX: 50, clientY: 30, pointerId: 1 });

    act(() => {
      vi.advanceTimersByTime(310);
    });

    expect(navigator.vibrate).toHaveBeenCalledWith(35);
    expect(itemA).toHaveAttribute('data-dragging', 'true');

    // Drag item A down past item B and item C
    dispatchPointer(window, 'pointermove', { clientX: 50, clientY: 180, pointerId: 1 });
    const itemB = screen.getByTestId('item-b');
    expect(itemB.style.transform).toContain('translate3d(0, -68px, 0)');

    dispatchPointer(window, 'pointerup', { clientX: 50, clientY: 180, pointerId: 1 });
    expect(onReorder).toHaveBeenCalledWith(0, 2);
  });

  it('cancels long press if the user scrolls before the hold timer elapses', () => {
    const onReorder = vi.fn();
    render(<ReorderHarness items={['a', 'b', 'c']} onReorder={onReorder} />);
    mockRects(['a', 'b', 'c']);

    const itemA = screen.getByTestId('item-a');
    dispatchPointer(itemA, 'pointerdown', { clientX: 50, clientY: 30, pointerId: 2 });
    dispatchPointer(window, 'pointermove', { clientX: 50, clientY: 60, pointerId: 2 });

    act(() => {
      vi.advanceTimersByTime(400);
    });

    expect(navigator.vibrate).not.toHaveBeenCalled();
    expect(itemA).not.toHaveAttribute('data-dragging', 'true');
    expect(onReorder).not.toHaveBeenCalled();
  });
});
