import { describe, expect, it, vi } from 'vitest';

import { getEnvironmentNetworkRoutes } from '../config/networkRoutes';
import { getAndroidApkDownloadUrl, getAndroidShellInfo, navigateInsideAndroidApp } from './androidShell';

describe('androidShell', () => {
  it('returns false flags for standard web browsers', () => {
    const mockWin = {
      navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
    } as unknown as Window;

    expect(getAndroidShellInfo(mockWin)).toEqual({
      isAndroidApp: false,
      shellVersion: null,
      supportsInAppRouteSwitch: false,
    });
    expect(navigateInsideAndroidApp('https://storehub-prod.43-163-113-19.sslip.io/app', mockWin)).toBe(false);
  });

  it('flags legacy Android APKs without multi-route support so the UI can guide users to update', () => {
    const mockWin = {
      StoreHubDownloads: { postMessage: vi.fn() },
      navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36' },
    } as unknown as Window;

    expect(getAndroidShellInfo(mockWin)).toEqual({
      isAndroidApp: true,
      shellVersion: null,
      supportsInAppRouteSwitch: false,
    });
    expect(navigateInsideAndroidApp('https://storehub-prod.43-163-113-19.sslip.io/app', mockWin)).toBe(false);
  });

  it('detects new multi-route Android APKs and dispatches native route switches via StoreHubRoute', () => {
    const postMessage = vi.fn();
    const mockWin = {
      StoreHubDownloads: { postMessage: vi.fn() },
      StoreHubRoute: { postMessage },
      navigator: { userAgent: 'Mozilla/5.0 StoreHubAndroid/3.0.88 StoreHubMultiRoute/1' },
    } as unknown as Window;

    expect(getAndroidShellInfo(mockWin)).toEqual({
      isAndroidApp: true,
      shellVersion: '3.0.88',
      supportsInAppRouteSwitch: true,
    });
    const targetUrl = 'https://storehub-prod.43-163-113-19.sslip.io/app/account';
    expect(navigateInsideAndroidApp(targetUrl, mockWin)).toBe(true);
    expect(postMessage).toHaveBeenCalledWith(JSON.stringify({ action: 'navigate', url: targetUrl }));
  });

  it('builds environment-isolated direct APK download URLs with version query', () => {
    const [devDirect] = getEnvironmentNetworkRoutes('development');
    const [prodDirect] = getEnvironmentNetworkRoutes('production');

    expect(getAndroidApkDownloadUrl('development', '3.0.88', true)).toBe(
      `${devDirect.origin}/downloads/storehub-development.apk?v=3.0.88`,
    );
    expect(getAndroidApkDownloadUrl('production', '3.0.88', true)).toBe(
      `${prodDirect.origin}/downloads/storehub-production.apk?v=3.0.88`,
    );
    expect(getAndroidApkDownloadUrl('production', '3.0.88', false)).toBe(
      '/downloads/storehub-production.apk?v=3.0.88',
    );
  });
});
