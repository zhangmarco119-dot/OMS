import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useOverlayBackGuard } from './useOverlayBackGuard';

function OverlayProbe({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  useOverlayBackGuard(isOpen, onClose);
  return null;
}

describe('useOverlayBackGuard', () => {
  beforeEach(() => {
    window.history.replaceState({ idx: 2, key: 'tasks' }, '', '/app/admin/tasks');
  });

  it('closes the open overlay on popstate while preserving router history state', () => {
    const onClose = vi.fn();
    const { rerender } = render(<OverlayProbe isOpen={false} onClose={onClose} />);

    rerender(<OverlayProbe isOpen onClose={onClose} />);
    expect(window.location.pathname).toBe('/app/admin/tasks');
    expect((window.history.state as Record<string, unknown>).idx).toBe(2);
    expect(typeof (window.history.state as Record<string, unknown>).__storehubOverlayId).toBe('string');

    act(() => {
      window.history.replaceState({ idx: 2, key: 'tasks' }, '', '/app/admin/tasks');
      window.dispatchEvent(new PopStateEvent('popstate', { state: { idx: 2, key: 'tasks' } }));
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/app/admin/tasks');
  });

  it('pops only the top overlay when overlays are nested', () => {
    const closeOuter = vi.fn();
    const closeInner = vi.fn();
    const { rerender } = render(
      <>
        <OverlayProbe isOpen onClose={closeOuter} />
        <OverlayProbe isOpen={false} onClose={closeInner} />
      </>,
    );

    rerender(
      <>
        <OverlayProbe isOpen onClose={closeOuter} />
        <OverlayProbe isOpen onClose={closeInner} />
      </>,
    );

    const innerState = window.history.state as Record<string, unknown>;
    expect(typeof innerState.__storehubOverlayId).toBe('string');

    act(() => {
      window.history.replaceState({ __storehubOverlayId: 'outer-prev', idx: 2 }, '', '/app/admin/tasks');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(closeInner).toHaveBeenCalledTimes(1);
    expect(closeOuter).not.toHaveBeenCalled();

    act(() => {
      window.history.replaceState({ idx: 2, key: 'tasks' }, '', '/app/admin/tasks');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(closeOuter).toHaveBeenCalledTimes(1);
  });
});
