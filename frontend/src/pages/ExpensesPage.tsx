import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Download, Pencil, Plus, Printer, Search, Trash2, Wallet, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { btnOutline, btnPrimary, Card, Field, inputCls } from '../components/billing/ui';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { api } from '../services/api';
import type { BusinessExpense, BusinessExpenseInput, ExpenseFilters } from '../types/api';
import { hasPermission } from '../utils/access';
import { getApiErrorMessage } from '../utils/errors';
import { downloadBlob } from '../utils/fileActions';
import { formatDate, localDateKey } from '../utils/format';
import { printReportDocument } from '../utils/printTable';

const PAYMENT_MODES = ['Cash', 'UPI', 'Bank Transfer', 'Card', 'Cheque', 'Credit'];
const GST_RATES = [5, 12, 18, 28];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const money = (v: number | null | undefined) =>
  `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

type Period = 'this_month' | 'last_month' | 'this_quarter' | 'this_fy' | 'last_fy' | 'all' | 'custom';
const PERIODS: [Period, string][] = [
  ['this_month', 'This month'],
  ['last_month', 'Last month'],
  ['this_quarter', 'Last 3 months'],
  ['this_fy', 'This financial year'],
  ['last_fy', 'Last financial year'],
  ['all', 'All time'],
  ['custom', 'Custom dates'],
];

function key(d: Date) {
  return localDateKey(d);
}

/** Date range for a preset; the financial year starts in `fyStart` (1 = January, 4 = April). */
function periodRange(period: Period, fyStart: number): { from?: string; to?: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (period) {
    case 'this_month':
      return { from: key(new Date(y, m, 1)), to: key(new Date(y, m + 1, 0)) };
    case 'last_month':
      return { from: key(new Date(y, m - 1, 1)), to: key(new Date(y, m, 0)) };
    case 'this_quarter':
      return { from: key(new Date(y, m - 2, 1)), to: key(new Date(y, m + 1, 0)) };
    case 'this_fy':
    case 'last_fy': {
      const startMonth = fyStart - 1;
      let startYear = m >= startMonth ? y : y - 1;
      if (period === 'last_fy') startYear -= 1;
      return { from: key(new Date(startYear, startMonth, 1)), to: key(new Date(startYear + 1, startMonth, 0)) };
    }
    default:
      return {};
  }
}

function monthLabel(ym: string) {
  const [y, mm] = ym.split('-');
  return `${MONTHS[Number(mm) - 1] ?? mm} ${y.slice(2)}`;
}

interface FormState {
  date: string;
  item_name: string;
  category: string;
  amount: string;
  gstMode: 'none' | 'rate' | 'manual';
  gstRate: number;
  gstAmount: string;
  is_gst_eligible: boolean;
  vendor_name: string;
  payment_mode: string;
  reference_no: string;
  description: string;
}

const emptyForm = (): FormState => ({
  date: localDateKey(),
  item_name: '',
  category: '',
  amount: '',
  gstMode: 'none',
  gstRate: 18,
  gstAmount: '',
  is_gst_eligible: true,
  vendor_name: '',
  payment_mode: 'Cash',
  reference_no: '',
  description: '',
});

function formFrom(e: BusinessExpense, copy: boolean): FormState {
  const gst = Number(e.gst_amount || 0);
  return {
    date: copy ? localDateKey() : e.date,
    item_name: e.item_name || '',
    category: e.category,
    amount: String(e.amount),
    gstMode: gst > 0 ? 'manual' : 'none',
    gstRate: 18,
    gstAmount: gst > 0 ? String(gst) : '',
    is_gst_eligible: gst > 0 ? Boolean(e.is_gst_eligible) : true,
    vendor_name: e.vendor_name || '',
    payment_mode: e.payment_mode || 'Cash',
    reference_no: copy ? '' : e.reference_no || '',
    description: e.description || '',
  };
}

/** GST inside an amount that already includes it, e.g. 18% of 1,180 is 180. */
function gstFromForm(f: FormState) {
  const amount = Number(f.amount) || 0;
  if (f.gstMode === 'rate') return r2((amount * f.gstRate) / (100 + f.gstRate));
  if (f.gstMode === 'manual') return r2(Number(f.gstAmount) || 0);
  return 0;
}

function csvCell(v: unknown) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function ExpensesPage() {
  const { user } = useAuth();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const canManage = hasPermission(user?.role, 'expense_manage');
  const canDelete = hasPermission(user?.role, 'expense_delete');

  const { data: settings } = useQuery({ queryKey: ['general-settings'], queryFn: api.getGeneralSettings });
  const fyStart = Number(settings?.financial_year_start_month || 4);

  const [period, setPeriod] = useState<Period>('this_month');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [category, setCategory] = useState('all');
  const [mode, setMode] = useState('all');
  const [gstOnly, setGstOnly] = useState(false);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);

  const range = period === 'custom' ? { from: customFrom || undefined, to: customTo || undefined } : periodRange(period, fyStart);
  const filters: ExpenseFilters = {
    date_from: range.from,
    date_to: range.to,
    category: category === 'all' ? undefined : category,
    payment_mode: mode === 'all' ? undefined : mode,
    gst_only: gstOnly || undefined,
    search: debouncedSearch.trim() || undefined,
  };

  const { data: expenses = [], isLoading } = useQuery({
    queryKey: ['expenses', filters],
    queryFn: () => api.getExpenses(filters),
  });
  const { data: summary } = useQuery({
    queryKey: ['expense-summary', filters],
    queryFn: () => api.getExpenseSummary(filters),
  });
  const { data: categories = [] } = useQuery({ queryKey: ['expense-categories'], queryFn: api.getExpenseCategories });

  const vendors = useMemo(
    () => Array.from(new Set(expenses.map((e) => e.vendor_name).filter((v): v is string => Boolean(v)))).slice(0, 50),
    [expenses],
  );

  /* ---------- form ---------- */
  const [editing, setEditing] = useState<BusinessExpense | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));
  const gst = gstFromForm(form);
  const amount = Number(form.amount) || 0;
  const itc = form.is_gst_eligible ? gst : 0;

  const openNew = () => {
    setEditing(null);
    setForm(emptyForm());
    setFormOpen(true);
  };
  const openEdit = (e: BusinessExpense, copy = false) => {
    setEditing(copy ? null : e);
    setForm(formFrom(e, copy));
    setFormOpen(true);
  };

  const refresh = () =>
    queryClient.invalidateQueries({
      predicate: (q) => /expense|finance|profit|gst|pl|dashboard|report/i.test(String(q.queryKey[0])),
    });

  const save = useMutation({
    mutationFn: ({ payload }: { payload: BusinessExpenseInput; again: boolean }) =>
      editing ? api.updateExpense(editing.id, payload) : api.createExpense(payload),
    onSuccess: (saved, { again }) => {
      notify.success(`${editing ? 'Updated' : 'Recorded'} expense: ${saved.item_name} · ${money(saved.amount)}.`);
      void refresh();
      if (again) {
        setEditing(null);
        setForm((f) => ({ ...emptyForm(), date: f.date, category: f.category, payment_mode: f.payment_mode }));
      } else {
        setFormOpen(false);
      }
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not save the expense')),
  });

  const remove = useMutation({
    mutationFn: (e: BusinessExpense) => api.deleteExpense(e.id),
    onSuccess: () => {
      notify.success('Expense deleted.');
      void refresh();
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not delete the expense')),
  });

  function submit(again: boolean) {
    if (!form.item_name.trim()) return notify.warning('Enter what the expense was for.');
    if (!form.category.trim()) return notify.warning('Choose or type a category.');
    if (!(amount > 0)) return notify.warning('Enter an amount above 0.');
    if (gst > amount) return notify.warning('GST cannot be more than the total amount.');
    save.mutate({
      again,
      payload: {
        date: form.date,
        item_name: form.item_name.trim(),
        category: form.category.trim(),
        amount: r2(amount),
        gst_amount: gst,
        is_gst_eligible: gst > 0 && form.is_gst_eligible,
        vendor_name: form.vendor_name.trim() || null,
        payment_mode: form.payment_mode,
        reference_no: form.reference_no.trim() || null,
        description: form.description.trim() || null,
      },
    });
  }

  /* Escape closes the form; Alt+N opens a new one. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && formOpen) setFormOpen(false);
      if (e.altKey && e.key.toLowerCase() === 'n' && canManage && !formOpen) {
        e.preventDefault();
        openNew();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function exportCsv() {
    const head = ['Date', 'Expense', 'Category', 'Vendor', 'Payment mode', 'Reference', 'Amount', 'GST', 'GST input credit', 'Net expense', 'Notes'];
    const rows = expenses.map((e) => {
      const credit = e.is_gst_eligible ? Number(e.gst_amount || 0) : 0;
      return [e.date, e.item_name, e.category, e.vendor_name, e.payment_mode, e.reference_no, e.amount, e.gst_amount, credit, r2(e.amount - credit), e.description];
    });
    const csv = [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
    const name = `expenses_${range.from || 'all'}_${range.to || localDateKey()}.csv`;
    void downloadBlob(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }), name);
  }

  function handlePrintExpenses() {
    if (!expenses.length) return;
    void printReportDocument({
      title: 'Expenses Register',
      subtitle: `Period: ${range.from || 'All'} to ${range.to || localDateKey()} · ${expenses.length} entry(ies)`,
      sections: [
        {
          headers: ['Date', 'Expense', 'Category', 'Vendor', 'Mode', 'Amount', 'GST', 'Net Expense'],
          alignRightCols: [5, 6, 7],
          rows: expenses.map((e) => {
            const credit = e.is_gst_eligible ? Number(e.gst_amount || 0) : 0;
            return [
              formatDate(e.date),
              e.item_name,
              e.category,
              e.vendor_name || '-',
              e.payment_mode || '-',
              money(e.amount),
              money(e.gst_amount),
              money(e.amount - credit),
            ];
          }),
        },
      ],
    });
  }

  const total = summary?.total;
  const topCategories = (summary?.by_category ?? []).slice(0, 8);
  const maxCat = Math.max(1, ...topCategories.map((c) => c.amount));
  const chartData = (summary?.by_month ?? []).slice(-12).map((m) => ({ month: monthLabel(m.label), amount: m.amount }));
  const filtersActive = category !== 'all' || mode !== 'all' || gstOnly || Boolean(search);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11.5px] text-[#64748B]">Reports &amp; Finance</p>
          <h1 className="mt-1 flex items-center gap-2 text-[21px] font-bold tracking-tight text-[#0F172A]">
            <Wallet className="h-5 w-5 text-[#0F2147]" /> Expenses
          </h1>
          <p className="mt-0.5 text-[12px] text-[#64748B]">
            Day-to-day business spending. Net expense (after GST input credit) flows into Profit &amp; Loss; claimed GST shows in GST
            Filing as input credit.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnOutline} onClick={handlePrintExpenses} disabled={!expenses.length}>
            <Printer className="h-4 w-4" /> Print
          </button>
          <button type="button" className={btnOutline} onClick={exportCsv} disabled={!expenses.length}>
            <Download className="h-4 w-4" /> Export CSV
          </button>
          {canManage && (
            <button type="button" className={btnPrimary} onClick={openNew} title="Alt+N">
              <Plus className="h-4 w-4" /> Add expense
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-end gap-2 rounded-[6px] border border-[#DDE3EC] bg-white p-3">
        <Field label="Period" htmlFor="exp-period" className="w-44">
          <select id="exp-period" className={inputCls} value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
            {PERIODS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        {period === 'custom' && (
          <>
            <Field label="From" htmlFor="exp-from" className="w-40">
              <input id="exp-from" type="date" className={inputCls} value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
            </Field>
            <Field label="To" htmlFor="exp-to" className="w-40">
              <input id="exp-to" type="date" className={inputCls} value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
            </Field>
          </>
        )}
        <Field label="Category" htmlFor="exp-cat" className="w-48">
          <select id="exp-cat" className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="all">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Paid by" htmlFor="exp-mode" className="w-40">
          <select id="exp-mode" className={inputCls} value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="all">Any mode</option>
            {PAYMENT_MODES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Search" htmlFor="exp-search" className="min-w-[200px] flex-1">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
            <input
              id="exp-search"
              className={`${inputCls} pl-8`}
              placeholder="Expense, vendor, reference or note"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </Field>
        <label className="mb-2 inline-flex items-center gap-1.5 text-[12px] text-[#475569]">
          <input type="checkbox" className="h-3.5 w-3.5 accent-[#0F2147]" checked={gstOnly} onChange={(e) => setGstOnly(e.target.checked)} />
          GST credit only
        </label>
        {filtersActive && (
          <button
            type="button"
            className="mb-2 text-[12px] font-semibold text-[#0F2147] underline"
            onClick={() => {
              setCategory('all');
              setMode('all');
              setGstOnly(false);
              setSearch('');
            }}
          >
            Clear filters
          </button>
        )}
      </div>

      {/* Totals */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(
          [
            ['Total spent', money(total?.amount), `${total?.count ?? 0} ${total?.count === 1 ? 'entry' : 'entries'}`, 'text-[#0F172A]'],
            ['GST input credit', money(total?.gst_itc), 'Claimable in GST filing', 'text-[#15803D]'],
            ['Net expense (P&L)', money(total?.net), 'Counted in Profit & Loss', 'text-[#B91C1C]'],
            [
              'Top category',
              topCategories[0]?.label ?? '—',
              topCategories[0] ? `${money(topCategories[0].amount)} · ${Math.round((topCategories[0].amount / Math.max(1, total?.amount || 0)) * 100)}%` : 'No expenses',
              'text-[#0F172A]',
            ],
          ] as const
        ).map(([label, value, sub, colour]) => (
          <div key={label} className="rounded-[6px] border border-[#DDE3EC] bg-white px-4 py-3">
            <p className="text-[11.5px] text-[#64748B]">{label}</p>
            <p className={`mt-0.5 truncate text-[18px] font-bold tabular-nums ${colour}`}>{value}</p>
            <p className="text-[11px] text-[#94A3B8]">{sub}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <Card title="By category">
          <div className="space-y-2.5 p-4">
            {topCategories.length === 0 && <p className="py-6 text-center text-[12.5px] text-[#64748B]">No expenses in this period.</p>}
            {topCategories.map((c) => (
              <button
                key={c.label}
                type="button"
                onClick={() => setCategory(category === c.label ? 'all' : c.label)}
                className={`block w-full rounded-[4px] px-1 py-0.5 text-left hover:bg-[#F5F7FA] ${category === c.label ? 'bg-[#EEF0F5]' : ''}`}
                title="Show only this category"
              >
                <div className="flex justify-between gap-2 text-[12.5px]">
                  <span className="truncate font-medium text-[#0F172A]">{c.label}</span>
                  <span className="shrink-0 tabular-nums text-[#334155]">
                    {money(c.amount)} <span className="text-[11px] text-[#94A3B8]">· {c.count}</span>
                  </span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-[#EEF1F5]">
                  <div className="h-1.5 rounded-full bg-[#0F2147]" style={{ width: `${Math.max(2, (c.amount / maxCat) * 100)}%` }} />
                </div>
              </button>
            ))}
          </div>
        </Card>
        <Card title="By month">
          <div className="h-[240px] p-3">
            {chartData.length === 0 ? (
              <p className="py-16 text-center text-[12.5px] text-[#64748B]">No expenses in this period.</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E7EBF1" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                    width={56}
                    tickFormatter={(v: number) => (v >= 100000 ? `${r2(v / 100000)}L` : v >= 1000 ? `${r2(v / 1000)}k` : String(v))}
                  />
                  <Tooltip formatter={(v) => [money(Number(v)), 'Spent']} cursor={{ fill: '#F1F5F9' }} />
                  <Bar dataKey="amount" fill="#0F2147" radius={[3, 3, 0, 0]} maxBarSize={42} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </div>

      <Card title={`Expenses (${expenses.length})`} aside={summary?.by_payment_mode.map((m) => `${m.label} ${money(m.amount)}`).join(' · ')}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#F3F5F9] text-left text-[11.5px] font-semibold text-[#334155]">
                <th className="border-b border-[#E1E6EE] px-4 py-2">Date</th>
                <th className="border-b border-[#E1E6EE] px-3 py-2">Expense</th>
                <th className="border-b border-[#E1E6EE] px-3 py-2">Category</th>
                <th className="border-b border-[#E1E6EE] px-3 py-2">Vendor</th>
                <th className="border-b border-[#E1E6EE] px-3 py-2">Paid by</th>
                <th className="border-b border-[#E1E6EE] px-3 py-2 text-right">GST</th>
                <th className="border-b border-[#E1E6EE] px-3 py-2 text-right">Amount</th>
                <th className="border-b border-[#E1E6EE] px-4 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-[#64748B]">
                    Loading expenses...
                  </td>
                </tr>
              ) : expenses.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-[#64748B]">
                    {filtersActive ? 'No expenses match these filters.' : 'No expenses in this period yet.'}
                    {canManage && !filtersActive && (
                      <button type="button" onClick={openNew} className="ml-1 font-semibold text-[#0F2147] underline">
                        Add one
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                expenses.map((e) => (
                  <tr key={e.id} className="even:bg-[#FAFBFD]">
                    <td className="whitespace-nowrap border-b border-[#EEF1F5] px-4 py-2">{formatDate(e.date)}</td>
                    <td className="border-b border-[#EEF1F5] px-3 py-2">
                      <span className="block font-medium text-[#0F172A]">{e.item_name}</span>
                      {(e.reference_no || e.description) && (
                        <span className="block max-w-[280px] truncate text-[11px] text-[#64748B]" title={e.description || ''}>
                          {[e.reference_no && `Ref ${e.reference_no}`, e.description].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </td>
                    <td className="border-b border-[#EEF1F5] px-3 py-2">
                      <span className="rounded-[3px] border border-[#E1E6EE] bg-[#F7F9FB] px-1.5 py-0.5 text-[11px] font-medium text-[#334155]">
                        {e.category}
                      </span>
                    </td>
                    <td className="border-b border-[#EEF1F5] px-3 py-2">{e.vendor_name || '—'}</td>
                    <td className="border-b border-[#EEF1F5] px-3 py-2">{e.payment_mode || '—'}</td>
                    <td className="border-b border-[#EEF1F5] px-3 py-2 text-right tabular-nums">
                      {Number(e.gst_amount) > 0 ? (
                        <span title={e.is_gst_eligible ? 'Claimed as input credit' : 'Not claimed'}>
                          {money(e.gst_amount)}
                          {e.is_gst_eligible && <span className="ml-1 text-[10px] font-bold text-[#15803D]">ITC</span>}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="border-b border-[#EEF1F5] px-3 py-2 text-right font-semibold tabular-nums">{money(e.amount)}</td>
                    <td className="border-b border-[#EEF1F5] px-4 py-1.5">
                      <div className="flex justify-end gap-1">
                        {canManage && (
                          <>
                            <button type="button" className="rounded p-1.5 text-[#64748B] hover:bg-[#F1F5F9]" onClick={() => openEdit(e)} title="Edit" aria-label={`Edit ${e.item_name}`}>
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              className="rounded p-1.5 text-[#64748B] hover:bg-[#F1F5F9]"
                              onClick={() => openEdit(e, true)}
                              title="Record again (e.g. monthly rent)"
                              aria-label={`Duplicate ${e.item_name}`}
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            className="rounded p-1.5 text-[#94A3B8] hover:bg-rose-50 hover:text-[#DC2626]"
                            onClick={() => window.confirm(`Delete expense "${e.item_name}" of ${money(e.amount)}?`) && remove.mutate(e)}
                            title="Delete"
                            aria-label={`Delete ${e.item_name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {expenses.length > 0 && (
              <tfoot>
                <tr className="bg-[#F3F5F9] text-[12.5px] font-semibold">
                  <td colSpan={5} className="px-4 py-2 text-[#334155]">
                    Total
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(total?.gst_itc)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(total?.amount)}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </Card>

      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-labelledby="exp-form-title">
          <div className="w-full max-w-2xl rounded-[6px] border border-[#DDE3EC] bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E7EBF1] px-5 py-3">
              <h3 id="exp-form-title" className="text-[15px] font-bold text-[#0F172A]">
                {editing ? 'Edit expense' : 'Add expense'}
              </h3>
              <button type="button" onClick={() => setFormOpen(false)} className="rounded p-1.5 text-[#64748B] hover:bg-[#F1F5F9]" aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form
              className="grid grid-cols-1 gap-x-4 gap-y-3 p-5 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                submit(false);
              }}
            >
              <Field label="Date" htmlFor="ef-date" required>
                <input id="ef-date" type="date" className={inputCls} value={form.date} max={localDateKey()} onChange={(e) => set('date', e.target.value)} />
              </Field>
              <Field label="Category" htmlFor="ef-cat" required>
                <input
                  id="ef-cat"
                  list="ef-cats"
                  className={inputCls}
                  maxLength={80}
                  placeholder="Choose or type a new one"
                  value={form.category}
                  onChange={(e) => set('category', e.target.value)}
                />
                <datalist id="ef-cats">
                  {categories.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </Field>
              <Field label="Expense for" htmlFor="ef-item" required className="sm:col-span-2">
                <input
                  id="ef-item"
                  autoFocus
                  className={inputCls}
                  maxLength={120}
                  placeholder="e.g. Shop rent for December"
                  value={form.item_name}
                  onChange={(e) => set('item_name', e.target.value)}
                />
              </Field>
              <Field label="Total amount paid (₹, incl. GST)" htmlFor="ef-amount" required>
                <input
                  id="ef-amount"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  className={`${inputCls} text-right tabular-nums`}
                  value={form.amount}
                  onChange={(e) => set('amount', e.target.value)}
                />
              </Field>
              <Field label="GST in this bill" htmlFor="ef-gst-mode">
                <div className="flex gap-2">
                  <select
                    id="ef-gst-mode"
                    className={inputCls}
                    value={form.gstMode === 'rate' ? `r${form.gstRate}` : form.gstMode}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v.startsWith('r')) setForm((f) => ({ ...f, gstMode: 'rate', gstRate: Number(v.slice(1)) }));
                      else set('gstMode', v as FormState['gstMode']);
                    }}
                  >
                    <option value="none">No GST</option>
                    {GST_RATES.map((r) => (
                      <option key={r} value={`r${r}`}>
                        GST {r}% included
                      </option>
                    ))}
                    <option value="manual">Enter GST amount</option>
                  </select>
                  {form.gstMode === 'manual' && (
                    <input
                      aria-label="GST amount"
                      type="number"
                      min="0"
                      step="0.01"
                      className={`${inputCls} w-32 text-right tabular-nums`}
                      value={form.gstAmount}
                      onChange={(e) => set('gstAmount', e.target.value)}
                    />
                  )}
                </div>
              </Field>
              {gst > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-[#E1E6EE] bg-[#F7F9FB] px-3 py-2 text-[12px] text-[#334155] sm:col-span-2">
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 accent-[#0F2147]"
                      checked={form.is_gst_eligible}
                      onChange={(e) => set('is_gst_eligible', e.target.checked)}
                    />
                    Claim GST as input tax credit (needs the supplier&apos;s GST bill)
                  </label>
                  <span className="tabular-nums">
                    GST {money(gst)} · Net expense <b>{money(amount - itc)}</b>
                  </span>
                </div>
              )}
              <Field label="Paid to (vendor)" htmlFor="ef-vendor">
                <input id="ef-vendor" list="ef-vendors" className={inputCls} maxLength={150} value={form.vendor_name} onChange={(e) => set('vendor_name', e.target.value)} />
                <datalist id="ef-vendors">
                  {vendors.map((v) => (
                    <option key={v} value={v} />
                  ))}
                </datalist>
              </Field>
              <Field label="Paid by" htmlFor="ef-mode">
                <select id="ef-mode" className={inputCls} value={form.payment_mode} onChange={(e) => set('payment_mode', e.target.value)}>
                  {PAYMENT_MODES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Bill / UTR / cheque no." htmlFor="ef-ref">
                <input id="ef-ref" className={inputCls} maxLength={80} value={form.reference_no} onChange={(e) => set('reference_no', e.target.value)} />
              </Field>
              <Field label="Notes" htmlFor="ef-notes">
                <input id="ef-notes" className={inputCls} maxLength={500} value={form.description} onChange={(e) => set('description', e.target.value)} />
              </Field>
              <div className="flex flex-wrap justify-end gap-2 border-t border-[#E7EBF1] pt-3 sm:col-span-2">
                <button type="button" className={btnOutline} onClick={() => setFormOpen(false)}>
                  Cancel
                </button>
                {!editing && (
                  <button type="button" className={btnOutline} disabled={save.isPending} onClick={() => submit(true)}>
                    Save &amp; add another
                  </button>
                )}
                <button type="submit" className={btnPrimary} disabled={save.isPending}>
                  {save.isPending ? 'Saving...' : editing ? 'Save changes' : 'Save expense'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
