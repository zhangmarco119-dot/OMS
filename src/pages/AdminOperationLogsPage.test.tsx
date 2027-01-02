import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';

import { invalidateQueryCache } from '../lib/queryCache';
import { loadOperationLogs } from '../services/operation-logs.service';
import { AdminOperationLogsPage } from './AdminOperationLogsPage';

vi.mock('../features/auth/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'admin' }, availableStores: [] }) }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../services/operation-logs.service', async (original) => ({
  ...await original<typeof import('../services/operation-logs.service')>(),
  loadOperationLogActors: vi.fn().mockResolvedValue([]),
  loadOperationLogs: vi.fn().mockResolvedValue({ hasMore: false, items: [], nextCursor: null, rawCount: 0, total: 0 }),
}));

beforeEach(() => {
  sessionStorage.clear();
  invalidateQueryCache('');
  vi.clearAllMocks();
});

it('shows repeated actions at different times separately across load-more results', async () => {
  const first = { id: 'view-1', actor_id: 'staff', actor_name_snapshot: '员工', actor_role_snapshot: 'staff' as const, actor_employment_type_snapshot: 'full_time' as const, actor_username_snapshot: 'staff', store_id: null, module: 'payroll', operation: 'viewed' as const, entity_type: 'payroll_estimate_detail', entity_id: 'staff', summary: '查看本人的预估薪资', occurred_at: '2026-10-29T10:00:00Z', metadata: {} };
  const second = { ...first, id: 'view-2', occurred_at: '2026-10-29T11:00:00Z' };
  vi.mocked(loadOperationLogs)
    .mockResolvedValueOnce({ hasMore: true, items: [first], nextCursor: { id: 'view-1', occurredAt: first.occurred_at }, rawCount: 1, total: 2 })
    .mockResolvedValueOnce({ hasMore: false, items: [first, second], nextCursor: null, rawCount: 2, total: 2 });
  render(<MemoryRouter><AdminOperationLogsPage /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: '加载更多' }));
  await waitFor(() => expect(screen.getAllByText('薪资 · 查看本人的预估薪资')).toHaveLength(2));
  expect(screen.getByText(/18:00:00/)).toBeVisible();
  expect(screen.getByText(/19:00:00/)).toBeVisible();
  expect(screen.queryByText(/连续.*次/)).not.toBeInTheDocument();
});

it('includes salary and attendance views by default even with the old hidden-view setting', async () => {
  sessionStorage.setItem('storehub:page-state:/app/admin/operation-logs:operation-log-key-only', 'true');
  render(<MemoryRouter initialEntries={['/app/admin/operation-logs']}><AdminOperationLogsPage /></MemoryRouter>);
  expect(screen.getByRole('checkbox', { name: '只看关键操作' })).not.toBeChecked();
  await waitFor(() => expect(loadOperationLogs).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ keyOnly: false, excludeActorId: '' }), 0));
});

it('distinguishes sending a payslip from editing an already issued payslip', async () => {
  vi.mocked(loadOperationLogs).mockResolvedValueOnce({
    hasMore: false,
    items: [
      { id: 'sent', actor_id: 'admin', actor_name_snapshot: '管理员', actor_role_snapshot: 'admin', actor_employment_type_snapshot: 'full_time', actor_username_snapshot: 'admin', store_id: null, module: 'payroll', operation: 'updated', entity_type: 'payroll_payslips', entity_id: 'slip', summary: '2026-10工资单', occurred_at: '2026-10-29T10:00:00Z', metadata: { beforeStatus: 'draft', afterStatus: 'issued' } },
      { id: 'edited', actor_id: 'admin', actor_name_snapshot: '管理员', actor_role_snapshot: 'admin', actor_employment_type_snapshot: 'full_time', actor_username_snapshot: 'admin', store_id: null, module: 'payroll', operation: 'updated', entity_type: 'payroll_payslips', entity_id: 'slip', summary: '2026-10工资单', occurred_at: '2026-10-29T11:00:00Z', metadata: { beforeStatus: 'issued', afterStatus: 'issued' } },
    ],
    nextCursor: null,
    rawCount: 2,
    total: 2,
  });
  render(<MemoryRouter><AdminOperationLogsPage /></MemoryRouter>);
  expect(await screen.findByText('发送工资单')).toBeVisible();
  expect(screen.getByText('修改')).toBeVisible();
});

