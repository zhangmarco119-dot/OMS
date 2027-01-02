import { lazy, type ComponentType } from 'react';

type ModuleLoader<P> = () => Promise<{ default: ComponentType<P> }>;

const prefetchedLoaders = new WeakSet<() => Promise<unknown>>();

export const lazyWithRetry = <P,>(loader: ModuleLoader<P>) => lazy(async () => {
  try {
    return await loader();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 250));
    return loader();
  }
});

// Shared route module loaders used by both React.lazy in router.tsx and intent-based prefetching.
export const routeLoaders = {
  about: () => import('../pages/AboutSystemPage').then((m) => ({ default: m.AboutSystemPage })),
  account: () => import('../pages/AccountPage').then((m) => ({ default: m.AccountPage })),
  adminAiReview: () => import('../pages/AdminAiReviewPage').then((m) => ({ default: m.AdminAiReviewPage })),
  adminAnalytics: () => import('../pages/AdminAnalyticsPage').then((m) => ({ default: m.AdminAnalyticsPage })),
  adminAnnouncements: () => import('../pages/AdminContentPage').then((m) => ({ default: m.AdminAnnouncementsPage })),
  adminArrivalDetail: () => import('../pages/AdminArrivalDetailPage').then((m) => ({ default: m.AdminArrivalDetailPage })),
  adminArrivals: () => import('../pages/AdminArrivalsPage').then((m) => ({ default: m.AdminArrivalsPage })),
  adminArrivalSummary: () => import('../pages/AdminArrivalSummaryPage').then((m) => ({ default: m.AdminArrivalSummaryPage })),
  adminInTransit: () => import('../pages/AdminInTransitPage').then((m) => ({ default: m.AdminInTransitPage })),
  adminAttendance: () => import('../pages/AdminAttendancePage').then((m) => ({ default: m.AdminAttendancePage })),
  adminAttendanceDetail: () => import('../pages/AdminAttendanceDetailPage').then((m) => ({ default: m.AdminAttendanceDetailPage })),
  adminLegacy: () => import('../pages/AdminLegacyRedirect').then((m) => ({ default: m.AdminLegacyRedirect })),
  adminOperationLogs: () => import('../pages/AdminOperationLogsPage').then((m) => ({ default: m.AdminOperationLogsPage })),
  adminPayroll: () => import('../pages/AdminPayrollPage').then((m) => ({ default: m.AdminPayrollPage })),
  adminProductCorrection: () => import('../pages/AdminProductCorrectionTaskPage').then((m) => ({ default: m.AdminProductCorrectionTaskPage })),
  adminProductDetail: () => import('../pages/AdminProductDetailPage').then((m) => ({ default: m.AdminProductDetailPage })),
  adminProducts: () => import('../pages/AdminPage').then((m) => ({ default: m.AdminProductsPage })),
  adminSops: () => import('../pages/AdminContentPage').then((m) => ({ default: m.AdminSopsPage })),
  adminTaskTemplates: () => import('../pages/AdminTaskTemplatesPage').then((m) => ({ default: m.AdminTaskTemplatesPage })),
  adminTaxAccounting: () => import('../pages/AdminTaxAccountingPage').then((m) => ({ default: m.AdminTaxAccountingPage })),
  adminUsers: () => import('../pages/AdminPage').then((m) => ({ default: m.AdminUsersPage })),
  adminV2TaskPublish: () => import('../pages/AdminV2TasksPage').then((m) => ({ default: m.AdminV2TaskPublishPage })),
  adminV2TaskReview: () => import('../pages/AdminV2TaskReviewPage').then((m) => ({ default: m.AdminV2TaskReviewPage })),
  adminV2Tasks: () => import('../pages/AdminV2TasksPage').then((m) => ({ default: m.AdminV2TasksPage })),
  announcementDetail: () => import('../pages/AnnouncementDetailPage').then((m) => ({ default: m.AnnouncementDetailPage })),
  announcements: () => import('../pages/AnnouncementsPage').then((m) => ({ default: m.AnnouncementsPage })),
  arrivalCorrection: () => import('../pages/ArrivalCorrectionPage').then((m) => ({ default: m.ArrivalCorrectionPage })),
  arrivalCorrectionReview: () => import('../pages/ArrivalCorrectionReviewPage').then((m) => ({ default: m.ArrivalCorrectionReviewPage })),
  arrivalEntry: () => import('../pages/ArrivalEntryPage').then((m) => ({ default: m.ArrivalEntryPage })),
  arrivalHistory: () => import('../pages/ArrivalHistoryPage').then((m) => ({ default: m.ArrivalHistoryPage })),
  arrivalReportDetail: () => import('../pages/ArrivalReportDetailPage').then((m) => ({ default: m.ArrivalReportDetailPage })),
  arrivalSuccess: () => import('../pages/ArrivalSuccessPage').then((m) => ({ default: m.ArrivalSuccessPage })),
  history: () => import('../pages/HistoryPage').then((m) => ({ default: m.HistoryPage })),
  historyDetail: () => import('../pages/HistoryTaskDetailPage').then((m) => ({ default: m.HistoryTaskDetailPage })),
  managerEmployees: () => import('../pages/ManagerEmployeeManagementPage').then((m) => ({ default: m.ManagerEmployeeManagementPage })),
  managerPayrollConfirm: () => import('../pages/ManagerPayrollConfirmationPage').then((m) => ({ default: m.ManagerPayrollConfirmationPage })),
  myAttendance: () => import('../pages/MyAttendancePage').then((m) => ({ default: m.MyAttendancePage })),
  myPayroll: () => import('../pages/MyPayrollPage').then((m) => ({ default: m.MyPayrollPage })),
  operationReportDetail: () => import('../pages/OperationReportDetailPage').then((m) => ({ default: m.OperationReportDetailPage })),
  operationReports: () => import('../pages/OperationReportsPage').then((m) => ({ default: m.OperationReportsPage })),
  operationsHistory: () => import('../pages/OperationsHistoryPage').then((m) => ({ default: m.OperationsHistoryPage })),
  overtime: () => import('../pages/OvertimePage').then((m) => ({ default: m.OvertimePage })),
  productRegistration: () => import('../pages/ProductRegistrationPage').then((m) => ({ default: m.ProductRegistrationPage })),
  scheduleBoard: () => import('../pages/ScheduleBoardPage').then((m) => ({ default: m.ScheduleBoardPage })),
  sopDetail: () => import('../pages/SopDetailPage').then((m) => ({ default: m.SopDetailPage })),
  sopLibrary: () => import('../pages/SopLibraryPage').then((m) => ({ default: m.SopLibraryPage })),
  systemManual: () => import('../pages/SystemManualPage').then((m) => ({ default: m.SystemManualPage })),
  taskRoute: () => import('../pages/TaskRoutePage').then((m) => ({ default: m.TaskRoutePage })),
  todo: () => import('../pages/TodoPage').then((m) => ({ default: m.TodoPage })),
  v2TaskCenter: () => import('../pages/V2TaskCenterPage').then((m) => ({ default: m.V2TaskCenterPage })),
  v2TaskExecution: () => import('../pages/V2TaskExecutionPage').then((m) => ({ default: m.V2TaskExecutionPage })),
} as const;

