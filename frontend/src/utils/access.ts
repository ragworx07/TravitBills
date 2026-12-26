import { api } from '../services/api';
import type { UserRole } from '../types/api';

export type PermissionKey =
  | 'tab_billing'
  | 'tab_all_bills'
  | 'tab_inventory'
  | 'tab_products'
  | 'tab_suppliers'
  | 'tab_purchase_bills'
  | 'tab_stock'
  | 'tab_finance'
  | 'tab_profit_loss'
  | 'tab_gst'
  | 'tab_analytics'
  | 'tab_reports'
  | 'tab_settings'
  | 'tab_org_settings'
  | 'bill_create'
  | 'bill_edit'
  | 'bill_cancel'
  | 'bill_delete'
  | 'bill_price_override'
  | 'bill_discount_apply'
  | 'bill_print'
  | 'bill_payment_record'
  | 'customer_manage'
  | 'customer_delete'
  | 'product_manage'
  | 'product_toggle_active'
  | 'product_delete'
  | 'supplier_manage'
  | 'purchase_create'
  | 'purchase_cancel'
  | 'purchase_payment_record'
  | 'stock_adjust'
  | 'finance_dashboard_view'
  | 'expense_manage'
  | 'expense_delete'
  | 'pl_view'
  | 'gst_reports_view'
  | 'reports_export'
  | 'settings_general_edit'
  | 'org_details_edit'
  | 'user_manage'
  | 'role_manage'
  | 'audit_view'
  | 'backup_manage'
  | 'ai_query_use';

export type PermissionCategory =
  | 'Navigation Access'
  | 'Billing & Customers'
  | 'Inventory & Purchasing'
  | 'Finance & Compliance'
  | 'Settings & Organization';

export interface PermissionDefinition {
  key: PermissionKey;
  label: string;
  description: string;
  category: PermissionCategory;
  module: string;
}

