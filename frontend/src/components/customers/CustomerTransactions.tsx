import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Printer, Search } from 'lucide-react';
import { Fragment, useState } from 'react';

import { useNotify } from '../../contexts/NotificationContext';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { api } from '../../services/api';
import type { CustomerOverviewItem, CustomerTransaction, CustomerTransactionFilter } from '../../types/api';
import { customerLabel } from '../../utils/customers';
import { getApiErrorMessage } from '../../utils/errors';
import { formatDate } from '../../utils/format';
import { printReportDocument } from '../../utils/printTable';
import { SectionCard } from '../SectionCard';
import { inputClass, ListState, loadAll, money, PAGE_SIZE, Pager, PRINT_PAGE_SIZE, smallButton } from './shared';

const FILTERS: Array<[CustomerTransactionFilter, string]> = [
  ['all', 'All transactions'],
  ['sales', 'Invoices'],
  ['payments', 'Payments'],
  ['voided', 'Cancelled and reversed'],
];

const KIND_LABELS: Record<CustomerTransaction['kind'], string> = {
  invoice: 'Invoice',
  credit_note: 'Credit note',
  payment: 'Payment',
  refund: 'Refund',
  unrecorded_payment: 'Paid, no payment entry',
};

function typeLabel(t: CustomerTransaction) {
  if (!t.voided) return KIND_LABELS[t.kind];
  return `${KIND_LABELS[t.kind]} (${t.kind === 'payment' || t.kind === 'refund' ? 'reversed' : 'cancelled'})`;
}

function details(t: CustomerTransaction, showName: boolean) {
  return [showName && t.client_name, t.payment_mode, t.reference_no, t.voided && t.note].filter(Boolean).join(' · ');
}

