import { describe, expect, it } from 'vitest';

import type { OperationLog } from '../../services/operation-logs.service';
import { mergeConsecutiveOperationLogs } from './smartMergeLogs';

const makeLog = (overrides: Partial<OperationLog> & Pick<OperationLog, 'id' | 'occurred_at'>): OperationLog => ({
  actor_employment_type_snapshot: 'full_time',
  actor_id: 'user-xie',
  actor_name_snapshot: '谢中旭',
  actor_role_snapshot: 'staff',
  actor_username_snapshot: 'xiezhongxu',
  entity_id: 'arr-191',
  entity_type: 'arrival_reports',
  metadata: { storeName: '宝珠奶酪（五道口店）' },
  module: 'arrival',
  operation: 'updated',
  store_id: 'store-wdk',
  summary: 'ARR-20270102-00000191',
  ...overrides,
});

describe('mergeConsecutiveOperationLogs', () => {
  it('merges continuous edits followed by submit on the exact same arrival report into one card', () => {
    // Matches the exact real-world screenshot sequence (newest-first)
    const rows: OperationLog[] = [
      makeLog({
        entity_id: 'arr-193',
        id: 'new-193',
        occurred_at: '2027-01-02T07:48:19Z',
        operation: 'created',
        summary: 'ARR-20270102-00000193',
      }),
      makeLog({
        id: 'sub-191',
        metadata: { afterStatus: 'submitted', beforeStatus: 'draft', changedFields: ['status', 'submitted_at'], storeName: '宝珠奶酪（五道口店）' },
        occurred_at: '2027-01-02T07:45:38Z',
      }),
      makeLog({
        id: 'upd-191-5',
        metadata: { afterStatus: 'draft', beforeStatus: 'draft', changedFields: ['note'] },
        occurred_at: '2027-01-02T07:45:37Z',
      }),
      makeLog({
        id: 'upd-191-4',
        metadata: { afterStatus: 'draft', beforeStatus: 'draft', changedFields: ['note'] },
        occurred_at: '2027-01-02T07:45:26Z',
      }),
      makeLog({
        id: 'upd-191-3',
        metadata: { afterStatus: 'draft', beforeStatus: 'draft', changedFields: ['arrival_time'] },
        occurred_at: '2027-01-02T07:45:17Z',
      }),
      makeLog({
        id: 'upd-191-2',
        metadata: { afterStatus: 'draft', beforeStatus: 'draft', changedFields: ['arrival_time'] },
        occurred_at: '2027-01-02T07:45:14Z',
      }),
      makeLog({
        id: 'upd-191-1',
        metadata: { afterStatus: 'draft', beforeStatus: 'draft', changedFields: ['carrier_name'] },
        occurred_at: '2027-01-02T07:43:10Z',
      }),
    ];

    const groups = mergeConsecutiveOperationLogs(rows);
    expect(groups).toHaveLength(2);

    // ARR-193 stays independent
    expect(groups[0].isMerged).toBe(false);
    expect(groups[0].primaryRow.id).toBe('new-193');

    // All 6 events for ARR-191 merge into 1 crisp milestone card
    const merged = groups[1];
    expect(merged.isMerged).toBe(true);
    expect(merged.count).toBe(6);
    expect(merged.primaryRow.id).toBe('sub-191');
    expect(merged.earliestAt).toBe('2027-01-02T07:43:10Z');
    expect(merged.latestAt).toBe('2027-01-02T07:45:38Z');
    expect(merged.netBeforeStatus).toBe('draft');
    expect(merged.netAfterStatus).toBe('submitted');
    expect(merged.actionSteps).toEqual([
      { count: 5, label: '修改' },
      { count: 1, label: '提交' },
    ]);
    expect(merged.mergedChangedFields).toEqual(
      expect.arrayContaining(['carrier_name', 'arrival_time', 'note', 'status', 'submitted_at']),
    );
  });

  it('keeps logs separated when time gap exceeds 15 minutes or actors differ', () => {
    const rows: OperationLog[] = [
      makeLog({ id: 'a', occurred_at: '2027-01-02T11:00:00Z', operation: 'viewed' }),
      makeLog({ id: 'b', occurred_at: '2027-01-02T10:00:00Z', operation: 'viewed' }),
      makeLog({ actor_id: 'other', actor_name_snapshot: '李四', id: 'c', occurred_at: '2027-01-02T09:59:00Z', operation: 'viewed' }),
    ];
    const groups = mergeConsecutiveOperationLogs(rows);
    expect(groups).toHaveLength(3);
    expect(groups.every((g) => !g.isMerged)).toBe(true);
  });

  it('never silently merges destructive delete or penalty logs', () => {
    const rows: OperationLog[] = [
      makeLog({ id: 'del-1', occurred_at: '2027-01-02T07:45:38Z', operation: 'deleted' }),
      makeLog({ id: 'upd-1', occurred_at: '2027-01-02T07:45:30Z', operation: 'updated' }),
      makeLog({ id: 'upd-2', occurred_at: '2027-01-02T07:45:20Z', operation: 'updated' }),
    ];
    const groups = mergeConsecutiveOperationLogs(rows);
    expect(groups).toHaveLength(2);
    expect(groups[0].primaryRow.id).toBe('del-1');
    expect(groups[0].isMerged).toBe(false);
    expect(groups[1].count).toBe(2);
  });

  it('breaks a very long continuous edit stream when total span exceeds maxSpanMs', () => {
    const rows: OperationLog[] = [];
    // 6 edits each 12 minutes apart (total span 60+ min across first->last)
    for (let i = 6; i >= 0; i -= 1) {
      const minutes = i * 12;
      const date = new Date(Date.UTC(2027, 0, 2, 10, minutes, 0)).toISOString();
      rows.push(makeLog({ id: `r-${i}`, occurred_at: date }));
    }
    const groups = mergeConsecutiveOperationLogs(rows);
    expect(groups.length).toBeGreaterThanOrEqual(2);
    expect(groups.reduce((sum, g) => sum + g.count, 0)).toBe(7);
  });
});
