import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';

import { BuildingLoader } from '../components/BuildingLoader';
import { useAuth } from '../contexts/AuthContext';
import { AppLayout } from '../layouts/AppLayout';
import { AISearchPage } from '../pages/AISearchPage';
import { AllBillsPage } from '../pages/AllBillsPage';
import { FinanceAnalyticsPage } from '../pages/FinanceAnalyticsPage';
import { FinanceDashboardPage } from '../pages/FinanceDashboardPage';
import { GeneralBillingPage } from '../pages/GeneralBillingPage';
import { GeneralSettingsPage } from '../pages/GeneralSettingsPage';
import { GSTFilingPage } from '../pages/GSTFilingPage';
import { InventoryDashboardPage } from '../pages/InventoryDashboardPage';
import { LoginPage } from '../pages/LoginPage';
import { NotesPage } from '../pages/NotesPage';
import { OrganizationAuditPage } from '../pages/OrganizationAuditPage';
import { OrganizationDetailsPage } from '../pages/OrganizationDetailsPage';
import { OrganizationRolesPage } from '../pages/OrganizationRolesPage';
import { OrganizationUsersPage } from '../pages/OrganizationUsersPage';
import { ProductsPage } from '../pages/ProductsPage';
import { ProfitLossPage } from '../pages/ProfitLossPage';
import { PurchaseBillsPage } from '../pages/PurchaseBillsPage';
import { ReportsPage } from '../pages/ReportsPage';
import { SettingsPage } from '../pages/SettingsPage';
import { StockManagementPage } from '../pages/StockManagementPage';
import { SuppliersPage } from '../pages/SuppliersPage';
import { canAccessPath } from '../utils/access';
import { ProtectedRoute } from './ProtectedRoute';

function RoleRoute({ path, children }: { path: string; children: ReactNode }) {
  const { user } = useAuth();
  if (canAccessPath(user?.role, path)) {
    return <>{children}</>;
  }
  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
      <h2 className="text-lg font-bold">Access Restricted</h2>
      <p className="mt-1">Your role does not have permission to open <code>{path}</code>.</p>
    </div>
  );
}

export function AppRoutes() {
  if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('preview') === 'loader') {
    return <BuildingLoader label="Initializing Business ERP" fullPage />;
  }

  return (
    <div className="app-root">
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<ProtectedRoute />}>
          <Route element={<AppLayout />}>
            {/* Default landing route after login -> General Billing */}
            <Route path="/" element={<Navigate to="/billing" replace />} />

            {/* Section 1: Billing */}
            <Route path="/billing" element={<RoleRoute path="/billing"><GeneralBillingPage /></RoleRoute>} />
            <Route path="/billing/all-bills" element={<RoleRoute path="/billing/all-bills"><AllBillsPage contextSection="billing" /></RoleRoute>} />

            {/* Section 2: Inventory Management */}
            <Route path="/inventory" element={<RoleRoute path="/inventory"><InventoryDashboardPage /></RoleRoute>} />
            <Route path="/inventory/products" element={<RoleRoute path="/inventory/products"><ProductsPage /></RoleRoute>} />
            <Route path="/inventory/suppliers" element={<RoleRoute path="/inventory/suppliers"><SuppliersPage /></RoleRoute>} />
            <Route path="/inventory/purchase-bills" element={<RoleRoute path="/inventory/purchase-bills"><PurchaseBillsPage /></RoleRoute>} />
            <Route path="/inventory/stock" element={<RoleRoute path="/inventory/stock"><StockManagementPage /></RoleRoute>} />

            {/* Section 3: Finance */}
            <Route path="/finance" element={<RoleRoute path="/finance"><FinanceDashboardPage /></RoleRoute>} />
            <Route path="/finance/all-bills" element={<RoleRoute path="/finance/all-bills"><AllBillsPage contextSection="finance" /></RoleRoute>} />
            <Route path="/finance/profit-loss" element={<RoleRoute path="/finance/profit-loss"><ProfitLossPage /></RoleRoute>} />
            <Route path="/finance/gst" element={<RoleRoute path="/finance/gst"><GSTFilingPage /></RoleRoute>} />
            <Route path="/finance/analytics" element={<RoleRoute path="/finance/analytics"><FinanceAnalyticsPage /></RoleRoute>} />
            <Route path="/finance/reports" element={<RoleRoute path="/finance/reports"><ReportsPage /></RoleRoute>} />

            {/* Section 4: Settings & Nested Organization Settings */}
            <Route path="/settings" element={<Navigate to="/settings/general" replace />} />
            <Route path="/settings/general" element={<RoleRoute path="/settings/general"><GeneralSettingsPage /></RoleRoute>} />
            <Route path="/settings/preferences" element={<RoleRoute path="/settings/preferences"><SettingsPage mode="preferences" /></RoleRoute>} />
            <Route path="/settings/updates" element={<RoleRoute path="/settings/updates"><SettingsPage mode="updates" /></RoleRoute>} />
            <Route path="/settings/backups" element={<RoleRoute path="/settings/backups"><SettingsPage mode="backups" /></RoleRoute>} />

            <Route path="/settings/organization" element={<Navigate to="/settings/organization/details" replace />} />
            <Route path="/settings/organization/details" element={<RoleRoute path="/settings/organization/details"><OrganizationDetailsPage /></RoleRoute>} />
            <Route path="/settings/organization/users" element={<RoleRoute path="/settings/organization/users"><OrganizationUsersPage /></RoleRoute>} />
            <Route path="/settings/organization/roles" element={<RoleRoute path="/settings/organization/roles"><OrganizationRolesPage /></RoleRoute>} />
            <Route path="/settings/organization/audit" element={<RoleRoute path="/settings/organization/audit"><OrganizationAuditPage /></RoleRoute>} />

            {/* Tools */}
            <Route path="/ai-search" element={<RoleRoute path="/ai-search"><AISearchPage /></RoleRoute>} />
            <Route path="/notes" element={<NotesPage />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/billing" replace />} />
      </Routes>
    </div>
  );
}
