import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';

import { WorkspaceLoader } from '../components/WorkspaceLoader';
import { useAuth } from '../contexts/AuthContext';
import { isSettingsItem, useRoleNavigation } from '../hooks/useRoleNavigation';
import { AppLayout } from '../layouts/AppLayout';
import { SettingsLayout } from '../layouts/SettingsLayout';
import { LoginPage } from '../pages/LoginPage';
import { canAccessPath } from '../utils/access';
import { ProtectedRoute } from './ProtectedRoute';

const AISearchPage = lazy(() => import('../pages/AISearchPage').then((m) => ({ default: m.AISearchPage })));
const ExpensesPage = lazy(() => import('../pages/ExpensesPage').then((m) => ({ default: m.ExpensesPage })));
const LetterPadPage = lazy(() => import('../pages/LetterPadPage').then((m) => ({ default: m.LetterPadPage })));
const QuotationsPage = lazy(() => import('../pages/QuotationsPage').then((m) => ({ default: m.QuotationsPage })));
const CustomersPage = lazy(() => import('../pages/CustomersPage').then((m) => ({ default: m.CustomersPage })));
const CustomerDetailPage = lazy(() => import('../pages/CustomerDetailPage').then((m) => ({ default: m.CustomerDetailPage })));
const DeliveryChallansPage = lazy(() => import('../pages/DeliveryChallansPage').then((m) => ({ default: m.DeliveryChallansPage })));
const ChallanEditorPage = lazy(() => import('../pages/ChallanEditorPage').then((m) => ({ default: m.ChallanEditorPage })));
const AllBillsPage = lazy(() => import('../pages/AllBillsPage').then((m) => ({ default: m.AllBillsPage })));
const FinanceAnalyticsPage = lazy(() => import('../pages/FinanceAnalyticsPage').then((m) => ({ default: m.FinanceAnalyticsPage })));
const FinanceDashboardPage = lazy(() => import('../pages/FinanceDashboardPage').then((m) => ({ default: m.FinanceDashboardPage })));
const BillingTabsPage = lazy(() => import('../pages/BillingTabsPage').then((m) => ({ default: m.BillingTabsPage })));
const GeneralSettingsPage = lazy(() => import('../pages/GeneralSettingsPage').then((m) => ({ default: m.GeneralSettingsPage })));
const GSTFilingPage = lazy(() => import('../pages/GSTFilingPage').then((m) => ({ default: m.GSTFilingPage })));
const InventoryDashboardPage = lazy(() => import('../pages/InventoryDashboardPage').then((m) => ({ default: m.InventoryDashboardPage })));
const NotesPage = lazy(() => import('../pages/NotesPage').then((m) => ({ default: m.NotesPage })));
const OrganizationAuditPage = lazy(() => import('../pages/OrganizationAuditPage').then((m) => ({ default: m.OrganizationAuditPage })));
const OrganizationDetailsPage = lazy(() => import('../pages/OrganizationDetailsPage').then((m) => ({ default: m.OrganizationDetailsPage })));
const OrganizationRolesPage = lazy(() => import('../pages/OrganizationRolesPage').then((m) => ({ default: m.OrganizationRolesPage })));
const OrganizationUsersPage = lazy(() => import('../pages/OrganizationUsersPage').then((m) => ({ default: m.OrganizationUsersPage })));
const ProductsPage = lazy(() => import('../pages/ProductsPage').then((m) => ({ default: m.ProductsPage })));
const ProfitLossPage = lazy(() => import('../pages/ProfitLossPage').then((m) => ({ default: m.ProfitLossPage })));
const PurchaseBillsPage = lazy(() => import('../pages/PurchaseBillsPage').then((m) => ({ default: m.PurchaseBillsPage })));
const ReportsPage = lazy(() => import('../pages/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const SettingsPage = lazy(() => import('../pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const StockManagementPage = lazy(() => import('../pages/StockManagementPage').then((m) => ({ default: m.StockManagementPage })));
const SuppliersPage = lazy(() => import('../pages/SuppliersPage').then((m) => ({ default: m.SuppliersPage })));

function RoleRoute({ path, children }: { path: string; children: ReactNode }) {
  const { user } = useAuth();
  if (canAccessPath(user?.role, path)) {
    return (
      <Suspense fallback={<WorkspaceLoader label="Loading workspace view" />}>
        {children}
      </Suspense>
    );
  }
  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
      <h2 className="text-lg font-bold">Access Restricted</h2>
      <p className="mt-1">Your role does not have permission to open <code>{path}</code>.</p>
    </div>
  );
}

function SettingsRedirect() {
  const first = useRoleNavigation().find(isSettingsItem);
  return <Navigate to={first?.path || '/settings/general'} replace />;
}

function DefaultLandingRedirect() {
  const items = useRoleNavigation();
  const fallback = items[0]?.path || '/notes';
  return <Navigate to={fallback} replace />;
}

export function AppRoutes() {
  if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('preview') === 'loader') {
    return <WorkspaceLoader label="Opening your workspace" fullPage />;
  }

  return (
    <div className="app-root">
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<ProtectedRoute />}>
          <Route element={<AppLayout />}>
            {/* Default landing route after login -> first permitted workspace */}
            <Route path="/" element={<DefaultLandingRedirect />} />

            {/* Section 1: Billing */}
            <Route path="/billing" element={<RoleRoute path="/billing"><BillingTabsPage /></RoleRoute>} />
            <Route path="/billing/quotations" element={<RoleRoute path="/billing/quotations"><QuotationsPage /></RoleRoute>} />
            <Route path="/billing/challans" element={<RoleRoute path="/billing/challans"><DeliveryChallansPage /></RoleRoute>} />
            <Route path="/billing/challans/new" element={<RoleRoute path="/billing/challans"><ChallanEditorPage key="new" /></RoleRoute>} />
            <Route path="/billing/challans/:challanId/edit" element={<RoleRoute path="/billing/challans"><ChallanEditorPage key="edit" /></RoleRoute>} />
            <Route path="/billing/letter-pad" element={<RoleRoute path="/billing/letter-pad"><LetterPadPage /></RoleRoute>} />
            <Route path="/billing/all-bills" element={<RoleRoute path="/billing/all-bills"><AllBillsPage contextSection="billing" /></RoleRoute>} />

            {/* Section 2: Inventory Management */}
            <Route path="/inventory" element={<RoleRoute path="/inventory"><InventoryDashboardPage /></RoleRoute>} />
            <Route path="/inventory/products" element={<RoleRoute path="/inventory/products"><ProductsPage /></RoleRoute>} />
            <Route path="/inventory/customers" element={<RoleRoute path="/inventory/customers"><CustomersPage /></RoleRoute>} />
            <Route path="/inventory/customers/:customerId" element={<RoleRoute path="/inventory/customers"><CustomerDetailPage /></RoleRoute>} />
            <Route path="/inventory/suppliers" element={<RoleRoute path="/inventory/suppliers"><SuppliersPage /></RoleRoute>} />
            <Route path="/inventory/purchase-bills" element={<RoleRoute path="/inventory/purchase-bills"><PurchaseBillsPage /></RoleRoute>} />
            <Route path="/inventory/stock" element={<RoleRoute path="/inventory/stock"><StockManagementPage /></RoleRoute>} />

            {/* Section 3: Finance */}
            <Route path="/finance" element={<RoleRoute path="/finance"><FinanceDashboardPage /></RoleRoute>} />
            <Route path="/finance/all-bills" element={<RoleRoute path="/finance/all-bills"><AllBillsPage contextSection="finance" /></RoleRoute>} />
            <Route path="/finance/expenses" element={<RoleRoute path="/finance/expenses"><ExpensesPage /></RoleRoute>} />
            <Route path="/finance/profit-loss" element={<RoleRoute path="/finance/profit-loss"><ProfitLossPage /></RoleRoute>} />
            <Route path="/finance/gst" element={<RoleRoute path="/finance/gst"><GSTFilingPage /></RoleRoute>} />
            <Route path="/finance/analytics" element={<RoleRoute path="/finance/analytics"><FinanceAnalyticsPage /></RoleRoute>} />
            <Route path="/finance/reports" element={<RoleRoute path="/finance/reports"><ReportsPage /></RoleRoute>} />

            {/* Section 4: Settings, one screen with a tab per page */}
            <Route element={<SettingsLayout />}>
              <Route path="/settings" element={<SettingsRedirect />} />
              <Route path="/settings/general" element={<RoleRoute path="/settings/general"><GeneralSettingsPage /></RoleRoute>} />
              <Route path="/settings/preferences" element={<RoleRoute path="/settings/preferences"><SettingsPage mode="preferences" /></RoleRoute>} />
              <Route path="/settings/updates" element={<RoleRoute path="/settings/updates"><SettingsPage mode="updates" /></RoleRoute>} />
              <Route path="/settings/backups" element={<RoleRoute path="/settings/backups"><SettingsPage mode="backups" /></RoleRoute>} />

              <Route path="/settings/organization" element={<Navigate to="/settings/organization/details" replace />} />
              <Route path="/settings/organization/details" element={<RoleRoute path="/settings/organization/details"><OrganizationDetailsPage /></RoleRoute>} />
              <Route path="/settings/organization/users" element={<RoleRoute path="/settings/organization/users"><OrganizationUsersPage /></RoleRoute>} />
              <Route path="/settings/organization/roles" element={<RoleRoute path="/settings/organization/roles"><OrganizationRolesPage /></RoleRoute>} />
              <Route path="/settings/organization/audit" element={<RoleRoute path="/settings/organization/audit"><OrganizationAuditPage /></RoleRoute>} />
            </Route>

            {/* Tools */}
            <Route path="/ai-search" element={<RoleRoute path="/ai-search"><AISearchPage /></RoleRoute>} />
            <Route
              path="/notes"
              element={
                <Suspense fallback={<WorkspaceLoader label="Loading notes" />}>
                  <NotesPage />
                </Suspense>
              }
            />
          </Route>
        </Route>
        <Route path="*" element={<DefaultLandingRedirect />} />
      </Routes>
    </div>
  );
}
