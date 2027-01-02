import type { InventoryStatusFilterKey, InventoryStatusFilterOption } from './inventoryStatusFilter';

export function InventoryStatusFilterBar({
  activeStatus,
  onSelectStatus,
  options,
  totalCount,
}: {
  activeStatus: InventoryStatusFilterKey | null;
  onSelectStatus: (next: InventoryStatusFilterKey | null) => void;
  options: InventoryStatusFilterOption[];
  totalCount: number;
}) {
  if (options.length === 0) return null;

  const isAll = activeStatus === null;

  return (
    <div
      aria-label="按盘点状态快捷筛选"
      className="mb-2.5 flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-100 bg-slate-50/80 px-2.5 py-2"
    >
      <button
        aria-pressed={isAll}
        className={`inline-flex min-h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold transition ${
          isAll
            ? 'bg-slate-900 text-white shadow-sm'
            : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100'
        }`}
        onClick={() => onSelectStatus(null)}
        type="button"
      >
        <span>全选</span>
        <span className={`tabular-nums ${isAll ? 'text-slate-300' : 'text-slate-400'}`}>{totalCount}</span>
      </button>

      {options.map((opt) => {
        const active = activeStatus === opt.key;
        const toneClass = opt.severity === 'critical'
          ? active
            ? 'bg-red-600 text-white shadow-sm'
            : 'bg-red-50 text-red-700 ring-1 ring-red-200/90 hover:bg-red-100/70'
          : opt.severity === 'warning'
            ? active
              ? 'bg-amber-600 text-white shadow-sm'
              : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200/90 hover:bg-amber-100/70'
            : active
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200/90 hover:bg-emerald-100/70';

        return (
          <button
            aria-pressed={active}
            className={`inline-flex min-h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold transition ${toneClass}`}
            key={opt.key}
            onClick={() => onSelectStatus(active ? null : opt.key)}
            type="button"
          >
            <span>{opt.label}</span>
            <span className={`tabular-nums ${active ? 'opacity-85' : 'opacity-75'}`}>{opt.count}</span>
          </button>
        );
      })}
    </div>
  );
}
