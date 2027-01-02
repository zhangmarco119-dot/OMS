import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardCheck as ClipboardClock,
  ExternalLink,
  Filter,
  Layers,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { PageShell } from '../components/layout/PageShell';
import { EmptyState, ErrorState, FeedbackBanner, SkeletonCard, StatusBadge } from '../components/ui/Feedback';
import { SectionCard } from '../components/ui/Surface';
import { useAuth } from '../features/auth/AuthContext';
import { mergeConsecutiveOperationLogs } from '../features/operation-logs/smartMergeLogs';
import { todayInChina } from '../features/payroll/model';
import { fetchWithCache, getCachedQuery, invalidateQueryCache } from '../lib/queryCache';
import { supabase } from '../lib/supabase';
import { useRememberedPageState } from '../lib/useRememberedPageState';
import {
  loadOperationLogActors,
  loadOperationLogs,
  uniqueOperationLogs,
  OPERATION_LOGS_CHANGED_EVENT,
  type OperationLog,
  type OperationLogActor,
  type OperationLogCursor,
  type OperationLogFilters,
  type OperationLogPageResult,
} from '../services/operation-logs.service';
import type { Json } from '../types/database';

type DatePreset = 'all' | 'today' | '7d' | '30d' | 'custom';

const moduleLabels: Record<string, string> = {
  account: '账号管理',
  arrival: '到货',
  attendance: '考勤',
  auth: '登录',
  inventory_order: '点货订货',
  notice: '公告',
  operation_report: '运营报告',
  operation_report_template: '运营报告模板',
  payroll: '薪资',
  penalty: '处罚',
  product: '货品',
  sop: 'SOP',
  store: '门店经营',
  task: '任务',
  task_template: '任务模板',
  tax_accounting: '税务与员工信息',
  work_hours: '工时',
};

const metadataLabels: Record<string, string> = {
  afterStatus: '操作后状态',
  beforeStatus: '操作前状态',
  changedFields: '变更字段',
  clientPlatform: '设备平台',
  clientRelease: '客户端版本',
  entityLabel: '记录名称',
  loginMethod: '登录方式',
  pagePath: '访问页面',
  period: '查看期间',
  reportDate: '业务日期',
  scope: '查看范围',
  statusFilter: '状态筛选',
  storeName: '所属门店',
  targetDisplayName: '目标姓名',
  targetUsername: '目标账号',
  taskType: '单据类型',
  viewType: '查看内容',
};

const fieldLabels: Record<string, string> = {
  admin_note: '管理员备注',
  amount: '金额',
  anomaly_alerts_enabled: '异常提醒开关',
  approved_hourly_rate: '审批时薪',
  archived_at: '归档时间',
  arrival_date: '到货日期',
  arrival_time: '到货时间',
  as_of_date: '统计截止日',
  calibration_cycle_interval: '标定周期',
  carrier_name: '配送物流',
  category_code: '货品分类',
  closed_from: '关店日期',
  commission_enabled: '提成开关',
  commission_rate: '提成比例',
  confirmed: '参数确认状态',
  confirmed_at: '确认时间',
  count_unit: '盘点单位',
  display_name: '姓名',
  due_at: '截止时间',
  effective_from: '生效日期',
  employment_type: '用工类型',
  extra_reward_amount: '额外奖励',
  feedback_type: '反馈类型',
  full_attendance_bonus_amount: '全勤奖金额',
  full_attendance_bonus_enabled: '全勤奖开关',
  full_name: '姓名',
  full_performance_amount: '满绩效金额',
  hours: '工时数',
  housing_enabled: '房补开关',
  individual_income_tax: '个人所得税',
  is_active: '启用状态',
  issued_at: '发送时间',
  item_ai_analysis_enabled: '单品AI分析开关',
  level: '处罚等级',
  manual_cumulative_amount: '手动录入营收',
  monthly_base_salary: '月基本工资',
  monthly_housing_allowance: '月房补标准',
  name: '名称',
  note: '备注',
  overtime_date: '工时日期',
  periodic_calibration_enabled: '周期标定开关',
  product_code: '货品编码',
  published_at: '发布时间',
  reason: '原因说明',
  regularization_date: '转正日期',
  reopened_from: '恢复营业日期',
  report_date: '报告日期',
  resume_sales_sync: '恢复营收同步',
  review_note: '审核意见',
  role: '账号身份',
  service_award_amount: '工龄奖金额',
  service_award_enabled: '工龄奖开关',
  sort_order: '排序号',
  spec: '规格',
  status: '状态',
  store_id: '所属门店',
  submitted_at: '提交时间',
  title: '标题',
  updated_at: '更新时间',
  username: '账号名',
  void_reason: '作废原因',
  withdrawn_at: '撤回时间',
};

const valueLabels: Record<string, string> = {
  account: '账号登录',
  active: '使用中',
  all: '全部',
  all_authorized_stores: '全部授权门店',
  approved: '已通过',
  archived: '已归档',
  cancelled: '已取消',
  confirmed: '已确认',
  disabled: '已禁用',
  draft: '草稿',
  email: '邮箱登录',
  enabled: '已启用',
  estimate_detail: '预估薪资详情',
  estimate_summary: '员工薪资汇总',
  ignored: '已忽略',
  in_progress: '进行中',
  inventory: '点货单',
  issued: '已发送',
  login: '登录系统',
  month_detail: '考勤详情',
  month_summary: '月度考勤汇总',
  open: '待处理',
  order: '订货单',
  overdue: '已逾期',
  payslip_detail: '工资单详情',
  payslip_list: '工资单列表',
  pending: '待处理',
  published: '已发布',
  rejected: '已驳回',
  resolved: '已处理',
  resubmitted: '已重新提交',
  retracted: '已撤回',
  self: '本人',
  settings: '薪资配置',
  single_store: '单个门店',
  submitted: '已提交',
  viewed: '已查阅',
  voided: '已作废',
  withdrawn: '已撤回',
};

const HIDDEN_METADATA_KEYS = new Set([
  'activityCategory',
  'clientPlatform',
  'clientRelease',
  'dedupeWindowSeconds',
  'entityLabel',
  'eventKey',
  'pagePath',
  'requestEventId',
  'targetProfileId',
]);

