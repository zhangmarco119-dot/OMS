import type { OperationLog } from '../../services/operation-logs.service';

export const DEFAULT_MERGE_GAP_MS = 15 * 60_000;
export const DEFAULT_MERGE_MAX_SPAN_MS = 60 * 60_000;

export interface OperationLogGroup {
  /** Representative row displayed as the card headline (milestone row if present, otherwise latest). */
  primaryRow: OperationLog;
  /** Latest timestamp in this merged group (ISO string). */
  latestAt: string;
  /** Earliest timestamp in this merged group (ISO string). */
  earliestAt: string;
  /** All rows in this group ordered newest-first, matching the timeline order. */
  rows: OperationLog[];
  /** Number of original log records combined in this group. */
  count: number;
  /** True when two or more logs were collapsed together. */
  isMerged: boolean;
  /** Stable React key for this card. */
  key: string;
  /** Net status transition across the entire continuous group (earliest beforeStatus -> latest afterStatus). */
  netBeforeStatus: string;
  netAfterStatus: string;
  /** Deduplicated union of changedFields across all rows in this group. */
  mergedChangedFields: string[];
  /** Compact action breakdown ordered chronologically (oldest -> newest), e.g. [{ label: '修改', count: 5 }, { label: '提交', count: 1 }]. */
  actionSteps: Array<{ count: number; label: string }>;
}

const getRowActionLabel = (row: OperationLog): string => {
  if (row.operation === 'login') return '登录';
  if (row.operation === 'viewed') return '查看';
  if (row.operation === 'created') return '新建';
  if (row.operation === 'deleted') return '删除';
  const before = row.metadata.beforeStatus;
  const after = row.metadata.afterStatus;
  if (row.entity_type === 'payroll_payslips' && before !== after) {
    if (after === 'issued') return '发送工资单';
    if (after === 'confirmed') return '确认工资单';
    if (after === 'withdrawn') return '撤回工资单';
  }
  if (row.entity_type === 'products' && before !== after) {
    if (after === 'archived') return '归档货品';
    if (after === 'active') return '恢复货品';
  }
  if (row.entity_type === 'profiles' && before !== after) {
    if (after === 'disabled') return '禁用账号';
    if (after === 'enabled') return '启用账号';
  }
  if (after === 'published') return '发布';
  if (after === 'archived') return '归档';
  if (after === 'submitted' || after === 'resubmitted') return '提交';
  if (after === 'approved' || after === 'resolved') return '审批通过';
  if (after === 'rejected' || after === 'ignored') return '驳回';
  if (after === 'voided') return '作废';
  if (after === 'cancelled') return '撤销';
  if (before === 'published' && (after === 'draft' || after === 'retracted')) return '撤回';
  return '修改';
};

/**
 * Critical or destructive events are never silently folded into another row so
 * admins can always spot them immediately while scanning.
 */
const isNonMergeableCriticalRow = (row: OperationLog): boolean => {
  if (row.operation === 'deleted') return true;
  if (row.module === 'penalty') return true;
  const label = getRowActionLabel(row);
  return ['作废', '撤销', '撤回', '撤回工资单', '驳回', '禁用账号', '归档货品', '归档'].includes(label);
};

const actionPriority = (row: OperationLog): number => {
  const label = getRowActionLabel(row);
  if (['发送工资单', '确认工资单', '审批通过', '发布', '提交', '恢复货品', '启用账号'].includes(label)) return 3;
  if (label === '新建') return 2;
  if (label === '修改') return 1;
  return 0;
};

/**
 * Computes a strict identity key for whether two adjacent rows describe the exact
 * same actor acting on the exact same business object (or exact same repeated view/login).
 */
const getMergeIdentityKey = (row: OperationLog): string => {
  const actorKey = row.actor_id || `name:${row.actor_name_snapshot}`;
  const storeKey = row.store_id || '';
  const entityKey = row.entity_id
    ? `${row.entity_type}:${row.entity_id}`
    : `${row.entity_type}:${row.summary}`;
  const kindBucket = row.operation === 'viewed' || row.operation === 'login' ? row.operation : 'write';
  return `${actorKey}|${storeKey}|${row.module}|${kindBucket}|${entityKey}`;
};

const toMs = (iso: string): number => {
  const value = Date.parse(iso);
  return Number.isFinite(value) ? value : NaN;
};

