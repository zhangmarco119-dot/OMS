import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { currentAppEnvironment, getEnvironmentNetworkRoutes } from '../../config/networkRoutes';
import { NetworkRouteSwitcher } from './NetworkRouteSwitcher';

describe('NetworkRouteSwitcher', () => {
  afterEach(() => {
    delete window.StoreHubDownloads;
    delete window.StoreHubRoute;
    delete window.__storehubAndroidDownloads;
  });

  it('opens a simplified dialog with only Line 1 and Line 2 in row variant and switches to the selected route', () => {
    const onNavigate = vi.fn();
    const [directRoute] = getEnvironmentNetworkRoutes(currentAppEnvironment());
    render(<NetworkRouteSwitcher isAuthenticated onNavigate={onNavigate} variant="row" />);

    fireEvent.click(screen.getByRole('button', { name: /切换线路/ }));

    const dialog = screen.getByRole('dialog', { name: '切换线路' });
    expect(dialog).toHaveTextContent('线路一');
    expect(dialog).toHaveTextContent('线路二');
    expect(dialog).toHaveTextContent('切换后需重新登录');
    expect(dialog).not.toHaveTextContent(/腾讯云|Cloudflare|sslip\.io|pages\.dev|严格隔离|旧版/);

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

  it('uses the native StoreHubRoute bridge without showing an update prompt when running inside the updated Android APK', () => {
    const postMessage = vi.fn();
    const [directRoute] = getEnvironmentNetworkRoutes(currentAppEnvironment());
    window.StoreHubDownloads = { postMessage: vi.fn() };
    window.StoreHubRoute = { postMessage };

    render(<NetworkRouteSwitcher isAuthenticated variant="row" />);
    fireEvent.click(screen.getByRole('button', { name: /切换线路/ }));

    const dialog = screen.getByRole('dialog', { name: '切换线路' });
    expect(dialog).not.toHaveTextContent('旧版');

    fireEvent.click(within(dialog).getByRole('button', { name: /线路一/ }));
    expect(postMessage).toHaveBeenCalledWith(JSON.stringify({
      action: 'navigate',
      url: `${directRoute.origin}/`,
    }));
  });

  it('shows a direct APK update prompt when running inside an older Android APK shell without StoreHubRoute', () => {
    const [directRoute] = getEnvironmentNetworkRoutes(currentAppEnvironment());
    window.StoreHubDownloads = { postMessage: vi.fn() };

    render(<NetworkRouteSwitcher isAuthenticated variant="row" />);
    fireEvent.click(screen.getByRole('button', { name: /切换线路/ }));

    const dialog = screen.getByRole('dialog', { name: '切换线路' });
    expect(dialog).toHaveTextContent('当前安卓安装包为旧版，切换线路会跳转浏览器');
    const link = within(dialog).getByRole('link', { name: /下载新版安卓 APP/ });
    expect(link).toHaveAttribute('href', expect.stringContaining(`${directRoute.origin}/downloads/storehub-`));
  });
});
