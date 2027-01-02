import type { SupabaseClient } from '@supabase/supabase-js';
import { compressArrivalImage, validateArrivalImageFile } from './arrival-images.service';

import type { AdminPayrollSummary, PayrollDeductionItem, PayrollEstimate, PayrollStorePerformance } from '../features/payroll/model';
import { loadStorageImageResource } from '../lib/imageResourceCache';
import { createUuid } from '../lib/uuid';
import type { Database, Json } from '../types/database';

type Client = SupabaseClient<Database>;
type RuleRow = Database['public']['Tables']['payroll_employee_rules']['Row'];
type PerformanceRuleRow = Database['public']['Tables']['payroll_performance_rules']['Row'];
type RevenueRow = Database['public']['Tables']['payroll_store_revenues']['Row'];
type PenaltyRow = Database['public']['Tables']['payroll_penalties']['Row'];
type OvertimeRequestRow = Database['public']['Tables']['payroll_overtime_requests']['Row'];
export type PayrollPenaltyAsset = Database['public']['Tables']['payroll_penalty_assets']['Row'];
export type PayrollPayslipRow = Database['public']['Tables']['payroll_payslips']['Row'];
export type PosSalesIntegration = Database['public']['Tables']['pos_sales_integrations']['Row'];
export type PosSalesSyncJob = Database['public']['Tables']['pos_sales_sync_jobs']['Row'];
export type QmaiStoreCandidate = { address: string; credentialId: string; id: string; name: string; shopCode: string };

const objectAt = (value: Json | null | undefined): Record<string, Json | undefined> => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const numberAt = (value: Json | undefined) => typeof value === 'number' ? value : typeof value === 'string' && value !== '' ? Number(value) : 0;
const nullableNumberAt = (value: Json | undefined) => value == null || value === '' ? null : numberAt(value);
const textAt = (value: Json | undefined, fallback = '') => typeof value === 'string' ? value : fallback;
const nullableTextAt = (value: Json | undefined) => typeof value === 'string' ? value : null;
const boolAt = (value: Json | undefined) => value === true;

const parseDeductionItem = (value: Json): PayrollDeductionItem => {
  const item = objectAt(value);
  const type = textAt(item.type);
  return {
    id: textAt(item.id), date: textAt(item.date), createdAt: nullableTextAt(item.createdAt),
    type: type === 'late' || type === 'tax' ? type : 'penalty', title: textAt(item.title, '扣款'),
    reason: textAt(item.reason), amount: numberAt(item.amount), performanceDeduction: numberAt(item.performanceDeduction),
  };
};

const parseStorePerformance = (value: Json): PayrollStorePerformance => {
  const item = objectAt(value);
  const mode = textAt(item.calculationMode);
  const grade = textAt(item.grade);
  return {
    allocationRatio: numberAt(item.allocationRatio), amount: numberAt(item.amount),
    calculationMode: mode === 'score' || mode === 'grade' ? mode : 'automatic',
    coefficient: nullableNumberAt(item.coefficient), grade: grade === 'A' || grade === 'B' || grade === 'C' ? grade : 'D',
    score: nullableNumberAt(item.score), storeId: textAt(item.storeId), storeName: textAt(item.storeName, '未命名门店'),
  };
};

export interface PayrollVisibilitySettings {
  historyAvailableUntilDay: number;
  historyMonths: number;
  historyOpenNow: boolean;
}

export async function loadPayrollVisibilitySettings(client: Client): Promise<PayrollVisibilitySettings> {
  const { data, error } = await client.rpc('get_payroll_visibility_settings');
  if (error) throw new Error(error.message || '暂时无法加载工资历史查看设置。');
  const row = objectAt(data);
  return {
    historyAvailableUntilDay: numberAt(row.historyAvailableUntilDay),
    historyMonths: numberAt(row.historyMonths),
    historyOpenNow: boolAt(row.historyOpenNow),
  };
}

export async function savePayrollVisibilitySettings(client: Client, settings: Pick<PayrollVisibilitySettings, 'historyAvailableUntilDay' | 'historyMonths'>) {
  const { data, error } = await client.rpc('admin_save_payroll_visibility_settings', {
    p_history_available_until_day: settings.historyAvailableUntilDay,
    p_history_months: settings.historyMonths,
  });
  if (error) throw new Error(error.message || '工资历史查看设置保存失败。');
  return data;
}

