import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuth } from '../features/auth/AuthContext';
import { loadPublicScheduleBoard, syncScheduleBoard } from '../services/schedule-board.service';
import { ScheduleBoardPage } from './ScheduleBoardPage';

vi.mock('../features/auth/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../services/schedule-board.service', () => ({
  loadPublicScheduleBoard: vi.fn(),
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
    { employeeName: '谢中旭', groupName: '五道口宝珠奶酪' },
    { employeeName: '魏泽安', groupName: '五道口宝珠奶酪' },
  ],
  selectedStoreId: 'store-1',
  stores: [{ id: 'store-1', isOperating: true, name: '宝珠奶酪（五道口店）' }],
  toDate: '2026-12-19',
  today: '2026-12-06',
};

describe('ScheduleBoardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    vi.mocked(loadPublicScheduleBoard).mockResolvedValue(sampleBoard);
    vi.mocked(syncScheduleBoard).mockResolvedValue({ message: '已同步 2 天排班信息。', scheduledDays: 2, status: 'succeeded' });
  });

  it('shows employee names and shifts in daily and matrix views for staff without exposing sync button', async () => {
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
    expect(screen.queryByRole('button', { name: /同步排班/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '排班总表' }));
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '姓名' })).toBeInTheDocument();
  });

  it('allows administrators and managers to trigger manual schedule sync', async () => {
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

    const syncButton = await screen.findByRole('button', { name: '同步排班' });
    fireEvent.click(syncButton);

    await waitFor(() => expect(syncScheduleBoard).toHaveBeenCalledWith({}, { days: 14, storeId: 'store-1' }));
    expect(await screen.findByText('已同步 2 天排班信息。')).toBeInTheDocument();
  });
});
