import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { SectionCard } from '../components/SectionCard';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { api } from '../services/api';
import type { GeneralSettings, SupplyType } from '../types/api';
import { hasPermission } from '../utils/access';
import { getApiErrorMessage } from '../utils/errors';

const DEFAULT_SETTINGS: GeneralSettings = {
  invoice_prefix: 'INV',
  non_gst_prefix: 'BILL',
  credit_note_prefix: 'CN',
  purchase_prefix: 'PUR',
  quotation_prefix: 'QTN',
  challan_prefix: 'DC',
  letter_prefix: 'LTR',
  default_bill_type: 'gst_tax_invoice',
  default_tax_rate: 18,
  default_supply_type: 'intra_state',
  auto_round_off: true,
  allow_negative_stock: false,
  financial_year_start_month: 4,
  currency_symbol: '₹',
};

export function GeneralSettingsPage() {
  const { user } = useAuth();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const canEdit = hasPermission(user?.role, 'settings_general_edit');

  const { data, isLoading } = useQuery({
    queryKey: ['general-settings'],
    queryFn: api.getGeneralSettings,
  });

  const [form, setForm] = useState<GeneralSettings>(DEFAULT_SETTINGS);

  useEffect(() => {
    if (data) setForm(data);
  }, [data]);

  const saveMutation = useMutation({
    mutationFn: () => api.updateGeneralSettings(form),
    onSuccess: (updated) => {
      setForm(updated);
      notify.success('General billing & inventory settings saved.');
      void queryClient.invalidateQueries({ queryKey: ['general-settings'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not update general settings')),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-clay">Section 4 · Settings / General</p>
          <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">General Settings</h1>
          <p className="text-sm text-muted">
            Configure invoice numbering prefixes, default GST/Non-GST preferences, stock policies, and financial year rules.
          </p>
        </div>
        <Link
          to="/settings/organization/details"
          className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2 text-xs font-bold text-graphite hover:bg-sand/40"
        >
          Organization Profile & GSTIN <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <div data-ai-guide="general-settings-section" className="scroll-mt-24">
      <SectionCard title="Invoice Numbering & Tax Defaults">
        {isLoading ? (
          <p className="py-8 text-sm text-muted">Loading configuration...</p>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">GST Invoice Prefix</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.invoice_prefix}
                  onChange={(e) => setForm({ ...form, invoice_prefix: e.target.value.toUpperCase() })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Non-GST Bill Prefix</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.non_gst_prefix}
                  onChange={(e) => setForm({ ...form, non_gst_prefix: e.target.value.toUpperCase() })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Credit Note Prefix</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.credit_note_prefix}
                  onChange={(e) => setForm({ ...form, credit_note_prefix: e.target.value.toUpperCase() })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Purchase Bill Prefix</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.purchase_prefix}
                  onChange={(e) => setForm({ ...form, purchase_prefix: e.target.value.toUpperCase() })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Quotation Prefix</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  maxLength={15}
                  value={form.quotation_prefix || ''}
                  onChange={(e) => setForm({ ...form, quotation_prefix: e.target.value.toUpperCase() })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Delivery Challan Prefix</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  maxLength={6}
                  value={form.challan_prefix || ''}
                  onChange={(e) => setForm({ ...form, challan_prefix: e.target.value.toUpperCase() })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Letter Reference Prefix</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  maxLength={15}
                  value={form.letter_prefix || ''}
                  onChange={(e) => setForm({ ...form, letter_prefix: e.target.value.toUpperCase() })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Default Bill Type</label>
                <select
                  disabled={!canEdit}
                  value={form.default_bill_type}
                  onChange={(e) => setForm({ ...form, default_bill_type: e.target.value as GeneralSettings['default_bill_type'] })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                >
                  <option value="gst_tax_invoice">GST Tax Invoice</option>
                  <option value="non_gst_bill">Non-GST Bill / Receipt</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Default GST Rate %</label>
                <select
                  disabled={!canEdit}
                  value={form.default_tax_rate}
                  onChange={(e) => setForm({ ...form, default_tax_rate: Number(e.target.value) })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                >
                  {[0, 5, 12, 18, 28].map((r) => (
                    <option key={r} value={r}>
                      {r}%
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Default Supply Type</label>
                <select
                  disabled={!canEdit}
                  value={form.default_supply_type}
                  onChange={(e) => setForm({ ...form, default_supply_type: e.target.value as SupplyType })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                >
                  <option value="intra_state">Intrastate (CGST + SGST)</option>
                  <option value="inter_state">Interstate (IGST)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Currency Symbol</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.currency_symbol}
                  onChange={(e) => setForm({ ...form, currency_symbol: e.target.value })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
            </div>

            <div className="space-y-3 border-t border-line pt-4">
              <label className="flex items-center gap-3 text-sm font-semibold text-graphite cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={form.auto_round_off}
                  onChange={(e) => setForm({ ...form, auto_round_off: e.target.checked })}
                />
                Enable automatic round-off on new sales & purchase bills
              </label>

              <label className="flex items-center gap-3 text-sm font-semibold text-graphite cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={form.allow_negative_stock}
                  onChange={(e) => setForm({ ...form, allow_negative_stock: e.target.checked })}
                />
                Allow negative stock when invoicing out-of-stock products (strictly off by default)
              </label>
            </div>

            {canEdit && (
              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  disabled={saveMutation.isPending}
                  onClick={() => saveMutation.mutate()}
                  className="inline-flex items-center gap-2 rounded-xl bg-clay px-5 py-2.5 text-sm font-bold text-white hover:bg-graphite transition disabled:opacity-50"
                >
                  <Save className="h-4 w-4" />
                  {saveMutation.isPending ? 'Saving...' : 'Save General Settings'}
                </button>
              </div>
            )}
          </div>
        )}
      </SectionCard>
      </div>
    </div>
  );
}
