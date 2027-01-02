import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.51.0';

import {
  DeepSeekClient,
  DeepSeekReviewError,
  firstBalancedJsonObject,
  type ChatContentPart,
  type ChatMessage,
} from './deepseek-client.ts';
import { parseUuid } from './review-policy.ts';

type Client = SupabaseClient;

export type ProcurementPlatform = 'mendian_guanjia' | 'taobao_ecommerce' | 'other';

export interface ParsedProcurementItem {
  matchConfidence: 'exact_code' | 'exact_name' | 'fuzzy' | 'unmatched';
  matchedProductId: string | null;
  matchedProductName: string | null;
  matchedSpec: string;
  matchedUnit: string;
  name: string;
  productCode: string | null;
  quantity: number | null;
  spec: string;
  unit: string;
}

interface StoreProductLite {
  count_unit: string;
  id: string;
  is_active: boolean;
  name: string;
  product_code: string | null;
  spec: string;
}

const asRecord = (value: unknown): Record<string, unknown> => (
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
);

const normalizeText = (value: string) => value
  .normalize('NFKC')
  .trim()
  .replace(/\s+/g, ' ')
  .toLowerCase();

const stripBrackets = (value: string) => normalizeText(value)
  .replace(/[（(][^）)]*[）)]/g, '')
  .replace(/[\s\-_/·]+/g, '');

const looksLikeMendianGuanjiaCode = (code: string | null | undefined) => {
  if (!code) return false;
  const trimmed = code.trim();
  return /^[A-Z]{2}\d{4}$/i.test(trimmed) || /^\d{6}$/.test(trimmed);
};

const matchStoreProduct = (
  item: { name: string; productCode: string | null },
  products: StoreProductLite[],
): {
  confidence: ParsedProcurementItem['matchConfidence'];
  product: StoreProductLite | null;
} => {
  const codeNorm = item.productCode ? normalizeText(item.productCode) : '';
  if (codeNorm) {
    const byCode = products.find((p) => p.product_code && normalizeText(p.product_code) === codeNorm);
    if (byCode) return { confidence: 'exact_code', product: byCode };
  }

  const nameNorm = normalizeText(item.name);
  if (nameNorm) {
    const exact = products.find((p) => normalizeText(p.name) === nameNorm);
    if (exact) return { confidence: 'exact_name', product: exact };

    const stripped = stripBrackets(item.name);
    if (stripped.length >= 2) {
      const strippedExact = products.find((p) => stripBrackets(p.name) === stripped);
      if (strippedExact) return { confidence: 'fuzzy', product: strippedExact };

      let best: StoreProductLite | null = null;
      let bestScore = 0;
      for (const product of products) {
        const candidate = stripBrackets(product.name);
        if (candidate.length < 2) continue;
        if (candidate.includes(stripped) || stripped.includes(candidate)) {
          const score = Math.min(candidate.length, stripped.length) / Math.max(candidate.length, stripped.length);
          if (score > bestScore && score >= 0.55) {
            bestScore = score;
            best = product;
          }
        }
      }
      if (best) return { confidence: 'fuzzy', product: best };
    }
  }

  return { confidence: 'unmatched', product: null };
};

interface RawExtractedItem {
  name: string;
  productCode: string | null;
  quantity: number | null;
  spec: string;
  unit: string;
}

