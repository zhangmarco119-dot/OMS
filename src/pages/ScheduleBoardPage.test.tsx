import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuth } from '../features/auth/AuthContext';
import {
  loadPublicScheduleBoard,
  loadScheduleBoardSyncSettings,
  saveScheduleBoardSyncSettings,
  syncScheduleBoard,
} from '../services/schedule-board.service';
import { ScheduleBoardPage } from './ScheduleBoardPage';

vi.mock('../features/auth/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../services/schedule-board.service', () => ({
  loadPublicScheduleBoard: vi.fn(),
  loadScheduleBoardSyncSettings: vi.fn(),
  saveScheduleBoardSyncSettings: vi.fn(),
  syncScheduleBoard: vi.fn(),
}));

const sampleBoard = {
  days: [
    {
      date: '2026-12-06',
      entries: [
        { employeeName: '魏泽安', isRest: false, shiftName: 'A' },
        { employeeName: '谢中旭', isRest: false, shiftName: 'D' },
        { employeeName: '李荣妹', isRest: true, shiftName: '休息' },
      ],
    },
    {
      date: '2026-12-07',
      entries: [
        { employeeName: '李天欣', isRest: false, shiftName: 'B' },
        { employeeName: '魏泽安', isRest: true, shiftName: '休息' },
      ],
    },
  ],
  fromDate: '2026-12-06',
  lastSyncedAt: '2026-12-06T05:00:00Z',
  members: [
    { employeeName: '李天欣', groupName: '五道口宝珠奶酪' },
    { employeeName: '李荣妹', groupName: '五道口宝珠奶酪' },
    { employeeName: '李荣珊', groupName: '五道口宝珠奶酪' },
    { employeeName: '谢中旭', groupName: '五道口宝珠奶酪' },
    { employeeName: '魏泽安', groupName: '五道口宝珠奶酪' },
  ],
  selectedStoreId: 'store-1',
  stores: [{ id: 'store-1', isOperating: true, name: '宝珠奶酪（五道口店）' }],
  toDate: '2026-12-19',
  today: '2026-12-06',
};

const sampleSettings = {
  configured: true,
  configuredAt: '2026-12-06T05:00:00Z',
  enabled: true,
  intervalHours: 24 as const,
  lastApiCalls: 3,
  lastDispatchedAt: '2026-12-06T00:00:00Z',
  lastError: null,
  lastStatus: 'succeeded',
  lastSyncedAt: '2026-12-06T05:00:00Z',
  lookaheadDays: 7,
  syncTime: '08:00',
};

describe('ScheduleBoardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    vi.mocked(loadPublicScheduleBoard).mockResolvedValue(sampleBoard);
    vi.mocked(loadScheduleBoardSyncSettings).mockResolvedValue(sampleSettings);
    vi.mocked(saveScheduleBoardSyncSettings).mockResolvedValue({ ...sampleSettings, intervalHours: 48, lookaheadDays: 5 });
    vi.mocked(syncScheduleBoard).mockResolvedValue({ apiCalls: 3, message: '已同步 2 天排班（考勤组 4 人，本次调用 3 次接口）。', scheduledDays: 2, status: 'succeeded' });
  });

  it('shows employee names and shifts in daily and matrix views for staff without admin sync controls', async () => {
    vi.mocked(useAuth).mockReturnValue({
      availableStores: [{ id: 'store-1', name: '宝珠奶酪（五道口店）' }],
      profile: { display_name: '魏泽安', employment_type: 'full_time', id: 'staff-1', role: 'staff' },
      store: { id: 'store-1', name: '宝珠奶酪（五道口店）' },
    } as unknown as ReturnType<typeof useAuth>);

    render(
      <MemoryRouter initialEntries={['/app/schedules']} future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <ScheduleBoardPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('12月6日 · 周日')).toBeInTheDocument();
    expect(screen.getAllByText('魏泽安').length).toBeGreaterThan(0);
    expect(screen.getByText('A')).toBeInTheDocument();
    expect(screen.getByText('D')).toBeInTheDocument();
    expect(screen.getByText('李荣妹')).toBeInTheDocument();
    // Unscheduled member 李荣珊 must not appear on days or matrix
    expect(screen.queryByText('李荣珊')).not.toBeInTheDocument();
    // Unscheduled future dates are still viewable and labeled 还未排班
    expect(screen.getByText('12月8日 · 周二')).toBeInTheDocument();
    expect(screen.getAllByText('还未排班').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /同步周期设置/ })).not.toBeInTheDocument();
    expect(loadScheduleBoardSyncSettings).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('tab', { name: '排班总表' }));
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '姓名' })).toBeInTheDocument();
    expect(screen.queryByText('李荣珊')).not.toBeInTheDocument();
    expect(screen.getAllByText('未排班').length).toBeGreaterThan(0);
  });

  it('hides admin sync cycle settings from managers while showing the schedule board', async () => {
    vi.mocked(useAuth).mockReturnValue({
      availableStores: [{ id: 'store-1', name: '宝珠奶酪（五道口店）' }],
      profile: { display_name: '店长', employment_type: 'full_time', id: 'mgr-1', role: 'manager' },
      store: { id: 'store-1', name: '宝珠奶酪（五道口店）' },
    } as unknown as ReturnType<typeof useAuth>);

    render(
      <MemoryRouter initialEntries={['/app/schedules']} future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <ScheduleBoardPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('12月6日 · 周日')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /同步周期设置/ })).not.toBeInTheDocument();
    expect(loadScheduleBoardSyncSettings).not.toHaveBeenCalled();
  });

  it('allows administrators to configure sync cycle settings and trigger minimal-API sync', async () => {
    vi.mocked(useAuth).mockReturnValue({
      availableStores: [{ id: 'store-1', name: '宝珠奶酪（五道口店）' }],
      profile: { display_name: '管理员', employment_type: 'full_time', id: 'admin-1', role: 'admin' },
      store: { id: 'store-1', name: '宝珠奶酪（五道口店）' },
    } as unknown as ReturnType<typeof useAuth>);

    render(
      <MemoryRouter initialEntries={['/app/schedules']} future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <ScheduleBoardPage />
      </MemoryRouter>,
    );

    const toggleButton = await screen.findByRole('button', { name: /同步周期设置/ });
    fireEvent.click(toggleButton);

    fireEvent.change(screen.getByLabelText('自动同步周期'), { target: { value: '48' } });
    fireEvent.change(screen.getByLabelText('查询未来天数'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: '保存周期设置' }));

    await waitFor(() => expect(saveScheduleBoardSyncSettings).toHaveBeenCalledWith({}, {
      enabled: true,
      intervalHours: 48,
      lookaheadDays: 5,
      syncTime: '08:00',
    }));

    fireEvent.click(screen.getByRole('button', { name: '立即同步排班' }));
    await waitFor(() => expect(syncScheduleBoard).toHaveBeenCalledWith({}, {
      days: 5,
      forceMemberRefresh: false,
      storeId: 'store-1',
    }));
    expect(await screen.findByText(/本次调用 3 次接口/)).toBeInTheDocument();
  });
});
