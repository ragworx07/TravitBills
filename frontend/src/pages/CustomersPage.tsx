import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ChevronRight, Plus, Power, Printer, Search, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { NewCustomerModal } from '../components/billing/QuickCreateModals';
import { Figure, inputClass, ListState, loadAll, money, PAGE_SIZE, Pager, PRINT_PAGE_SIZE, smallButton } from '../components/customers/shared';
import { DeleteDialog } from '../components/DeleteDialog';
import { SectionCard } from '../components/SectionCard';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { CUSTOMERS_QUERY } from '../hooks/useCustomers';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { api } from '../services/api';
import type { Customer, CustomerBalanceFilter, CustomerOverviewItem, CustomerSortKey } from '../types/api';
import { hasPermission } from '../utils/access';
import { customerContact, customerLabel, customerTitle } from '../utils/customers';
import { analyzeApiError, getApiErrorMessage } from '../utils/errors';
import { formatDate } from '../utils/format';
import { printReportDocument } from '../utils/printTable';

const BALANCE_FILTERS: Array<[CustomerBalanceFilter, string]> = [
  ['all', 'All customers'],
  ['due', 'Balance due'],
  ['overdue', 'Overdue'],
  ['clear', 'Nothing due'],
];

export function CustomersPage() {
  const { user } = useAuth();
  const notify = useNotify();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [balance, setBalance] = useState<CustomerBalanceFilter>('all');
  const [sortBy, setSortBy] = useState<CustomerSortKey>('outstanding_balance');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CustomerOverviewItem | null>(null);
  const canDelete = hasPermission(user?.role, 'customer_delete');

  const filters = {
    search: useDebouncedValue(search.trim(), 250) || undefined,
    balance,
    sort_by: sortBy,
    sort_dir: sortDir,
  };
  const query = useQuery({
    queryKey: ['customer-overview', filters, page],
    queryFn: () => api.getCustomerOverview({ ...filters, page, page_size: PAGE_SIZE }),
    placeholderData: keepPreviousData,
    // Bills and payments are made on other screens, so always check for new ones.
    refetchOnMount: 'always',
  });
  const customers = query.data?.items ?? [];
  const totals = query.data?.totals;
  const unlinked = query.data?.unlinked;

  const deleteMutation = useMutation({
    mutationFn: (c: CustomerOverviewItem) => api.deleteCustomer(c.id),
    onSuccess: (_, c) => {
      notify.success(`"${customerTitle(c)}" deleted.`);
      setDeleteTarget(null);
      // The pickers on bills, challans and letters share this list, so it is not loaded again.
      queryClient.setQueryData<Customer[]>(CUSTOMERS_QUERY, (old) => old?.filter((x) => x.id !== c.id));
      if (customers.length === 1 && page > 1) setPage(page - 1);
      void queryClient.invalidateQueries({ queryKey: ['customer-overview'] });
    },
    onError: (err) => {
      // Refused because it has records: the dialog says why and offers to make it inactive.
      if (analyzeApiError(err).statusCode !== 409) notify.error(getApiErrorMessage(err, 'Could not delete the customer'));
    },
  });
  const deleteRefused =
    analyzeApiError(deleteMutation.error).statusCode === 409 ? getApiErrorMessage(deleteMutation.error) : null;

  const toggleMutation = useMutation({
    mutationFn: (customerId: number) => api.toggleCustomerActive(customerId),
    onSuccess: (updated) => {
      notify.success(`"${customerTitle(updated)}" marked ${updated.active ? 'active' : 'inactive'}.`);
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: CUSTOMERS_QUERY });
      void queryClient.invalidateQueries({ queryKey: ['customer-overview'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not change the customer')),
  });

  function sort(key: CustomerSortKey) {
    setPage(1);
    if (key === sortBy) {
      setSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortBy(key);
    setSortDir(key === 'name' ? 'asc' : 'desc');
  }

  function heading(label: string, key: CustomerSortKey, right = false) {
    const active = key === sortBy;
    const Arrow = sortDir === 'asc' ? ArrowUp : ArrowDown;
    return (
      <th
        className={`px-3 py-2.5 font-bold ${right ? 'text-right' : ''}`}
        aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
      >
        <button type="button" onClick={() => sort(key)} className="inline-flex items-center gap-1 uppercase tracking-wider hover:text-graphite">
          {label}
          {active && <Arrow className="h-3 w-3" />}
        </button>
      </th>
    );
  }

  async function print() {
    setPrinting(true);
    try {
      const rows = await loadAll((n) => api.getCustomerOverview({ ...filters, page: n, page_size: PRINT_PAGE_SIZE }));
      await printReportDocument({
        title: 'Customers',
        subtitle: `${rows.length} customer(s) · ${formatDate(new Date().toISOString())}`,
        kpis: totals && [
          { label: 'Total sales', value: money(totals.total_invoiced) },
          { label: 'Received', value: money(totals.total_received) },
          { label: 'Balance due', value: money(totals.outstanding_balance) },
          { label: 'Overdue', value: money(totals.overdue_amount) },
        ],
        sections: [
          {
            headers: ['Customer', 'Phone', 'GSTIN', 'Invoices', 'Last sale', 'Opening', 'Sales', 'Returns', 'Received', 'Balance'],
            alignRightCols: [3, 5, 6, 7, 8, 9],
            rows: rows.map((c) => [
              customerLabel(c),
              c.phone || '-',
              c.gst_number || '-',
              c.invoice_count,
              formatDate(c.last_sale_date),
              money(c.opening_balance),
              money(c.total_invoiced),
              money(c.total_credited),
              money(c.total_received),
              money(c.outstanding_balance),
            ]),
          },
        ],
      });
    } catch (err) {
      notify.error(getApiErrorMessage(err, 'Could not print the customers'));
    } finally {
      setPrinting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-clay">Inventory Management / Customers</p>
          <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">Customers</h1>
          <p className="text-sm text-muted">Total sales, payments and balance for every customer. Open one to see each transaction.</p>
        </div>
        {hasPermission(user?.role, 'customer_manage') && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-clay px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-graphite"
          >
            <Plus className="h-4 w-4" /> Add Customer
          </button>
        )}
      </div>

      {totals && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Figure
            label="Total sales"
            value={money(totals.total_invoiced)}
            note={`${totals.invoice_count.toLocaleString('en-IN')} invoices${totals.total_credited ? `, returns ${money(totals.total_credited)}` : ''}`}
          />
          <Figure label="Received" value={money(totals.total_received)} tone="text-emerald-700" />
          <Figure
            label="Balance due"
            value={money(totals.outstanding_balance)}
            note={totals.opening_balance ? `Includes opening balance ${money(totals.opening_balance)}` : undefined}
            tone="text-rose-700"
          />
          <Figure label="Overdue" value={money(totals.overdue_amount)} note="Past the due date" tone="text-amber-700" />
        </div>
      )}

      {unlinked && unlinked.invoice_count > 0 && (
        <Link
          to="/inventory/customers/0"
          className="flex items-center justify-between gap-3 rounded-[14px] border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100"
        >
          <span>
            <strong>{unlinked.invoice_count.toLocaleString('en-IN')} invoices have no saved customer.</strong> Sales{' '}
            {money(unlinked.total_invoiced)}, balance {money(unlinked.outstanding_balance)}. They are not in the totals above.
          </span>
          <ChevronRight className="h-4 w-4 shrink-0" />
        </Link>
      )}

      <SectionCard
        title={`Customers (${(query.data?.total ?? 0).toLocaleString('en-IN')})`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-muted" />
              <input
                type="search"
                aria-label="Search customers"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search name, phone, GSTIN, city..."
                className={`${inputClass} pl-8`}
              />
            </div>
            <select
              aria-label="Balance"
              value={balance}
              onChange={(e) => {
                setBalance(e.target.value as CustomerBalanceFilter);
                setPage(1);
              }}
              className={`${inputClass} sm:max-w-[10rem]`}
            >
              {BALANCE_FILTERS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <button type="button" disabled={printing || customers.length === 0} onClick={() => void print()} className={smallButton}>
              <Printer className="h-3.5 w-3.5" /> {printing ? 'Preparing...' : 'Print'}
            </button>
          </div>
        }
      >
        <ListState query={query} count={customers.length} empty={filters.search || balance !== 'all' ? 'No customers matched.' : 'No customers yet.'}>
          <div className={`overflow-x-auto ${query.isPlaceholderData ? 'opacity-60' : ''}`}>
            <table className="w-full min-w-[860px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-sand/30 uppercase tracking-wider text-muted">
                  {heading('Customer', 'name')}
                  <th className="px-3 py-2.5 font-bold">Contact</th>
                  <th className="px-3 py-2.5 text-right font-bold">Invoices</th>
                  {heading('Last sale', 'last_sale_date')}
                  {heading('Sales', 'total_invoiced', true)}
                  {heading('Received', 'total_received', true)}
                  {heading('Balance', 'outstanding_balance', true)}
                  {canDelete && <th className="px-3 py-2.5 text-right font-bold">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {customers.map((c) => (
                  <tr key={c.id} onClick={() => navigate(`/inventory/customers/${c.id}`)} className="cursor-pointer hover:bg-sand/20">
                    <td className="px-3 py-2.5">
                      <Link
                        to={`/inventory/customers/${c.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-bold text-graphite hover:text-clay hover:underline"
                      >
                        {customerTitle(c)}
                      </Link>
                      {(c.archived || !c.active) && (
                        <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-600">
                          {c.archived ? 'Archived' : 'Inactive'}
                        </span>
                      )}
                      {customerContact(c) && <div className="text-[11px] text-muted">{customerContact(c)}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-muted">
                      <div>{c.phone || '-'}</div>
                      <div className="text-[11px]">{[c.city, c.gst_number].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{c.invoice_count}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-muted">{formatDate(c.last_sale_date)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {money(c.total_invoiced)}
                      {c.total_credited > 0 && <div className="text-[11px] text-muted">Returns {money(c.total_credited)}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">{money(c.total_received)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      <span className={`font-bold ${c.outstanding_balance > 0 ? 'text-rose-700' : 'text-graphite'}`}>{money(c.outstanding_balance)}</span>
                      {c.overdue_amount > 0 && <div className="text-[11px] text-amber-700">Overdue {money(c.overdue_amount)}</div>}
                    </td>
                    {canDelete && (
                      <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                        {!c.archived && (
                          <div className="flex justify-end gap-1">
                            <button
                              type="button"
                              disabled={toggleMutation.isPending}
                              onClick={() => toggleMutation.mutate(c.id)}
                              className="rounded-lg p-1.5 text-amber-700 hover:bg-amber-50 disabled:opacity-50"
                              title={c.active ? 'Deactivate' : 'Activate'}
                              aria-label={`${c.active ? 'Deactivate' : 'Activate'} ${customerTitle(c)}`}
                            >
                              <Power className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                deleteMutation.reset();
                                setDeleteTarget(c);
                              }}
                              className="rounded-lg p-1.5 text-rose-700 hover:bg-rose-50"
                              title="Delete Customer"
                              aria-label={`Delete ${customerTitle(c)}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} total={query.data?.total ?? 0} onChange={setPage} />
        </ListState>
      </SectionCard>

      {deleteTarget && (
        <DeleteDialog
          title="Delete this customer?"
          subject={[customerLabel(deleteTarget), deleteTarget.phone].filter(Boolean).join(' · ')}
          note="It will disappear from Customers and from new bills, and cannot be brought back from the app. The audit log keeps a record. A customer with invoices or other records cannot be deleted, only made inactive."
          noun="Customer"
          pending={deleteMutation.isPending || toggleMutation.isPending}
          onDelete={() => deleteMutation.mutate(deleteTarget)}
          onClose={() => setDeleteTarget(null)}
          refused={deleteRefused}
          onDeactivate={deleteTarget.active ? () => toggleMutation.mutate(deleteTarget.id) : undefined}
        />
      )}

      {adding && (
        <NewCustomerModal
          onClose={() => setAdding(false)}
          onCreated={() => {
            setAdding(false);
            void queryClient.invalidateQueries({ queryKey: ['customer-overview'] });
          }}
        />
      )}
    </div>
  );
}
