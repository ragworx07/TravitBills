import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit2, Plus, Power, Printer, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';

import { SectionCard } from '../components/SectionCard';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { api } from '../services/api';
import type { Supplier } from '../types/api';
import { hasPermission } from '../utils/access';
import { getApiErrorMessage } from '../utils/errors';
import { printReportDocument } from '../utils/printTable';

function money(val: number | undefined | null) {
  return `₹${Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

const emptySupplier = {
  name: '',
  company_name: '',
  phone: '',
  email: '',
  address: '',
  city: '',
  state: '',
  state_code: '',
  pincode: '',
  gst_number: '',
  pan_number: '',
  payment_terms: 'Net 30',
  credit_days: '30',
  opening_balance: '0',
  notes: '',
  active: true,
};

export function SuppliersPage() {
  const { user } = useAuth();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const canManage = hasPermission(user?.role, 'supplier_manage');

  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [form, setForm] = useState(emptySupplier);

  const { data: ledger = [], isLoading } = useQuery({
    queryKey: ['suppliers-ledger'],
    queryFn: api.getSupplierLedgerSummary,
  });

  const { data: rawSuppliers = [] } = useQuery({
    queryKey: ['suppliers-list'],
    queryFn: () => api.getSuppliers(),
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return ledger;
    return ledger.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.company_name || '').toLowerCase().includes(q) ||
        (s.phone || '').toLowerCase().includes(q) ||
        (s.gst_number || '').toLowerCase().includes(q),
    );
  }, [ledger, search]);

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload: Partial<Supplier> = {
        name: form.name.trim(),
        company_name: form.company_name.trim() || undefined,
        phone: form.phone.trim() || undefined,
        email: form.email.trim() || undefined,
        address: form.address.trim() || undefined,
        city: form.city.trim() || undefined,
        state: form.state.trim() || undefined,
        state_code: form.state_code.trim() || undefined,
        pincode: form.pincode.trim() || undefined,
        gst_number: form.gst_number.trim().toUpperCase() || undefined,
        pan_number: form.pan_number.trim().toUpperCase() || undefined,
        payment_terms: form.payment_terms.trim() || undefined,
        credit_days: Number(form.credit_days || 0),
        opening_balance: Number(form.opening_balance || 0),
        notes: form.notes.trim() || undefined,
        active: form.active,
      };
      return editing ? api.updateSupplier(editing.id, payload) : api.createSupplier(payload);
    },
    onSuccess: (saved) => {
      notify.success(`${editing ? 'Updated' : 'Created'} supplier "${saved.name}".`);
      setModalOpen(false);
      setEditing(null);
      setForm(emptySupplier);
      void queryClient.invalidateQueries({ queryKey: ['suppliers-ledger'] });
      void queryClient.invalidateQueries({ queryKey: ['suppliers-list'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not save supplier')),
  });

  const toggleMutation = useMutation({
    mutationFn: (id: number) => api.toggleSupplierActive(id),
    onSuccess: (updated) => {
      notify.success(`Supplier "${updated.name}" is now ${updated.active ? 'active' : 'inactive'}.`);
      void queryClient.invalidateQueries({ queryKey: ['suppliers-ledger'] });
      void queryClient.invalidateQueries({ queryKey: ['suppliers-list'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not toggle supplier status')),
  });

  function openEditById(id: number) {
    const found = rawSuppliers.find((s) => s.id === id);
    if (!found) return;
    setEditing(found);
    setForm({
      name: found.name,
      company_name: found.company_name || '',
      phone: found.phone || '',
      email: found.email || '',
      address: found.address || '',
      city: found.city || '',
      state: found.state || '',
      state_code: found.state_code || '',
      pincode: found.pincode || '',
      gst_number: found.gst_number || '',
      pan_number: found.pan_number || '',
      payment_terms: found.payment_terms || '',
      credit_days: String(found.credit_days ?? 0),
      opening_balance: String(found.opening_balance ?? 0),
      notes: found.notes || '',
      active: found.active,
    });
    setModalOpen(true);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-clay">Inventory Management / Suppliers</p>
          <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">Supplier Details</h1>
          <p className="text-sm text-muted">
            Manage supplier profiles, GSTINs, payment terms, and live purchase payables.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setForm(emptySupplier);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-clay px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-graphite transition"
          >
            <Plus className="h-4 w-4" />
            Add Supplier
          </button>
        )}
      </div>

      <SectionCard
        title={`Suppliers (${filtered.length})`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-muted" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search supplier, phone, GSTIN..."
                className="rounded-xl border border-line bg-white py-1.5 pl-8 pr-3 text-xs"
              />
            </div>
            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={() =>
                void printReportDocument({
                  title: 'Supplier Directory',
                  subtitle: `${filtered.length} supplier(s)`,
                  sections: [
                    {
                      headers: ['Supplier', 'Contact', 'GSTIN', 'State', 'Terms', 'Purchased', 'Paid', 'Payable', 'Status'],
                      alignRightCols: [5, 6, 7],
                      rows: filtered.map((s) => [
                        s.name,
                        s.phone || s.email || '-',
                        s.gst_number || '-',
                        s.state || '-',
                        s.payment_terms || `${s.credit_days} days`,
                        money(s.total_purchased),
                        money(s.total_paid),
                        money(s.outstanding_payable),
                        s.active ? 'ACTIVE' : 'INACTIVE',
                      ]),
                    },
                  ],
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-2.5 py-1.5 text-xs font-bold text-graphite hover:bg-sand/40 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" /> Print
            </button>
          </div>
        }
      >
        {isLoading ? (
          <p className="py-10 text-center text-sm text-muted">Loading suppliers...</p>
        ) : filtered.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">No suppliers recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-sand/30 uppercase tracking-wider text-muted">
                  <th className="px-3 py-2.5 font-bold">Supplier</th>
                  <th className="px-3 py-2.5 font-bold">Contact</th>
                  <th className="px-3 py-2.5 font-bold">GSTIN / State</th>
                  <th className="px-3 py-2.5 font-bold">Terms</th>
                  <th className="px-3 py-2.5 font-bold text-right">Purchased</th>
                  <th className="px-3 py-2.5 font-bold text-right">Paid</th>
                  <th className="px-3 py-2.5 font-bold text-right">Payable</th>
                  <th className="px-3 py-2.5 font-bold">Status</th>
                  <th className="px-3 py-2.5 font-bold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {filtered.map((s) => (
                  <tr key={s.id} className="hover:bg-sand/20">
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-graphite">{s.name}</div>
                      {s.company_name && <div className="text-[11px] text-muted">{s.company_name}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-muted">
                      <div>{s.phone || '-'}</div>
                      {s.email && <div className="text-[11px]">{s.email}</div>}
                    </td>
                    <td className="px-3 py-2.5">
                      <div>{s.gst_number || '-'}</div>
                      <div className="text-[11px] text-muted">{s.state || '-'}</div>
                    </td>
                    <td className="px-3 py-2.5">{s.payment_terms || `${s.credit_days} days`}</td>
                    <td className="px-3 py-2.5 text-right">{money(s.total_purchased)}</td>
                    <td className="px-3 py-2.5 text-right text-emerald-700">{money(s.total_paid)}</td>
                    <td className="px-3 py-2.5 text-right font-bold text-rose-700">{money(s.outstanding_payable)}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          s.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {s.active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex justify-end gap-1">
                        {canManage && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditById(s.id)}
                              className="rounded-lg p-1.5 text-graphite hover:bg-sand/60"
                              title="Edit Supplier"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleMutation.mutate(s.id)}
                              className="rounded-lg p-1.5 text-amber-700 hover:bg-amber-50"
                              title="Toggle Active"
                            >
                              <Power className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl border border-line bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-graphite">{editing ? 'Edit Supplier' : 'Add Supplier'}</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-muted">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Supplier / Contact Name *</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Business / Firm Name</label>
                <input
                  type="text"
                  value={form.company_name}
                  onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Phone</label>
                <input
                  type="text"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Email</label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">GSTIN</label>
                <input
                  type="text"
                  value={form.gst_number}
                  onChange={(e) => setForm({ ...form, gst_number: e.target.value.toUpperCase() })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm uppercase"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">State</label>
                <input
                  type="text"
                  value={form.state}
                  onChange={(e) => setForm({ ...form, state: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-graphite">Address</label>
                <input
                  type="text"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Payment Terms</label>
                <input
                  type="text"
                  value={form.payment_terms}
                  onChange={(e) => setForm({ ...form, payment_terms: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Opening Payable Balance (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  value={form.opening_balance}
                  onChange={(e) => setForm({ ...form, opening_balance: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-graphite">Notes</label>
                <input
                  type="text"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="rounded-xl border border-line px-4 py-2 text-xs font-bold">
                Cancel
              </button>
              <button
                type="button"
                disabled={saveMutation.isPending || !form.name.trim()}
                onClick={() => saveMutation.mutate()}
                className="rounded-xl bg-clay px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {saveMutation.isPending ? 'Saving...' : 'Save Supplier'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
