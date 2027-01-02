import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '../types/database';

type Client = SupabaseClient<Database>;
type Row = Database['public']['Tables']['system_operation_logs']['Row'];
export type OperationLog = Omit<Row, 'metadata'> & { metadata: Record<string, Json | undefined> };
export type OperationLogFilters = {
  actorId?: string;
  endDate?: string;
  excludeActorId?: string;
  keyOnly?: boolean;
  limit?: number;
  module?: string;
  operation?: string;
  search?: string;
  startDate?: string;
  storeId?: string;
};
export interface OperationLogCursor {
  id: string;
  occurredAt: string;
}
export interface OperationLogPageResult {
  hasMore: boolean;
  items: OperationLog[];
  nextCursor: OperationLogCursor | null;
  rawCount: number;
  total: number;
}
export interface OperationLogActor {
  displayName: string;
  employmentType: 'full_time' | 'part_time' | null;
  id: string;
  role: 'staff' | 'manager' | 'admin' | 'system';
  username: string;
}
export interface SystemActivityInput {
  context?: Record<string, Json | undefined>;
  module: 'auth' | 'attendance' | 'payroll';
  period?: string;
  storeId?: string;
  targetProfileId?: string;
  view: 'login' | 'month_summary' | 'month_detail' | 'estimate_summary' | 'estimate_detail' | 'payslip_list' | 'payslip_detail' | 'settings';
}
const pageSize = 30;
export const OPERATION_LOGS_CHANGED_EVENT = 'storehub:operation-logs-changed';

const metadata = (value: Json): Record<string, Json | undefined> => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const objectAt = (value: Json): Record<string, Json | undefined> => value && typeof value === 'object' && !Array.isArray(value) ? value : {};

export function uniqueOperationLogs(rows: OperationLog[]): OperationLog[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
}

export async function recordSystemActivity(client: Client, input: SystemActivityInput): Promise<boolean> {
  const context: Record<string, Json | undefined> = {
    ...input.context,
    requestEventId: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    pagePath: typeof window === 'undefined' ? undefined : `${window.location.pathname}${window.location.search}`,
    clientPlatform: typeof navigator === 'undefined' ? undefined : navigator.platform,
  };
  const args: Database['public']['Functions']['record_system_activity']['Args'] = {
    p_module: input.module,
    p_view: input.view,
    p_period: input.period ?? null,
    p_store_id: input.storeId ?? null,
    p_target_profile_id: input.targetProfileId ?? null,
    p_context: context as Json,
  };
  let result = await client.rpc('record_system_activity', args);
  if (result.error) {
    await new Promise((resolve) => window.setTimeout(resolve, 250));
    result = await client.rpc('record_system_activity', args);
  }
  if (result.error) {
    console.warn('StoreHub activity log was not recorded:', result.error.message);
    return false;
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPERATION_LOGS_CHANGED_EVENT));
  return true;
}

export async function loadOperationLogActors(client: Client): Promise<OperationLogActor[]> {
  const { data, error } = await client.rpc('list_system_operation_log_actors');
  if (error) throw new Error(error.message);
  if (!Array.isArray(data)) return [];
  return data.map((value) => objectAt(value)).flatMap((row) => {
    if (typeof row.id !== 'string' || typeof row.display_name !== 'string') return [];
    const role = row.role;
    return [{
      displayName: row.display_name,
      employmentType: row.employment_type === 'part_time' ? 'part_time' : row.employment_type === 'full_time' ? 'full_time' : null,
      id: row.id,
      role: role === 'admin' || role === 'manager' || role === 'staff' ? role : 'system',
      username: typeof row.username === 'string' ? row.username : '',
    }];
  });
}

export async function loadOperationLogs(
  client: Client,
  filters: OperationLogFilters,
  offsetOrOptions: number | { cursor?: OperationLogCursor | null; offset?: number } = 0,
): Promise<OperationLogPageResult> {
  const offset = typeof offsetOrOptions === 'number' ? offsetOrOptions : (offsetOrOptions.offset ?? 0);
  const cursor = typeof offsetOrOptions === 'number' ? null : (offsetOrOptions.cursor ?? null);
  const effectiveLimit = typeof filters.limit === 'number' && Number.isFinite(filters.limit)
    ? Math.min(Math.max(Math.trunc(filters.limit), 1), 100)
    : pageSize;

  let query = client
    .from('system_operation_logs')
    .select('*', { count: cursor ? 'planned' : 'exact' })
    .order('occurred_at', { ascending: false })
    .order('id', { ascending: false });

  if (cursor) {
    query = query
      .or(`occurred_at.lt.${cursor.occurredAt},and(occurred_at.eq.${cursor.occurredAt},id.lt.${cursor.id})`)
      .limit(effectiveLimit);
  } else {
    query = query.range(offset, offset + effectiveLimit - 1);
  }

  if (filters.storeId) query = query.eq('store_id', filters.storeId);
  if (filters.actorId) query = query.eq('actor_id', filters.actorId);
  if (filters.excludeActorId && !filters.actorId) query = query.neq('actor_id', filters.excludeActorId);
  if (filters.keyOnly && !filters.operation) query = query.neq('operation', 'viewed');
  if (filters.module) query = query.eq('module', filters.module);
  if (filters.operation) query = query.eq('operation', filters.operation as Row['operation']);
  if (filters.startDate) query = query.gte('occurred_at', `${filters.startDate}T00:00:00+08:00`);
  if (filters.endDate) query = query.lte('occurred_at', `${filters.endDate}T23:59:59+08:00`);
  if (filters.search?.trim()) {
    const safe = filters.search.trim().replace(/[,%()]/g, ' ');
    query = query.or(
      `actor_name_snapshot.ilike.%${safe}%,actor_username_snapshot.ilike.%${safe}%,summary.ilike.%${safe}%`,
    );
  }

  const { data, error, count } = await query;
  if (error) throw new Error(error.message);
  const rows = (data ?? []).map((row) => ({ ...row, metadata: metadata(row.metadata) })) as OperationLog[];
  const lastRow = rows[rows.length - 1] ?? null;
  const total = count ?? rows.length;
  return {
    hasMore: cursor ? rows.length >= effectiveLimit : offset + rows.length < total,
    items: rows,
    nextCursor: lastRow ? { id: lastRow.id, occurredAt: lastRow.occurred_at } : null,
    rawCount: rows.length,
    total,
  };
}
