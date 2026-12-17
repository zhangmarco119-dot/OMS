import {
  currentAppEnvironment,
  getEnvironmentNetworkRoutes,
  type StoreHubAppEnvironment,
} from '../config/networkRoutes';
import { currentRelease } from '../config/release';

declare global {
  interface Window {
    __storehubAndroidDownloads?: boolean;
    StoreHubDownloads?: { postMessage: (message: string) => void };
    StoreHubRoute?: { postMessage: (message: string) => void };
  }
}

export interface AndroidShellInfo {
  isAndroidApp: boolean;
  shellVersion: string | null;
  supportsInAppRouteSwitch: boolean;
}

export const getAndroidShellInfo = (
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): AndroidShellInfo => {
  if (!win) {
    return {
      isAndroidApp: false,
      shellVersion: null,
      supportsInAppRouteSwitch: false,
    };
  }
  const userAgent = win.navigator?.userAgent ?? '';
  const versionMatch = userAgent.match(/StoreHubAndroid\/([0-9]+(?:\.[0-9]+)*)/);
  const shellVersion = versionMatch ? versionMatch[1] : null;
  const hasRouteBridge = typeof win.StoreHubRoute?.postMessage === 'function';
  const supportsInAppRouteSwitch = userAgent.includes('StoreHubMultiRoute/1') || hasRouteBridge;
  const hasLegacyDownloadBridge = Boolean(win.__storehubAndroidDownloads) || typeof win.StoreHubDownloads !== 'undefined';
  const isAndroidApp = Boolean(shellVersion) || supportsInAppRouteSwitch || hasLegacyDownloadBridge;

  return {
    isAndroidApp,
    shellVersion,
    supportsInAppRouteSwitch,
  };
};

export const navigateInsideAndroidApp = (
  targetUrl: string,
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): boolean => {
  const bridge = win?.StoreHubRoute;
  if (typeof bridge?.postMessage !== 'function') return false;
  try {
    bridge.postMessage(JSON.stringify({ action: 'navigate', url: targetUrl }));
    return true;
  } catch {
    return false;
  }
};

export const getAndroidApkDownloadUrl = (
  environment: StoreHubAppEnvironment = currentAppEnvironment(),
  version: string = currentRelease.version,
  preferDirect = true,
): string => {
  const path = `/downloads/storehub-${environment}.apk?v=${encodeURIComponent(version)}`;
  if (!preferDirect) return path;
  const [directRoute] = getEnvironmentNetworkRoutes(environment);
  return directRoute ? `${directRoute.origin}${path}` : path;
};
