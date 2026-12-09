import { Banknote, Building2, Download, Edit3, Plus, ReceiptText, RefreshCw, Save, Search, Share2, Trash2, Upload, Users, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { ActionFeedbackDialog, type ActionFeedbackTone } from '../components/feedback/ActionFeedbackDialog';
import { MonthPicker } from '../components/forms/MonthPicker';
import { PageShell } from '../components/layout/PageShell';
import { ConfirmDialog } from '../components/ui/Actions';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '../components/ui/Feedback';
import { FormField, SegmentedControl } from '../components/ui/FormField';
import { ProgressiveImage } from '../components/ui/ProgressiveImage';
import { SectionCard, SectionHeader } from '../components/ui/Surface';
import { useAuth } from '../features/auth/AuthContext';
import { renderTaxCardImageBlob } from '../features/tax-accounting/taxCardImage';
import { TaxSalaryEditor } from '../features/tax-accounting/TaxSalaryEditor';
import { payrollMonthEndDate } from '../features/payroll/monthSelection';
import { todayInChina } from '../features/payroll/model';
import { canShareImageFiles, isAndroidAppBridgeAvailable, saveBlobImage, shareBlobImage } from '../lib/saveImageToGallery';
import { supabase } from '../lib/supabase';
import { useRememberedPageState } from '../lib/useRememberedPageState';
import { userFacingError } from '../lib/userFacingError';
import { savePayrollIndividualTaxes } from '../services/payroll.service';
import {
  loadTaxAccountingData,
  deleteTaxPerson,
  saveTaxMonthlySalary,
  saveTaxPerson,
  saveTaxStoreCompanyName,
  getEmployeeIdCardUrl,
  uploadEmployeeIdCard,
  type SaveTaxPersonInput,
  type TaxAccountingData,
  type TaxPerson,
} from '../services/tax-accounting.service';

type Tab = 'reports' | 'people' | 'taxes' | 'accounting';
type Feedback = { message: string; title: string; tone: ActionFeedbackTone };
type SalaryMode = 'system' | 'manual';
type PersonEditor = Omit<SaveTaxPersonInput, 'bankCardNumber' | 'bankName' | 'contactAddress' | 'idCardImagePath' | 'idNumber' | 'phone'> & {
  bankCardNumber: string;
  bankName: string;
  contactAddress: string;
  idCardImagePath: string | null;
  idNumber: string;
  manualSalary: string;
  phone: string;
  salaryMonth: string;
  salaryMode: SalaryMode;
};

const currentMonth = () => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
}).format(new Date());
const money = (value: number | null | undefined) => value == null ? '待填写' : `¥${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const roleLabel = (role: string, employmentType: string) => employmentType === 'part_time' ? '兼职' : role === 'manager' ? '店长' : '员工';
const realTimeSalaryAmount = (data: TaxAccountingData | null, profileId: string | null) => {
  const estimate = profileId
    ? data?.estimates.find((item) => item.profileId === profileId)
    : null;
  return estimate?.estimatedPayable ?? estimate?.knownEstimatedPayable ?? null;
};
const emptyEditor = (salaryMonth: string): PersonEditor => ({
  bankCardNumber: '',
  bankName: '',
  contactAddress: '',
  fullName: '',
  idCardImagePath: null,
  idNumber: '',
  isActive: true,
  manualSalary: '',
  phone: '',
  profileId: null,
  reportingStoreId: null,
  salaryMonth,
  salaryMode: 'manual',
});

export function AdminTaxAccountingPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [rememberedTab, setRememberedTab] = useRememberedPageState<Tab>('tab', 'reports');
  const [rememberedMonth, setRememberedMonth] = useRememberedPageState('month', currentMonth());
  const tab = (['reports','people','taxes','accounting'].includes(params.get('tab') ?? '') ? params.get('tab') : rememberedTab) as Tab;
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.get('month') ?? '') ? params.get('month')! : rememberedMonth;
  const setTab = (value: Tab) => { setRememberedTab(value); const next = new URLSearchParams(params); next.set('tab', value); next.set('month', month); next.delete('salary'); setParams(next, { replace: true }); };
  const setMonth = (value: string) => { setRememberedMonth(value); const next = new URLSearchParams(params); next.set('month', value); next.set('tab', tab); next.delete('salary'); setParams(next, { replace: true }); };
  const [data, setData] = useState<TaxAccountingData | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [editor, setEditor] = useState<PersonEditor | null>(null);
  const [busy, setBusy] = useState('');
  const [companyInputs, setCompanyInputs] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<TaxPerson | null>(null);
  const [taxInputs, setTaxInputs] = useState<Record<string, string>>({});
  const [taxSearch, setTaxSearch] = useState('');
  const [selectedIdCardFile, setSelectedIdCardFile] = useState<File | null>(null);
  const [idCardPreview, setIdCardPreview] = useState<{ loading: boolean; src: string | null }>({ loading: false, src: null });
  const [cardPreview, setCardPreview] = useState<{ blob: Blob; companyName: string; fileName: string; previewUrl: string } | null>(null);
  const supportsShareFiles = useMemo(() => canShareImageFiles(), []);

  useEffect(() => () => {
    if (cardPreview?.previewUrl) URL.revokeObjectURL(cardPreview.previewUrl);
  }, [cardPreview]);

  const load = useCallback(async () => {
    if (!supabase) return;
    setStatus('loading');
    try {
      const next = await loadTaxAccountingData(supabase, month);
      const settings = new Map(next.storeSettings.map((item) => [item.store_id, item.company_name]));
      setData(next);
      setCompanyInputs(Object.fromEntries(next.stores.map((store) => [store.id, settings.get(store.id) ?? store.name])));
      const taxByProfile = new Map(next.individualTaxes.map((item) => [item.profile_id, item.amount]));
      setTaxInputs(Object.fromEntries(next.profiles.map((profile) => [profile.id, taxByProfile.has(profile.id) ? String(taxByProfile.get(profile.id)) : ''])));
      setStatus('ready');
    } catch (error) {
      setStatus('error');
      setFeedback({ title: '暂时无法加载', message: userFacingError(error, '税务与记账信息暂时无法加载，请稍后重新加载。'), tone: 'danger' });
    }
  }, [month]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    let cancelled = false;
    if (!editor?.idCardImagePath || !supabase) {
      setIdCardPreview({ loading: false, src: null });
      return undefined;
    }
    setIdCardPreview({ loading: true, src: null });
    void getEmployeeIdCardUrl(supabase, editor.idCardImagePath)
      .then((src) => { if (!cancelled) setIdCardPreview({ loading: false, src }); })
      .catch(() => { if (!cancelled) setIdCardPreview({ loading: false, src: null }); });
    return () => { cancelled = true; };
  }, [editor?.idCardImagePath]);

  const profileById = useMemo(() => new Map(data?.profiles.map((item) => [item.id, item]) ?? []), [data]);
  const storeById = useMemo(() => new Map(data?.stores.map((item) => [item.id, item]) ?? []), [data]);
  const estimateByProfile = useMemo(() => new Map(data?.estimates.map((item) => [item.profileId, item]) ?? []), [data]);
  const manualByPerson = useMemo(() => new Map(data?.monthlySalaries.map((item) => [item.person_id, item]) ?? []), [data]);
  const salaryPerson = data?.people.find((person) => person.id === params.get('salary'));
  const closeSalary = () => { const next = new URLSearchParams(params); next.delete('salary'); setParams(next, { replace: true, state: { restoreScroll: true } }); };
  const openSystemSalary = (profileId: string) => {
    const query = new URLSearchParams({ tab: 'overview', date: payrollMonthEndDate(month, todayInChina()), employee: profileId, origin: 'tax-accounting', taxTab: tab });
    void navigate(`/app/admin/payroll?${query}`);
  };
  const openSalary = (personId: string, source: 'system' | 'manual' | 'missing') => {
    const person = data?.people.find((item) => item.id === personId);
    if (!person) return;
    if (source === 'system' && person.profile_id) { openSystemSalary(person.profile_id); return; }
    const next = new URLSearchParams(params); next.set('tab', tab); next.set('month', month); next.set('salary', personId); setParams(next);
  };

  const editPerson = (person: TaxPerson) => {
    const manual = manualByPerson.get(person.id)?.manual_amount;
    const systemAmount = realTimeSalaryAmount(data, person.profile_id);
    setEditor({
      fullName: person.full_name,
      id: person.id,
      bankCardNumber: person.bank_card_number ?? '',
      bankName: person.bank_name ?? '',
      contactAddress: person.contact_address ?? '',
      idCardImagePath: person.id_card_image_path,
      idNumber: person.id_number ?? '',
      isActive: person.is_active,
      manualSalary: manual == null ? '' : String(manual),
      phone: person.phone ?? '',
      profileId: person.profile_id,
      reportingStoreId: person.reporting_store_id,
      salaryMonth: month,
      salaryMode: manual == null && systemAmount != null ? 'system' : 'manual',
    });
    setSelectedIdCardFile(null);
  };

  const submitPerson = async () => {
    if (!supabase || !auth.profile || !editor) return;
    if (!editor.fullName.trim()) {
      setFeedback({ title: '请填写姓名', message: '报税人员姓名不能为空。', tone: 'warning' });
      return;
    }
    if (!/^\d{17}[\dXx]$/.test(editor.idNumber.trim())) {
      setFeedback({ title: '身份证号格式不正确', message: '请输入18位身份证号，末位可以是数字或 X。', tone: 'warning' });
      return;
    }
    if (!/^1\d{10}$/.test(editor.phone.trim())) {
      setFeedback({ title: '手机号格式不正确', message: '请输入11位中国大陆手机号。', tone: 'warning' });
      return;
    }
    const manualAmount = Number(editor.manualSalary);
    if (editor.salaryMode === 'manual' && (!editor.manualSalary.trim() || !Number.isFinite(manualAmount) || manualAmount < 0)) {
      setFeedback({ title: '请填写有效薪资', message: '手动薪资应为大于或等于0的数字。', tone: 'warning' });
      return;
    }
    setBusy('person');
    try {
      const savedPerson = await saveTaxPerson(supabase, auth.profile.id, editor);
      if (selectedIdCardFile) {
        const idCardImagePath = await uploadEmployeeIdCard(supabase, savedPerson.id, selectedIdCardFile);
        await saveTaxPerson(supabase, auth.profile.id, { ...editor, id: savedPerson.id, idCardImagePath });
      }
      await saveTaxMonthlySalary(
        supabase,
        auth.profile.id,
        savedPerson.id,
        editor.salaryMonth,
        editor.salaryMode === 'manual' ? manualAmount : null,
      );
      setEditor(null);
      setSelectedIdCardFile(null);
      await load();
      setFeedback({ title: '人员资料已保存', message: `报税归属、身份资料和${editor.salaryMonth.replace('-', '年')}月薪资来源已更新。`, tone: 'success' });
    } catch (error) {
      setFeedback({ title: '保存失败', message: userFacingError(error), tone: 'danger' });
    } finally {
      setBusy('');
    }
  };

  const saveCompanyName = async (storeId: string) => {
    if (!supabase || !auth.profile) return;
    setBusy(`company:${storeId}`);
    try {
      await saveTaxStoreCompanyName(supabase, auth.profile.id, storeId, companyInputs[storeId] ?? '');
      await load();
      setFeedback({ title: '公司名称已保存', message: '下载的员工个税申报卡片会使用新的公司名称。', tone: 'success' });
    } catch (error) {
      setFeedback({ title: '保存失败', message: userFacingError(error), tone: 'danger' });
    } finally {
      setBusy('');
    }
  };

  const removePerson = async () => {
    if (!supabase || !deleteTarget) return;
    const current = deleteTarget;
    setDeleteTarget(null);
    setBusy(`delete:${current.id}`);
    try {
      await deleteTaxPerson(supabase, current.id);
      await load();
      setFeedback({ title: '报税人员已删除', message: `${current.full_name} 已从人员登记中删除，对应的手工薪资记录也已清除。`, tone: 'success' });
    } catch (error) {
      setFeedback({ title: '删除失败', message: userFacingError(error), tone: 'danger' });
    } finally {
      setBusy('');
    }
  };

  const saveIndividualTaxes = async () => {
    if (!supabase || !data) return;
    const entries = data.profiles.flatMap((profile) => {
      const raw = taxInputs[profile.id]?.trim() ?? '';
      if (!raw) return [];
      const amount = Number(raw);
      return [{ amount, profileId: profile.id }];
    });
    const invalid = entries.find((entry) => !Number.isFinite(entry.amount) || entry.amount < 0);
    if (invalid) {
      setFeedback({ title: '请检查个税金额', message: '实际个税必须是大于或等于 0 的数字。', tone: 'warning' });
      return;
    }
    if (!entries.length) {
      setFeedback({ title: '尚未填写个税', message: '请至少填写一位员工的实际个税。', tone: 'warning' });
      return;
    }
    setBusy('taxes');
    try {
      const result = await savePayrollIndividualTaxes(supabase, month, entries);
      const missing = Math.max(data.profiles.length - entries.length, 0);
      await load();
      const consequences = [
        `已登记 ${result.savedCount} 位员工`,
        result.syncedPayslipCount ? `同步 ${result.syncedPayslipCount} 份已有工资单` : '',
        result.reconfirmationCount ? `${result.reconfirmationCount} 份工资单需员工重新确认` : '',
        missing ? `仍有 ${missing} 人未登记` : '本月已全部登记',
      ].filter(Boolean).join('；');
      setFeedback({ title: '实际个税已保存', message: `${consequences}。之后生成的工资单会直接使用这些金额。`, tone: missing ? 'warning' : 'success' });
    } catch (error) {
      setFeedback({ title: '个税登记保存失败', message: userFacingError(error), tone: 'danger' });
    } finally {
      setBusy('');
    }
  };

  const selectMonth = (nextMonth: string) => {
    if (nextMonth === month) return;
    setStatus('loading');
    setMonth(nextMonth);
  };

  const closeCardPreview = () => {
    setCardPreview((current) => {
      if (current?.previewUrl) URL.revokeObjectURL(current.previewUrl);
      return null;
    });
  };

  const download = async (reportIndex: number) => {
    const report = data?.taxReports[reportIndex];
    if (!report) return;
    setBusy(`download:${report.store.id}`);
    try {
      const { blob, fileName } = await renderTaxCardImageBlob(report, month);
      const previewUrl = URL.createObjectURL(blob);
      setCardPreview((current) => {
        if (current?.previewUrl) URL.revokeObjectURL(current.previewUrl);
        return { blob, companyName: report.companyName, fileName, previewUrl };
      });
    } catch (error) {
      setFeedback({ title: '无法生成图片', message: userFacingError(error), tone: 'warning' });
    } finally {
      setBusy('');
    }
  };

  const savePreviewToGallery = () => {
    if (!cardPreview) return;
    saveBlobImage(cardPreview.blob, cardPreview.fileName, { preferGallery: true });
    setFeedback({
      title: isAndroidAppBridgeAvailable() ? '正在保存到手机相册' : '报税卡片已开始保存',
      message: isAndroidAppBridgeAvailable()
        ? '图片将保存到手机相册（Pictures/StoreHub），也可以直接长按预览图保存。'
        : '图片已开始下载；若在手机浏览器中未自动进入相册，可长按预览图或点击“系统分享/存相册”。',
      tone: 'success',
    });
  };

  const sharePreviewImage = async () => {
    if (!cardPreview) return;
    try {
      const shared = await shareBlobImage(cardPreview.blob, cardPreview.fileName, `${cardPreview.companyName} ${month} 个税申报`);
      if (shared) {
        setFeedback({ title: '已调用系统分享', message: '可在系统面板中选择“存储图像 / 保存到相册”或直接发送给会计。', tone: 'success' });
      }
    } catch (error) {
      setFeedback({ title: '无法调用系统分享', message: userFacingError(error), tone: 'warning' });
    }
  };

  return (
    <PageShell backTo="/app/workbench" contentGapClassName="gap-3" eyebrow="门店运营系统 · 管理员" title="税务与记账">
      <SegmentedControl className="grid-cols-4 [&>button]:whitespace-nowrap [&>button]:px-1 [&>button]:text-xs sm:[&>button]:px-3 sm:[&>button]:text-sm" items={[
        { active: tab === 'reports', label: '报税信息', onClick: () => setTab('reports') },
        { active: tab === 'people', label: '人员登记', onClick: () => setTab('people') },
        { active: tab === 'taxes', label: '个税登记', onClick: () => setTab('taxes') },
        { active: tab === 'accounting', label: '记账信息', onClick: () => setTab('accounting') },
      ]} />
      <SectionCard className="p-3">
        <div className="grid grid-cols-[1fr_auto] items-end gap-2">
          <MonthPicker disabled={Boolean(editor) || Boolean(salaryPerson)} label="统计月份" onChange={selectMonth} value={month} />
          <button aria-label="刷新统计" className="ui-icon-button mb-0.5" disabled={status === 'loading'} onClick={() => void load()} type="button">
            <RefreshCw className={`h-5 w-5 ${status === 'loading' ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </SectionCard>

      {status === 'loading' ? <LoadingState label="正在汇总税务和工资成本" /> : null}
      {status === 'error' ? <ErrorState message="税务与记账信息暂时无法加载。" onRetry={() => void load()} /> : null}

      {status === 'ready' && data && tab === 'reports' ? (
        <section className="space-y-3">
          {!data.taxReports.length ? <EmptyState title="暂无报税人员" description="请先到“人员登记”中添加人员并选择报税门店。" /> : null}
          {data.taxReports.map((report, reportIndex) => (
            <SectionCard className="overflow-hidden p-0" key={report.store.id}>
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-4">
                <SectionHeader icon={ReceiptText} title={report.companyName} description={`${report.store.name} · ${month.replace('-', '年')}月 · ${report.rows.length}人 · 合计 ${money(report.total)}`} />
                <button className="ui-button-secondary min-h-9 shrink-0 px-3 py-2 text-xs" disabled={busy === `download:${report.store.id}`} onClick={() => void download(reportIndex)} type="button">
                  <Download className="h-4 w-4" />下载图片
                </button>
              </div>
              <div className="grid gap-2 border-b border-slate-100 p-3 sm:grid-cols-[1fr_auto]">
                <FormField label="公司名称"><input className="ui-input" maxLength={100} onChange={(event) => setCompanyInputs((current) => ({ ...current, [report.store.id]: event.target.value }))} value={companyInputs[report.store.id] ?? report.companyName} /></FormField>
                <button className="ui-button-primary self-end" disabled={busy === `company:${report.store.id}`} onClick={() => void saveCompanyName(report.store.id)} type="button"><Save className="h-4 w-4" />保存名称</button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-3">姓名</th><th className="px-4 py-3">薪资</th><th className="px-4 py-3">身份证号</th><th className="px-4 py-3">手机号</th><th className="px-4 py-3">来源</th></tr></thead>
                  <tbody>{report.rows.map((row) => <tr className="border-t border-slate-100" key={row.personId}><td className="px-4 py-3 font-semibold"><button className="text-brand-800 underline underline-offset-4" onClick={() => openSalary(row.personId, row.salarySource)} type="button">{row.fullName}</button></td><td className={`px-4 py-3 font-bold ${row.amount == null ? 'text-red-600' : ''}`}><button aria-label={`${row.fullName}的申报薪资`} className="underline underline-offset-4" onClick={() => openSalary(row.personId, row.salarySource)} type="button">{money(row.amount)}</button></td><td className="px-4 py-3 tabular-nums">{row.idNumber}</td><td className="px-4 py-3 tabular-nums">{row.phone}</td><td className="px-4 py-3"><StatusBadge tone={row.salarySource === 'missing' ? 'danger' : row.salarySource === 'manual' ? 'warning' : 'success'}>{row.salarySource === 'manual' ? '手动填写' : row.salarySource === 'system' ? '系统实时工资' : '待填写'}</StatusBadge></td></tr>)}</tbody>
                </table>
              </div>
            </SectionCard>
          ))}
        </section>
      ) : null}

      {status === 'ready' && data && tab === 'people' ? (
        <section className="space-y-3">
          <button className="ui-button-primary w-full" onClick={() => setEditor(emptyEditor(month))} type="button"><Plus className="h-4 w-4" />新增报税人员</button>
          {data.people.map((person) => {
            const profile = person.profile_id ? profileById.get(person.profile_id) : null;
            const estimate = person.profile_id ? estimateByProfile.get(person.profile_id) : null;
            const monthly = manualByPerson.get(person.id);
            return <SectionCard className={!person.is_active ? 'opacity-60' : ''} key={person.id}>
              <div className="flex items-start justify-between gap-3"><div className="min-w-0"><b>{person.full_name}</b><p className="mt-1 text-xs text-slate-500">{profile ? `已关联：${profile.display_name} · ${roleLabel(profile.role, profile.employment_type)}` : '未关联系统账号'} · {person.reporting_store_id ? storeById.get(person.reporting_store_id)?.name ?? '未知门店' : '不计入报税'}</p><p className="mt-1 text-xs text-slate-500">{month.replace('-', '年')}月薪资：{monthly?.manual_amount != null ? `手动 ${money(monthly.manual_amount)}` : person.profile_id ? `系统实时工资 ${money(estimate?.estimatedPayable ?? estimate?.knownEstimatedPayable)}` : '待填写'}</p></div><div className="grid shrink-0 grid-cols-2 gap-1.5"><button className="ui-button-secondary min-h-8 px-2 py-1 text-xs" onClick={() => editPerson(person)} type="button"><Edit3 className="h-3.5 w-3.5" />编辑</button><button className="ui-button-danger min-h-8 px-2 py-1 text-xs" disabled={busy === `delete:${person.id}`} onClick={() => setDeleteTarget(person)} type="button"><Trash2 className="h-3.5 w-3.5" />删除</button></div></div>
            </SectionCard>;
          })}
        </section>
      ) : null}

      {status === 'ready' && data && tab === 'taxes' ? (
        <section className="space-y-3">
          <SectionCard className="border-brand-100 bg-brand-50/60">
            <SectionHeader icon={Banknote} title={`${month.replace('-', '年')}月实际个税`} description="按税务实际结果登记。保存后会同步工资单；已确认工资单发生变化时，员工需重新确认。" />
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-white px-2 py-2.5"><b className="block text-base text-slate-900">{data.profiles.length}</b><span className="text-[11px] text-slate-500">应登记</span></div>
              <div className="rounded-lg bg-white px-2 py-2.5"><b className="block text-base text-emerald-700">{data.profiles.filter((profile) => (taxInputs[profile.id] ?? '').trim() !== '').length}</b><span className="text-[11px] text-slate-500">已填写</span></div>
              <div className="rounded-lg bg-white px-2 py-2.5"><b className="block text-base tabular-nums text-brand-800">{money(data.profiles.reduce((sum, profile) => sum + (Number(taxInputs[profile.id]) || 0), 0))}</b><span className="text-[11px] text-slate-500">个税合计</span></div>
            </div>
          </SectionCard>
          <label className="relative block"><Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" /><input className="ui-input pl-9" onChange={(event) => setTaxSearch(event.target.value)} placeholder="搜索员工姓名或账号" value={taxSearch} /></label>
          <SectionCard className="overflow-hidden p-0">
            <div className="divide-y divide-slate-100">{data.profiles.filter((profile) => {
              const term = taxSearch.trim().toLocaleLowerCase();
              return !term || profile.display_name.toLocaleLowerCase().includes(term) || profile.username.toLocaleLowerCase().includes(term);
            }).map((profile) => {
              const estimate = data.estimates.find((item) => item.profileId === profile.id);
              const registered = (taxInputs[profile.id] ?? '').trim() !== '';
              return <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] items-center gap-3 p-3" key={profile.id}>
                <div className="min-w-0"><div className="flex items-center gap-2"><b className="truncate text-sm">{profile.display_name}</b><StatusBadge tone={registered ? 'success' : 'warning'}>{registered ? '已填写' : '待登记'}</StatusBadge></div><p className="mt-1 text-xs text-slate-500">{roleLabel(profile.role, profile.employment_type)} · 系统预计 {money(estimate?.estimatedIndividualIncomeTax ?? 0)}</p></div>
                <label className="text-xs font-semibold text-slate-600">实际个税<input aria-label={`${profile.display_name}实际个税`} className="ui-input mt-1 text-right tabular-nums" inputMode="decimal" min="0" onChange={(event) => setTaxInputs((current) => ({ ...current, [profile.id]: event.target.value }))} placeholder="待填写" type="number" value={taxInputs[profile.id] ?? ''} /></label>
              </div>;
            })}</div>
          </SectionCard>
          <button className="ui-button-primary w-full" disabled={busy === 'taxes'} onClick={() => void saveIndividualTaxes()} type="button"><Save className="h-4 w-4" />{busy === 'taxes' ? '正在保存并同步工资单' : '保存已填写个税'}</button>
        </section>
      ) : null}

      {status === 'ready' && data && tab === 'accounting' ? (
        <section className="space-y-3">
          <SectionCard className="bg-brand-50/50">
              <SectionHeader icon={Building2} title="门店实时工资成本" description="直接使用所选月份的实时工资；普通工时按每日排班扣除 1 小时用餐后计算，同日涉及多店时按打卡地点拆分，已审批工时按实际门店计入。" />
          </SectionCard>
          {data.allocations.map((allocation) => (
            <SectionCard key={allocation.storeId}>
              <SectionHeader icon={Users} title={storeById.get(allocation.storeId)?.name ?? '未知门店'} description={`${allocation.employees.length}人 · 工资成本 ${money(allocation.amount)}`} />
              {allocation.employees.length ? <div className="mt-3 divide-y divide-slate-100">{allocation.employees.map((employee) => {
                const profile = profileById.get(employee.profileId);
                return <div className="grid grid-cols-[1fr_auto] gap-3 py-3 first:pt-0 last:pb-0" key={employee.profileId}><div><button className="text-sm font-bold text-brand-800 underline underline-offset-4" type="button" onClick={() => openSystemSalary(employee.profileId)}>{profile?.display_name ?? data.estimates.find((item) => item.profileId === employee.profileId)?.displayName ?? '未命名员工'}</button><p className="mt-1 text-xs text-slate-500">普通工时 {employee.attendanceHours} 小时 · 已审批{profile?.employment_type === 'part_time' ? '兼职工时' : '自主延时工作登记'} {employee.overtimeHours} 小时</p></div><button aria-label={`${profile?.display_name ?? '员工'}的实时薪资`} className="self-center font-bold tabular-nums text-brand-800 underline underline-offset-4" type="button" onClick={() => openSystemSalary(employee.profileId)}>{money(employee.amount)}</button></div>;
              })}</div> : <p className="mt-3 rounded-lg bg-slate-50 px-3 py-3 text-sm text-slate-500">本月该门店暂无可分摊工资记录。</p>}
            </SectionCard>
          ))}
          <SectionCard className="flex items-center justify-between gap-3"><span className="font-bold">全部门店工资成本合计</span><b className="text-xl tabular-nums text-brand-800">{money(data.allocations.reduce((sum, item) => sum + item.amount, 0))}</b></SectionCard>
        </section>
      ) : null}

      {salaryPerson && auth.profile ? <TaxSalaryEditor key={`${salaryPerson.id}:${month}`} actorId={auth.profile.id} person={salaryPerson} month={month} initialAmount={manualByPerson.get(salaryPerson.id)?.manual_amount ?? null} onClose={closeSalary} onSaved={async () => { closeSalary(); await load(); setFeedback({ title: '申报薪资已保存', message: `${month.replace('-', '年')}月薪资已更新。`, tone: 'success' }); }} /> : null}
      {editor && data ? (
        <div aria-labelledby="tax-person-editor-title" aria-modal="true" className="fixed inset-0 z-50 h-[100dvh] overflow-y-auto overscroll-contain bg-canvas px-3 pt-3 sm:px-5 sm:pt-5" role="dialog">
          <div className="mx-auto max-w-2xl space-y-3 pb-[calc(7.5rem+env(safe-area-inset-bottom))]">
            <header className="ui-card sticky top-0 z-20 flex items-center justify-between p-3.5">
              <div><p className="text-xs font-bold text-brand-700">人员登记</p><h2 className="text-xl font-bold" id="tax-person-editor-title">{editor.id ? '编辑人员资料' : '新增人员资料'}</h2></div>
              <button aria-label="关闭人员编辑" className="ui-icon-button" onClick={() => setEditor(null)} type="button"><X className="h-5 w-5" /></button>
            </header>
            <SectionCard>
              <SectionHeader icon={editor.id ? Edit3 : Plus} title="身份与报税归属" description="报税门店独立于账号所属门店；选择“不计入报税”即可暂时排除。" />
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <FormField label="关联账号（选填）"><select className="ui-input" onChange={(event) => {
                  const profileId = event.target.value || null;
                  const profile = profileId ? profileById.get(profileId) : null;
                  setEditor((current) => current ? {
                    ...current,
                    fullName: profile?.display_name || current.fullName,
                    profileId,
                    salaryMode: current.salaryMode === 'system' && !profileId ? 'manual' : current.salaryMode,
                  } : current);
                }} value={editor.profileId ?? ''}><option value="">无关联账号</option>{data.profiles.map((profile) => <option disabled={data.people.some((person) => person.profile_id === profile.id && person.id !== editor.id)} key={profile.id} value={profile.id}>{profile.display_name} · {roleLabel(profile.role, profile.employment_type)}</option>)}</select></FormField>
                <FormField label="报税归属门店"><select className="ui-input" onChange={(event) => setEditor((current) => current ? { ...current, reportingStoreId: event.target.value || null } : current)} value={editor.reportingStoreId ?? ''}><option value="">不计入报税</option>{data.stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}</select></FormField>
                <FormField label="姓名" required><input className="ui-input" onChange={(event) => setEditor((current) => current ? { ...current, fullName: event.target.value } : current)} value={editor.fullName} /></FormField>
                <FormField label="手机号" required><input className="ui-input" inputMode="tel" maxLength={11} onChange={(event) => setEditor((current) => current ? { ...current, phone: event.target.value.replace(/\D/g, '') } : current)} value={editor.phone} /></FormField>
                <FormField label="身份证号" required><input className="ui-input uppercase" maxLength={18} onChange={(event) => setEditor((current) => current ? { ...current, idNumber: event.target.value.replace(/[^0-9xX]/g, '') } : current)} value={editor.idNumber} /></FormField>
                <FormField label="人员状态"><select className="ui-input" onChange={(event) => setEditor((current) => current ? { ...current, isActive: event.target.value === 'active' } : current)} value={editor.isActive ? 'active' : 'inactive'}><option value="active">正常使用</option><option value="inactive">停用并保留历史</option></select></FormField>
                <div className="sm:col-span-2"><FormField label="联系地址"><textarea className="ui-input min-h-20" maxLength={300} onChange={(event) => setEditor((current) => current ? { ...current, contactAddress: event.target.value } : current)} value={editor.contactAddress} /></FormField></div>
                <FormField label="银行卡号"><input className="ui-input" inputMode="numeric" maxLength={30} onChange={(event) => setEditor((current) => current ? { ...current, bankCardNumber: event.target.value.replace(/\D/g, '') } : current)} value={editor.bankCardNumber} /></FormField>
                <FormField label="开户行"><input className="ui-input" maxLength={200} onChange={(event) => setEditor((current) => current ? { ...current, bankName: event.target.value } : current)} value={editor.bankName} /></FormField>
              </div>
            </SectionCard>
            <SectionCard>
              <SectionHeader icon={Upload} title="身份证照片" description="与员工管理共用，支持 JPG、PNG、WEBP，最大 10MB。" />
              <div className="mt-4 space-y-3">
                {editor.idCardImagePath ? <ProgressiveImage alt={`${editor.fullName}的身份证照片`} className="h-auto w-full object-contain" containerClassName="min-h-40 rounded-xl border border-slate-200" resourceLoading={idCardPreview.loading} src={idCardPreview.src} /> : <p className="rounded-xl bg-slate-50 p-4 text-center text-sm text-slate-500">尚未上传身份证照片</p>}
                <label className="ui-button-secondary w-full cursor-pointer"><Upload className="h-4 w-4" />{selectedIdCardFile ? `已选择：${selectedIdCardFile.name}` : '选择身份证照片'}<input accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => setSelectedIdCardFile(event.target.files?.[0] ?? null)} type="file" /></label>
              </div>
            </SectionCard>
            <SectionCard>
              <SectionHeader icon={ReceiptText} title={`${editor.salaryMonth.replace('-', '年')}月薪资来源`} description="薪资会保存到页面顶部所选的统计月份；选择系统工资后，金额会按该月份的实时工资自动计算；没有关联账号时只能手动填写。" />
              <SegmentedControl className="mt-4 grid-cols-2" items={[
                { active: editor.salaryMode === 'system', disabled: !editor.profileId, label: `系统工资${editor.profileId ? '' : '（不可用）'}`, onClick: () => setEditor((current) => current ? { ...current, salaryMode: 'system' } : current) },
                { active: editor.salaryMode === 'manual', label: '手动填写', onClick: () => setEditor((current) => current ? { ...current, salaryMode: 'manual' } : current) },
              ]} />
              {editor.salaryMode === 'system' ? <div className="mt-3 rounded-xl bg-brand-50 p-4"><p className="text-xs font-bold text-brand-700">所选月份实时工资</p><p className="mt-1 text-xl font-bold text-brand-900">{money(realTimeSalaryAmount(data, editor.profileId))}</p></div> : <FormField label={`${editor.salaryMonth.replace('-', '年')}月申报薪资`} required><input className="ui-input" inputMode="decimal" min="0" onChange={(event) => setEditor((current) => current ? { ...current, manualSalary: event.target.value } : current)} placeholder="请输入该月薪资" type="number" value={editor.manualSalary} /></FormField>}
            </SectionCard>
            <div className="grid grid-cols-2 gap-2"><button className="ui-button-secondary" onClick={() => setEditor(null)} type="button">取消</button><button className="ui-button-primary" disabled={busy === 'person'} onClick={() => void submitPerson()} type="button"><Save className="h-4 w-4" />{busy === 'person' ? '正在保存' : '保存资料'}</button></div>
          </div>
        </div>
      ) : null}

      {cardPreview ? (
        <div aria-labelledby="tax-card-preview-title" aria-modal="true" className="ui-dialog-overlay" role="dialog">
          <div className="ui-dialog-panel max-w-2xl p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-slate-900" id="tax-card-preview-title">保存报税卡片到相册</h2>
                <p className="mt-0.5 truncate text-xs text-slate-500">{cardPreview.fileName}</p>
              </div>
              <button aria-label="关闭图片预览" className="ui-icon-button" onClick={closeCardPreview} type="button">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-3 overflow-hidden rounded-xl border border-slate-200 bg-slate-50 p-2">
              <img
                alt={cardPreview.fileName}
                className="mx-auto max-h-[55dvh] w-full rounded-lg object-contain"
                src={cardPreview.previewUrl}
              />
            </div>
            <p className="mt-2.5 text-xs leading-5 text-slate-500">
              可点击下方按钮保存到手机相册/下载图片，也可以在手机上直接<strong>长按上方图片</strong>保存到相册或转发给会计。
            </p>
            <div className={`mt-3 grid gap-2 ${supportsShareFiles ? 'grid-cols-2' : 'grid-cols-1'}`}>
              <button className="ui-button-primary" onClick={savePreviewToGallery} type="button">
                <Download className="h-4 w-4" />
                保存到手机相册
              </button>
              {supportsShareFiles ? (
                <button className="ui-button-secondary" onClick={() => void sharePreviewImage()} type="button">
                  <Share2 className="h-4 w-4" />
                  系统分享 / 存相册
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmDialog confirmLabel="确认删除" danger onCancel={() => setDeleteTarget(null)} onConfirm={() => void removePerson()} open={Boolean(deleteTarget)} title="删除报税人员">
        <p>确认删除“{deleteTarget?.full_name}”吗？该人员的报税登记和已有手工薪资记录会一并删除，系统账号本身不会受到影响。</p>
      </ConfirmDialog>
      <ActionFeedbackDialog message={feedback?.message ?? ''} onClose={() => setFeedback(null)} open={Boolean(feedback)} title={feedback?.title ?? ''} tone={feedback?.tone} />
    </PageShell>
  );
}
