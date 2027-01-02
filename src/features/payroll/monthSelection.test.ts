import { describe, expect, it } from 'vitest';

import {
  defaultPayrollViewAsOf,
  defaultPayrollViewMonth,
  payrollMonthEndDate,
  shiftPayrollMonth,
} from './monthSelection';

describe('payrollMonthEndDate', () => {
  it('uses today for the current month', () => {
    expect(payrollMonthEndDate('2026-07', '2026-07-18')).toBe('2026-07-18');
  });

  it('uses the real final day for historical months', () => {
    expect(payrollMonthEndDate('2024-02', '2026-07-18')).toBe('2024-02-29');
    expect(payrollMonthEndDate('2025-02', '2026-07-18')).toBe('2025-02-28');
  });
});

describe('defaultPayrollViewMonth (15th-day cutoff rule)', () => {
  it('defaults to the previous month on or before the 15th', () => {
    expect(defaultPayrollViewMonth('2027-01-01')).toBe('2026-12');
    expect(defaultPayrollViewMonth('2027-01-02')).toBe('2026-12');
    expect(defaultPayrollViewMonth('2027-01-15')).toBe('2026-12');
    expect(defaultPayrollViewAsOf('2027-01-15')).toBe('2026-12-31');
    expect(defaultPayrollViewMonth('2026-03-15')).toBe('2026-02');
    expect(defaultPayrollViewAsOf('2026-03-15')).toBe('2026-02-28');
  });

  it('defaults to the current month starting from the 16th', () => {
    expect(defaultPayrollViewMonth('2027-01-16')).toBe('2027-01');
    expect(defaultPayrollViewAsOf('2027-01-16')).toBe('2027-01-16');
    expect(defaultPayrollViewMonth('2026-07-18')).toBe('2026-07');
    expect(defaultPayrollViewAsOf('2026-07-18')).toBe('2026-07-18');
  });

  it('shifts months cleanly across year boundaries', () => {
    expect(shiftPayrollMonth('2027-01', -1)).toBe('2026-12');
    expect(shiftPayrollMonth('2026-12', 1)).toBe('2027-01');
  });
});
