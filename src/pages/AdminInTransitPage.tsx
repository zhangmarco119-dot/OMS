import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CheckSquare,
  Clock3,
  FileText,
  PackageCheck,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Square,
  Truck,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { PageShell } from '../components/layout/PageShell';
import { EmptyState, ErrorState, FeedbackBanner, LoadingState, StatusBadge } from '../components/ui/Feedback';
import { SegmentedControl } from '../components/ui/FormField';
import { SectionCard } from '../components/ui/Surface';
import { useAuth } from '../features/auth/AuthContext';
import { AdminAccountabilitySection } from '../features/procurement/AdminAccountabilitySection';
import { ORDER_PLATFORM_LABELS, type OrderPlatformCode } from '../features/procurement/procurementCopyText';
import { sliceProcurementScreenshot } from '../features/procurement/procurementImageSlicer';
import { supabase } from '../lib/supabase';
import {
  adminReviewInTransitItem,
  defaultProcurementTrackingSettings,
  listStoreInTransitItems,
  parseProcurementOrderWithAi,
  registerInTransitItems,
  saveProcurementTrackingSettings,
  type ParsedProcurementItem,
  type ProcurementInTransitItem,
  type ProcurementTrackingSettings,
} from '../services/procurement.service';
import type { Database } from '../types/database';

type ProductRow = Database['public']['Tables']['products']['Row'];
type TabKey = 'monitor' | 'register' | 'settings';
type MonitorFilter = 'active' | 'overdue' | 'cancel_requested' | 'all';

interface EditableParsedRow extends ParsedProcurementItem {
  checked: boolean;
  key: string;
}

const formatShortTime = (value: string | null) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
    minute: '2-digit',
    month: '2-digit',
    timeZone: 'Asia/Shanghai',
  }).format(d);
};

const deadlineCountdownText = (deadlineIso: string) => {
  const diffHours = (Date.parse(deadlineIso) - Date.now()) / 3_600_000;
  if (!Number.isFinite(diffHours)) return '';
  if (diffHours < 0) {
    const overdueDays = Math.max(1, Math.ceil(Math.abs(diffHours) / 24));
    return `已超期 ${overdueDays} 天`;
  }
  if (diffHours < 24) return `剩余 ${Math.max(1, Math.round(diffHours))} 小时`;
  return `剩余 ${Math.ceil(diffHours / 24)} 天`;
};

const statusBadgeMeta = (item: ProcurementInTransitItem): { label: string; tone: 'danger' | 'neutral' | 'success' | 'warning' } => {
  if (item.status === 'overdue_pending') return { label: '超期未登', tone: 'danger' };
  if (item.status === 'cancel_requested') return { label: '待确认关闭', tone: 'warning' };
  if (item.status === 'in_transit') return { label: '在途追踪中', tone: 'neutral' };
  if (item.status === 'resolved_late_arrival') return { label: '超期已核销', tone: 'warning' };
  if (item.status === 'received') return { label: '已到货核销', tone: 'success' };
  return { label: '已关闭取消', tone: 'neutral' };
};

