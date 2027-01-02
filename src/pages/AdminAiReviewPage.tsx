import { Bot, Camera, CheckCircle2, KeyRound, RefreshCw, Sliders, Sparkles, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { PageShell } from '../components/layout/PageShell';
import { ErrorState, LoadingState, StatusBadge } from '../components/ui/Feedback';
import { SectionCard, SectionHeader } from '../components/ui/Surface';
import { useAuth } from '../features/auth/AuthContext';
import type { InventoryAiSettings } from '../features/inventory-analytics/periodCalculator';
import { supabase } from '../lib/supabase';
import {
  listAiProviderModels,
  loadAiProviderConfig,
  saveAiProviderConfig,
  saveAiVisionConfig,
  type AiProviderConfig,
} from '../services/ai-review.service';
import {
  defaultInventoryAiSettings,
  loadInventoryCalibrationOverview,
  saveInventoryAiSettings,
  triggerStoreInventoryCalibration,
  type InventoryCalibrationOverview,
} from '../services/inventory-analytics.service';

const formatTime = (value: string | null) => {
  if (!value) return '尚未标定';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN');
};

export function AdminAiReviewPage() {
  const auth = useAuth();
  const [providerConfig, setProviderConfig] = useState<AiProviderConfig | null>(null);
  const [providerForm, setProviderForm] = useState({
    apiKey: '',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
  });
  const [visionForm, setVisionForm] = useState({
    visionApiKey: '',
    visionBaseUrl: '',
    visionModel: '',
  });
  const [savingVision, setSavingVision] = useState(false);
  const [visionMessage, setVisionMessage] = useState('');
  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [savingProvider, setSavingProvider] = useState(false);
  const [providerMessage, setProviderMessage] = useState('');

  const [overview, setOverview] = useState<InventoryCalibrationOverview | null>(null);
  const [settingsForm, setSettingsForm] = useState<InventoryAiSettings>(defaultInventoryAiSettings);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState('');
  const [calibratingStoreId, setCalibratingStoreId] = useState<string | null>(null);
  const [calibrationMessage, setCalibrationMessage] = useState('');

  const loadAll = useCallback(async () => {
    if (!supabase || auth.profile?.role !== 'admin') return;
    setPhase('loading');
    setErrorMessage('');
    try {
      const [provider, nextOverview] = await Promise.all([
        loadAiProviderConfig(supabase),
        loadInventoryCalibrationOverview(supabase),
      ]);
      setProviderConfig(provider);
      setProviderForm((current) => ({
        ...current,
        baseUrl: provider.baseUrl || 'https://api.deepseek.com',
        model: provider.model || 'deepseek-chat',
      }));
      setVisionForm({
        visionApiKey: '',
        visionBaseUrl: provider.visionBaseUrl ?? '',
        visionModel: provider.visionModel ?? '',
      });
      setOverview(nextOverview);
      setSettingsForm(nextOverview.settings);
      setPhase('ready');
    } catch (error) {
      setPhase('error');
      setErrorMessage(error instanceof Error ? error.message : '加载 AI 盘点分析配置失败。');
    }
  }, [auth.profile?.role]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const saveProvider = async () => {
    if (!supabase) return;
    setSavingProvider(true);
    setProviderMessage('');
    try {
      const saved = await saveAiProviderConfig(supabase, {
        apiKey: providerForm.apiKey.trim() || null,
        baseUrl: providerForm.baseUrl.trim(),
        model: providerForm.model.trim(),
      });
      setProviderConfig(saved);
      setProviderForm((current) => ({ ...current, apiKey: '' }));
      setProviderMessage('API Key 与模型配置已保存。');
    } catch (error) {
      setProviderMessage(error instanceof Error ? error.message : '保存 API 配置失败。');
    } finally {
      setSavingProvider(false);
    }
  };

  const clearApiKey = async () => {
    if (!supabase) return;
    setSavingProvider(true);
    setProviderMessage('');
    try {
      const saved = await saveAiProviderConfig(supabase, {
        baseUrl: providerForm.baseUrl.trim(),
        clearApiKey: true,
        model: providerForm.model.trim(),
      });
      setProviderConfig(saved);
      setProviderMessage('API Key 已清除。');
    } catch (error) {
      setProviderMessage(error instanceof Error ? error.message : '清除 API Key 失败。');
    } finally {
      setSavingProvider(false);
    }
  };

  const saveVision = async () => {
    if (!supabase) return;
    setSavingVision(true);
    setVisionMessage('');
    try {
      const saved = await saveAiVisionConfig(supabase, {
        visionApiKey: visionForm.visionApiKey.trim() || null,
        visionBaseUrl: visionForm.visionBaseUrl.trim() || null,
        visionModel: visionForm.visionModel.trim() || null,
      });
      setProviderConfig(saved);
      setVisionForm((current) => ({ ...current, visionApiKey: '' }));
      setVisionMessage('视觉识图模型配置已保存（订货截图解析将优先使用此配置）。');
    } catch (error) {
      setVisionMessage(error instanceof Error ? error.message : '保存视觉模型配置失败。');
    } finally {
      setSavingVision(false);
    }
  };

  const clearVision = async () => {
    if (!supabase) return;
    setSavingVision(true);
    setVisionMessage('');
    try {
      const saved = await saveAiVisionConfig(supabase, { clearAll: true });
      setProviderConfig(saved);
      setVisionForm({ visionApiKey: '', visionBaseUrl: '', visionModel: '' });
      setVisionMessage('已恢复为复用上方主模型配置。');
    } catch (error) {
      setVisionMessage(error instanceof Error ? error.message : '重置视觉模型配置失败。');
    } finally {
      setSavingVision(false);
    }
  };

  const fetchModels = async () => {
    if (!supabase) return;
    setLoadingModels(true);
    setProviderMessage('');
    try {
      const models = await listAiProviderModels(supabase);
      setModelOptions(models);
      setProviderForm((current) => ({
        ...current,
        model: models.includes(current.model) ? current.model : (models[0] ?? current.model),
      }));
      setProviderMessage(models.length > 0 ? `已获取 ${models.length} 个可用模型，请选择后保存。` : '接口未返回模型列表，可手动填写模型名称。');
    } catch (error) {
      setProviderMessage(error instanceof Error ? error.message : '获取模型列表失败，请确认已保存有效的 API Key 与接口地址。');
    } finally {
      setLoadingModels(false);
    }
  };

  const persistSettings = async (next: InventoryAiSettings) => {
    if (!supabase) return;
    setSettingsForm(next);
    setSavingSettings(true);
    setSettingsMessage('');
    try {
      const saved = await saveInventoryAiSettings(supabase, {
        anomalyAlertsEnabled: next.anomaly_alerts_enabled,
        calibrationCycleInterval: next.calibration_cycle_interval,
        itemAiAnalysisEnabled: next.item_ai_analysis_enabled,
        minCalibrationDays: next.min_calibration_days,
        periodicCalibrationEnabled: next.periodic_calibration_enabled,
      });
      setSettingsForm(saved);
      setSettingsMessage('功能开关与标定周期已保存。');
    } catch (error) {
      setSettingsMessage(error instanceof Error ? error.message : '保存功能开关失败。');
    } finally {
      setSavingSettings(false);
    }
  };

  const runManualCalibration = async (storeId: string, storeName: string) => {
    if (!supabase || calibratingStoreId) return;
    setCalibratingStoreId(storeId);
    setCalibrationMessage('');
    try {
      const result = await triggerStoreInventoryCalibration(supabase, { force: true, storeId });
      if (result.status === 'succeeded') {
        setCalibrationMessage(`${storeName} 标定完成：更新 ${result.calibratedCount} 项物料基准${result.totalTokens ? `（消耗 ${result.totalTokens} tokens）` : ''}。`);
      } else {
        setCalibrationMessage(`${storeName}：${result.reason || result.summary || '本次已跳过。'}`);
      }
      await loadAll();
    } catch (error) {
      setCalibrationMessage(error instanceof Error ? error.message : `${storeName} 规则标定失败。`);
    } finally {
      setCalibratingStoreId(null);
    }
  };

  return (
    <PageShell
      action={
        <button aria-label="刷新配置" className="ui-icon-button" onClick={() => void loadAll()} type="button">
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </button>
      }
      backTo="/app/workbench"
      contentGapClassName="gap-3"
      eyebrow="门店运营系统 · 管理员"
      title="AI 盘点分析"
    >
      <section className="rounded-xl border border-brand-200 bg-brand-50/70 p-3.5 text-xs leading-5 text-brand-950">
        <b>货品盘点统计与异常诊断专用工作台</b>
        <p className="mt-1 text-brand-900/80">
          基础周期到货、单位换算、预估消耗、日均用量与异常预警全部由本地规则脚本零 Token 计算；大语言模型仅用于「点击单品卡片后的深入分析/追问」与「按周期低频标定销量合理区间」。
        </p>
      </section>

      {phase === 'loading' ? <LoadingState label="正在加载 AI 盘点分析配置" /> : null}
      {phase === 'error' ? <ErrorState message={errorMessage} onRetry={() => void loadAll()} /> : null}

      {phase === 'ready' ? (
        <>
          {/* 1. API Key & Model Config */}
          <SectionCard className="p-4">
            <SectionHeader
              action={
                <StatusBadge tone={providerConfig?.apiKeyConfigured ? 'success' : 'warning'}>
                  {providerConfig?.apiKeyConfigured ? `已配置 · 尾号 ${providerConfig.apiKeyLast4}` : '未配置 Key'}
                </StatusBadge>
              }
              description="支持任意 OpenAI 兼容接口（如 DeepSeek、通义千问、OpenAI 等）。Key 仅存服务端受保护表，前端不回显明文。"
              icon={KeyRound}
              title="大模型 API Key 配置"
            />

            <div className="mt-3 space-y-2.5">
              <label className="block text-xs font-semibold text-slate-600">
                接口地址 Base URL
                <input
                  className="ui-input mt-1"
                  onChange={(event) => setProviderForm((current) => ({ ...current, baseUrl: event.target.value }))}
                  placeholder="https://api.deepseek.com"
                  value={providerForm.baseUrl}
                />
              </label>

              <div className="grid gap-2.5 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-slate-600">
                  API Key
                  <input
                    className="ui-input mt-1"
                    onChange={(event) => setProviderForm((current) => ({ ...current, apiKey: event.target.value }))}
                    placeholder={providerConfig?.apiKeyConfigured ? `已配置，尾号 ${providerConfig.apiKeyLast4}（留空保持不变）` : '请输入 API Key'}
                    type="password"
                    value={providerForm.apiKey}
                  />
                </label>

                <label className="block text-xs font-semibold text-slate-600">
                  模型名称
                  {modelOptions.length > 0 ? (
                    <select
                      className="ui-input mt-1 min-h-10 text-sm"
                      onChange={(event) => setProviderForm((current) => ({ ...current, model: event.target.value }))}
                      value={providerForm.model}
                    >
                      {modelOptions.map((model) => (
                        <option key={model} value={model}>{model}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className="ui-input mt-1"
                      onChange={(event) => setProviderForm((current) => ({ ...current, model: event.target.value }))}
                      placeholder="例如 deepseek-chat"
                      value={providerForm.model}
                    />
                  )}
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button className="ui-button-primary min-h-9 px-3.5 text-xs" disabled={savingProvider} onClick={() => void saveProvider()} type="button">
                  {savingProvider ? '保存中…' : '保存 API 配置'}
                </button>
                <button className="ui-button-secondary min-h-9 px-3 text-xs" disabled={savingProvider || loadingModels} onClick={() => void fetchModels()} type="button">
                  {loadingModels ? '获取中…' : '获取模型列表'}
                </button>
                {providerConfig?.apiKeyConfigured ? (
                  <button className="ui-button-secondary min-h-9 border-red-200 px-3 text-xs text-red-700" disabled={savingProvider} onClick={() => void clearApiKey()} type="button">
                    清除 Key
                  </button>
                ) : null}
              </div>
              {providerMessage ? <p className="text-xs font-medium text-brand-700">{providerMessage}</p> : null}
            </div>
          </SectionCard>

          {/* 1b. Optional Vision Model Config for Order Screenshot Parsing */}
          <SectionCard className="p-4">
            <SectionHeader
              action={
                <StatusBadge tone={providerConfig?.visionModel || providerConfig?.visionApiKeyConfigured ? 'success' : 'neutral'}>
                  {providerConfig?.visionModel ? `独立模型 · ${providerConfig.visionModel}` : '默认复用主模型'}
                </StatusBadge>
              }
              description="选填：用于「在途补录 · 订货截图自动解析」（支持门店管家/淘宝长截图）。若主模型不支持识图，可在此单独填支持视觉的 OpenAI 兼容接口（如通义千问 qwen-vl-max、豆包视觉、Gemini 等）。"
              icon={Camera}
              title="截图识别（视觉）模型配置（选填）"
            />
            <div className="mt-3 space-y-2.5">
              <label className="block text-xs font-semibold text-slate-600">
                视觉接口地址 Base URL（留空复用主接口）
                <input
                  className="ui-input mt-1"
                  onChange={(event) => setVisionForm((current) => ({ ...current, visionBaseUrl: event.target.value }))}
                  placeholder="例如 https://dashscope.aliyuncs.com/compatible-mode/v1"
                  value={visionForm.visionBaseUrl}
                />
              </label>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-slate-600">
                  视觉 API Key（留空复用主 Key）
                  <input
                    className="ui-input mt-1"
                    onChange={(event) => setVisionForm((current) => ({ ...current, visionApiKey: event.target.value }))}
                    placeholder={providerConfig?.visionApiKeyConfigured ? `已单独配置，尾号 ${providerConfig.visionApiKeyLast4}` : '留空则复用上方主 Key'}
                    type="password"
                    value={visionForm.visionApiKey}
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-600">
                  视觉模型名称（留空复用主模型）
                  <input
                    className="ui-input mt-1"
                    onChange={(event) => setVisionForm((current) => ({ ...current, visionModel: event.target.value }))}
                    placeholder="例如 qwen-vl-max / gpt-4o-mini"
                    value={visionForm.visionModel}
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button className="ui-button-primary min-h-9 px-3.5 text-xs" disabled={savingVision} onClick={() => void saveVision()} type="button">
                  {savingVision ? '保存中…' : '保存视觉模型配置'}
                </button>
                {(providerConfig?.visionModel || providerConfig?.visionBaseUrl || providerConfig?.visionApiKeyConfigured) ? (
                  <button className="ui-button-secondary min-h-9 px-3 text-xs" disabled={savingVision} onClick={() => void clearVision()} type="button">
                    恢复复用主模型
                  </button>
                ) : null}
              </div>
              {visionMessage ? <p className="text-xs font-medium text-brand-700">{visionMessage}</p> : null}
            </div>
          </SectionCard>

          {/* 2. Feature Switches & Periodic Calibration Cycle */}
          <SectionCard className="p-4">
            <SectionHeader
              description="所有开关即时生效。日常盘点统计与异常标注不消耗任何 Token。"
              icon={Sliders}
              title="盘点分析功能开关"
            />

            <div className="mt-3 divide-y divide-slate-100">
              <ToggleRow
                checked={settingsForm.anomaly_alerts_enabled}
                description="管理员审阅盘点单及关联点货清单时，对消耗为负、疑单位填错或超出标定区间的货品进行红/橙色预警高亮（纯脚本，零 Token）。"
                disabled={savingSettings}
                label="盘点单异常颜色提醒"
                onToggle={() => void persistSettings({ ...settingsForm, anomaly_alerts_enabled: !settingsForm.anomaly_alerts_enabled })}
              />

              <ToggleRow
                checked={settingsForm.item_ai_analysis_enabled}
                description="点击盘点单任意货品卡片后，支持按需调用 AI 仅分析该单品数据，并在对话框内继续追问、自动拉取历史盘点/到货/营收数据。"
                disabled={savingSettings}
                label="货品卡片 AI 深入分析与追问"
                onToggle={() => void persistSettings({ ...settingsForm, item_ai_analysis_enabled: !settingsForm.item_ai_analysis_enabled })}
              />

              <ToggleRow
                checked={settingsForm.periodic_calibration_enabled}
                description="按设定盘点周期自动调用一次轻量 AI，根据各物料与门店营收的历史关系标定本地脚本的合理消耗区间（严格控频节约 Token）。"
                disabled={savingSettings}
                label="定期 AI 销量标定计算脚本"
                onToggle={() => void persistSettings({ ...settingsForm, periodic_calibration_enabled: !settingsForm.periodic_calibration_enabled })}
              />
            </div>

            <div className="mt-3 grid gap-2.5 rounded-xl bg-slate-50 p-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-slate-700">
                自动标定周期（每隔几次盘点标定一次）
                <input
                  className="ui-input mt-1 bg-white"
                  max={24}
                  min={1}
                  onChange={(event) => setSettingsForm((current) => ({ ...current, calibration_cycle_interval: Math.max(1, Math.min(24, Number(event.target.value) || 4)) }))}
                  type="number"
                  value={settingsForm.calibration_cycle_interval}
                />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                最短标定间隔（天）
                <input
                  className="ui-input mt-1 bg-white"
                  max={180}
                  min={3}
                  onChange={(event) => setSettingsForm((current) => ({ ...current, min_calibration_days: Math.max(3, Math.min(180, Number(event.target.value) || 14)) }))}
                  type="number"
                  value={settingsForm.min_calibration_days}
                />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
                <p className="text-[11px] text-slate-500">
                  建议每 4 个盘点周期（约 1 个月）标定一次，既保持销量相关性准确又显著节约 Token。
                </p>
                <button
                  className="ui-button-secondary min-h-8 px-3 text-xs"
                  disabled={savingSettings}
                  onClick={() => void persistSettings(settingsForm)}
                  type="button"
                >
                  {savingSettings ? '保存中…' : '保存周期参数'}
                </button>
              </div>
            </div>
            {settingsMessage ? <p className="mt-2 text-xs font-medium text-brand-700">{settingsMessage}</p> : null}
          </SectionCard>

          {/* 3. Store Calibration Status & Manual Trigger */}
          <SectionCard className="p-4">
            <SectionHeader
              description="查看各门店当前规则脚本的标定覆盖情况与 Token 用量，可随时手动触发一次标定。"
              icon={Sparkles}
              title="门店异常诊断脚本标定"
            />

            {calibrationMessage ? (
              <p className="mt-3 rounded-xl bg-brand-50 px-3 py-2 text-xs font-semibold text-brand-900">{calibrationMessage}</p>
            ) : null}

            <div className="mt-3 space-y-2.5">
              {(overview?.stores ?? []).map((store) => (
                <article className="rounded-xl border border-slate-200 bg-white p-3" key={store.store_id}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-slate-900">{store.store_name}</h3>
                      <p className="mt-1 text-xs text-slate-500 tabular-nums">
                        已标定 {store.ai_benchmark_count} 项物料 · 距上次标定 {store.cycles_since_last} 次盘点 · 累计 {store.total_tokens_used} tokens
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        上次标定：{formatTime(store.last_calibrated_at)}
                        {store.last_summary ? ` · ${store.last_summary}` : ''}
                      </p>
                    </div>
                    <button
                      className="ui-button-primary min-h-9 shrink-0 px-3 text-xs"
                      disabled={Boolean(calibratingStoreId) || !providerConfig?.apiKeyConfigured}
                      onClick={() => void runManualCalibration(store.store_id, store.store_name)}
                      type="button"
                    >
                      <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                      {calibratingStoreId === store.store_id ? '正在标定…' : '立即标定一次'}
                    </button>
                  </div>
                </article>
              ))}
              {(overview?.stores ?? []).length === 0 ? (
                <p className="text-xs text-slate-500">当前账号暂无授权门店。</p>
              ) : null}
            </div>

            {(overview?.recent_runs ?? []).length > 0 ? (
              <div className="mt-4 border-t border-slate-100 pt-3">
                <p className="text-xs font-bold text-slate-700">最近标定记录</p>
                <ul className="mt-2 space-y-1.5 text-xs">
                  {overview!.recent_runs.slice(0, 6).map((run) => (
                    <li className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5" key={run.id}>
                      <span className="flex min-w-0 items-center gap-1.5">
                        {run.status === 'succeeded'
                          ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                          : <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />}
                        <span className="truncate text-slate-700">
                          {run.store_name} · {run.summary || (run.error_message ?? run.status)}
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] text-slate-400 tabular-nums">
                        {run.total_tokens ? `${run.total_tokens}t · ` : ''}{run.created_at.slice(5, 16).replace('T', ' ')}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </SectionCard>
        </>
      ) : null}
    </PageShell>
  );
}

function ToggleRow({
  checked,
  description,
  disabled,
  label,
  onToggle,
}: {
  checked: boolean;
  description: string;
  disabled: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <p className="text-sm font-bold text-slate-900">{label}</p>
        <p className="mt-0.5 text-xs leading-5 text-slate-500">{description}</p>
      </div>
      <button
        aria-pressed={checked}
        className={`mt-0.5 min-h-8 shrink-0 rounded-full px-3 text-xs font-bold transition ${checked ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-700'}`}
        disabled={disabled}
        onClick={onToggle}
        type="button"
      >
        {checked ? '已开启' : '已关闭'}
      </button>
    </div>
  );
}
