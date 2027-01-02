import { AlertCircle, AlertTriangle, Archive, ArrowLeft, ArrowRight, Ban, CheckCircle2, CheckSquare, ChevronDown, ChevronUp, Clock3, Copy, FileDown, ListChecks, PackagePlus, Pencil, RotateCcw, Search, Square, Trash2, Truck, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { PageShell } from '../components/layout/PageShell';
import { canManageV1ProductsFromTask } from '../features/access/roleCapabilities';
import { useAuth } from '../features/auth/AuthContext';
import {
  STAFF_ANOMALY_REASON_OPTIONS,
  type InventoryAnomalyReasonCode,
} from '../features/inventory-analytics/anomalyResolution';
import { InventoryItemDetailModal } from '../features/inventory-analytics/InventoryItemDetailModal';
import { applyInventoryViewOrder } from '../features/inventory-analytics/inventoryOrder';
import { formatCompactQty } from '../features/inventory-analytics/unitConversion';
import { useInventoryPeriodInsights, type InventoryItemInsight } from '../features/inventory-analytics/useInventoryPeriodInsights';
import { useInventoryViewOrder } from '../features/inventory-analytics/useInventoryViewOrder';
import { OrderCopyPreviewModal } from '../features/procurement/OrderCopyPreviewModal';
import { buildStaffOrderCopyText } from '../features/procurement/procurementCopyText';
import {
  InventoryVerificationSummary,
  type ItemAnomalyResolutionDraft,
} from '../features/tasks/InventoryVerificationSummary';
import { supabase } from '../lib/supabase';
import { asProductSnapshot, normalizeQuantityInput, type TaskItemRow } from '../features/tasks/taskCalculations';
import { useTaskSession } from '../features/tasks/useTaskSession';
import { useBusinessBack } from '../lib/useBusinessBack';
import type { InventoryTemplate } from '../features/tasks/taskService';
import { formatCompactArrivalText } from '../services/inventory-analytics.service';
import {
  requestOrderProductCreation,
  submitInventoryTaskWithResolutions,
} from '../services/procurement.service';
import type { TaskType } from '../types/domain';
import { DEFAULT_PRODUCT_CATEGORY, PRODUCT_CATEGORIES, productCategoryLabel, type ProductCategoryCode } from '../features/products/productCategories';

interface TaskRoutePageProps {
  mode: TaskType;
}

const copy = {
  inventory: {
    title: '点货',
    modeLabel: '盘点',
    quantityLabel: '盘点数量',
    processedLabel: '已点',
    pendingLabel: '待点',
    complete: '结束盘点',
    summaryTitle: '盘点汇总',
    summaryBody: '货品已清点完毕，可以返回修改或继续补充临时货品。',
  },
  order: {
    title: '订货',
    modeLabel: '订货',
    quantityLabel: '订货数量',
    processedLabel: '已订',
    pendingLabel: '待订',
    complete: '结束订货',
    summaryTitle: '订货汇总',
    summaryBody: '本次订货信息已填写完毕，可以返回修改或继续补充临时货品。',
  },
} satisfies Record<
  TaskType,
  {
    title: string;
    modeLabel: string;
    quantityLabel: string;
    processedLabel: string;
    pendingLabel: string;
    complete: string;
    summaryTitle: string;
    summaryBody: string;
  }
>;

const formatTemplateTime = (value: string | null) => {
  if (!value) {
    return '未记录时间';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' }).format(date);
};

export function TaskRoutePage({ mode }: TaskRoutePageProps) {
  const auth = useAuth();

  if (auth.profile?.role === 'admin') {
    return (
      <PageShell eyebrow="管理员账号" title="管理员不执行点货和订货" backTo="/app/workbench">
        <div className="rounded-lg bg-white p-5 shadow-sm">
          <p className="text-sm leading-6 text-slate-600">
            管理员账号用于查看提交消息、审阅全部记录以及维护货品和账号。请使用员工或店长账号完成门店点货、订货提交。
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Link className="min-h-12 rounded-lg bg-brand-600 px-4 py-3 text-center font-bold text-white" to="/app/history">
              查看提交记录
            </Link>
            <Link className="min-h-12 rounded-lg border border-slate-200 px-4 py-3 text-center font-bold text-slate-800" to="/app/admin">
              进入后台管理
            </Link>
          </div>
        </div>
      </PageShell>
    );
  }

  return <StaffTaskRoutePage mode={mode} />;
}

function StaffTaskRoutePage({ mode }: TaskRoutePageProps) {
  const auth = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const linkedV2TaskId = mode === 'inventory' ? searchParams.get('linkedTaskId') : null;
  const businessBack = useBusinessBack(linkedV2TaskId ? `/app/tasks/${linkedV2TaskId}` : '/app/workbench');
  const text = copy[mode];
  // Both inventory and ordering are high-frequency mobile workflows. Keep the
  // same dense one-screen layout so switching modules does not reintroduce
  // unnecessary whitespace.
  const compact = true;
  const task = useTaskSession(mode, { linkedV2TaskId });
  const [showSummary, setShowSummary] = useState(false);
  const [showExtraForm, setShowExtraForm] = useState(false);
  const [showProcessedDrawer, setShowProcessedDrawer] = useState(false);
  const [showPendingDrawer, setShowPendingDrawer] = useState(false);
  const [feedbackNote, setFeedbackNote] = useState('');
  const [feedbackActionMessage, setFeedbackActionMessage] = useState<string | null>(null);
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  const [showCorrectionForm, setShowCorrectionForm] = useState(false);
  const [showDeletionConfirm, setShowDeletionConfirm] = useState(false);
  const [showArchiveConfirm, setShowArchiveConfirm] = useState(false);
  const [correctionForm, setCorrectionForm] = useState({ name: '', spec: '', countUnit: '' });
  const [extraFormMessage, setExtraFormMessage] = useState<string | null>(null);
  const [extraFormBusy, setExtraFormBusy] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showInventoryImport, setShowInventoryImport] = useState(false);
  const [inventoryTemplates, setInventoryTemplates] = useState<InventoryTemplate[]>([]);
  const [inventoryImportStatus, setInventoryImportStatus] = useState<'idle' | 'loading' | 'importing' | 'error'>('idle');
  const [inventoryImportMessage, setInventoryImportMessage] = useState<string | null>(null);
  const [extraForm, setExtraForm] = useState<{
    categoryCode: ProductCategoryCode;
    countUnit: string;
    name: string;
    note: string;
    quantity: string;
    spec: string;
  }>({ categoryCode: DEFAULT_PRODUCT_CATEGORY, name: '', spec: '', countUnit: '', quantity: '', note: '' });
  const [productPermissions, setProductPermissions] = useState({ discontinued: false, incorrect: false, new: false });
  const [scopeBusy, setScopeBusy] = useState(false);
  const [showInventoryScope, setShowInventoryScope] = useState(false);
  const [showItemInsightModal, setShowItemInsightModal] = useState(false);
  const [showInlineReasonPicker, setShowInlineReasonPicker] = useState(false);
  const [itemResolutions, setItemResolutions] = useState<Record<string, ItemAnomalyResolutionDraft>>({});
  const [selectedArchiveIds, setSelectedArchiveIds] = useState<string[]>([]);
  const [dismissedZeroItemIds, setDismissedZeroItemIds] = useState<string[]>([]);
  const [orderViewMode, setOrderViewMode] = useState<'checklist' | 'card'>('checklist');
  const [orderSearch, setOrderSearch] = useState('');
  const [orderCategoryFilter, setOrderCategoryFilter] = useState<string>('');
  const [showOrderCopyPreview, setShowOrderCopyPreview] = useState(false);
  const lastVibratedKeyRef = useRef<string>('');
  const liveQuantityOverrides = useMemo<Record<string, number | null> | undefined>(() => {
    if (mode !== 'inventory' || !task.currentItem) return undefined;
    try {
      const parsed = normalizeQuantityInput(task.quantityInput);
      return { [task.currentItem.id]: parsed };
    } catch {
      return undefined;
    }
  }, [mode, task.currentItem, task.quantityInput]);
  const inventoryInsights = useInventoryPeriodInsights({
    enabled: mode === 'inventory' && Boolean(task.sessionData?.task.store_id),
    items: task.items,
    liveQuantityOverrides,
    referenceAt: task.sessionData?.task.submitted_at ?? null,
    storeId: task.sessionData?.task.store_id ?? auth.store?.id ?? null,
    taskId: task.sessionData?.task.id ?? null,
  });
  const inventoryViewOrder = useInventoryViewOrder(
    task.sessionData?.task.store_id ?? auth.store?.id ?? null,
    mode === 'inventory',
  );
  const displayedProcessedItems = useMemo(
    () => (mode === 'inventory' ? applyInventoryViewOrder(task.processedItems, inventoryViewOrder.orderedKeys, inventoryViewOrder.pinnedKeys) : task.processedItems),
    [inventoryViewOrder.orderedKeys, inventoryViewOrder.pinnedKeys, mode, task.processedItems],
  );
  const displayedPendingItems = useMemo(
    () => (mode === 'inventory' ? applyInventoryViewOrder(task.pendingItems, inventoryViewOrder.orderedKeys, inventoryViewOrder.pinnedKeys) : task.pendingItems),
    [inventoryViewOrder.orderedKeys, inventoryViewOrder.pinnedKeys, mode, task.pendingItems],
  );
  const currentInsight = task.currentItem ? (inventoryInsights.insightsByItemId[task.currentItem.id] ?? null) : null;
  const requestedOrderItems = useMemo(
    () => (mode === 'order' ? task.items.filter((item) => item.status === 'completed') : []),
    [mode, task.items],
  );
  const filteredOrderItems = useMemo(() => {
    if (mode !== 'order') return [];
    const q = orderSearch.trim().toLowerCase();
    return task.items.filter((item) => {
      const snap = asProductSnapshot(item.product_snapshot);
      if (orderCategoryFilter && snap.category_code !== orderCategoryFilter) return false;
      if (!q) return true;
      return snap.name.toLowerCase().includes(q)
        || snap.spec.toLowerCase().includes(q)
        || (snap.product_code ?? '').toLowerCase().includes(q);
    });
  }, [mode, orderCategoryFilter, orderSearch, task.items]);
  const staffOrderCopyText = useMemo(
    () => (mode === 'order'
      ? buildStaffOrderCopyText({
          items: task.items,
          storeName: auth.store?.name ?? '当前门店',
          submittedAt: task.sessionData?.task.submitted_at ?? null,
          submitterName: auth.profile?.display_name ?? '门店员工',
        })
      : ''),
    [auth.profile?.display_name, auth.store?.name, mode, task.items, task.sessionData?.task.submitted_at],
  );
  const isManager = canManageV1ProductsFromTask(auth.profile?.role);
  const canCorrectProduct = productPermissions.incorrect;
  const canRequestProductDeletion = productPermissions.discontinued;
  const snapshot = task.currentItem ? asProductSnapshot(task.currentItem.product_snapshot) : null;
  const progressStyle = { width: `${task.stats.percent}%` };
  const canGoPrevious = task.currentIndex > 0;
  const canGoNext = task.currentIndex < task.items.length - 1;
  const deletionRequested = task.currentItem?.product_action_status === 'deletion_requested';
  const archiveRequested = task.currentItem?.product_action_status === 'archive_requested';
  const lifecycleActionLocked = deletionRequested
    || archiveRequested
    || task.currentItem?.product_action_status === 'deletion_approved'
    || task.currentItem?.product_action_status === 'archive_approved'
    || (!task.currentItem?.product_id && Boolean(snapshot?.product_id));
  const inventoryCategories = task.sessionData?.task.inventory_category_codes ?? PRODUCT_CATEGORIES.map((category) => category.code);
  const inventoryRecountOnly = task.sessionData?.task.inventory_recount_only ?? false;
  const changeInventoryScope = async (code: ProductCategoryCode) => {
    if (linkedV2TaskId || scopeBusy) return;
    const next = inventoryCategories.includes(code)
      ? inventoryCategories.filter((item) => item !== code)
      : [...inventoryCategories, code];
    if (!next.length) { setSubmitMessage('本次点货至少需要选择一个货品分类。'); return; }
    setScopeBusy(true);
    try { await task.setInventoryCategories(next); }
    catch (error) { setSubmitMessage(error instanceof Error ? error.message : '点货范围更新失败。'); }
    finally { setScopeBusy(false); }
  };

  useEffect(() => {
    setFeedbackNote('');
    setFeedbackActionMessage(null);
    setShowCorrectionForm(false);
    setShowDeletionConfirm(false);
    setShowArchiveConfirm(false);
    setShowInlineReasonPicker(false);
  }, [task.currentItem?.id]);

  // Subtle single tactile vibration nudge when a critical inventory anomaly is detected during live entry (never pops a modal)
  useEffect(() => {
    if (mode !== 'inventory' || !task.currentItem || !currentInsight) return;
    if (task.quantityInput.trim() === '' || currentInsight.diagnosis.severity !== 'critical') return;
    const key = `${task.currentItem.id}:${task.quantityInput.trim()}`;
    if (lastVibratedKeyRef.current === key) return;
    const timer = window.setTimeout(() => {
      lastVibratedKeyRef.current = key;
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(35);
        }
      } catch {
        // Vibration API is optional across browsers/devices
      }
    }, 380);
    return () => window.clearTimeout(timer);
  }, [currentInsight, mode, task.currentItem, task.quantityInput]);

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    void Promise.all(['discontinued', 'incorrect', 'new'].map(async (feedbackType) => {
      const { data } = await client.rpc('can_request_product_feedback', { p_feedback_type: feedbackType });
      return [feedbackType, Boolean(data)] as const;
    })).then((entries) => setProductPermissions({ discontinued: entries.find(([type]) => type === 'discontinued')?.[1] ?? false, incorrect: entries.find(([type]) => type === 'incorrect')?.[1] ?? false, new: entries.find(([type]) => type === 'new')?.[1] ?? false }));
  }, []);

  const updateQuantity = (delta: number) => {
    const current = task.quantityInput.trim() === '' ? 0 : Number(task.quantityInput);
    const next = Number.isFinite(current) ? Math.max(0, current + delta) : Math.max(0, delta);
    task.setQuantityInput(String(next));
  };

  const finishTask = () => {
    if (mode === 'order' && requestedOrderItems.length === 0) {
      setSubmitMessage('请至少勾选或填写 1 项需要订购的货品。');
      return;
    }
    setSubmitMessage(null);
    setShowSummary(true);
  };

  const openInventoryImport = async () => {
    setShowInventoryImport(true);
    setInventoryImportStatus('loading');
    setInventoryImportMessage(null);
    try {
      setInventoryTemplates(await task.getInventoryTemplates());
      setInventoryImportStatus('idle');
    } catch (error) {
      setInventoryImportStatus('error');
      setInventoryImportMessage(error instanceof Error ? error.message : '加载历史盘点单失败');
    }
  };

  const importInventoryTemplate = async (sourceTaskId: string) => {
    setInventoryImportStatus('importing');
    setInventoryImportMessage(null);
    try {
      await task.saveCurrentQuantityNow();
      await task.importFromInventoryTask(sourceTaskId);
      setShowInventoryImport(false);
      setShowSummary(false);
    } catch (error) {
      setInventoryImportStatus('error');
      setInventoryImportMessage(error instanceof Error ? error.message : '导入历史盘点单失败');
    }
  };

  const openCorrectionForm = () => {
    if (!snapshot) {
      return;
    }
    setCorrectionForm({
      name: snapshot.name,
      spec: snapshot.spec,
      countUnit: snapshot.count_unit,
    });
    setFeedbackActionMessage(null);
    setShowCorrectionForm(true);
  };

  const submitManagerCorrection = async () => {
    if (!correctionForm.name.trim() || !correctionForm.spec.trim() || !correctionForm.countUnit.trim()) {
      setFeedbackActionMessage('请填写货品名称、规格和单位。');
      return;
    }

    setFeedbackBusy(true);
    setFeedbackActionMessage(null);
    try {
      await task.correctCurrentProduct({
        name: correctionForm.name.trim(),
        spec: correctionForm.spec.trim(),
        countUnit: correctionForm.countUnit.trim(),
        note: feedbackNote || undefined,
      });
      setFeedbackNote('');
      setShowCorrectionForm(false);
      setFeedbackActionMessage('货品信息已修改，管理员已收到通知。');
    } catch (error) {
      setFeedbackActionMessage(error instanceof Error ? error.message : '修改货品信息失败');
    } finally {
      setFeedbackBusy(false);
    }
  };

  const confirmManagerDeletionRequest = async () => {
    if (!task.currentItem) {
      return;
    }

    setFeedbackBusy(true);
    setFeedbackActionMessage(null);
    try {
      await task.requestCurrentProductDeletion(feedbackNote || undefined);
      setFeedbackNote('');
      setShowDeletionConfirm(false);
      setFeedbackActionMessage('已提交删除此货品，等待管理员确认。');
    } catch (error) {
      setFeedbackActionMessage(error instanceof Error ? error.message : '提交删除申请失败');
    } finally {
      setFeedbackBusy(false);
    }
  };

  const confirmManagerArchiveRequest = async () => {
    if (!task.currentItem) return;
    setFeedbackBusy(true);
    setFeedbackActionMessage(null);
    try {
      await task.requestCurrentProductArchive(feedbackNote || undefined);
      setFeedbackNote('');
      setShowArchiveConfirm(false);
      setFeedbackActionMessage('已提交归档此货品的申请，等待管理员确认。');
    } catch (error) {
      setFeedbackActionMessage(error instanceof Error ? error.message : '提交归档申请失败');
    } finally {
      setFeedbackBusy(false);
    }
  };

  const submitExtraItem = async () => {
    const qtyRaw = extraForm.quantity.trim();
    const quantity = qtyRaw === '' ? null : Number(qtyRaw);
    const qtyInvalid = mode === 'inventory'
      ? (quantity === null || !Number.isFinite(quantity) || quantity < 0)
      : (quantity !== null && (!Number.isFinite(quantity) || quantity < 0));
    if (!extraForm.name.trim() || !extraForm.spec.trim() || !extraForm.countUnit.trim() || qtyInvalid) {
      setExtraFormMessage(mode === 'order'
        ? '目录外货品需主动建档：请填写货品名称、规格、最小单位和分类（数量选填）。'
        : '请填写货品名称、规格、单位和有效数量。');
      return;
    }

    setExtraFormBusy(true);
    setExtraFormMessage(null);
    try {
      const input = {
        categoryCode: extraForm.categoryCode,
        name: extraForm.name.trim(),
        spec: extraForm.spec.trim(),
        countUnit: extraForm.countUnit.trim(),
        quantity,
        note: extraForm.note.trim() || undefined,
      };
      if (isManager) {
        await task.addManagerProduct(input);
      } else {
        await task.addExtraItem(input);
      }
      setExtraForm({ categoryCode: DEFAULT_PRODUCT_CATEGORY, name: '', spec: '', countUnit: '', quantity: '', note: '' });
      setShowExtraForm(false);
      setShowSummary(false);
    } catch (error) {
      setExtraFormMessage(error instanceof Error ? error.message : '新增货品失败');
    } finally {
      setExtraFormBusy(false);
    }
  };

  const submitTaskOnly = async (inventorySubmission?: {
    archiveItemIds: string[];
    resolutions: Record<string, ItemAnomalyResolutionDraft>;
  }) => {
    if (mode === 'order' && requestedOrderItems.length === 0) {
      setSubmitMessage('请至少勾选或填写 1 项需要订购的货品。');
      return;
    }

    if (!task.sessionData?.task || !supabase) {
      setSubmitMessage('缺少当前任务，无法提交。');
      return;
    }

    setIsSubmitting(true);
    setSubmitMessage(null);

    try {
      await task.saveCurrentQuantityNow();

      if (mode === 'inventory') {
        if (task.sessionData.task.status !== 'submitted') {
          const resolutionsMap = inventorySubmission?.resolutions ?? itemResolutions;
          const archiveIds = inventorySubmission?.archiveItemIds ?? selectedArchiveIds;
          const resolutionPayload = task.items
            .map((item) => {
              const insight = inventoryInsights.insightsByItemId[item.id];
              const res = resolutionsMap[item.id];
              if (!res && (!insight || insight.diagnosis.severity === 'normal')) return null;
              return {
                anomalyCodes: insight?.diagnosis.flags.map((f) => f.code) ?? [],
                itemId: item.id,
                reasonCode: res?.reasonCode ?? '',
                reasonNote: res?.reasonNote ?? '',
                severity: insight?.diagnosis.severity ?? 'normal',
              };
            })
            .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry && (entry.reasonCode || entry.severity !== 'normal')));

          const submitted = await submitInventoryTaskWithResolutions(supabase, {
            archiveItemIds: archiveIds,
            exportMeta: {
              notify_admin: true,
              submit_source: 'task_page',
              submit_version: 'closed-loop-v3.0.102',
            },
            resolutions: resolutionPayload,
            taskId: task.sessionData.task.id,
          });
          task.markTaskSubmittedLocal(typeof submitted.submitted_at === 'string' ? submitted.submitted_at : undefined);
          const archivedCount = Number(submitted.archived_count ?? 0);
          setSubmitMessage(
            archivedCount > 0
              ? `盘点已提交，并同步提交了 ${archivedCount} 项 0 库存货品的归档申请。`
              : '已提交。管理员账号会在消息中心看到本次记录。',
          );
        } else {
          setSubmitMessage('本次盘点已提交。');
        }
      } else {
        // Order submission: actively submit product creation requests for any out-of-catalog items (same as arrival reporting!)
        const unmatchedOrderItems = task.items.filter((item) => item.status === 'completed' && !item.product_id);
        if (task.sessionData.task.status !== 'submitted') {
          await task.submitCurrentTask({
            notify_admin: true,
            submit_source: 'task_page',
            submit_version: 'closed-loop-v3.0.102',
          });
          if (unmatchedOrderItems.length > 0) {
            await requestOrderProductCreation(
              supabase,
              task.sessionData.task.id,
              unmatchedOrderItems.map((item) => {
                const snap = asProductSnapshot(item.product_snapshot);
                const validCategory = PRODUCT_CATEGORIES.some((c) => c.code === snap.category_code)
                  ? (snap.category_code as ProductCategoryCode)
                  : DEFAULT_PRODUCT_CATEGORY;
                return {
                  categoryCode: validCategory,
                  countUnit: snap.count_unit || '件',
                  name: snap.name,
                  spec: snap.spec || '标准规格',
                  taskItemId: item.id,
                };
              }),
            );
          }
          window.dispatchEvent(new Event('storehub:todos-changed'));
        }
        setSubmitMessage(
          unmatchedOrderItems.length > 0
            ? `订货申请已提交，同时已为 ${unmatchedOrderItems.length} 项目录外货品发起新增入库审核。可点击下方按钮一键复制发微信群。`
            : '订货申请已提交，等待管理员勾选确认已订。可点击下方按钮一键复制发微信群。',
        );
      }
    } catch (error) {
      setSubmitMessage(error instanceof Error ? error.message : '提交失败，请重试。');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section className={`min-h-screen bg-slate-50 ${compact ? 'px-2.5 py-2' : 'px-4 py-4'}`}>
      <div className={`mx-auto flex max-w-5xl flex-col ${compact ? 'gap-2.5' : 'gap-4'}`}>
        <header className={`rounded-2xl bg-white shadow-sm ${compact ? 'p-2.5' : 'p-4'}`}>
          <div className="flex items-start justify-between gap-4">
            <button aria-label="返回" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700" onClick={businessBack} type="button"><ArrowLeft className="h-5 w-5" /></button>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-slate-500">{auth.store?.name ?? '当前门店'}</p>
              <h1 className={`${compact ? 'text-lg' : 'mt-1 text-xl'} font-bold text-slate-900`}>{text.title}</h1>
            </div>
            <div className="rounded-full bg-slate-100 px-3 py-1 text-sm font-semibold text-slate-700">
              {mode === 'order' ? `已选 ${requestedOrderItems.length}` : `${task.stats.processed}/${task.stats.total}`}
            </div>
          </div>
          <div className={`${compact ? 'mt-2 h-1.5' : 'mt-3 h-2'} rounded-full bg-slate-100`}>
            <div className="h-2 rounded-full bg-brand-600 transition-all" style={progressStyle} />
          </div>
          <div className={`${compact ? 'mt-2' : 'mt-3'} flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500`}>
            <span>{mode === 'order' ? `共 ${task.stats.total} 项货品 · 数量选填，勾选即订` : `${text.modeLabel}进度 ${task.stats.percent}%`}</span>
            {mode === 'order' ? (
              <div className="flex items-center gap-1.5">
                <button
                  className={`rounded-lg px-2.5 py-1 text-xs font-bold ${orderViewMode === 'checklist' ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600'}`}
                  onClick={() => setOrderViewMode('checklist')}
                  type="button"
                >
                  清单勾选
                </button>
                <button
                  className={`rounded-lg px-2.5 py-1 text-xs font-bold ${orderViewMode === 'card' ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600'}`}
                  onClick={() => setOrderViewMode('card')}
                  type="button"
                >
                  逐项填写
                </button>
              </div>
            ) : null}
            {mode === 'inventory' && !inventoryRecountOnly ? (
              <button className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700" onClick={() => void openInventoryImport()} type="button">
                <FileDown className="h-4 w-4" aria-hidden="true" />
                导入历史盘点单
              </button>
            ) : null}
          </div>
          {mode === 'inventory' && inventoryRecountOnly ? <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">本轮只需重新点货管理员驳回的 {task.items.length} 项，提交后返回原任务重新提交审核。</div> : null}
          {mode === 'inventory' && !inventoryRecountOnly ? <div className="mt-2 overflow-hidden rounded-lg border border-slate-200 bg-slate-50"><button aria-expanded={showInventoryScope} className="flex min-h-9 w-full items-center gap-2 px-3 py-1.5 text-left" onClick={() => setShowInventoryScope((current) => !current)} type="button"><b className="shrink-0 text-xs text-slate-700">点货范围</b><span className="min-w-0 flex-1 truncate text-xs text-slate-500">{inventoryCategories.map(productCategoryLabel).join('、')}</span>{linkedV2TaskId ? <span className="shrink-0 text-[11px] font-semibold text-brand-700">任务锁定</span> : null}{showInventoryScope ? <ChevronUp className="h-4 w-4 shrink-0 text-slate-500" /> : <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" />}</button>{showInventoryScope ? <div className="border-t border-slate-200 px-3 py-2"><p className="mb-2 text-[11px] text-slate-500">{linkedV2TaskId ? '范围由关联任务设定，不能在点货中修改。' : '勾选本次需要点货的分类。'}</p><div className="flex flex-wrap gap-1.5">{PRODUCT_CATEGORIES.map((category) => <button className={`rounded-full px-2.5 py-1 text-xs font-bold ${inventoryCategories.includes(category.code) ? 'bg-brand-600 text-white' : 'bg-white text-slate-500 ring-1 ring-slate-200'}`} disabled={Boolean(linkedV2TaskId) || scopeBusy} key={category.code} onClick={() => void changeInventoryScope(category.code)} type="button">{category.label}</button>)}</div></div> : null}</div> : null}
        </header>

        {task.status === 'loading' ? (
          <StatePanel title="正在加载" body="正在加载门店货品和未完成草稿。" />
        ) : null}

        {task.status === 'error' || task.status === 'empty' ? (
          <div className="rounded-2xl bg-white p-5 shadow-sm">
            <p className="text-sm leading-6 text-red-700">{task.message}</p>
            <button
              className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white"
              onClick={() => void task.loadOrCreate(false)}
              type="button"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              重试
            </button>
          </div>
        ) : null}

        {task.status === 'ready' && showSummary && mode === 'inventory' ? (
          <InventoryVerificationSummary
            canRequestArchive={canRequestProductDeletion || isManager}
            insightsByItemId={inventoryInsights.insightsByItemId}
            inventoryRecountOnly={inventoryRecountOnly}
            isSubmitting={isSubmitting}
            items={task.items}
            linkedV2TaskId={linkedV2TaskId}
            onAddExtra={() => setShowExtraForm(true)}
            onBackToEdit={() => setShowSummary(false)}
            onJumpToItem={(itemId) => {
              const idx = task.items.findIndex((item) => item.id === itemId);
              if (idx >= 0) task.goToIndex(idx);
              setShowSummary(false);
            }}
            onReturnToLinkedTask={linkedV2TaskId ? () => navigate(`/app/tasks/${linkedV2TaskId}`) : undefined}
            onSubmit={(payload) => void submitTaskOnly(payload)}
            onUpdateItemQuantity={async (item, qty) => {
              await task.updateItemQuantityDirect(item, qty);
            }}
            pendingCount={task.stats.pending}
            processedCount={task.stats.processed}
            resolutions={itemResolutions}
            selectedArchiveIds={selectedArchiveIds}
            setResolutions={setItemResolutions}
            setSelectedArchiveIds={setSelectedArchiveIds}
            submitMessage={submitMessage}
            submitted={task.sessionData?.task.status === 'submitted'}
            totalCount={task.stats.total}
          />
        ) : null}

        {task.status === 'ready' && showSummary && mode === 'order' ? (
          <div className="rounded-2xl bg-white p-5 shadow-sm">
            <div className="text-center">
              <CheckCircle2 className="mx-auto h-12 w-12 text-brand-600" aria-hidden="true" />
              <p className="mt-2 text-xs font-semibold text-brand-700">{text.summaryTitle}</p>
              <h2 className="mt-1 text-xl font-bold text-slate-900">
                已选择 {requestedOrderItems.length} 项订货货品
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                提交后管理员会收到待确认采购提醒，你可以直接一键复制订货申请发微信群公示。
              </p>
            </div>

            <div className="mt-4 max-h-64 space-y-1.5 overflow-y-auto rounded-xl border border-slate-100 bg-slate-50/70 p-3">
              {requestedOrderItems.map((item, idx) => {
                const snap = asProductSnapshot(item.product_snapshot);
                return (
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 text-xs" key={item.id}>
                    <div className="min-w-0">
                      <b className="text-slate-900">{idx + 1}. {snap.name}</b>
                      {!item.product_id ? <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">目录外·将申请新增</span> : null}
                      <p className="truncate text-[11px] text-slate-500">{snap.spec || '无规格'}</p>
                    </div>
                    <span className="shrink-0 font-bold text-brand-700 tabular-nums">
                      {item.quantity !== null ? `${item.quantity} ${snap.count_unit}` : '已勾选 ✓'}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
              <button
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 text-sm font-bold text-brand-800"
                onClick={() => setShowOrderCopyPreview(true)}
                type="button"
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
                预览并复制订货申请
              </button>
              <button
                className="min-h-11 rounded-xl bg-brand-600 px-4 text-sm font-bold text-white disabled:bg-slate-300"
                disabled={isSubmitting || requestedOrderItems.length === 0}
                onClick={() => void submitTaskOnly()}
                type="button"
              >
                {isSubmitting
                  ? '正在提交…'
                  : task.sessionData?.task.status === 'submitted'
                    ? '订货申请已提交'
                    : '提交本次订货申请'}
              </button>
              <button className="min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700" onClick={() => setShowSummary(false)} type="button">
                返回修改
              </button>
              <button className="min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700" onClick={() => setShowExtraForm(true)} type="button">
                新增目录外货品
              </button>
            </div>
            {submitMessage ? <p className="mt-3 rounded-xl bg-emerald-50 p-3 text-center text-sm leading-6 text-emerald-900">{submitMessage}</p> : null}
          </div>
        ) : null}

        {task.status === 'ready' && !showSummary && mode === 'order' && orderViewMode === 'checklist' ? (
          <section className="space-y-2.5 rounded-2xl bg-white p-3.5 shadow-sm">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                className="ui-input min-h-10 pl-9 text-sm"
                onChange={(e) => setOrderSearch(e.target.value)}
                placeholder="搜索需要订购的货品名称或规格…"
                value={orderSearch}
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                className={`rounded-full px-2.5 py-1 text-xs font-bold ${orderCategoryFilter === '' ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600'}`}
                onClick={() => setOrderCategoryFilter('')}
                type="button"
              >
                全部分类
              </button>
              {PRODUCT_CATEGORIES.map((cat) => (
                <button
                  className={`rounded-full px-2.5 py-1 text-xs font-bold ${orderCategoryFilter === cat.code ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600'}`}
                  key={cat.code}
                  onClick={() => setOrderCategoryFilter((curr) => (curr === cat.code ? '' : cat.code))}
                  type="button"
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div className="max-h-[56vh] space-y-1.5 overflow-y-auto pr-0.5">
              {filteredOrderItems.map((item) => {
                const snap = asProductSnapshot(item.product_snapshot);
                const selected = item.status === 'completed';
                return (
                  <div
                    className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 transition ${selected ? 'border-brand-300 bg-brand-50/50' : 'border-slate-200 bg-white'}`}
                    key={item.id}
                  >
                    <button
                      aria-label={`勾选订货 ${snap.name}`}
                      className={`shrink-0 ${selected ? 'text-brand-600' : 'text-slate-300'}`}
                      onClick={() => void task.toggleOrderItem(item)}
                      type="button"
                    >
                      {selected ? <CheckSquare className="h-5 w-5" /> : <Square className="h-5 w-5" />}
                    </button>
                    <button
                      className="min-w-0 flex-1 text-left"
                      onClick={() => void task.toggleOrderItem(item)}
                      type="button"
                    >
                      <span className="flex flex-wrap items-center gap-1.5">
                        <b className="truncate text-sm text-slate-900">{snap.name}</b>
                        {!item.product_id ? <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">目录外</span> : null}
                      </span>
                      <span className="block truncate text-[11px] text-slate-500">{snap.spec || '无规格'} · {snap.count_unit}</span>
                    </button>
                    {selected ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <input
                          aria-label={`${snap.name} 订货数量（选填）`}
                          className="min-h-8 w-16 rounded-lg border border-brand-200 bg-white px-1.5 text-center text-xs font-bold text-slate-900 outline-none focus:border-brand-500"
                          defaultValue={item.quantity === null ? '' : String(item.quantity)}
                          inputMode="decimal"
                          min="0"
                          onBlur={(e) => {
                            const raw = e.target.value.trim();
                            try {
                              const parsed = normalizeQuantityInput(raw);
                              if (parsed !== item.quantity) {
                                void task.updateItemQuantityDirect(item, parsed, true);
                              }
                            } catch {
                              // Keep previous valid value on invalid format
                            }
                          }}
                          placeholder="选填"
                          type="number"
                        />
                        <span className="text-[11px] text-slate-500">{snap.count_unit}</span>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {submitMessage ? <p className="rounded-xl bg-amber-50 p-2.5 text-xs font-semibold text-amber-900">{submitMessage}</p> : null}

            <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(8rem,1fr)] gap-2 pt-1">
              <button
                className="min-h-12 rounded-xl bg-brand-600 px-4 text-sm font-bold text-white shadow-sm active:scale-[0.99]"
                onClick={finishTask}
                type="button"
              >
                预览与提交（已选 {requestedOrderItems.length} 项）
              </button>
              <button
                className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold text-slate-800"
                onClick={() => {
                  setExtraFormMessage(null);
                  setShowExtraForm(true);
                }}
                type="button"
              >
                <PackagePlus className="h-4 w-4" aria-hidden="true" />
                新增目录外
              </button>
            </div>
          </section>
        ) : null}

        {task.status === 'ready' && !showSummary && (mode === 'inventory' || orderViewMode === 'card') ? (
          <>
            <div className="grid grid-cols-2 gap-3 lg:hidden">
              <button className="min-h-12 rounded-xl bg-white px-4 font-bold text-slate-800 shadow-sm" onClick={() => setShowProcessedDrawer(true)} type="button">
                {text.processedLabel} {task.stats.processed}
              </button>
              <button className="min-h-12 rounded-xl bg-white px-4 font-bold text-slate-800 shadow-sm" onClick={() => setShowPendingDrawer(true)} type="button">
                {text.pendingLabel} {task.stats.pending}
              </button>
            </div>

            <div className={`grid lg:grid-cols-[230px_1fr_230px] ${compact ? 'gap-2.5' : 'gap-4'}`}>
              <aside className="hidden rounded-2xl bg-white p-4 shadow-sm lg:block">
                <h2 className="font-semibold text-slate-900">{text.processedLabel}列表</h2>
                <ItemList currentId={task.currentItem?.id} insightsByItemId={mode === 'inventory' ? inventoryInsights.insightsByItemId : undefined} items={displayedProcessedItems} onSelect={task.goToIndex} resolutions={itemResolutions} sourceItems={task.items} />
              </aside>

              <section className={`rounded-2xl bg-white shadow-sm ${compact ? 'p-3.5' : 'p-5'}`}>
                {task.message ? (
                  <p className="mb-4 rounded-xl bg-accent-50 p-3 text-sm leading-6 text-accent-700">{task.message}</p>
                ) : null}

                <div className="flex items-center justify-between text-sm font-semibold text-slate-500">
                  <span>当前货品</span>
                  <span>{task.stats.total ? task.currentIndex + 1 : 0}/{task.stats.total}</span>
                </div>

                <div className={`${compact ? 'mt-2 min-h-20' : 'mt-6 min-h-36'} text-center`}>
                  <h2 className={`${compact ? 'text-2xl' : 'text-3xl'} font-bold leading-tight text-slate-900`}>{snapshot?.name ?? '暂无货品'}</h2>
                  <p className={`${compact ? 'mt-1 text-sm' : 'mt-2 text-base'} text-slate-500`}>{snapshot?.spec || '无规格'}</p>
                  {mode === 'inventory' && currentInsight ? (
                    <button
                      className="mt-1 inline-flex max-w-full items-center gap-1.5 rounded-full bg-slate-100/90 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums transition hover:bg-brand-50 hover:text-brand-800"
                      onClick={() => setShowItemInsightModal(true)}
                      type="button"
                    >
                      <span className="truncate">
                        上期 {currentInsight.stats.prevCount ? (currentInsight.stats.prevCount.converted ? formatCompactQty(currentInsight.stats.prevCount.convertedQuantity) : `${formatCompactQty(currentInsight.stats.prevCount.rawQuantity)}${currentInsight.stats.prevCount.rawUnit}`) : '首次'}
                        {' · '}到货 {formatCompactArrivalText(currentInsight.stats)}
                        {' · '}消耗 {formatCompactQty(currentInsight.stats.estimatedConsumption)}
                        {currentInsight.stats.estimatedDaysLeft !== null ? ` · 余${formatCompactQty(currentInsight.stats.estimatedDaysLeft, 1)}天` : ''}
                      </span>
                    </button>
                  ) : null}
                  {task.currentItem?.status === 'no_order_needed' ? (
                    <span className="mt-4 inline-flex rounded-full bg-slate-100 px-3 py-1 text-sm font-semibold text-slate-600">已标记无需订货</span>
                  ) : null}
                  {task.currentItem?.product_action_status === 'deletion_requested' ? (
                    <span className="mt-4 inline-flex rounded-full bg-red-50 px-3 py-1 text-sm font-semibold text-red-700">申请删除</span>
                  ) : null}
                  {task.currentItem?.product_action_status === 'deletion_approved' ? (
                    <span className="mt-4 inline-flex rounded-full bg-slate-900 px-3 py-1 text-sm font-semibold text-white">已确认删除</span>
                  ) : null}
                  {task.currentItem?.product_action_status === 'archive_requested' ? <span className="mt-4 inline-flex rounded-full bg-amber-50 px-3 py-1 text-sm font-semibold text-amber-700">申请归档</span> : null}
                  {task.currentItem?.product_action_status === 'archive_approved' ? <span className="mt-4 inline-flex rounded-full bg-amber-700 px-3 py-1 text-sm font-semibold text-white">已确认归档</span> : null}
                </div>

                <div className={`${compact ? 'mt-2.5 gap-2' : 'mt-5 gap-3'} flex items-center justify-center`}>
                  <button
                    aria-label="减少数量"
                    className={`flex items-center justify-center rounded-2xl bg-slate-100 text-slate-700 active:scale-95 disabled:text-slate-300 ${compact ? 'h-12 w-12' : 'h-14 w-14'}`}
                    disabled={lifecycleActionLocked}
                    onClick={() => updateQuantity(-1)}
                    type="button"
                  >
                    <ChevronDown className="h-7 w-7" aria-hidden="true" />
                  </button>
                  <label className="min-w-0 flex-1">
                    <span className="sr-only">{text.quantityLabel}</span>
                    <input
                      className={`${compact ? 'h-16 text-4xl' : 'h-24 text-5xl'} w-full rounded-2xl border-2 bg-slate-50 text-center font-bold text-slate-900 outline-none transition focus:bg-white ${
                        mode === 'inventory' && task.quantityInput.trim() !== '' && currentInsight?.diagnosis.severity === 'critical'
                          ? 'border-red-400 bg-red-50/40 focus:border-red-500'
                          : mode === 'inventory' && task.quantityInput.trim() !== '' && currentInsight?.diagnosis.severity === 'warning'
                            ? 'border-amber-400 bg-amber-50/30 focus:border-amber-500'
                            : 'border-slate-200 focus:border-brand-500'
                      }`}
                      disabled={lifecycleActionLocked}
                      inputMode="decimal"
                      min="0"
                      onChange={(event) => task.setQuantityInput(event.target.value)}
                      placeholder={mode === 'order' ? '选填' : '0'}
                      type="number"
                      value={task.quantityInput}
                    />
                  </label>
                  <button
                    aria-label="增加数量"
                    className={`flex items-center justify-center rounded-2xl bg-slate-100 text-slate-700 active:scale-95 disabled:text-slate-300 ${compact ? 'h-12 w-12' : 'h-14 w-14'}`}
                    disabled={lifecycleActionLocked}
                    onClick={() => updateQuantity(1)}
                    type="button"
                  >
                    <ChevronUp className="h-7 w-7" aria-hidden="true" />
                  </button>
                </div>
                <p className={`${compact ? 'mt-1.5' : 'mt-3'} text-center text-sm font-semibold text-slate-500`}>{snapshot?.count_unit || '单位'}</p>

                {/* Real-time non-blocking live check strip for inventory (zero modals, zero blocking Next) */}
                {mode === 'inventory' && task.currentItem && !lifecycleActionLocked ? (() => {
                  const hasInput = task.quantityInput.trim() !== '';
                  const diag = currentInsight?.diagnosis;
                  const stats = currentInsight?.stats;
                  const severity = hasInput && diag ? diag.severity : 'normal';
                  const currentResolution = itemResolutions[task.currentItem.id];
                  const isZeroNow = hasInput && Number(task.quantityInput) === 0;
                  const prevQty = stats?.prevCount?.converted ? stats.prevCount.convertedQuantity : stats?.prevCount?.rawQuantity ?? null;
                  const consecutiveZero = prevQty === 0;
                  const zeroDismissed = dismissedZeroItemIds.includes(task.currentItem.id);
                  const queuedForArchive = selectedArchiveIds.includes(task.currentItem.id);
                  const activeTransit = stats?.activeInTransit ?? [];

                  return (
                    <div className="mt-2 space-y-1.5">
                      {severity === 'critical' && diag ? (
                        <div className="rounded-xl border border-red-200 bg-red-50/80 px-3 py-2 text-xs text-red-900">
                          <div className="flex items-start justify-between gap-2">
                            <span className="flex min-w-0 items-start gap-1.5 leading-5">
                              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                              <span>
                                <b className="mr-1">{diag.primaryShortLabel}</b>
                                {activeTransit.length > 0 && diag.flags.some((f) => f.code === 'negative_consumption')
                                  ? `该货品有 ${activeTransit.length} 笔在途订单尚未登记到货，可能漏登到货。`
                                  : diag.primaryReason}
                              </span>
                            </span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            {activeTransit.length > 0 ? (
                              <Link
                                className="inline-flex items-center gap-1 rounded-full bg-amber-600 px-2.5 py-0.5 text-[11px] font-bold text-white"
                                to={`/app/arrivals?inTransitId=${encodeURIComponent(activeTransit[0].id)}`}
                              >
                                <Truck className="h-3 w-3" aria-hidden="true" />
                                去补登到货
                              </Link>
                            ) : null}
                            <button
                              className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-red-700 ring-1 ring-red-200"
                              onClick={() => setShowItemInsightModal(true)}
                              type="button"
                            >
                              核对明细
                            </button>
                            <button
                              className="rounded-full bg-red-600 px-2.5 py-0.5 text-[11px] font-bold text-white"
                              onClick={() => setShowInlineReasonPicker((c) => !c)}
                              type="button"
                            >
                              {currentResolution ? '已说明原因 ✓' : '确认无误·说明原因'}
                            </button>
                          </div>
                          {showInlineReasonPicker ? (
                            <div className="mt-2 space-y-1.5 border-t border-red-200/70 pt-2">
                              <div className="flex flex-wrap gap-1.5">
                                {STAFF_ANOMALY_REASON_OPTIONS.map((opt) => (
                                  <button
                                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                                      currentResolution?.reasonCode === opt.code
                                        ? 'bg-brand-600 text-white'
                                        : 'bg-white text-slate-700 ring-1 ring-slate-200'
                                    }`}
                                    key={opt.code}
                                    onClick={() => setItemResolutions((curr) => ({
                                      ...curr,
                                      [task.currentItem!.id]: {
                                        reasonCode: opt.code as InventoryAnomalyReasonCode,
                                        reasonNote: curr[task.currentItem!.id]?.reasonNote ?? '',
                                      },
                                    }))}
                                    type="button"
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                              {currentResolution ? (
                                <input
                                  className="ui-input min-h-8 bg-white py-1 text-xs"
                                  onChange={(e) => setItemResolutions((curr) => ({
                                    ...curr,
                                    [task.currentItem!.id]: { ...currentResolution, reasonNote: e.target.value },
                                  }))}
                                  placeholder="补充说明（部分原因必填）"
                                  value={currentResolution.reasonNote}
                                />
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      ) : severity === 'warning' && diag ? (
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/75 px-3 py-1.5 text-xs text-amber-950">
                          <span className="flex min-w-0 items-center gap-1.5 truncate">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
                            <span className="truncate"><b>{diag.primaryShortLabel}</b> · 如确认无误可直接下一个</span>
                          </span>
                          <button
                            className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-amber-900 ring-1 ring-amber-200"
                            onClick={() => setShowItemInsightModal(true)}
                            type="button"
                          >
                            核对
                          </button>
                        </div>
                      ) : null}

                      {isZeroNow && !zeroDismissed && task.currentItem.product_id && !inventoryRecountOnly && (canRequestProductDeletion || isManager) ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700">
                          <span>
                            {consecutiveZero
                              ? '库存连续两期为 0，以后不再使用了吗？'
                              : '本次盘点为 0，若不再使用可顺手归档'}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${queuedForArchive ? 'bg-amber-600 text-white' : 'bg-white text-amber-800 ring-1 ring-amber-300'}`}
                              onClick={() => setSelectedArchiveIds((curr) => (
                                curr.includes(task.currentItem!.id)
                                  ? curr.filter((id) => id !== task.currentItem!.id)
                                  : [...curr, task.currentItem!.id]
                              ))}
                              type="button"
                            >
                              {queuedForArchive ? '已选提交时归档 ✓' : '申请归档'}
                            </button>
                            <button
                              className="rounded-full bg-white px-2 py-0.5 text-[11px] text-slate-500 ring-1 ring-slate-200"
                              onClick={() => setDismissedZeroItemIds((curr) => [...curr, task.currentItem!.id])}
                              type="button"
                            >
                              仅本次用完
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })() : null}

                {mode === 'order' && task.currentItem ? (
                  <button
                    className={`mt-2.5 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition ${
                      task.currentItem.status === 'completed'
                        ? 'bg-brand-600 text-white'
                        : 'border border-brand-300 bg-brand-50 text-brand-800'
                    }`}
                    onClick={() => void task.toggleOrderItem()}
                    type="button"
                  >
                    {task.currentItem.status === 'completed' ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}
                    {task.currentItem.status === 'completed' ? '已加入本次订货 ✓（数量选填）' : '勾选加入本次订货（无需填数量）'}
                  </button>
                ) : null}

                <div className={`${compact ? 'mt-3 gap-2' : 'mt-6 gap-3'} grid grid-cols-2`}>
                  <button
                    className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 font-semibold text-slate-700 disabled:text-slate-300"
                    disabled={!canGoPrevious}
                    onClick={() => task.setCurrentIndex(Math.max(0, task.currentIndex - 1))}
                    type="button"
                  >
                    <ArrowLeft className="h-5 w-5" aria-hidden="true" />
                    上一个
                  </button>
                  <button
                    className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 font-semibold text-slate-700 disabled:text-slate-300"
                    disabled={!canGoNext}
                    onClick={() => task.setCurrentIndex(Math.min(task.items.length - 1, task.currentIndex + 1))}
                    type="button"
                  >
                    下一个
                    <ArrowRight className="h-5 w-5" aria-hidden="true" />
                  </button>
                </div>

                <button className={`${compact ? 'mt-2 min-h-10 text-sm' : 'mt-3 min-h-12'} w-full rounded-xl bg-slate-900 px-4 font-bold text-white active:scale-[0.99]`} onClick={task.goNextPending} type="button">
                  下一项未处理
                </button>

                {mode === 'order' ? (
                  <button className="mt-3 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 font-bold text-slate-700" onClick={() => void task.markNoOrderNeeded()} type="button">
                    <Ban className="h-5 w-5" aria-hidden="true" />
                    无需订货
                  </button>
                ) : null}

                {task.currentItem?.product_id && !inventoryRecountOnly ? (
                  <div className={`${compact ? 'mt-3 p-3' : 'mt-5 p-4'} rounded-2xl bg-slate-50`}>
                    {isManager && mode === 'inventory' ? <label className="mb-2 block text-xs font-bold text-slate-600">货品分类<select className="ui-input mt-1 min-h-10 bg-white text-sm" onChange={(event) => void task.changeCurrentProductCategory(event.target.value as ProductCategoryCode)} value={(snapshot?.category_code as ProductCategoryCode | undefined) ?? 'other_food'}>{PRODUCT_CATEGORIES.map((category) => <option key={category.code} value={category.code}>{category.label}</option>)}</select></label> : snapshot?.category_code ? <p className="mb-2 text-xs font-semibold text-brand-700">{productCategoryLabel(snapshot.category_code)}</p> : null}
                    {feedbackActionMessage ? (
                      <p className="mt-3 rounded-xl bg-white p-3 text-sm leading-6 text-slate-700">{feedbackActionMessage}</p>
                    ) : null}
                    {deletionRequested ? (
                      <p className="mt-3 rounded-xl bg-accent-50 p-3 text-sm font-semibold leading-6 text-accent-700">
                        已提交删除此货品，等待管理员确认。
                      </p>
                    ) : null}
                    {archiveRequested ? <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm font-semibold leading-6 text-amber-800">已提交归档此货品的申请，等待管理员确认。</p> : null}
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      <button
                        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-3 text-sm font-semibold text-slate-700 disabled:text-slate-300"
                        disabled={feedbackBusy || lifecycleActionLocked}
                        onClick={() => { if (!canRequestProductDeletion) { setFeedbackActionMessage('当前账号没有货品删除权限，请联系管理员授权。'); return; } setShowDeletionConfirm(true); }}
                        type="button"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        不再使用
                      </button>
                      <button
                        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-3 text-sm font-semibold text-slate-700 disabled:text-slate-300"
                        disabled={feedbackBusy || lifecycleActionLocked}
                        onClick={() => { if (!canRequestProductDeletion) { setFeedbackActionMessage('当前账号没有货品归档权限，请联系管理员授权。'); return; } setShowArchiveConfirm(true); }}
                        type="button"
                      >
                        <Archive className="h-4 w-4" aria-hidden="true" />
                        归档
                      </button>
                      <button
                        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-3 text-sm font-semibold text-slate-700 disabled:text-slate-300"
                        disabled={feedbackBusy || !task.currentItem?.product_id}
                        onClick={() => { if (!canCorrectProduct) { setFeedbackActionMessage('当前账号没有货品修订权限，请联系管理员授权。'); return; } openCorrectionForm(); }}
                        type="button"
                      >
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                        信息有误
                      </button>
                    </div>
                  </div>
                ) : null}

                <div className={`${compact ? 'mt-3 gap-2' : 'mt-5 gap-3'} grid grid-cols-[minmax(0,1.6fr)_minmax(8.5rem,1fr)]`}>
                  <button className={`${compact ? 'min-h-12 text-base' : 'min-h-16 text-lg'} rounded-xl bg-brand-600 px-5 font-bold text-white shadow-lg shadow-brand-100 active:scale-[0.99]`} onClick={finishTask} type="button">
                    {text.complete}
                  </button>
                  {!inventoryRecountOnly && (isManager || productPermissions.new) ? <button
                    className={`inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 font-bold text-slate-800 ${compact ? 'min-h-12 text-sm' : 'min-h-16'}`}
                    onClick={() => {
                      setExtraFormMessage(null);
                      setShowExtraForm(true);
                    }}
                    type="button"
                  >
                    <PackagePlus className="h-5 w-5" aria-hidden="true" />
                    新增货品
                  </button> : null}
                </div>
              </section>

              <aside className="hidden rounded-2xl bg-white p-4 shadow-sm lg:block">
                <h2 className="font-semibold text-slate-900">{text.pendingLabel}列表</h2>
                <ItemList currentId={task.currentItem?.id} insightsByItemId={mode === 'inventory' ? inventoryInsights.insightsByItemId : undefined} items={displayedPendingItems} onSelect={task.goToIndex} resolutions={itemResolutions} sourceItems={task.items} />
              </aside>
            </div>
          </>
        ) : null}
      </div>

      <TaskDrawer
        currentId={task.currentItem?.id}
        insightsByItemId={mode === 'inventory' ? inventoryInsights.insightsByItemId : undefined}
        items={displayedProcessedItems}
        onClose={() => setShowProcessedDrawer(false)}
        onSelect={task.goToIndex}
        open={showProcessedDrawer}
        resolutions={itemResolutions}
        sourceItems={task.items}
        title={`${text.processedLabel}列表`}
      />
      <TaskDrawer
        currentId={task.currentItem?.id}
        insightsByItemId={mode === 'inventory' ? inventoryInsights.insightsByItemId : undefined}
        items={displayedPendingItems}
        onClose={() => setShowPendingDrawer(false)}
        onSelect={task.goToIndex}
        open={showPendingDrawer}
        resolutions={itemResolutions}
        sourceItems={task.items}
        title={`${text.pendingLabel}列表`}
      />
      <OrderCopyPreviewModal
        description="复制后可直接粘贴到门店微信群公示。"
        onClose={() => setShowOrderCopyPreview(false)}
        open={showOrderCopyPreview}
        text={staffOrderCopyText}
        title="订货申请预览与复制"
      />
      {mode === 'inventory' ? (
        <InventoryItemDetailModal
          insight={currentInsight}
          isAdmin={false}
          onClose={() => setShowItemInsightModal(false)}
          open={showItemInsightModal && Boolean(currentInsight)}
          settings={inventoryInsights.settings}
          staffNote={task.currentItem?.staff_note}
          storeId={task.sessionData?.task.store_id ?? auth.store?.id ?? ''}
          taskId={task.sessionData?.task.id ?? null}
        />
      ) : null}

      {showInventoryImport ? (
        <div className="ui-dialog-overlay" role="dialog" aria-modal="true" aria-labelledby="inventory-import-title">
          <div className="ui-dialog-panel flex max-w-2xl flex-col p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <FileDown className="h-5 w-5 text-brand-600" aria-hidden="true" />
                  <h2 className="text-lg font-semibold text-slate-900" id="inventory-import-title">导入历史盘点单</h2>
                </div>
                <p className="mt-2 text-sm leading-6 text-slate-600">显示本门店所有账号提交的盘点单。导入会覆盖当前草稿中匹配货品的盘点状态和数量。</p>
              </div>
              <button aria-label="关闭导入历史盘点单" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100" onClick={() => setShowInventoryImport(false)} type="button">
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {inventoryImportStatus === 'loading' ? <p className="mt-5 rounded-xl bg-slate-50 p-4 text-sm font-semibold text-slate-700">正在加载历史盘点单</p> : null}
            {inventoryImportMessage ? <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm leading-6 text-red-700">{inventoryImportMessage}</p> : null}
            {inventoryImportStatus !== 'loading' && inventoryTemplates.length === 0 ? (
              <p className="mt-5 rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">本门店暂无已提交的盘点单。</p>
            ) : null}

            <div className="mt-4 min-h-0 flex-1 space-y-3 overflow-y-auto">
              {inventoryTemplates.map((template) => (
                <article className="rounded-xl border border-slate-200 p-4" key={template.task_id}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-bold text-slate-900">{template.created_by_name}</p>
                      <p className="mt-1 inline-flex items-center gap-1 text-sm text-slate-500">
                        <Clock3 className="h-4 w-4" aria-hidden="true" />
                        {formatTemplateTime(template.submitted_at)}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">{template.task_id.slice(0, 8)}</span>
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
                    <div className="rounded-lg bg-slate-50 p-2"><p className="text-xs text-slate-500">总数</p><p className="mt-1 font-bold text-slate-900">{template.total_count}</p></div>
                    <div className="rounded-lg bg-brand-50 p-2"><p className="text-xs text-brand-700">已盘点</p><p className="mt-1 font-bold text-brand-700">{template.processed_count}</p></div>
                    <div className="rounded-lg bg-accent-50 p-2"><p className="text-xs text-accent-700">未盘点</p><p className="mt-1 font-bold text-accent-700">{template.pending_count}</p></div>
                  </div>
                  <button className="mt-3 min-h-11 w-full rounded-lg bg-brand-600 px-4 font-bold text-white disabled:bg-slate-300" disabled={inventoryImportStatus === 'importing'} onClick={() => void importInventoryTemplate(template.task_id)} type="button">
                    {inventoryImportStatus === 'importing' ? '正在导入' : '导入并继续盘点'}
                  </button>
                </article>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {showExtraForm ? (
        <div className="ui-dialog-overlay" role="dialog" aria-modal="true" aria-labelledby="extra-product-title">
          <div className="ui-dialog-panel max-w-sm p-4">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <PackagePlus className="h-5 w-5 text-brand-600" aria-hidden="true" />
                <h2 className="text-lg font-semibold text-slate-900" id="extra-product-title">新增货品</h2>
              </div>
              <button aria-label="关闭" className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100" onClick={() => setShowExtraForm(false)} type="button">
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <p className="mb-4 text-sm leading-6 text-slate-600">
              {isManager
                ? '保存后会同步新增到本店货品数据库，并通知管理员。'
                : mode === 'order'
                  ? '目录外货品与到货上报一致，需填写完整信息；提交订货申请时会自动发起新增货品入库审核。'
                  : '本次任务临时新增，不会直接写入货品数据库。'}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <input className="col-span-2 min-h-11 rounded-xl border border-slate-200 px-3 outline-none focus:border-brand-500" onChange={(event) => setExtraForm((current) => ({ ...current, name: event.target.value }))} placeholder="货品名称（必填）" value={extraForm.name} />
              <input className="col-span-2 min-h-11 rounded-xl border border-slate-200 px-3 outline-none focus:border-brand-500" onChange={(event) => setExtraForm((current) => ({ ...current, spec: event.target.value }))} placeholder="规格（必填，如 500g/袋）" value={extraForm.spec} />
              <input className="min-h-11 rounded-xl border border-slate-200 px-3 outline-none focus:border-brand-500" onChange={(event) => setExtraForm((current) => ({ ...current, countUnit: event.target.value }))} placeholder="最小单位（必填）" value={extraForm.countUnit} />
              <input className="min-h-11 rounded-xl border border-slate-200 px-3 outline-none focus:border-brand-500" inputMode="decimal" onChange={(event) => setExtraForm((current) => ({ ...current, quantity: event.target.value }))} placeholder={mode === 'order' ? '数量（选填）' : '数量（必填）'} type="number" value={extraForm.quantity} />
              <select
                aria-label="货品分类"
                className="col-span-2 min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-brand-500"
                onChange={(event) => setExtraForm((current) => ({ ...current, categoryCode: event.target.value as ProductCategoryCode }))}
                value={extraForm.categoryCode}
              >
                {PRODUCT_CATEGORIES.map((category) => (
                  <option key={category.code} value={category.code}>{category.label}</option>
                ))}
              </select>
              <textarea className="col-span-2 min-h-20 rounded-xl border border-slate-200 p-3 outline-none focus:border-brand-500" onChange={(event) => setExtraForm((current) => ({ ...current, note: event.target.value }))} placeholder="备注，可选" value={extraForm.note} />
            </div>
            {extraFormMessage ? <p className="mt-3 rounded-xl bg-accent-50 p-3 text-sm leading-6 text-accent-700">{extraFormMessage}</p> : null}
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button className="min-h-12 rounded-xl border border-slate-200 font-semibold" disabled={extraFormBusy} onClick={() => setShowExtraForm(false)} type="button">取消</button>
              <button className="min-h-12 rounded-xl bg-brand-600 font-semibold text-white disabled:bg-slate-300" disabled={extraFormBusy} onClick={() => void submitExtraItem()} type="button">{extraFormBusy ? '正在保存' : '保存货品'}</button>
            </div>
          </div>
        </div>
      ) : null}

      {showCorrectionForm && snapshot ? (
        <div className="ui-dialog-overlay" role="dialog" aria-modal="true" aria-labelledby="product-correction-title">
          <div className="ui-dialog-panel max-w-md p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Pencil className="h-5 w-5 text-brand-600" aria-hidden="true" />
                <h2 className="text-lg font-semibold text-slate-900" id="product-correction-title">更正货品信息</h2>
              </div>
              <button aria-label="关闭更正货品信息" className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100" onClick={() => setShowCorrectionForm(false)} type="button">
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <p className="mb-4 text-sm leading-6 text-slate-600">提交后立即更新本店货品资料，并向管理员发送一条修改通知。</p>
            <div className="grid gap-3">
              <label className="grid gap-1 text-sm font-semibold text-slate-700">
                货品名称
                <input className="min-h-11 rounded-xl border border-slate-200 px-3 font-normal outline-none focus:border-brand-500" onChange={(event) => setCorrectionForm((current) => ({ ...current, name: event.target.value }))} value={correctionForm.name} />
              </label>
              <label className="grid gap-1 text-sm font-semibold text-slate-700">
                规格
                <input className="min-h-11 rounded-xl border border-slate-200 px-3 font-normal outline-none focus:border-brand-500" onChange={(event) => setCorrectionForm((current) => ({ ...current, spec: event.target.value }))} value={correctionForm.spec} />
              </label>
              <label className="grid gap-1 text-sm font-semibold text-slate-700">
                单位
                <input className="min-h-11 rounded-xl border border-slate-200 px-3 font-normal outline-none focus:border-brand-500" onChange={(event) => setCorrectionForm((current) => ({ ...current, countUnit: event.target.value }))} value={correctionForm.countUnit} />
              </label>
              <textarea className="min-h-20 rounded-xl border border-slate-200 p-3 text-sm outline-none focus:border-brand-500" onChange={(event) => setFeedbackNote(event.target.value)} placeholder="修改说明，可选" value={feedbackNote} />
            </div>
            {feedbackActionMessage ? <p className="mt-3 rounded-xl bg-accent-50 p-3 text-sm text-accent-700">{feedbackActionMessage}</p> : null}
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button className="min-h-12 rounded-xl border border-slate-200 font-semibold" disabled={feedbackBusy} onClick={() => setShowCorrectionForm(false)} type="button">取消</button>
              <button className="min-h-12 rounded-xl bg-brand-600 font-semibold text-white disabled:bg-slate-300" disabled={feedbackBusy} onClick={() => void submitManagerCorrection()} type="button">
                {feedbackBusy ? '正在提交' : '提交修改'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {showDeletionConfirm && snapshot ? (
        <div className="ui-dialog-overlay" role="dialog" aria-modal="true" aria-labelledby="product-deletion-title">
          <div className="ui-dialog-panel max-w-sm p-4">
            <div className="flex items-center gap-3">
              <div className="rounded-full bg-red-50 p-3 text-red-700"><Trash2 className="h-5 w-5" aria-hidden="true" /></div>
              <div>
                <h2 className="text-lg font-semibold text-slate-900" id="product-deletion-title">确认提交删除申请？</h2>
                <p className="mt-1 text-sm text-slate-600">{snapshot.name} · {snapshot.spec}</p>
              </div>
            </div>
            <p className="mt-4 text-sm leading-6 text-slate-600">货品不会立即删除。管理员收到通知并再次确认后，才会从货品数据库中删除；历史点货和订货记录仍会保留。</p>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button className="min-h-12 rounded-xl border border-slate-200 font-semibold" disabled={feedbackBusy} onClick={() => setShowDeletionConfirm(false)} type="button">取消</button>
              <button className="min-h-12 rounded-xl bg-red-700 font-semibold text-white disabled:bg-slate-300" disabled={feedbackBusy} onClick={() => void confirmManagerDeletionRequest()} type="button">
                {feedbackBusy ? '正在提交' : '确认提交申请'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {showArchiveConfirm && snapshot ? (
        <div className="ui-dialog-overlay" role="dialog" aria-modal="true" aria-labelledby="product-archive-title">
          <div className="ui-dialog-panel max-w-sm p-4">
            <div className="flex items-center gap-3"><div className="rounded-full bg-amber-50 p-3 text-amber-700"><Archive className="h-5 w-5" aria-hidden="true" /></div><div><h2 className="text-lg font-semibold text-slate-900" id="product-archive-title">确认提交归档申请？</h2><p className="mt-1 text-sm text-slate-600">{snapshot.name} · {snapshot.spec}</p></div></div>
            <p className="mt-4 text-sm leading-6 text-slate-600">归档不会删除货品。管理员确认后，它会从当前点货和订货清单隐藏，但仍保留在货品库中，管理员可随时恢复。</p>
            <label className="mt-4 block text-sm font-semibold text-slate-700">备注（选填）<textarea className="ui-input mt-1 min-h-20 py-2" onChange={(event) => setFeedbackNote(event.target.value)} placeholder="例如：季节性暂不使用" value={feedbackNote} /></label>
            <div className="mt-4 grid grid-cols-2 gap-2"><button className="ui-button-secondary" disabled={feedbackBusy} onClick={() => setShowArchiveConfirm(false)} type="button">取消</button><button className="ui-button-primary" disabled={feedbackBusy} onClick={() => void confirmManagerArchiveRequest()} type="button">{feedbackBusy ? '正在提交' : '提交归档申请'}</button></div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function StatePanel({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm">
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      <p className="mt-2 text-sm leading-6 text-slate-600">{body}</p>
    </div>
  );
}

interface TaskDrawerProps {
  currentId?: string;
  insightsByItemId?: Record<string, InventoryItemInsight>;
  items: TaskItemRow[];
  onClose: () => void;
  onSelect: (index: number) => void;
  open: boolean;
  resolutions?: Record<string, ItemAnomalyResolutionDraft>;
  sourceItems: TaskItemRow[];
  title: string;
}

function TaskDrawer({ currentId, insightsByItemId, items, onClose, onSelect, open, resolutions, sourceItems, title }: TaskDrawerProps) {
  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-[80] bg-black/40 lg:hidden" role="dialog" aria-modal="true" aria-label={title}>
      <div className="safe-bottom absolute inset-y-0 right-0 flex w-80 max-w-[88vw] flex-col bg-white p-4 shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ListChecks className="h-5 w-5 text-brand-600" aria-hidden="true" />
            <h2 className="text-lg font-bold text-slate-900">{title}</h2>
          </div>
          <button aria-label="关闭列表" className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100" onClick={onClose} type="button">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <ItemList currentId={currentId} insightsByItemId={insightsByItemId} items={items} onClose={onClose} onSelect={onSelect} resolutions={resolutions} sourceItems={sourceItems} />
      </div>
    </div>
  );
}

interface ItemListProps {
  currentId?: string;
  insightsByItemId?: Record<string, InventoryItemInsight>;
  items: TaskItemRow[];
  onClose?: () => void;
  onSelect: (index: number) => void;
  resolutions?: Record<string, ItemAnomalyResolutionDraft>;
  sourceItems: TaskItemRow[];
}

function ItemList({ currentId, insightsByItemId, items, onClose, onSelect, resolutions, sourceItems }: ItemListProps) {
  if (items.length === 0) {
    return <p className="mt-3 text-sm leading-6 text-slate-600">暂无货品。</p>;
  }

  return (
    <div className="mt-3 flex-1 space-y-2 overflow-y-auto pr-1">
      {items.map((item) => {
        const snapshot = asProductSnapshot(item.product_snapshot);
        const originalIndex = sourceItems.findIndex((source) => source.id === item.id);
        const statusLabel = item.status === 'no_order_needed' ? '无需订货' : item.quantity === null ? (item.status === 'completed' ? '已勾选订货' : snapshot.spec) : `${item.quantity} ${snapshot.count_unit}`;
        const insight = insightsByItemId?.[item.id];
        const stats = insight?.stats;
        const severity = item.quantity !== null && insight ? insight.diagnosis.severity : 'normal';
        const resolved = Boolean(resolutions?.[item.id]);
        return (
          <button
            className={[
              'w-full rounded-xl border p-3 text-left text-sm leading-5 transition active:scale-[0.99]',
              item.id === currentId
                ? 'border-brand-600 bg-brand-50'
                : severity === 'critical' && !resolved
                  ? 'border-red-200 bg-red-50/40'
                  : 'border-slate-200 bg-white',
            ].join(' ')}
            key={item.id}
            onClick={() => {
              onSelect(originalIndex);
              onClose?.();
            }}
            type="button"
          >
            <span className="flex items-start justify-between gap-2 font-semibold text-slate-900">
              <span>{originalIndex + 1}. {snapshot.name}</span>
              <span className="flex shrink-0 items-center gap-1">
                {severity === 'critical' ? (
                  <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${resolved ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}`}>
                    {resolved ? '已说明' : '需复核'}
                  </span>
                ) : severity === 'warning' ? (
                  <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">关注</span>
                ) : null}
                {item.product_action_status === 'deletion_requested' ? (
                  <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-700">申请删除</span>
                ) : null}
              </span>
            </span>
            <span className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500 tabular-nums">
              <span className="truncate">{statusLabel}</span>
              {stats ? (
                <span className="shrink-0 text-[11px] text-slate-400">
                  上{stats.prevCount ? formatCompactQty(stats.prevCount.converted ? stats.prevCount.convertedQuantity : stats.prevCount.rawQuantity) : '—'}
                  {' 进'}{formatCompactArrivalText(stats)}
                  {' 耗'}{formatCompactQty(stats.estimatedConsumption)}
                </span>
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}
