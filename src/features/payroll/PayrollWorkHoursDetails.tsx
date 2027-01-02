import { CalendarDays, ChevronRight, Clock3, List, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { fetchWithCache } from '../../lib/queryCache';
import { supabase } from '../../lib/supabase';
import { useOverlayBackGuard } from '../../lib/useOverlayBackGuard';
import { loadPayrollApprovedWorkHours, type PayrollWorkHourRecord } from '../../services/payroll.service';
import { formatMoney, type PayrollEstimate } from './model';

export type WorkHoursViewMode = 'calendar' | 'list';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'] as const;

const formatHoursCompact = (value: number) => {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
};

const formatDateWithWeekday = (isoDate: string) => {
  const date = new Date(`${isoDate}T12:00:00+08:00`);
  if (Number.isNaN(date.getTime())) return isoDate;
  const weekday = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', weekday: 'short' }).format(date);
  const [, month, day] = isoDate.split('-');
  return `${Number(month)}月${Number(day)}日 ${weekday}`;
};

const formatMonthTitle = (ym: string) => {
  const [year, month] = ym.slice(0, 7).split('-');
  return `${year}年${Number(month)}月`;
};

const buildMonthCalendarCells = (ym: string) => {
  const match = /^(\d{4})-(\d{2})$/.exec(ym.slice(0, 7));
  if (!match) return [];
  const year = Number(match[1]);
  const month = Number(match[2]);
  const firstDay = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  // Monday-first offset: Mon=0 .. Sun=6
  const startOffset = (firstDay.getUTCDay() + 6) % 7;

  const cells: Array<{ date: string | null; dayNumber: number | null }> = [];
  for (let i = 0; i < startOffset; i += 1) {
    cells.push({ date: null, dayNumber: null });
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({
      date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      dayNumber: day,
    });
  }
  return cells;
};

export function PayrollWorkHoursBreakdown({
  estimate,
  kind,
  month: explicitMonth,
  records: externalRecords,
  title,
}: {
  estimate: PayrollEstimate;
  kind: 'part_time' | 'overtime';
  month?: string;
  records?: PayrollWorkHourRecord[];
  title?: string;
}) {
  const monthYm = (explicitMonth || estimate.monthStart || estimate.asOf || '').slice(0, 7);
  const rangeFrom = estimate.monthStart || `${monthYm}-01`;
  const rangeTo = estimate.asOf || estimate.monthEnd || `${monthYm}-31`;

  const [viewMode, setViewMode] = useState<WorkHoursViewMode>('calendar');
  const [fetchedRecords, setFetchedRecords] = useState<PayrollWorkHourRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const hasExternalRecords = externalRecords !== undefined;

  useEffect(() => {
    if (hasExternalRecords) return;
    if (!supabase || typeof supabase.from !== 'function' || !estimate.profileId || !rangeFrom || !rangeTo) {
      setFetchedRecords([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    const cacheKey = `payroll-work-hours:${estimate.profileId}:${rangeFrom}:${rangeTo}`;
    void fetchWithCache(
      cacheKey,
      () => loadPayrollApprovedWorkHours(supabase!, estimate.profileId, rangeFrom, rangeTo),
      { staleTimeMs: 30_000 },
    )
      .then((rows) => {
        if (!cancelled) setFetchedRecords(rows);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : '暂时无法加载工时明细记录。');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [estimate.profileId, hasExternalRecords, rangeFrom, rangeTo]);

  const records = useMemo(
    () => (hasExternalRecords ? externalRecords : fetchedRecords),
    [externalRecords, fetchedRecords, hasExternalRecords],
  );

  const recordsByDate = useMemo(() => {
    const map = new Map<string, { items: PayrollWorkHourRecord[]; totalHours: number }>();
    for (const item of records) {
      const dateKey = item.overtimeDate.slice(0, 10);
      const entry = map.get(dateKey) ?? { items: [], totalHours: 0 };
      entry.items.push(item);
      entry.totalHours = Math.round((entry.totalHours + item.hours) * 100) / 100;
      map.set(dateKey, entry);
    }
    return map;
  }, [records]);

  const sortedRecordedDates = useMemo(
    () => [...recordsByDate.keys()].sort(),
    [recordsByDate],
  );

  useEffect(() => {
    if (sortedRecordedDates.length === 0) {
      setSelectedDate(null);
    } else if (!selectedDate || !recordsByDate.has(selectedDate)) {
      setSelectedDate(sortedRecordedDates[sortedRecordedDates.length - 1]);
    }
  }, [recordsByDate, selectedDate, sortedRecordedDates]);

  const calendarCells = useMemo(() => buildMonthCalendarCells(monthYm), [monthYm]);
  const totalHours = useMemo(
    () => Math.round(records.reduce((sum, item) => sum + item.hours, 0) * 100) / 100,
    [records],
  );
  const selectedDayData = selectedDate ? recordsByDate.get(selectedDate) ?? null : null;

  const heading = title ?? (kind === 'part_time' ? '兼职工时明细' : '延时工作登记记录');
  const emptyHint = kind === 'part_time' ? '本期暂无已审批的兼职工时记录。' : '本期暂无已审批的延时工作登记记录。';
  const fallbackRate = kind === 'part_time'
    ? estimate.partTimeHourlyRate
    : estimate.overtimeHourlyRate ?? 25;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
            <Clock3 aria-hidden="true" className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-slate-900">{heading}</h3>
            {monthYm ? (
              <p className="text-[11px] text-slate-400">
                {formatMonthTitle(monthYm)} · 共 {sortedRecordedDates.length} 天 / {formatHoursCompact(totalHours)} 小时
              </p>
            ) : null}
          </div>
        </div>

        <div aria-label="工时记录展示方式" className="inline-flex shrink-0 rounded-lg bg-slate-100 p-0.5" role="tablist">
          <button
            aria-selected={viewMode === 'calendar'}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold transition ${
              viewMode === 'calendar' ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'
            }`}
            onClick={() => setViewMode('calendar')}
            role="tab"
            type="button"
          >
            <CalendarDays aria-hidden="true" className="h-3 w-3" />
            日历
          </button>
          <button
            aria-selected={viewMode === 'list'}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold transition ${
              viewMode === 'list' ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'
            }`}
            onClick={() => setViewMode('list')}
            role="tab"
            type="button"
          >
            <List aria-hidden="true" className="h-3 w-3" />
            列表
          </button>
        </div>
      </div>

      {loading ? (
        <p className="rounded-xl bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">正在加载工时明细……</p>
      ) : error ? (
        <p className="rounded-xl bg-rose-50 px-3 py-3 text-xs text-rose-700">{error}</p>
      ) : viewMode === 'calendar' ? (
        <div className="space-y-2.5">
          <div aria-label={`${formatMonthTitle(monthYm)}工时日历`} className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-2">
            <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-slate-400">
              {WEEKDAYS.map((day) => <span className="py-0.5" key={day}>{day}</span>)}
            </div>
            <div className="mt-1 grid grid-cols-7 gap-1">
              {calendarCells.map((cell, index) => {
                if (!cell.date || cell.dayNumber === null) {
                  return <div className="h-11 rounded-lg" key={`empty-${index}`} />;
                }
                const dayRecord = recordsByDate.get(cell.date);
                const hasHours = Boolean(dayRecord && dayRecord.totalHours > 0);
                const isSelected = selectedDate === cell.date;
                return (
                  <button
                    aria-label={hasHours ? `${cell.date} ${formatHoursCompact(dayRecord!.totalHours)}小时` : cell.date}
                    aria-pressed={isSelected}
                    className={`flex h-11 flex-col items-center justify-center rounded-lg border px-0.5 text-center transition ${
                      hasHours
                        ? isSelected
                          ? 'border-brand-600 bg-brand-600 text-white shadow-sm'
                          : 'border-brand-200 bg-brand-50 text-brand-900 hover:border-brand-400'
                        : 'border-transparent bg-white/75 text-slate-400'
                    }`}
                    disabled={!hasHours}
                    key={cell.date}
                    onClick={() => hasHours && setSelectedDate(cell.date)}
                    type="button"
                  >
                    <span className={`text-[11px] leading-none tabular-nums ${hasHours ? 'font-bold' : 'font-medium'}`}>
                      {cell.dayNumber}
                    </span>
                    {hasHours ? (
                      <span className={`mt-1 truncate text-[10px] font-extrabold leading-none tabular-nums ${isSelected ? 'text-emerald-100' : 'text-brand-700'}`}>
                        {formatHoursCompact(dayRecord!.totalHours)}h
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          {selectedDayData && selectedDate ? (
            <div className="rounded-xl border border-brand-100 bg-brand-50/40 p-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <b className="text-slate-900">{formatDateWithWeekday(selectedDate)}</b>
                <span className="rounded-full bg-brand-600 px-2 py-0.5 text-[11px] font-bold tabular-nums text-white">
                  共 {formatHoursCompact(selectedDayData.totalHours)} 小时
                </span>
              </div>
              <div className="mt-2 space-y-1.5">
                {selectedDayData.items.map((item) => {
                  const rate = item.approvedHourlyRate ?? fallbackRate;
                  const subtotal = rate != null ? rate * item.hours : null;
                  return (
                    <div className="rounded-lg bg-white px-2.5 py-2 ring-1 ring-slate-200/70" key={item.id}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800">
                          {formatHoursCompact(item.hours)} 小时
                          {item.storeName ? <span className="ml-1.5 text-[11px] font-normal text-slate-500">· {item.storeName}</span> : null}
                        </span>
                        {subtotal != null ? (
                          <b className="shrink-0 tabular-nums text-brand-700">{formatMoney(subtotal)}</b>
                        ) : null}
                      </div>
                      {item.reason ? <p className="mt-1 text-[11px] leading-4 text-slate-600">{item.reason}</p> : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="rounded-xl bg-slate-50 px-3 py-3 text-center text-xs text-slate-500">{emptyHint}</p>
          )}
        </div>
      ) : records.length === 0 ? (
        <p className="rounded-xl bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">{emptyHint}</p>
      ) : (
        <div className="space-y-1.5">
          {records.map((item) => {
            const rate = item.approvedHourlyRate ?? fallbackRate;
            const subtotal = rate != null ? rate * item.hours : null;
            return (
              <article className="rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-xs" key={item.id}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <b className="shrink-0 text-slate-900">{formatDateWithWeekday(item.overtimeDate)}</b>
                    {item.storeName ? (
                      <span className="truncate rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                        {item.storeName}
                      </span>
                    ) : null}
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <b className="text-brand-700">{formatHoursCompact(item.hours)} 小时</b>
                    {subtotal != null ? (
                      <span className="ml-1.5 text-[11px] font-semibold text-slate-500">{formatMoney(subtotal)}</span>
                    ) : null}
                  </div>
                </div>
                {item.reason ? <p className="mt-1 text-[11px] leading-4 text-slate-600">{item.reason}</p> : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function PayrollOvertimeRow({
  detailsTitle = '延时工作登记记录',
  estimate,
  label = '延时工作补贴',
  month,
  note,
  records,
  total,
}: {
  detailsTitle?: string;
  estimate: PayrollEstimate;
  label?: string;
  month?: string;
  note?: string;
  records?: PayrollWorkHourRecord[];
  total: number;
}) {
  const [open, setOpen] = useState(false);
  useOverlayBackGuard(open, () => setOpen(false));

  useEffect(() => {
    setOpen(false);
  }, [estimate.asOf, estimate.profileId]);

  return (
    <>
      <button
        className="flex min-h-12 w-full items-center justify-between gap-3 border-b border-slate-100 py-2.5 text-left text-sm"
        onClick={() => setOpen(true)}
        type="button"
      >
        <span className="min-w-0">
          <b className="text-slate-800">{label}</b>
          <small className="mt-0.5 block text-xs leading-4 text-slate-500">
            {note ? `${note} · 点击查看明细` : '点击查看延时工作记录'}
          </small>
        </span>
        <span className="flex shrink-0 items-center gap-1">
          <b className="tabular-nums text-slate-900">{formatMoney(total)}</b>
          <ChevronRight aria-hidden="true" className="h-4 w-4 text-slate-400" />
        </span>
      </button>

      {open ? (
        <div
          aria-modal="true"
          className="fixed inset-0 z-[80] flex items-end justify-center bg-slate-950/45 p-3 sm:items-center"
          onClick={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
          role="dialog"
        >
          <section className="max-h-[82vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl">
            <header className="mb-3 flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">{detailsTitle}</h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  {estimate.displayName} · 补贴合计 {formatMoney(total)}
                </p>
              </div>
              <button
                aria-label={`关闭${detailsTitle}`}
                className="ui-icon-button"
                onClick={() => setOpen(false)}
                type="button"
              >
                <X className="h-5 w-5" />
              </button>
            </header>

            <PayrollWorkHoursBreakdown
              estimate={estimate}
              kind="overtime"
              month={month}
              records={records}
              title={detailsTitle}
            />

            <button className="ui-button-primary mt-4 w-full" onClick={() => setOpen(false)} type="button">
              关闭
            </button>
          </section>
        </div>
      ) : null}
    </>
  );
}