const buildGroup = (rows: OperationLog[], labelResolver: (row: OperationLog) => string): OperationLogGroup => {
  const newest = rows[0];
  const oldest = rows[rows.length - 1];

  // Choose the highest-priority milestone row (breaking ties by latest timestamp)
  let primaryRow = newest;
  let bestPriority = actionPriority(newest);
  for (let i = 1; i < rows.length; i += 1) {
    const p = actionPriority(rows[i]);
    if (p > bestPriority) {
      bestPriority = p;
      primaryRow = rows[i];
    }
  }

  // Compute net status transition across the group (oldest known before -> newest known after)
  let netBeforeStatus = '';
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const b = rows[i].metadata.beforeStatus;
    if (typeof b === 'string' && b) {
      netBeforeStatus = b;
      break;
    }
  }
  let netAfterStatus = '';
  for (let i = 0; i < rows.length; i += 1) {
    const a = rows[i].metadata.afterStatus;
    if (typeof a === 'string' && a) {
      netAfterStatus = a;
      break;
    }
  }

  // Collect unique changedFields across all rows in chronological order
  const changedFieldSet = new Set<string>();
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const fields = rows[i].metadata.changedFields;
    if (Array.isArray(fields)) {
      for (const f of fields) {
        const text = String(f).trim();
        if (text) changedFieldSet.add(text);
      }
    }
  }

  // Build compact chronological action steps (oldest -> newest), merging consecutive identical labels
  const actionSteps: Array<{ count: number; label: string }> = [];
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const label = labelResolver(rows[i]);
    const prev = actionSteps[actionSteps.length - 1];
    if (prev && prev.label === label) {
      prev.count += 1;
    } else {
      actionSteps.push({ count: 1, label });
    }
  }

  return {
    actionSteps,
    count: rows.length,
    earliestAt: oldest.occurred_at,
    isMerged: rows.length > 1,
    key: rows.length > 1 ? `group:${newest.id}:${oldest.id}` : newest.id,
    latestAt: newest.occurred_at,
    mergedChangedFields: [...changedFieldSet],
    netAfterStatus,
    netBeforeStatus,
    primaryRow,
    rows,
  };
};

/**
 * Smartly merges consecutive, repeated operation logs (ordered newest-first)
 * from the same actor on the same business record within a continuous time window.
 *
 * Rules:
 * - Only merges adjacent rows inside the provided list (preserves timeline ordering).
 * - Requires identical actor + store + module + entity (or identical repeated view/login).
 * - Adjacent gap must be <= `maxGapMs` (default 15 min) and total span <= `maxSpanMs` (default 60 min).
 * - Critical/destructive actions (delete, penalty, void, reject, revoke, archive, disable) stay unmerged.
 * - For write workflows (e.g. `修改×5 → 提交`), surfaces the milestone action & net status transition.
 */
export const mergeConsecutiveOperationLogs = (
  rows: readonly OperationLog[],
  options: {
    labelResolver?: (row: OperationLog) => string;
    maxGapMs?: number;
    maxSpanMs?: number;
  } = {},
): OperationLogGroup[] => {
  if (rows.length === 0) return [];
  const maxGapMs = options.maxGapMs ?? DEFAULT_MERGE_GAP_MS;
  const maxSpanMs = options.maxSpanMs ?? DEFAULT_MERGE_MAX_SPAN_MS;
  const labelResolver = options.labelResolver ?? getRowActionLabel;

  const groups: OperationLogGroup[] = [];
  let bucket: OperationLog[] = [];
  let bucketKey = '';
  let bucketLatestMs = NaN;
  let bucketPrevMs = NaN;

  const flush = () => {
    if (bucket.length === 0) return;
    groups.push(buildGroup(bucket, labelResolver));
    bucket = [];
    bucketKey = '';
    bucketLatestMs = NaN;
    bucketPrevMs = NaN;
  };

  for (const row of rows) {
    if (isNonMergeableCriticalRow(row)) {
      flush();
      groups.push(buildGroup([row], labelResolver));
      continue;
    }

    const rowKey = getMergeIdentityKey(row);
    const rowMs = toMs(row.occurred_at);

    if (bucket.length === 0) {
      bucket = [row];
      bucketKey = rowKey;
      bucketLatestMs = rowMs;
      bucketPrevMs = rowMs;
      continue;
    }

    const gapMs = Number.isFinite(bucketPrevMs) && Number.isFinite(rowMs)
      ? Math.abs(bucketPrevMs - rowMs)
      : Infinity;
    const spanMs = Number.isFinite(bucketLatestMs) && Number.isFinite(rowMs)
      ? Math.abs(bucketLatestMs - rowMs)
      : Infinity;

    if (rowKey === bucketKey && gapMs <= maxGapMs && spanMs <= maxSpanMs) {
      bucket.push(row);
      bucketPrevMs = rowMs;
    } else {
      flush();
      bucket = [row];
      bucketKey = rowKey;
      bucketLatestMs = rowMs;
      bucketPrevMs = rowMs;
    }
  }

  flush();
  return groups;
};