export const permissionDefinitions: PermissionDefinition[] = [
  // 1. Navigation Access (exact sidebar order)
  { key: 'tab_billing', label: 'Billing Workspace', description: 'Access the General Billing landing workspace.', category: 'Navigation Access', module: 'Billing' },
  { key: 'tab_all_bills', label: 'All Bills', description: 'Access the shared All Bills register and invoice search.', category: 'Navigation Access', module: 'Billing' },
  { key: 'tab_inventory', label: 'Inventory Dashboard', description: 'Access Inventory Management overview.', category: 'Navigation Access', module: 'Inventory' },
  { key: 'tab_products', label: 'Products', description: 'Access Product catalog tab.', category: 'Navigation Access', module: 'Inventory' },
  { key: 'tab_suppliers', label: 'Suppliers', description: 'Access Supplier directory tab.', category: 'Navigation Access', module: 'Inventory' },
  { key: 'tab_purchase_bills', label: 'Purchase Bills', description: 'Access Purchase Bills tab.', category: 'Navigation Access', module: 'Inventory' },
  { key: 'tab_stock', label: 'Stock Management', description: 'Access Stock adjustments and movement history.', category: 'Navigation Access', module: 'Inventory' },
  { key: 'tab_finance', label: 'Finance Dashboard', description: 'Access Finance Dashboard and expenses.', category: 'Navigation Access', module: 'Finance' },
  { key: 'tab_profit_loss', label: 'Profit & Loss', description: 'Access Profit & Loss statement.', category: 'Navigation Access', module: 'Finance' },
  { key: 'tab_gst', label: 'GST Filing Details', description: 'Access GST summaries and invoice register.', category: 'Navigation Access', module: 'Finance' },
  { key: 'tab_analytics', label: 'Analytics', description: 'Access Financial and Inventory Analytics charts.', category: 'Navigation Access', module: 'Finance' },
  { key: 'tab_reports', label: 'Reports', description: 'Access Unified Business Reports & Exports.', category: 'Navigation Access', module: 'Finance' },
  { key: 'tab_settings', label: 'Settings', description: 'Access General Settings, Preferences, Updates & Backup.', category: 'Navigation Access', module: 'Settings' },
  { key: 'tab_org_settings', label: 'Organization Settings', description: 'Access nested Organization Details, Users, Roles & Audit.', category: 'Navigation Access', module: 'Organization' },

  // 2. Billing & Customers (workflow order)
  { key: 'bill_create', label: 'Create Sales Invoices', description: 'Create GST and Non-GST bills.', category: 'Billing & Customers', module: 'Sales Invoices' },
  { key: 'bill_edit', label: 'Edit Draft / Open Invoices', description: 'Modify existing non-cancelled invoices.', category: 'Billing & Customers', module: 'Sales Invoices' },
  { key: 'bill_price_override', label: 'Override Product Price', description: 'Edit unit rate on an invoice line item.', category: 'Billing & Customers', module: 'Sales Invoices' },
  { key: 'bill_discount_apply', label: 'Apply Discounts', description: 'Apply line-item and invoice-level discounts.', category: 'Billing & Customers', module: 'Sales Invoices' },
  { key: 'bill_print', label: 'Print & Export Invoices', description: 'Print GST Tax Invoice / Non-GST Receipt.', category: 'Billing & Customers', module: 'Sales Invoices' },
  { key: 'bill_cancel', label: 'Cancel Invoices', description: 'Cancel an invoice and reverse stock movements.', category: 'Billing & Customers', module: 'Sales Invoices' },
  { key: 'bill_delete', label: 'Delete Cancelled Invoices', description: 'Remove a cancelled invoice from the lists. Its history and number are kept.', category: 'Billing & Customers', module: 'Sales Invoices' },
  { key: 'bill_payment_record', label: 'Record Customer Payments', description: 'Record collections against open sales bills.', category: 'Billing & Customers', module: 'Customers' },
  { key: 'customer_manage', label: 'Add & Edit Customers', description: 'Create and update customer records inline or in ledger.', category: 'Billing & Customers', module: 'Customers' },
  { key: 'customer_delete', label: 'Delete / Deactivate Customers', description: 'Delete a customer without records, or make one inactive.', category: 'Billing & Customers', module: 'Customers' },

  // 3. Inventory & Purchasing (workflow order)
  { key: 'product_manage', label: 'Add & Edit Products', description: 'Create and update product prices, GST, HSN & reorder levels.', category: 'Inventory & Purchasing', module: 'Products' },
  { key: 'product_toggle_active', label: 'Activate / Deactivate Products', description: 'Enable or archive products in catalog.', category: 'Inventory & Purchasing', module: 'Products' },
  { key: 'product_delete', label: 'Delete Products', description: 'Delete a product that was never used on a bill, quotation or challan.', category: 'Inventory & Purchasing', module: 'Products' },
  { key: 'supplier_manage', label: 'Manage Suppliers', description: 'Create, edit, and toggle supplier accounts.', category: 'Inventory & Purchasing', module: 'Purchasing' },
  { key: 'purchase_create', label: 'Create Purchase Bills', description: 'Save supplier purchase bills and increment stock.', category: 'Inventory & Purchasing', module: 'Purchasing' },
  { key: 'purchase_payment_record', label: 'Record Supplier Payments', description: 'Record payments against supplier purchase bills.', category: 'Inventory & Purchasing', module: 'Purchasing' },
  { key: 'purchase_cancel', label: 'Cancel Purchase Bills', description: 'Cancel purchase bills and reverse received stock.', category: 'Inventory & Purchasing', module: 'Purchasing' },
  { key: 'stock_adjust', label: 'Post Stock Adjustments', description: 'Perform manual stock additions, deductions, or opening stock.', category: 'Inventory & Purchasing', module: 'Stock' },

  // 4. Finance & Compliance (workflow order)
  { key: 'finance_dashboard_view', label: 'View Finance KPIs', description: 'View sales, purchases, receivables, and operating KPIs.', category: 'Finance & Compliance', module: 'Accounting' },
  { key: 'expense_manage', label: 'Manage Business Expenses', description: 'Add and edit operating business expenses.', category: 'Finance & Compliance', module: 'Accounting' },
  { key: 'expense_delete', label: 'Delete Business Expenses', description: 'Remove erroneous operating expense entries.', category: 'Finance & Compliance', module: 'Accounting' },
  { key: 'pl_view', label: 'View Profit & Loss', description: 'Access COGS, gross profit, and net profit calculations.', category: 'Finance & Compliance', module: 'Compliance' },
  { key: 'gst_reports_view', label: 'View GST Reports', description: 'Access CGST/SGST/IGST summaries and HSN breakups.', category: 'Finance & Compliance', module: 'Compliance' },
  { key: 'reports_export', label: 'Export & Print Reports', description: 'Download Excel/CSV/PDF reports across Finance.', category: 'Finance & Compliance', module: 'Reports' },

  // 5. Settings & Organization (workflow order)
  { key: 'settings_general_edit', label: 'Edit General Settings', description: 'Change numbering prefixes, tax defaults, and negative stock policy.', category: 'Settings & Organization', module: 'Settings' },
  { key: 'org_details_edit', label: 'Edit Organization Profile', description: 'Update company name, GSTIN, address, bank & terms.', category: 'Settings & Organization', module: 'Organization' },
  { key: 'user_manage', label: 'Manage Users', description: 'Create users, approve access, revoke or reset passwords.', category: 'Settings & Organization', module: 'Access Control' },
  { key: 'role_manage', label: 'Manage Roles & Permissions', description: 'Configure role permissions and custom role templates.', category: 'Settings & Organization', module: 'Access Control' },
  { key: 'audit_view', label: 'View Audit Logs', description: 'Inspect system-wide user audit history.', category: 'Settings & Organization', module: 'Access Control' },
  { key: 'backup_manage', label: 'Manage Data Backups', description: 'Configure backups, download archives, or upload to Google Drive.', category: 'Settings & Organization', module: 'System' },
  { key: 'ai_query_use', label: 'Use AI Query Assistant', description: 'Ask natural-language queries across authorized tables.', category: 'Settings & Organization', module: 'AI Assistant' },
];