export const parsePayrollEstimate = (value: Json): PayrollEstimate => {
  const item = objectAt(value);
  const monthStart = textAt(item.monthStart);
  const dataIssues = Array.isArray(item.dataIssues) ? item.dataIssues.filter((entry): entry is string => typeof entry === 'string').map((issue) => {
    if (issue !== '营业收入待更新' || !/^\d{4}-\d{2}/.test(monthStart)) return issue;
    const [year, month] = monthStart.slice(0, 7).split('-');
    return `${year}年${Number(month)}月营业收入尚未录入，提成暂未计入`;
  }) : [];
  return {
    profileId: textAt(item.profileId), displayName: textAt(item.displayName, '未命名员工'), username: textAt(item.username),
    primaryStoreId: textAt(item.primaryStoreId), asOf: textAt(item.asOf), monthStart, monthEnd: textAt(item.monthEnd),
    employmentType: item.employmentType === 'part_time' ? 'part_time' : 'full_time',
    partTimeHours: numberAt(item.partTimeHours), partTimeHourlyRate: nullableNumberAt(item.partTimeHourlyRate),
    accruedPartTimeWage: numberAt(item.accruedPartTimeWage),
    fullAttendanceDays: numberAt(item.fullAttendanceDays), attendanceDays: numberAt(item.attendanceDays), ruleId: nullableTextAt(item.ruleId),
    fullAttendanceBonusDays: numberAt(item.fullAttendanceBonusDays ?? item.fullAttendanceDays),
    extraAttendanceBonusDays: numberAt(item.extraAttendanceBonusDays ?? item.fullAttendanceDays),
    ruleConfirmed: boolAt(item.ruleConfirmed), monthlyBaseSalary: nullableNumberAt(item.monthlyBaseSalary),
    monthlyHousingAllowance: nullableNumberAt(item.monthlyHousingAllowance), fullPerformanceAmount: nullableNumberAt(item.fullPerformanceAmount),
    commissionRate: nullableNumberAt(item.commissionRate), housingEnabled: boolAt(item.housingEnabled), performanceEnabled: boolAt(item.performanceEnabled),
    performanceOverrideEnabled: boolAt(item.performanceOverrideEnabled), performanceOverrideAmount: numberAt(item.performanceOverrideAmount),
    performanceOverrideScore: nullableNumberAt(item.performanceOverrideScore),
    performanceCalculationMode: item.performanceCalculationMode === 'amount_override' ? 'amount_override' : item.performanceCalculationMode === 'store' ? 'store' : item.performanceCalculationMode === 'override' ? 'override' : 'automatic',
    performanceStores: Array.isArray(item.performanceStores) ? item.performanceStores.map(parseStorePerformance) : [],
    hasMultiplePerformanceStores: boolAt(item.hasMultiplePerformanceStores),
    performanceAmountOverrideEnabled: boolAt(item.performanceAmountOverrideEnabled),
    performanceAmountOverride: nullableNumberAt(item.performanceAmountOverride),
    commissionEnabled: boolAt(item.commissionEnabled), fullAttendanceBonusEnabled: boolAt(item.fullAttendanceBonusEnabled),
    fullAttendanceBonusAmount: numberAt(item.fullAttendanceBonusAmount), fullAttendanceBonusAwarded: boolAt(item.fullAttendanceBonusAwarded),
    accruedFullAttendanceBonus: numberAt(item.accruedFullAttendanceBonus), extraAttendanceDays: numberAt(item.extraAttendanceDays),
    extraAttendanceBonusRate: numberAt(item.extraAttendanceBonusRate), accruedExtraAttendanceBonus: numberAt(item.accruedExtraAttendanceBonus), serviceAwardEnabled: boolAt(item.serviceAwardEnabled),
    serviceAwardAmount: numberAt(item.serviceAwardAmount), accruedServiceAward: numberAt(item.accruedServiceAward),
    extraRewardAmount: numberAt(item.extraRewardAmount), accruedExtraReward: numberAt(item.accruedExtraReward),
    holidayAttendanceDates: Array.isArray(item.holidayAttendanceDates) ? item.holidayAttendanceDates.filter((date): date is string => typeof date === 'string') : [],
    holidaySubsidy: numberAt(item.holidaySubsidy),
    holidaySubsidyAutomatic: numberAt(item.holidaySubsidyAutomatic),
    holidaySubsidyMode: item.holidaySubsidyMode === 'manual' ? 'manual' : 'automatic',
    payrollStandardDays: numberAt(item.payrollStandardDays ?? item.fullAttendanceDays),
    commissionAttendanceDays: numberAt(item.commissionAttendanceDays ?? item.eligibleAttendanceDays ?? item.attendanceDays),
    customItems: Array.isArray(item.customItems) ? item.customItems.map((entry) => { const row = objectAt(entry); return { id: textAt(row.id), name: textAt(row.name), amount: numberAt(row.amount) }; }) : [],
    customItemsTotal: numberAt(item.customItemsTotal),
    regularizationDate: nullableTextAt(item.regularizationDate), eligibleAttendanceDays: numberAt(item.eligibleAttendanceDays),
    regularizationFactor: numberAt(item.regularizationFactor), isProbation: boolAt(item.isProbation), accruedBaseSalary: numberAt(item.accruedBaseSalary),
    accruedHousingAllowance: numberAt(item.accruedHousingAllowance), accruedPerformance: nullableNumberAt(item.accruedPerformance),
    accruedCommission: nullableNumberAt(item.accruedCommission), lateCount: numberAt(item.lateCount), lateMinutes: numberAt(item.lateMinutes),
    overtimeHours: numberAt(item.overtimeHours), overtimeHourlyRate: nullableNumberAt(item.overtimeHourlyRate), accruedOvertime: numberAt(item.accruedOvertime),
    lateFine: numberAt(item.lateFine), otherFine: numberAt(item.otherFine), fineTotal: numberAt(item.fineTotal),
    individualIncomeTax: numberAt(item.individualIncomeTax),
    registeredIndividualIncomeTax: nullableNumberAt(item.registeredIndividualIncomeTax),
    individualIncomeTaxRegistered: boolAt(item.individualIncomeTaxRegistered),
    estimatedIndividualIncomeTax: numberAt(item.estimatedIndividualIncomeTax),
    individualIncomeTaxEstimateMode: item.individualIncomeTaxEstimateMode === 'override' ? 'override' : 'automatic',
    individualIncomeTaxEstimateBasis: item.individualIncomeTaxEstimateBasis === 'year_to_date' ? 'year_to_date' : 'current_month',
    deductionTotal: numberAt(item.deductionTotal) || numberAt(item.fineTotal) + numberAt(item.individualIncomeTax),
    deductionItems: Array.isArray(item.deductionItems) ? item.deductionItems.map(parseDeductionItem) : [],
    taskDueCount: numberAt(item.taskDueCount), taskCompletedCount: numberAt(item.taskCompletedCount), taskScore: nullableNumberAt(item.taskScore),
    attendanceScore: numberAt(item.attendanceScore), disciplineScore: numberAt(item.disciplineScore), performanceScore: nullableNumberAt(item.performanceScore),
    performanceGrade: nullableTextAt(item.performanceGrade), revenueTotal: numberAt(item.revenueTotal),
    revenueEffectiveDate: nullableTextAt(item.revenueEffectiveDate), revenueCarriedForward: boolAt(item.revenueCarriedForward), performanceReady: boolAt(item.performanceReady),
    commissionReady: boolAt(item.commissionReady), dataComplete: boolAt(item.dataComplete), incomeSubtotalKnown: numberAt(item.incomeSubtotalKnown),
    knownEstimatedPayable: numberAt(item.knownEstimatedPayable),
    knownEstimatedNetPayable: item.knownEstimatedNetPayable == null ? numberAt(item.knownEstimatedPayable) : numberAt(item.knownEstimatedNetPayable),
    estimatedPayable: nullableNumberAt(item.estimatedPayable),
    estimatedNetPayable: item.estimatedNetPayable == null ? nullableNumberAt(item.estimatedPayable) : nullableNumberAt(item.estimatedNetPayable),
    attendanceUpdatedAt: nullableTextAt(item.attendanceUpdatedAt), tasksUpdatedAt: nullableTextAt(item.tasksUpdatedAt),
    revenueUpdatedAt: nullableTextAt(item.revenueUpdatedAt), penaltiesUpdatedAt: nullableTextAt(item.penaltiesUpdatedAt),
    overtimeUpdatedAt: nullableTextAt(item.overtimeUpdatedAt),
    departureMonthExcluded: boolAt(item.departureMonthExcluded),
    dataIssues,
  };
};

