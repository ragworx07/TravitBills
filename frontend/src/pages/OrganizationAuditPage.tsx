import { useQuery } from '@tanstack/react-query';
import { History, Search } from 'lucide-react';
import { useState } from 'react';

import { SectionCard } from '../components/SectionCard';
import { api } from '../services/api';

function formatDateTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function OrganizationAuditPage() {
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [tableName, setTableName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const { data: logs = [], isLoading } = useQuery({
    queryKey: ['audit-history', search, action, tableName, startDate, endDate],
    queryFn: () =>
      api.getAuditHistory({
        search: search.trim() || undefined,
        action: action || undefined,
        table_name: tableName || undefined,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
      }),
  });

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-widest text-clay">Settings / Organization / Audit Logs</p>
        <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">Audit Logs</h1>
        <p className="text-sm text-muted">
          Track user actions across invoices, customers, products, suppliers, purchase bills, stock adjustments, expenses, and system settings.
        </p>
      </div>

      <SectionCard
        title={`Activity History (${logs.length})`}
        action={
          <div className="flex flex-wrap gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-muted" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search user, details..."
                className="rounded-xl border border-line bg-white py-1.5 pl-8 pr-3 text-xs"
              />
            </div>
            <select
              value={action}
              onChange={(e) => setAction(e.target.value)}
              className="rounded-xl border border-line bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All Actions</option>
              <option value="create">Created</option>
              <option value="update">Updated</option>
              <option value="delete">Deleted / Cancelled</option>
              <option value="export">Exported</option>
            </select>
            <select
              value={tableName}
              onChange={(e) => setTableName(e.target.value)}
              className="rounded-xl border border-line bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All Modules</option>
              <option value="bills">Sales Invoices</option>
              <option value="bill_payments">Customer Payments</option>
              <option value="clients">Customers</option>
              <option value="material_master">Products</option>
              <option value="vendor_master">Suppliers</option>
              <option value="purchase_bills">Purchase Bills</option>
              <option value="stock_movements">Stock Movements</option>
              <option value="office_expenses">Business Expenses</option>
              <option value="users">Users</option>
              <option value="system_settings">Settings & Roles</option>
            </select>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="rounded-xl border border-line bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="rounded-xl border border-line bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
        }
      >
        {isLoading ? (
          <p className="py-10 text-center text-sm text-muted">Loading audit logs...</p>
        ) : logs.length === 0 ? (
          <div className="py-12 text-center text-muted">
            <History className="mx-auto h-8 w-8 opacity-40" />
            <p className="mt-2 text-sm">No audit entries matched these filters.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-sand/30 uppercase text-muted">
                  <th className="px-3 py-2 font-bold">Date & Time</th>
                  <th className="px-3 py-2 font-bold">User</th>
                  <th className="px-3 py-2 font-bold">Action</th>
                  <th className="px-3 py-2 font-bold">Module / Section</th>
                  <th className="px-3 py-2 font-bold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-sand/20">
                    <td className="whitespace-nowrap px-3 py-2 text-muted">{formatDateTime(log.timestamp)}</td>
                    <td className="px-3 py-2">
                      <div className="font-bold text-graphite">{log.user_name}</div>
                      <div className="text-[10px] text-muted">{log.user_email} · {log.user_role}</div>
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          log.action === 'create'
                            ? 'bg-emerald-100 text-emerald-800'
                            : log.action === 'delete'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {log.action}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-semibold">{log.category_label}</div>
                      <div className="text-[10px] text-muted">{log.tab_label}</div>
                    </td>
                    <td className="px-3 py-2 text-graphite">{log.details || log.subject || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </div>
  );
}
