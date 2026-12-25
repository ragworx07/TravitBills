import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { canAccessPath, fetchAndSyncPermissionsSettings } from '../utils/access';

export interface NavItem {
  label: string;
  path: string;
  group: 'BILLING' | 'INVENTORY' | 'FINANCE' | 'SETTINGS' | 'ORGANIZATION' | 'TOOLS';
}

export const ALL_NAV_ITEMS: NavItem[] = [
  // Section 1: Billing
  { label: 'General Billing', path: '/billing', group: 'BILLING' },
  { label: 'Quotations', path: '/billing/quotations', group: 'BILLING' },
  { label: 'Delivery Challans', path: '/billing/challans', group: 'BILLING' },
  { label: 'Letter Pad', path: '/billing/letter-pad', group: 'BILLING' },
  { label: 'All Bills', path: '/billing/all-bills', group: 'BILLING' },

  // Section 2: Inventory Management
  { label: 'Inventory Overview', path: '/inventory', group: 'INVENTORY' },
  { label: 'Product Details', path: '/inventory/products', group: 'INVENTORY' },
  { label: 'Customers', path: '/inventory/customers', group: 'INVENTORY' },
  { label: 'Supplier Details', path: '/inventory/suppliers', group: 'INVENTORY' },
  { label: 'Purchase Bills', path: '/inventory/purchase-bills', group: 'INVENTORY' },
  { label: 'Stock Management', path: '/inventory/stock', group: 'INVENTORY' },

  // Section 3: Finance
  { label: 'Finance Dashboard', path: '/finance', group: 'FINANCE' },
  { label: 'All Bills', path: '/finance/all-bills', group: 'FINANCE' },
  { label: 'Expenses', path: '/finance/expenses', group: 'FINANCE' },
  { label: 'Profit & Loss', path: '/finance/profit-loss', group: 'FINANCE' },
  { label: 'GST Filing Details', path: '/finance/gst', group: 'FINANCE' },
  { label: 'Analytics', path: '/finance/analytics', group: 'FINANCE' },
  { label: 'Reports', path: '/finance/reports', group: 'FINANCE' },

  // Section 4: Settings
  { label: 'General Settings', path: '/settings/general', group: 'SETTINGS' },
  { label: 'Preferences', path: '/settings/preferences', group: 'SETTINGS' },
  { label: 'Updates', path: '/settings/updates', group: 'SETTINGS' },
  { label: 'Data Backup', path: '/settings/backups', group: 'SETTINGS' },

  // Organization pages, shown as further tabs in Settings
  { label: 'Users', path: '/settings/organization/users', group: 'ORGANIZATION' },
  { label: 'Roles & Permissions', path: '/settings/organization/roles', group: 'ORGANIZATION' },
  { label: 'Audit Logs', path: '/settings/organization/audit', group: 'ORGANIZATION' },
  { label: 'Organization Details', path: '/settings/organization/details', group: 'ORGANIZATION' },

  // Assistant & Notes
  { label: 'AI Query', path: '/ai-search', group: 'TOOLS' },
  { label: 'Notes & Reminders', path: '/notes', group: 'TOOLS' },
];

/** Settings and organization pages open from the gear icon and share one tabbed screen. */
export function isSettingsItem(item: NavItem) {
  return item.group === 'SETTINGS' || item.group === 'ORGANIZATION';
}

export function useRoleNavigation(): NavItem[] {
  const { user } = useAuth();
  const [, setRevision] = useState(0);

  useEffect(() => {
    void fetchAndSyncPermissionsSettings();
    function handleUpdate() {
      setRevision((prev) => prev + 1);
    }
    window.addEventListener('cido_permissions_updated', handleUpdate);
    return () => window.removeEventListener('cido_permissions_updated', handleUpdate);
  }, [user?.role]);

  return ALL_NAV_ITEMS.filter((item) => canAccessPath(user?.role, item.path));
}