export function AdminInTransitPage() {
  const auth = useAuth();
  const stores = auth.availableStores;
  const [tab, setTab] = useState<TabKey>('monitor');
  const [selectedStoreId, setSelectedStoreId] = useState<string>('');
  const [monitorFilter, setMonitorFilter] = useState<MonitorFilter>('active');
  const [items, setItems] = useState<ProcurementInTransitItem[]>([]);
  const [settings, setSettings] = useState<ProcurementTrackingSettings>(defaultProcurementTrackingSettings);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);

  // Register (補漏登记) state
  const [registerStoreId, setRegisterStoreId] = useState<string>(() => stores[0]?.id ?? '');
  const [registerMode, setRegisterMode] = useState<'screenshot' | 'text' | 'manual'>('screenshot');
  const [storeProducts, setStoreProducts] = useState<ProductRow[]>([]);
  const [parsing, setParsing] = useState(false);
  const [parseStatusText, setParseStatusText] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsedPlatform, setParsedPlatform] = useState<OrderPlatformCode>('mendian_guanjia');
  const [parsedPlatformLabel, setParsedPlatformLabel] = useState('');
  const [parsedExpectedDays, setParsedExpectedDays] = useState<number>(6);
  const [parsedOrderDate, setParsedOrderDate] = useState<string>('');
  const [parsedRows, setParsedRows] = useState<EditableParsedRow[]>([]);
  const [orderTextInput, setOrderTextInput] = useState('');
  const [manualSearch, setManualSearch] = useState('');
  const [manualPlatform, setManualPlatform] = useState<OrderPlatformCode>('taobao_ecommerce');
  const [manualDays, setManualDays] = useState<number>(4);
  const [manualSelectedIds, setManualSelectedIds] = useState<string[]>([]);
  const [registerBusy, setRegisterBusy] = useState(false);
  const [registerSuccess, setRegisterSuccess] = useState<string | null>(null);

  // Settings form state
  const [settingsForm, setSettingsForm] = useState<ProcurementTrackingSettings>(defaultProcurementTrackingSettings);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!registerStoreId && stores[0]?.id) {
      setRegisterStoreId(stores[0].id);
    }
  }, [registerStoreId, stores]);

  const loadMonitor = useCallback(async () => {
    if (!supabase) return;
    setStatus('loading');
    setErrorMessage(null);
    try {
      const result = await listStoreInTransitItems(supabase, {
        includeResolved: monitorFilter === 'all',
        storeId: selectedStoreId || null,
      });
      setItems(result.items);
      setSettings(result.settings);
      setSettingsForm(result.settings);
      setManualDays(
        manualPlatform === 'mendian_guanjia'
          ? result.settings.mendian_guanjia_in_transit_days
          : result.settings.default_in_transit_days,
      );
      setStatus('ready');
    } catch (error) {
      setStatus('error');
      setErrorMessage(error instanceof Error ? error.message : '加载在途货品失败。');
    }
  }, [manualPlatform, monitorFilter, selectedStoreId]);

  useEffect(() => {
    void loadMonitor();
  }, [loadMonitor]);

  useEffect(() => {
    if (!supabase || !registerStoreId) return;
    void supabase
      .from('products')
      .select('*')
      .eq('store_id', registerStoreId)
      .order('is_active', { ascending: false })
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true })
      .then(({ data }) => {
        if (data) setStoreProducts(data);
      });
  }, [registerStoreId]);

  const visibleMonitorItems = useMemo(() => items.filter((item) => {
    if (monitorFilter === 'overdue') return item.status === 'overdue_pending';
    if (monitorFilter === 'cancel_requested') return item.status === 'cancel_requested';
    if (monitorFilter === 'active') return ['in_transit', 'overdue_pending', 'cancel_requested'].includes(item.status);
    return true;
  }), [items, monitorFilter]);

  const counts = useMemo(() => ({
    cancelRequested: items.filter((i) => i.status === 'cancel_requested').length,
    inTransit: items.filter((i) => i.status === 'in_transit').length,
    overdue: items.filter((i) => i.status === 'overdue_pending').length,
  }), [items]);

  const handleAdminReview = async (item: ProcurementInTransitItem, action: 'approve_cancel' | 'reject_cancel' | 'force_close' | 'mark_received') => {
    if (!supabase || busyItemId) return;
    setBusyItemId(item.id);
    setActionFeedback(null);
    try {
      await adminReviewInTransitItem(supabase, { action, itemId: item.id });
      setActionFeedback(
        action === 'approve_cancel' || action === 'force_close'
          ? `已关闭「${item.product_name_snapshot}」的在途追踪。`
          : action === 'reject_cancel'
            ? `已退回关闭申请，「${item.product_name_snapshot}」继续保留核查。`
            : `已将「${item.product_name_snapshot}」标为已到货核销。`,
      );
      window.dispatchEvent(new Event('storehub:todos-changed'));
      await loadMonitor();
    } catch (error) {
      setActionFeedback(error instanceof Error ? error.message : '操作失败，请重试。');
    } finally {
      setBusyItemId(null);
    }
  };

  const applyParsedResult = (result: Awaited<ReturnType<typeof parseProcurementOrderWithAi>>) => {
    setParsedPlatform(result.detectedPlatform);
    setParsedPlatformLabel(result.platformLabel);
    setParsedExpectedDays(result.expectedDays);
    setParsedOrderDate(result.orderDate ?? '');
    setParsedRows(result.items.map((item, idx) => ({
      ...item,
      checked: true,
      key: `${idx}-${item.productCode ?? item.name}`,
    })));
    setParseStatusText(
      `已识别 ${result.items.length} 项货品 · 平台：${result.platformLabel}（到货周期 ${result.expectedDays} 天）${result.totalTokens ? ` · 消耗 ${result.totalTokens} tokens` : ''}`,
    );
  };

  const handleScreenshotUpload = async (file: File | undefined) => {
    if (!file || !supabase || !registerStoreId) return;
    setParsing(true);
    setParseError(null);
    setRegisterSuccess(null);
    setParseStatusText('正在切分并压缩订单长截图…');
    try {
      const sliced = await sliceProcurementScreenshot(file);
      setParseStatusText(`已自动处理为 ${sliced.sliceCount} 段高清图像，正在调用 AI 解析货品与订货渠道…`);
      const result = await parseProcurementOrderWithAi(supabase, {
        imageDataUrls: sliced.dataUrls,
        storeId: registerStoreId,
      });
      applyParsedResult(result);
    } catch (error) {
      setParseError(error instanceof Error ? error.message : '截图解析失败，请重试或改用粘贴文本。');
      setParseStatusText('');
    } finally {
      setParsing(false);
    }
  };

  const handleTextParse = async () => {
    if (!supabase || !registerStoreId || !orderTextInput.trim()) return;
    setParsing(true);
    setParseError(null);
    setRegisterSuccess(null);
    setParseStatusText('正在解析订单文本并匹配门店货品库…');
    try {
      const result = await parseProcurementOrderWithAi(supabase, {
        orderText: orderTextInput.trim(),
        storeId: registerStoreId,
      });
      applyParsedResult(result);
    } catch (error) {
      setParseError(error instanceof Error ? error.message : '文本解析失败，请检查 AI API Key 配置。');
      setParseStatusText('');
    } finally {
      setParsing(false);
    }
  };

  const submitParsedInTransit = async () => {
    if (!supabase || !registerStoreId || registerBusy) return;
    const selected = parsedRows.filter((row) => row.checked);
    if (selected.length === 0) {
      setParseError('请至少勾选一项要登记为在途的货品。');
      return;
    }
    setRegisterBusy(true);
    setParseError(null);
    setRegisterSuccess(null);
    try {
      const orderedAt = parsedOrderDate && /^\d{4}-\d{2}-\d{2}$/.test(parsedOrderDate)
        ? `${parsedOrderDate}T12:00:00+08:00`
        : null;
      const result = await registerInTransitItems(supabase, {
        expectedDays: parsedExpectedDays,
        items: selected.map((row) => ({
          product_code: row.productCode,
          product_id: row.matchedProductId,
          product_name: row.matchedProductName || row.name,
          quantity: row.quantity,
          spec: row.matchedSpec || row.spec,
          unit: row.matchedUnit || row.unit,
        })),
        orderedAt,
        sourcePlatform: parsedPlatform,
        sourceType: 'admin_screenshot',
        storeId: registerStoreId,
      });
      setRegisterSuccess(`已成功登记 ${Number(result.inserted_count ?? selected.length)} 项在途货品（${ORDER_PLATFORM_LABELS[parsedPlatform]} · 最长 ${parsedExpectedDays} 天内核查到货）。`);
      setParsedRows([]);
      setOrderTextInput('');
      setParseStatusText('');
      await loadMonitor();
    } catch (error) {
      setParseError(error instanceof Error ? error.message : '登记在途货品失败。');
    } finally {
      setRegisterBusy(false);
    }
  };

  const filteredManualProducts = useMemo(() => {
    const q = manualSearch.trim().toLowerCase();
    return storeProducts
      .filter((p) => p.is_active)
      .filter((p) => !q || p.name.toLowerCase().includes(q) || (p.product_code ?? '').toLowerCase().includes(q) || p.spec.toLowerCase().includes(q));
  }, [manualSearch, storeProducts]);

  const submitManualInTransit = async () => {
    if (!supabase || !registerStoreId || registerBusy || manualSelectedIds.length === 0) return;
    setRegisterBusy(true);
    setParseError(null);
    setRegisterSuccess(null);
    try {
      const selectedProducts = storeProducts.filter((p) => manualSelectedIds.includes(p.id));
      const result = await registerInTransitItems(supabase, {
        expectedDays: manualDays,
        items: selectedProducts.map((p) => ({
          product_code: p.product_code,
          product_id: p.id,
          product_name: p.name,
          spec: p.spec,
          unit: p.count_unit,
        })),
        sourcePlatform: manualPlatform,
        sourceType: 'admin_manual',
        storeId: registerStoreId,
      });
      setRegisterSuccess(`已手动补录 ${Number(result.inserted_count ?? selectedProducts.length)} 项在途货品（最长 ${manualDays} 天内核查到货）。`);
      setManualSelectedIds([]);
      await loadMonitor();
    } catch (error) {
      setParseError(error instanceof Error ? error.message : '手动补录失败。');
    } finally {
      setRegisterBusy(false);
    }
  };

  const saveSettings = async () => {
    if (!supabase || savingSettings) return;
    setSavingSettings(true);
    setSettingsMessage(null);
    try {
      const saved = await saveProcurementTrackingSettings(supabase, {
        autoPenaltyEnabled: settingsForm.auto_penalty_enabled,
        defaultInTransitDays: settingsForm.default_in_transit_days,
        delayExtensionDays: settingsForm.delay_extension_days,
        maxDelayExtensions: settingsForm.max_delay_extensions,
        mendianGuanjiaInTransitDays: settingsForm.mendian_guanjia_in_transit_days,
        monthlyPenaltyCap: settingsForm.monthly_penalty_cap,
      });
      setSettings(saved);
      setSettingsForm(saved);
      setSettingsMessage('在途周期与库存绩效规则已保存。');
    } catch (error) {
      setSettingsMessage(error instanceof Error ? error.message : '保存设置失败。');
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <PageShell
      action={
        <button aria-label="刷新在途数据" className="ui-icon-button" onClick={() => void loadMonitor()} type="button">
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </button>
      }
      backTo="/app/admin/arrivals"
      contentGapClassName="gap-3"
      eyebrow="门店运营系统 · 管理员"
      title="在途监控与补录"
    >
      <SegmentedControl
        className="grid-cols-3"
        items={[
          { active: tab === 'monitor', label: `在途监控 (${counts.overdue + counts.inTransit + counts.cancelRequested})`, onClick: () => setTab('monitor') },
          { active: tab === 'register', label: '截图解析/补录', onClick: () => setTab('register') },
          { active: tab === 'settings', label: '规则与绩效', onClick: () => setTab('settings') },
        ]}
      />

      {tab === 'monitor' ? (
        <>
          <SectionCard className="p-3">
            <div className="grid grid-cols-3 gap-2 text-center">
              <button
                className={`rounded-xl border p-2.5 text-left transition ${monitorFilter === 'overdue' ? 'border-red-400 bg-red-50' : 'border-slate-200 bg-slate-50/70'}`}
                onClick={() => setMonitorFilter((c) => (c === 'overdue' ? 'active' : 'overdue'))}
                type="button"
              >
                <p className="text-[11px] font-semibold text-red-700">超期未登记</p>
                <p className="mt-0.5 text-xl font-bold tabular-nums text-red-700">{counts.overdue}</p>
              </button>
              <button
                className={`rounded-xl border p-2.5 text-left transition ${monitorFilter === 'cancel_requested' ? 'border-amber-400 bg-amber-50' : 'border-slate-200 bg-slate-50/70'}`}
                onClick={() => setMonitorFilter((c) => (c === 'cancel_requested' ? 'active' : 'cancel_requested'))}
                type="button"
              >
                <p className="text-[11px] font-semibold text-amber-800">待确认关闭</p>
                <p className="mt-0.5 text-xl font-bold tabular-nums text-amber-800">{counts.cancelRequested}</p>
              </button>
              <button
                className={`rounded-xl border p-2.5 text-left transition ${monitorFilter === 'active' ? 'border-brand-400 bg-brand-50/60' : 'border-slate-200 bg-slate-50/70'}`}
                onClick={() => setMonitorFilter('active')}
                type="button"
              >
                <p className="text-[11px] font-semibold text-brand-700">正常在途中</p>
                <p className="mt-0.5 text-xl font-bold tabular-nums text-brand-700">{counts.inTransit}</p>
              </button>
            </div>

            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <label className="text-xs font-semibold text-slate-600">
                门店
                <select className="ui-input mt-0.5 min-h-9 py-1 text-sm" onChange={(e) => setSelectedStoreId(e.target.value)} value={selectedStoreId}>
                  <option value="">全部门店</option>
                  {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">
                视图范围
                <select className="ui-input mt-0.5 min-h-9 py-1 text-sm" onChange={(e) => setMonitorFilter(e.target.value as MonitorFilter)} value={monitorFilter}>
                  <option value="active">待核销/超期/待审核</option>
                  <option value="overdue">仅超期未登记</option>
                  <option value="cancel_requested">仅待确认关闭</option>
                  <option value="all">含近60天已核销记录</option>
                </select>
              </label>
            </div>
          </SectionCard>

          {actionFeedback ? <FeedbackBanner tone="info">{actionFeedback}</FeedbackBanner> : null}
          {status === 'loading' ? <LoadingState label="正在刷新在途与超期状态" /> : null}
          {status === 'error' ? <ErrorState message={errorMessage ?? '加载失败'} onRetry={() => void loadMonitor()} /> : null}
          {status === 'ready' && visibleMonitorItems.length === 0 ? (
            <EmptyState
              description="当你在订货申请中打勾确认已订，或通过「截图解析/补录」登记在途货品后，系统会自动追踪并在员工到货上报后自动核销。"
              icon={Truck}
              title="暂无符合条件的在途货品"
            />
          ) : null}

          {status === 'ready' && visibleMonitorItems.length > 0 ? (
            <div className="space-y-2.5">
              {visibleMonitorItems.map((item) => {
                const badge = statusBadgeMeta(item);
                const active = ['in_transit', 'overdue_pending', 'cancel_requested'].includes(item.status);
                return (
                  <article
                    className={`ui-card p-3.5 ${item.status === 'overdue_pending' ? 'border-l-4 border-red-300 border-l-red-500 bg-red-50/25' : item.status === 'cancel_requested' ? 'border-l-4 border-amber-300 border-l-amber-500 bg-amber-50/25' : ''}`}
                    key={item.id}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <b className="text-sm text-slate-900">{item.product_name_snapshot}</b>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${item.source_platform === 'mendian_guanjia' ? 'bg-emerald-50 text-emerald-700' : 'bg-sky-50 text-sky-700'}`}>
                            {ORDER_PLATFORM_LABELS[item.source_platform]} · {item.expected_days}天
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-500">
                          {item.store_name}
                          {item.spec_snapshot ? ` · ${item.spec_snapshot}` : ''}
                          {item.ordered_quantity !== null ? ` · 订购 ${item.ordered_quantity}${item.unit_snapshot}` : ''}
                        </p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
                          <span>下单：{formatShortTime(item.ordered_at)}</span>
                          <span>最晚到货：{formatShortTime(item.deadline_at)}</span>
                          {active ? (
                            <span className={item.status === 'overdue_pending' ? 'font-bold text-red-700' : 'font-semibold text-brand-700'}>
                              {deadlineCountdownText(item.deadline_at)}
                            </span>
                          ) : null}
                          {item.delay_count > 0 ? <span>已顺延 {item.delay_count} 次</span> : null}
                        </p>
                      </div>
                      <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                    </div>

                    {item.resolution_note ? (
                      <p className="mt-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600">
                        处理说明：{item.resolution_note}{item.resolved_by_name ? `（${item.resolved_by_name}）` : ''}
                      </p>
                    ) : null}

                    {item.matched_arrival_report_id ? (
                      <div className="mt-2">
                        <Link className="inline-flex items-center gap-1 text-xs font-bold text-brand-700 hover:underline" to={`/app/admin/arrivals/${item.matched_arrival_report_id}`}>
                          <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          查看核销到货单 {item.matched_arrival_report_no ?? ''}
                        </Link>
                      </div>
                    ) : null}

                    {active ? (
                      <div className="mt-2.5 flex flex-wrap gap-2 border-t border-slate-100 pt-2.5">
                        {item.status === 'cancel_requested' ? (
                          <>
                            <button
                              className="ui-button-primary min-h-8 px-3 text-xs"
                              disabled={busyItemId === item.id}
                              onClick={() => void handleAdminReview(item, 'approve_cancel')}
                              type="button"
                            >
                              同意关闭（确认未到/退订）
                            </button>
                            <button
                              className="ui-button-secondary min-h-8 px-3 text-xs text-amber-800"
                              disabled={busyItemId === item.id}
                              onClick={() => void handleAdminReview(item, 'reject_cancel')}
                              type="button"
                            >
                              驳回，继续追查到货
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              className="ui-button-secondary min-h-8 px-3 text-xs text-brand-700"
                              disabled={busyItemId === item.id}
                              onClick={() => void handleAdminReview(item, 'mark_received')}
                              type="button"
                            >
                              手动标为已到货
                            </button>
                            <button
                              className="ui-button-secondary min-h-8 px-3 text-xs text-slate-600"
                              disabled={busyItemId === item.id}
                              onClick={() => void handleAdminReview(item, 'force_close')}
                              type="button"
                            >
                              取消/关闭追踪
                            </button>
                          </>
                        )}
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          ) : null}
        </>
      ) : null}

      {tab === 'register' ? (
        <>
          <SectionCard className="p-3.5 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">管理员自主订货补漏登记（仅做在途追踪）</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  自动识别「门店管家」长截图（最长 {settings.mendian_guanjia_in_transit_days} 天到货）或淘宝/电商订单（最长 {settings.default_in_transit_days} 天到货），不强求数量。
                </p>
              </div>
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <label className="text-xs font-semibold text-slate-600">
                目标门店
                <select className="ui-input mt-1 min-h-10 text-sm" onChange={(e) => setRegisterStoreId(e.target.value)} value={registerStoreId}>
                  {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
              <div className="flex items-end">
                <SegmentedControl
                  className="w-full grid-cols-3"
                  items={[
                    { active: registerMode === 'screenshot', label: '截图解析', onClick: () => setRegisterMode('screenshot') },
                    { active: registerMode === 'text', label: '文本解析', onClick: () => setRegisterMode('text') },
                    { active: registerMode === 'manual', label: '手动勾选', onClick: () => setRegisterMode('manual') },
                  ]}
                />
              </div>
            </div>

            {registerSuccess ? <FeedbackBanner className="mt-3" tone="info">{registerSuccess}</FeedbackBanner> : null}
            {parseError ? <FeedbackBanner className="mt-3" tone="danger">{parseError}</FeedbackBanner> : null}

            {registerMode === 'screenshot' ? (
              <div className="mt-3 space-y-3">
                <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-brand-300 bg-brand-50/40 p-4 text-center transition hover:bg-brand-50">
                  <Camera className="h-6 w-6 text-brand-700" aria-hidden="true" />
                  <span className="text-sm font-bold text-brand-800">{parsing ? '正在解析订单截图…' : '点击上传订货截图（支持门店管家超长截图）'}</span>
                  <span className="text-[11px] text-slate-500">系统会自动切分长图保持文字清晰，自动识别「门店管家（6天）」或「淘宝/电商（4天）」</span>
                  <input
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    disabled={parsing || !registerStoreId}
                    onChange={(event) => {
                      void handleScreenshotUpload(event.target.files?.[0]);
                      event.currentTarget.value = '';
                    }}
                    type="file"
                  />
                </label>
                {parseStatusText ? (
                  <p className="flex items-center gap-1.5 rounded-lg bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700">
                    <Clock3 className="h-3.5 w-3.5 shrink-0 text-brand-600" aria-hidden="true" />
                    {parseStatusText}
                  </p>
                ) : null}
              </div>
            ) : null}

            {registerMode === 'text' ? (
              <div className="mt-3 space-y-2.5">
                <textarea
                  className="ui-input min-h-28 py-2.5 text-sm"
                  onChange={(e) => setOrderTextInput(e.target.value)}
                  placeholder="直接粘贴门店管家、淘宝或微信订货清单文本，系统自动提取品名、编码并判断到货天数…"
                  value={orderTextInput}
                />
                <button
                  className="ui-button-primary min-h-10 w-full text-sm"
                  disabled={parsing || !orderTextInput.trim() || !registerStoreId}
                  onClick={() => void handleTextParse()}
                  type="button"
                >
                  <FileText className="h-4 w-4" aria-hidden="true" />
                  {parsing ? '正在智能解析…' : '解析文本并匹配货品库'}
                </button>
              </div>
            ) : null}

            {registerMode !== 'manual' && parsedRows.length > 0 ? (
              <div className="mt-4 space-y-3 border-t border-slate-100 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-brand-50/70 p-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-brand-900">
                        识别渠道：{parsedPlatformLabel || ORDER_PLATFORM_LABELS[parsedPlatform]}
                      </span>
                      <StatusBadge tone={parsedPlatform === 'mendian_guanjia' ? 'success' : 'neutral'}>
                        {parsedPlatform === 'mendian_guanjia' ? `门店管家 · 最长 ${parsedExpectedDays} 天` : `普通/电商 · 最长 ${parsedExpectedDays} 天`}
                      </StatusBadge>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600">
                      共识别 {parsedRows.length} 项，已勾选 {parsedRows.filter((r) => r.checked).length} 项（可手工改渠道/天数或修正货品匹配）
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      className="ui-input min-h-8 py-1 text-xs"
                      onChange={(e) => {
                        const next = e.target.value as OrderPlatformCode;
                        setParsedPlatform(next);
                        setParsedExpectedDays(
                          next === 'mendian_guanjia'
                            ? settings.mendian_guanjia_in_transit_days
                            : settings.default_in_transit_days,
                        );
                      }}
                      value={parsedPlatform}
                    >
                      <option value="mendian_guanjia">门店管家（{settings.mendian_guanjia_in_transit_days}天）</option>
                      <option value="taobao_ecommerce">淘宝/电商（{settings.default_in_transit_days}天）</option>
                      <option value="other">其他渠道（{settings.default_in_transit_days}天）</option>
                    </select>
                    <label className="inline-flex items-center gap-1 text-xs text-slate-600">
                      期限
                      <input
                        className="ui-input min-h-8 w-14 py-1 text-center text-xs"
                        max={30}
                        min={1}
                        onChange={(e) => setParsedExpectedDays(Math.max(1, Math.min(30, Number(e.target.value) || 4)))}
                        type="number"
                        value={parsedExpectedDays}
                      />
                      天
                    </label>
                  </div>
                </div>

                <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                  {parsedRows.map((row) => (
                    <div
                      className={`rounded-xl border p-2.5 text-xs ${row.checked ? 'border-brand-200 bg-white' : 'border-slate-200 bg-slate-50 opacity-70'}`}
                      key={row.key}
                    >
                      <div className="flex items-start gap-2">
                        <button
                          className={`mt-0.5 shrink-0 ${row.checked ? 'text-brand-600' : 'text-slate-300'}`}
                          onClick={() => setParsedRows((curr) => curr.map((r) => (r.key === row.key ? { ...r, checked: !r.checked } : r)))}
                          type="button"
                        >
                          {row.checked ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <b className="text-slate-900">{row.matchedProductName || row.name}</b>
                            {row.productCode ? <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">{row.productCode}</span> : null}
                            <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${row.matchedProductId ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                              {row.matchConfidence === 'exact_code'
                                ? '编码匹配'
                                : row.matchConfidence === 'exact_name'
                                  ? '品名匹配'
                                  : row.matchConfidence === 'fuzzy'
                                    ? '模糊匹配'
                                    : '未匹配目录'}
                            </span>
                          </div>
                          {row.matchedProductName && row.matchedProductName !== row.name ? (
                            <p className="mt-0.5 text-[11px] text-slate-400">截图原名：{row.name}</p>
                          ) : null}
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {row.matchedSpec || row.spec || '无规格'}
                            {row.quantity !== null ? ` · 参考数量 ${row.quantity}${row.unit}` : ''}
                          </p>
                          {!row.matchedProductId ? (
                            <select
                              className="ui-input mt-1.5 min-h-8 py-1 text-xs"
                              onChange={(e) => {
                                const pid = e.target.value || null;
                                const prod = storeProducts.find((p) => p.id === pid);
                                setParsedRows((curr) => curr.map((r) => (r.key === row.key ? {
                                  ...r,
                                  matchConfidence: prod ? 'exact_name' : 'unmatched',
                                  matchedProductId: prod?.id ?? null,
                                  matchedProductName: prod?.name ?? null,
                                  matchedSpec: prod?.spec ?? r.spec,
                                  matchedUnit: prod?.count_unit ?? r.unit,
                                } : r)));
                              }}
                              value={row.matchedProductId ?? ''}
                            >
                              <option value="">保留原名登记（也可点此关联店内已有货品）</option>
                              {storeProducts.map((p) => (
                                <option key={p.id} value={p.id}>{p.name}{p.is_active ? '' : '（已归档）'}</option>
                              ))}
                            </select>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <button
                  className="ui-button-primary min-h-11 w-full"
                  disabled={registerBusy || parsedRows.filter((r) => r.checked).length === 0}
                  onClick={() => void submitParsedInTransit()}
                  type="button"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  {registerBusy ? '正在登记在途…' : `确认登记 ${parsedRows.filter((r) => r.checked).length} 项为在途货品`}
                </button>
              </div>
            ) : null}

            {registerMode === 'manual' ? (
              <div className="mt-3 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  {(['taobao_ecommerce', 'mendian_guanjia', 'general'] as OrderPlatformCode[]).map((code) => {
                    const d = code === 'mendian_guanjia' ? settings.mendian_guanjia_in_transit_days : settings.default_in_transit_days;
                    return (
                      <button
                        className={`rounded-full px-3 py-1 text-xs font-bold ${manualPlatform === code ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600'}`}
                        key={code}
                        onClick={() => {
                          setManualPlatform(code);
                          setManualDays(d);
                        }}
                        type="button"
                      >
                        {ORDER_PLATFORM_LABELS[code]}（{d}天）
                      </button>
                    );
                  })}
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                  <input
                    className="ui-input min-h-10 pl-9 text-sm"
                    onChange={(e) => setManualSearch(e.target.value)}
                    placeholder="搜索门店货品名称或编码…"
                    value={manualSearch}
                  />
                </div>
                <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                  {filteredManualProducts.map((product) => {
                    const checked = manualSelectedIds.includes(product.id);
                    return (
                      <button
                        className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-xs transition ${checked ? 'border-brand-400 bg-brand-50/60' : 'border-slate-200 bg-white'}`}
                        key={product.id}
                        onClick={() => setManualSelectedIds((curr) => (curr.includes(product.id) ? curr.filter((id) => id !== product.id) : [...curr, product.id]))}
                        type="button"
                      >
                        <span className={checked ? 'text-brand-600' : 'text-slate-300'}>
                          {checked ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <b className="block truncate text-slate-900">{product.name}</b>
                          <span className="block truncate text-[11px] text-slate-500">{product.spec || '无规格'} · {product.count_unit}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
                <button
                  className="ui-button-primary min-h-11 w-full"
                  disabled={registerBusy || manualSelectedIds.length === 0}
                  onClick={() => void submitManualInTransit()}
                  type="button"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {registerBusy ? '正在登记…' : `手动登记 ${manualSelectedIds.length} 项为在途（${manualDays}天）`}
                </button>
              </div>
            ) : null}
          </SectionCard>
        </>
      ) : null}

      {tab === 'settings' ? (
        <>
          <SectionCard className="p-4">
            <div className="flex items-center gap-2">
              <Settings className="h-4 w-4 text-brand-700" aria-hidden="true" />
              <h2 className="text-sm font-bold text-slate-900">在途到货周期与自动扣分规则设置</h2>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-slate-700">
                淘宝/电商及常规订货最晚到货天数（天）
                <input
                  className="ui-input mt-1"
                  max={30}
                  min={1}
                  onChange={(e) => setSettingsForm((c) => ({ ...c, default_in_transit_days: Math.max(1, Math.min(30, Number(e.target.value) || 4)) }))}
                  type="number"
                  value={settingsForm.default_in_transit_days}
                />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                门店管家订货最晚到货天数（天）
                <input
                  className="ui-input mt-1"
                  max={30}
                  min={1}
                  onChange={(e) => setSettingsForm((c) => ({ ...c, mendian_guanjia_in_transit_days: Math.max(1, Math.min(30, Number(e.target.value) || 6)) }))}
                  type="number"
                  value={settingsForm.mendian_guanjia_in_transit_days}
                />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                员工申报物流延迟单次顺延天数（天）
                <input
                  className="ui-input mt-1"
                  max={14}
                  min={1}
                  onChange={(e) => setSettingsForm((c) => ({ ...c, delay_extension_days: Math.max(1, Math.min(14, Number(e.target.value) || 2)) }))}
                  type="number"
                  value={settingsForm.delay_extension_days}
                />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                单名员工自然月库存自动扣分封顶（分，满分纪律分15）
                <input
                  className="ui-input mt-1"
                  max={15}
                  min={1}
                  onChange={(e) => setSettingsForm((c) => ({ ...c, monthly_penalty_cap: Math.max(1, Math.min(15, Number(e.target.value) || 10)) }))}
                  step="0.5"
                  type="number"
                  value={settingsForm.monthly_penalty_cap}
                />
              </label>
            </div>
            <label className="mt-3 flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
              <span className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
                启用方案 B：确认失误/漏登到货时自动静默写入绩效扣分（员工点货端不展示）
              </span>
              <input
                checked={settingsForm.auto_penalty_enabled}
                className="h-4 w-4 accent-brand-600"
                onChange={(e) => setSettingsForm((c) => ({ ...c, auto_penalty_enabled: e.target.checked }))}
                type="checkbox"
              />
            </label>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              {settingsMessage ? <p className="text-xs font-semibold text-brand-700">{settingsMessage}</p> : <span />}
              <button className="ui-button-primary min-h-9 px-4 text-xs" disabled={savingSettings} onClick={() => void saveSettings()} type="button">
                {savingSettings ? '保存中…' : '保存规则设置'}
              </button>
            </div>
          </SectionCard>

          <AdminAccountabilitySection storeId={selectedStoreId || null} title="全门店库存绩效自动扣分台账" />
        </>
      ) : null}
    </PageShell>
  );
}
