import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuth } from '../features/auth/AuthContext';
import { loadSubmittedTaskDetailView } from '../features/history/historyService';
import { loadInventoryPeriodContext } from '../services/inventory-analytics.service';
import { HistoryTaskDetailPage } from './HistoryTaskDetailPage';

vi.mock('../features/auth/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('../features/history/historyService', async (importOriginal) => {
  const original = await importOriginal<typeof import('../features/history/historyService')>();
  return { ...original, loadSubmittedTaskDetailView: vi.fn() };
});
vi.mock('../services/inventory-analytics.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/inventory-analytics.service')>();
  return { ...actual, loadInventoryPeriodContext: vi.fn() };
});
vi.mock('../lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));

describe('HistoryTaskDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({ profile: { id: 'profile-1', role: 'staff' } } as unknown as ReturnType<typeof useAuth>);
    vi.mocked(loadInventoryPeriodContext).mockResolvedValue(null);
    vi.mocked(loadSubmittedTaskDetailView).mockResolvedValue({
      detail: {
        items: [{
          id: 'item-1',
          is_extra_item: false,
          product_action_status: null,
          product_id: 'product-1',
          product_snapshot: { count_unit: '瓶', name: '测试货品', product_code: null, product_id: 'product-1', spec: '500ml' },
          quantity: 2,
          staff_note: '库存正常',
          status: 'completed',
        }],
        task: {
          created_by: 'profile-1',
          id: 'task-1',
          status: 'submitted',
          store_id: 'store-1',
          submitted_at: '2026-07-31T04:00:00Z',
          task_type: 'inventory',
        },
      },
      summary: {
        itemCount: 1,
        storeName: '测试门店',
        storeShortName: '测试店',
        submitterName: '测试员工',
        submitterUsername: 'tester',
        task: {
          created_by: 'profile-1',
          id: 'task-1',
          status: 'submitted',
          store_id: 'store-1',
          submitted_at: '2026-07-31T04:00:00Z',
          task_type: 'inventory',
        },
      },
    } as unknown as Awaited<ReturnType<typeof loadSubmittedTaskDetailView>>);
  });

  it('never renders gateway HTML as the record error', async () => {
    vi.mocked(loadSubmittedTaskDetailView).mockRejectedValueOnce(new Error('<!DOCTYPE html><html><title>502: Bad gateway</title></html>'));
    render(<MemoryRouter initialEntries={['/app/history/task-1']} future={{ v7_relativeSplatPath: true, v7_startTransition: true }}><Routes><Route path="/app/history/:taskId" element={<HistoryTaskDetailPage />} /></Routes></MemoryRouter>);
    expect(await screen.findByText(/单据服务连接暂时异常/)).toBeInTheDocument();
    expect(screen.queryByText(/DOCTYPE/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /重新加载/ })).toBeInTheDocument();
  });

  it('loads a submitted task directly from its route and renders full-page item details', async () => {
    render(
      <MemoryRouter initialEntries={['/app/history/task-1']} future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <Routes><Route path="/app/history/:taskId" element={<HistoryTaskDetailPage />} /></Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText(/测试货品/)).toBeInTheDocument();
    expect(screen.getByText('2 瓶')).toBeInTheDocument();
    expect(screen.getByText('库存正常')).toBeInTheDocument();
    expect(loadSubmittedTaskDetailView).toHaveBeenCalledWith(expect.anything(), 'task-1');
  });

  it('displays period arrivals, consumption, anomaly alert colors for admin, and opens detail modal on click', async () => {
    vi.mocked(useAuth).mockReturnValue({ profile: { id: 'admin-1', role: 'admin' } } as unknown as ReturnType<typeof useAuth>);
    vi.mocked(loadInventoryPeriodContext).mockResolvedValue({
      arrivals: [{
        arrival_date: '2026-07-26',
        arrival_time: '14:00:00',
        effective_at: '2026-07-26T06:00:00Z',
        item_id: 'arr-1',
        note: null,
        product_id: 'product-1',
        product_name: '测试货品',
        quantity: 2,
        report_id: 'rep-1',
        report_no: 'ARR-101',
        reporter_name: '员工A',
        submitted_at: '2026-07-26T06:05:00Z',
        unit: 'L', // 2L -> 4 瓶 (500ml/瓶)
      }],
      benchmarks: [],
      daily_revenues: [],
      prior_counts: [{
        count_unit: '瓶',
        product_id: 'product-1',
        product_name: '测试货品',
        quantity: 6,
        rank: 1,
        spec: '500ml',
        submitted_at: '2026-07-24T04:00:00Z',
        submitter_name: '店长',
        task_id: 'task-prev',
      }],
      reference_at: '2026-07-31T04:00:00Z',
      revenue_inputs: [],
      settings: {
        anomaly_alerts_enabled: true,
        api_key_configured: true,
        calibration_cycle_interval: 4,
        item_ai_analysis_enabled: true,
        min_calibration_days: 14,
        periodic_calibration_enabled: false,
        updated_at: null,
      },
      store_id: 'store-1',
      store_prev_submitted_at: '2026-07-24T04:00:00Z',
      task_id: 'task-1',
    });

    render(
      <MemoryRouter initialEntries={['/app/history/task-1']} future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <Routes><Route path="/app/history/:taskId" element={<HistoryTaskDetailPage />} /></Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText(/上期 6/)).toBeInTheDocument();
    expect(screen.getByText('+4')).toBeInTheDocument(); // 2L converted to 4 bottles!
    expect(screen.getByText('8')).toBeInTheDocument(); // 6 + 4 - 2 = 8 consumed

    fireEvent.click(screen.getByText(/测试货品/));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('AI 单品深入分析与追问')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /AI 分析此货品/ })).toBeInTheDocument();
  });
});
