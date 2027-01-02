import { AlertTriangle, CalendarDays, CircleDollarSign, ClipboardCheck, Clock3, Database } from 'lucide-react';

import { SectionCard, SectionHeader } from '../../components/ui/Surface';
import { StatusBadge } from '../../components/ui/Feedback';
import { formatMoney, type PayrollEstimate } from './model';
import { PayrollDeductionRow } from './PayrollDeductionDetails';
import { PayrollOvertimeRow, PayrollWorkHoursBreakdown } from './PayrollWorkHoursDetails';

const updated = (value: string | null) => value ? new Date(value).toLocaleString('zh-CN') : '尚无数据';

function AmountRow({ label, note, value }: { label: string; note?: string; value: number | null }) {
  return <div className="flex items-start justify-between gap-3 border-b border-slate-100 py-2.5 last:border-0"><div><b className="text-sm text-slate-800">{label}</b>{note ? <p className="mt-0.5 text-xs leading-4 text-slate-500">{note}</p> : null}</div><span className="shrink-0 text-sm font-bold tabular-nums text-slate-900">{formatMoney(value)}</span></div>;
}

export function PayrollEstimateView({ estimate, mode = 'estimate', onResolveIssue, showAwardRules = true }: { estimate: PayrollEstimate; mode?: 'estimate' | 'payslip'; onResolveIssue?: (issue: string) => void; showAwardRules?: boolean }) {
  if (estimate.employmentType === 'part_time') {
    return <PartTimePayrollEstimateView estimate={estimate} mode={mode} showAwardRules={showAwardRules} />;
  }
  const payable = mode === 'payslip'
    ? estimate.dataComplete ? estimate.estimatedPayable : estimate.knownEstimatedPayable
    : estimate.dataComplete ? estimate.estimatedNetPayable ?? estimate.estimatedPayable : estimate.knownEstimatedNetPayable ?? estimate.knownEstimatedPayable;
  const performanceStores = estimate.performanceStores ?? [];
  const fullAwardDays = estimate.fullAttendanceBonusDays ?? estimate.fullAttendanceDays;
  const extraAwardDays = estimate.extraAttendanceBonusDays ?? estimate.fullAttendanceDays;
  const approvedHourlyAmount = estimate.overtimeHours > 0 ? estimate.accruedOvertime / estimate.overtimeHours : 25;
  const overtimeNote = Math.abs(approvedHourlyAmount - 25) < 0.005
    ? `${estimate.overtimeHours} 小时 · 补贴标准 ${formatMoney(25)}/小时`
    : `${estimate.overtimeHours} 小时 · 按该月审批记录计薪`;
  const storeGradeNote = performanceStores.map((item) => `${item.storeName} ${item.grade} 级`).join(' · ');
  const performanceNote = estimate.hasMultiplePerformanceStores && storeGradeNote
    ? storeGradeNote
    : estimate.performanceReady
    ? `当前 ${estimate.performanceGrade ?? '-'} 级，${estimate.performanceScore ?? '-'} 分`
    : '任务数据或满绩效金额待完善';
  const regularizationNote = estimate.regularizationDate?.slice(0, 7) === estimate.monthStart.slice(0, 7)
    ? estimate.regularizationFactor < 1
      ? ` · 转正日 ${estimate.regularizationDate}，仅按转正后 ${estimate.eligibleAttendanceDays} 个出勤日折算`
      : ` · 本月 ${estimate.regularizationDate} 转正`
    : '';
  return <>
    <SectionCard className="border-brand-100 bg-gradient-to-br from-brand-700 to-emerald-800 text-white">
      <div className="flex items-start justify-between gap-3"><div><p className="text-sm font-bold text-white">{estimate.displayName}</p><p className="mt-1 text-xs font-semibold text-emerald-100">{mode === 'payslip' ? `截至 ${estimate.asOf} 的工资单金额` : `截至 ${estimate.asOf} 的预估工资`}</p><p className="mt-2 text-3xl font-bold tabular-nums">{formatMoney(payable)}</p></div><StatusBadge tone={estimate.dataComplete ? 'success' : 'warning'}>{estimate.dataComplete ? '数据完整' : '部分待更新'}</StatusBadge></div>
      <p className="mt-3 text-xs leading-5 text-emerald-100">{mode === 'payslip' ? '以下内容为管理员发放时保存的工资快照，后续实时数据变化不会修改本工资单。' : '仅累计本月 1 日至所选日期的已产生金额，不预测月末工资；最终工资以管理员月末确认为准。'}</p>
    </SectionCard>

    {estimate.dataIssues.length ? <SectionCard className="border-amber-200 bg-amber-50 p-3.5"><div className="flex gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" /><div className="min-w-0 flex-1"><b className="text-sm text-amber-900">仍有数据待完善</b><div className="mt-2 space-y-1.5">{estimate.dataIssues.map((issue) => onResolveIssue ? <button className="flex min-h-10 w-full items-center justify-between rounded-lg border border-amber-200 bg-white px-3 text-left text-xs font-semibold text-amber-900" key={issue} onClick={() => onResolveIssue(issue)} type="button"><span>{issue}</span><span className="ml-2 shrink-0 text-brand-700">去更新</span></button> : <p className="text-xs leading-5 text-amber-800" key={issue}>• {issue}</p>)}</div></div></div></SectionCard> : null}

    {estimate.departureMonthExcluded ? <SectionCard className="border-amber-200 bg-amber-50 p-3.5"><b className="text-sm text-amber-950">本月为离职月</b><p className="mt-1 text-xs leading-5 text-amber-900">本月不核算绩效、提成和房补，其余工资项目继续按实际数据计算。</p></SectionCard> : null}

    <SectionCard><SectionHeader icon={CalendarDays} title={showAwardRules ? '出勤与计薪口径' : '出勤情况'} /><div className={`mt-3 grid ${showAwardRules ? 'grid-cols-3' : 'grid-cols-2'} gap-2 text-center`}><Metric label="累计出勤" value={`${estimate.attendanceDays} 天`} />{showAwardRules ? <Metric label="月计薪标准" value={`${estimate.fullAttendanceDays} 天`} /> : null}<Metric label="迟到" value={`${estimate.lateCount} 次`} /></div>{showAwardRules ? <p className="mt-3 text-xs leading-5 text-slate-500">{estimate.fullAttendanceBonusEnabled ? `全勤奖门槛 ${fullAwardDays} 天 · ` : ''}超勤奖门槛 {extraAwardDays} 天，超出部分按天计奖。奖励门槛不改变基本工资折算标准。</p> : null}</SectionCard>

    <SectionCard><SectionHeader icon={CircleDollarSign} title="工资明细" description="每项金额均按截至当前日期的实际数据计算。" /><div className="mt-2">
      <AmountRow label="累计基本工资" note={showAwardRules ? `${formatMoney(estimate.monthlyBaseSalary)}（含社保补贴） ÷ ${estimate.fullAttendanceDays} × ${Math.min(estimate.attendanceDays, estimate.fullAttendanceDays)} 天` : undefined} value={estimate.accruedBaseSalary} />
      <AmountRow label="累计房补" note={!showAwardRules ? undefined : estimate.departureMonthExcluded ? '离职月不核算房补' : estimate.housingEnabled ? `按 ${estimate.attendanceDays} 个出勤日折算` : '该员工未启用房补'} value={estimate.accruedHousingAllowance} />
      <AmountRow label="累计绩效" note={!showAwardRules ? undefined : estimate.departureMonthExcluded ? '离职月不核算绩效' : `${performanceNote}${regularizationNote}`} value={estimate.accruedPerformance} />
      {estimate.fullAttendanceBonusEnabled ? <AmountRow label="全勤奖" note={showAwardRules ? estimate.fullAttendanceBonusAwarded ? `本月累计出勤已达到奖励标准 ${fullAwardDays} 天` : `累计出勤达到 ${fullAwardDays} 天后产生 ${formatMoney(estimate.fullAttendanceBonusAmount)}` : undefined} value={estimate.accruedFullAttendanceBonus} /> : null}
      {estimate.accruedExtraAttendanceBonus > 0 ? <AmountRow label="超勤奖" note={showAwardRules ? `超过超勤奖标准 ${extraAwardDays} 天后的出勤 ${estimate.extraAttendanceDays} 天 · 每多 1 天 ${formatMoney(estimate.extraAttendanceBonusRate)}` : undefined} value={estimate.accruedExtraAttendanceBonus} /> : null}
      {estimate.serviceAwardEnabled ? <AmountRow label="工龄奖" note={showAwardRules ? `${formatMoney(estimate.serviceAwardAmount)} ÷ ${estimate.fullAttendanceDays} × ${Math.min(estimate.attendanceDays, estimate.fullAttendanceDays)} 天` : undefined} value={estimate.accruedServiceAward} /> : null}
      {estimate.accruedExtraReward > 0 ? <AmountRow label="额外奖励" note="本月增加的额外奖励" value={estimate.accruedExtraReward} /> : null}
      {estimate.holidayAttendanceDates?.length || (estimate.holidaySubsidy ?? 0)>0 ? <AmountRow label="节假日补贴" note={showAwardRules ? `${estimate.holidaySubsidyMode === 'manual' ? '管理员手动调整 · ' : ''}2200 ÷ ${estimate.payrollStandardDays ?? estimate.fullAttendanceDays} × ${estimate.holidayAttendanceDates?.length ?? 0} 天（${estimate.holidayAttendanceDates?.join('、') ?? ''}）` : undefined} value={estimate.holidaySubsidy ?? 0} /> : null}
      <AmountRow label="累计提成" note={!showAwardRules ? undefined : estimate.departureMonthExcluded ? '离职月不核算提成' : estimate.commissionEnabled ? `本月累计提成基数 ${formatMoney(estimate.revenueTotal)} × ${((estimate.commissionRate ?? 0) * 100).toFixed(2)}% × ${estimate.commissionAttendanceDays ?? estimate.eligibleAttendanceDays} ÷ ${estimate.payrollStandardDays ?? estimate.fullAttendanceDays}${regularizationNote}` : '该员工未启用营业收入提成'} value={estimate.accruedCommission} />
      {(estimate.customItems ?? []).map((item) => <AmountRow key={item.id} label={item.name} value={item.amount} />)}
      <PayrollOvertimeRow estimate={estimate} label="延时工作补贴" note={showAwardRules ? overtimeNote : undefined} total={estimate.accruedOvertime} />
      <PayrollDeductionRow estimate={estimate} label="罚款合计" total={estimate.fineTotal} />
      {mode === 'estimate' ? <AmountRow label="预计个税扣除" note={showAwardRules ? `${estimate.individualIncomeTaxEstimateMode === 'override' ? '管理员已按本月手动调整' : estimate.individualIncomeTaxEstimateBasis === 'year_to_date' ? '按本年度已有工资单累计预扣法估算' : '暂无历史工资单，暂按本月已知收入估算'}；未计入专项附加扣除，最终以工资单人工确认` : undefined} value={estimate.estimatedIndividualIncomeTax ?? 0} /> : null}
    </div></SectionCard>

    {!estimate.departureMonthExcluded ? estimate.hasMultiplePerformanceStores ? <SectionCard><SectionHeader icon={ClipboardCheck} title="门店绩效等级" description="各关联门店分别定级。" /><div className="mt-3 grid grid-cols-2 gap-2">{performanceStores.map((item) => <div className="rounded-lg bg-slate-50 px-3 py-2.5" key={item.storeId}><span className="block truncate text-xs text-slate-500">{item.storeName}</span><b className="mt-0.5 block text-base text-slate-900">{item.grade} 级</b></div>)}</div></SectionCard> : <SectionCard><SectionHeader icon={ClipboardCheck} title="绩效评分" description={estimate.performanceReady ? `${estimate.performanceScore} 分 · ${estimate.performanceGrade} 级` : '当前待评分'} /><div className="mt-3 grid grid-cols-3 gap-2 text-center"><Metric label="任务完成" value={`${estimate.taskCompletedCount}/${estimate.taskDueCount}`} /><Metric label="考勤得分" value={`${estimate.attendanceScore}`} /><Metric label="纪律得分" value={`${estimate.disciplineScore}`} /></div><p className="mt-3 text-xs text-slate-500">迟到共 {estimate.lateMinutes} 分钟，迟到罚款 {formatMoney(estimate.lateFine)}；其他罚款 {formatMoney(estimate.otherFine)}。</p></SectionCard> : null}

    <SectionCard><SectionHeader icon={Database} title="数据更新时间" description="用于判断预估结果是否已包含最新业务数据。" /><div className="mt-3 space-y-1.5 text-xs text-slate-600"><p><Clock3 className="mr-1 inline h-3.5 w-3.5" />考勤：{updated(estimate.attendanceUpdatedAt)}</p><p>任务：{updated(estimate.tasksUpdatedAt)}</p><p>营业收入：{updated(estimate.revenueUpdatedAt)}</p><p>处罚：{updated(estimate.penaltiesUpdatedAt)}</p><p>自主延时工作登记：{updated(estimate.overtimeUpdatedAt)}</p></div></SectionCard>
  </>;
}