const roleText = (
  role: OperationLog['actor_role_snapshot'],
  employmentType: OperationLog['actor_employment_type_snapshot'],
) => (
  employmentType === 'part_time'
    ? '兼职'
    : role === 'admin'
      ? '管理员'
      : role === 'manager'
        ? '店长'
        : role === 'staff'
          ? '员工'
          : '系统'
);

const actorRoleText = (actor: OperationLogActor) => roleText(actor.role, actor.employmentType);

const actionLabel = (row: OperationLog) => {
  if (row.operation === 'login') return '登录';
  if (row.operation === 'viewed') return '查看';
  if (row.operation === 'created') return '新建';
  if (row.operation === 'deleted') return '删除';
  const before = row.metadata.beforeStatus;
  const after = row.metadata.afterStatus;
  if (row.entity_type === 'payroll_payslips' && before !== after) {
    if (after === 'issued') return '发送工资单';
    if (after === 'confirmed') return '确认工资单';
    if (after === 'withdrawn') return '撤回工资单';
  }
  if (row.entity_type === 'products' && before !== after) {
    if (after === 'archived') return '归档货品';
    if (after === 'active') return '恢复货品';
  }
  if (row.entity_type === 'profiles' && before !== after) {
    if (after === 'disabled') return '禁用账号';
    if (after === 'enabled') return '启用账号';
  }
  if (after === 'published') return '发布';
  if (after === 'archived') return '归档';
  if (after === 'submitted' || after === 'resubmitted') return '提交';
  if (after === 'approved' || after === 'resolved') return '审批通过';
  if (after === 'rejected' || after === 'ignored') return '驳回';
  if (after === 'voided') return '作废';
  if (after === 'cancelled') return '撤销';
  if (before === 'published' && (after === 'draft' || after === 'retracted')) return '撤回';
  return '修改';
};

const actionVisualStyle = (row: OperationLog) => {
  const label = actionLabel(row);
  if (row.operation === 'deleted' || row.module === 'penalty' || label === '作废' || label === '禁用账号') {
    return { badge: 'danger' as const, border: 'border-l-red-500' };
  }
  if (['驳回', '撤回', '撤回工资单', '撤销', '归档', '归档货品'].includes(label)) {
    return { badge: 'warning' as const, border: 'border-l-amber-500' };
  }
  if (['新建', '发布', '审批通过', '确认工资单', '恢复货品', '启用账号'].includes(label)) {
    return { badge: 'success' as const, border: 'border-l-brand-500' };
  }
  if (row.operation === 'login' || row.operation === 'viewed') {
    return { badge: 'neutral' as const, border: 'border-l-slate-300' };
  }
  return { badge: 'info' as const, border: 'border-l-sky-500' };
};

const getEntityLink = (row: OperationLog): { label: string; to: string } | null => {
  if (row.operation === 'deleted') return null;
  const id = row.entity_id;
  if (row.entity_type === 'v2_tasks' && id) return { label: '查看任务', to: `/app/admin/tasks/${id}` };
  if (row.entity_type === 'arrival_reports' && id) return { label: '查看到货单', to: `/app/admin/arrivals/${id}` };
  if (row.entity_type === 'tasks' && id) return { label: '查看单据', to: `/app/history/${id}` };
  if (row.entity_type === 'products' && id) {
    const storeQuery = row.store_id ? `?storeId=${encodeURIComponent(row.store_id)}` : '';
    return { label: '查看货品详情', to: `/app/admin/products/${id}${storeQuery}` };
  }
  if (row.entity_type === 'v2_notices' && id) return { label: '查看公告', to: `/app/notices/${id}` };
  if (row.entity_type === 'v2_sops' && id) return { label: '查看 SOP', to: `/app/sops/${id}` };
  if (row.entity_type === 'operation_reports' && id) return { label: '查看运营报告', to: `/app/operation-reports/${id}` };
  if (row.module === 'payroll') return { label: '进入薪资管理', to: '/app/admin/payroll' };
  if (row.module === 'attendance') return { label: '进入考勤管理', to: '/app/admin/attendance' };
  if (row.module === 'work_hours') return { label: '进入工时计薪', to: '/app/admin/payroll?tab=overtime' };
  if (row.module === 'penalty') return { label: '进入处罚管理', to: '/app/admin/payroll?tab=penalties' };
  if (row.module === 'tax_accounting') return { label: '进入税务与记账', to: '/app/admin/tax-accounting' };
  return null;
};

const shiftIsoDate = (isoDate: string, deltaDays: number) => {
  const date = new Date(`${isoDate}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + deltaDays);
  return date.toISOString().slice(0, 10);
};

const chinaIsoDateOf = (isoTimestamp: string) => {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return isoTimestamp.slice(0, 10);
  const parts = new Intl.DateTimeFormat('en-CA', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
  }).formatToParts(date);
  const at = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${at('year')}-${at('month')}-${at('day')}`;
};

const formatClockTime = (value: string) => (
  new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    hour12: false,
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'Asia/Shanghai',
  }).format(new Date(value))
);

const formatDateGroupHeader = (isoDate: string, today: string) => {
  const yesterday = shiftIsoDate(today, -1);
  const [year, month, day] = isoDate.split('-');
  const dateObj = new Date(`${isoDate}T12:00:00+08:00`);
  const weekday = Number.isNaN(dateObj.getTime())
    ? ''
    : new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', weekday: 'short' }).format(dateObj);
  if (isoDate === today) return `今天 · ${Number(month)}月${Number(day)}日 ${weekday}`;
  if (isoDate === yesterday) return `昨天 · ${Number(month)}月${Number(day)}日 ${weekday}`;
  const currentYear = today.slice(0, 4);
  return year === currentYear
    ? `${Number(month)}月${Number(day)}日 ${weekday}`
    : `${year}年${Number(month)}月${Number(day)}日 ${weekday}`;
};

const metadataValue = (key: string, value: Json | undefined) => {
  if (key === 'changedFields' && Array.isArray(value)) {
    return value.map((item) => fieldLabels[String(item)] ?? String(item)).join('、') || '无可展示字段';
  }
  if (value === true) return '是';
  if (value === false) return '否';
  if (Array.isArray(value)) return value.map(String).join('、');
  if (value && typeof value === 'object') return JSON.stringify(value);
  const text = value == null ? '' : String(value);
  return valueLabels[text] ?? text;
};

