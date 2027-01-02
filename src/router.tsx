import { Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate } from 'react-router-dom';

import { AppLayout } from './components/layout/AppLayout';
import { RoutePageFallback } from './components/ui/Feedback';
import { ProtectedRoute } from './features/auth/ProtectedRoute';
import { lazyWithRetry, routeLoaders } from './lib/routePrefetch';
import { AppMenuPage } from './pages/AppMenuPage';
import { DashboardPage } from './pages/DashboardPage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { RouteErrorPage } from './pages/RouteErrorPage';

const AccountPage = lazyWithRetry(routeLoaders.account);
const AboutSystemPage = lazyWithRetry(routeLoaders.about);
const AdminAnalyticsPage = lazyWithRetry(routeLoaders.adminAnalytics);
const AdminAiReviewPage = lazyWithRetry(routeLoaders.adminAiReview);
const AdminAttendanceDetailPage = lazyWithRetry(routeLoaders.adminAttendanceDetail);
const AdminAttendancePage = lazyWithRetry(routeLoaders.adminAttendance);
const AdminPayrollPage = lazyWithRetry(routeLoaders.adminPayroll);
const AdminOperationLogsPage = lazyWithRetry(routeLoaders.adminOperationLogs);
const AdminLegacyRedirect = lazyWithRetry(routeLoaders.adminLegacy);
const AdminProductsPage = lazyWithRetry(routeLoaders.adminProducts);
const AdminProductDetailPage = lazyWithRetry(routeLoaders.adminProductDetail);
const AdminUsersPage = lazyWithRetry(routeLoaders.adminUsers);
const AdminProductCorrectionTaskPage = lazyWithRetry(routeLoaders.adminProductCorrection);
const AdminAnnouncementsPage = lazyWithRetry(routeLoaders.adminAnnouncements);
const AdminSopsPage = lazyWithRetry(routeLoaders.adminSops);
const AdminArrivalDetailPage = lazyWithRetry(routeLoaders.adminArrivalDetail);
const AdminArrivalsPage = lazyWithRetry(routeLoaders.adminArrivals);
const AdminArrivalSummaryPage = lazyWithRetry(routeLoaders.adminArrivalSummary);
const AdminInTransitPage = lazyWithRetry(routeLoaders.adminInTransit);
const AdminTaskTemplatesPage = lazyWithRetry(routeLoaders.adminTaskTemplates);
const AdminTaxAccountingPage = lazyWithRetry(routeLoaders.adminTaxAccounting);
const AdminV2TaskReviewPage = lazyWithRetry(routeLoaders.adminV2TaskReview);
const AdminV2TaskPublishPage = lazyWithRetry(routeLoaders.adminV2TaskPublish);
const AdminV2TasksPage = lazyWithRetry(routeLoaders.adminV2Tasks);
const ArrivalEntryPage = lazyWithRetry(routeLoaders.arrivalEntry);
const ArrivalCorrectionPage = lazyWithRetry(routeLoaders.arrivalCorrection);
const ArrivalCorrectionReviewPage = lazyWithRetry(routeLoaders.arrivalCorrectionReview);
const ArrivalHistoryPage = lazyWithRetry(routeLoaders.arrivalHistory);
const ArrivalReportDetailPage = lazyWithRetry(routeLoaders.arrivalReportDetail);
const ArrivalSuccessPage = lazyWithRetry(routeLoaders.arrivalSuccess);
const AnnouncementsPage = lazyWithRetry(routeLoaders.announcements);
const AnnouncementDetailPage = lazyWithRetry(routeLoaders.announcementDetail);
const HistoryPage = lazyWithRetry(routeLoaders.history);
const HistoryTaskDetailPage = lazyWithRetry(routeLoaders.historyDetail);
const ManagerEmployeeManagementPage = lazyWithRetry(routeLoaders.managerEmployees);
const MyAttendancePage = lazyWithRetry(routeLoaders.myAttendance);
const MyPayrollPage = lazyWithRetry(routeLoaders.myPayroll);
const ManagerPayrollConfirmationPage = lazyWithRetry(routeLoaders.managerPayrollConfirm);
const OperationsHistoryPage = lazyWithRetry(routeLoaders.operationsHistory);
const OvertimePage = lazyWithRetry(routeLoaders.overtime);
const OperationReportDetailPage = lazyWithRetry(routeLoaders.operationReportDetail);
const OperationReportsPage = lazyWithRetry(routeLoaders.operationReports);
const ProductRegistrationPage = lazyWithRetry(routeLoaders.productRegistration);
const ScheduleBoardPage = lazyWithRetry(routeLoaders.scheduleBoard);
const SopLibraryPage = lazyWithRetry(routeLoaders.sopLibrary);
const SopDetailPage = lazyWithRetry(routeLoaders.sopDetail);
const SystemManualPage = lazyWithRetry(routeLoaders.systemManual);
const TaskRoutePage = lazyWithRetry(routeLoaders.taskRoute);
const TodoPage = lazyWithRetry(routeLoaders.todo);
const V2TaskCenterPage = lazyWithRetry(routeLoaders.v2TaskCenter);
const V2TaskExecutionPage = lazyWithRetry(routeLoaders.v2TaskExecution);