export async function loadMyPayrollEstimate(client: Client, profileId: string, asOf: string) {
  const { data, error } = await client.rpc('get_payroll_estimate', { p_profile_id: profileId, p_as_of: asOf });
  if (error) throw new Error(error.message || '暂时无法计算预估工资。');
  return parsePayrollEstimate(data);
}

export async function savePayrollCustomItems(client: Client, profileId: string, month: string, items: import('../features/payroll/model').PayrollCustomItem[]) {
  const { error } = await client.rpc('admin_save_payroll_custom_items', { p_profile_id: profileId, p_payroll_month: `${month.slice(0, 7)}-01`, p_items: items as unknown as Json });
  if (error) throw new Error(error.message || '工资条目保存失败。');
}

export interface PayrollPayslipScheduleSettings {
  dayOfMonth: number;
  enabled: boolean;
  frequencyMonths: number;
  lastIssuedMonth: string | null;
  lastRunAt: string | null;
  sendTime: string;
}

const parsePayrollPayslipScheduleSettings = (value: Json): PayrollPayslipScheduleSettings => {
  const row = objectAt(value);
  return {
    dayOfMonth: numberAt(row.dayOfMonth) || 1,
    enabled: boolAt(row.enabled),
    frequencyMonths: numberAt(row.frequencyMonths) || 1,
    lastIssuedMonth: nullableTextAt(row.lastIssuedMonth),
    lastRunAt: nullableTextAt(row.lastRunAt),
    sendTime: textAt(row.sendTime, '09:00').slice(0, 5),
  };
};

export async function loadPayrollPayslipScheduleSettings(client: Client) {
  const { data, error } = await client.rpc('get_payroll_payslip_schedule_settings');
  if (error) throw new Error(error.message || '暂时无法加载工资单自动推送设置。');
  return parsePayrollPayslipScheduleSettings(data);
}

export async function savePayrollPayslipScheduleSettings(client: Client, settings: Pick<PayrollPayslipScheduleSettings, 'dayOfMonth' | 'enabled' | 'frequencyMonths' | 'sendTime'>) {
  const { data, error } = await client.rpc('admin_save_payroll_payslip_schedule_settings', {
    p_day_of_month: settings.dayOfMonth,
    p_enabled: settings.enabled,
    p_frequency_months: settings.frequencyMonths,
    p_send_time: settings.sendTime,
  });
  if (error) throw new Error(error.message || '工资单自动推送设置保存失败。');
  return parsePayrollPayslipScheduleSettings(data);
}

export async function loadPayrollPerformanceOverride(client: Client, profileId: string, month: string) {
  const { data, error } = await client
    .from('payroll_performance_overrides')
    .select('performance_score')
    .eq('profile_id', profileId)
    .eq('payroll_month', `${month.slice(0, 7)}-01`)
    .maybeSingle();
  if (error) throw new Error(error.message || '暂时无法加载该月绩效设置。');
  return data?.performance_score ?? null;
}

export async function savePayrollPerformanceOverride(client: Client, profileId: string, month: string, score: number | null) {
  const { data, error } = await client.rpc('admin_save_payroll_performance_override', {
    p_profile_id: profileId,
    p_payroll_month: `${month.slice(0, 7)}-01`,
    p_performance_score: score,
  });
  if (error) throw new Error(error.message || '本月绩效分设置保存失败。');
  return data;
}

export interface PayrollMonthlyStoreSetting {
  grade: 'A' | 'B' | 'C' | 'D' | null;
  mode: 'automatic' | 'score' | 'grade';
  score: number | null;
  storeId: string;
}

export async function loadPayrollMonthlyPerformance(client: Client, profileId: string, month: string) {
  const payrollMonth = `${month.slice(0, 7)}-01`;
  const [settings, amount, defaultSetting] = await Promise.all([
    client.from('payroll_store_performance_overrides').select('*').eq('profile_id', profileId).eq('payroll_month', payrollMonth),
    client.from('payroll_performance_amount_overrides').select('amount').eq('profile_id', profileId).eq('payroll_month', payrollMonth).maybeSingle(),
    client.from('payroll_default_performance_settings').select('default_grade,effective_from').eq('profile_id', profileId).lte('effective_from', payrollMonth).maybeSingle(),
  ]);
  const error = settings.error ?? amount.error ?? defaultSetting.error;
  if (error) throw new Error(error.message || '暂时无法加载该月分门店绩效设置。');
  return {
    finalAmount: amount.data?.amount ?? null,
    defaultGrade: defaultSetting.data?.default_grade ?? null,
    settings: (settings.data ?? []).map((row): PayrollMonthlyStoreSetting => ({
      grade: row.performance_grade, mode: row.override_mode, score: row.performance_score, storeId: row.store_id,
    })),
  };
}

