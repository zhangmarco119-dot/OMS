export interface UnitConversionResult {
  converted: boolean;
  factor: number | null;
  formula: string;
  normalizedFromUnit: string;
  normalizedToUnit: string;
  value: number | null;
}

export interface ParsedSpecFactor {
  fromUnit: string;
  toUnit: string;
  factor: number; // 1 fromUnit = factor * toUnit
  label: string;
}

const MASS_TO_GRAMS: Record<string, number> = {
  g: 1,
  克: 1,
  kg: 1000,
  千克: 1000,
  公斤: 1000,
  斤: 500,
  两: 50,
};

const VOLUME_TO_ML: Record<string, number> = {
  ml: 1,
  毫升: 1,
  l: 1000,
  升: 1000,
};

const DIMENSION_ONLY_UNITS = new Set(['mm', 'cm', 'm', '厘米', '毫米', '米', '目', 'oz', '寸']);
const PIECE_SYNONYMS = new Set(['个', '只', '支', '枚', '粒', '颗']);

export const normalizeUnitToken = (raw: string | null | undefined): string => {
  const cleaned = (raw ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, '')
    .toLowerCase();
  if (!cleaned) return '';
  if (cleaned === '克') return 'g';
  if (cleaned === '千克' || cleaned === '公斤') return 'kg';
  if (cleaned === '毫升') return 'ml';
  if (cleaned === '升') return 'l';
  return cleaned;
};

export const displayUnitToken = (raw: string | null | undefined): string => (raw ?? '').normalize('NFKC').trim();

export const roundQty = (value: number, decimals = 3): number => {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
};

export const formatCompactQty = (value: number | null | undefined, maxDecimals = 2): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const rounded = roundQty(value, maxDecimals);
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
};

const isMassUnit = (unit: string) => Object.prototype.hasOwnProperty.call(MASS_TO_GRAMS, unit);
const isVolumeUnit = (unit: string) => Object.prototype.hasOwnProperty.call(VOLUME_TO_ML, unit);
const isUniversalUnit = (unit: string) => isMassUnit(unit) || isVolumeUnit(unit);

const universalRatio = (fromUnit: string, toUnit: string): number | null => {
  if (fromUnit === toUnit) return 1;
  if (isMassUnit(fromUnit) && isMassUnit(toUnit)) {
    return MASS_TO_GRAMS[fromUnit] / MASS_TO_GRAMS[toUnit];
  }
  if (isVolumeUnit(fromUnit) && isVolumeUnit(toUnit)) {
    return VOLUME_TO_ML[fromUnit] / VOLUME_TO_ML[toUnit];
  }
  return null;
};

const sameUnitFamily = (a: string, b: string): boolean => {
  if (!a || !b) return false;
  if (a === b) return true;
  if (isMassUnit(a) && isMassUnit(b)) return true;
  if (isVolumeUnit(a) && isVolumeUnit(b)) return true;
  if (PIECE_SYNONYMS.has(a) && PIECE_SYNONYMS.has(b)) return true;
  return false;
};

const normalizeSpecString = (spec: string): string => spec
  .normalize('NFKC')
  .replace(/✖️|✖|×|✕|＊/g, '*')
  .replace(/（/g, '(')
  .replace(/）/g, ')')
  .replace(/，/g, ',')
  .replace(/；/g, ';')
  .trim();

const UNIT_CHAR_CLASS = '[a-zA-Z\\u4e00-\\u9fa5]{1,4}';

const pushEdge = (
  edges: ParsedSpecFactor[],
  fromRaw: string,
  toRaw: string,
  factor: number,
  label: string,
) => {
  const fromUnit = normalizeUnitToken(fromRaw);
  const toUnit = normalizeUnitToken(toRaw);
  if (!fromUnit || !toUnit || fromUnit === toUnit) return;
  if (!Number.isFinite(factor) || factor <= 0) return;
  if (DIMENSION_ONLY_UNITS.has(fromUnit) || DIMENSION_ONLY_UNITS.has(toUnit)) return;
  if (isUniversalUnit(fromUnit) && isUniversalUnit(toUnit)) return;
  edges.push({ fromUnit, toUnit, factor, label });
};