export const allPermissionKeys: PermissionKey[] = permissionDefinitions.map((p) => p.key);

export interface UserCategoryDefinition {
  role: UserRole;
  title: string;
  subtitle: string;
  badgeText: string;
  summary: string;
  highlights: string[];
  accentBg: string;
  accentText: string;
  isCustom?: boolean;
  customId?: string;
}

export const administratorCategory: UserCategoryDefinition = {
  role: 'administrator',
  title: 'Administrator',
  subtitle: 'Full System Control',
  badgeText: 'Admin',
  summary: 'Full unrestricted access across Billing, Inventory, Finance, Backups, and Organization Settings.',
  highlights: ['All 4 ERP Sections', 'User & Role Control', 'GST, P&L & Backups'],
  accentBg: 'bg-clay/15',
  accentText: 'text-clay',
};

export const userCategories: UserCategoryDefinition[] = [
  {
    role: 'client_manager',
    title: 'Sales & Finance Manager',
    subtitle: 'Billing, Collections & Finance',
    badgeText: 'Manager',
    summary: 'Manages billing, price overrides, discounts, customers, purchases, and financial statements.',
    highlights: ['Billing & Overrides', 'All Bills & Cancel', 'Finance & GST Reports'],
    accentBg: 'bg-amber-50',
    accentText: 'text-amber-700',
  },
  {
    role: 'accountant',
    title: 'Accountant',
    subtitle: 'Accounts, GST & Reconciliation',
    badgeText: 'Accounts',
    summary: 'Handles sales/purchase ledgers, customer/supplier payments, expenses, P&L, and GST reports.',
    highlights: ['Billing & Payments', 'Expenses & P&L', 'GST & Reports'],
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-700',
  },
  {
    role: 'project_manager',
    title: 'Inventory & Operations Manager',
    subtitle: 'Products, Suppliers & Purchasing',
    badgeText: 'Inventory',
    summary: 'Controls product catalog, suppliers, purchase bills, stock adjustments, and billing.',
    highlights: ['Products & Suppliers', 'Purchase Bills', 'Stock Adjustments'],
    accentBg: 'bg-sky-50',
    accentText: 'text-sky-700',
  },
  {
    role: 'project_coordinator',
    title: 'Billing & Stock Executive',
    subtitle: 'Invoices, Collections & Stock',
    badgeText: 'Executive',
    summary: 'Creates bills, records collections, adds products/customers, and posts stock updates.',
    highlights: ['General Billing', 'Products & Stock', 'Customer Collections'],
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-700',
  },
  {
    role: 'supervisor',
    title: 'Billing Operator',
    subtitle: 'Front-Desk Counter Billing',
    badgeText: 'Counter',
    summary: 'Front-desk billing access for creating bills, viewing stock availability, and printing receipts.',
    highlights: ['Counter Billing', 'Print Receipts', 'Stock View'],
    accentBg: 'bg-violet-50',
    accentText: 'text-violet-700',
  },
];