export async function savePayrollMonthlyPerformance(client: Client, profileId: string, month: string, settings: PayrollMonthlyStoreSetting[], finalAmount: number | null) {
  const { data, error } = await client.rpc('admin_save_payroll_monthly_performance', {
    p_final_amount: finalAmount,
    p_payroll_month: `${month.slice(0, 7)}-01`,
    p_profile_id: profileId,
    p_store_settings: settings as unknown as Json,
  });
  if (error) throw new Error(error.message || '本月分门店绩效设置保存失败。');
  return data;
}

export async function loadPayrollDeductionItems(client: Client, profileId: string, from: string, to: string) {
  const { data, error } = await client.rpc('get_payroll_deduction_items', { p_profile_id: profileId, p_from: from, p_to: to });
  if (error) throw new Error(error.message || '暂时无法加载扣款明细。');
  return Array.isArray(data) ? data.map(parseDeductionItem) : [];
}

export interface PayrollWorkHourRecord {
  approvedHourlyRate: number | null;
  hours: number;
  id: string;
  overtimeDate: string;
  reason: string;
  reviewNote: string | null;
  storeId: string;
  storeName: string | null;
}

export async function loadPayrollApprovedWorkHours(
  client: Client,
  profileId: string,
  from: string,
  to: string,
): Promise<PayrollWorkHourRecord[]> {
  if (!client || typeof client.from !== 'function' || !profileId) return [];
  const [{ data, error }, storesResult] = await Promise.all([
    client
      .from('payroll_overtime_requests')
      .select('id, overtime_date, hours, approved_hourly_rate, reason, review_note, store_id')
      .eq('profile_id', profileId)
      .eq('status', 'approved')
      .gte('overtime_date', from)
      .lte('overtime_date', to)
      .order('overtime_date', { ascending: true })
      .order('created_at', { ascending: true }),
    client.from('stores').select('id, name'),
  ]);
  if (error) throw new Error(error.message || '暂时无法加载工时明细记录。');
  const storeNames = new Map((storesResult.data ?? []).map((row) => [row.id, row.name]));
  return (data ?? []).map((row) => ({
    approvedHourlyRate: row.approved_hourly_rate == null ? null : Number(row.approved_hourly_rate),
    hours: Number(row.hours) || 0,
    id: row.id,
    overtimeDate: row.overtime_date,
    reason: row.reason ?? '',
    reviewNote: row.review_note ?? null,
    storeId: row.store_id,
    storeName: storeNames.get(row.store_id) ?? null,
  }));
}

export interface PayrollPayslip extends Omit<PayrollPayslipRow, 'estimate_snapshot'> {
  estimate: PayrollEstimate;
}

export const parsePayslip = (row: PayrollPayslipRow): PayrollPayslip => ({
  ...row,
  estimate: parsePayrollEstimate(row.estimate_snapshot),
});

export async function loadMyPayrollPayslips(client: Client, profileId: string) {
  const { data, error } = await client.from('payroll_payslips').select('*').eq('profile_id', profileId).order('payroll_month', { ascending: false });
  if (error) throw new Error(error.message || '暂时无法加载工资单。');
  return (data ?? []).map(parsePayslip);
}

export async function loadAdminPayrollPayslips(client: Client, month: string) {
  const { data, error } = await client.from('payroll_payslips').select('*').eq('payroll_month', `${month.slice(0, 7)}-01`).order('issued_at', { ascending: false });
  if (error) throw new Error(error.message || '暂时无法加载工资单发放记录。');
  return (data ?? []).map(parsePayslip);
}

export async function loadPayrollProfiles(client: Client) {
  const { data, error } = await client.from('profiles').select('*').in('role', ['staff','manager']).eq('is_active', true).is('deleted_at', null).order('display_name');
  if (error) throw new Error(error.message || '暂时无法加载员工名单。');
  return data ?? [];
}

export async function confirmPayrollPayslip(client: Client, id: string) {
  const { data, error } = await client.rpc('confirm_my_payroll_payslip', { p_payslip_id: id });
  if (error) throw new Error(error.message || '工资单暂时无法确认。');
  return data;
}

export interface PayrollConfirmationManager {
  displayName: string;
  id: string;
  storeName: string;
  username: string;
}

export async function listPayrollConfirmationManagers(client: Client, payslipId: string): Promise<PayrollConfirmationManager[]> {
  const { data, error } = await client.rpc('list_available_payroll_confirmation_managers', { p_payslip_id: payslipId });
  if (error) throw new Error(error.message || '暂时无法加载可确认工资单的店长。');
  return Array.isArray(data) ? data.flatMap((value) => {
    const row = objectAt(value);
    return typeof row.id === 'string' && typeof row.displayName === 'string' ? [{
      displayName: row.displayName,
      id: row.id,
      storeName: textAt(row.storeName),
      username: textAt(row.username),
    }] : [];
  }) : [];
}

export async function sendPayrollPayslipToManager(client: Client, id: string, managerId: string) {
  const { data, error } = await client.rpc('admin_send_payroll_payslip_to_manager', { p_manager_id: managerId, p_payslip_id: id });
  if (error) throw new Error(error.message || '工资单暂时无法发送给店长。');
  return data;
}

export async function loadDelegatedPayrollPayslip(client: Client, id: string) {
  const { data, error } = await client.from('payroll_payslips').select('*').eq('id', id).eq('confirmation_target', 'manager').maybeSingle();
  if (error) throw new Error(error.message || '暂时无法加载待确认工资单。');
  return data ? parsePayslip(data) : null;
}

export async function confirmDelegatedPayrollPayslip(client: Client, id: string) {
  const { data, error } = await client.rpc('confirm_delegated_payroll_payslip', { p_payslip_id: id });
  if (error) throw new Error(error.message || '工资单暂时无法确认。');
  return data;
}

export interface PayrollPayslipGenerationResult {
  generatedCount: number;
  missingTaxCount: number;
  refreshedCount: number;
  skippedSentCount: number;
  skippedZeroCount: number;
  month: string;
}

