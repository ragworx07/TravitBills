import { RotateCcw, Save, ShieldCheck } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { SectionCard } from '../components/SectionCard';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import type { UserRole } from '../types/api';
import {
  fetchAndSyncPermissionsSettings,
  getAllRolePermissions,
  getAllUserCategories,
  hasPermission,
  permissionDefinitions,
  resetRolePermissions,
  saveRolePermissions,
  type PermissionCategory,
  type PermissionKey,
} from '../utils/access';

const CATEGORIES: PermissionCategory[] = [
  'Navigation Access',
  'Billing & Customers',
  'Inventory & Purchasing',
  'Finance & Compliance',
  'Settings & Organization',
];

export function OrganizationRolesPage() {
  const { user } = useAuth();
  const notify = useNotify();
  const canEdit = hasPermission(user?.role, 'role_manage');

  const roles = getAllUserCategories();
  const [selectedRole, setSelectedRole] = useState<UserRole>(roles[0]?.role || 'client_manager');
  const [rolePermsMap, setRolePermsMap] = useState(() => getAllRolePermissions());
  const [search, setSearch] = useState('');

  useEffect(() => {
    void fetchAndSyncPermissionsSettings().then(() => {
      setRolePermsMap(getAllRolePermissions());
    });
  }, []);

  const currentKeys = rolePermsMap[selectedRole] || [];

  const grouped = useMemo(() => {
    const q = search.trim().toLowerCase();
    return CATEGORIES.map((cat) => ({
      category: cat,
      items: permissionDefinitions.filter(
        (p) =>
          p.category === cat &&
          (!q || p.label.toLowerCase().includes(q) || p.description.toLowerCase().includes(q) || p.key.includes(q)),
      ),
    })).filter((g) => g.items.length > 0);
  }, [search]);

  function toggleKey(key: PermissionKey) {
    if (!canEdit) return;
    setRolePermsMap((prev) => {
      const existing = prev[selectedRole] || [];
      const next = existing.includes(key) ? existing.filter((k) => k !== key) : [...existing, key];
      return { ...prev, [selectedRole]: next };
    });
  }

  function selectAll() {
    if (!canEdit) return;
    setRolePermsMap((prev) => ({
      ...prev,
      [selectedRole]: permissionDefinitions.map((p) => p.key),
    }));
  }

  function clearAll() {
    if (!canEdit) return;
    setRolePermsMap((prev) => ({
      ...prev,
      [selectedRole]: [],
    }));
  }

  function handleSave() {
    saveRolePermissions(selectedRole, rolePermsMap[selectedRole] || []);
    notify.success(`Saved ${currentKeys.length} permissions for role.`);
  }

  function handleReset() {
    resetRolePermissions(selectedRole);
    setRolePermsMap(getAllRolePermissions());
    notify.success('Role permissions reset to defaults.');
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-clay">Settings / Organization / Roles</p>
          <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">Roles & Permissions</h1>
          <p className="text-sm text-muted">
            Configure the 43 granular ERP permissions enforced across API endpoints and frontend views. Owner and Administrator always hold full access.
          </p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2 text-xs font-bold text-graphite hover:bg-sand/40"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset Role
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-xl bg-clay px-4 py-2 text-xs font-bold text-white hover:bg-graphite"
            >
              <Save className="h-3.5 w-3.5" /> Save Permissions
            </button>
          </div>
        )}
      </div>

      {/* Role Picker */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {roles.map((r) => {
          const active = r.role === selectedRole;
          const count = (rolePermsMap[r.role] || []).length;
          return (
            <button
              key={r.role}
              type="button"
              onClick={() => setSelectedRole(r.role)}
              className={`rounded-2xl border p-3.5 text-left transition ${
                active ? 'border-clay bg-clay/10 ring-2 ring-clay/30' : 'border-line bg-white hover:border-clay/50'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${r.accentBg} ${r.accentText}`}>
                  {r.badgeText}
                </span>
                <span className="text-[11px] font-bold text-muted">{count}/{permissionDefinitions.length}</span>
              </div>
              <p className="mt-2 text-sm font-extrabold text-graphite">{r.title}</p>
              <p className="mt-0.5 text-[11px] text-muted">{r.subtitle}</p>
            </button>
          );
        })}
      </div>

      <SectionCard
        title={`Permissions for ${roles.find((r) => r.role === selectedRole)?.title ?? selectedRole} (${currentKeys.length}/${permissionDefinitions.length})`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter permissions..."
              className="rounded-xl border border-line bg-white px-3 py-1.5 text-xs"
            />
            {canEdit && (
              <>
                <button type="button" onClick={selectAll} className="rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-bold">
                  Enable All
                </button>
                <button type="button" onClick={clearAll} className="rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-bold text-rose-700">
                  Clear All
                </button>
              </>
            )}
          </div>
        }
      >
        <div className="space-y-6">
          {grouped.map((group) => (
            <div key={group.category}>
              <h3 className="mb-2.5 flex items-center gap-2 text-xs font-black uppercase tracking-wider text-clay">
                <ShieldCheck className="h-4 w-4" />
                {group.category}
              </h3>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {group.items.map((perm) => {
                  const checked = currentKeys.includes(perm.key);
                  return (
                    <label
                      key={perm.key}
                      className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs cursor-pointer transition ${
                        checked ? 'border-clay/50 bg-sand/20' : 'border-line bg-white'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={checked}
                        onChange={() => toggleKey(perm.key)}
                        className="mt-0.5"
                      />
                      <div>
                        <p className="font-bold text-graphite">{perm.label}</p>
                        <p className="text-[11px] text-muted">{perm.description}</p>
                        <p className="mt-0.5 font-mono text-[10px] text-slate-400">{perm.key}</p>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </SectionCard>
    </div>
  );
}
