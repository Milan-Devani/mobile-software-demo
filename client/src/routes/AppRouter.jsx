import { Suspense, lazy } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { sidebarPageLoaders } from './sidebarPageLoaders';

// Layout & Guards (eager: needed for every authenticated screen)
import { AppLayout } from '../components/layout/AppLayout';
import { ProtectedRoute } from '../components/layout/ProtectedRoute';

// Each route loads its page on demand. Sidebar links also preload on hover or focus.
const lazyPage = (loader, exportName) =>
  lazy(() => loader().then(module => ({ default: module[exportName] })));

const Login = lazyPage(() => import('../pages/auth/Login'), 'Login');
const Dashboard = lazyPage(sidebarPageLoaders['/dashboard'], 'Dashboard');
const CustomerList = lazyPage(sidebarPageLoaders['/customers'], 'CustomerList');
const CustomerDetail = lazyPage(() => import('../pages/customers/CustomerDetail'), 'CustomerDetail');
const JobList = lazyPage(sidebarPageLoaders['/jobs'], 'JobList');
const JobCreate = lazyPage(() => import('../pages/jobs/JobCreate'), 'JobCreate');
const JobDetail = lazyPage(() => import('../pages/jobs/JobDetail'), 'JobDetail');
const CustomerApprovalPage = lazyPage(() => import('../pages/public/CustomerApprovalPage'), 'CustomerApprovalPage');
const CustomerReviewPage = lazyPage(() => import('../pages/public/CustomerReviewPage'), 'CustomerReviewPage');
const CustomerIntakePage = lazyPage(() => import('../pages/public/CustomerIntakePage'), 'CustomerIntakePage');
const GoogleReviewsManagement = lazyPage(sidebarPageLoaders['/reviews'], 'GoogleReviewsManagement');
const PartsList = lazyPage(sidebarPageLoaders['/parts'], 'PartsList');
// Payment Ledger & Receipts section removed — use Expense & Cash Tracker (/expenses)
const DealerKhata = lazyPage(sidebarPageLoaders['/khata'], 'DealerKhata');
const ExpenseTracker = lazyPage(sidebarPageLoaders['/expenses'], 'ExpenseTracker');
const NotificationLogs = lazyPage(sidebarPageLoaders['/notifications'], 'NotificationLogs');
const Settings = lazyPage(sidebarPageLoaders['/settings'], 'Settings');
const SalesList = lazyPage(sidebarPageLoaders['/sales'], 'SalesList');
const SalesInvoiceCreate = lazyPage(() => import('../pages/sales/SalesInvoiceCreate'), 'SalesInvoiceCreate');
const RecycleBin = lazyPage(sidebarPageLoaders['/recycle-bin'], 'RecycleBin');
// Vendor Management module temporarily hidden. To re-enable, restore the routes below and add e.g.:
// const VendorDashboard = lazyPage(() => import('../pages/vendors/VendorDashboard'), 'VendorDashboard');
// (VendorList, VendorDetail, VendorSendMobiles, VendorReceiveMobiles, VendorTransactionsList,
//  VendorPendingRepairs, VendorLedger, VendorReports follow the same pattern.)

// The layout's TopLoadingBar already signals navigation, so the fallback renders nothing
// (same as the brief blank before a page's own data-loading state appears).
const page = (element) => <Suspense fallback={null}>{element}</Suspense>;

export const AppRouter = () => {
  return (
    <Routes>
      {/* 1. Public Authentication Route */}
      <Route path="/login" element={page(<Login />)} />

      {/* 2. Public Customer Approval Route (No login required) */}
      <Route path="/repair/:tokenOrJobNumber/approval" element={page(<CustomerApprovalPage />)} />

      {/* 2b. Public Customer Review Route (No login required) */}
      <Route path="/review/:uniqueToken" element={page(<CustomerReviewPage />)} />

      <Route path="/intake/:shopId" element={page(<CustomerIntakePage />)} />

      {/* 3. Protected Employee Routes */}
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={page(<Dashboard />)} />

        {/* Customers */}
        <Route path="customers" element={page(<CustomerList />)} />
        <Route path="customers/:id" element={page(<CustomerDetail />)} />

        {/* Jobs */}
        <Route path="jobs" element={page(<JobList />)} />
        <Route path="jobs/new" element={page(<JobCreate />)} />
        <Route path="jobs/:id" element={page(<JobDetail />)} />

        <Route path="khata" element={page(<DealerKhata />)} />

        {/* Parts */}
        <Route path="parts" element={page(<PartsList />)} />

        {/* Sales Billing (Sell Phone & Sell Parts) */}
        <Route path="sales" element={page(<SalesList />)} />
        <Route path="sales/new" element={page(<SalesInvoiceCreate />)} />

        {/* Vendor Management Module (temporarily hidden) */}
        {/* <Route path="vendors" element={page(<VendorDashboard />)} />
        <Route path="vendors/list" element={page(<VendorList />)} />
        <Route path="vendors/send" element={page(<VendorSendMobiles />)} />
        <Route path="vendors/receive" element={page(<VendorReceiveMobiles />)} />
        <Route path="vendors/transactions" element={page(<VendorTransactionsList />)} />
        <Route path="vendors/pending" element={page(<VendorPendingRepairs />)} />
        <Route path="vendors/ledger" element={page(<VendorLedger />)} />
        <Route path="vendors/reports" element={page(<VendorReports />)} />
        <Route path="vendors/:id" element={page(<VendorDetail />)} /> */}

        {/* Legacy /payments redirects to Expense & Cash Tracker */}
        <Route path="payments" element={<Navigate to="/expenses" replace />} />

        {/* Expense & Cash Tracker (Got Money / Give Money) */}
        <Route
          path="expenses"
          element={
            <ProtectedRoute allowedRoles={['admin', 'developer', 'staff']}>
              {page(<ExpenseTracker />)}
            </ProtectedRoute>
          }
        />

        {/* Notifications */}
        <Route path="notifications" element={page(<NotificationLogs />)} />

        {/* Google Reviews Management */}
        <Route path="reviews" element={page(<GoogleReviewsManagement />)} />

        {/* Recycle Bin (Soft Delete & 30-Day Auto Purge) */}
        <Route path="recycle-bin" element={page(<RecycleBin />)} />

        {/* Settings (Admin Only) */}
        <Route
          path="settings"
          element={
            <ProtectedRoute allowedRoles={['admin', 'developer']}>
              {page(<Settings />)}
            </ProtectedRoute>
          }
        />
      </Route>

      {/* 4. Catch-all redirect */}
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
};