export async function generatePayrollPayslips(client: Client, month: string, profileIds?: string[]): Promise<PayrollPayslipGenerationResult> {
  const { data, error } = await client.rpc('admin_generate_payroll_payslips', {
    p_payroll_month: `${month.slice(0, 7)}-01`,
    p_profile_ids: profileIds?.length ? profileIds : null,
  });
  if (error) throw new Error(error.message || '工资单生成失败。');
  const row = objectAt(data);
  return {
    generatedCount: numberAt(row.generatedCount),
    missingTaxCount: numberAt(row.missingTaxCount),
    refreshedCount: numberAt(row.refreshedCount),
    skippedSentCount: numberAt(row.skippedSentCount),
    skippedZeroCount: numberAt(row.skippedZeroCount),
    month: textAt(row.month, month),
  };
}

export interface PayrollPayslipDraftFields {
  customItems?: import('../features/payroll/model').PayrollCustomItem[];
  holidaySubsidy?: number;
  accruedBaseSalary: number;
  accruedHousingAllowance: number;
  accruedPerformance: number;
  accruedFullAttendanceBonus: number;
  accruedExtraAttendanceBonus: number;
  accruedServiceAward: number;
  accruedExtraReward: number;
  accruedCommission: number;
  accruedOvertime: number;
  fineTotal: number;
  individualIncomeTax: number;
  adminNote: string;
}

export async function sendPayrollPayslip(client: Client, id: string) {
  const { data, error } = await client.rpc('admin_send_payroll_payslip', { p_payslip_id: id });
  if (error) throw new Error(error.message || '工资单发送失败。');
  return data;
}

export async function sendPayrollPayslips(client: Client, ids: string[]) {
  const { data, error } = await client.rpc('admin_send_payroll_payslips', { p_payslip_ids: ids });
  if (error) throw new Error(error.message || '工资单批量发送失败。');
  return { processedCount: numberAt(objectAt(data).processedCount) };
}

export async function updatePayrollPayslip(client: Client, id: string, fields: PayrollPayslipDraftFields) {
  const { data, error } = await client.rpc('admin_update_payroll_payslip', { p_payslip_id: id, p_fields: fields as unknown as Json });
  if (error) throw new Error(error.message || '工资单修改失败。');
  return data;
}

export async function withdrawPayrollPayslip(client: Client, id: string) {
  const { data, error } = await client.rpc('admin_withdraw_payroll_payslip', { p_payslip_id: id });
  if (error) throw new Error(error.message || '工资单撤回失败。');
  return data;
}

export async function withdrawPayrollPayslips(client: Client, ids: string[]) {
  const { data, error } = await client.rpc('admin_withdraw_payroll_payslips', { p_payslip_ids: ids });
  if (error) throw new Error(error.message || '工资单批量撤回失败。');
  return { processedCount: numberAt(objectAt(data).processedCount) };
}

export async function loadAdminPayrollEstimates(client: Client, options: { asOf: string; storeId?: string; search?: string }): Promise<AdminPayrollSummary> {
  const { data, error } = await client.rpc('admin_payroll_estimates', { p_as_of: options.asOf, p_store_id: options.storeId || null, p_search: options.search?.trim() ?? '' });
  if (error) throw new Error(error.message || '暂时无法加载实时工资列表。');
  const root = objectAt(data);
  const items = Array.isArray(root.items) ? root.items.map((item) => parsePayrollEstimate(item)) : [];
  return {
    items,
    employeeCount: numberAt(root.employeeCount), completeCount: numberAt(root.completeCount), incompleteCount: numberAt(root.incompleteCount),
    knownEstimatedTotal: items.reduce((sum, item) => sum + (item.knownEstimatedNetPayable ?? item.knownEstimatedPayable), 0),
    completeEstimatedTotal: items.reduce((sum, item) => sum + (item.estimatedNetPayable ?? 0), 0),
  };
}

export async function loadPayrollIndividualTaxOverride(client: Client, profileId: string, payrollMonth: string) {
  const { data, error } = await client.rpc('admin_get_payroll_individual_tax_override', {
    p_payroll_month: `${payrollMonth.slice(0, 7)}-01`,
    p_profile_id: profileId,
  });
  if (error) throw new Error(error.message || '预计个税设置加载失败。');
  return data == null ? null : Number(data);
}

export async function savePayrollIndividualTaxOverride(client: Client, profileId: string, payrollMonth: string, amount: number | null) {
  const { data, error } = await client.rpc('admin_save_payroll_individual_tax_override', {
    p_amount: amount,
    p_payroll_month: `${payrollMonth.slice(0, 7)}-01`,
    p_profile_id: profileId,
  });
  if (error) throw new Error(error.message || '预计个税设置保存失败。');
  return data;
}

export interface PayrollIndividualTaxBatchResult {
  month: string;
  reconfirmationCount: number;
  savedCount: number;
  syncedPayslipCount: number;
}

export async function savePayrollIndividualTaxes(
  client: Client,
  payrollMonth: string,
  entries: Array<{ amount: number; profileId: string }>,
): Promise<PayrollIndividualTaxBatchResult> {
  const { data, error } = await client.rpc('admin_save_payroll_individual_taxes', {
    p_entries: entries as unknown as Json,
    p_payroll_month: `${payrollMonth.slice(0, 7)}-01`,
  });
  if (error) throw new Error(error.message || '个税登记保存失败。');
  const row = objectAt(data);
  return {
    month: textAt(row.month, payrollMonth),
    reconfirmationCount: numberAt(row.reconfirmationCount),
    savedCount: numberAt(row.savedCount),
    syncedPayslipCount: numberAt(row.syncedPayslipCount),
  };
}

