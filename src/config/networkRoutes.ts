export type NetworkRouteId = 'tencent-direct' | 'cloudflare-fallback';
export type StoreHubAppEnvironment = 'development' | 'production';

export interface NetworkRouteOption {
  badge: string;
  description: string;
  environment: StoreHubAppEnvironment;
  id: NetworkRouteId;
  label: string;
  origin: string;
  recommended: boolean;
  shortLabel: string;
}

const DEVELOPMENT_ROUTES: readonly NetworkRouteOption[] = [
  {
    badge: '推荐',
    description: '直连腾讯云新加坡服务器，不绕 Cloudflare，国内打开与上传更流畅',
    environment: 'development',
    id: 'tencent-direct',
    label: '线路一 · 腾讯云直连',
    origin: 'https://storehub-dev.43-163-113-19.sslip.io',
    recommended: true,
    shortLabel: '腾讯云直连',
  },
  {
    badge: '备用',
    description: 'Cloudflare Pages 代理线路，主线路网络波动时可临时切回',
    environment: 'development',
    id: 'cloudflare-fallback',
    label: '线路二 · Cloudflare 备用',
    origin: 'https://oms-store-development.pages.dev',
    recommended: false,
    shortLabel: 'Cloudflare 备用',
  },
] as const;

const PRODUCTION_ROUTES: readonly NetworkRouteOption[] = [
  {
    badge: '推荐',
    description: '直连腾讯云新加坡服务器，不绕 Cloudflare，国内打开与上传更流畅',
    environment: 'production',
    id: 'tencent-direct',
    label: '线路一 · 腾讯云直连',
    origin: 'https://storehub-prod.43-163-113-19.sslip.io',
    recommended: true,
    shortLabel: '腾讯云直连',
  },
  {
    badge: '备用',
    description: 'Cloudflare Pages 代理线路，主线路网络波动时可临时切回',
    environment: 'production',
    id: 'cloudflare-fallback',
    label: '线路二 · Cloudflare 备用',
    origin: 'https://oms-store-management.pages.dev',
    recommended: false,
    shortLabel: 'Cloudflare 备用',
  },
] as const;

export const currentAppEnvironment = (): StoreHubAppEnvironment => (
  import.meta.env.VITE_APP_ENV === 'production' ? 'production' : 'development'
);

export const getEnvironmentNetworkRoutes = (
  environment: StoreHubAppEnvironment = currentAppEnvironment(),
): readonly NetworkRouteOption[] => (
  environment === 'production' ? PRODUCTION_ROUTES : DEVELOPMENT_ROUTES
);

const normalizeOrigin = (origin?: string | null) => (origin ?? '').trim().replace(/\/+$/, '').toLowerCase();

export const detectCurrentNetworkRoute = (
  origin: string | undefined = typeof window !== 'undefined' ? window.location.origin : undefined,
  environment: StoreHubAppEnvironment = currentAppEnvironment(),
): NetworkRouteOption | null => {
  const normalized = normalizeOrigin(origin);
  if (!normalized) return null;
  return getEnvironmentNetworkRoutes(environment).find((route) => normalizeOrigin(route.origin) === normalized) ?? null;
};

export const buildRouteSwitchUrl = (
  targetRoute: NetworkRouteOption,
  currentLocation: Pick<Location, 'hash' | 'pathname' | 'search'> = typeof window !== 'undefined'
    ? window.location
    : { hash: '', pathname: '/', search: '' },
) => {
  const path = currentLocation.pathname || '/';
  const search = currentLocation.search || '';
  const hash = currentLocation.hash || '';
  return `${targetRoute.origin}${path}${search}${hash}`;
};

/**
 * When the frontend runs directly on the current environment's registered
 * Tencent Cloud origin (or Cloudflare Pages origin), route `/backend` traffic
 * through the same origin so Line 1 stays 100% direct without crossing
 * Cloudflare, while strictly isolating development and production hosts.
 */
export const resolveRuntimeSupabaseUrl = (
  configuredUrl: string | undefined,
  origin: string | undefined = typeof window !== 'undefined' ? window.location.origin : undefined,
  environment: StoreHubAppEnvironment = currentAppEnvironment(),
): string | undefined => {
  if (!configuredUrl) return undefined;
  const matchedRoute = detectCurrentNetworkRoute(origin, environment);
  if (!matchedRoute) return configuredUrl;
  return `${matchedRoute.origin}/backend`;
};
