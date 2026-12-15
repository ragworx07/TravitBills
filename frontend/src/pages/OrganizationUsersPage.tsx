import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, RotateCcw, ShieldOff, Trash2, X } from 'lucide-react';
import { useState } from 'react';

import { SectionCard } from '../components/SectionCard';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import {
  assignUserRole,
  createUser,
  deleteUser,
  getPendingUsers,
  getUsers,
  resetUserPassword,
  restoreUserAccess,
  revokeUserAccess,
} from '../services/auth';
import type { User, UserRole } from '../types/api';
import { getAllUserCategories, hasPermission, roleDisplayName } from '../utils/access';
import { getApiErrorMessage } from '../utils/errors';

export function OrganizationUsersPage() {
  const { user: currentUser } = useAuth();
  const notify = useNotify();
  const queryClient = useQueryClient();

  const canManageUsers = hasPermission(currentUser?.role, 'user_manage');
  const canManageRoles = hasPermission(currentUser?.role, 'role_manage');

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    phone: '',
    role: 'client_manager' as UserRole,
  });

  const [resetUser, setResetUser] = useState<User | null>(null);
  const [newPassword, setNewPassword] = useState('');

  const { data: users = [], isLoading } = useQuery({
    queryKey: ['org-users'],
    queryFn: () => getUsers(),
  });

  const { data: pendingUsers = [] } = useQuery({
    queryKey: ['org-pending-users'],
    queryFn: getPendingUsers,
  });

  const roleOptions: Array<{ value: UserRole; label: string }> = [
    { value: 'administrator', label: 'Administrator' },
    ...getAllUserCategories().map((c) => ({ value: c.role, label: c.title })),
  ];

  const createMutation = useMutation({
    mutationFn: () =>
      createUser({
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        phone: form.phone.trim() || undefined,
        role: form.role,
      }),
    onSuccess: (created) => {
      notify.success(`User "${created.name}" created.`);
      setCreateOpen(false);
      setForm({ name: '', email: '', password: '', phone: '', role: 'client_manager' });
      void queryClient.invalidateQueries({ queryKey: ['org-users'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not create user')),
  });

  const assignRoleMutation = useMutation({
    mutationFn: ({ userId, role }: { userId: number; role: UserRole }) => assignUserRole(userId, role),
    onSuccess: (updated) => {
      notify.success(`Updated role for ${updated.name}.`);
      void queryClient.invalidateQueries({ queryKey: ['org-users'] });
      void queryClient.invalidateQueries({ queryKey: ['org-pending-users'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not assign role')),
  });

  const toggleAccessMutation = useMutation({
    mutationFn: ({ userId, active }: { userId: number; active: boolean }) =>
      active ? revokeUserAccess(userId) : restoreUserAccess(userId),
    onSuccess: (updated) => {
      notify.success(`${updated.name} access ${updated.is_active ? 'restored' : 'revoked'}.`);
      void queryClient.invalidateQueries({ queryKey: ['org-users'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not change user access')),
  });

  const resetPwdMutation = useMutation({
    mutationFn: () => resetUserPassword(resetUser!.id, newPassword),
    onSuccess: () => {
      notify.success(`Password reset for ${resetUser?.name}.`);
      setResetUser(null);
      setNewPassword('');
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not reset password')),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteUser(id, false),
    onSuccess: () => {
      notify.success('User login removed.');
      void queryClient.invalidateQueries({ queryKey: ['org-users'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not delete user')),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-clay">Settings / Organization / Users</p>
          <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">Users</h1>
          <p className="text-sm text-muted">
            Create user logins, assign operational roles, approve pending signups, reset passwords, or revoke access.
          </p>
        </div>
        {canManageUsers && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-clay px-4 py-2.5 text-sm font-bold text-white hover:bg-graphite"
          >
            <Plus className="h-4 w-4" />
            Add User
          </button>
        )}
      </div>

      {pendingUsers.length > 0 && canManageRoles && (
        <SectionCard title={`Pending Role Assignments (${pendingUsers.length})`}>
          <div className="space-y-2">
            {pendingUsers.map((pu) => (
              <div key={pu.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs">
                <div>
                  <p className="font-bold text-graphite">{pu.name}</p>
                  <p className="text-muted">{pu.email}</p>
                </div>
                <select
                  defaultValue=""
                  onChange={(e) => e.target.value && assignRoleMutation.mutate({ userId: pu.id, role: e.target.value as UserRole })}
                  className="rounded-xl border border-line bg-white px-3 py-1.5 text-xs font-bold"
                >
                  <option value="">Assign role to activate...</option>
                  {roleOptions.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      <SectionCard title={`Directory (${users.length} users)`}>
        {isLoading ? (
          <p className="py-8 text-center text-sm text-muted">Loading users...</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-sand/30 uppercase text-muted">
                  <th className="px-3 py-2 font-bold">Name</th>
                  <th className="px-3 py-2 font-bold">Email</th>
                  <th className="px-3 py-2 font-bold">Phone</th>
                  <th className="px-3 py-2 font-bold">Role</th>
                  <th className="px-3 py-2 font-bold">Status</th>
                  <th className="px-3 py-2 font-bold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {users.map((u) => {
                  const isSelf = u.id === currentUser?.id;
                  return (
                    <tr key={u.id} className="hover:bg-sand/20">
                      <td className="px-3 py-2.5 font-bold">{u.name}</td>
                      <td className="px-3 py-2.5 text-muted">{u.email}</td>
                      <td className="px-3 py-2.5 text-muted">{u.phone || '-'}</td>
                      <td className="px-3 py-2.5">
                        {canManageRoles && u.role !== 'owner' && !isSelf ? (
                          <select
                            value={u.role || ''}
                            onChange={(e) =>
                              assignRoleMutation.mutate({ userId: u.id, role: e.target.value as UserRole })
                            }
                            className="rounded-lg border border-line bg-white px-2 py-1 text-xs font-semibold"
                          >
                            {roleOptions.map((r) => (
                              <option key={r.value} value={r.value}>
                                {r.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="font-bold">{roleDisplayName(u.role)}</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                            u.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {u.is_active ? 'Active' : 'Revoked'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex justify-end gap-1">
                          {canManageUsers && (
                            <>
                              <button
                                type="button"
                                onClick={() => setResetUser(u)}
                                className="rounded-lg p-1.5 text-graphite hover:bg-sand/60"
                                title="Reset Password"
                              >
                                <KeyRound className="h-3.5 w-3.5" />
                              </button>
                              {!isSelf && u.role !== 'owner' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => toggleAccessMutation.mutate({ userId: u.id, active: u.is_active })}
                                    className="rounded-lg p-1.5 text-amber-700 hover:bg-amber-50"
                                    title={u.is_active ? 'Revoke Access' : 'Restore Access'}
                                  >
                                    {u.is_active ? <ShieldOff className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (window.confirm(`Delete login for ${u.name}?`)) {
                                        deleteMutation.mutate(u.id);
                                      }
                                    }}
                                    className="rounded-lg p-1.5 text-rose-700 hover:bg-rose-50"
                                    title="Delete User"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {/* Add User Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-line bg-white p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-graphite">Add User Login</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-muted">
                <X className="h-5 w-5" />
              </button>
            </div>
            <input
              type="text"
              placeholder="Full Name *"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full rounded-xl border border-line px-3 py-2 text-sm"
            />
            <input
              type="email"
              placeholder="Email Address *"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full rounded-xl border border-line px-3 py-2 text-sm"
            />
            <input
              type="text"
              placeholder="Phone"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full rounded-xl border border-line px-3 py-2 text-sm"
            />
            <input
              type="password"
              placeholder="Initial Password *"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="w-full rounded-xl border border-line px-3 py-2 text-sm"
            />
            <select
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}
              className="w-full rounded-xl border border-line px-3 py-2 text-sm"
            >
              {roleOptions.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCreateOpen(false)} className="rounded-xl border border-line px-4 py-2 text-xs font-bold">
                Cancel
              </button>
              <button
                type="button"
                disabled={createMutation.isPending || !form.name.trim() || !form.email.trim() || form.password.length < 6}
                onClick={() => createMutation.mutate()}
                className="rounded-xl bg-clay px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {createMutation.isPending ? 'Creating...' : 'Create User'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-line bg-white p-5 shadow-2xl space-y-3">
            <h3 className="text-lg font-bold text-graphite">Reset Password — {resetUser.name}</h3>
            <input
              type="password"
              placeholder="New password (min 6 chars)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full rounded-xl border border-line px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setResetUser(null)} className="rounded-xl border border-line px-4 py-2 text-xs font-bold">
                Cancel
              </button>
              <button
                type="button"
                disabled={resetPwdMutation.isPending || newPassword.length < 6}
                onClick={() => resetPwdMutation.mutate()}
                className="rounded-xl bg-clay px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                Save Password
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
