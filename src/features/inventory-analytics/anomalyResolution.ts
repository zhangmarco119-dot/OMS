/**
 * Neutral staff-facing inventory anomaly resolution options (STRICTLY NO penalty
 * or deduction wording on staff-facing UI!) plus the transparent admin-only
 * performance accountability scoring specification.
 */

export type InventoryAnomalyReasonCode =
  | 'missed_arrival'
  | 'prev_count_error'
  | 'missed_prev_count'
  | 'actual_spoilage'
  | 'store_transfer'
  | 'sales_or_recipe_change'
  | 'other_verified';

export interface StaffAnomalyReasonOption {
  code: InventoryAnomalyReasonCode;
  helperText: string;
  label: string;
  requiresNote: boolean;
}

/**
 * Displayed neutrally to staff when confirming an anomalous inventory count.
 * Never mentions penalties, deductions, or fines.
 */
export const STAFF_ANOMALY_REASON_OPTIONS: readonly StaffAnomalyReasonOption[] = [
  {
    code: 'missed_arrival',
    helperText: '期间有到货未在系统登记；如记得明细建议先补录到货，无法挽回时选此项记录',
    label: '期间到货漏登记',
    requiresNote: false,
  },
  {
    code: 'prev_count_error',
    helperText: '已现场复核确认本次数量准确，属于上次盘点基准填错',
    label: '上次点货数量填错',
    requiresNote: false,
  },
  {
    code: 'missed_prev_count',
    helperText: '前一次漏点或较长时间未盘点导致本周期跨度异常',
    label: '之前漏点/未按时盘点',
    requiresNote: false,
  },
  {
    code: 'actual_spoilage',
    helperText: '实际存在报损、过期、撒漏、试吃或赠送',
    label: '实际报损/过期/撒漏',
    requiresNote: true,
  },
  {
    code: 'store_transfer',
    helperText: '跨门店调拨、借出或借入货品',
    label: '门店调拨/借入借出',
    requiresNote: true,
  },
  {
    code: 'sales_or_recipe_change',
    helperText: '近期销量显著波动、配方调整或新品试用',
    label: '销量波动/配方调整',
    requiresNote: false,
  },
  {
    code: 'other_verified',
    helperText: '已现场重新核对无误，请简短注明实际情况',
    label: '已复盘无误（其他原因）',
    requiresNote: true,
  },
] as const;

const REASON_LABEL_MAP = new Map<string, string>(
  STAFF_ANOMALY_REASON_OPTIONS.map((item) => [item.code, item.label]),
);

export const getAnomalyReasonLabel = (code: string | null | undefined): string => {
  if (!code) return '';
  return REASON_LABEL_MAP.get(code) ?? code;
};

export const isDirtyBaselineReason = (code: string | null | undefined): boolean => (
  code === 'missed_arrival' || code === 'prev_count_error' || code === 'missed_prev_count'
);

export interface PenaltyAlgorithmSection {
  bullets: string[];
  title: string;
}

/**
 * Displayed exclusively inside admin screens (In-Transit Monitoring, Inventory
 * Detail Review, and Payroll Accountability) so admins understand the exact
 * automatic scoring rules, caps, and how deductions map to StoreHub's 15-point
 * discipline weight & A/B/C/D grade thresholds.
 */
export const INVENTORY_PENALTY_ALGORITHM_GUIDE: readonly PenaltyAlgorithmSection[] = [
  {
    title: '一、设计基准（贴合门店现有绩效体系）',
    bullets: [
      '门店月度绩效满分为 100 分 = 任务 60 分 + 考勤 25 分 + 纪律 15 分；A 级 ≥90 分（系数 1.0）、B 级 ≥80 分（系数 0.8）、C 级 ≥70 分（系数 0.5）。',
      '所有库存数据失误均以「0 元罚款 + 扣减纪律绩效分」静默记入 payroll_penalties，员工点货与在途处置页面不展示扣分提示。',
    ],
  },
  {
    title: '二、谁点货谁担责（盘点自身失误）',
    bullets: [
      '触发条件：盘点异常强校验时选择「上次点货数量填错」或「之前漏点/未按时盘点」，自动归属本次盘点提交人。',
      '单次盘点单聚合阶梯扣分（避免逐条累加过重）：1 项异常扣 1.5 分；2~3 项扣 2.5 分；4 项及以上单次封顶扣 4.0 分。',
      '若选择「实际报损」「门店调拨」「销量波动」「已复盘无误」等正常经营原因，系统不自动扣分，仅保留原因供管理员审阅。',
    ],
  },
  {
    title: '三、漏记到货连带责任（当前门店全体在职员工与店长）',
    bullets: [
      '来源 A · 在途超期后主动补录到货（已挽回台账，轻罚警示）：按同批订单聚合，1~2 项每人扣 1.0 分；3~5 项每人扣 1.5 分；6 项及以上每人封顶扣 2.0 分。',
      '来源 B · 在途超期确认漏登且未补录：每人扣 1.5 分。',
      '来源 C · 盘点时暴露「期间到货漏登记」（已导致消耗失真，较重）：按单次盘点聚合，1~2 项每人扣 1.5 分；3~5 项每人扣 2.0 分；6 项及以上每人封顶扣 3.0 分。',
      '扣分范围：当前门店所有在职且未删除的员工及店长（不含管理员账号）。',
    ],
  },
  {
    title: '四、防扣穿保护、去重与脏数据隔离',
    bullets: [
      '月度熔断上限（默认 10.0 分/人/月，后台可调 1~15 分）：单名员工自然月内库存自动化扣分累计达到上限后自动止扣，既足以在严重疏忽时触发 A→B 降档，又不会将 15 分纪律分极端扣穿。',
      '幂等防重：同一盘点单或同一批超期单据按唯一键去重，绝不重复扣分。',
      '管理员兜底权：后台每条自动扣分记录均支持一键「免扣（撤销罚单）」或「手动调整分值」。',
      '算法防污染：凡因「漏登到货 / 上次点错 / 之前漏点」导致本期消耗失真的货品条目，系统自动标记 exclude_from_baseline，后续历史中位数与 AI 标定自动跳过该脏样本。',
    ],
  },
] as const;
