import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.51.0';

import {
  DeepSeekClient,
  DeepSeekReviewError,
  type ChatMessage,
  type ChatToolDefinition,
} from './deepseek-client.ts';
import { parseUuid } from './review-policy.ts';

type Client = SupabaseClient;

const asRecord = (value: unknown): Record<string, unknown> => (
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
);

const rpcData = async <T>(
  promise: PromiseLike<{ data: unknown; error: { message?: string } | null }>,
  fallbackMessage: string,
) => {
  const { data, error } = await promise;
  if (error) throw new Error(error.message || fallbackMessage);
  return data as T;
};

const SCOPE_TOOL_MAP: Record<string, { description: string; label: string; scope: string }> = {
  fetch_product_inventory_history: {
    description: '获取该货品在当前门店最近最多12次已提交盘点历史（含盘点日期、数量、单位、规格、盘点人、备注），用于排查趋势变化或历次误录。',
    label: '历史盘点记录',
    scope: 'history_inventories',
  },
  fetch_product_arrival_logs: {
    description: '获取该货品近60天全部到货上报详情（包括已提交、已查看、已作废记录及作废原因、快递、备注、原始数量与单位），用于核查是否漏记、重复或作废。',
    label: '近60天到货明细',
    scope: 'arrival_details',
  },
  fetch_store_sales_and_revenue: {
    description: '获取当前门店近45天每日营收、手工累计营收录入以及近30天POS小票汇总，用于分析物料消耗与门店销量的对应关系。',
    label: '门店每日营收与销量',
    scope: 'daily_revenue_and_sales',
  },
  fetch_product_changes_and_orders: {
    description: '获取该货品近期规格/单位修改反馈记录以及最近10次订货单记录，用于排查单位变更或补货节奏问题。',
    label: '规格变更与订货记录',
    scope: 'product_changes_and_orders',
  },
};

const ITEM_ANALYSIS_TOOLS: ChatToolDefinition[] = Object.entries(SCOPE_TOOL_MAP).map(([name, meta]) => ({
  function: {
    description: meta.description,
    name,
    parameters: {
      additionalProperties: false,
      properties: {},
      type: 'object',
    },
  },
  type: 'function',
}));

const inferFallbackScopes = (question: string): string[] => {
  const text = question.toLowerCase();
  const scopes: string[] = [];
  if (/历史|之前|趋势|几次|上上次|波动|历次/.test(text)) scopes.push('history_inventories');
  if (/到货|进货|作废|漏记|重复|更正|快递|入库/.test(text)) scopes.push('arrival_details');
  if (/营收|营业额|销量|客流|卖出|销售|每天|日均/.test(text)) scopes.push('daily_revenue_and_sales');
  if (/规格|单位|修改|反馈|订货|补货|采购/.test(text)) scopes.push('product_changes_and_orders');
  return scopes;
};

const sanitizeChatMessages = (raw: unknown): Array<{ content: string; role: 'user' | 'assistant' }> => {
  if (!Array.isArray(raw)) return [];
  return raw.slice(-8).flatMap((entry) => {
    const row = asRecord(entry);
    const role = row.role === 'assistant' ? 'assistant' : row.role === 'user' ? 'user' : null;
    const content = typeof row.content === 'string' ? row.content.trim().slice(0, 1_500) : '';
    return role && content ? [{ content, role }] : [];
  });
};