export async function loadPayrollAdminSetup(client: Client, monthStart: string) {
  const [profiles, penaltyPublishers, rules, commissionStores, performanceStores, departureMonths, attendanceAllocationRules, profileStoreAccess, assignmentPeriods, performanceRules, revenues, revenueInputs, penalties, penaltyAssets, overtimeRates, overtimeRequests] = await Promise.all([
    client.from('profiles').select('*').in('role', ['staff', 'manager']).is('deleted_at', null).order('display_name'),
    client.from('profiles').select('id, display_name, role').in('role', ['admin', 'manager']).is('deleted_at', null).order('display_name'),
    client.from('payroll_employee_rules').select('*').order('effective_from', { ascending: false }),
    client.from('payroll_employee_commission_stores').select('*'),
    client.from('payroll_employee_performance_stores').select('*'),
    client.from('payroll_employee_departure_months').select('*').order('payroll_month'),
    client.from('payroll_attendance_allocation_rules').select('*'),
    client.from('profile_store_access').select('*'),
    client.from('profile_store_assignment_periods').select('*'),
    client.from('payroll_performance_rules').select('*').order('effective_from', { ascending: false }),
    client.from('payroll_store_revenues').select('*').gte('revenue_date', monthStart).order('revenue_date', { ascending: false }),
    client.from('payroll_store_revenue_inputs').select('*').gte('as_of_date', monthStart).order('as_of_date', { ascending: false }),
    client.from('payroll_penalties').select('*').gte('event_date', monthStart).order('event_date', { ascending: false }),
    client.from('payroll_penalty_assets').select('*').order('created_at', { ascending: true }),
    client.from('payroll_overtime_rates').select('*').order('effective_from', { ascending: false }),
    client.from('payroll_overtime_requests').select('*').gte('overtime_date', monthStart).order('created_at', { ascending: false }),
  ]);
  const error = profiles.error ?? penaltyPublishers.error ?? rules.error ?? commissionStores.error ?? performanceStores.error ?? departureMonths.error ?? attendanceAllocationRules.error ?? profileStoreAccess.error ?? assignmentPeriods.error ?? performanceRules.error ?? revenues.error ?? revenueInputs.error ?? penalties.error ?? penaltyAssets.error ?? overtimeRates.error ?? overtimeRequests.error;
  if (error) throw new Error(error.message || '暂时无法加载工资设置。');
  return { profiles: profiles.data ?? [], penaltyPublishers: penaltyPublishers.data ?? [], rules: rules.data ?? [], commissionStores: commissionStores.data ?? [], performanceStores: performanceStores.data ?? [], departureMonths: departureMonths.data ?? [], attendanceAllocationRules: attendanceAllocationRules.data ?? [], profileStoreAccess: profileStoreAccess.data ?? [], assignmentPeriods: assignmentPeriods.data ?? [], performanceRules: performanceRules.data ?? [], revenues: revenues.data ?? [], revenueInputs: revenueInputs.data ?? [], penalties: penalties.data ?? [], penaltyAssets: penaltyAssets.data ?? [], overtimeRates: overtimeRates.data ?? [], overtimeRequests: overtimeRequests.data ?? [] };
}

export async function savePayrollEmployeeRule(client: Client, profileId: string, fields: Record<string, Json | undefined>, storeIds: string[], performanceStores: { allocationRatio: number; storeId: string }[]) {
  const { data, error } = await client.rpc('admin_save_payroll_employee_rule_v2', { p_profile_id: profileId, p_fields: fields as Json, p_commission_store_ids: storeIds, p_performance_stores: performanceStores as unknown as Json });
  if (error) throw new Error(error.message || '工资参数保存失败。');
  return data;
}

export async function savePayrollAttendanceAllocationRule(client: Client, input: {
  effectiveFrom: string;
  effectiveTo?: string | null;
  enabled: boolean;
  profileId: string;
  punchScope: 'any' | 'on_duty' | 'off_duty';
  sourceStoreId: string;
  targetRatio: number;
  targetStoreId: string;
}) {
  const { data, error } = await client.rpc('admin_save_payroll_attendance_allocation_rule', {
    p_effective_from: input.effectiveFrom,
    p_effective_to: input.effectiveTo || null,
    p_is_enabled: input.enabled,
    p_profile_id: input.profileId,
    p_punch_scope: input.punchScope,
    p_source_store_id: input.sourceStoreId,
    p_target_ratio: input.targetRatio,
    p_target_store_id: input.targetStoreId,
  });
  if (error) throw new Error(error.message || '跨店工时与薪资分配规则保存失败。');
  return data;
}

export async function savePayrollPerformanceRule(client: Client, fields: Record<string, Json | undefined>) {
  const { data, error } = await client.rpc('admin_save_payroll_performance_rule', { p_fields: fields as Json });
  if (error) throw new Error(error.message || '绩效规则保存失败。');
  return data;
}

export async function savePayrollRevenue(client: Client, input: Pick<RevenueRow, 'store_id' | 'revenue_date' | 'confirmed_amount' | 'note' | 'updated_by'>) {
  const { error } = await client.from('payroll_store_revenues').upsert({
    ...input,
    source: 'manual',
    source_reference_id: null,
    source_updated_at: new Date().toISOString(),
  }, { onConflict: 'store_id,revenue_date' });
  if (error) throw new Error(error.message || '营业收入保存失败。');
}

export async function savePayrollRevenueInput(client: Client, input: {
  asOfDate: string;
  mode: 'pos_sync' | 'manual';
  manualCumulativeAmount?: number | null;
  note?: string;
  storeId: string;
}) {
  const { data, error } = await client.rpc('save_payroll_store_revenue_input', {
    p_as_of_date: input.asOfDate,
    p_input_mode: input.mode,
    p_manual_cumulative_amount: input.mode === 'manual' ? input.manualCumulativeAmount ?? null : null,
    p_note: input.note?.trim() ?? '',
    p_store_id: input.storeId,
  });
  if (error) throw new Error(error.message || '营业收入来源保存失败。');
  return data;
}

export async function loadPosSalesSetup(client: Client) {
  const [integrations, jobs] = await Promise.all([
    client.from('pos_sales_integrations').select('*').order('display_name'),
    client.from('pos_sales_sync_jobs').select('*').order('created_at', { ascending: false }).limit(20),
  ]);
  const error = integrations.error ?? jobs.error;
  if (error) throw new Error(error.message || '暂时无法加载收银系统同步状态。');
  return { integrations: integrations.data ?? [], jobs: jobs.data ?? [] };
}

