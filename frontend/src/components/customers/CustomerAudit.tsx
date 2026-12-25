import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useState } from 'react';

import { api } from '../../services/api';
import type { CustomerAuditEvent } from '../../types/api';
import { formatDate } from '../../utils/format';
import { SectionCard } from '../SectionCard';
import { ListState, PAGE_SIZE, Pager } from './shared';

const ACTIONS: Record<string, string> = { create: 'Created', update: 'Changed', delete: 'Deleted', print: 'Printed' };

function actionLabel(event: CustomerAuditEvent) {
  if (event.table_name === 'bill_payments' && event.action === 'delete') return 'Payment reversed';
  // The server saves a payment and a cancellation as changes to the invoice.
  if (event.details?.startsWith('Recorded payment')) return 'Payment recorded';
  if (event.details?.startsWith('Cancelled')) return 'Cancelled';
  return ACTIONS[event.action] ?? event.action;
}

/** The history stores the internal names of the document types. */
function readable(details?: string | null) {
  return details?.replace('gst_tax_invoice', 'GST invoice').replace('non_gst_bill', 'non-GST bill').replace('credit_note', 'credit note');
}

function when(timestamp: string) {
  return new Date(timestamp).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function CustomerAudit({ customerId }: { customerId: number }) {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['customer-audit', customerId, page],
    queryFn: () => api.getCustomerAudit(customerId, { page, page_size: PAGE_SIZE }),
    placeholderData: keepPreviousData,
    refetchOnMount: 'always',
  });
  const data = query.data;
  const events = data?.items ?? [];
  const findings = data?.findings ?? [];
  return (
    <div className="space-y-6">
      {data && data.checked_count > 0 && (
        <SectionCard
          title="Sales check"
          description="Compares each invoice total with its items, and the amount marked as paid with its payment entries."
        >
          {findings.length === 0 ? (
            <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700">
              <CheckCircle2 className="h-4 w-4" /> All {data.checked_count.toLocaleString('en-IN')} invoices add up.
            </p>
          ) : (
            <>
              <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-amber-800">
                <AlertTriangle className="h-4 w-4" /> Look at these. {data.checked_count.toLocaleString('en-IN')} invoices were checked.
              </p>
              <ul className="max-h-72 divide-y divide-line/60 overflow-y-auto text-xs">
                {findings.map((f) => (
                  <li key={`${f.bill_id}-${f.check}`} className="flex flex-wrap gap-x-3 py-2">
                    <span className="font-bold text-graphite">{f.bill_number}</span>
                    <span className="text-muted">{formatDate(f.bill_date)}</span>
                    <span>{f.message}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </SectionCard>
      )}

      <SectionCard title="Who did what" description="Every invoice, change, cancellation and payment, newest first.">
        <ListState query={query} count={events.length} empty="No activity recorded.">
          <div className={`overflow-x-auto ${query.isPlaceholderData ? 'opacity-60' : ''}`}>
            <table className="w-full min-w-[720px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-sand/30 uppercase tracking-wider text-muted">
                  <th className="px-3 py-2.5 font-bold">When</th>
                  <th className="px-3 py-2.5 font-bold">Who</th>
                  <th className="px-3 py-2.5 font-bold">Action</th>
                  <th className="px-3 py-2.5 font-bold">Invoice</th>
                  <th className="px-3 py-2.5 font-bold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {events.map((event) => (
                  <tr key={event.id} className="align-top hover:bg-sand/20">
                    <td className="whitespace-nowrap px-3 py-2.5 text-muted">{when(event.timestamp)}</td>
                    <td className="px-3 py-2.5 font-semibold">{event.user_name}</td>
                    <td className="whitespace-nowrap px-3 py-2.5">{actionLabel(event)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-bold text-graphite">{event.bill_number || '-'}</td>
                    <td className="px-3 py-2.5 text-muted">{readable(event.details) || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} total={data?.total ?? 0} onChange={setPage} />
        </ListState>
      </SectionCard>
    </div>
  );
}
