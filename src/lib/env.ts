import { resolveRuntimeSupabaseUrl } from '../config/networkRoutes';

const optionalEnv = (key: string): string | undefined => {
  const value = import.meta.env[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
};

const configuredSupabaseUrl = optionalEnv('VITE_SUPABASE_URL');

export const appEnv = {
  supabaseUrl: resolveRuntimeSupabaseUrl(configuredSupabaseUrl),
  supabaseAnonKey: optionalEnv('VITE_SUPABASE_ANON_KEY'),
};

export const hasSupabaseConfig = Boolean(appEnv.supabaseUrl && appEnv.supabaseAnonKey);
