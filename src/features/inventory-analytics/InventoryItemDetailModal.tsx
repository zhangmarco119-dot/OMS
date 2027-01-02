import { AlertTriangle, Bot, CheckCircle2, ChevronRight, Info, PackageCheck, Send, Sparkles, TrendingUp, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { supabase } from '../../lib/supabase';
import { useOverlayBackGuard } from '../../lib/useOverlayBackGuard';
import {
  analyzeInventoryItemWithAi,
  formatCompactArrivalText,
  type InventoryAiChatMessage,
} from '../../services/inventory-analytics.service';
import type { InventoryAiSettings } from './periodCalculator';
import { ProductInventoryTrendChart } from './ProductInventoryTrendChart';
import type { InventoryItemInsight } from './useInventoryPeriodInsights';
import { formatCompactQty } from './unitConversion';

interface InventoryItemDetailModalProps {
  insight: InventoryItemInsight | null;
  isAdmin: boolean;
  onClose: () => void;
  open: boolean;
  settings: InventoryAiSettings;
  staffNote?: string | null;
  storeId: string;
  taskId?: string | null;
}

const formatShortDateTime = (iso: string | null | undefined) => {
  if (!iso) return '未记录';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('zh-CN', {
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    month: '2-digit',
  }).format(date);
};

const QUICK_QUESTIONS = [
  '查近几次盘点趋势，看这次是否异常',
  '查近60天到货明细，看有无漏记或作废',
  '结合期间每日营收分析用量是否合理',
  '查规格单位修改记录和订货历史',
];

export function InventoryItemDetailModal({
  insight,
  isAdmin,
  onClose,
  open,
  settings,
  staffNote,
  storeId,
  taskId,
}: InventoryItemDetailModalProps) {
  useOverlayBackGuard(open, onClose);

  const [messages, setMessages] = useState<InventoryAiChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiModel, setAiModel] = useState<string>('');

  const itemId = insight?.stats.itemId ?? '';
  useEffect(() => {
    setMessages([]);
    setInput('');
    setAiError(null);
    setAiLoading(false);
    setAiModel('');
  }, [itemId, open]);

  const livePoint = useMemo(() => {
    if (!insight || insight.stats.currentQuantity === null) return null;
    return {
      quantity: insight.stats.currentQuantity,
      submittedAt: new Date().toISOString(),
      submitterName: '本次盘点',
      taskId: taskId || '__live__',
    };
  }, [insight, taskId]);

  if (!open || !insight) return null;

  const { diagnosis, stats } = insight;
  const unit = stats.countUnit || '';

  const runInitialAi = async () => {
    if (!supabase || aiLoading) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const response = await analyzeInventoryItemWithAi(supabase, {
        diagnosis,
        messages: [],
        staffNote,
        stats,
        storeId,
        taskId,
      });
      setAiModel(response.model);
      setMessages([{
        content: response.reply,
        fetchedScopes: response.fetchedScopes,
        role: 'assistant',
        totalTokens: response.usage.totalTokens,
      }]);
    } catch (error) {
      setAiError(error instanceof Error ? error.message : 'AI 分析调用失败，请检查配置。');
    } finally {
      setAiLoading(false);
    }
  };

  const sendFollowUp = async (questionText?: string) => {
    const text = (questionText ?? input).trim();
    if (!text || !supabase || aiLoading) return;
    const nextUserMsg: InventoryAiChatMessage = { content: text, role: 'user' };
    const nextHistory = [...messages, nextUserMsg];
    setMessages(nextHistory);
    if (!questionText) setInput('');
    setAiLoading(true);
    setAiError(null);
    try {
      const response = await analyzeInventoryItemWithAi(supabase, {
        diagnosis,
        messages: nextHistory.map((m) => ({ content: m.content, role: m.role })),
        staffNote,
        stats,
        storeId,
        taskId,
      });
      if (response.model) setAiModel(response.model);
      setMessages((current) => [
        ...current,
        {
          content: response.reply,
          fetchedScopes: response.fetchedScopes,
          role: 'assistant',
          totalTokens: response.usage.totalTokens,
        },
      ]);
    } catch (error) {
      setAiError(error instanceof Error ? error.message : '追问失败，请重试。');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div
      aria-labelledby="inventory-item-detail-title"
      aria-modal="true"
      className="ui-dialog-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      role="dialog"
    >
      <div className="ui-dialog-panel flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden p-0">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-bold text-slate-900" id="inventory-item-detail-title">
                {stats.productName}
              </h2>
              {isAdmin && stats.productId ? (
                <Link
                  className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-bold text-brand-700 hover:bg-brand-100"
                  onClick={onClose}
                  to={`/app/admin/products/${stats.productId}?storeId=${encodeURIComponent(storeId)}`}
                >
                  货品详情
                  <ChevronRight className="h-3 w-3" aria-hidden="true" />
                </Link>
              ) : null}
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              规格：{stats.spec || '无规格'} · 盘点单位：{unit || '未设'}
              {stats.periodDays !== null ? ` · 盘点周期约 ${formatCompactQty(stats.periodDays, 1)} 天` : ''}
            </p>
          </div>
          <button
            aria-label="关闭货品统计详情"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600"
            onClick={onClose}
            type="button"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3.5">
          {/* Anomaly diagnostic alerts */}
          {diagnosis.flags.length > 0 ? (
            <div
              className={`rounded-xl border p-3 text-xs leading-5 ${
                diagnosis.severity === 'critical'
                  ? 'border-red-200 bg-red-50 text-red-900'
                  : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              <div className="flex items-center gap-1.5 font-bold">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{diagnosis.severity === 'critical' ? '规则诊断：高风险异常 / 高度怀疑登记错误' : '规则诊断：消耗异常提醒'}</span>
              </div>
              <ul className="mt-1.5 space-y-1">
                {diagnosis.flags.map((flag) => (
                  <li key={flag.code}>· {flag.explanation}</li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-semibold text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>规则脚本核对正常，未发现明显登记错误或消耗异常。</span>
            </div>
          )}

          {/* Core 4 KPIs */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <StatTile
              label="上期结存"
              sub={stats.prevCount ? formatShortDateTime(stats.prevCount.submittedAt) : '无上期记录'}
              value={stats.prevCount
                ? (stats.prevCount.converted
                  ? `${formatCompactQty(stats.prevCount.convertedQuantity)} ${unit}`
                  : `${formatCompactQty(stats.prevCount.rawQuantity)} ${stats.prevCount.rawUnit}`)
                : '首次'}
            />
            <StatTile
              label="周期到货"
              sub={`${stats.arrivalCount} 笔到货（按${unit || '盘点单位'}）`}
              tone={stats.hasUnconvertedArrivals ? 'warning' : 'brand'}
              value={`${formatCompactArrivalText(stats)}${stats.hasUnconvertedArrivals ? '' : ` ${unit}`}`}
            />
            <StatTile
              label="本期剩余"
              sub={stats.stockDelta !== null
                ? `较上期 ${stats.stockDelta >= 0 ? '+' : ''}${formatCompactQty(stats.stockDelta)}`
                : '本期盘点'}
              value={stats.currentQuantity !== null ? `${formatCompactQty(stats.currentQuantity)} ${unit}` : '未填写'}
            />
            <StatTile
              label="预估消耗"
              sub={stats.dailyConsumption !== null ? `日均 ${formatCompactQty(stats.dailyConsumption)} ${unit}/天` : '缺基准或未换算'}
              tone={stats.estimatedConsumption !== null && stats.estimatedConsumption < 0 ? 'danger' : 'neutral'}
              value={stats.estimatedConsumption !== null ? `${formatCompactQty(stats.estimatedConsumption)} ${unit}` : '—'}
            />
          </div>

          {/* Secondary derived operational metrics */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-slate-700">
              <TrendingUp className="h-3.5 w-3.5 text-brand-700" aria-hidden="true" />
              <span>经营关联与参考指标（脚本自动计算，零 Token）</span>
            </div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs sm:grid-cols-3">
              <div>
                <dt className="text-slate-500">预计可用天数</dt>
                <dd className={`mt-0.5 font-bold tabular-nums ${diagnosis.isLowStock ? 'text-amber-700' : 'text-slate-900'}`}>
                  {stats.estimatedDaysLeft !== null ? `约 ${formatCompactQty(stats.estimatedDaysLeft, 1)} 天` : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">同期门店营收</dt>
                <dd className="mt-0.5 font-bold tabular-nums text-slate-900">
                  {stats.periodRevenue.amount !== null ? `¥${Math.round(stats.periodRevenue.amount).toLocaleString('zh-CN')}` : '暂无'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">每万元营收消耗</dt>
                <dd className="mt-0.5 font-bold tabular-nums text-slate-900">
                  {stats.consumptionPer10kRevenue !== null ? `${formatCompactQty(stats.consumptionPer10kRevenue)} ${unit}` : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">历史日均中位数</dt>
                <dd className="mt-0.5 font-semibold tabular-nums text-slate-800">
                  {stats.historicalMedianDaily !== null ? `${formatCompactQty(stats.historicalMedianDaily)} ${unit}/天（${stats.historicalPeriods.length}期）` : '样本不足'}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-slate-500">标定参考基准</dt>
                <dd className="mt-0.5 font-semibold text-slate-800">
                  {stats.benchmark ? (
                    <>
                      {stats.benchmark.is_revenue_correlated && stats.benchmark.expected_per_10k_revenue !== null
                        ? `每万元营收 ${formatCompactQty(stats.benchmark.expected_per_10k_revenue)} ${unit}`
                        : stats.benchmark.expected_daily_consumption !== null
                          ? `日均 ${formatCompactQty(stats.benchmark.expected_daily_consumption)} ${unit}/天`
                          : '已标定'}
                      {`（正常 ${stats.benchmark.min_ratio}~${stats.benchmark.max_ratio}x · ${stats.benchmark.calibration_source === 'ai' ? 'AI标定' : '脚本'}）`}
                      {stats.benchmark.calibration_note ? ` · ${stats.benchmark.calibration_note}` : ''}
                    </>
                  ) : '尚未标定（当前使用历史中位数与物理守恒规则）'}
                </dd>
              </div>
            </dl>
            {staffNote ? (
              <p className="mt-2 border-t border-slate-200/80 pt-2 text-xs text-slate-600">
                <span className="font-semibold text-slate-700">本次盘点备注：</span>{staffNote}
              </p>
            ) : null}
          </div>

          {/* Inter-period arrivals with unit conversion trace */}
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-800">
              <span className="inline-flex items-center gap-1.5">
                <PackageCheck className="h-3.5 w-3.5 text-brand-700" aria-hidden="true" />
                周期到货明细（{stats.arrivalEntries.length} 笔）
              </span>
              {stats.prevCount && !stats.prevCount.converted ? (
                <span className="text-[11px] font-medium text-amber-700">{stats.prevCount.conversionFormula}</span>
              ) : null}
            </div>
            {stats.arrivalEntries.length === 0 ? (
              <p className="mt-1.5 text-xs text-slate-500">本盘点周期内无该货品的已提交到货记录。</p>
            ) : (
              <ul className="mt-2 space-y-1.5 text-xs">
                {stats.arrivalEntries.map((entry, idx) => (
                  <li className="flex flex-wrap items-center justify-between gap-1 rounded-lg bg-slate-50 px-2.5 py-1.5" key={`${entry.reportId}-${idx}`}>
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-800">
                        {entry.arrivalDate} {entry.arrivalTime?.slice(0, 5) ?? ''}
                      </span>
                      <span className="ml-1.5 text-slate-500">{entry.reporterName} · {entry.reportNo}</span>
                      <p className="text-[11px] text-slate-500">
                        登记 {formatCompactQty(entry.rawQuantity)} {entry.rawUnit} · {entry.conversionFormula}
                      </p>
                    </div>
                    <strong className={`shrink-0 tabular-nums ${entry.converted ? 'text-brand-700' : 'text-amber-700'}`}>
                      {entry.converted && entry.convertedQuantity !== null
                        ? `+${formatCompactQty(entry.convertedQuantity)} ${unit}`
                        : '未换算'}
                    </strong>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Shared Stock & Consumption Trend Chart (identical to Product Detail Page) */}
          <ProductInventoryTrendChart
            countUnit={stats.countUnit}
            defaultRange="3m"
            livePoint={livePoint}
            productId={stats.productId}
            productName={stats.productName}
            spec={stats.spec}
            storeId={storeId}
          />

          {/* Admin-only interactive single-item AI analysis & follow-up dialog */}
          {isAdmin ? (
            <div className="rounded-xl border border-violet-200 bg-violet-50/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Bot className="h-4 w-4 text-violet-700" aria-hidden="true" />
                  <h3 className="text-xs font-bold text-violet-950">AI 单品深入分析与追问</h3>
                  {aiModel ? <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-800">{aiModel}</span> : null}
                </div>
                {settings.item_ai_analysis_enabled && settings.api_key_configured && messages.length === 0 ? (
                  <button
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-violet-700 px-3 text-xs font-bold text-white transition active:scale-[0.98] disabled:bg-slate-300"
                    disabled={aiLoading}
                    onClick={() => void runInitialAi()}
                    type="button"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    {aiLoading ? '正在分析…' : 'AI 分析此货品'}
                  </button>
                ) : null}
              </div>

              {!settings.item_ai_analysis_enabled ? (
                <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-600">
                  <Info className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  货品卡片 AI 分析已在「AI 盘点分析」工作台中关闭。
                  <Link className="font-semibold text-violet-700 underline" to="/app/admin/ai-review">去开启</Link>
                </p>
              ) : !settings.api_key_configured ? (
                <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-600">
                  <Info className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  尚未配置大模型 API Key，请先前往工作台完成配置。
                  <Link className="font-semibold text-violet-700 underline" to="/app/admin/ai-review">去配置 API Key</Link>
                </p>
              ) : (
                <>
                  {messages.length === 0 && !aiLoading ? (
                    <p className="mt-1.5 text-[11px] leading-5 text-slate-600">
                      仅发送当前这一条货品的盘点、到货、消耗与营收摘要，节约 Token。生成说明后可直接追问，系统会按追问需要自动提取更多历史盘点、作废到货、每日营收或规格变更记录给 AI 分析。
                    </p>
                  ) : null}

                  {messages.length > 0 ? (
                    <div className="mt-2.5 space-y-2">
                      {messages.map((msg, index) => (
                        <div
                          className={`rounded-xl px-3 py-2 text-xs leading-5 ${
                            msg.role === 'user'
                              ? 'ml-6 bg-violet-700 text-white'
                              : 'mr-2 border border-violet-200/80 bg-white text-slate-800'
                          }`}
                          key={index}
                        >
                          {msg.fetchedScopes && msg.fetchedScopes.length > 0 ? (
                            <p className="mb-1.5 inline-flex flex-wrap items-center gap-1 rounded-md bg-violet-50 px-2 py-0.5 text-[10px] font-semibold text-violet-800">
                              已自动调取扩展数据：{msg.fetchedScopes.join('、')}
                            </p>
                          ) : null}
                          <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                          {msg.role === 'assistant' && msg.totalTokens ? (
                            <p className="mt-1.5 text-right text-[10px] text-slate-400 tabular-nums">
                              本次消耗 {msg.totalTokens} tokens
                            </p>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {aiLoading ? (
                    <p className="mt-2 rounded-lg bg-white/80 px-3 py-2 text-xs font-semibold text-violet-700">
                      正在调用 AI 分析并按需提取关联数据…
                    </p>
                  ) : null}

                  {aiError ? (
                    <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{aiError}</p>
                  ) : null}

                  {/* Follow-up suggestions & input */}
                  {messages.length > 0 ? (
                    <div className="mt-2.5 space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        {QUICK_QUESTIONS.map((q) => (
                          <button
                            className="rounded-full border border-violet-200 bg-white px-2.5 py-1 text-[11px] font-medium text-violet-800 transition hover:bg-violet-50 disabled:opacity-50"
                            disabled={aiLoading}
                            key={q}
                            onClick={() => void sendFollowUp(q)}
                            type="button"
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                      <form
                        className="flex items-center gap-2"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void sendFollowUp();
                        }}
                      >
                        <input
                          className="ui-input min-h-9 flex-1 bg-white text-xs"
                          disabled={aiLoading}
                          onChange={(event) => setInput(event.target.value)}
                          placeholder="继续追问（如：最近到货有没有重复/作废？近几次盘点趋势如何？）"
                          value={input}
                        />
                        <button
                          aria-label="发送追问"
                          className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-violet-700 px-3 text-xs font-bold text-white disabled:bg-slate-300"
                          disabled={aiLoading || !input.trim()}
                          type="submit"
                        >
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          追问
                        </button>
                      </form>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function StatTile({
  label,
  sub,
  tone = 'neutral',
  value,
}: {
  label: string;
  sub: string;
  tone?: 'neutral' | 'brand' | 'warning' | 'danger';
  value: string;
}) {
  const toneClass = tone === 'danger'
    ? 'border-red-200 bg-red-50/70 text-red-800'
    : tone === 'warning'
      ? 'border-amber-200 bg-amber-50/70 text-amber-900'
      : tone === 'brand'
        ? 'border-brand-200 bg-brand-50/60 text-brand-900'
        : 'border-slate-200 bg-white text-slate-900';

  return (
    <div className={`rounded-xl border p-2.5 ${toneClass}`}>
      <p className="text-[11px] font-semibold text-slate-500">{label}</p>
      <p className="mt-1 truncate text-base font-bold tabular-nums">{value}</p>
      <p className="mt-0.5 truncate text-[10px] text-slate-500">{sub}</p>
    </div>
  );
}
