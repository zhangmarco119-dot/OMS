import { describe, expect, it, vi } from 'vitest';

import { loadPayrollStatistics } from './payroll-statistics.service';

const estimate = (amount: number) => ({
  accruedBaseSalary: amount,
  accruedCommission: 0,
  accruedExtraAttendanceBonus: 0,
  accruedExtraReward: 0,
  accruedFullAttendanceBonus: 0,
  accruedHousingAllowance: 0,
  accruedOvertime: 0,
  accruedPartTimeWage: 0,
  accruedPerformance: 0,
  accruedServiceAward: 0,
  asOf: '2026-07-31',
  dataComplete: true,
  displayName: '测试员工',
  employmentType: 'full_time',
  estimatedPayable: amount,
  individualIncomeTax: 0,
  fineTotal: 0,
  knownEstimatedPayable: amount,
  monthEnd: '2026-07-31',
  monthStart: '2026-07-01',
  primaryStoreId: 'store-1',
  profileId: 'profile-1',
});

describe('payroll statistics', () => {
  it('allocates payroll cost by store work and calculates payroll ratios', async () => {
    const rpc = vi.fn(async (name: string) => {
      if (name === 'admin_payroll_statistics_inputs') return { data: {
        profiles: [{ displayName: '测试员工', employmentType: 'full_time', id: 'profile-1', primaryStoreId: 'store-1' }],
        stores: [{ id: 'store-1', name: '一店' }, { id: 'store-2', name: '二店' }],
        work: [
          { attendanceHours: 16, overtimeCost: 0, overtimeHours: 0, payrollMonth: '2026-07-01', profileId: 'profile-1', storeId: 'store-1' },
          { attendanceHours: 8, overtimeCost: 0, overtimeHours: 0, payrollMonth: '2026-07-01', profileId: 'profile-1', storeId: 'store-2' },
        ],
        revenues: [{ amount: 3000, storeId: 'store-1' }, { amount: 1000, storeId: 'store-2' }],
        payslips: [],
      }, error: null };
      if (name === 'admin_payroll_estimates') return { data: { items: [estimate(900)], employeeCount: 1, completeCount: 1, incompleteCount: 0 }, error: null };
      throw new Error(`unexpected rpc ${name}`);
    });
    const result = await loadPayrollStatistics({ rpc } as never, '2026-07-01', '2026-07-31');

    expect(result).toMatchObject({ totalHours: 24, totalRevenue: 4000, totalSalaryCost: 900, averageHourlyCost: 37.5, overallPayrollRatio: 0.225 });
    expect(result.stores).toEqual([
      expect.objectContaining({ name: '一店', salaryCost: 600, payrollShare: 2 / 3, payrollToRevenueRatio: 0.2 }),
      expect.objectContaining({ name: '二店', salaryCost: 300, payrollShare: 1 / 3, payrollToRevenueRatio: 0.3 }),
    ]);
    expect(result.employees[0]).toMatchObject({ displayName: '测试员工', hours: 24, salaryCost: 900 });
    expect(result.employees[0].breakdown).toMatchObject({ baseSalary: 900, grossIncome: 900, netPayable: 900 });
  });

  it('uses the difference between month-to-date estimates for a partial range', async () => {
    const rpc = vi.fn(async (name: string, args: { p_as_of?: string }) => {
      if (name === 'admin_payroll_statistics_inputs') return { data: {
        profiles: [{ displayName: '测试员工', employmentType: 'full_time', id: 'profile-1', primaryStoreId: 'store-1' }],
        stores: [{ id: 'store-1', name: '一店' }],
        work: [{ attendanceHours: 16, overtimeCost: 0, overtimeHours: 0, payrollMonth: '2026-07-01', profileId: 'profile-1', storeId: 'store-1' }],
        revenues: [], payslips: [],
      }, error: null };
      if (name === 'admin_payroll_estimates') return { data: { items: [{ ...estimate(args.p_as_of === '2026-07-09' ? 300 : 800), holidaySubsidy: args.p_as_of === '2026-07-09' ? 100 : 250, customItems: [{ id: 'a', name: '临时补贴', amount: args.p_as_of === '2026-07-09' ? 20 : 80 }] }] }, error: null };
      throw new Error(`unexpected rpc ${name}`);
    });
    const result = await loadPayrollStatistics({ rpc } as never, '2026-07-10', '2026-07-20');
    expect(result.totalSalaryCost).toBe(710);
    expect(result.employees[0].breakdown.holidaySubsidy).toBe(150);
    expect(result.employees[0].periods[0]).toMatchObject({ from: '2026-07-10', salaryCost: 710, source: 'realtime', to: '2026-07-20' });
  });

  it.each(['full_time', 'part_time'] as const)('aggregates holiday subsidies across months for %s employees without double counting', async (employmentType) => {
    const rpc = vi.fn(async (name: string, args: { p_as_of?: string }) => {
      if (name === 'admin_payroll_statistics_inputs') return { data: {
        profiles: [{ displayName: '测试员工', employmentType, id: 'profile-1', primaryStoreId: 'store-1' }],
        stores: [{ id: 'store-1', name: '一店' }],
        work: ['2026-07-01', '2026-08-01'].map(payrollMonth => ({ attendanceHours: 8, overtimeCost: 0, overtimeHours: 0, payrollMonth, profileId: 'profile-1', storeId: 'store-1' })),
        revenues: [], payslips: [],
      }, error: null };
      if (name === 'admin_payroll_estimates') return { data: { items: [{
        ...estimate(employmentType === 'part_time' ? 0 : 900), employmentType,
        accruedPartTimeWage: employmentType === 'part_time' ? 900 : 0,
        holidaySubsidy: args.p_as_of?.startsWith('2026-07') ? 100 : 200,
        estimatedPayable: args.p_as_of?.startsWith('2026-07') ? 1000 : 1100,
      }] }, error: null };
      throw new Error(`unexpected rpc ${name}`);
    });
    const result = await loadPayrollStatistics({ rpc } as never, '2026-07-01', '2026-08-31');
    expect(result.employees[0].breakdown).toMatchObject({ holidaySubsidy: 300, grossIncome: 2100, netPayable: 2100 });
    expect(result.totalSalaryCost).toBe(2100);
    expect(result.stores[0].salaryCost).toBe(2100);
  });

  it('aggregates detailed payslip items for the exported employee row', async () => {
    const detailedEstimate = {
      ...estimate(1000), accruedBaseSalary: 500, accruedHousingAllowance: 100, accruedPerformance: 100,
      accruedFullAttendanceBonus: 50, accruedExtraAttendanceBonus: 50, accruedServiceAward: 50,
      accruedExtraReward: 50, accruedCommission: 50, accruedOvertime: 50, fineTotal: 25,
      individualIncomeTax: 75, estimatedPayable: 1150, knownEstimatedPayable: 1150, holidaySubsidy: 250, customItems: [{ id: 'a', name: '另外奖励', amount: 123.45 }],
    };
    const rpc = vi.fn(async (name: string) => {
      if (name === 'admin_payroll_statistics_inputs') return { data: {
        profiles: [{ displayName: '测试员工', employmentType: 'full_time', id: 'profile-1', primaryStoreId: 'store-1' }],
        stores: [{ id: 'store-1', name: '一店' }],
        work: [{ attendanceHours: 8, overtimeCost: 50, overtimeHours: 2, payrollMonth: '2026-07-01', profileId: 'profile-1', storeId: 'store-1' }],
        revenues: [{ amount: 5000, storeId: 'store-1' }],
        payslips: [{ estimate: detailedEstimate, id: 'slip-1', payrollMonth: '2026-07-01', profileId: 'profile-1', status: 'confirmed' }],
      }, error: null };
      if (name === 'admin_payroll_estimates') return { data: { items: [detailedEstimate] }, error: null };
      throw new Error(`unexpected rpc ${name}`);
    });
    const result = await loadPayrollStatistics({ rpc } as never, '2026-07-01', '2026-07-31');
    expect(result.employees[0].breakdown).toMatchObject({
      baseSalary: 500, housingAllowance: 100, performance: 100, fullAttendanceBonus: 50,
      extraAttendanceBonus: 50, serviceAward: 50, extraReward: 50, commission: 50,
      overtime: 50, holidaySubsidy: 250, fines: 25, individualIncomeTax: 75, customItems: 123.45, grossIncome: 1373.45, netPayable: 1273.45,
    });
    expect(result.employees[0].periods[0].source).toBe('payslip');
    expect(result.totalSalaryCost).toBe(1348.45);
    expect(result.stores[0].salaryCost).toBe(1348.45);
    expect(result.totalAttendanceHours).toBe(8);
    expect(result.totalOvertimeHours).toBe(2);
    expect(result.totalHours).toBe(10);
    // All profiles in the full month already have formal payslips, so no estimate RPC is needed.
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('admin_payroll_statistics_inputs', { p_from: '2026-07-01', p_to: '2026-07-31' });
  });

  it('falls back to attendanceDays * 8 when an older payload omits attendanceHours', async () => {
    const rpc = vi.fn(async (name: string) => {
      if (name === 'admin_payroll_statistics_inputs') return { data: {
        profiles: [{ displayName: '老接口员工', employmentType: 'full_time', id: 'profile-1', primaryStoreId: 'store-1' }],
        stores: [{ id: 'store-1', name: '一店' }],
        work: [{ attendanceDays: 20, overtimeCost: 100, overtimeHours: 4, payrollMonth: '2026-07-01', profileId: 'profile-1', storeId: 'store-1' }],
        revenues: [],
        payslips: [{ estimate: estimate(4000), id: 'slip-1', payrollMonth: '2026-07-01', profileId: 'profile-1', status: 'confirmed' }],
      }, error: null };
      throw new Error(`unexpected rpc ${name}`);
    });
    const result = await loadPayrollStatistics({ rpc } as never, '2026-07-01', '2026-07-31');
    expect(result.totalAttendanceHours).toBe(160);
    expect(result.totalOvertimeHours).toBe(4);
    expect(result.totalHours).toBe(164);
    expect(result.employees[0]).toMatchObject({ attendanceHours: 160, hours: 164, overtimeHours: 4 });
  });
});