const parseModelExtraction = (rawContent: string): {
  detectedPlatform: ProcurementPlatform;
  orderDate: string | null;
  platformLabel: string;
  rawTextHint: string;
  items: RawExtractedItem[];
} => {
  const cleaned = rawContent.replace(/^\uFEFF+/, '').trim();
  const parsed = asRecord(JSON.parse(firstBalancedJsonObject(cleaned)));
  const rawPlatform = typeof parsed.detectedPlatform === 'string' ? parsed.detectedPlatform.trim() : '';
  const platformLabel = typeof parsed.platformLabel === 'string' ? parsed.platformLabel.trim().slice(0, 40) : '';
  const orderDate = typeof parsed.orderDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.orderDate.trim())
    ? parsed.orderDate.trim()
    : null;
  const rawTextHint = typeof parsed.rawTextHint === 'string' ? parsed.rawTextHint.slice(0, 400) : '';

  const detectedPlatform: ProcurementPlatform = rawPlatform === 'mendian_guanjia'
    ? 'mendian_guanjia'
    : rawPlatform === 'taobao_ecommerce'
      ? 'taobao_ecommerce'
      : 'other';

  const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  const items: RawExtractedItem[] = [];
  for (const entry of rawItems) {
    const row = asRecord(entry);
    const name = typeof row.name === 'string' ? row.name.trim().replace(/\s+/g, ' ').slice(0, 120) : '';
    if (!name) continue;
    const productCode = typeof row.productCode === 'string' && row.productCode.trim()
      ? row.productCode.trim().slice(0, 40)
      : null;
    const spec = typeof row.spec === 'string' ? row.spec.trim().slice(0, 120) : '';
    const unit = typeof row.unit === 'string' ? row.unit.trim().slice(0, 24) : '';
    const qtyNum = row.quantity === null || row.quantity === undefined || row.quantity === ''
      ? null
      : Number(row.quantity);
    const quantity = qtyNum !== null && Number.isFinite(qtyNum) && qtyNum >= 0
      ? Math.round(qtyNum * 1000) / 1000
      : null;
    items.push({ name, productCode, quantity, spec, unit });
  }

  return { detectedPlatform, items, orderDate, platformLabel, rawTextHint };
};

const SYSTEM_PROMPT = [
  '你是门店采购单据识别助手（StoreHub）。你需要从用户提供的订单截图或订单文本中提取所有已订购的货品，并识别订货平台。',
  '重点平台识别规则：',
  '1. 如果截图或文本包含「叫货详情」「叫货日期」「配送日期」「收单/返订/发货」进度条、绿色商品编码（如 AA0020、201087、104209、LS0017 等）或底部「已购X个商品，共Y件商品」字样，必须将 detectedPlatform 设为 "mendian_guanjia"，platformLabel 设为 "门店管家"。',
  '2. 如果是淘宝、天猫、1688、拼多多、京东、抖音电商等网购订单截图，将 detectedPlatform 设为 "taobao_ecommerce"，platformLabel 写具体平台名（如"淘宝/天猫"、"拼多多"）。',
  '3. 其他无法归类的供应商/微信订货单，将 detectedPlatform 设为 "other"，platformLabel 写简短来源。',
  '提取要求：',
  '- 逐条完整提取截图中的每一个商品，不要遗漏，不要编造。',
  '- 如果是多张重叠切片长图，相邻切片可能出现同一个商品，请正常提取即可（后端会去重）。',
  '- productCode 为商品编码（如门店管家绿字编码 AA0020/201087），没有则填 null。',
  '- quantity 为订购数量数字（如 x10.000 -> 10），不明确则填 null；unit 为价格或数量单位（如 袋、条、包、瓶、箱），没有则填 ""。',
  '- 只返回合法 JSON 对象，禁止输出任何 Markdown 解释文字，结构严格如下：',
  '{"detectedPlatform":"mendian_guanjia|taobao_ecommerce|other","platformLabel":"门店管家","orderDate":"YYYY-MM-DD或null","rawTextHint":"页面标题或关键特征词","items":[{"name":"商品名","productCode":"编码或null","spec":"规格","unit":"单位","quantity":10}]}',
].join('\n');

const dedupeExtractedItems = (items: RawExtractedItem[]): RawExtractedItem[] => {
  const seen = new Map<string, RawExtractedItem>();
  const ordered: RawExtractedItem[] = [];
  for (const item of items) {
    const key = item.productCode
      ? `code:${normalizeText(item.productCode)}`
      : `name:${normalizeText(item.name)}`;
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, item);
      ordered.push(item);
    } else {
      // Keep the richer fields across overlapping screenshot slices
      if (!existing.spec && item.spec) existing.spec = item.spec;
      if (!existing.unit && item.unit) existing.unit = item.unit;
      if (existing.quantity === null && item.quantity !== null) existing.quantity = item.quantity;
      if (!existing.productCode && item.productCode) existing.productCode = item.productCode;
    }
  }
  return ordered;
};

