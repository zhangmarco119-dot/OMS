import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { PayrollEstimate } from './model';
import { PayrollOvertimeRow, PayrollWorkHoursBreakdown } from './PayrollWorkHoursDetails';
import type { PayrollWorkHourRecord } from '../../services/payroll.service';

const baseEstimate = {
  accruedOvertime: 150,
  accruedPartTimeWage: 250,
  asOf: '2026-12-31',
  displayName: '李荣妹',
  employmentType: 'part_time',
  monthEnd: '2026-12-31',
  monthStart: '2026-12-01',
  overtimeHourlyRate: 25,
  overtimeHours: 6,
  partTimeHourlyRate: 25,
  partTimeHours: 10,
  profileId: 'p-1',
} as PayrollEstimate;

const sampleRecords: PayrollWorkHourRecord[] = [
  {
    approvedHourlyRate: 25,
    hours: 4,
    id: 'r-1',
    overtimeDate: '2026-12-05',
    reason: '周末午高峰支援',
    reviewNote: null,
    storeId: 's-1',
    storeName: '五道口店',
  },
  {
    approvedHourlyRate: 25,
    hours: 6,
    id: 'r-2',
    overtimeDate: '2026-12-18',
    reason: '晚班盘点协助',
    reviewNote: null,
    storeId: 's-1',
    storeName: '五道口店',
  },
];

describe('PayrollWorkHoursBreakdown & PayrollOvertimeRow', () => {
  it('defaults to calendar view and switches cleanly to list view for part-time work hours', () => {
    render(
      <PayrollWorkHoursBreakdown
        estimate={baseEstimate}
        kind="part_time"
        month="2026-12"
        records={sampleRecords}
      />,
    );

    const calendarTab = screen.getByRole('tab', { name: '日历' });
    const listTab = screen.getByRole('tab', { name: '列表' });
    expect(calendarTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('2026年12月工时日历')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '2026-12-05 4小时' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '2026-12-18 6小时' })).toBeInTheDocument();

    // Selecting Dec 5 shows its details
    fireEvent.click(screen.getByRole('button', { name: '2026-12-05 4小时' }));
    expect(screen.getByText('周末午高峰支援')).toBeInTheDocument();

    // Switching to list view shows all records together
    fireEvent.click(listTab);
    expect(listTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('周末午高峰支援')).toBeInTheDocument();
    expect(screen.getByText('晚班盘点协助')).toBeInTheDocument();
  });

  it('opens overtime breakdown modal defaulting to calendar view when clicking overtime row', () => {
    render(
      <PayrollOvertimeRow
        estimate={{ ...baseEstimate, employmentType: 'full_time' }}
        month="2026-12"
        note="6 小时 · 补贴标准 ¥25.00/小时"
        records={sampleRecords}
        total={150}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /延时工作补贴/ }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '日历' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('2026年12月工时日历')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '列表' }));
    expect(screen.getByText('周末午高峰支援')).toBeInTheDocument();
  });
});
