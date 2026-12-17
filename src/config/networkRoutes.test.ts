import { describe, expect, it } from 'vitest';

import {
  buildRouteSwitchUrl,
  detectCurrentNetworkRoute,
  getEnvironmentNetworkRoutes,
  resolveRuntimeSupabaseUrl,
} from './networkRoutes';

describe('networkRoutes environment isolation and runtime backend resolution', () => {
  it('returns strictly isolated development and production dual-line lists', () => {
    const devRoutes = getEnvironmentNetworkRoutes('development');
    const prodRoutes = getEnvironmentNetworkRoutes('production');

    expect(devRoutes.map((route) => route.origin)).toEqual([
      'https://storehub-dev.43-163-113-19.sslip.io',
      'https://oms-store-development.pages.dev',
    ]);
    expect(prodRoutes.map((route) => route.origin)).toEqual([
      'https://storehub-prod.43-163-113-19.sslip.io',
      'https://oms-store-management.pages.dev',
    ]);
    expect(devRoutes.map((route) => route.label)).toEqual(['线路一', '线路二']);
    expect(prodRoutes.map((route) => route.label)).toEqual(['线路一', '线路二']);
    expect(devRoutes[0].recommended).toBe(true);
    expect(prodRoutes[0].recommended).toBe(true);
  });

  it('routes /backend through the matching same-origin direct host and refuses cross-environment origins', () => {
    const devConfigured = 'https://oms-store-development.pages.dev/backend';
    const prodConfigured = 'https://oms-store-management.pages.dev/backend';

    expect(resolveRuntimeSupabaseUrl(devConfigured, 'https://storehub-dev.43-163-113-19.sslip.io', 'development'))
      .toBe('https://storehub-dev.43-163-113-19.sslip.io/backend');
    expect(resolveRuntimeSupabaseUrl(devConfigured, 'https://oms-store-development.pages.dev', 'development'))
      .toBe('https://oms-store-development.pages.dev/backend');
    expect(resolveRuntimeSupabaseUrl(prodConfigured, 'https://storehub-prod.43-163-113-19.sslip.io', 'production'))
      .toBe('https://storehub-prod.43-163-113-19.sslip.io/backend');

    // Cross-environment origin must never be accepted.
    expect(detectCurrentNetworkRoute('https://storehub-prod.43-163-113-19.sslip.io', 'development')).toBeNull();
    expect(resolveRuntimeSupabaseUrl(devConfigured, 'https://storehub-prod.43-163-113-19.sslip.io', 'development'))
      .toBe(devConfigured);
    expect(detectCurrentNetworkRoute('https://storehub-dev.43-163-113-19.sslip.io', 'production')).toBeNull();
    expect(resolveRuntimeSupabaseUrl(prodConfigured, 'https://storehub-dev.43-163-113-19.sslip.io', 'production'))
      .toBe(prodConfigured);

    // Local dev server falls back to the configured URL.
    expect(resolveRuntimeSupabaseUrl(devConfigured, 'http://localhost:5173', 'development')).toBe(devConfigured);
  });

  it('preserves pathname, query string, and hash when building switch target URLs', () => {
    const [direct] = getEnvironmentNetworkRoutes('development');
    expect(buildRouteSwitchUrl(direct, { hash: '#top', pathname: '/app/todos', search: '?tab=tasks' }))
      .toBe('https://storehub-dev.43-163-113-19.sslip.io/app/todos?tab=tasks#top');
  });
});