export async function configurePosSalesIntegration(client: Client, input: {
  enabled: boolean;
  endHour: number;
  id: string;
  intervalMinutes: number;
  startHour: number;
}) {
  const { data, error } = await client.rpc('configure_pos_sales_integration', {
    p_enabled: input.enabled,
    p_end_hour: input.endHour,
    p_integration_id: input.id,
    p_interval_minutes: input.intervalMinutes,
    p_start_hour: input.startHour,
  });
  if (error) throw new Error(error.message || '收银系统同步设置保存失败。');
  return data;
}

export async function invokePospalSalesSync(client: Client, integrationId: string, date: string) {
  const { data, error } = await client.functions.invoke('pospal-sales', {
    body: { action: 'manual-sync', integrationId, date },
  });
  if (error) throw new Error(error.message || '银豹营业收入同步失败。');
  const result = data as { error?: string; results?: Array<{ apiCallCount?: number; revenueAmount?: number; status: string; ticketCount?: number }> } | null;
  if (result?.error) throw new Error(result.error);
  const first = result?.results?.[0];
  if (!first || first.status !== 'succeeded') throw new Error('银豹营业收入同步未返回成功结果。');
  return first;
}

export async function invokePospalMonthlySalesSync(client: Client, integrationId: string, endDate: string) {
  const { data, error } = await client.functions.invoke('pospal-sales', {
    body: { action: 'manual-sync-month', integrationId, endDate },
  });
  if (error) throw new Error(error.message || '银豹本月累计营业收入同步失败。');
  const result = data as { error?: string; results?: Array<{ apiCallCount?: number; revenueAmount?: number; status: string; syncDate?: string; syncEndDate?: string; ticketCount?: number }> } | null;
  if (result?.error) throw new Error(result.error);
  const first = result?.results?.[0];
  if (!first || first.status !== 'succeeded') throw new Error('银豹本月累计营业收入同步未返回成功结果。');
  return first;
}

export async function listQmaiStoreCandidates(client: Client): Promise<QmaiStoreCandidate[]> {
  const { data, error } = await client.functions.invoke('qmai-sales', { body: { action: 'list-stores' } });
  if (error) throw error;
  if (data?.error) throw new Error(String(data.error));
  const stores: unknown[] = Array.isArray(data?.stores) ? data.stores as unknown[] : [];
  return stores.flatMap((value): QmaiStoreCandidate[] => {
    if (!value || typeof value !== 'object') return [];
    const item = value as Record<string, unknown>;
    const shopCode = typeof item.shopCode === 'string' ? item.shopCode : '';
    const name = typeof item.name === 'string' ? item.name : '';
    const credentialId = typeof item.credentialId === 'string' ? item.credentialId : '';
    return shopCode && name && credentialId ? [{ address: typeof item.address === 'string' ? item.address : '', credentialId, id: typeof item.id === 'string' ? item.id : '', name, shopCode }] : [];
  });
}

export async function bindQmaiSalesIntegration(client: Client, input: { credentialId: string; shopCode: string; shopId: string; shopName: string; storeId: string }) {
  const { data, error } = await client.rpc('bind_qmai_sales_integration', {
    p_credential_id: input.credentialId,
    p_shop_code: input.shopCode,
    p_shop_id: input.shopId,
    p_shop_name: input.shopName,
    p_store_id: input.storeId,
  });
  if (error) throw error;
  return data;
}

export async function configureQmaiSalesIntegration(client: Client, input: { enabled: boolean; endHour: number; id: string; intervalMinutes: number; startHour: number }) {
  const { data, error } = await client.rpc('configure_qmai_sales_integration', {
    p_enabled: input.enabled, p_end_hour: input.endHour, p_integration_id: input.id,
    p_interval_minutes: input.intervalMinutes, p_start_hour: input.startHour,
  });
  if (error) throw error;
  return data;
}

export async function invokeQmaiSalesSync(client: Client, integrationId: string, date: string) {
  const { data, error } = await client.functions.invoke('qmai-sales', { body: { action: 'manual-sync', integrationId, date } });
  if (error) throw error;
  if (data?.error) throw new Error(String(data.error));
  return (Array.isArray(data?.results) ? data.results[0] : data) as Record<string, unknown>;
}

export async function invokeQmaiMonthlySalesSync(client: Client, integrationId: string, endDate: string) {
  const { data, error } = await client.functions.invoke('qmai-sales', { body: { action: 'manual-sync-month', integrationId, endDate } });
  if (error) throw error;
  if (data?.error) throw new Error(String(data.error));
  return (Array.isArray(data?.results) ? data.results[0] : data) as Record<string, unknown>;
}

export async function addPayrollPenalty(client: Client, input: { profileId: string; eventDate: string; reason: string; amount: number; eventLevel: PenaltyRow['event_level']; performanceDeduction: number }) {
  const { data, error } = await client.rpc('admin_create_payroll_penalty', { p_fields: input });
  if (error) throw new Error(error.message || '罚款记录保存失败。');
  return data as unknown as PenaltyRow;
}

export async function revokePayrollPenalty(client: Client, id: string, reason: string) {
  const { error } = await client.from('payroll_penalties').update({ status: 'revoked', revoke_reason: reason }).eq('id', id);
  if (error) throw new Error(error.message || '撤销罚款失败。');
}

const evidenceBucket = 'payroll-evidence';
const allowedEvidenceTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

export async function uploadPayrollEvidence(client: Client, input: { file: File; ownerId: string; entityId: string }) {
  validateArrivalImageFile(input.file);
  const processed = input.file.size > 10 * 1024 * 1024 ? await compressArrivalImage(input.file) : null;
  const blob = processed?.blob ?? input.file;
  const type = processed?.mimeType ?? input.file.type;
  if (!allowedEvidenceTypes.has(type) || blob.size > 10 * 1024 * 1024) throw new Error('图片处理失败，请重新选择。');
  const extension = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
  const objectPath = `${input.ownerId}/penalty/${input.entityId}/${createUuid()}.${extension}`;
  const uploaded = await client.storage.from(evidenceBucket).upload(objectPath, blob, { contentType: type, upsert: false });
  if (uploaded.error) throw new Error(uploaded.error.message);
  const mimeType = type as 'image/jpeg' | 'image/png' | 'image/webp';
  const metadata = await client.from('payroll_penalty_assets').insert({ penalty_id: input.entityId, bucket: evidenceBucket, object_path: objectPath, file_name: input.file.name || `evidence.${extension}`, mime_type: mimeType, size_bytes: blob.size, uploaded_by: input.ownerId });
  if (metadata.error) { await client.storage.from(evidenceBucket).remove([objectPath]); throw new Error(metadata.error.message); }
}