/**
 * Parses real-world StoreHub product specs into directed packaging conversion factors
 * (`1 fromUnit = factor * toUnit`).
 *
 * Examples handled:
 * - `125g/盒` -> 1 盒 = 125 g
 * - `1Kg/瓶×12瓶/箱` -> 1 瓶 = 1 kg, 1 箱 = 12 瓶
 * - `15g×30包/袋×10袋/箱` -> 1 包 = 15 g, 1 袋 = 30 包, 1 箱 = 10 袋
 * - `20g×10包/盒` -> 1 包 = 20 g, 1 盒 = 10 包
 * - `袋(1000g)`, `瓶(650g)`, `包(400g)` -> 1 袋 = 1000 g
 * - `2000支/箱(100支/包*20包)` -> 1 箱 = 2000 支, 1 包 = 100 支
 * - `5000ml` (with countUnit `瓶`) -> 1 瓶 = 5000 ml
 * - `50×30mm, 1250张/卷×48卷/箱` -> ignores `50×30mm`, extracts `1 卷 = 1250 张`, `1 箱 = 48 卷`
 */
export const parseSpecConversionEdges = (spec: string | null | undefined, countUnit?: string | null): ParsedSpecFactor[] => {
  const raw = normalizeSpecString(spec ?? '');
  if (!raw || raw === '无' || raw === '散装') return [];

  const edges: ParsedSpecFactor[] = [];

  // 1. Parenthetical container specs: `袋(1000g)`, `瓶(650g)`, `包(400g)`
  const parenContainerRegex = new RegExp(`(${UNIT_CHAR_CLASS})\\(\\s*(\\d+(?:\\.\\d+)?)\\s*(${UNIT_CHAR_CLASS})\\s*\\)`, 'g');
  for (const match of raw.matchAll(parenContainerRegex)) {
    const outerUnit = match[1];
    const num = Number(match[2]);
    const innerUnit = match[3];
    if (Number.isFinite(num) && num > 0 && !DIMENSION_ONLY_UNITS.has(normalizeUnitToken(innerUnit))) {
      pushEdge(edges, outerUnit, innerUnit, num, `1${outerUnit}=${num}${innerUnit}`);
    }
  }

  // 2. Chained inner multiplier without slash before outer ratio:
  //    e.g. `15g*30包/袋`, `20g*10包/盒`, `14g*240盒/箱`
  const chainedRegex = new RegExp(
    `(?:^|[^\\d/a-zA-Z\\u4e00-\\u9fa5])(\\d+(?:\\.\\d+)?)\\s*(${UNIT_CHAR_CLASS})\\s*\\*\\s*(\\d+(?:\\.\\d+)?)\\s*(${UNIT_CHAR_CLASS})\\s*/\\s*(${UNIT_CHAR_CLASS})`,
    'g',
  );
  for (const match of raw.matchAll(chainedRegex)) {
    const innerNum = Number(match[1]);
    const innerUnit = match[2];
    const midNum = Number(match[3]);
    const midUnit = match[4];
    const outerUnit = match[5];
    if (DIMENSION_ONLY_UNITS.has(normalizeUnitToken(innerUnit))) continue;
    pushEdge(edges, midUnit, innerUnit, innerNum, `1${midUnit}=${innerNum}${innerUnit}`);
    pushEdge(edges, outerUnit, midUnit, midNum, `1${outerUnit}=${midNum}${midUnit}`);
  }

  // 3. Explicit ratio tokens `<num><innerUnit>/<outerUnit>` everywhere (including inside parentheses)
  const ratioRegex = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${UNIT_CHAR_CLASS})\\s*/\\s*(${UNIT_CHAR_CLASS})`, 'g');
  for (const match of raw.matchAll(ratioRegex)) {
    const num = Number(match[1]);
    const innerUnit = match[2];
    const outerUnit = match[3];
    pushEdge(edges, outerUnit, innerUnit, num, `1${outerUnit}=${num}${innerUnit}`);
  }

  // 4. Implicit single-scalar spec when no explicit ratio was found:
  //    e.g. spec `5000ml`, countUnit `瓶` -> `1 瓶 = 5000 ml`
  //    Guard: never bind `500克` when countUnit is `g` (same universal family!)
  const normCountUnit = normalizeUnitToken(countUnit);
  if (edges.length === 0 && normCountUnit) {
    const singleScalar = raw.match(new RegExp(`^(?:约)?\\s*(\\d+(?:\\.\\d+)?)\\s*(${UNIT_CHAR_CLASS})$`));
    if (singleScalar) {
      const num = Number(singleScalar[1]);
      const innerUnit = normalizeUnitToken(singleScalar[2]);
      if (
        Number.isFinite(num)
        && num > 0
        && !DIMENSION_ONLY_UNITS.has(innerUnit)
        && !sameUnitFamily(innerUnit, normCountUnit)
      ) {
        pushEdge(edges, normCountUnit, innerUnit, num, `1${displayUnitToken(countUnit)}=${num}${singleScalar[2]}`);
      }
    }
  }

  return edges;
};

interface GraphEdge {
  to: string;
  factor: number;
  note: string;
}

const buildUnitGraph = (specEdges: ParsedSpecFactor[]): Map<string, GraphEdge[]> => {
  const graph = new Map<string, GraphEdge[]>();
  const add = (from: string, to: string, factor: number, note: string) => {
    const list = graph.get(from) ?? [];
    list.push({ to, factor, note });
    graph.set(from, list);
  };

  for (const edge of specEdges) {
    add(edge.fromUnit, edge.toUnit, edge.factor, edge.label);
    add(edge.toUnit, edge.fromUnit, 1 / edge.factor, edge.label);
  }

  // Connect universal mass/volume families inside the graph so multi-hop conversions
  // like `斤 -> g -> 盒` (via `125g/盒`) or `kg -> g -> 袋` work automatically.
  const massUnits = Object.keys(MASS_TO_GRAMS);
  for (const unit of massUnits) {
    if (unit === 'g') continue;
    add(unit, 'g', MASS_TO_GRAMS[unit], `1${unit}=${MASS_TO_GRAMS[unit]}g`);
    add('g', unit, 1 / MASS_TO_GRAMS[unit], `1${unit}=${MASS_TO_GRAMS[unit]}g`);
  }

  const volumeUnits = Object.keys(VOLUME_TO_ML);
  for (const unit of volumeUnits) {
    if (unit === 'ml') continue;
    add(unit, 'ml', VOLUME_TO_ML[unit], `1${unit}=${VOLUME_TO_ML[unit]}ml`);
    add('ml', unit, 1 / VOLUME_TO_ML[unit], `1${unit}=${VOLUME_TO_ML[unit]}ml`);
  }

  // Connect piece synonyms (个/只/支/枚/粒/颗) softly with factor 1 so specs like
  // `200只/箱（25个/捆×8捆）` and arrivals in `只` vs `个` bridge cleanly.
  const pieces = [...PIECE_SYNONYMS];
  for (const unit of pieces) {
    if (unit === '个') continue;
    add(unit, '个', 1, `${unit}≈个`);
    add('个', unit, 1, `个≈${unit}`);
  }

  return graph;
};

const findConversionFactor = (
  fromUnit: string,
  toUnit: string,
  specEdges: ParsedSpecFactor[],
): { factor: number; notes: string[] } | null => {
  if (!fromUnit || !toUnit) return null;
  if (fromUnit === toUnit) return { factor: 1, notes: [] };

  const directUniversal = universalRatio(fromUnit, toUnit);
  if (directUniversal !== null) {
    return {
      factor: directUniversal,
      notes: [`1${fromUnit}=${roundQty(directUniversal, 4)}${toUnit}`],
    };
  }

  const graph = buildUnitGraph(specEdges);
  const visited = new Set<string>([fromUnit]);
  const queue: Array<{ unit: string; factor: number; notes: string[]; hops: number }> = [
    { unit: fromUnit, factor: 1, notes: [], hops: 0 },
  ];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.hops >= 5) continue;
    const neighbors = graph.get(current.unit) ?? [];
    for (const edge of neighbors) {
      if (visited.has(edge.to)) continue;
      const nextFactor = current.factor * edge.factor;
      const nextNotes = edge.note ? [...current.notes, edge.note] : current.notes;
      if (edge.to === toUnit) {
        return { factor: nextFactor, notes: nextNotes };
      }
      visited.add(edge.to);
      queue.push({ unit: edge.to, factor: nextFactor, notes: nextNotes, hops: current.hops + 1 });
    }
  }

  return null;
};

/**
 * Unwraps compound/dirty unit fields seen in historical arrival entries:
 * - `5222g` with quantity `1` -> quantity `5222`, unit `g`
 * - `4瓶` with quantity `1` -> quantity `4`, unit `瓶`
 * - `1千克/盒` with quantity `48` -> quantity `48`, unit `kg` (per arrived box!)
 */
export const unwrapQuantityAndUnit = (
  quantity: number,
  rawUnit: string | null | undefined,
): { quantity: number; unit: string; unwrapNote: string | null } => {
  const normalized = (rawUnit ?? '').normalize('NFKC').trim();
  if (!normalized) return { quantity, unit: '', unwrapNote: null };

  // Pattern 1: compound ratio unit like `1千克/盒` or `500g/袋`
  const compoundRatio = normalized.match(new RegExp(`^(\\d+(?:\\.\\d+)?)\\s*(${UNIT_CHAR_CLASS})\\s*/\\s*(${UNIT_CHAR_CLASS})$`));
  if (compoundRatio) {
    const factor = Number(compoundRatio[1]);
    const innerUnit = normalizeUnitToken(compoundRatio[2]);
    if (Number.isFinite(factor) && factor > 0 && innerUnit) {
      return {
        quantity: quantity * factor,
        unit: innerUnit,
        unwrapNote: `${normalized}→每份${factor}${compoundRatio[2]}`,
      };
    }
  }

  // Pattern 2: leading number + unit like `5222g`, `7000g`, `4瓶`, `1盒`
  const scalarUnit = normalized.match(new RegExp(`^(\\d+(?:\\.\\d+)?)\\s*(${UNIT_CHAR_CLASS})$`));
  if (scalarUnit) {
    const factor = Number(scalarUnit[1]);
    const innerUnit = normalizeUnitToken(scalarUnit[2]);
    if (Number.isFinite(factor) && factor > 0 && innerUnit) {
      return {
        quantity: quantity * factor,
        unit: innerUnit,
        unwrapNote: `${quantity}×${normalized}`,
      };
    }
  }

  return {
    quantity,
    unit: normalizeUnitToken(normalized),
    unwrapNote: null,
  };
};

export const convertQuantity = (
  quantity: number,
  fromUnitRaw: string | null | undefined,
  toUnitRaw: string | null | undefined,
  spec?: string | null,
  secondarySpec?: string | null,
): UnitConversionResult => {
  const targetUnit = normalizeUnitToken(toUnitRaw);
  const unwrapped = unwrapQuantityAndUnit(quantity, fromUnitRaw);

  if (!Number.isFinite(quantity) || !targetUnit || !unwrapped.unit) {
    return {
      converted: false,
      factor: null,
      formula: '缺少单位信息',
      normalizedFromUnit: unwrapped.unit,
      normalizedToUnit: targetUnit,
      value: null,
    };
  }

  if (unwrapped.unit === targetUnit) {
    const value = roundQty(unwrapped.quantity, 3);
    const factor = quantity === 0 ? 1 : unwrapped.quantity / quantity;
    return {
      converted: true,
      factor,
      formula: unwrapped.unwrapNote
        ? `${unwrapped.unwrapNote}=${value}${displayUnitToken(toUnitRaw)}`
        : '同单位直计',
      normalizedFromUnit: unwrapped.unit,
      normalizedToUnit: targetUnit,
      value,
    };
  }

  const edges = [
    ...parseSpecConversionEdges(spec, toUnitRaw),
    ...(secondarySpec && secondarySpec !== spec ? parseSpecConversionEdges(secondarySpec, fromUnitRaw) : []),
  ];

  const found = findConversionFactor(unwrapped.unit, targetUnit, edges);
  if (!found) {
    return {
      converted: false,
      factor: null,
      formula: `无法从「${displayUnitToken(fromUnitRaw)}」自动换算为「${displayUnitToken(toUnitRaw)}」`,
      normalizedFromUnit: unwrapped.unit,
      normalizedToUnit: targetUnit,
      value: null,
    };
  }

  const value = roundQty(unwrapped.quantity * found.factor, 3);
  const effectiveFactor = quantity === 0 ? found.factor : (unwrapped.quantity * found.factor) / quantity;
  const parts = [
    ...(unwrapped.unwrapNote ? [unwrapped.unwrapNote] : []),
    ...found.notes,
  ];

  return {
    converted: true,
    factor: effectiveFactor,
    formula: parts.length ? parts.join('，') : `${displayUnitToken(fromUnitRaw)}→${displayUnitToken(toUnitRaw)}`,
    normalizedFromUnit: unwrapped.unit,
    normalizedToUnit: targetUnit,
    value,
  };
};

/**
 * Extracts plausible packaging/unit scaling factors for a product (e.g. 500 for `500g/袋`,
 * 50 for `50个/条`, 20 for `20条/箱`) to detect likely unit-mixup entry errors during inventory.
 */
export const getPackagingSuspicionFactors = (
  spec: string | null | undefined,
  countUnit: string | null | undefined,
): Array<{ factor: number; label: string }> => {
  const normCount = normalizeUnitToken(countUnit);
  if (!normCount) return [];
  const edges = parseSpecConversionEdges(spec, countUnit);
  const result: Array<{ factor: number; label: string }> = [];
  const seen = new Set<number>();

  for (const edge of edges) {
    if (edge.fromUnit === normCount && edge.factor >= 5) {
      if (!seen.has(edge.factor)) {
        seen.add(edge.factor);
        result.push({ factor: edge.factor, label: `疑似按「${edge.toUnit}」填报（${edge.label}）` });
      }
      if (isMassUnit(edge.toUnit) && edge.toUnit !== 'g') {
        const gramFactor = roundQty(edge.factor * MASS_TO_GRAMS[edge.toUnit], 2);
        if (gramFactor >= 5 && !seen.has(gramFactor)) {
          seen.add(gramFactor);
          result.push({ factor: gramFactor, label: `疑似按克(g)填报（1${displayUnitToken(countUnit)}=${gramFactor}g）` });
        }
      }
      if (isVolumeUnit(edge.toUnit) && edge.toUnit !== 'ml') {
        const mlFactor = roundQty(edge.factor * VOLUME_TO_ML[edge.toUnit], 2);
        if (mlFactor >= 5 && !seen.has(mlFactor)) {
          seen.add(mlFactor);
          result.push({ factor: mlFactor, label: `疑似按毫升(ml)填报（1${displayUnitToken(countUnit)}=${mlFactor}ml）` });
        }
      }
    }
    if (edge.toUnit === normCount && edge.factor >= 4) {
      const inv = 1 / edge.factor;
      if (!seen.has(inv)) {
        seen.add(inv);
        result.push({ factor: inv, label: `疑似按大单位「${edge.fromUnit}」填报（${edge.label}）` });
      }
    }
  }

  // Also check 500x (斤 <-> g) or 1000x (kg <-> g) if counted in weight units
  if (normCount === 'g') {
    for (const [factor, label] of [[1 / 500, '疑似按「斤」填报而盘点单位为 g'], [1 / 1000, '疑似按「kg」填报而盘点单位为 g']] as const) {
      if (!seen.has(factor)) {
        seen.add(factor);
        result.push({ factor, label });
      }
    }
  } else if (normCount === '斤') {
    if (!seen.has(500)) result.push({ factor: 500, label: '疑似按「g」填报而盘点单位为 斤' });
  }

  return result;
};
