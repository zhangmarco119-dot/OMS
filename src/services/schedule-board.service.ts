import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database, Json } from '../types/database';

type Client = SupabaseClient<Database>;

export interface ScheduleBoardStore {
  id: string;
  isOperating: boolean;
  name: string;
}

export interface ScheduleBoardMember {
  employeeName: string;
  groupName: string;
}

export interface ScheduleBoardEntry {
  employeeName: string;
  isRest: boolean;
  shiftName: string;
}

export interface ScheduleBoardDay {
  date: string;
  entries: ScheduleBoardEntry[];
}

export interface PublicScheduleBoard {
  days: ScheduleBoardDay[];
  fromDate: string;
  lastSyncedAt: string | null;
  members: ScheduleBoardMember[];
  selectedStoreId: string | null;
  stores: ScheduleBoardStore[];
  toDate: string;
  today: string;
}

export type ScheduleSyncIntervalHours = 6 | 12 | 24 | 48 | 72 | 168;

export interface ScheduleBoardSyncSettings {
  configured: boolean;
  configuredAt: string | null;
  enabled: boolean;
  intervalHours: ScheduleSyncIntervalHours;
  lastApiCalls: number;
  lastDispatchedAt: string | null;
  lastError: string | null;
  lastStatus: string | null;
  lastSyncedAt: string | null;
  lookaheadDays: number;
  syncTime: string;
}

const VALID_INTERVALS = new Set<number>([6, 12, 24, 48, 72, 168]);

const asRecord = (value: Json | null | undefined): Record<string, Json | undefined> => (
  value && typeof value === 'object' && !Array.isArray(value) ? value : {}
);

const asArray = (value: Json | undefined) => (Array.isArray(value) ? value : []);
const text = (value: Json | undefined, fallback = '') => (typeof value === 'string' ? value : fallback);
const bool = (value: Json | undefined, fallback = false) => (typeof value === 'boolean' ? value : fallback);
const num = (value: Json | undefined, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export const parsePublicScheduleBoard = (raw: Json | null): PublicScheduleBoard => {
  const root = asRecord(raw);
  const stores = asArray(root.stores).flatMap((item): ScheduleBoardStore[] => {
    const row = asRecord(item);
    const id = text(row.id);
    if (!id) return [];
    return [{ id, isOperating: bool(row.isOperating), name: text(row.name, '未命名门店') }];
  });

  const members = asArray(root.members).flatMap((item): ScheduleBoardMember[] => {
    const row = asRecord(item);
    const employeeName = text(row.employeeName);
    if (!employeeName) return [];
    return [{ employeeName, groupName: text(row.groupName, '考勤组') }];
  });

  const days = asArray(root.days).flatMap((item): ScheduleBoardDay[] => {
    const row = asRecord(item);
    const date = text(row.date);
    if (!date) return [];
    const entries = asArray(row.entries).flatMap((entry): ScheduleBoardEntry[] => {
      const e = asRecord(entry);
      const employeeName = text(e.employeeName);
      const shiftName = text(e.shiftName);
      if (!employeeName || !shiftName) return [];
      return [{ employeeName, isRest: bool(e.isRest), shiftName }];
    });
    return [{ date, entries }];
  });

  return {
    days,
    fromDate: text(root.fromDate),
    lastSyncedAt: typeof root.lastSyncedAt === 'string' ? root.lastSyncedAt : null,
    members,
    selectedStoreId: typeof root.selectedStoreId === 'string' ? root.selectedStoreId : null,
    stores,
    toDate: text(root.toDate),
    today: text(root.today),
  };
};

export const parseScheduleBoardSyncSettings = (raw: Json | null): ScheduleBoardSyncSettings => {
  const root = asRecord(raw);
  const rawInterval = Math.trunc(num(root.intervalHours, 24));
  const intervalHours = (VALID_INTERVALS.has(rawInterval) ? rawInterval : 24) as ScheduleSyncIntervalHours;
  const lookaheadDays = Math.min(Math.max(Math.trunc(num(root.lookaheadDays, 7)), 3), 14);
  const rawTime = text(root.syncTime, '08:00');
  const syncTime = /^\d{2}:\d{2}$/.test(rawTime) ? rawTime : '08:00';

  return {
    configured: bool(root.configured),
    configuredAt: typeof root.configuredAt === 'string' ? root.configuredAt : null,
    enabled: bool(root.enabled, true),
    intervalHours,
    lastApiCalls: Math.max(0, Math.trunc(num(root.lastApiCalls, 0))),
    lastDispatchedAt: typeof root.lastDispatchedAt === 'string' ? root.lastDispatchedAt : null,
    lastError: typeof root.lastError === 'string' && root.lastError ? root.lastError : null,
    lastStatus: typeof root.lastStatus === 'string' ? root.lastStatus : null,
    lastSyncedAt: typeof root.lastSyncedAt === 'string' ? root.lastSyncedAt : null,
    lookaheadDays,
    syncTime,
  };
};

export async function loadPublicScheduleBoard(
  client: Client,
  options: { days?: number; fromDate?: string; storeId?: string | null } = {},
): Promise<PublicScheduleBoard> {
  const { data, error } = await client.rpc('get_public_schedule_board', {
    p_days: options.days ?? 14,
    p_from_date: options.fromDate ?? null,
    p_store_id: options.storeId ?? null,
  });
  if (error) throw new Error(error.message || '暂时无法加载排班信息，请稍后重试。');
  return parsePublicScheduleBoard(data);
}

export async function loadScheduleBoardSyncSettings(client: Client): Promise<ScheduleBoardSyncSettings> {
  const { data, error } = await client.rpc('get_schedule_board_sync_settings');
  if (error) throw new Error(error.message || '无法读取排班同步周期设置。');
  return parseScheduleBoardSyncSettings(data);
}

export async function saveScheduleBoardSyncSettings(
  client: Client,
  input: { enabled: boolean; intervalHours: ScheduleSyncIntervalHours; lookaheadDays: number; syncTime: string },
): Promise<ScheduleBoardSyncSettings> {
  const { data, error } = await client.rpc('admin_save_schedule_board_sync_settings', {
    p_enabled: input.enabled,
    p_interval_hours: input.intervalHours,
    p_lookahead_days: input.lookaheadDays,
    p_sync_time: input.syncTime,
  });
  if (error) throw new Error(error.message || '排班同步设置保存失败，请稍后重试。');
  return parseScheduleBoardSyncSettings(data);
}

export async function syncScheduleBoard(
  client: Client,
  options: { days?: number; forceMemberRefresh?: boolean; storeId?: string | null } = {},
): Promise<{ apiCalls?: number; message: string; scheduledDays?: number; status?: string }> {
  const { data, error } = await client.functions.invoke('dingtalk-attendance', {
    body: {
      action: 'sync-schedules',
      days: options.days ?? 7,
      ...(options.forceMemberRefresh ? { forceMemberRefresh: true } : {}),
      ...(options.storeId ? { storeId: options.storeId } : {}),
    },
  });
  if (error) throw new Error(error.message || '排班同步暂时无法完成，请稍后重试。');
  if (data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string') {
    throw new Error((data as { error: string }).error);
  }
  const result = (data && typeof data === 'object' ? data : {}) as {
    apiCalls?: number;
    message?: string;
    scheduledDays?: number;
    status?: string;
  };
  return {
    apiCalls: result.apiCalls,
    message: result.message ?? '排班信息已同步。',
    scheduledDays: result.scheduledDays,
    status: result.status,
  };
}