export const handleAnalyzeInventoryItem = async (options: {
  client: DeepSeekClient;
  payload: Record<string, unknown>;
  userClient: Client;
}) => {
  const { client, payload, userClient } = options;
  const storeId = parseUuid(payload.storeId, 'storeId');
  const taskId = payload.taskId ? parseUuid(payload.taskId, 'taskId') : null;
  const productId = payload.productId ? parseUuid(payload.productId, 'productId') : null;
  const productName = typeof payload.productName === 'string' ? payload.productName.trim().slice(0, 120) : '';
  const itemContext = payload.itemContext;
  if (!itemContext || typeof itemContext !== 'object' || Array.isArray(itemContext)) {
    throw new Error('缺少当前货品条目的统计上下文。');
  }

  const settings = await rpcData<{ item_ai_analysis_enabled?: boolean }>(
    userClient.rpc('get_inventory_ai_settings'),
    '无法读取盘点 AI 设置。',
  );
  if (settings.item_ai_analysis_enabled === false) {
    throw new Error('货品卡片 AI 分析功能已在 AI 工作台中关闭。');
  }

  const itemContextJson = JSON.stringify(itemContext);
  if (itemContextJson.length > 12_000) {
    throw new Error('单品上下文过大，请仅发送当前货品条目数据。');
  }

  const userMessages = sanitizeChatMessages(payload.messages);
  const isInitialAnalysis = userMessages.length === 0;

  const systemPrompt = [
    '你是门店餐饮/饮品库存运营分析助手（StoreHub）。',
    '请仅围绕当前这一个货品条目的盘点、到货、预估消耗、日均用量、可用天数和门店营收关系给出专业、简练、易读的中文统计分析。',
    '规则要求：',
    '1. 所有数字严格以传入数据为准，禁止编造未提供的数字。',
    '2. 首次分析时结构清晰（核心结论、消耗与到货核对、异常排查建议或补货参考），控制在 250~400 字以内以节约阅读时间。',
    '3. 当用户追问需要更深历史数据时，仅按需调用最相关的只读工具拉取额外数据，不要一次性无故调用全部工具，以节约 Token。',
    '4. 明确区分「疑似登记错误（漏记到货/单位填错/未复盘）」与「正常经营波动」。',
  ].join('\n');

  const baseMessages: ChatMessage[] = [
    { content: systemPrompt, role: 'system' },
    {
      content: `【当前货品盘点数据（仅本条目）】\n${itemContextJson}`,
      role: 'user',
    },
    ...(isInitialAnalysis
      ? [{ content: '请对这个货品本周期的盘点、到货、预估消耗及异常规则诊断做一份简明详细的统计说明。', role: 'user' as const }]
      : userMessages.map((msg) => ({ content: msg.content, role: msg.role }))),
  ];

  const fetchedScopeSet = new Set<string>();
  const fetchedLabels = new Set<string>();
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalTokens = 0;
  let usedModel = '';

  const addUsage = (usage: { completion_tokens?: number; prompt_tokens?: number; total_tokens?: number }) => {
    totalPromptTokens += usage.prompt_tokens ?? 0;
    totalCompletionTokens += usage.completion_tokens ?? 0;
    totalTokens += usage.total_tokens ?? ((usage.prompt_tokens ?? 0) + (usage.completion_tokens ?? 0));
  };

  const fetchScopeData = async (scope: string) => {
    const data = await rpcData<Record<string, unknown>>(
      userClient.rpc('admin_get_inventory_item_deep_context', {
        p_product_id: productId,
        p_product_name: productName || null,
        p_scope: scope,
        p_store_id: storeId,
        p_task_id: taskId,
      }),
      '提取额外业务数据失败。',
    );
    fetchedScopeSet.add(scope);
    const meta = Object.values(SCOPE_TOOL_MAP).find((entry) => entry.scope === scope);
    if (meta) fetchedLabels.add(meta.label);
    return JSON.stringify(data).slice(0, 8_000);
  };

  const messages: ChatMessage[] = [...baseMessages];
  let allowTools = !isInitialAnalysis; // Save tokens on initial pass; allow automatic extra data fetching on follow-up questions (and if initial has critical anomaly).
  const diagSeverity = asRecord(asRecord(itemContext).diagnosis).severity;
  if (isInitialAnalysis && diagSeverity === 'critical') {
    allowTools = true;
  }

  let finalReply = '';

  try {
    for (let round = 0; round < 3; round += 1) {
      const response = await client.chat({
        maxTokens: 1_200,
        messages,
        temperature: 0.2,
        tools: allowTools && round < 2 ? ITEM_ANALYSIS_TOOLS : undefined,
      });
      usedModel = response.model;
      addUsage(response.usage);

      if (response.toolCalls.length === 0 || round >= 2) {
        finalReply = response.content;
        break;
      }

      messages.push({
        content: response.content || null,
        role: 'assistant',
        tool_calls: response.toolCalls.map((call) => ({
          function: { arguments: call.arguments, name: call.name },
          id: call.id,
          type: 'function',
        })),
      });

      for (const call of response.toolCalls.slice(0, 2)) {
        const meta = SCOPE_TOOL_MAP[call.name];
        if (!meta) {
          messages.push({
            content: JSON.stringify({ error: '未知工具' }),
            role: 'tool',
            tool_call_id: call.id,
          });
          continue;
        }
        const toolResult = await fetchScopeData(meta.scope);
        messages.push({
          content: toolResult,
          role: 'tool',
          tool_call_id: call.id,
        });
      }
    }
  } catch (error) {
    // Graceful fallback if the configured OpenAI-compatible provider rejects `tools`
    if (allowTools && error instanceof DeepSeekReviewError && error.code === 'MODEL_REQUEST_REJECTED') {
      const lastQuestion = userMessages[userMessages.length - 1]?.content ?? '';
      const inferredScopes = inferFallbackScopes(lastQuestion);
      const extraBlocks: string[] = [];
      for (const scope of inferredScopes.slice(0, 2)) {
        const fetched = await fetchScopeData(scope);
        extraBlocks.push(`【自动补充数据：${scope}】\n${fetched}`);
      }
      const fallbackMessages: ChatMessage[] = [
        ...baseMessages,
        ...(extraBlocks.length ? [{ content: extraBlocks.join('\n\n'), role: 'user' as const }] : []),
      ];
      const fallbackResponse = await client.chat({
        maxTokens: 1_200,
        messages: fallbackMessages,
        temperature: 0.2,
      });
      usedModel = fallbackResponse.model;
      addUsage(fallbackResponse.usage);
      finalReply = fallbackResponse.content;
    } else {
      throw error;
    }
  }

  return {
    fetchedScopes: [...fetchedLabels],
    model: usedModel,
    reply: finalReply || '已完成分析，但模型未返回文字说明。',
    usage: {
      completionTokens: totalCompletionTokens || null,
      promptTokens: totalPromptTokens || null,
      totalTokens: totalTokens || null,
    },
  };
};

