import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, Ban, ClipboardList, Download, Eye, Pencil, Plus, Printer, Search, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { InvoiceFormatPicker } from '../components/InvoiceCopyPicker';
import { downloadInvoicePdf, InvoicePDF, printInvoiceElement } from '../components/InvoicePDF';
import { btnOutline, btnPrimary, Card, inputCls } from '../components/billing/ui';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useInvoiceFormat } from '../hooks/useInvoiceFormat';
import { api } from '../services/api';
import type { Quotation, QuotationStatus } from '../types/api';
import { hasPermission } from '../utils/access';
import { getApiErrorMessage } from '../utils/errors';
import { formatDate, localDateKey } from '../utils/format';

const money = (v: number | null | undefined) =>
  `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const STATUS_STYLE: Record<QuotationStatus, string> = {
  open: 'border-[#C7D2FE] bg-[#EEF0F5] text-[#3730A3]',
  converted: 'border-[#A7E3C4] bg-[#ECFDF3] text-[#166534]',
  cancelled: 'border-[#E2E8F0] bg-[#F1F5F9] text-[#64748B]',
};

/** Open quotations past their validity date are shown as expired (they can still be converted). */
function statusLabel(q: Quotation, today: string) {
  if (q.status === 'open' && q.valid_until && q.valid_until < today) return 'Expired';
  return q.status === 'open' ? 'Open' : q.status === 'converted' ? 'Converted' : 'Cancelled';
}

export function QuotationsPage() {
  const { user } = useAuth();
  const notify = useNotify();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canCreate = hasPermission(user?.role, 'bill_create');
  const canPrint = hasPermission(user?.role, 'bill_print');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | QuotationStatus>('all');
  const [viewing, setViewing] = useState<Quotation | null>(null);
  const printRef = useRef<HTMLDivElement>(null);
  const format = useInvoiceFormat();
  const debouncedSearch = useDebouncedValue(search, 300);
  const today = localDateKey();

  const { data: organization } = useQuery({ queryKey: ['org-settings'], queryFn: api.getOrganizationSettings });
  const { data: quotations = [], isLoading } = useQuery({
    queryKey: ['quotations', debouncedSearch, statusFilter],
    queryFn: () =>
      api.getQuotations({
        search: debouncedSearch.trim() || undefined,
        status_filter: statusFilter === 'all' ? undefined : statusFilter,
      }),
  });

  const summary = useMemo(() => {
    const open = quotations.filter((q) => q.status === 'open');
    return {
      openCount: open.length,
      openValue: open.reduce((s, q) => s + Number(q.total_amount || 0), 0),
      converted: quotations.filter((q) => q.status === 'converted').length,
    };
  }, [quotations]);

  const cancelQuote = useMutation({
    mutationFn: (q: Quotation) => api.cancelQuotation(q.id, 'Cancelled from the quotations list'),
    onSuccess: (q) => {
      notify.success(`Cancelled quotation ${q.quotation_number}.`);
      void queryClient.invalidateQueries({ queryKey: ['quotations'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not cancel the quotation')),
  });

  const open = (q: Quotation, mode: 'edit' | 'convert') => navigate(`/billing?quotation=${q.id}&mode=${mode}`);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11.5px] text-[#64748B]">Transactions · Sales</p>
          <h1 className="mt-1 flex items-center gap-2 text-[21px] font-bold tracking-tight text-[#0F172A]">
            <ClipboardList className="h-5 w-5 text-[#0F2147]" /> Quotations
          </h1>
          <p className="mt-0.5 text-[12px] text-[#64748B]">
            Price offers for customers. They do not reduce stock or count as sales until you convert them into an invoice.
          </p>
        </div>
        {canCreate && (
          <button type="button" className={btnPrimary} onClick={() => navigate('/billing?quotation=new')}>
            <Plus className="h-4 w-4" /> New quotation
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {(
          [
            ['Open quotations', String(summary.openCount)],
            ['Value of open quotations', money(summary.openValue)],
            ['Converted to invoices', String(summary.converted)],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="rounded-[6px] border border-[#DDE3EC] bg-white px-4 py-3">
            <p className="text-[11.5px] text-[#64748B]">{label}</p>
            <p className="mt-0.5 text-[18px] font-bold tabular-nums text-[#0F172A]">{value}</p>
          </div>
        ))}
      </div>

      <Card
        title={`Quotations (${quotations.length})`}
        aside={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
              <input
                aria-label="Search quotations"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Number or customer"
                className={`${inputCls} h-8 w-56 pl-8`}
              />
            </div>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | QuotationStatus)}
              className={`${inputCls} h-8 !w-36`}
            >
              <option value="all">All statuses</option>
              <option value="open">Open</option>
              <option value="converted">Converted</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#F3F5F9] text-left text-[11.5px] font-semibold text-[#334155]">
                <th className="border-b border-[#E1E6EE] px-4 py-2">Quotation no.</th>
                <th className="border-b border-[#E1E6EE] px-3 py-2">Date</th>
                <th className="border-b border-[#E1E6EE] px-3 py-2">Customer</th>
                <th className="border-b border-[#E1E6EE] px-3 py-2">Valid until</th>
                <th className="border-b border-[#E1E6EE] px-3 py-2 text-right">Amount</th>
                <th className="border-b border-[#E1E6EE] px-3 py-2">Status</th>
                <th className="border-b border-[#E1E6EE] px-4 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-[#64748B]">
                    Loading quotations...
                  </td>
                </tr>
              ) : quotations.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-[#64748B]">
                    No quotations yet. Choose <b>Quotation</b> on the Sales Invoice screen to create one.
                  </td>
                </tr>
              ) : (
                quotations.map((q) => {
                  const label = statusLabel(q, today);
                  const isOpen = q.status === 'open';
                  return (
                    <tr key={q.id} className="even:bg-[#FAFBFD]">
                      <td className="border-b border-[#EEF1F5] px-4 py-2 font-semibold text-[#0F172A]">{q.quotation_number}</td>
                      <td className="border-b border-[#EEF1F5] px-3 py-2">{formatDate(q.quotation_date)}</td>
                      <td className="border-b border-[#EEF1F5] px-3 py-2">
                        <span className="block font-medium text-[#0F172A]">{q.company_name || q.client_name}</span>
                        {q.company_name && q.company_name !== q.client_name && (
                          <span className="block text-[11px] text-[#64748B]">{q.client_name}</span>
                        )}
                      </td>
                      <td className="border-b border-[#EEF1F5] px-3 py-2">{q.valid_until ? formatDate(q.valid_until) : '—'}</td>
                      <td className="border-b border-[#EEF1F5] px-3 py-2 text-right font-semibold tabular-nums">
                        {money(q.total_amount)}
                      </td>
                      <td className="border-b border-[#EEF1F5] px-3 py-2">
                        <span
                          className={`rounded-[3px] border px-1.5 py-0.5 text-[10.5px] font-bold ${
                            label === 'Expired' ? 'border-[#F2C94C] bg-[#FFF8E1] text-[#8A6100]' : STATUS_STYLE[q.status]
                          }`}
                        >
                          {label}
                        </span>
                      </td>
                      <td className="border-b border-[#EEF1F5] px-4 py-1.5">
                        <div className="flex justify-end gap-1.5">
                          <button type="button" className={`${btnOutline} h-8 px-2.5`} onClick={() => setViewing(q)} title="View and print">
                            <Eye className="h-3.5 w-3.5" /> View
                          </button>
                          {isOpen && canCreate && (
                            <>
                              <button type="button" className={`${btnOutline} h-8 px-2.5`} onClick={() => open(q, 'edit')} title="Edit quotation">
                                <Pencil className="h-3.5 w-3.5" /> Edit
                              </button>
                              <button
                                type="button"
                                className={`${btnPrimary} h-8 px-2.5`}
                                onClick={() => open(q, 'convert')}
                                title="Turn this quotation into an invoice"
                              >
                                <ArrowRightLeft className="h-3.5 w-3.5" /> Convert to invoice
                              </button>
                              <button
                                type="button"
                                className="rounded p-1.5 text-[#94A3B8] hover:bg-rose-50 hover:text-[#DC2626]"
                                onClick={() => window.confirm(`Cancel quotation ${q.quotation_number}?`) && cancelQuote.mutate(q)}
                                title="Cancel quotation"
                                aria-label={`Cancel quotation ${q.quotation_number}`}
                              >
                                <Ban className="h-4 w-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {viewing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-[6px] border border-[#DDE3EC] bg-white shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7EBF1] px-5 py-3">
              <div>
                <p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#3730A3]">Quotation · {statusLabel(viewing, today)}</p>
                <h3 className="text-[16px] font-bold text-[#0F172A]">{viewing.quotation_number}</h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canPrint && (
                  <>
                    <InvoiceFormatPicker />
                    <button
                      type="button"
                      className={btnPrimary}
                      onClick={() => printRef.current && printInvoiceElement(printRef.current, viewing.quotation_number)}
                    >
                      <Printer className="h-4 w-4" /> Print
                    </button>
                    <button
                      type="button"
                      className={btnOutline}
                      onClick={() => printRef.current && downloadInvoicePdf(printRef.current, `${viewing.quotation_number}.pdf`).catch(() => notify.error('The PDF could not be made. Try again, or use Print and choose Save as PDF.'))}
                    >
                      <Download className="h-4 w-4" /> PDF
                    </button>
                  </>
                )}
                <button type="button" onClick={() => setViewing(null)} className="rounded p-1.5 text-[#64748B] hover:bg-[#F1F5F9]" aria-label="Close">
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="overflow-y-auto bg-[#EEF1F5] p-5">
              <InvoicePDF ref={printRef} bill={viewing.document} organization={organization} format={format} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
