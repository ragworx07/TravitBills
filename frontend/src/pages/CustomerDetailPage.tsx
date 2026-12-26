import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { CustomerAudit } from '../components/customers/CustomerAudit';
import { CustomerProducts } from '../components/customers/CustomerProducts';
import { CustomerTransactions } from '../components/customers/CustomerTransactions';
import { Figure, ListState, money, PAGE_SIZE } from '../components/customers/shared';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../services/api';
import { hasPermission } from '../utils/access';
import { customerContact, customerTitle } from '../utils/customers';
import { formatDate } from '../utils/format';

type Tab = 'transactions' | 'items' | 'audit';

export function CustomerDetailPage() {
  const customerId = Number(useParams().customerId);
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>('transactions');

  // The first page of transactions carries the totals, so opening a customer is one request.
  const query = useQuery({
    queryKey: ['customer-transactions', customerId, { kind: 'all', search: undefined, date_from: undefined, date_to: undefined }, 1],
    queryFn: () => api.getCustomerTransactions(customerId, { kind: 'all', page: 1, page_size: PAGE_SIZE }),
    refetchOnMount: 'always',
  });
  const customer = query.data?.customer;

  const tabs: Array<[Tab, string]> = [
    ['transactions', 'Transactions'],
    ['items', 'Items bought'],
  ];
  if (hasPermission(user?.role, 'audit_view')) tabs.push(['audit', 'Sales audit']);

  return (
    <div className="space-y-6">
      <div>
        <Link to="/inventory/customers" className="inline-flex items-center gap-1 text-xs font-bold text-clay hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" /> All customers
        </Link>
        <h1 className="mt-1 font-display text-2xl font-bold text-graphite sm:text-3xl">{customer ? customerTitle(customer) : 'Customer'}</h1>
        {customer && (
          <p className="text-sm text-muted">
            {customer.id === 0
              ? 'Invoices saved with only a typed name. Edit one and pick a customer to move it to that customer.'
              : [
                  customerContact(customer),
                  customer.phone,
                  customer.city,
                  customer.gst_number && `GSTIN ${customer.gst_number}`,
                  customer.archived && 'Archived',
                ]
                  .filter(Boolean)
                  .join(' · ')}
          </p>
        )}
      </div>

      <ListState query={query} count={customer ? 1 : 0} empty="Customer not found.">
        {customer && (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <Figure
                label="Total sales"
                value={money(customer.total_invoiced)}
                note={`${customer.invoice_count.toLocaleString('en-IN')} invoices, last ${formatDate(customer.last_sale_date)}`}
              />
              <Figure label="Returns" value={money(customer.total_credited)} />
              <Figure label="Received" value={money(customer.total_received)} tone="text-emerald-700" />
              <Figure
                label="Balance due"
                value={money(customer.outstanding_balance)}
                note={customer.opening_balance ? `Includes opening balance ${money(customer.opening_balance)}` : undefined}
                tone="text-rose-700"
              />
              <Figure label="Overdue" value={money(customer.overdue_amount)} tone="text-amber-700" />
            </div>

            <div role="tablist" className="flex gap-1 border-b border-line">
              {tabs.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  className={`-mb-px border-b-2 px-4 py-2 text-sm font-bold ${
                    tab === key ? 'border-clay text-clay' : 'border-transparent text-muted hover:text-graphite'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === 'transactions' && <CustomerTransactions customer={customer} />}
            {tab === 'items' && <CustomerProducts customerId={customerId} />}
            {tab === 'audit' && <CustomerAudit customerId={customerId} />}
          </>
        )}
      </ListState>
    </div>
  );
}