const inferDatePreset = (startDate: string, endDate: string, today: string): DatePreset => {
  if (!startDate && !endDate) return 'all';
  if (startDate === today && endDate === today) return 'today';
  if (startDate === shiftIsoDate(today, -6) && endDate === today) return '7d';
  if (startDate === shiftIsoDate(today, -29) && endDate === today) return '30d';
  return 'custom';
};

const LOGS_CACHE_STALE_MS = 15_000;
const ACTORS_CACHE_STALE_MS = 5 * 60_000;
const RAW_PAGE_LIMIT = 30;
const SMART_MERGE_PAGE_LIMIT = 80;
const TARGET_INITIAL_MERGED_CARDS = 20;
const TARGET_MORE_MERGED_CARDS = 15;
const MAX_AUTO_FILL_BATCHES = 3;

const countMergedCardsByDay = (rows: readonly OperationLog[]) => {
  const byDate = new Map<string, OperationLog[]>();
  for (const row of rows) {
    const dateKey = chinaIsoDateOf(row.occurred_at);
    const list = byDate.get(dateKey);
    if (list) list.push(row);
    else byDate.set(dateKey, [row]);
  }
  let totalCards = 0;
  for (const dayRows of byDate.values()) {
    totalCards += mergeConsecutiveOperationLogs(dayRows, { labelResolver: actionLabel }).length;
  }
  return totalCards;
};