it('supports quick date presets, exclude-self toggle, expandable details, and direct record links', async () => {
  vi.mocked(loadOperationLogs).mockResolvedValue({
    hasMore: false,
    items: [
      {
        id: 'prod-log-1',
        actor_id: 'manager-1',
        actor_name_snapshot: '李店长',
        actor_role_snapshot: 'manager',
        actor_employment_type_snapshot: 'full_time',
        actor_username_snapshot: 'manager1',
        store_id: 'store-1',
        module: 'product',
        operation: 'updated',
        entity_type: 'products',
        entity_id: 'prod-123',
        summary: '鲜牛奶',
        occurred_at: '2027-01-02T06:30:00Z',
        metadata: { beforeStatus: 'active', afterStatus: 'archived', changedFields: ['is_active', 'spec'], storeName: '五道口店' },
      },
    ],
    nextCursor: null,
    rawCount: 1,
    total: 1,
  });

  render(<MemoryRouter><AdminOperationLogsPage /></MemoryRouter>);
  expect(await screen.findByText('归档货品')).toBeVisible();
  expect(screen.getByText('货品 · 鲜牛奶')).toBeVisible();

  // Expand row to reveal translated fields, drill-down buttons, and entity jump link
  fireEvent.click(screen.getByText('货品 · 鲜牛奶'));
  expect(screen.getByText('启用状态、规格')).toBeVisible();
  expect(screen.getByRole('link', { name: /查看货品详情/ })).toHaveAttribute('href', '/app/admin/products/prod-123?storeId=store-1');

  // Toggle "不看自己"
  fireEvent.click(screen.getByRole('button', { name: '不看自己' }));
  await waitFor(() => expect(loadOperationLogs).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ excludeActorId: 'admin', actorId: '' }), 0));

  // Click quick date preset "今天"
  fireEvent.click(screen.getByRole('button', { name: '今天' }));
  await waitFor(() => expect(loadOperationLogs).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ startDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), endDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }), 0));
});

it('smart-merges consecutive duplicate arrival logs by default, expands raw timeline, and toggles off cleanly', async () => {
  const base = {
    actor_employment_type_snapshot: 'full_time' as const,
    actor_id: 'staff-xie',
    actor_name_snapshot: '谢中旭',
    actor_role_snapshot: 'staff' as const,
    actor_username_snapshot: 'xie',
    entity_id: 'arr-191',
    entity_type: 'arrival_reports',
    module: 'arrival',
    operation: 'updated' as const,
    store_id: 'store-1',
    summary: 'ARR-20270102-00000191',
  };
  vi.mocked(loadOperationLogs).mockResolvedValue({
    hasMore: false,
    items: [
      { ...base, id: 'r4', occurred_at: '2027-01-02T07:45:38Z', metadata: { afterStatus: 'submitted', beforeStatus: 'draft', changedFields: ['status'], storeName: '五道口店' } },
      { ...base, id: 'r3', occurred_at: '2027-01-02T07:45:26Z', metadata: { afterStatus: 'draft', beforeStatus: 'draft', changedFields: ['note'], storeName: '五道口店' } },
      { ...base, id: 'r2', occurred_at: '2027-01-02T07:45:14Z', metadata: { afterStatus: 'draft', beforeStatus: 'draft', changedFields: ['arrival_time'], storeName: '五道口店' } },
      { ...base, id: 'r1', occurred_at: '2027-01-02T07:43:10Z', metadata: { afterStatus: 'draft', beforeStatus: 'draft', changedFields: ['carrier_name'], storeName: '五道口店' } },
    ],
    nextCursor: null,
    rawCount: 4,
    total: 4,
  });

  render(<MemoryRouter><AdminOperationLogsPage /></MemoryRouter>);
  expect(await screen.findByText('共 4 次')).toBeVisible();
  expect(screen.getAllByText('到货 · ARR-20270102-00000191')).toHaveLength(1);
  expect(screen.getByText('修改×3 → 提交')).toBeVisible();
  expect(screen.getByText('已载入 4 条 → 合并为 1 组（折叠 3 条连续重复）')).toBeVisible();

  // Expand merged card to inspect individual sub-timeline
  fireEvent.click(screen.getByText('到货 · ARR-20270102-00000191'));
  expect(screen.getByText('合并明细（按时间倒序）')).toBeVisible();
  expect(screen.getByText('15:43:10')).toBeVisible();
  expect(screen.getByText('15:45:38')).toBeVisible();

  // Toggle smart merge OFF -> all 4 raw cards display separately
  fireEvent.click(screen.getByRole('button', { name: '智能合并' }));
  expect(screen.getAllByText('到货 · ARR-20270102-00000191')).toHaveLength(4);
});