// Lightweight mass/volume normalization inside Deno for compact calibration aggregation
const MASS_TO_G: Record<string, number> = { g: 1, 克: 1, kg: 1000, 千克: 1000, 公斤: 1000, 斤: 500, 两: 50 };
const VOL_TO_ML: Record<string, number> = { ml: 1, 毫升: 1, l: 1000, 升: 1000 };
const normUnit = (u: string) => {
  const s = (u || '').normalize('NFKC').trim().toLowerCase();
  if (s === '克') return 'g';
  if (s === '千克' || s === '公斤') return 'kg';
  if (s === '毫升') return 'ml';
  if (s === '升') return 'l';
  return s;
};
const simpleConvert = (qty: number, fromRaw: string, toRaw: string): number | null => {
  const f = normUnit(fromRaw);
  const t = normUnit(toRaw);
  if (!f || !t) return null;
  if (f === t) return qty;
  if (f in MASS_TO_G && t in MASS_TO_G) return (qty * MASS_TO_G[f]) / MASS_TO_G[t];
  if (f in VOL_TO_ML && t in VOL_TO_ML) return (qty * VOL_TO_ML[f]) / VOL_TO_ML[t];
  return null;
};

const extractBalancedJson = (text: string) => {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('标定模型未返回合法 JSON。');
  return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
};

