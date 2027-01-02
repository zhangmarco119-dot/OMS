export const shiftPayrollMonth = (month: string, offsetMonths: number) => {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1 + offsetMonths, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
};

export const payrollMonthEndDate = (month: string, currentDate: string) => {
  if (month === currentDate.slice(0, 7)) return currentDate;
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return currentDate;
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  const day = new Date(year, monthNumber, 0).getDate();
  return `${month}-${String(day).padStart(2, '0')}`;
};

/**
 * On or before the 15th of each month, default payroll screens to the previous month;
 * after the 15th (from the 16th onward), default to the current month.
 */
export const defaultPayrollViewMonth = (currentDate: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(currentDate);
  if (!match) return currentDate.slice(0, 7);
  const currentMonth = `${match[1]}-${match[2]}`;
  const dayOfMonth = Number(match[3]);
  return dayOfMonth <= 15 ? shiftPayrollMonth(currentMonth, -1) : currentMonth;
};

export const defaultPayrollViewAsOf = (currentDate: string) => (
  payrollMonthEndDate(defaultPayrollViewMonth(currentDate), currentDate)
);