export async function loadPayrollPenaltyAssets(client: Client, penaltyIds: string[]) {
  if (!penaltyIds.length) return [];
  const { data, error } = await client.from('payroll_penalty_assets').select('*').in('penalty_id', penaltyIds).order('created_at', { ascending: true });
  if (error) throw new Error(error.message || '暂时无法加载罚单图片。');
  return data ?? [];
}

export async function loadPayrollPenaltyAssetUrl(client: Client, asset: PayrollPenaltyAsset) {
  return loadStorageImageResource(client, asset.bucket, asset.object_path, {
    scope: 'session',
    version: asset.created_at,
  });
}

export async function managerCreatePayrollPenalty(client: Client, input: { profileId: string; eventDate: string; reason: string; amount: number; eventLevel: PenaltyRow['event_level']; performanceDeduction: number }) {
  const rpc = client.rpc.bind(client) as unknown as (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
  const { data, error } = await rpc('manager_create_payroll_penalty', { p_fields: input });
  if (error) throw new Error(error.message || '罚单保存失败。');
  return data as unknown as PenaltyRow;
}

export async function loadManagerStoreStaff(client: Client, storeIds: string[]) {
  if (!storeIds.length) return [];
  const { data, error } = await client
    .from('profiles')
    .select('id, display_name, store_id, is_active')
    .in('store_id', storeIds)
    .eq('role', 'staff')
    .eq('is_active', true)
    .is('deleted_at', null)
    .order('display_name', { ascending: true });
  if (error) throw new Error(error.message || '无法加载本店员工。');
  return data ?? [];
}

export async function loadMyOvertimeRequests(client: Client, profileId: string) {
  const { data, error } = await client.from('payroll_overtime_requests').select('*').eq('profile_id', profileId).order('overtime_date', { ascending: false });
  if (error) throw new Error(error.message || '暂时无法加载工时申请。');
  return data ?? [];
}

export async function loadManagerOvertimeRequests(client: Client, storeIds: string[]) {
  if (!storeIds.length) return [];
  const { data, error } = await client.from('payroll_overtime_requests').select('*').in('store_id', storeIds).order('created_at', { ascending: false });
  if (error) throw new Error(error.message || '暂时无法加载工时审批。');
  return data ?? [];
}

export async function loadAllOvertimeRequests(client: Client) {
  const { data, error } = await client.from('payroll_overtime_requests').select('*').order('created_at', { ascending: false });
  if (error) throw new Error(error.message || '暂时无法加载工时审批。');
  return data ?? [];
}

export async function loadOvertimeProfiles(client: Client, profileIds: string[]) {
  if (!profileIds.length) return [];
  const { data, error } = await client.from('profiles').select('*').in('id', Array.from(new Set(profileIds)));
  if (error) throw new Error(error.message || '暂时无法加载工时申请人信息。');
  return data ?? [];
}

export async function submitOvertimeRequest(client: Client, input: { storeId: string; overtimeDate: string; hours: number; reason?: string }) {
  const { data, error } = await client.rpc('submit_payroll_overtime_request', { p_store_id: input.storeId, p_overtime_date: input.overtimeDate, p_hours: input.hours, p_reason: input.reason });
  if (error) throw new Error(error.message || '工时申请提交失败。');
  return data as unknown as OvertimeRequestRow;
}

export async function updateOvertimeRequest(client: Client, id: string, input: { storeId: string; overtimeDate: string; hours: number; reason?: string }) {
  const { data, error } = await client.rpc('update_payroll_overtime_request', { p_request_id: id, p_store_id: input.storeId, p_overtime_date: input.overtimeDate, p_hours: input.hours, p_reason: input.reason });
  if (error) throw new Error(error.message || '工时申请修改失败。');
  return data as unknown as OvertimeRequestRow;
}

export async function reviewOvertimeRequest(client: Client, id: string, action: 'approved' | 'rejected', note: string) {
  const { data, error } = await client.rpc('review_payroll_overtime_request', { p_request_id: id, p_action: action, p_note: note });
  if (error) throw new Error(error.message || '工时审批提交失败。');
  return data as unknown as OvertimeRequestRow;
}

export async function adminRecordOvertime(client: Client, input: { profileId: string; storeId: string; overtimeDate: string; hours: number; reason?: string }) {
  const { data, error } = await client.rpc('admin_record_payroll_overtime', {
    p_profile_id: input.profileId,
    p_store_id: input.storeId,
    p_overtime_date: input.overtimeDate,
    p_hours: input.hours,
    p_reason: input.reason?.trim() ?? '',
  });
  if (error) throw new Error(error.message || '管理员自主延时工作时长登记失败。');
  return data as unknown as OvertimeRequestRow;
}

export async function saveOvertimeRate(client: Client, input: { hourlyRate: number; effectiveFrom: string; changeReason: string }) {
  const { error } = await client.rpc('admin_save_payroll_overtime_rate', { p_hourly_rate: input.hourlyRate, p_effective_from: input.effectiveFrom, p_change_reason: input.changeReason });
  if (error) throw new Error(error.message || '计薪时薪保存失败。');
}

export type PayrollEmployeeRule = RuleRow;
export type PayrollAttendanceAllocationRule = Database['public']['Tables']['payroll_attendance_allocation_rules']['Row'];
export type PayrollPerformanceRule = PerformanceRuleRow;
export type PayrollRevenue = RevenueRow;
export type PayrollPenalty = PenaltyRow;