export const handleCalibrateInventoryRules = async (options: {
  actorId: string;
  clientFactory: () => Promise<DeepSeekClient>;
  payload: Record<string, unknown>;
  serviceClient: Client;
  userClient: Client;
}) => {
  const { actorId, clientFactory, payload, serviceClient, userClient } = options;
  const storeId = parseUuid(payload.storeId, 'storeId');
  const force = payload.force === true;
  const inventoryTaskId = payload.inventoryTaskId ? parseUuid(payload.inventoryTaskId, 'inventoryTaskId') : null;

  const overview = await rpcData<{
    settings: {
      calibration_cycle_interval: number;
      min_calibration_days: number;
      periodic_calibration_enabled: boolean;
    };
    stores: Array<{
      cycles_since_last: number;
      last_calibrated_at: string | null;
      store_id: string;
      store_name: string;
    }>;
  }>(
    userClient.rpc('admin_get_inventory_calibration_overview', { p_store_id: storeId }),
    '无法读取门店标定状态。',
  );

  const storeMeta = overview.stores.find((s) => s.store_id === storeId);
  if (!storeMeta) throw new Error('当前账号无权操作该门店的盘点规则标定。');

  const cyclesSinceLast = storeMeta.cycles_since_last ?? 0;
  const daysSinceLast = storeMeta.last_calibrated_at
    ? (Date.now() - Date.parse(storeMeta.last_calibrated_at)) / 86_400_000
    : Infinity;

  if (!force) {
    if (!overview.settings.periodic_calibration_enabled) {
      return {
        calibratedCount: 0,
        model: null,
        reason: '定期 AI 标定开关未开启。',
        status: 'skipped' as const,
        summary: '定期 AI 标定开关未开启，已跳过。',
        totalTokens: 0,
      };
    }
    if (cyclesSinceLast < overview.settings.calibration_cycle_interval || daysSinceLast < overview.settings.min_calibration_days) {
      return {
        calibratedCount: 0,
        model: null,
        reason: `距上次标定仅 ${cyclesSinceLast} 个盘点周期（设定每 ${overview.settings.calibration_cycle_interval} 周期且不少于 ${overview.settings.min_calibration_days} 天），已跳过以节约 Token。`,
        status: 'skipped' as const,
        summary: '未达标定周期，已跳过。',
        totalTokens: 0,
      };
    }
  }

  // Pull compact store history context (uses userClient so store access is verified)
  const periodCtx = await rpcData<{
    arrivals: Array<{ effective_at: string; product_id: string | null; quantity: number; unit: string }>;
    daily_revenues: Array<{ confirmed_amount: number; revenue_date: string }>;
    prior_counts: Array<{ count_unit: string; product_id: string | null; product_name: string; quantity: number; spec: string; submitted_at: string }>;
    revenue_inputs: Array<{ as_of_date: string; input_mode: string; manual_cumulative_amount: number | null }>;
  }>(
    userClient.rpc('get_inventory_period_context', {
      p_reference_at: new Date().toISOString(),
      p_store_id: storeId,
      p_task_id: null,
    }),
    '读取门店历史盘点上下文失败。',
  );

  const { data: activeProducts } = await serviceClient
    .from('products')
    .select('id,name,spec,count_unit,category_code')
    .eq('store_id', storeId)
    .eq('is_active', true)
    .order('sort_order', { ascending: true })
    .limit(120);

  const productMetaById = new Map<string, { category_code: string; count_unit: string; name: string; spec: string }>();
  for (const row of activeProducts ?? []) {
    productMetaById.set(row.id, row);
  }

  // Estimate daily average store revenue cleanly for per-10k scaling
  const dailyRevs = periodCtx.daily_revenues.filter((r) => Number(r.confirmed_amount) > 0);
  let fallbackDailyRev = 0;
  if (dailyRevs.length > 0) {
    fallbackDailyRev = dailyRevs.reduce((sum, r) => sum + Number(r.confirmed_amount), 0) / dailyRevs.length;
  } else {
    const manual = periodCtx.revenue_inputs
      .filter((r) => r.input_mode === 'manual' && r.manual_cumulative_amount && Number(r.manual_cumulative_amount) > 0)
      .sort((a, b) => b.as_of_date.localeCompare(a.as_of_date))[0];
    if (manual?.manual_cumulative_amount) {
      const dom = Math.max(1, Number(manual.as_of_date.slice(8, 10)) || 1);
      fallbackDailyRev = Number(manual.manual_cumulative_amount) / dom;
    }
  }

  // Group counts by product_id and compute compact multi-period summary rows
  const countsByProd = new Map<string, typeof periodCtx.prior_counts>();
  for (const rec of periodCtx.prior_counts) {
    if (!rec.product_id || !productMetaById.has(rec.product_id)) continue;
    const list = countsByProd.get(rec.product_id) ?? [];
    list.push(rec);
    countsByProd.set(rec.product_id, list);
  }

  const arrivalsByProd = new Map<string, typeof periodCtx.arrivals>();
  for (const arr of periodCtx.arrivals) {
    if (!arr.product_id) continue;
    const list = arrivalsByProd.get(arr.product_id) ?? [];
    list.push(arr);
    arrivalsByProd.set(arr.product_id, list);
  }

  interface CompactSkuSample {
    cat: string;
    daily_samples: number[];
    id: string;
    name: string;
    per10k_samples: number[];
    spec: string;
    unit: string;
  }

  const skuSamples: CompactSkuSample[] = [];
  for (const [productId, counts] of countsByProd.entries()) {
    const meta = productMetaById.get(productId);
    if (!meta || counts.length < 2) continue;
    counts.sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at));
    const prodArrs = arrivalsByProd.get(productId) ?? [];
    const dailySamples: number[] = [];
    const per10kSamples: number[] = [];

    for (let i = 0; i + 1 < counts.length; i += 1) {
      const endC = counts[i];
      const startC = counts[i + 1];
      const sQty = simpleConvert(Number(startC.quantity), startC.count_unit, meta.count_unit);
      const eQty = simpleConvert(Number(endC.quantity), endC.count_unit, meta.count_unit);
      if (sQty === null || eQty === null) continue;
      const days = (Date.parse(endC.submitted_at) - Date.parse(startC.submitted_at)) / 86_400_000;
      if (days < 1) continue;

      let arrSum = 0;
      let arrValid = true;
      const sMs = Date.parse(startC.submitted_at);
      const eMs = Date.parse(endC.submitted_at);
      for (const a of prodArrs) {
        const ts = Date.parse(a.effective_at);
        if (ts <= sMs || ts > eMs) continue;
        const c = simpleConvert(Number(a.quantity), a.unit, meta.count_unit);
        if (c === null) { arrValid = false; break; }
        arrSum += c;
      }
      if (!arrValid) continue;
      const cons = sQty + arrSum - eQty;
      if (cons < 0) continue;
      const daily = Number((cons / days).toFixed(3));
      dailySamples.push(daily);
      if (fallbackDailyRev > 100) {
        const periodRev = fallbackDailyRev * days;
        per10kSamples.push(Number((cons / (periodRev / 10_000)).toFixed(3)));
      }
    }

    if (dailySamples.length > 0) {
      skuSamples.push({
        cat: meta.category_code,
        daily_samples: dailySamples.slice(0, 4),
        id: productId,
        name: meta.name,
        per10k_samples: per10kSamples.slice(0, 4),
        spec: meta.spec.slice(0, 32),
        unit: meta.count_unit,
      });
    }
  }

  // Cap to 55 most informative SKUs per calibration call to keep token budget small & predictable
  const trimmedSkus = skuSamples
    .sort((a, b) => b.daily_samples.length - a.daily_samples.length)
    .slice(0, 55);

  if (trimmedSkus.length === 0) {
    return {
      calibratedCount: 0,
      model: null,
      reason: '该门店暂缺至少两次连续盘点历史，无法进行标定。',
      status: 'skipped' as const,
      summary: '历史盘点周期不足，已跳过。',
      totalTokens: 0,
    };
  }

  const systemPrompt = [
    '你是门店库存异常诊断规则的定期标定专家。请根据给定各 SKU 近几期的历史日均消耗（daily_samples）和每万元营收消耗（per10k_samples），结合品类属性（fruit/frozen/other_food/packaging/consumable/non_consumable），为本地计算脚本标定合理的异常检测阈值。',
    '输出严格 JSON，格式：',
    '{"summary":"一句中文总结","benchmarks":[{"product_id":"uuid","count_unit":"单位","is_revenue_correlated":true,"expected_per_10k_revenue":5.2,"expected_daily_consumption":1.8,"min_ratio":0.35,"max_ratio":1.85,"critical_max_ratio":2.8,"sample_periods":3,"calibration_note":"简短理由<=30字"}]}',
    '原则：',
    '1. 核心食材与一次性包材（杯/盖/吸管/水果/奶/酱）通常 is_revenue_correlated=true；低频杂项或耐用品可设 false。',
    '2. 剔除单期极端毛刺，以稳健中位数作为 expected 值；高波动生鲜（水果）可适当放宽 max_ratio（如 2.1~2.4），标准杯盖可收紧（如 1.5~1.7）。',
    '3. 不要输出多余解释，仅返回 JSON 对象。',
  ].join('\n');

  const userPrompt = JSON.stringify({
    estimated_daily_revenue: Math.round(fallbackDailyRev),
    skus: trimmedSkus,
    store_name: storeMeta.store_name,
  });

  const client = await clientFactory();
  let response;
  try {
    response = await client.chat({
      jsonMode: true,
      maxTokens: 3_200,
      messages: [
        { content: systemPrompt, role: 'system' },
        { content: userPrompt, role: 'user' },
      ],
      temperature: 0.1,
    });
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : '标定调用失败';
    await serviceClient.rpc('service_save_inventory_benchmarks', {
      p_actor_id: actorId,
      p_benchmarks: [],
      p_cycles_since_last: cyclesSinceLast,
      p_error_message: errMsg,
      p_inventory_task_id: inventoryTaskId,
      p_status: 'failed',
      p_store_id: storeId,
      p_summary: 'AI 规则标定失败',
      p_trigger_type: force ? 'manual' : 'periodic',
    });
    throw error;
  }

  const parsed = extractBalancedJson(response.content);
  const benchmarks = Array.isArray(parsed.benchmarks) ? parsed.benchmarks : [];
  const summary = typeof parsed.summary === 'string' && parsed.summary.trim()
    ? parsed.summary.trim()
    : `已为 ${storeMeta.store_name} 完成 ${benchmarks.length} 项物料标定`;

  const saved = await rpcData<{ calibrated_count: number; run_id: string }>(
    serviceClient.rpc('service_save_inventory_benchmarks', {
      p_actor_id: actorId,
      p_benchmarks: benchmarks,
      p_completion_tokens: response.usage.completion_tokens ?? null,
      p_cycles_since_last: cyclesSinceLast,
      p_inventory_task_id: inventoryTaskId,
      p_model: response.model,
      p_prompt_tokens: response.usage.prompt_tokens ?? null,
      p_status: 'succeeded',
      p_store_id: storeId,
      p_summary: summary,
      p_total_tokens: response.usage.total_tokens ?? null,
      p_trigger_type: force ? 'manual' : 'periodic',
    }),
    '保存标定参数失败。',
  );

  return {
    calibratedCount: saved.calibrated_count ?? benchmarks.length,
    model: response.model,
    status: 'succeeded' as const,
    summary,
    totalTokens: response.usage.total_tokens ?? null,
  };
};