function PartTimePayrollEstimateView({ estimate, mode, showAwardRules }: { estimate: PayrollEstimate; mode: 'estimate' | 'payslip'; showAwardRules: boolean }) {
  const payable = mode === 'estimate' ? estimate.estimatedNetPayable ?? estimate.knownEstimatedNetPayable ?? estimate.accruedPartTimeWage : estimate.accruedPartTimeWage+(estimate.holidaySubsidy ?? 0)+(estimate.customItems ?? []).reduce((sum, item) => sum + item.amount, 0);
  return <>
    <SectionCard className="border-brand-100 bg-gradient-to-br from-brand-700 to-emerald-800 text-white">
      <div className="flex items-start justify-between gap-3"><div><p className="text-sm font-bold text-white">{estimate.displayName} · 兼职</p><p className="mt-1 text-xs font-semibold text-emerald-100">{mode === 'payslip' ? `截至 ${estimate.asOf} 的工资单金额` : `截至 ${estimate.asOf} 的实时薪资`}</p><p className="mt-2 text-3xl font-bold tabular-nums">{formatMoney(payable)}</p></div><StatusBadge tone="success">数据完整</StatusBadge></div>
      <p className="mt-3 text-xs leading-5 text-emerald-100">{mode === 'payslip' ? '这是管理员发放时保存的兼职薪资快照。' : '只统计本月已经审批通过的兼职工时，未审批申请不会计入。'}</p>
    </SectionCard>
    {estimate.holidayAttendanceDates?.length || (estimate.holidaySubsidy ?? 0)>0 ? <SectionCard><AmountRow label="节假日补贴" value={estimate.holidaySubsidy ?? 0} /></SectionCard> : null}<SectionCard><SectionHeader icon={Clock3} title="本月兼职汇总" /><div className="mt-3 grid grid-cols-2 gap-2 text-center"><Metric label="累计兼职工时" value={`${estimate.partTimeHours} 小时`} /><Metric label="兼职薪资" value={formatMoney(estimate.accruedPartTimeWage)} /></div></SectionCard>
    <SectionCard><PayrollWorkHoursBreakdown estimate={estimate} kind="part_time" title="兼职工时明细" /></SectionCard>
    <SectionCard><SectionHeader icon={CircleDollarSign} title="薪资明细" description="兼职账号仅计算审批通过的兼职工时。" /><div className="mt-2"><AmountRow label="兼职薪资" note={showAwardRules ? `${estimate.partTimeHours} 小时${estimate.partTimeHourlyRate == null ? '' : ` · 参考时薪 ${formatMoney(estimate.partTimeHourlyRate)}/小时`}` : undefined} value={estimate.accruedPartTimeWage} />{(estimate.customItems ?? []).map((item) => <AmountRow key={item.id} label={item.name} value={item.amount} />)}{mode === 'estimate' ? <AmountRow label="预计个税扣除" note={showAwardRules ? '按当前已知兼职收入估算，最终以工资单人工确认' : undefined} value={estimate.estimatedIndividualIncomeTax ?? 0} /> : null}</div></SectionCard>
    <SectionCard><SectionHeader icon={Database} title="数据更新时间" /><p className="mt-3 text-xs text-slate-600"><Clock3 className="mr-1 inline h-3.5 w-3.5" />兼职工时：{updated(estimate.overtimeUpdatedAt)}</p></SectionCard>
  </>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg bg-slate-50 px-2 py-2.5"><b className="block text-sm tabular-nums text-slate-900">{value}</b><span className="mt-0.5 block text-[11px] text-slate-500">{label}</span></div>;
}