const defaultRolePermissions: Record<UserRole, PermissionKey[]> = {
  owner: [...allPermissionKeys],
  administrator: [...allPermissionKeys],
  client_manager: [
    'tab_billing', 'tab_all_bills', 'tab_inventory', 'tab_products', 'tab_suppliers',
    'tab_purchase_bills', 'tab_stock', 'tab_finance', 'tab_profit_loss', 'tab_gst',
    'tab_analytics', 'tab_reports', 'bill_create', 'bill_edit', 'bill_cancel',
    'bill_price_override', 'bill_discount_apply', 'bill_print', 'bill_payment_record',
    'customer_manage', 'product_manage', 'supplier_manage', 'purchase_create',
    'purchase_payment_record', 'finance_dashboard_view', 'expense_manage', 'pl_view',
    'gst_reports_view', 'reports_export', 'ai_query_use',
  ],
  accountant: [
    'tab_billing', 'tab_all_bills', 'tab_inventory', 'tab_products', 'tab_suppliers',
    'tab_purchase_bills', 'tab_stock', 'tab_finance', 'tab_profit_loss', 'tab_gst',
    'tab_analytics', 'tab_reports', 'bill_create', 'bill_edit', 'bill_print',
    'bill_payment_record', 'customer_manage', 'supplier_manage', 'purchase_create',
    'purchase_payment_record', 'finance_dashboard_view', 'expense_manage', 'pl_view',
    'gst_reports_view', 'reports_export', 'ai_query_use',
  ],
  project_manager: [
    'tab_billing', 'tab_all_bills', 'tab_inventory', 'tab_products', 'tab_suppliers',
    'tab_purchase_bills', 'tab_stock', 'bill_create', 'bill_edit', 'bill_print',
    'bill_payment_record', 'customer_manage', 'product_manage', 'product_toggle_active',
    'supplier_manage', 'purchase_create', 'purchase_payment_record', 'stock_adjust',
    'ai_query_use',
  ],
  project_coordinator: [
    'tab_billing', 'tab_all_bills', 'tab_inventory', 'tab_products', 'tab_stock',
    'bill_create', 'bill_print', 'bill_payment_record', 'customer_manage',
    'product_manage', 'stock_adjust',
  ],
  supervisor: [
    'tab_billing', 'tab_all_bills', 'tab_inventory', 'tab_products', 'tab_stock',
    'bill_create', 'bill_print', 'customer_manage', 'stock_adjust',
  ],
};

export type RolePermissionsMap = Record<UserRole, PermissionKey[]>;
const ROLE_PERMISSIONS_STORAGE_KEY = 'cido_role_permissions_v2';
const CUSTOM_ROLES_STORAGE_KEY = 'cido_custom_roles_v2';

export const routeRequiredPermissions: Array<{ match: string; anyOf: PermissionKey[] }> = [
  { match: '/billing/all-bills', anyOf: ['tab_all_bills'] },
  { match: '/billing/quotations', anyOf: ['tab_billing', 'tab_all_bills'] },
  { match: '/billing/challans', anyOf: ['tab_billing', 'tab_all_bills'] },
  { match: '/billing/letter-pad', anyOf: ['tab_billing', 'tab_all_bills'] },
  { match: '/billing', anyOf: ['tab_billing'] },
  { match: '/inventory/products', anyOf: ['tab_products', 'tab_inventory'] },
  // The same permissions the server asks for before it shows customer balances.
  { match: '/inventory/customers', anyOf: ['tab_billing', 'tab_all_bills', 'customer_manage', 'finance_dashboard_view'] },
  { match: '/inventory/suppliers', anyOf: ['tab_suppliers', 'tab_inventory'] },
  { match: '/inventory/purchase-bills', anyOf: ['tab_purchase_bills', 'tab_inventory'] },
  { match: '/inventory/stock', anyOf: ['tab_stock', 'tab_inventory'] },
  { match: '/inventory', anyOf: ['tab_inventory'] },
  { match: '/finance/all-bills', anyOf: ['tab_all_bills', 'tab_finance'] },
  { match: '/finance/expenses', anyOf: ['tab_finance', 'expense_manage', 'finance_dashboard_view', 'pl_view'] },
  { match: '/finance/profit-loss', anyOf: ['tab_profit_loss', 'pl_view'] },
  { match: '/finance/gst', anyOf: ['tab_gst', 'gst_reports_view'] },
  { match: '/finance/analytics', anyOf: ['tab_analytics', 'tab_finance'] },
  { match: '/finance/reports', anyOf: ['tab_reports', 'reports_export'] },
  { match: '/finance', anyOf: ['tab_finance'] },
  { match: '/settings/organization/users', anyOf: ['tab_org_settings', 'user_manage'] },
  { match: '/settings/organization/roles', anyOf: ['tab_org_settings', 'role_manage'] },
  { match: '/settings/organization/audit', anyOf: ['tab_org_settings', 'audit_view'] },
  { match: '/settings/organization/details', anyOf: ['tab_org_settings', 'org_details_edit'] },
  { match: '/settings/organization', anyOf: ['tab_org_settings', 'user_manage', 'role_manage', 'audit_view', 'org_details_edit'] },
  { match: '/settings/backups', anyOf: ['tab_settings', 'backup_manage'] },
  { match: '/settings', anyOf: ['tab_settings'] },
  { match: '/ai-search', anyOf: ['ai_query_use'] },
];

