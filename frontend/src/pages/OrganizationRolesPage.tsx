import { Plus, RotateCcw, Save, Search, ShieldCheck, Trash2, X } from 'lucide-react';
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';

import { SectionCard } from '../components/SectionCard';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import type { UserRole } from '../types/api';
import {
  deleteCustomUserRole,
  fetchAndSyncPermissionsSettings,
  getAllRolePermissions,
  getAllUserCategories,
  hasPermission,
  isBuiltInRole,
  permissionDefinitions,
  resetRolePermissions,
  saveCustomUserRole,
  saveRolePermissions,
  type PermissionCategory,
  type PermissionKey,
  type UserCategoryDefinition,
} from '../utils/access';
import { getApiErrorMessage } from '../utils/errors';

const CATEGORIES: PermissionCategory[] = [
  'Navigation Access',
  'Billing & Customers',
  'Inventory & Purchasing',
  'Finance & Compliance',
  'Settings & Organization',
];

function useDialogLightDismiss(dialogRef: React.RefObject<HTMLDialogElement | null>, onClose: () => void) {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if ('closedBy' in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    let pressedOutside = false;
    const handlePointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        onClose();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, [dialogRef, onClose]);
}

function slugifyRoleKey(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 44);
}

export function OrganizationRolesPage() {
  const { user } = useAuth();
  const notify = useNotify();
  const canEdit = hasPermission(user?.role, 'role_manage');

  const [roles, setRoles] = useState<UserCategoryDefinition[]>(() => getAllUserCategories());
  const [selectedRole, setSelectedRole] = useState<UserRole>(() => getAllUserCategories()[0]?.role || 'client_manager');
  const [rolePermsMap, setRolePermsMap] = useState(() => getAllRolePermissions());
  const [savedRolePermsMap, setSavedRolePermsMap] = useState(() => getAllRolePermissions());
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<'all' | PermissionCategory>('all');
  const [saving, setSaving] = useState(false);

  // Add Role modal state
  const addDialogRef = useRef<HTMLDialogElement | null>(null);
  const addTitleId = useId();
  const [addOpen, setAddOpen] = useState(false);
  const [newRoleTitle, setNewRoleTitle] = useState('');
  const [newRoleBadge, setNewRoleBadge] = useState('');
  const [newRoleSubtitle, setNewRoleSubtitle] = useState('');
  const [cloneFromRole, setCloneFromRole] = useState<string>('supervisor');
  const [creatingRole, setCreatingRole] = useState(false);

  // Delete Custom Role confirm modal state
  const deleteDialogRef = useRef<HTMLDialogElement | null>(null);
  const deleteTitleId = useId();
  const [roleToDelete, setRoleToDelete] = useState<UserCategoryDefinition | null>(null);
  const [deletingRole, setDeletingRole] = useState(false);

  useEffect(() => {
    void fetchAndSyncPermissionsSettings().then(() => {
      const latestRoles = getAllUserCategories();
      const latestPerms = getAllRolePermissions();
      setRoles(latestRoles);
      setRolePermsMap(latestPerms);
      setSavedRolePermsMap(latestPerms);
    });
  }, []);

  useEffect(() => {
    const dialog = addDialogRef.current;
    if (!dialog) return;
    if (addOpen && !dialog.open) {
      dialog.showModal();
    } else if (!addOpen && dialog.open) {
      dialog.close();
    }
  }, [addOpen]);

  useEffect(() => {
    const dialog = deleteDialogRef.current;
    if (!dialog) return;
    if (roleToDelete && !dialog.open) {
      dialog.showModal();
    } else if (!roleToDelete && dialog.open) {
      dialog.close();
    }
  }, [roleToDelete]);

  useDialogLightDismiss(addDialogRef, () => setAddOpen(false));
  useDialogLightDismiss(deleteDialogRef, () => setRoleToDelete(null));

  const selectedRoleDef = useMemo(
    () => roles.find((r) => r.role === selectedRole) ?? roles[0],
    [roles, selectedRole],
  );

  const currentKeys = useMemo(() => rolePermsMap[selectedRole] || [], [rolePermsMap, selectedRole]);
  const savedKeys = useMemo(() => savedRolePermsMap[selectedRole] || [], [savedRolePermsMap, selectedRole]);

  const hasUnsavedChanges = useMemo(() => {
    if (currentKeys.length !== savedKeys.length) return true;
    const savedSet = new Set(savedKeys);
    return currentKeys.some((k) => !savedSet.has(k));
  }, [currentKeys, savedKeys]);

  const categoryCounts = useMemo(() => {
    const currentSet = new Set(currentKeys);
    const map: Record<PermissionCategory, { enabled: number; total: number }> = {
      'Navigation Access': { enabled: 0, total: 0 },
      'Billing & Customers': { enabled: 0, total: 0 },
      'Inventory & Purchasing': { enabled: 0, total: 0 },
      'Finance & Compliance': { enabled: 0, total: 0 },
      'Settings & Organization': { enabled: 0, total: 0 },
    };
    for (const perm of permissionDefinitions) {
      map[perm.category].total += 1;
      if (currentSet.has(perm.key)) {
        map[perm.category].enabled += 1;
      }
    }
    return map;
  }, [currentKeys]);

  const grouped = useMemo(() => {
    const q = search.trim().toLowerCase();
    const visibleCategories = activeCategory === 'all' ? CATEGORIES : [activeCategory];
    return visibleCategories
      .map((cat) => ({
        category: cat,
        items: permissionDefinitions.filter(
          (p) =>
            p.category === cat &&
            (!q ||
              p.label.toLowerCase().includes(q) ||
              p.description.toLowerCase().includes(q) ||
              p.key.toLowerCase().includes(q)),
        ),
      }))
      .filter((g) => g.items.length > 0);
  }, [activeCategory, search]);

  function toggleKey(key: PermissionKey) {
    if (!canEdit) return;
    setRolePermsMap((prev) => {
      const existing = prev[selectedRole] || [];
      const next = existing.includes(key) ? existing.filter((k) => k !== key) : [...existing, key];
      return { ...prev, [selectedRole]: next };
    });
  }

  function setCategorySelection(category: PermissionCategory, enable: boolean) {
    if (!canEdit) return;
    const catKeys = permissionDefinitions.filter((p) => p.category === category).map((p) => p.key);
    setRolePermsMap((prev) => {
      const existing = new Set(prev[selectedRole] || []);
      for (const k of catKeys) {
        if (enable) existing.add(k);
        else existing.delete(k);
      }
      return { ...prev, [selectedRole]: Array.from(existing) };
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

  async function handleSave() {
    if (!canEdit) return;
    setSaving(true);
    try {
      const nextPerms = rolePermsMap[selectedRole] || [];
      await saveRolePermissions(selectedRole, nextPerms);
      setSavedRolePermsMap((prev) => ({ ...prev, [selectedRole]: [...nextPerms] }));
      notify.success(`Saved ${nextPerms.length} permissions for ${selectedRoleDef?.title ?? selectedRole}.`);
    } catch (err) {
      notify.error(getApiErrorMessage(err, 'Failed to save role permissions'));
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    if (!canEdit) return;
    setSaving(true);
    try {
      await resetRolePermissions(selectedRole);
      const updated = getAllRolePermissions();
      setRolePermsMap(updated);
      setSavedRolePermsMap(updated);
      notify.success('Role permissions reset to defaults.');
    } catch (err) {
      notify.error(getApiErrorMessage(err, 'Failed to reset role permissions'));
    } finally {
      setSaving(false);
    }
  }

  function openAddModal() {
    setNewRoleTitle('');
    setNewRoleBadge('');
    setNewRoleSubtitle('');
    setCloneFromRole('supervisor');
    setAddOpen(true);
  }

  async function handleCreateRole(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canEdit) return;
    const title = newRoleTitle.trim();
    const roleSlug = slugifyRoleKey(title);
    if (!title || !roleSlug) {
      notify.error('Please enter a valid role title.');
      return;
    }
    if (roles.some((r) => r.role === roleSlug) || roleSlug === 'owner' || roleSlug === 'administrator') {
      notify.error(`A role with key "${roleSlug}" already exists.`);
      return;
    }

    const badgeText = (newRoleBadge.trim() || title.split(/\s+/)[0] || 'Custom').slice(0, 14);
    const subtitle = newRoleSubtitle.trim() || 'Custom organization role';
    const initialPermissions: PermissionKey[] =
      cloneFromRole === 'empty' ? [] : [...(rolePermsMap[cloneFromRole] || [])];

    const newRoleDef: UserCategoryDefinition = {
      role: roleSlug,
      title,
      subtitle,
      badgeText,
      summary: subtitle,
      highlights: ['Custom Role'],
      accentBg: 'bg-indigo-50',
      accentText: 'text-indigo-700',
      isCustom: true,
      customId: roleSlug,
    };

    setCreatingRole(true);
    try {
      await saveCustomUserRole(newRoleDef, initialPermissions);
      const latestRoles = getAllUserCategories();
      const latestPerms = getAllRolePermissions();
      setRoles(latestRoles);
      setRolePermsMap(latestPerms);
      setSavedRolePermsMap(latestPerms);
      setSelectedRole(roleSlug);
      setAddOpen(false);
      notify.success(`Created custom role "${title}".`);
    } catch (err) {
      notify.error(getApiErrorMessage(err, 'Failed to create custom role'));
    } finally {
      setCreatingRole(false);
    }
  }

  async function handleConfirmDeleteRole() {
    if (!canEdit || !roleToDelete) return;
    setDeletingRole(true);
    try {
      const deletedTitle = roleToDelete.title;
      const deletedKey = roleToDelete.role;
      await deleteCustomUserRole(deletedKey);
      const latestRoles = getAllUserCategories();
      const latestPerms = getAllRolePermissions();
      setRoles(latestRoles);
      setRolePermsMap(latestPerms);
      setSavedRolePermsMap(latestPerms);
      if (selectedRole === deletedKey) {
        setSelectedRole(latestRoles[0]?.role || 'client_manager');
      }
      setRoleToDelete(null);
      notify.success(`Deleted custom role "${deletedTitle}".`);
    } catch (err) {
      notify.error(getApiErrorMessage(err, 'Failed to delete custom role'));
    } finally {
      setDeletingRole(false);
    }
  }

  const generatedSlug = slugifyRoleKey(newRoleTitle);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-widest text-clay">Settings / Organization / Roles</p>
          <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">Roles & Permissions</h1>
          <p className="mt-1 text-sm text-muted">
            Configure the {permissionDefinitions.length} granular ERP permissions enforced across API endpoints and frontend views. Owner and Administrator always hold full access.
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-clay/30 bg-clay/10 px-3.5 text-xs font-bold text-clay transition hover:bg-clay/15"
            >
              <Plus className="h-3.5 w-3.5" /> Add Role
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleReset()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 text-xs font-bold text-graphite transition hover:bg-sand/40 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset Role
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-clay px-4 text-xs font-bold text-white shadow-sm transition hover:bg-graphite disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : hasUnsavedChanges ? 'Save Permissions *' : 'Save Permissions'}
            </button>
          </div>
        )}
      </div>

      {/* Role Picker Grid */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {roles.map((r) => {
          const active = r.role === selectedRole;
          const count = (rolePermsMap[r.role] || []).length;
          const pct = Math.round((count / permissionDefinitions.length) * 100);
          const custom = Boolean(r.isCustom || !isBuiltInRole(r.role));
          return (
            <div
              key={r.role}
              className={`group relative flex flex-col justify-between rounded-2xl border p-4 transition ${
                active
                  ? 'border-clay bg-clay/5 ring-2 ring-clay/25 shadow-sm'
                  : 'border-line bg-white hover:border-clay/40 hover:shadow-xs'
              }`}
            >
              <button
                type="button"
                onClick={() => setSelectedRole(r.role)}
                className="flex flex-1 flex-col text-left focus:outline-none"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-bold ${r.accentBg} ${r.accentText}`}>
                    {r.badgeText}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-bold tabular-nums text-muted">
                      {count}/{permissionDefinitions.length}
                    </span>
                    {custom && canEdit && <span className="w-5" aria-hidden="true" />}
                  </div>
                </div>

                <p className="mt-2.5 text-sm font-extrabold leading-snug text-graphite">{r.title}</p>
                <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-muted">{r.subtitle}</p>
              </button>

              {custom && canEdit && (
                <button
                  type="button"
                  title={`Delete ${r.title}`}
                  aria-label={`Delete custom role ${r.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setRoleToDelete(r);
                  }}
                  className="absolute right-3 top-3.5 rounded-lg p-1 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}

              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${active ? 'bg-clay' : 'bg-slate-300'}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Permissions Matrix Card */}
      <SectionCard
        title={`Permissions for ${selectedRoleDef?.title ?? selectedRole}`}
        description={
          hasUnsavedChanges
            ? `${currentKeys.length} of ${permissionDefinitions.length} enabled — Unsaved changes`
            : `${currentKeys.length} of ${permissionDefinitions.length} permissions enabled`
        }
        action={
          <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
            <div className="relative min-w-[200px] flex-1 sm:w-60 sm:flex-initial">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter permissions..."
                className="h-9 w-full rounded-xl border border-line bg-white pl-8 pr-8 text-xs font-medium text-graphite placeholder:text-slate-400"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Clear permission filter"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-graphite"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {canEdit && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={selectAll}
                  className="inline-flex h-9 items-center rounded-xl border border-line bg-white px-3 text-xs font-bold text-graphite transition hover:bg-slate-50"
                >
                  Enable All
                </button>
                <button
                  type="button"
                  onClick={clearAll}
                  className="inline-flex h-9 items-center rounded-xl border border-rose-200 bg-rose-50/50 px-3 text-xs font-bold text-rose-700 transition hover:bg-rose-50"
                >
                  Clear All
                </button>
              </div>
            )}
          </div>
        }
      >
        {/* Category Filter Bar */}
        <div className="mb-6 flex flex-wrap items-center gap-1.5 border-b border-line pb-4">
          <button
            type="button"
            onClick={() => setActiveCategory('all')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              activeCategory === 'all'
                ? 'bg-graphite text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
            }`}
          >
            <span>All Categories</span>
            <span className="opacity-75 tabular-nums">
              {currentKeys.length}/{permissionDefinitions.length}
            </span>
          </button>

          {CATEGORIES.map((cat) => {
            const counts = categoryCounts[cat];
            const isSelected = activeCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  isSelected
                    ? 'bg-clay text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                <span>{cat}</span>
                <span className="opacity-75 tabular-nums">
                  {counts.enabled}/{counts.total}
                </span>
              </button>
            );
          })}
        </div>

        {/* Grouped Permissions (Formal Ordered Table) */}
        {grouped.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line bg-slate-50/60 py-10 text-center">
            <p className="text-sm font-semibold text-graphite">No permissions match "{search}"</p>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setActiveCategory('all');
              }}
              className="mt-2 text-xs font-bold text-clay hover:underline"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            {grouped.map((group, groupIdx) => {
              const catStats = categoryCounts[group.category];
              const allCatEnabled = catStats.enabled === catStats.total;
              return (
                <section
                  key={group.category}
                  className="overflow-hidden rounded-xl border border-line bg-white"
                >
                  {/* Formal Section Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-slate-50/90 px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-clay/10 text-[11px] font-bold tabular-nums text-clay">
                        {groupIdx + 1}
                      </span>
                      <ShieldCheck className="h-4 w-4 shrink-0 text-clay" />
                      <h3 className="text-xs font-black uppercase tracking-wider text-graphite">
                        {group.category}
                      </h3>
                      <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-slate-600 ring-1 ring-line">
                        {catStats.enabled} / {catStats.total}
                      </span>
                    </div>

                    {canEdit && (
                      <div className="flex items-center gap-3 text-[11px] font-bold">
                        {!allCatEnabled && (
                          <button
                            type="button"
                            onClick={() => setCategorySelection(group.category, true)}
                            className="text-clay hover:underline"
                          >
                            Select all
                          </button>
                        )}
                        {catStats.enabled > 0 && (
                          <button
                            type="button"
                            onClick={() => setCategorySelection(group.category, false)}
                            className="text-slate-500 hover:text-rose-600 hover:underline"
                          >
                            Clear section
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Table Column Header (Desktop) */}
                  <div className="hidden border-b border-line bg-slate-50/40 px-4 py-2 text-[10.5px] font-bold uppercase tracking-wider text-slate-500 md:grid md:grid-cols-[2.25rem_7.5rem_minmax(170px,1.15fr)_minmax(200px,2fr)_11.5rem_5.5rem] md:items-center md:gap-3">
                    <span className="sr-only">Allow</span>
                    <span>Module</span>
                    <span>Permission</span>
                    <span>Description</span>
                    <span>Key</span>
                    <span className="text-right">Access</span>
                  </div>

                  {/* Ordered Permission Rows */}
                  <div className="divide-y divide-line">
                    {group.items.map((perm, itemIdx) => {
                      const checked = currentKeys.includes(perm.key);
                      const prevModule = itemIdx > 0 ? group.items[itemIdx - 1].module : null;
                      const showModuleLabel = prevModule !== perm.module;
                      return (
                        <label
                          key={perm.key}
                          className={`grid cursor-pointer grid-cols-[1.5rem_1fr] items-start gap-x-3 gap-y-1.5 px-4 py-3 text-xs transition md:grid-cols-[2.25rem_7.5rem_minmax(170px,1.15fr)_minmax(200px,2fr)_11.5rem_5.5rem] md:items-center ${
                            checked ? 'bg-clay/[0.025] hover:bg-clay/[0.05]' : 'bg-white hover:bg-slate-50/80'
                          } ${!canEdit ? 'cursor-default opacity-80' : ''}`}
                        >
                          <div className="flex items-center pt-0.5 md:justify-center md:pt-0">
                            <input
                              type="checkbox"
                              disabled={!canEdit}
                              checked={checked}
                              onChange={() => toggleKey(perm.key)}
                              className="h-4 w-4 cursor-pointer rounded accent-clay"
                            />
                          </div>

                          <div className="hidden md:block">
                            {showModuleLabel ? (
                              <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-[10.5px] font-bold text-slate-600">
                                {perm.module}
                              </span>
                            ) : (
                              <span className="pl-2 text-[10.5px] text-slate-300">—</span>
                            )}
                          </div>

                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-graphite">{perm.label}</span>
                              <span className="inline-flex rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 md:hidden">
                                {perm.module}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted md:hidden">
                              {perm.description}
                            </p>
                          </div>

                          <p className="hidden min-w-0 text-[12px] leading-relaxed text-muted md:block">
                            {perm.description}
                          </p>

                          <div className="col-start-2 flex items-center justify-between gap-2 pt-1 md:col-start-auto md:block md:pt-0">
                            <code className="inline-block truncate rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-500">
                              {perm.key}
                            </code>
                            <span
                              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold md:hidden ${
                                checked ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                              }`}
                            >
                              {checked ? 'Allowed' : 'Restricted'}
                            </span>
                          </div>

                          <div className="hidden text-right md:block">
                            <span
                              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[10.5px] font-bold ${
                                checked
                                  ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/70'
                                  : 'bg-slate-100 text-slate-500'
                              }`}
                            >
                              {checked ? 'Allowed' : 'Restricted'}
                            </span>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </SectionCard>

      {/* Native <dialog>: Add Custom Role */}
      <dialog
        ref={addDialogRef}
        aria-labelledby={addTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={(e) => {
          e.preventDefault();
          setAddOpen(false);
        }}
        className="w-full max-w-lg rounded-2xl border border-line bg-white p-0 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <div>
            <h1 id={addTitleId} className="font-display text-lg font-bold text-graphite">
              Add Custom Role
            </h1>
            <p className="text-xs text-muted">Create a reusable role template and assign its permissions.</p>
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={() => setAddOpen(false)}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-graphite"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleCreateRole(e)} className="space-y-4 p-6">
          <div>
            <label htmlFor="new-role-title" className="mb-1.5 block text-xs font-bold text-graphite">
              Role Name <span className="text-rose-600">*</span>
            </label>
            <input
              id="new-role-title"
              type="text"
              required
              autoFocus
              value={newRoleTitle}
              onChange={(e) => setNewRoleTitle(e.target.value)}
              placeholder="e.g. Store Cashier, Regional Auditor"
            />
            {generatedSlug && (
              <p className="mt-1 text-[11px] text-muted">
                Role key: <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">{generatedSlug}</code>
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="new-role-badge" className="mb-1.5 block text-xs font-bold text-graphite">
                Badge Label
              </label>
              <input
                id="new-role-badge"
                type="text"
                maxLength={14}
                value={newRoleBadge}
                onChange={(e) => setNewRoleBadge(e.target.value)}
                placeholder="e.g. Cashier"
              />
            </div>

            <div>
              <label htmlFor="new-role-template" className="mb-1.5 block text-xs font-bold text-graphite">
                Start With Permissions From
              </label>
              <select
                id="new-role-template"
                value={cloneFromRole}
                onChange={(e) => setCloneFromRole(e.target.value)}
              >
                <option value="empty">Empty (0/{permissionDefinitions.length})</option>
                {roles.map((r) => (
                  <option key={r.role} value={r.role}>
                    {r.title} ({(rolePermsMap[r.role] || []).length}/{permissionDefinitions.length})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="new-role-subtitle" className="mb-1.5 block text-xs font-bold text-graphite">
              Description / Scope
            </label>
            <input
              id="new-role-subtitle"
              type="text"
              value={newRoleSubtitle}
              onChange={(e) => setNewRoleSubtitle(e.target.value)}
              placeholder="e.g. Front-counter POS billing and invoice printing"
            />
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="h-9 rounded-xl border border-line bg-white px-4 text-xs font-bold text-graphite transition hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creatingRole}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-clay px-4 text-xs font-bold text-white transition hover:bg-graphite disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              {creatingRole ? 'Creating...' : 'Create Role'}
            </button>
          </div>
        </form>
      </dialog>

      {/* Native <dialog>: Delete Custom Role Confirmation */}
      <dialog
        ref={deleteDialogRef}
        aria-labelledby={deleteTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={(e) => {
          e.preventDefault();
          setRoleToDelete(null);
        }}
        className="w-full max-w-md rounded-2xl border border-line bg-white p-6 shadow-2xl"
      >
        <h1 id={deleteTitleId} className="font-display text-lg font-bold text-graphite">
          Delete Custom Role?
        </h1>
        <p className="mt-2 text-sm text-muted">
          Delete <strong className="text-graphite">{roleToDelete?.title}</strong>? Any user currently assigned this role should be reassigned to another role in Users settings.
        </p>
        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            autoFocus
            onClick={() => setRoleToDelete(null)}
            className="h-9 rounded-xl border border-line bg-white px-4 text-xs font-bold text-graphite transition hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deletingRole}
            onClick={() => void handleConfirmDeleteRole()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {deletingRole ? 'Deleting...' : 'Delete Role'}
          </button>
        </div>
      </dialog>
    </div>
  );
}