export function AdminOperationLogsPage() {
  const auth = useAuth();
  const today = useMemo(() => todayInChina(), []);

  const [search, setSearch] = useRememberedPageState('operation-log-search', '');
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const [actorId, setActorId] = useRememberedPageState('operation-log-actor', '');
  const [storeId, setStoreId] = useRememberedPageState('operation-log-store', '');
  const [module, setModule] = useRememberedPageState('operation-log-module', '');
  const [operation, setOperation] = useRememberedPageState('operation-log-operation', '');
  const [startDate, setStartDate] = useRememberedPageState('operation-log-start', '');
  const [endDate, setEndDate] = useRememberedPageState('operation-log-end', '');
  const [excludeActorId, setExcludeActorId] = useRememberedPageState('operation-log-exclude-actor-v2', '');
  const [keyOnly, setKeyOnly] = useRememberedPageState('operation-log-key-only-v2', false);
  const [smartMerge, setSmartMerge] = useRememberedPageState('operation-log-smart-merge', true);
  const [showAdvanced, setShowAdvanced] = useState(false);

  useEffect(() => {
    if (search === debouncedSearch) return;
    const timer = window.setTimeout(() => setDebouncedSearch(search), 220);
    return () => window.clearTimeout(timer);
  }, [debouncedSearch, search]);

  const filters = useMemo<OperationLogFilters>(() => ({
    actorId,
    endDate,
    excludeActorId,
    keyOnly,
    module,
    operation,
    search: debouncedSearch,
    startDate,
    storeId,
  }), [actorId, debouncedSearch, endDate, excludeActorId, keyOnly, module, operation, startDate, storeId]);

  const filterCacheKey = useMemo(() => `operation-logs:${JSON.stringify(filters)}`, [filters]);
  const cachedPage = getCachedQuery<OperationLogPageResult>(filterCacheKey);
  const cachedActors = getCachedQuery<OperationLogActor[]>('operation-log-actors');

  const [actors, setActors] = useState<OperationLogActor[]>(() => cachedActors ?? []);
  const [items, setItems] = useState<OperationLog[]>(() => cachedPage?.items ?? []);
  const [total, setTotal] = useState(() => cachedPage?.total ?? 0);
  const [rawOffset, setRawOffset] = useState(() => cachedPage?.rawCount ?? 0);
  const [hasMore, setHasMore] = useState(() => (cachedPage ? (cachedPage.hasMore ?? cachedPage.rawCount < cachedPage.total) : false));
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(() => (cachedPage ? 'ready' : 'loading'));
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [pendingNewCount, setPendingNewCount] = useState(0);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(() => (cachedPage ? new Date() : null));

  const loadGenerationRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const rawOffsetRef = useRef(cachedPage?.rawCount ?? 0);
  const nextCursorRef = useRef<OperationLogCursor | null>(cachedPage?.nextCursor ?? null);
  const hasLoadedMoreRef = useRef(false);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const itemsRef = useRef<OperationLog[]>(cachedPage?.items ?? []);
  itemsRef.current = items;
  const smartMergeRef = useRef(smartMerge);
  smartMergeRef.current = smartMerge;

  const datePreset = inferDatePreset(startDate, endDate, today);
  const excludingSelf = Boolean(auth.profile?.id && excludeActorId === auth.profile.id && !actorId);

  const advancedFilterCount = [
    actorId,
    excludeActorId && !excludingSelf ? excludeActorId : '',
    storeId,
    module,
    operation,
    datePreset === 'custom' ? 'custom' : '',
  ].filter(Boolean).length;

  const hasFilters = Boolean(actorId || endDate || excludeActorId || keyOnly || module || operation || search || startDate || storeId);

  const load = useCallback(async (options: { background?: boolean; force?: boolean } = {}) => {
    if (!supabase) { setStatus('error'); return; }
    const { background = false, force = false } = options;
    const isSmartMerge = smartMergeRef.current;
    const activeBatchLimit = isSmartMerge ? SMART_MERGE_PAGE_LIMIT : RAW_PAGE_LIMIT;
    const requestFilters: OperationLogFilters = { ...filters, limit: activeBatchLimit };

    // Background polling when user has already paged down: detect new logs without resetting scroll
    if (background && hasLoadedMoreRef.current) {
      try {
        const latest = await loadOperationLogs(supabase, requestFilters, 0);
        const existingIds = new Set(itemsRef.current.map((r) => r.id));
        const freshCount = latest.items.filter((r) => !existingIds.has(r.id)).length;
        if (freshCount > 0) setPendingNewCount(freshCount);
      } catch {
        // Ignore silent background probe errors
      }
      return;
    }

    const generation = loadGenerationRef.current + 1;
    loadGenerationRef.current = generation;

    const cached = !force ? getCachedQuery<OperationLogPageResult>(filterCacheKey) : undefined;
    if (cached) {
      const nextHasMore = cached.hasMore ?? cached.rawCount < cached.total;
      rawOffsetRef.current = cached.rawCount;
      nextCursorRef.current = cached.nextCursor ?? null;
      hasLoadedMoreRef.current = false;
      setItems(cached.items);
      setRawOffset(cached.rawCount);
      setTotal(cached.total);
      setHasMore(nextHasMore);
      setPendingNewCount(0);
      setLoadMoreError(null);
      setStatus('ready');
      return;
    }

    if (itemsRef.current.length === 0 && !background) {
      setStatus('loading');
    } else if (!background) {
      setRefreshing(true);
    }

    try {
      const result = await fetchWithCache(
        filterCacheKey,
        async (): Promise<OperationLogPageResult> => {
          const first = await loadOperationLogs(supabase!, requestFilters, 0);
          if (!isSmartMerge) return first;

          let combined = first.items;
          let totalRaw = first.rawCount;
          let totalCount = first.total;
          let cursor = first.nextCursor ?? null;
          let hasMorePages = first.hasMore ?? first.rawCount < first.total;
          let lastBatchRaw = first.rawCount;
          let batches = 1;

          // Auto-fill extra cursor pages when heavy smart-merging collapses a full batch
          // into too few visible cards, capped at MAX_AUTO_FILL_BATCHES to stay fast.
          while (
            hasMorePages
            && cursor
            && lastBatchRaw >= activeBatchLimit
            && batches < MAX_AUTO_FILL_BATCHES
            && countMergedCardsByDay(combined) < TARGET_INITIAL_MERGED_CARDS
          ) {
            const next = await loadOperationLogs(supabase!, requestFilters, { cursor, offset: totalRaw });
            batches += 1;
            lastBatchRaw = next.rawCount;
            totalRaw += next.rawCount;
            if (next.total > totalCount) totalCount = next.total;
            combined = uniqueOperationLogs([...combined, ...next.items]);
            cursor = next.nextCursor ?? null;
            hasMorePages = next.hasMore ?? (next.rawCount >= activeBatchLimit && totalRaw < totalCount);
            if (next.rawCount === 0) break;
          }

          return {
            hasMore: hasMorePages,
            items: combined,
            nextCursor: cursor,
            rawCount: totalRaw,
            total: totalCount,
          };
        },
        { force, staleTimeMs: LOGS_CACHE_STALE_MS },
      );
      if (generation !== loadGenerationRef.current) return;
      const nextHasMore = result.hasMore ?? result.rawCount < result.total;
      rawOffsetRef.current = result.rawCount;
      nextCursorRef.current = result.nextCursor ?? null;
      hasLoadedMoreRef.current = false;
      setItems(result.items);
      setRawOffset(result.rawCount);
      setTotal(result.total);
      setHasMore(nextHasMore);
      setPendingNewCount(0);
      setLoadMoreError(null);
      setStatus('ready');
      setLastUpdatedAt(new Date());
    } catch {
      if (generation !== loadGenerationRef.current) return;
      if (itemsRef.current.length === 0) setStatus('error');
    } finally {
      if (generation === loadGenerationRef.current) setRefreshing(false);
    }
  }, [filterCacheKey, filters]);

  // Fire immediately when filters or debouncedSearch change (no artificial 250ms mount delay)
  useEffect(() => {
    void load();
  }, [load]);

  // Load actors with cache
  useEffect(() => {
    if (!supabase) return;
    void fetchWithCache(
      'operation-log-actors',
      () => loadOperationLogActors(supabase!),
      { staleTimeMs: ACTORS_CACHE_STALE_MS },
    )
      .then(setActors)
      .catch(() => setActors([]));
  }, []);

  // Gentle 30s background refresh & focus/event listener
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void load({ background: true, force: true });
    };
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    window.addEventListener(OPERATION_LOGS_CHANGED_EVENT, refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener(OPERATION_LOGS_CHANGED_EVENT, refresh);
    };
  }, [load]);

  // Mutually consistent filter setters (no confusing disabled conflicting fields)
  const selectActor = (nextActorId: string) => {
    setActorId(nextActorId);
    if (nextActorId) setExcludeActorId('');
  };

  const selectExcludeActor = (nextExcludeId: string) => {
    setExcludeActorId(nextExcludeId);
    if (nextExcludeId) setActorId('');
  };

  const toggleExcludeSelf = () => {
    if (!auth.profile?.id) return;
    if (excludingSelf) {
      setExcludeActorId('');
    } else {
      setActorId('');
      setExcludeActorId(auth.profile.id);
    }
  };

  const selectOperation = (nextOp: string) => {
    setOperation(nextOp);
    if (nextOp) setKeyOnly(false);
  };

  const toggleKeyOnly = (checked: boolean) => {
    setKeyOnly(checked);
    if (checked) setOperation('');
  };

  const applyDatePreset = (preset: Exclude<DatePreset, 'custom'>) => {
    if (preset === 'all') {
      setStartDate('');
      setEndDate('');
    } else if (preset === 'today') {
      setStartDate(today);
      setEndDate(today);
    } else if (preset === '7d') {
      setStartDate(shiftIsoDate(today, -6));
      setEndDate(today);
    } else if (preset === '30d') {
      setStartDate(shiftIsoDate(today, -29));
      setEndDate(today);
    }
  };

  const resetFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setActorId('');
    setExcludeActorId('');
    setKeyOnly(false);
    setStoreId('');
    setModule('');
    setOperation('');
    setStartDate('');
    setEndDate('');
  };

  const manualRefresh = () => {
    invalidateQueryCache('operation-logs:');
    void load({ force: true });
  };

  const more = useCallback(async () => {
    if (!supabase || loadingMoreRef.current) return;
    let offset = rawOffsetRef.current;
    let cursor = nextCursorRef.current;
    const generation = loadGenerationRef.current;
    const isSmartMerge = smartMergeRef.current;
    const activeBatchLimit = isSmartMerge ? SMART_MERGE_PAGE_LIMIT : RAW_PAGE_LIMIT;
    const requestFilters: OperationLogFilters = { ...filters, limit: activeBatchLimit };
    const baselineCards = isSmartMerge ? countMergedCardsByDay(itemsRef.current) : itemsRef.current.length;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      let combined = itemsRef.current;
      let latestTotal = total;
      let nextHasMore = false;
      let batches = 0;

      do {
        const result = await loadOperationLogs(
          supabase,
          requestFilters,
          cursor ? { cursor, offset } : offset,
        );
        if (generation !== loadGenerationRef.current) return;
        batches += 1;
        offset += result.rawCount;
        cursor = result.nextCursor ?? null;
        combined = uniqueOperationLogs([...combined, ...result.items]);
        if (result.total > latestTotal) latestTotal = result.total;
        nextHasMore = result.hasMore ?? offset < latestTotal;

        const gainedCards = isSmartMerge
          ? countMergedCardsByDay(combined) - baselineCards
          : combined.length - baselineCards;
        if (
          !isSmartMerge
          || !nextHasMore
          || !cursor
          || result.rawCount < activeBatchLimit
          || gainedCards >= TARGET_MORE_MERGED_CARDS
          || batches >= MAX_AUTO_FILL_BATCHES
        ) {
          break;
        }
      } while (batches < MAX_AUTO_FILL_BATCHES);

      if (generation !== loadGenerationRef.current) return;
      rawOffsetRef.current = offset;
      nextCursorRef.current = cursor;
      hasLoadedMoreRef.current = true;
      setItems(combined);
      setRawOffset(offset);
      setTotal(latestTotal);
      setHasMore(nextHasMore);
    } catch (err) {
      if (generation === loadGenerationRef.current) {
        setLoadMoreError(err instanceof Error ? err.message : '加载更多失败，请重试。');
      }
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [filters, total]);

  // Group logs by China calendar date and optionally smart-merge consecutive repeated entries
  const groupedDays = useMemo(() => {
    const groups: Array<{ date: string; label: string; rows: OperationLog[] }> = [];
    const byDate = new Map<string, OperationLog[]>();
    for (const row of items) {
      const dateKey = chinaIsoDateOf(row.occurred_at);
      const list = byDate.get(dateKey);
      if (list) list.push(row);
      else {
        const nextList = [row];
        byDate.set(dateKey, nextList);
        groups.push({ date: dateKey, label: formatDateGroupHeader(dateKey, today), rows: nextList });
      }
    }
    return groups.map((group) => ({
      ...group,
      entries: smartMerge
        ? mergeConsecutiveOperationLogs(group.rows, { labelResolver: actionLabel })
        : group.rows.map((row) => ({
            actionSteps: [{ count: 1, label: actionLabel(row) }],
            count: 1,
            earliestAt: row.occurred_at,
            isMerged: false,
            key: row.id,
            latestAt: row.occurred_at,
            mergedChangedFields: Array.isArray(row.metadata.changedFields)
              ? row.metadata.changedFields.map(String)
              : [],
            netAfterStatus: typeof row.metadata.afterStatus === 'string' ? row.metadata.afterStatus : '',
            netBeforeStatus: typeof row.metadata.beforeStatus === 'string' ? row.metadata.beforeStatus : '',
            primaryRow: row,
            rows: [row],
          })),
    }));
  }, [items, smartMerge, today]);

  const totalCardCount = useMemo(
    () => groupedDays.reduce((sum, group) => sum + group.entries.length, 0),
    [groupedDays],
  );
  const collapsedCount = items.length - totalCardCount;

  const loadedKeyCount = useMemo(
    () => items.filter((r) => r.operation !== 'viewed' && r.operation !== 'login').length,
    [items],
  );
  const loadedViewCount = items.length - loadedKeyCount;

  const activeFilterTags = useMemo(() => {
    const tags: Array<{ key: string; label: string; onRemove: () => void }> = [];
    if (actorId) {
      const actor = actors.find((a) => a.id === actorId);
      tags.push({ key: 'actor', label: `账号：${actor?.displayName ?? '已选'}`, onRemove: () => setActorId('') });
    }
    if (excludeActorId && !excludingSelf) {
      const actor = actors.find((a) => a.id === excludeActorId);
      tags.push({ key: 'exclude', label: `排除：${actor?.displayName ?? '已选'}`, onRemove: () => setExcludeActorId('') });
    }
    if (storeId) {
      const store = auth.availableStores.find((s) => s.id === storeId);
      tags.push({ key: 'store', label: `门店：${store?.name ?? '已选'}`, onRemove: () => setStoreId('') });
    }
    if (module) {
      tags.push({ key: 'module', label: `模块：${moduleLabels[module] ?? module}`, onRemove: () => setModule('') });
    }
    if (operation) {
      const opLabels: Record<string, string> = { created: '新建', deleted: '删除', login: '登录', updated: '修改/审批', viewed: '查看' };
      tags.push({ key: 'operation', label: `动作：${opLabels[operation] ?? operation}`, onRemove: () => setOperation('') });
    }
    if (datePreset === 'custom') {
      tags.push({
        key: 'date',
        label: `日期：${startDate || '不限'} ~ ${endDate || '至今'}`,
        onRemove: () => { setStartDate(''); setEndDate(''); },
      });
    }
    return tags;
  }, [actorId, actors, auth.availableStores, datePreset, endDate, excludeActorId, excludingSelf, module, operation, setActorId, setEndDate, setExcludeActorId, setModule, setOperation, setStartDate, setStoreId, startDate, storeId]);

  const canLoadMore = hasMore || rawOffset < total;

  // Seamless auto-load when scrolling near the bottom of the timeline
  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || !canLoadMore || status !== 'ready' || loadingMore || loadMoreError || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void more();
        }
      },
      { rootMargin: '280px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [canLoadMore, loadMoreError, loadingMore, more, status]);

  return (
    <PageShell backTo="/app/workbench" contentGapClassName="gap-2.5" eyebrow="门店运营系统 · 管理员" title="操作日志">
      {/* 1. Compact Filter & Search Card */}
      <SectionCard className="!p-3 sm:!p-3.5">
        <div className="flex items-center gap-1.5">
          <label className="relative min-w-0 flex-1">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              aria-label="搜索操作日志"
              className="ui-input !min-h-10 w-full pl-9 pr-8 text-xs sm:text-sm"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索操作人、账号或业务内容"
              value={search}
            />
            {search ? (
              <button
                aria-label="清空搜索"
                className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-slate-200 text-slate-600"
                onClick={() => { setSearch(''); setDebouncedSearch(''); }}
                type="button"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </label>
          <button
            aria-expanded={showAdvanced}
            className={`inline-flex h-10 shrink-0 items-center gap-1 rounded-xl border px-2.5 text-xs font-bold transition ${
              showAdvanced || advancedFilterCount > 0
                ? 'border-brand-300 bg-brand-50 text-brand-700'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
            onClick={() => setShowAdvanced((v) => !v)}
            type="button"
          >
            <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
            <span>筛选</span>
            {advancedFilterCount > 0 ? (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-600 px-1 text-[10px] font-bold text-white">
                {advancedFilterCount}
              </span>
            ) : null}
          </button>
          <button
            aria-label="立即刷新"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            disabled={refreshing}
            onClick={manualRefresh}
            type="button"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin text-brand-600' : ''}`} />
          </button>
        </div>

        {/* Quick Time Presets + Scope Toggles */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {([
            ['all', '全部'],
            ['today', '今天'],
            ['7d', '近7天'],
            ['30d', '近30天'],
          ] as const).map(([key, label]) => {
            const active = datePreset === key;
            return (
              <button
                aria-pressed={active}
                className={`inline-flex min-h-7 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold transition ${
                  active ? 'bg-slate-900 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                }`}
                key={key}
                onClick={() => applyDatePreset(key)}
                type="button"
              >
                {label}
              </button>
            );
          })}

          <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-slate-200" />

          <label
            className={`inline-flex min-h-7 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition ${
              keyOnly
                ? 'border-brand-600 bg-brand-600 text-white shadow-sm'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <input
              checked={keyOnly}
              className="sr-only"
              onChange={(event) => toggleKeyOnly(event.target.checked)}
              type="checkbox"
            />
            <Sparkles aria-hidden="true" className="h-3 w-3" />
            只看关键操作
          </label>

          {auth.profile?.id ? (
            <button
              aria-pressed={excludingSelf}
              className={`inline-flex min-h-7 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition ${
                excludingSelf
                  ? 'border-amber-500 bg-amber-500 text-white shadow-sm'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
              onClick={toggleExcludeSelf}
              type="button"
            >
              <UserCheck aria-hidden="true" className="h-3 w-3" />
              不看自己
            </button>
          ) : null}

          <button
            aria-pressed={smartMerge}
            className={`inline-flex min-h-7 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition ${
              smartMerge
                ? 'border-indigo-500 bg-indigo-500 text-white shadow-sm'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
            onClick={() => setSmartMerge((current) => !current)}
            type="button"
          >
            <Layers aria-hidden="true" className="h-3 w-3" />
            智能合并
          </button>
        </div>

        {/* Active Advanced Filter Pills */}
        {activeFilterTags.length > 0 ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
            {activeFilterTags.map((tag) => (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-800 ring-1 ring-brand-200/80"
                key={tag.key}
              >
                <span>{tag.label}</span>
                <button
                  aria-label={`移除${tag.label}`}
                  className="rounded-full p-0.5 hover:bg-brand-100"
                  onClick={tag.onRemove}
                  type="button"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            <button
              className="inline-flex items-center gap-0.5 text-[11px] font-bold text-slate-500 hover:text-slate-800"
              onClick={resetFilters}
              type="button"
            >
              <RotateCcw className="h-3 w-3" />
              清除全部
            </button>
          </div>
        ) : null}

        {/* Collapsible Advanced Filter Drawer */}
        {showAdvanced ? (
          <div className="mt-2.5 space-y-2 border-t border-slate-100 pt-2.5">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="block text-[11px] font-semibold text-slate-600">
                账号筛选
                <select className="ui-input mt-1 !min-h-9 text-xs" onChange={(event) => selectActor(event.target.value)} value={actorId}>
                  <option value="">全部账号</option>
                  {actors.map((actor) => (
                    <option key={actor.id} value={actor.id}>
                      {actor.displayName}{actor.username ? `（${actor.username}）` : ''} · {actorRoleText(actor)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-[11px] font-semibold text-slate-600">
                排除某人
                <select className="ui-input mt-1 !min-h-9 text-xs" onChange={(event) => selectExcludeActor(event.target.value)} value={excludeActorId}>
                  <option value="">不排除</option>
                  {actors.map((actor) => (
                    <option key={actor.id} value={actor.id}>
                      不看{actor.id === auth.profile?.id ? '自己 · ' : ''}{actor.displayName}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <label className="block text-[11px] font-semibold text-slate-600">
                门店
                <select aria-label="门店筛选" className="ui-input mt-1 !min-h-9 text-xs" onChange={(event) => setStoreId(event.target.value)} value={storeId}>
                  <option value="">全部授权门店</option>
                  {auth.availableStores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
                </select>
              </label>
              <label className="block text-[11px] font-semibold text-slate-600">
                业务模块
                <select aria-label="模块筛选" className="ui-input mt-1 !min-h-9 text-xs" onChange={(event) => setModule(event.target.value)} value={module}>
                  <option value="">全部模块</option>
                  {Object.entries(moduleLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label className="col-span-2 block text-[11px] font-semibold text-slate-600 sm:col-span-1">
                操作类型
                <select aria-label="操作筛选" className="ui-input mt-1 !min-h-9 text-xs" onChange={(event) => selectOperation(event.target.value)} value={operation}>
                  <option value="">全部操作</option>
                  <option value="created">新建</option>
                  <option value="updated">修改 / 提交 / 审批</option>
                  <option value="deleted">删除</option>
                  <option value="viewed">查看</option>
                  <option value="login">登录</option>
                </select>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-[11px] font-semibold text-slate-600">
                开始日期
                <input aria-label="开始日期" className="ui-input mt-1 !min-h-9 px-2 text-xs" max={endDate || today} onChange={(event) => setStartDate(event.target.value)} type="date" value={startDate} />
              </label>
              <label className="block text-[11px] font-semibold text-slate-600">
                结束日期
                <input aria-label="结束日期" className="ui-input mt-1 !min-h-9 px-2 text-xs" max={today} min={startDate} onChange={(event) => setEndDate(event.target.value)} type="date" value={endDate} />
              </label>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-slate-400">不保存密码、令牌、图片原图或完整薪资数值</span>
              <button
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-600 disabled:opacity-40"
                disabled={!hasFilters}
                onClick={resetFilters}
                type="button"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                清除筛选
              </button>
            </div>
          </div>
        ) : null}
      </SectionCard>

      {/* Pending New Logs Banner (when user has loaded older pages) */}
      {pendingNewCount > 0 ? (
        <button
          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2 text-xs font-bold text-brand-800 shadow-sm transition hover:bg-brand-100"
          onClick={manualRefresh}
          type="button"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          有 {pendingNewCount} 条新操作日志 · 点击加载最新
        </button>
      ) : null}

      {/* 2. List Content Area */}
      {status === 'loading' ? (
        <div className="space-y-2" role="status" aria-label="正在加载操作日志">
          <SkeletonCard lines={2} />
          <SkeletonCard lines={2} />
          <SkeletonCard lines={2} />
        </div>
      ) : status === 'error' ? (
        <ErrorState message="暂时无法读取操作日志，请检查网络后重试。" onRetry={() => void load({ force: true })} />
      ) : !items.length ? (
        <EmptyState
          action={hasFilters ? <button className="ui-button-secondary" onClick={resetFilters} type="button"><RotateCcw className="h-4 w-4" />清除全部筛选</button> : undefined}
          description="可以调整时间范围、账号、模块或关键词筛选条件。"
          icon={ClipboardClock}
          title="暂无匹配的操作日志"
        />
      ) : (
        <>
          {/* Compact Summary Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-500">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
              <span className="font-semibold text-slate-700">共 {total} 条记录</span>
              {smartMerge && collapsedCount > 0 ? (
                <span className="font-medium text-indigo-700">
                  已载入 {items.length} 条 → 合并为 {totalCardCount} 组（折叠 {collapsedCount} 条连续重复）
                </span>
              ) : (
                <span>已载入 {items.length} 条（业务变更 {loadedKeyCount} · 查看/登录 {loadedViewCount}）</span>
              )}
            </div>
            <span className="tabular-nums text-slate-400">
              {refreshing ? '更新中…' : lastUpdatedAt ? `更新于 ${lastUpdatedAt.toLocaleTimeString('zh-CN', { hour: '2-digit', hour12: false, minute: '2-digit', second: '2-digit' })}` : ''}
            </span>
          </div>

          {/* Date-Grouped Timeline */}
          <div className={`space-y-3 ${refreshing ? 'opacity-70 transition-opacity' : ''}`}>
            {groupedDays.map((group) => (
              <section className="space-y-1.5" key={group.date}>
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-xs font-bold text-slate-600">{group.label}</h2>
                  <span className="text-[11px] tabular-nums text-slate-400">
                    {smartMerge && group.entries.length < group.rows.length
                      ? `${group.entries.length} 组（原 ${group.rows.length} 条）`
                      : `${group.rows.length} 条`}
                  </span>
                </div>

                <div className="space-y-1.5">
                  {group.entries.map((entry) => {
                    const row = entry.primaryRow;
                    const expanded = expandedId === entry.key;
                    const style = actionVisualStyle(row);
                    const label = actionLabel(row);
                    const storeName = auth.availableStores.find((store) => store.id === row.store_id)?.name
                      ?? (typeof row.metadata.storeName === 'string' ? row.metadata.storeName : '');
                    const hasStatusTransition = Boolean(
                      entry.netBeforeStatus && entry.netAfterStatus && entry.netBeforeStatus !== entry.netAfterStatus,
                    );
                    const timeText = entry.isMerged && entry.earliestAt !== entry.latestAt
                      ? `${formatClockTime(entry.earliestAt).slice(0, 5)}–${formatClockTime(entry.latestAt).slice(0, 5)}`
                      : formatClockTime(entry.latestAt);
                    const stepSummaryText = entry.isMerged
                      ? entry.actionSteps.map((s) => (s.count > 1 ? `${s.label}×${s.count}` : s.label)).join(' → ')
                      : '';
                    const entityLink = getEntityLink(row);
                    const detailEntries = Object.entries(row.metadata).filter(
                      ([key, value]) => !HIDDEN_METADATA_KEYS.has(key)
                        && !(entry.isMerged && key === 'changedFields')
                        && value != null
                        && value !== ''
                        && !(Array.isArray(value) && value.length === 0),
                    );

                    return (
                      <article
                        className={`ui-card overflow-hidden border-l-4 ${style.border} px-3 py-2.5 transition hover:border-slate-300`}
                        key={entry.key}
                      >
                        <div
                          className="cursor-pointer"
                          onClick={() => setExpandedId(expanded ? null : entry.key)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              setExpandedId(expanded ? null : entry.key);
                            }
                          }}
                        >
                          {/* Row 1: Actor + Role + Action + Merged Count + Clock Time */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <b className="truncate text-xs font-bold text-slate-900 sm:text-sm">{row.actor_name_snapshot}</b>
                              <StatusBadge className="shrink-0 whitespace-nowrap !px-1.5 !py-0 !text-[10px] !leading-4">
                                {roleText(row.actor_role_snapshot, row.actor_employment_type_snapshot)}
                              </StatusBadge>
                              <StatusBadge className="shrink-0 whitespace-nowrap !px-1.5 !py-0 !text-[10px] !leading-4" tone={style.badge}>
                                {label}
                              </StatusBadge>
                              {entry.isMerged ? (
                                <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-indigo-50 px-1.5 py-0 text-[10px] font-bold leading-4 text-indigo-700 ring-1 ring-indigo-200/80 tabular-nums">
                                  共 {entry.count} 次
                                </span>
                              ) : null}
                            </div>
                            <div className="flex shrink-0 items-center gap-1 text-[11px] tabular-nums text-slate-400">
                              <span>{timeText}</span>
                              {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                            </div>
                          </div>

                          {/* Row 2: Module + Summary */}
                          <p className="mt-1.5 text-xs font-semibold leading-5 text-slate-800 sm:text-sm">
                            {moduleLabels[row.module] ?? row.module} · {row.summary}
                          </p>

                          {/* Row 3: Compact Store, Status Transition & Merged Steps Meta */}
                          {storeName || hasStatusTransition || stepSummaryText ? (
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                              {storeName ? (
                                <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                  {storeName}
                                </span>
                              ) : null}
                              {hasStatusTransition ? (
                                <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                  {valueLabels[entry.netBeforeStatus] ?? entry.netBeforeStatus}
                                  <ChevronRight className="h-2.5 w-2.5" />
                                  {valueLabels[entry.netAfterStatus] ?? entry.netAfterStatus}
                                </span>
                              ) : null}
                              {stepSummaryText ? (
                                <span className="rounded-md bg-indigo-50/80 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 tabular-nums">
                                  {stepSummaryText}
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                        </div>

                        {/* Expanded Detail Drawer */}
                        {expanded ? (
                          <div className="mt-2.5 rounded-xl bg-slate-50 p-2.5 text-xs leading-5 text-slate-600">
                            <dl className="grid grid-cols-[4.75rem_1fr] gap-x-2 gap-y-1">
                              <dt className="text-slate-400">操作账号</dt>
                              <dd className="break-all font-medium text-slate-800">
                                {row.actor_name_snapshot}{row.actor_username_snapshot ? ` (@${row.actor_username_snapshot})` : ''}
                              </dd>
                              <dt className="text-slate-400">{entry.isMerged ? '时间范围' : '发生时间'}</dt>
                              <dd className="tabular-nums text-slate-700">
                                {entry.isMerged && entry.earliestAt !== entry.latestAt
                                  ? `${formatClockTime(entry.earliestAt)} – ${formatClockTime(entry.latestAt)}（共 ${entry.count} 条连续记录）`
                                  : new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Shanghai' }).format(new Date(row.occurred_at))}
                              </dd>
                              <dt className="text-slate-400">模块动作</dt>
                              <dd className="text-slate-700">{moduleLabels[row.module] ?? row.module} · {entry.isMerged ? stepSummaryText : label}</dd>
                              {entry.isMerged && entry.mergedChangedFields.length > 0 ? (
                                <>
                                  <dt className="text-slate-400">累计变更</dt>
                                  <dd className="break-all text-slate-700">
                                    {entry.mergedChangedFields.map((f) => fieldLabels[f] ?? f).join('、')}
                                  </dd>
                                </>
                              ) : null}
                              {detailEntries.map(([key, value]) => (
                                <div className="contents" key={`${entry.key}-${key}`}>
                                  <dt className="text-slate-400">{metadataLabels[key] ?? key}</dt>
                                  <dd className="break-all text-slate-700">{metadataValue(key, value)}</dd>
                                </div>
                              ))}
                            </dl>

                            {/* Sub-timeline listing each raw event inside a merged card */}
                            {entry.isMerged ? (
                              <div className="mt-2.5 rounded-lg border border-slate-200/80 bg-white p-2">
                                <p className="mb-1.5 text-[11px] font-bold text-slate-700">合并明细（按时间倒序）</p>
                                <ol className="space-y-1">
                                  {entry.rows.map((sub) => {
                                    const subLabel = actionLabel(sub);
                                    const subBefore = typeof sub.metadata.beforeStatus === 'string' ? sub.metadata.beforeStatus : '';
                                    const subAfter = typeof sub.metadata.afterStatus === 'string' ? sub.metadata.afterStatus : '';
                                    const subTransition = subBefore && subAfter && subBefore !== subAfter
                                      ? `${valueLabels[subBefore] ?? subBefore}→${valueLabels[subAfter] ?? subAfter}`
                                      : '';
                                    const subFields = Array.isArray(sub.metadata.changedFields)
                                      ? sub.metadata.changedFields.map((f) => fieldLabels[String(f)] ?? String(f)).join('、')
                                      : '';
                                    return (
                                      <li className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[11px] leading-4 text-slate-600" key={sub.id}>
                                        <span className="shrink-0 tabular-nums text-slate-400">{formatClockTime(sub.occurred_at)}</span>
                                        <b className="shrink-0 text-slate-800">{subLabel}</b>
                                        {subTransition ? <span className="text-amber-700">{subTransition}</span> : null}
                                        {subFields ? <span className="truncate text-slate-500">改：{subFields}</span> : null}
                                      </li>
                                    );
                                  })}
                                </ol>
                              </div>
                            ) : null}

                            {/* Quick Drill-Down & Original Record Jump */}
                            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-200/70 pt-2">
                              {row.actor_id ? (
                                <button
                                  className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100"
                                  onClick={() => selectActor(row.actor_id!)}
                                  type="button"
                                >
                                  <Filter className="h-3 w-3" />
                                  只看 TA 的记录
                                </button>
                              ) : null}
                              <button
                                className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100"
                                onClick={() => setModule(row.module)}
                                type="button"
                              >
                                <Filter className="h-3 w-3" />
                                只看「{moduleLabels[row.module] ?? row.module}」
                              </button>
                              {entityLink ? (
                                <Link
                                  className="ml-auto inline-flex items-center gap-1 rounded-lg bg-brand-50 px-2.5 py-1 text-[11px] font-bold text-brand-700 ring-1 ring-brand-200 hover:bg-brand-100"
                                  to={entityLink.to}
                                >
                                  <span>{entityLink.label}</span>
                                  <ExternalLink className="h-3 w-3" />
                                </Link>
                              ) : null}
                            </div>
                          </div>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>

          {loadMoreError ? (
            <FeedbackBanner tone="warning">
              <div className="flex items-center justify-between gap-2">
                <span>{loadMoreError}</span>
                <button className="rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-amber-900 ring-1 ring-amber-300" onClick={() => void more()} type="button">重试</button>
              </div>
            </FeedbackBanner>
          ) : null}

          {canLoadMore ? (
            <div className="space-y-1">
              <div aria-hidden="true" className="h-1 w-full" ref={loadMoreSentinelRef} />
              <button
                className="ui-button-secondary w-full"
                disabled={loadingMore}
                onClick={(event) => { event.currentTarget.blur(); void more(); }}
                type="button"
              >
                {loadingMore ? '正在加载更多…' : '加载更多'}
              </button>
            </div>
          ) : items.length > 0 ? (
            <p className="py-2 text-center text-[11px] text-slate-400">已显示全部 {items.length} 条记录</p>
          ) : null}
        </>
      )}
    </PageShell>
  );
}
