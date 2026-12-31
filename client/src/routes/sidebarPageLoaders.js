export const sidebarPageLoaders = {
  '/dashboard': () => import('../pages/dashboard/Dashboard'),
  '/jobs': () => import('../pages/jobs/JobList'),
  '/parts': () => import('../pages/parts/PartsList'),
  '/settings': () => import('../pages/settings/Settings'),
  '/khata': () => import('../pages/khata/DealerKhata'),
  '/expenses': () => import('../pages/expenses/ExpenseTracker'),
  '/customers': () => import('../pages/customers/CustomerList'),
  '/notifications': () => import('../pages/notifications/NotificationLogs'),
  '/recycle-bin': () => import('../pages/recycle/RecycleBin'),
  '/sales': () => import('../pages/sales/SalesList'),
  '/reviews': () => import('../pages/reviews/GoogleReviewsManagement'),
};

export function preloadSidebarPage(path) {
  const connection = navigator.connection;
  if (connection?.saveData || ['slow-2g', '2g'].includes(connection?.effectiveType)) return;
  sidebarPageLoaders[path]?.().catch(() => {});
}
