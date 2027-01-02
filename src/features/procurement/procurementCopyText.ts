import { asProductSnapshot, type TaskItemRow } from '../tasks/taskCalculations';

export type OrderPlatformCode = 'general' | 'mendian_guanjia' | 'taobao_ecommerce' | 'other';

export const ORDER_PLATFORM_LABELS: Record<OrderPlatformCode, string> = {
  general: '常规采购',
  mendian_guanjia: '门店管家',
  other: '其他渠道',
  taobao_ecommerce: '淘宝/电商',
};

const formatDateTime = (value: string | null | undefined) => {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return value ?? '';
  return new Intl.DateTimeFormat('zh-CN', {
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
    minute: '2-digit',
    month: '2-digit',
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
  }).format(date);
};

export interface StaffOrderCopyInput {
  items: Pick<TaskItemRow, 'product_snapshot' | 'quantity' | 'staff_note' | 'status'>[];
  storeName: string;
  submittedAt?: string | null;
  submitterName: string;
}

/**
 * Generates clean WeChat-group-ready order request text for staff announcements.
 */
export const buildStaffOrderCopyText = ({
  items,
  storeName,
  submittedAt,
  submitterName,
}: StaffOrderCopyInput): string => {
  const requested = items.filter((item) => item.status === 'completed');
  const lines: string[] = [
    `【${storeName || '门店'} · 订货申请】`,
    `时间：${formatDateTime(submittedAt)}`,
    `申请人：${submitterName || '门店员工'}`,
    `共 ${requested.length} 项货品：`,
  ];

  requested.forEach((item, index) => {
    const snap = asProductSnapshot(item.product_snapshot);
    const specText = snap.spec ? `（${snap.spec}）` : '';
    const qtyText = item.quantity !== null && item.quantity !== undefined
      ? ` × ${item.quantity}${snap.count_unit || ''}`
      : '';
    const noteText = item.staff_note?.trim() ? ` [${item.staff_note.trim()}]` : '';
    lines.push(`${index + 1}. ${snap.name}${specText}${qtyText}${noteText}`);
  });

  if (requested.length === 0) {
    lines.push('（本次无订货条目）');
  }

  return lines.join('\n');
};

export interface AdminOrderConfirmationCopyInput {
  confirmedItemIds?: Iterable<string>;
  expectedDays?: number | null;
  items: Pick<TaskItemRow, 'id' | 'order_confirmed' | 'product_snapshot' | 'quantity' | 'staff_note' | 'status'>[];
  platform?: OrderPlatformCode | string | null;
  reviewedAt?: string | null;
  storeName: string;
}

/**
 * Generates WeChat-group-ready admin order confirmation text.
 * Confirmed items get a checkmark (✓) right after product name; unconfirmed items get a cross (✗).
 */
export const buildAdminOrderConfirmationCopyText = ({
  confirmedItemIds,
  expectedDays,
  items,
  platform,
  reviewedAt,
  storeName,
}: AdminOrderConfirmationCopyInput): string => {
  const confirmedSet = confirmedItemIds ? new Set(confirmedItemIds) : null;
  const requested = items.filter((item) => item.status === 'completed');

  const isConfirmed = (item: AdminOrderConfirmationCopyInput['items'][number]) => {
    if (confirmedSet) return confirmedSet.has(item.id);
    return item.order_confirmed === true;
  };

  const confirmedCount = requested.filter(isConfirmed).length;
  const unconfirmedCount = requested.length - confirmedCount;
  const platformLabel = platform && platform in ORDER_PLATFORM_LABELS
    ? ORDER_PLATFORM_LABELS[platform as OrderPlatformCode]
    : null;

  const lines: string[] = [
    `【${storeName || '门店'} · 订货确认公示】`,
    `确认时间：${formatDateTime(reviewedAt)}`,
  ];

  if (platformLabel || expectedDays) {
    const channelPart = platformLabel ? `渠道：${platformLabel}` : '';
    const daysPart = expectedDays ? `预计最长${expectedDays}天内到货` : '';
    lines.push([channelPart, daysPart].filter(Boolean).join(' · '));
  }

  lines.push(`已订 ${confirmedCount} 项 ✓ / 未订 ${unconfirmedCount} 项 ✗：`);

  requested.forEach((item, index) => {
    const snap = asProductSnapshot(item.product_snapshot);
    const mark = isConfirmed(item) ? '✓' : '✗';
    const qtyText = item.quantity !== null && item.quantity !== undefined
      ? `（${item.quantity}${snap.count_unit || ''}）`
      : '';
    lines.push(`${index + 1}. ${snap.name} ${mark}${qtyText}`);
  });

  if (requested.length === 0) {
    lines.push('（本次无订货条目）');
  }

  return lines.join('\n');
};

export const copyTextToClipboard = async (text: string): Promise<boolean> => {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea copy (important inside Android WebView)
  }

  try {
    if (typeof document === 'undefined') return false;
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    area.style.top = '0';
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
};
