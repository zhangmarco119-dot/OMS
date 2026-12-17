import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { currentAppEnvironment, getEnvironmentNetworkRoutes } from '../../config/networkRoutes';
import { NetworkRouteSwitcher } from './NetworkRouteSwitcher';

describe('NetworkRouteSwitcher', () => {
  it('opens a simplified dialog with only Line 1 and Line 2 in row variant and switches to the selected route', () => {
    const onNavigate = vi.fn();
    const [directRoute] = getEnvironmentNetworkRoutes(currentAppEnvironment());
    render(<NetworkRouteSwitcher isAuthenticated onNavigate={onNavigate} variant="row" />);

    fireEvent.click(screen.getByRole('button', { name: /切换线路/ }));

    const dialog = screen.getByRole('dialog', { name: '切换线路' });
    expect(dialog).toHaveTextContent('线路一');
    expect(dialog).toHaveTextContent('线路二');
    expect(dialog).toHaveTextContent('切换后需重新登录');
    expect(dialog).not.toHaveTextContent(/腾讯云|Cloudflare|sslip\.io|pages\.dev|严格隔离/);

    fireEvent.click(within(dialog).getByRole('button', { name: /线路一/ }));
    expect(onNavigate).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^${directRoute.origin.replace(/\./g, '\\.')}/`)));
  });

  it('omits the post-login note on the login page compact trigger', () => {
    render(<NetworkRouteSwitcher onNavigate={vi.fn()} variant="compact" />);

    fireEvent.click(screen.getByRole('button', { name: /切换线路/ }));

    const dialog = screen.getByRole('dialog', { name: '切换线路' });
    expect(dialog).toHaveTextContent('线路一');
    expect(dialog).toHaveTextContent('线路二');
    expect(dialog).not.toHaveTextContent('切换后需重新登录');
  });
});
