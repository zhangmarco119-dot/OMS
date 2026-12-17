import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { currentAppEnvironment, getEnvironmentNetworkRoutes } from '../../config/networkRoutes';
import { NetworkRouteSwitcher } from './NetworkRouteSwitcher';

describe('NetworkRouteSwitcher', () => {
  it('opens the dual-line dialog, explains independent login sessions, and switches to the selected route', () => {
    const onNavigate = vi.fn();
    const [directRoute] = getEnvironmentNetworkRoutes(currentAppEnvironment());
    render(<NetworkRouteSwitcher isAuthenticated onNavigate={onNavigate} variant="card" />);

    fireEvent.click(screen.getByRole('button', { name: '切换线路' }));

    const dialog = screen.getByRole('dialog', { name: '切换访问线路' });
    expect(dialog).toHaveTextContent('线路一 · 腾讯云直连');
    expect(dialog).toHaveTextContent('推荐');
    expect(dialog).toHaveTextContent('线路二 · Cloudflare 备用');
    expect(dialog).toHaveTextContent('浏览器登录状态相互独立');

    fireEvent.click(within(dialog).getByRole('button', { name: /线路一 · 腾讯云直连/ }));
    expect(onNavigate).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^${directRoute.origin.replace(/\./g, '\\.')}/`)));
  });
});