it('automatically fetches follow-up cursor pages when a full batch heavily collapses under smart merge', async () => {
  // Batch 1: 80 consecutive edits of the exact same arrival report -> collapses into 1 card!
  const batch1 = Array.from({ length: 80 }, (_, index) => ({
    actor_employment_type_snapshot: 'full_time' as const,
    actor_id: 'staff-xie',
    actor_name_snapshot: '谢中旭',
    actor_role_snapshot: 'staff' as const,
    actor_username_snapshot: 'xie',
    entity_id: 'arr-heavy',
    entity_type: 'arrival_reports',
    id: `heavy-${index}`,
    metadata: { afterStatus: 'draft', beforeStatus: 'draft', storeName: '五道口店' },
    module: 'arrival',
    occurred_at: new Date(Date.UTC(2027, 0, 2, 7, 45, 59 - (index % 55)) - Math.floor(index / 55) * 60_000).toISOString(),
    operation: 'updated' as const,
    store_id: 'store-1',
    summary: 'ARR-20270102-HEAVY',
  }));
  const batch2 = [
    {
      actor_employment_type_snapshot: 'full_time' as const,
      actor_id: 'manager-1',
      actor_name_snapshot: '李店长',
      actor_role_snapshot: 'manager' as const,
      actor_username_snapshot: 'mgr',
      entity_id: 'task-next',
      entity_type: 'v2_tasks',
      id: 'next-page-item',
      metadata: { storeName: '五道口店' },
      module: 'task',
      occurred_at: '2027-01-02T06:00:00Z',
      operation: 'created' as const,
      store_id: 'store-1',
      summary: '早班卫生检查',
    },
  ];

  vi.mocked(loadOperationLogs)
    .mockResolvedValueOnce({
      hasMore: true,
      items: batch1,
      nextCursor: { id: 'heavy-79', occurredAt: batch1[79].occurred_at },
      rawCount: 80,
      total: 81,
    })
    .mockResolvedValueOnce({
      hasMore: false,
      items: batch2,
      nextCursor: null,
      rawCount: 1,
      total: 81,
    });

  render(<MemoryRouter><AdminOperationLogsPage /></MemoryRouter>);

  // Even without clicking "加载更多", the second page's distinct task log is already auto-loaded!
  expect(await screen.findByText('任务 · 早班卫生检查')).toBeVisible();
  expect(screen.getByText('共 80 次')).toBeVisible();
  expect(loadOperationLogs).toHaveBeenCalledTimes(2);
  expect(loadOperationLogs).toHaveBeenNthCalledWith(
    1,
    expect.anything(),
    expect.objectContaining({ limit: 80 }),
    0,
  );
  expect(loadOperationLogs).toHaveBeenNthCalledWith(
    2,
    expect.anything(),
    expect.objectContaining({ limit: 80 }),
    { cursor: { id: 'heavy-79', occurredAt: batch1[79].occurred_at }, offset: 80 },
  );
});