function InvoiceLines({ billId }: { billId: number }) {
  const { data: bill, error } = useQuery({
    queryKey: ['bill', billId],
    queryFn: () => api.getBill(billId),
    refetchOnMount: 'always',
  });
  if (error) return <p className="text-rose-700">{getApiErrorMessage(error, 'Could not load the items.')}</p>;
  if (!bill) return <p className="text-muted">Loading items...</p>;
  return (
    <table className="w-full text-left">
      <thead className="text-muted">
        <tr>
          <th className="py-1 font-semibold">Item</th>
          <th className="py-1 text-right font-semibold">Qty</th>
          <th className="py-1 text-right font-semibold">Rate</th>
          <th className="py-1 text-right font-semibold">Taxable</th>
          <th className="py-1 text-right font-semibold">GST</th>
        </tr>
      </thead>
      <tbody>
        {bill.items.map((item) => (
          <tr key={item.id}>
            <td className="py-1">{item.description}</td>
            <td className="py-1 text-right tabular-nums">
              {Number(item.quantity)} {item.unit}
            </td>
            <td className="py-1 text-right tabular-nums">{money(item.rate)}</td>
            <td className="py-1 text-right tabular-nums">{money(item.amount)}</td>
            <td className="py-1 text-right tabular-nums">{money(item.cgst_amount + item.sgst_amount + item.igst_amount)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function CustomerTransactions({ customer }: { customer: CustomerOverviewItem }) {
  const notify = useNotify();
  const [kind, setKind] = useState<CustomerTransactionFilter>('all');
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [openBill, setOpenBill] = useState<number | null>(null);
  const [printing, setPrinting] = useState(false);
  // Sales without a saved customer mix many names, so each line has to say whose it is.
  const showName = customer.id === 0;

  const filters = {
    kind,
    search: useDebouncedValue(search.trim(), 250) || undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
  };
  const query = useQuery({
    queryKey: ['customer-transactions', customer.id, filters, page],
    queryFn: () => api.getCustomerTransactions(customer.id, { ...filters, page, page_size: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.items ?? [];

  function change(update: () => void) {
    update();
    setPage(1);
  }

  async function print() {
    setPrinting(true);
    try {
      const all = await loadAll((n) => api.getCustomerTransactions(customer.id, { ...filters, page: n, page_size: PRINT_PAGE_SIZE }));
      const period = dateFrom || dateTo ? `${dateFrom ? formatDate(dateFrom) : 'Start'} to ${dateTo ? formatDate(dateTo) : 'today'}` : 'All dates';
      await printReportDocument({
        title: `Transactions: ${customerLabel(customer)}`,
        subtitle: [period, FILTERS.find(([value]) => value === kind)?.[1], filters.search && `Search: ${filters.search}`].filter(Boolean).join(' · '),
        kpis: [
          { label: 'Opening balance', value: money(customer.opening_balance) },
          { label: 'Total sales', value: money(customer.total_invoiced) },
          { label: 'Received', value: money(customer.total_received) },
          { label: 'Balance due', value: money(customer.outstanding_balance) },
        ],
        sections: [
          {
            headers: ['Date', 'Type', 'Invoice', 'Details', 'Debit', 'Credit', 'Balance'],
            alignRightCols: [4, 5, 6],
            // Oldest first, the way a statement is read.
            rows: all.reverse().map((t) => [
              formatDate(t.entry_date),
              typeLabel(t),
              t.bill_number,
              details(t, showName) || '-',
              t.debit ? money(t.debit) : '-',
              t.credit ? money(t.credit) : '-',
              money(t.running_balance),
            ]),
          },
        ],
      });
    } catch (err) {
      notify.error(getApiErrorMessage(err, 'Could not print the transactions'));
    } finally {
      setPrinting(false);
    }
  }

  return (
    <SectionCard
      title={`Transactions (${(query.data?.total ?? 0).toLocaleString('en-IN')})`}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-52">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-muted" />
            <input
              type="search"
              aria-label="Search transactions"
              value={search}
              onChange={(e) => change(() => setSearch(e.target.value))}
              placeholder={showName ? 'Invoice no., name, reference...' : 'Invoice no., reference...'}
              className={`${inputClass} pl-8`}
            />
          </div>
          <select
            aria-label="Type"
            value={kind}
            onChange={(e) => change(() => setKind(e.target.value as CustomerTransactionFilter))}
            className={`${inputClass} sm:max-w-[11rem]`}
          >
            {FILTERS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <input type="date" aria-label="From date" value={dateFrom} max={dateTo || undefined} onChange={(e) => change(() => setDateFrom(e.target.value))} className={`${inputClass} sm:max-w-[9rem]`} />
          <input type="date" aria-label="To date" value={dateTo} min={dateFrom || undefined} onChange={(e) => change(() => setDateTo(e.target.value))} className={`${inputClass} sm:max-w-[9rem]`} />
          <button type="button" disabled={printing || rows.length === 0} onClick={() => void print()} className={smallButton}>
            <Printer className="h-3.5 w-3.5" /> {printing ? 'Preparing...' : 'Print'}
          </button>
        </div>
      }
    >
      <ListState query={query} count={rows.length} empty="No transactions found.">
        <div className={`overflow-x-auto ${query.isPlaceholderData ? 'opacity-60' : ''}`}>
          <table className="w-full min-w-[820px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-line bg-sand/30 uppercase tracking-wider text-muted">
                <th className="px-3 py-2.5 font-bold">Date</th>
                <th className="px-3 py-2.5 font-bold">Type</th>
                <th className="px-3 py-2.5 font-bold">Invoice</th>
                <th className="px-3 py-2.5 font-bold">Details</th>
                <th className="px-3 py-2.5 text-right font-bold">Debit</th>
                <th className="px-3 py-2.5 text-right font-bold">Credit</th>
                <th className="px-3 py-2.5 text-right font-bold">Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/60">
              {rows.map((t) => {
                const isDocument = t.kind === 'invoice' || t.kind === 'credit_note';
                const open = isDocument && openBill === t.bill_id;
                const Arrow = open ? ChevronDown : ChevronRight;
                return (
                  <Fragment key={`${t.kind}-${t.source_id}`}>
                    <tr className={t.voided ? 'text-muted' : 'hover:bg-sand/20'}>
                      <td className="whitespace-nowrap px-3 py-2.5">{formatDate(t.entry_date)}</td>
                      <td className={`px-3 py-2.5 ${t.kind === 'unrecorded_payment' ? 'font-semibold text-amber-700' : ''}`}>{typeLabel(t)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        {isDocument ? (
                          <button
                            type="button"
                            aria-expanded={open}
                            title="Show items"
                            onClick={() => setOpenBill(open ? null : t.bill_id)}
                            className="inline-flex items-center gap-1 font-bold text-graphite hover:text-clay"
                          >
                            <Arrow className="h-3.5 w-3.5" /> {t.bill_number}
                          </button>
                        ) : (
                          <span className="pl-[18px]">{t.bill_number}</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-muted">
                        {t.voided && <span className="line-through">{money(t.amount)}</span>} {details(t, showName) || (t.voided ? '' : '-')}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{t.debit ? money(t.debit) : '-'}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">{t.credit ? money(t.credit) : '-'}</td>
                      <td className="px-3 py-2.5 text-right font-bold tabular-nums">{money(t.running_balance)}</td>
                    </tr>
                    {open && (
                      <tr>
                        <td colSpan={7} className="bg-sand/20 px-8 py-3">
                          <InvoiceLines billId={t.bill_id} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-line font-bold">
                <td colSpan={4} className="px-3 py-2.5">
                  Total of all {(query.data?.total ?? 0).toLocaleString('en-IN')} listed
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{money(query.data?.total_debit)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">{money(query.data?.total_credit)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
        <Pager page={page} total={query.data?.total ?? 0} onChange={setPage} />
      </ListState>
    </SectionCard>
  );
}