export function normalizedRole(role?: UserRole | null): UserRole | null {
  if (!role) return null;
  return role === 'owner' ? 'administrator' : role;
}

export function isAdminRole(role?: UserRole | null) {
  const n = normalizedRole(role);
  return n === 'administrator' || role === 'owner';
}

export function canManageUsers(role?: UserRole | null) {
  return hasAnyPermission(role, ['user_manage', 'role_manage', 'audit_view', 'tab_org_settings']);
}

export function getCustomUserRoles(): UserCategoryDefinition[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_ROLES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function isBuiltInRole(role: string): boolean {
  return role === 'owner' || role === 'administrator' || userCategories.some((c) => c.role === role);
}

export async function saveCustomUserRole(
  newRole: UserCategoryDefinition,
  initialPermissions?: PermissionKey[],
): Promise<void> {
  if (typeof window === 'undefined') return;
  const current = getCustomUserRoles();
  const idx = current.findIndex((c) => c.role === newRole.role || (newRole.customId && c.customId === newRole.customId));
  if (idx >= 0) current[idx] = newRole;
  else current.push(newRole);
  window.localStorage.setItem(CUSTOM_ROLES_STORAGE_KEY, JSON.stringify(current));

  const allPerms = getAllRolePermissions();
  const nextPerms: RolePermissionsMap = initialPermissions
    ? { ...allPerms, [newRole.role]: Array.from(new Set(initialPermissions)) }
    : allPerms;
  if (initialPermissions) {
    window.localStorage.setItem(ROLE_PERMISSIONS_STORAGE_KEY, JSON.stringify(nextPerms));
  }
  window.dispatchEvent(new Event('cido_permissions_updated'));
  await api.updatePermissionsSettings({
    custom_user_roles: current,
    ...(initialPermissions ? { role_permissions: nextPerms } : {}),
  });
}

export async function deleteCustomUserRole(roleKey: string): Promise<void> {
  if (typeof window === 'undefined') return;
  const next = getCustomUserRoles().filter((c) => c.role !== roleKey && c.customId !== roleKey);
  window.localStorage.setItem(CUSTOM_ROLES_STORAGE_KEY, JSON.stringify(next));

  const allPerms = getAllRolePermissions();
  const nextPerms: RolePermissionsMap = { ...allPerms };
  delete nextPerms[roleKey];
  window.localStorage.setItem(ROLE_PERMISSIONS_STORAGE_KEY, JSON.stringify(nextPerms));

  window.dispatchEvent(new Event('cido_permissions_updated'));
  await api.updatePermissionsSettings({
    custom_user_roles: next,
    role_permissions: nextPerms,
  });
}

export function getAllUserCategories(): UserCategoryDefinition[] {
  return [...userCategories, ...getCustomUserRoles()];
}

export function accessCategoryFor(role?: UserRole | null): UserCategoryDefinition | null {
  const normalized = normalizedRole(role);
  if (!normalized) return null;
  if (normalized === 'administrator') return administratorCategory;
  return getAllUserCategories().find((item) => item.role === normalized) ?? null;
}

export function getAllRolePermissions(): RolePermissionsMap {
  if (typeof window === 'undefined') return { ...defaultRolePermissions };
  try {
    const raw = window.localStorage.getItem(ROLE_PERMISSIONS_STORAGE_KEY);
    if (!raw) return { ...defaultRolePermissions };
    const parsed = JSON.parse(raw) as Partial<RolePermissionsMap>;
    const merged: RolePermissionsMap = { ...defaultRolePermissions };
    for (const [key, value] of Object.entries(parsed)) {
      if (Array.isArray(value)) {
        merged[key] = value.filter((p): p is PermissionKey =>
          allPermissionKeys.includes(p as PermissionKey),
        );
      }
    }
    return merged;
  } catch {
    return { ...defaultRolePermissions };
  }
}

let inFlightSyncPromise: Promise<void> | null = null;
export async function fetchAndSyncPermissionsSettings(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (!localStorage.getItem('cido_token')) return;
  if (inFlightSyncPromise) return inFlightSyncPromise;
  inFlightSyncPromise = (async () => {
    try {
      const res = await api.getPermissionsSettings();
      let updated = false;
      if (res.role_permissions && Object.keys(res.role_permissions).length > 0) {
        window.localStorage.setItem(ROLE_PERMISSIONS_STORAGE_KEY, JSON.stringify(res.role_permissions));
        updated = true;
      }
      if (Array.isArray(res.custom_user_roles)) {
        window.localStorage.setItem(CUSTOM_ROLES_STORAGE_KEY, JSON.stringify(res.custom_user_roles));
        updated = true;
      }
      if (updated) {
        window.dispatchEvent(new Event('cido_permissions_updated'));
      }
    } catch {
      // Non-fatal if user lacks read or offline
    } finally {
      inFlightSyncPromise = null;
    }
  })();
  return inFlightSyncPromise;
}

export function getRolePermissions(role?: UserRole | null): PermissionKey[] {
  const normalized = normalizedRole(role);
  if (!normalized) return [];
  if (normalized === 'administrator') return allPermissionKeys;
  const all = getAllRolePermissions();
  return all[normalized] ?? defaultRolePermissions[normalized] ?? [];
}

export async function saveRolePermissions(role: UserRole, permissions: PermissionKey[]): Promise<void> {
  if (typeof window === 'undefined') return;
  const normalized = normalizedRole(role);
  if (!normalized || normalized === 'administrator') return;
  const all = getAllRolePermissions();
  const next = { ...all, [normalized]: Array.from(new Set(permissions)) };
  window.localStorage.setItem(ROLE_PERMISSIONS_STORAGE_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event('cido_permissions_updated'));
  await api.updatePermissionsSettings({ role_permissions: next });
}

export async function resetRolePermissions(role?: UserRole): Promise<void> {
  if (typeof window === 'undefined') return;
  if (!role) {
    window.localStorage.setItem(ROLE_PERMISSIONS_STORAGE_KEY, JSON.stringify(defaultRolePermissions));
    window.dispatchEvent(new Event('cido_permissions_updated'));
    await api.updatePermissionsSettings({ role_permissions: defaultRolePermissions });
    return;
  }
  const normalized = normalizedRole(role);
  if (!normalized || normalized === 'administrator') return;
  const all = getAllRolePermissions();
  const fallback = defaultRolePermissions[normalized] ?? [];
  const next = { ...all, [normalized]: [...fallback] };
  window.localStorage.setItem(ROLE_PERMISSIONS_STORAGE_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event('cido_permissions_updated'));
  await api.updatePermissionsSettings({ role_permissions: next });
}

export function hasPermission(role: UserRole | null | undefined, permission: PermissionKey): boolean {
  const normalized = normalizedRole(role);
  if (!normalized) return false;
  if (normalized === 'administrator') return true;
  return getRolePermissions(normalized).includes(permission);
}

export function hasAnyPermission(role: UserRole | null | undefined, permissions: PermissionKey[]): boolean {
  const normalized = normalizedRole(role);
  if (!normalized) return false;
  if (normalized === 'administrator') return true;
  const assigned = getRolePermissions(normalized);
  return permissions.some((p) => assigned.includes(p));
}

export function canAccessPath(role: UserRole | null | undefined, path: string): boolean {
  const normalized = normalizedRole(role);
  if (!normalized) return false;
  if (normalized === 'administrator') return true;
  if (path === '/notes') return true;
  const rule = routeRequiredPermissions.find((item) => path === item.match || path.startsWith(`${item.match}/`));
  if (!rule) return true;
  return hasAnyPermission(normalized, rule.anyOf);
}

export function roleDisplayName(role?: UserRole | null): string {
  if (!role) return 'Unassigned';
  if (role === 'owner') return 'Owner';
  const cat = accessCategoryFor(role);
  return cat ? cat.title : String(role);
}
