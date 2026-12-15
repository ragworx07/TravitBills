import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowUpRight, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { SectionCard } from '../components/SectionCard';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { api } from '../services/api';
import { hasPermission } from '../utils/access';
import { getApiErrorMessage } from '../utils/errors';
import { formatDate, localDateKey } from '../utils/format';

function money(val: number | undefined | null) {
  return `₹${Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function FinanceDashboardPage() {
  const { user } = useAuth();
  const notify = useNotify();
  const queryClient = useQueryClient();

  const canManageExpense = hasPermission(user?.role, 'expense_manage');
  const canDeleteExpense = hasPermission(user?.role, 'expense_delete');

  const [expenseModal, setExpenseModal] = useState(false);
  const [expForm, setExpForm] = useState({
    item_name: '',
    category: 'Office Overhead',
    amount: '',
    is_gst_eligible: false,
    gst_amount: '0',
    vendor_name: '',
    payment_mode: 'Cash',
    reference_no: '',
    description: '',
    date: localDateKey(),
  });

  const { data: dash, isLoading } = useQuery({
    queryKey: ['finance-dashboard'],
    queryFn: api.getFinanceDashboard,
  });

  const { data: expenses = [] } = useQuery({
    queryKey: ['business-expenses'],
    queryFn: () => api.getExpenses(),
  });

  const createExpMutation = useMutation({
    mutationFn: () =>
      api.createExpense({
        item_name: expForm.item_name.trim(),
        category: expForm.category.trim() || 'General',
        amount: Number(expForm.amount),
        is_gst_eligible: expForm.is_gst_eligible,
        gst_amount: expForm.is_gst_eligible ? Number(expForm.gst_amount || 0) : 0,
        vendor_name: expForm.vendor_name.trim() || undefined,
        payment_mode: expForm.payment_mode,
        reference_no: expForm.reference_no.trim() || undefined,
        description: expForm.description.trim() || undefined,
        date: expForm.date,
      }),
    onSuccess: () => {
      notify.success('Business expense recorded.');
      setExpenseModal(false);
      setExpForm({
        item_name: '',
        category: 'Office Overhead',
        amount: '',
        is_gst_eligible: false,
        gst_amount: '0',
        vendor_name: '',
        payment_mode: 'Cash',
        reference_no: '',
        description: '',
        date: localDateKey(),
      });
      void queryClient.invalidateQueries({ queryKey: ['business-expenses'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-dashboard'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not record expense')),
  });

  const deleteExpMutation = useMutation({
    mutationFn: (id: number) => api.deleteExpense(id),
    onSuccess: () => {
      notify.success('Expense deleted.');
      void queryClient.invalidateQueries({ queryKey: ['business-expenses'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-dashboard'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not delete expense')),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-clay">Section 3 · Finance</p>
          <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">Finance Dashboard</h1>
          <p className="text-sm text-muted">
            Live database figures across sales, purchases, receivables, payables, COGS, and operating expenses.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/finance/all-bills"
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2 text-xs font-bold text-graphite hover:bg-sand/40"
          >
            All Bills <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
          <Link
            to="/finance/profit-loss"
            className="inline-flex items-center gap-1.5 rounded-xl bg-clay px-3.5 py-2 text-xs font-bold text-white hover:bg-graphite"
          >
            Profit & Loss <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <p className="text-xs font-bold text-muted">TOTAL SALES ({dash?.sales_count ?? 0} bills)</p>
          <p className="mt-2 text-2xl font-extrabold text-graphite">{isLoading ? '—' : money(dash?.total_sales)}</p>
          <p className="mt-1 text-[11px] text-emerald-700 font-semibold">
            Received: {money(dash?.amount_received)}
          </p>
        </div>

        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <p className="text-xs font-bold text-muted">OUTSTANDING RECEIVABLES</p>
          <p className="mt-2 text-2xl font-extrabold text-amber-700">
            {isLoading ? '—' : money(dash?.outstanding_receivables)}
          </p>
          <p className="mt-1 text-[11px] text-muted">Customer balances due</p>
        </div>

        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <p className="text-xs font-bold text-muted">TOTAL PURCHASES ({dash?.purchases_count ?? 0} bills)</p>
          <p className="mt-2 text-2xl font-extrabold text-graphite">{isLoading ? '—' : money(dash?.total_purchases)}</p>
          <p className="mt-1 text-[11px] text-rose-700 font-semibold">
            Payables Due: {money(dash?.outstanding_payables)}
          </p>
        </div>

        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <p className="text-xs font-bold text-muted">OPERATING EXPENSES</p>
          <p className="mt-2 text-2xl font-extrabold text-rose-700">{isLoading ? '—' : money(dash?.total_expenses)}</p>
          <p className="mt-1 text-[11px] text-muted">Gross Profit: {money(dash?.gross_profit)}</p>
        </div>
      </div>

      {dash && !dash.cogs_complete && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900">
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
          <div>
            <strong>COGS Completeness Notice:</strong> {dash.uncosted_line_items_count} sold invoice line item(s) lack a
            linked product purchase cost (e.g. custom manual lines or ₹0 purchase price). Gross and Net Profit reflect
            recorded product costs only.
          </div>
        </div>
      )}

      {/* Monthly Sales vs Purchases Trend */}
      <SectionCard title="Sales, Purchases & Expenses Trend">
        {(dash?.monthly_trends?.length ?? 0) === 0 ? (
          <p className="py-10 text-center text-sm text-muted">No financial transactions yet to chart.</p>
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dash?.monthly_trends || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="sales" name="Sales" fill="#047857" radius={[4, 4, 0, 0]} />
                <Bar dataKey="purchases" name="Purchases" fill="#b4653d" radius={[4, 4, 0, 0]} />
                <Bar dataKey="expenses" name="Expenses" fill="#be123c" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </SectionCard>

      {/* Operating Business Expenses */}
      <SectionCard
        title={`Operating Business Expenses (${expenses.length})`}
        action={
          canManageExpense && (
            <button
              type="button"
              onClick={() => setExpenseModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-clay px-3.5 py-2 text-xs font-bold text-white hover:bg-graphite"
            >
              <Plus className="h-3.5 w-3.5" /> Add Business Expense
            </button>
          )
        }
      >
        {expenses.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">No operating expenses recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-sand/30 uppercase text-muted">
                  <th className="px-3 py-2 font-bold">Date</th>
                  <th className="px-3 py-2 font-bold">Expense Item</th>
                  <th className="px-3 py-2 font-bold">Category</th>
                  <th className="px-3 py-2 font-bold">Payee / Vendor</th>
                  <th className="px-3 py-2 font-bold">Mode</th>
                  <th className="px-3 py-2 font-bold text-right">Amount</th>
                  <th className="px-3 py-2 font-bold text-right">GST ITC</th>
                  <th className="px-3 py-2 font-bold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {expenses.map((e) => (
                  <tr key={e.id} className="hover:bg-sand/20">
                    <td className="px-3 py-2 text-muted">{formatDate(e.date)}</td>
                    <td className="px-3 py-2 font-bold">{e.item_name}</td>
                    <td className="px-3 py-2">{e.category}</td>
                    <td className="px-3 py-2 text-muted">{e.vendor_name || '-'}</td>
                    <td className="px-3 py-2">{e.payment_mode || '-'}</td>
                    <td className="px-3 py-2 text-right font-bold">{money(e.amount)}</td>
                    <td className="px-3 py-2 text-right text-emerald-700">
                      {e.is_gst_eligible ? money(e.gst_amount) : '-'}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {canDeleteExpense && (
                        <button
                          type="button"
                          onClick={() => deleteExpMutation.mutate(e.id)}
                          className="rounded-lg p-1 text-rose-600 hover:bg-rose-50"
                          title="Delete Expense"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {expenseModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-line bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-graphite">Record Operating Expense</h3>
              <button type="button" onClick={() => setExpenseModal(false)} className="text-muted">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-graphite">Expense Name *</label>
                <input
                  type="text"
                  value={expForm.item_name}
                  onChange={(e) => setExpForm({ ...expForm, item_name: e.target.value })}
                  placeholder="Shop Rent, Electricity, Logistics, Salaries..."
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Category</label>
                <input
                  type="text"
                  value={expForm.category}
                  onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Amount (₹) *</label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={expForm.amount}
                  onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Date</label>
                <input
                  type="date"
                  value={expForm.date}
                  onChange={(e) => setExpForm({ ...expForm, date: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Payment Mode</label>
                <select
                  value={expForm.payment_mode}
                  onChange={(e) => setExpForm({ ...expForm, payment_mode: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                >
                  <option value="Cash">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Card">Card</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Payee / Vendor</label>
                <input
                  type="text"
                  value={expForm.vendor_name}
                  onChange={(e) => setExpForm({ ...expForm, vendor_name: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 flex items-center gap-2 text-xs font-bold text-graphite">
                  <input
                    type="checkbox"
                    checked={expForm.is_gst_eligible}
                    onChange={(e) => setExpForm({ ...expForm, is_gst_eligible: e.target.checked })}
                  />
                  GST ITC Eligible
                </label>
                {expForm.is_gst_eligible && (
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={expForm.gst_amount}
                    onChange={(e) => setExpForm({ ...expForm, gst_amount: e.target.value })}
                    placeholder="GST ITC ₹"
                    className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                  />
                )}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setExpenseModal(false)} className="rounded-xl border border-line px-4 py-2 text-xs font-bold">
                Cancel
              </button>
              <button
                type="button"
                disabled={createExpMutation.isPending || !expForm.item_name.trim() || !(Number(expForm.amount) > 0)}
                onClick={() => createExpMutation.mutate()}
                className="rounded-xl bg-clay px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {createExpMutation.isPending ? 'Saving...' : 'Save Expense'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