export const handleParseProcurementOrder = async (options: {
  payload: Record<string, unknown>;
  textClientFactory: () => Promise<DeepSeekClient>;
  userClient: Client;
  visionClientFactory: () => Promise<DeepSeekClient>;
}) => {
  const { payload, textClientFactory, userClient, visionClientFactory } = options;
  const storeId = parseUuid(payload.storeId, 'storeId');

  const rawImages = Array.isArray(payload.imageDataUrls)
    ? payload.imageDataUrls
      .filter((entry): entry is string => typeof entry === 'string' && /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(entry))
      .slice(0, 12)
    : [];
  const rawOrderText = typeof payload.orderText === 'string' ? payload.orderText.trim().slice(0, 20_000) : '';

  if (rawImages.length === 0 && !rawOrderText) {
    throw new Error('请上传订单截图或粘贴订单文本。');
  }

  // Load store products (including archived so returning products still match cleanly) & tracking settings
  const [productsResult, settingsResult] = await Promise.all([
    userClient
      .from('products')
      .select('id, name, spec, count_unit, product_code, is_active')
      .eq('store_id', storeId)
      .order('sort_order', { ascending: true }),
    userClient.rpc('get_procurement_tracking_settings'),
  ]);

  if (productsResult.error) throw new Error(productsResult.error.message);
  const storeProducts = (productsResult.data ?? []) as StoreProductLite[];
  const settings = asRecord(settingsResult.data);
  const defaultDays = typeof settings.default_in_transit_days === 'number' ? settings.default_in_transit_days : 4;
  const mgDays = typeof settings.mendian_guanjia_in_transit_days === 'number' ? settings.mendian_guanjia_in_transit_days : 6;

  let detectedPlatform: ProcurementPlatform = 'other';
  let platformLabel = '';
  let orderDate: string | null = null;
  let combinedHint = rawOrderText.slice(0, 400);
  const allExtracted: RawExtractedItem[] = [];
  let totalTokens = 0;
  let usedModel = '';

  if (rawImages.length > 0) {
    const client = await visionClientFactory();
    // Process up to 3 slices per vision call so ultra-tall screenshots keep sharp readability
    const chunkSize = 3;
    for (let start = 0; start < rawImages.length; start += chunkSize) {
      const chunk = rawImages.slice(start, start + chunkSize);
      const parts: ChatContentPart[] = [
        {
          text: rawImages.length > 1
            ? `这是同一张订货长截图的第 ${start + 1}~${start + chunk.length} 段（共 ${rawImages.length} 段），请按顺序完整提取这些图中的商品、编码、规格、单位、数量以及平台和叫货日期，输出 JSON。`
            : '请完整提取这张订货截图中的所有商品、编码、规格、单位、数量以及平台类型和叫货日期，输出 JSON。',
          type: 'text',
        },
        ...chunk.map((url): ChatContentPart => ({
          image_url: { detail: 'high', url },
          type: 'image_url',
        })),
      ];
      const messages: ChatMessage[] = [
        { content: SYSTEM_PROMPT, role: 'system' },
        { content: parts, role: 'user' },
      ];
      let response;
      try {
        response = await client.chat({
          jsonMode: true,
          maxTokens: 2_800,
          messages,
          temperature: 0,
        });
      } catch (error) {
        if (error instanceof DeepSeekReviewError && (error.code === 'MODEL_VISION_UNSUPPORTED' || error.code === 'MODEL_REQUEST_REJECTED')) {
          throw new Error(
            '当前配置的大模型暂不支持直接识图（image_url）。请在「AI 盘点分析」页面配置支持视觉识图的模型（如通义千问 qwen-vl / Gemini / GPT-4o），或改用旁边的「粘贴订单文本」解析。',
          );
        }
        throw error;
      }
      usedModel = response.model;
      totalTokens += response.usage.total_tokens ?? 0;

      const parsed = parseModelExtraction(response.content);
      if (parsed.detectedPlatform === 'mendian_guanjia') {
        detectedPlatform = 'mendian_guanjia';
        platformLabel = parsed.platformLabel || '门店管家';
      } else if (detectedPlatform !== 'mendian_guanjia' && parsed.detectedPlatform === 'taobao_ecommerce') {
        detectedPlatform = 'taobao_ecommerce';
        platformLabel = parsed.platformLabel || '淘宝/电商';
      } else if (!platformLabel && parsed.platformLabel) {
        platformLabel = parsed.platformLabel;
      }
      if (!orderDate && parsed.orderDate) orderDate = parsed.orderDate;
      if (parsed.rawTextHint) combinedHint = `${combinedHint} ${parsed.rawTextHint}`;
      allExtracted.push(...parsed.items);
    }
  } else {
    // Text-only order paste parsing (works with ANY text LLM including DeepSeek)
    const client = await textClientFactory();
    const messages: ChatMessage[] = [
      { content: SYSTEM_PROMPT, role: 'system' },
      { content: `请从以下订货单文本中提取所有货品与平台类型，输出 JSON：\n\n${rawOrderText}`, role: 'user' },
    ];
    const response = await client.chat({
      jsonMode: true,
      maxTokens: 2_800,
      messages,
      temperature: 0,
    });
    usedModel = response.model;
    totalTokens += response.usage.total_tokens ?? 0;
    const parsed = parseModelExtraction(response.content);
    detectedPlatform = parsed.detectedPlatform;
    platformLabel = parsed.platformLabel;
    orderDate = parsed.orderDate;
    combinedHint = `${combinedHint} ${parsed.rawTextHint}`;
    allExtracted.push(...parsed.items);
  }

  const deduped = dedupeExtractedItems(allExtracted);

  // Deterministic platform enforcement:
  // If hallmarks of 门店管家 are present, force mendian_guanjia (6 days) reliably.
  const mgCodeHits = deduped.filter((item) => looksLikeMendianGuanjiaCode(item.productCode)).length;
  const hasMendianGuanjiaKeywords = /门店管家|叫货详情|叫货日期|配送日期|已购\s*\d+\s*个商品|返订/.test(combinedHint);
  const hasEcommerceKeywords = /淘宝|天猫|拼多多|京东|1688|抖音|下单|实付款|快递/.test(combinedHint);

  if (detectedPlatform === 'mendian_guanjia' || hasMendianGuanjiaKeywords || mgCodeHits >= 3) {
    detectedPlatform = 'mendian_guanjia';
    platformLabel = '门店管家';
  } else if (detectedPlatform === 'taobao_ecommerce' || hasEcommerceKeywords) {
    detectedPlatform = 'taobao_ecommerce';
    platformLabel = platformLabel || '淘宝/电商';
  } else {
    detectedPlatform = 'other';
    platformLabel = platformLabel || '其他渠道';
  }

  const expectedDays = detectedPlatform === 'mendian_guanjia' ? mgDays : defaultDays;

  const matchedItems: ParsedProcurementItem[] = deduped.map((item) => {
    const match = matchStoreProduct(item, storeProducts);
    return {
      matchConfidence: match.confidence,
      matchedProductId: match.product?.id ?? null,
      matchedProductName: match.product?.name ?? null,
      matchedSpec: match.product?.spec ?? item.spec,
      matchedUnit: match.product?.count_unit ?? item.unit,
      name: item.name,
      productCode: item.productCode,
      quantity: item.quantity,
      spec: item.spec,
      unit: item.unit,
    };
  });

  return {
    detectedPlatform,
    expectedDays,
    items: matchedItems,
    model: usedModel,
    orderDate,
    platformLabel,
    totalTokens: totalTokens || null,
  };
};