const ROUTE_PREFETCH_MATCHERS: Array<[string, () => Promise<unknown>]> = [
  ['/app/todos', routeLoaders.todo],
  ['/app/account/about', routeLoaders.about],
  ['/app/account', routeLoaders.account],
  ['/app/schedules', routeLoaders.scheduleBoard],
  ['/app/notices', routeLoaders.announcements],
  ['/app/sops', routeLoaders.sopLibrary],
  ['/app/tasks', routeLoaders.v2TaskCenter],
  ['/app/inventory', routeLoaders.taskRoute],
  ['/app/order', routeLoaders.taskRoute],
  ['/app/arrivals/history', routeLoaders.arrivalHistory],
  ['/app/arrivals', routeLoaders.arrivalEntry],
  ['/app/attendance', routeLoaders.myAttendance],
  ['/app/payroll', routeLoaders.myPayroll],
  ['/app/overtime', routeLoaders.overtime],
  ['/app/operations-history', routeLoaders.operationsHistory],
  ['/app/history', routeLoaders.history],
  ['/app/operation-reports', routeLoaders.operationReports],
  ['/app/product-registrations', routeLoaders.productRegistration],
  ['/app/manager/employees', routeLoaders.managerEmployees],
  ['/app/admin/tasks/publish', routeLoaders.adminV2TaskPublish],
  ['/app/admin/tasks', routeLoaders.adminV2Tasks],
  ['/app/admin/task-templates', routeLoaders.adminTaskTemplates],
  ['/app/admin/arrivals/in-transit', routeLoaders.adminInTransit],
  ['/app/admin/arrivals/summary', routeLoaders.adminArrivalSummary],
  ['/app/admin/arrivals', routeLoaders.adminArrivals],
  ['/app/admin/announcements', routeLoaders.adminAnnouncements],
  ['/app/admin/sops', routeLoaders.adminSops],
  ['/app/admin/products', routeLoaders.adminProducts],
  ['/app/admin/product-registrations', routeLoaders.productRegistration],
  ['/app/admin/users', routeLoaders.adminUsers],
  ['/app/admin/attendance', routeLoaders.adminAttendance],
  ['/app/admin/payroll', routeLoaders.adminPayroll],
  ['/app/admin/tax-accounting', routeLoaders.adminTaxAccounting],
  ['/app/admin/analytics', routeLoaders.adminAnalytics],
  ['/app/admin/operation-logs', routeLoaders.adminOperationLogs],
  ['/app/admin/ai-review', routeLoaders.adminAiReview],
];

/** Warm a lazy route chunk on touchStart / pointerEnter / focus (no-op if already loaded). */
export const prefetchRoute = (to: string) => {
  if (!to || typeof window === 'undefined') return;
  const pathname = to.split('?')[0].split('#')[0];
  const match = ROUTE_PREFETCH_MATCHERS.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  if (!match) return;
  const loader = match[1];
  if (prefetchedLoaders.has(loader)) return;
  prefetchedLoaders.add(loader);
  void loader().catch(() => {
    prefetchedLoaders.delete(loader);
  });
};
