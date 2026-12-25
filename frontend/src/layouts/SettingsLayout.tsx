import clsx from 'clsx';
import {
  Building2,
  ClipboardList,
  DatabaseBackup,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sliders,
  Users,
} from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';

import { isSettingsItem, useRoleNavigation } from '../hooks/useRoleNavigation';

const TAB_ICONS: Record<string, typeof Settings> = {
  '/settings/general': Settings,
  '/settings/preferences': Sliders,
  '/settings/updates': RefreshCw,
  '/settings/backups': DatabaseBackup,
  '/settings/organization/details': Building2,
  '/settings/organization/users': Users,
  '/settings/organization/roles': ShieldCheck,
  '/settings/organization/audit': ClipboardList,
};

/** One settings screen: a tab for each settings page the user may open. */
export function SettingsLayout() {
  const tabs = useRoleNavigation().filter(isSettingsItem);

  return (
    <div className="min-w-0 space-y-5">
      <nav aria-label="Settings" className="flex flex-wrap gap-x-1 border-b border-line">
        {tabs.map((tab) => {
          const Icon = TAB_ICONS[tab.path] || Settings;
          return (
            <NavLink
              key={tab.path}
              to={tab.path}
              className={({ isActive }) =>
                clsx(
                  '-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors',
                  isActive ? 'border-clay text-clay' : 'border-transparent text-muted hover:text-graphite',
                )
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              {tab.label}
            </NavLink>
          );
        })}
      </nav>
      <Outlet />
    </div>
  );
}