const withLazy = (element: ReactNode) => (
  <Suspense fallback={<RoutePageFallback />}>
    {element}
  </Suspense>
);

export const router = createBrowserRouter([
  {
    path: '/',
    element: <Navigate to="/app" replace />,
  },
  {
    path: '/phase-1',
    element: <Navigate to="/app" replace />,
  },
  {
    path: '/login',
    element: <LoginPage />,
  },
  {
    path: '/app',
    errorElement: <RouteErrorPage />,
    element: (
      <ProtectedRoute>
        <AppLayout />
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'messages', element: <DashboardPage /> },
      { path: 'inventory', element: withLazy(<TaskRoutePage mode="inventory" />) },
      { path: 'order', element: withLazy(<TaskRoutePage mode="order" />) },
      { path: 'arrivals', element: withLazy(<ArrivalEntryPage />) },
      { path: 'arrivals/history', element: withLazy(<ArrivalHistoryPage />) },
      { path: 'arrivals/corrections/:requestId/review', element: withLazy(<ArrivalCorrectionReviewPage />) },
      { path: 'arrivals/:reportId/correct', element: withLazy(<ArrivalCorrectionPage />) },
      { path: 'arrivals/:reportId/success', element: withLazy(<ArrivalSuccessPage />) },
      { path: 'arrivals/:reportId', element: withLazy(<ArrivalReportDetailPage />) },
      { path: 'tasks', element: withLazy(<V2TaskCenterPage />) },
      { path: 'tasks/:taskId', element: withLazy(<V2TaskExecutionPage />) },
      { path: 'notices', element: withLazy(<AnnouncementsPage />) },
      { path: 'notices/:noticeId', element: withLazy(<AnnouncementDetailPage />) },
      { path: 'sops', element: withLazy(<SopLibraryPage />) },
      { path: 'sops/:sopId', element: withLazy(<SopDetailPage />) },
      { path: 'history', element: withLazy(<HistoryPage />) },
      { path: 'history/:taskId', element: withLazy(<HistoryTaskDetailPage />) },
      { path: 'operations-history', element: withLazy(<OperationsHistoryPage />) },
      { path: 'attendance', element: withLazy(<MyAttendancePage />) },
      { path: 'schedules', element: withLazy(<ScheduleBoardPage />) },
      { path: 'payroll', element: withLazy(<MyPayrollPage />) },
      { path: 'payroll-confirmations/:payslipId', element: <ProtectedRoute requireTaskReviewer>{withLazy(<ManagerPayrollConfirmationPage />)}</ProtectedRoute> },
      { path: 'overtime', element: withLazy(<OvertimePage />) },
      { path: 'operation-reports', element: withLazy(<OperationReportsPage />) },
      { path: 'operation-reports/:reportId', element: withLazy(<OperationReportDetailPage />) },
      { path: 'product-registrations', element: withLazy(<ProductRegistrationPage />) },
      { path: 'account', element: withLazy(<AccountPage />) },
      { path: 'account/about', element: <ProtectedRoute>{withLazy(<AboutSystemPage />)}</ProtectedRoute> },
      { path: 'account/about/manual/:manualSlug', element: <ProtectedRoute>{withLazy(<SystemManualPage />)}</ProtectedRoute> },
      { path: 'menu', element: <AppMenuPage /> },
      { path: 'manager/employees', element: withLazy(<ManagerEmployeeManagementPage />) },
      { path: 'workbench', element: <AppMenuPage /> },
      { path: 'todos', element: withLazy(<TodoPage />) },
      {
        path: 'admin',
        element: (
          <ProtectedRoute requireAdmin>
            {withLazy(<AdminLegacyRedirect />)}
          </ProtectedRoute>
        ),
      },
      { path: 'admin/products', element: <ProtectedRoute requireAdmin>{withLazy(<AdminProductsPage />)}</ProtectedRoute> },
      { path: 'admin/product-registrations', element: <ProtectedRoute requireAdmin>{withLazy(<ProductRegistrationPage adminView />)}</ProtectedRoute> },
      { path: 'admin/ai-review', element: <ProtectedRoute requireAdmin>{withLazy(<AdminAiReviewPage />)}</ProtectedRoute> },
      { path: 'admin/products/correction-task', element: <ProtectedRoute requireAdmin>{withLazy(<AdminProductCorrectionTaskPage />)}</ProtectedRoute> },
      { path: 'admin/products/:productId', element: <ProtectedRoute requireAdmin>{withLazy(<AdminProductDetailPage />)}</ProtectedRoute> },
      { path: 'admin/users', element: <ProtectedRoute requireAdmin>{withLazy(<AdminUsersPage />)}</ProtectedRoute> },
      {
        path: 'admin/arrivals',
        element: (
          <ProtectedRoute requireAdmin>
            {withLazy(<AdminArrivalsPage />)}
          </ProtectedRoute>
        ),
      },
      {
        path: 'admin/arrivals/in-transit',
        element: (
          <ProtectedRoute requireAdmin>
            {withLazy(<AdminInTransitPage />)}
          </ProtectedRoute>
        ),
      },
      {
        path: 'admin/arrivals/summary',
        element: (
          <ProtectedRoute requireAdmin>
            {withLazy(<AdminArrivalSummaryPage />)}
          </ProtectedRoute>
        ),
      },
      {
        path: 'admin/arrivals/:reportId',
        element: (
          <ProtectedRoute requireAdmin>
            {withLazy(<AdminArrivalDetailPage />)}
          </ProtectedRoute>
        ),
      },
      {
        path: 'admin/task-templates',
        element: (
          <ProtectedRoute requireAdmin>
            {withLazy(<AdminTaskTemplatesPage />)}
          </ProtectedRoute>
        ),
      },
      { path: 'admin/tasks', element: <ProtectedRoute requireAdmin>{withLazy(<AdminV2TasksPage />)}</ProtectedRoute> },
      { path: 'admin/tasks/publish', element: <ProtectedRoute requireAdmin>{withLazy(<AdminV2TaskPublishPage />)}</ProtectedRoute> },
      { path: 'admin/tasks/:taskId', element: <ProtectedRoute requireTaskReviewer>{withLazy(<AdminV2TaskReviewPage />)}</ProtectedRoute> },
      { path: 'admin/content', element: <ProtectedRoute requireAdmin><Navigate to="/app/admin/announcements" replace /></ProtectedRoute> },
      { path: 'admin/announcements', element: <ProtectedRoute requireAdmin>{withLazy(<AdminAnnouncementsPage />)}</ProtectedRoute> },
      { path: 'admin/sops', element: <ProtectedRoute requireAdmin>{withLazy(<AdminSopsPage />)}</ProtectedRoute> },
      { path: 'admin/analytics', element: <ProtectedRoute requireAdmin>{withLazy(<AdminAnalyticsPage />)}</ProtectedRoute> },
      { path: 'admin/attendance', element: <ProtectedRoute requireAdmin>{withLazy(<AdminAttendancePage />)}</ProtectedRoute> },
      { path: 'admin/attendance/:profileId', element: <ProtectedRoute requireAdmin>{withLazy(<AdminAttendanceDetailPage />)}</ProtectedRoute> },
      { path: 'admin/payroll', element: <ProtectedRoute requireAdmin>{withLazy(<AdminPayrollPage />)}</ProtectedRoute> },
      { path: 'admin/tax-accounting', element: <ProtectedRoute requireAdmin>{withLazy(<AdminTaxAccountingPage />)}</ProtectedRoute> },
      { path: 'admin/operation-logs', element: <ProtectedRoute requireAdmin>{withLazy(<AdminOperationLogsPage />)}</ProtectedRoute> },
    ],
  },
  {
    path: '/admin',
    element: <Navigate to="/app/admin" replace />,
  },
  {
    path: '*',
    element: <NotFoundPage />,
  },
]);
