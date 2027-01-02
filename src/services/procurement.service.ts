import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database, Json } from '../types/database';
import type { OrderPlatformCode } from '../features/procurement/procurementCopyText';

type Client = SupabaseClient<Database>;
type RpcFn = (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;

const asRecord = (value: unknown): Record<string, unknown> => (
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
);

const callRpc = async (client: Client, name: string, args?: Record<string, unknown>) => {
  if (!client || typeof client.rpc !== 'function') {
    throw new Error('RPC client unavailable');
  }
  const rpc = client.rpc.bind(client) as unknown as RpcFn;
  const response = await rpc(name, args);
  if (!response) return null;
  if (response.error) throw new Error(response.error.message);
  return response.data;
};

export interface ProcurementTrackingSettings {
  auto_penalty_enabled: boolean;
  default_in_transit_days: number;
  delay_extension_days: number;
  max_delay_extensions: number;
  mendian_guanjia_in_transit_days: number;
  monthly_penalty_cap: number;
  updated_at: string | null;
}

export const defaultProcurementTrackingSettings: ProcurementTrackingSettings = {
  auto_penalty_enabled: true,
  default_in_transit_days: 4,
  delay_extension_days: 2,
  max_delay_extensions: 1,
  mendian_guanjia_in_transit_days: 6,
  monthly_penalty_cap: 10,
  updated_at: null,
};

export const normalizeProcurementSettings = (raw: unknown): ProcurementTrackingSettings => {
  const row = asRecord(raw);
  const num = (key: string, fallback: number) => {
    const val = Number(row[key]);
    return Number.isFinite(val) ? val : fallback;
  };
  return {
    auto_penalty_enabled: row.auto_penalty_enabled !== false,
    default_in_transit_days: num('default_in_transit_days', 4),
    delay_extension_days: num('delay_extension_days', 2),
    max_delay_extensions: num('max_delay_extensions', 1),
    mendian_guanjia_in_transit_days: num('mendian_guanjia_in_transit_days', 6),
    monthly_penalty_cap: num('monthly_penalty_cap', 10),
    updated_at: typeof row.updated_at === 'string' ? row.updated_at : null,
  };
};

export type InTransitStatus =
  | 'in_transit'
  | 'received'
  | 'overdue_pending'
  | 'resolved_late_arrival'
  | 'cancel_requested'
  | 'cancelled';

export interface ProcurementInTransitItem {
  batch_key: string;
  deadline_at: string;
  delay_count: number;
  escalated_to_admin: boolean;
  expected_days: number;
  id: string;
  matched_arrival_report_id: string | null;
  matched_arrival_report_no: string | null;
  order_task_id: string | null;
  order_task_item_id: string | null;
  ordered_at: string;
  ordered_by: string | null;
  ordered_by_name: string;
  ordered_quantity: number | null;
  product_code_snapshot: string | null;
  product_id: string | null;
  product_name_snapshot: string;
  received_at: string | null;
  resolution_note: string | null;
  resolution_type: string | null;
  resolved_at: string | null;
  resolved_by_name: string;
  source_platform: OrderPlatformCode;
  source_type: 'order_task' | 'admin_screenshot' | 'admin_manual';
  spec_snapshot: string;
  status: InTransitStatus;
  store_id: string;
  store_name: string;
  unit_snapshot: string;
}

export interface ParsedProcurementItem {
  matchConfidence: 'exact_code' | 'exact_name' | 'fuzzy' | 'unmatched';
  matchedProductId: string | null;
  matchedProductName: string | null;
  matchedSpec: string;
  matchedUnit: string;
  name: string;
  productCode: string | null;
  quantity: number | null;
  spec: string;
  unit: string;
}

export interface ParseProcurementResponse {
  detectedPlatform: 'mendian_guanjia' | 'taobao_ecommerce' | 'other';
  expectedDays: number;
  items: ParsedProcurementItem[];
  model: string;
  orderDate: string | null;
  platformLabel: string;
  totalTokens: number | null;
}

export interface InventoryAccountabilityRecord {
  admin_note: string | null;
  affected_item_count: number;
  affected_items: Array<{
    detail?: string;
    productName: string;
    reasonCode: string;
    reasonLabel: string;
    severity?: string;
  }>;
  applied_points: number;
  computed_points: number;
  created_at: string;
  event_date: string;
  id: string;
  in_transit_batch_key: string | null;
  penalty_id: string | null;
  penalty_status: 'active' | 'revoked' | null;
  reason_summary: string;
  responsibility_scope: 'counter' | 'all_store_staff';
  source_type: 'inventory_count_error' | 'inventory_missed_arrival' | 'in_transit_late_arrival';
  status: 'applied' | 'waived' | 'capped_zero';
  store_id: string;
  store_name: string;
  target_profile_id: string;
  target_profile_name: string;
  task_id: string | null;
  trigger_actor_id: string | null;
  trigger_actor_name: string;
}

export interface PendingOrderTaskTodo {
  id: string;
  itemCount: number;
  storeId: string;
  storeName: string;
  submittedAt: string;
  submitterName: string;
}

export const loadProcurementTrackingSettings = async (client: Client): Promise<ProcurementTrackingSettings> => {
  const data = await callRpc(client, 'get_procurement_tracking_settings');
  return normalizeProcurementSettings(data);
};

export const saveProcurementTrackingSettings = async (
  client: Client,
  input: {
    autoPenaltyEnabled: boolean;
    defaultInTransitDays: number;
    delayExtensionDays: number;
    maxDelayExtensions: number;
    mendianGuanjiaInTransitDays: number;
    monthlyPenaltyCap: number;
  },
): Promise<ProcurementTrackingSettings> => {
  const data = await callRpc(client, 'admin_save_procurement_tracking_settings', {
    p_auto_penalty_enabled: input.autoPenaltyEnabled,
    p_default_in_transit_days: input.defaultInTransitDays,
    p_delay_extension_days: input.delayExtensionDays,
    p_max_delay_extensions: input.maxDelayExtensions,
    p_mendian_guanjia_in_transit_days: input.mendianGuanjiaInTransitDays,
    p_monthly_penalty_cap: input.monthlyPenaltyCap,
  });
  return normalizeProcurementSettings(data);
};

export const listStoreInTransitItems = async (
  client: Client,
  options: { includeResolved?: boolean; storeId?: string | null } = {},
): Promise<{ items: ProcurementInTransitItem[]; settings: ProcurementTrackingSettings }> => {
  const data = asRecord(await callRpc(client, 'list_store_in_transit_items', {
    p_include_resolved: options.includeResolved === true,
    p_store_id: options.storeId ?? null,
  }));
  return {
    items: Array.isArray(data.items) ? data.items as ProcurementInTransitItem[] : [],
    settings: normalizeProcurementSettings(data.settings),
  };
};

export const confirmOrderTask = async (
  client: Client,
  input: {
    confirmedItemIds: string[];
    expectedDays?: number | null;
    note?: string | null;
    platform?: OrderPlatformCode;
    taskId: string;
  },
) => asRecord(await callRpc(client, 'admin_confirm_order_task', {
  p_confirmed_item_ids: input.confirmedItemIds,
  p_expected_days: input.expectedDays ?? null,
  p_note: input.note ?? null,
  p_platform: input.platform ?? 'general',
  p_task_id: input.taskId,
}));

export const registerInTransitItems = async (
  client: Client,
  input: {
    expectedDays?: number | null;
    items: Array<{
      product_code?: string | null;
      product_id?: string | null;
      product_name: string;
      quantity?: number | null;
      spec?: string;
      unit?: string;
    }>;
    orderedAt?: string | null;
    sourcePlatform: OrderPlatformCode;
    sourceType: 'admin_screenshot' | 'admin_manual';
    storeId: string;
  },
) => asRecord(await callRpc(client, 'admin_register_in_transit_items', {
  p_expected_days: input.expectedDays ?? null,
  p_items: input.items,
  p_ordered_at: input.orderedAt ?? null,
  p_source_platform: input.sourcePlatform,
  p_source_type: input.sourceType,
  p_store_id: input.storeId,
}));

export const resolveOverdueInTransitItem = async (
  client: Client,
  input: {
    action: 'delay' | 'request_cancel' | 'confirm_missed_arrival';
    itemId: string;
    note?: string | null;
  },
) => asRecord(await callRpc(client, 'resolve_overdue_in_transit_item', {
  p_action: input.action,
  p_item_id: input.itemId,
  p_note: input.note ?? null,
}));

export const adminReviewInTransitItem = async (
  client: Client,
  input: {
    action: 'approve_cancel' | 'reject_cancel' | 'force_close' | 'mark_received';
    itemId: string;
    note?: string | null;
  },
) => asRecord(await callRpc(client, 'admin_review_in_transit_item', {
  p_action: input.action,
  p_item_id: input.itemId,
  p_note: input.note ?? null,
}));

export const parseProcurementOrderWithAi = async (
  client: Client,
  input: {
    imageDataUrls?: string[];
    orderText?: string;
    storeId: string;
  },
): Promise<ParseProcurementResponse> => {
  const { data, error } = await client.functions.invoke('ai-review', {
    body: {
      action: 'parse-procurement-image',
      imageDataUrls: input.imageDataUrls ?? [],
      orderText: input.orderText ?? '',
      storeId: input.storeId,
    },
  });
  if (error) throw new Error(error.message);
  const payload = asRecord(data);
  if (typeof payload.error === 'string' && payload.error) {
    throw new Error(payload.error);
  }
  const detectedPlatform = payload.detectedPlatform === 'mendian_guanjia'
    ? 'mendian_guanjia'
    : payload.detectedPlatform === 'taobao_ecommerce'
      ? 'taobao_ecommerce'
      : 'other';
  return {
    detectedPlatform,
    expectedDays: typeof payload.expectedDays === 'number' ? payload.expectedDays : (detectedPlatform === 'mendian_guanjia' ? 6 : 4),
    items: Array.isArray(payload.items) ? payload.items as ParsedProcurementItem[] : [],
    model: typeof payload.model === 'string' ? payload.model : '',
    orderDate: typeof payload.orderDate === 'string' ? payload.orderDate : null,
    platformLabel: typeof payload.platformLabel === 'string' ? payload.platformLabel : '其他渠道',
    totalTokens: typeof payload.totalTokens === 'number' ? payload.totalTokens : null,
  };
};

export interface OrderProductCreationRequestInput {
  categoryCode: Database['public']['Tables']['products']['Row']['category_code'];
  countUnit: string;
  name: string;
  spec: string;
  taskItemId: string;
}

export const requestOrderProductCreation = async (
  client: Client,
  taskId: string,
  requests: OrderProductCreationRequestInput[],
) => {
  if (requests.length === 0) return [];
  return callRpc(client, 'request_order_product_creation', {
    p_requests: requests.map((req) => ({
      category_code: req.categoryCode,
      count_unit: req.countUnit.trim(),
      name: req.name.trim(),
      spec: req.spec.trim(),
      task_item_id: req.taskItemId,
    })),
    p_task_id: taskId,
  });
};

export interface InventoryResolutionSubmission {
  anomalyCodes: string[];
  itemId: string;
  reasonCode: string;
  reasonNote?: string;
  severity: 'normal' | 'warning' | 'critical';
}

export const submitInventoryTaskWithResolutions = async (
  client: Client,
  input: {
    archiveItemIds?: string[];
    exportMeta?: Record<string, Json>;
    resolutions: InventoryResolutionSubmission[];
    taskId: string;
  },
) => asRecord(await callRpc(client, 'submit_inventory_task_with_resolutions', {
  p_archive_item_ids: input.archiveItemIds ?? [],
  p_export_meta: input.exportMeta ?? {},
  p_resolutions: input.resolutions.map((entry) => ({
    anomaly_codes: entry.anomalyCodes,
    item_id: entry.itemId,
    reason_code: entry.reasonCode,
    reason_note: entry.reasonNote?.trim() || null,
    severity: entry.severity,
  })),
  p_task_id: input.taskId,
}));

export const loadAdminInventoryAccountability = async (
  client: Client,
  options: { month?: string | null; storeId?: string | null; taskId?: string | null } = {},
): Promise<{ records: InventoryAccountabilityRecord[]; settings: ProcurementTrackingSettings }> => {
  const data = asRecord(await callRpc(client, 'admin_list_inventory_accountability', {
    p_month: options.month ?? null,
    p_store_id: options.storeId ?? null,
    p_task_id: options.taskId ?? null,
  }));
  return {
    records: Array.isArray(data.records) ? data.records as InventoryAccountabilityRecord[] : [],
    settings: normalizeProcurementSettings(data.settings),
  };
};

export const manageInventoryAccountability = async (
  client: Client,
  input: {
    action: 'waive' | 'adjust_points';
    note?: string | null;
    points?: number | null;
    recordId: string;
  },
) => asRecord(await callRpc(client, 'admin_manage_inventory_accountability', {
  p_action: input.action,
  p_note: input.note ?? null,
  p_points: input.points ?? null,
  p_record_id: input.recordId,
}));

export const loadPendingOrderTasksForAdmin = async (client: Client): Promise<PendingOrderTaskTodo[]> => {
  const { data: tasks, error } = await client
    .from('tasks')
    .select('id, store_id, created_by, submitted_at, order_review_status')
    .eq('task_type', 'order')
    .eq('status', 'submitted')
    .eq('order_review_status', 'pending')
    .order('submitted_at', { ascending: false })
    .limit(30);
  if (error || !tasks?.length) return [];

  const taskIds = tasks.map((t) => t.id);
  const storeIds = [...new Set(tasks.map((t) => t.store_id))];
  const profileIds = [...new Set(tasks.map((t) => t.created_by))];

  const [storesRes, profilesRes, itemsRes] = await Promise.all([
    client.from('stores').select('id, name').in('id', storeIds),
    client.from('profiles').select('id, display_name').in('id', profileIds),
    client.from('task_items').select('task_id').in('task_id', taskIds).eq('status', 'completed'),
  ]);

  const storeNames = new Map((storesRes.data ?? []).map((s) => [s.id, s.name]));
  const profileNames = new Map((profilesRes.data ?? []).map((p) => [p.id, p.display_name]));
  const counts = new Map<string, number>();
  for (const row of itemsRes.data ?? []) {
    counts.set(row.task_id, (counts.get(row.task_id) ?? 0) + 1);
  }

  return tasks.map((task) => ({
    id: task.id,
    itemCount: counts.get(task.id) ?? 0,
    storeId: task.store_id,
    storeName: storeNames.get(task.store_id) ?? '门店',
    submittedAt: task.submitted_at ?? '',
    submitterName: profileNames.get(task.created_by) ?? '门店员工',
  }));
};
