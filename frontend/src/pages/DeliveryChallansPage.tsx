import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, Ban, ChevronLeft, ChevronRight, Eye, Pencil, Plus, Search, Truck } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { btnOutline, btnPrimary, Card, inputCls } from '../components/billing/ui';
import { ChallanViewer } from '../components/ChallanViewer';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { api } from '../services/api';
import type { ChallanListItem, ChallanStatus } from '../types/api';
import { hasPermission } from '../utils/access';
import { canEditChallan, canInvoiceChallan, CHALLAN_STATUS_LABEL, challanReasonLabel, rupees, STOCK_QUERIES } from '../utils/challans';
import { getApiErrorMessage } from '../utils/errors';
import { formatDate } from '../utils/format';

const PAGE_SIZE = 25;

const STATUS_STYLE: Record<ChallanStatus, string> = {
  open: 'border-[#C7D2FE] bg-[#EEF0F5] text-[#3730A3]',
  invoiced: 'border-[#A7E3C4] bg-[#ECFDF3] text-[#166534]',
  with_invoice: 'border-[#A7E3C4] bg-[#ECFDF3] text-[#166534]',
  cancelled: 'border-[#E2E8F0] bg-[#F1F5F9] text-[#64748B]',
};

export function DeliveryChallansPage() {
  const { user } = useAuth();
  const notify = useNotify();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canCreate = hasPermission(user?.role, 'bill_create');
  const canPrint = hasPermission(user?.role, 'bill_print');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ChallanStatus>('all');
  const [page, setPage] = useState(1);
  // The open challan is in the address (?view=12), so saving one can land straight on its printout.
  const [params, setParams] = useSearchParams();
  const viewingId = Number(params.get('view')) || 0;
  const setViewing = (id: number) => setParams(id ? { view: String(id) } : {}, { replace: true });
  const debouncedSearch = useDebouncedValue(search.trim(), 300);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['challans', debouncedSearch, statusFilter, page],
    queryFn: () =>
      api.getChallans({
        search: debouncedSearch || undefined,
        status_filter: statusFilter === 'all' ? undefined : statusFilter,
        page,
        page_size: PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
    refetchOnMount: true,
  });
  const { data: viewing, error: viewError } = useQuery({
    queryKey: ['challan', viewingId],
    queryFn: () => api.getChallan(viewingId),
    enabled: viewingId > 0,
    refetchOnMount: true,
  });

  const cancelChallan = useMutation({
    mutationFn: (c: ChallanListItem) => api.cancelChallan(c.id, 'Cancelled from the challan list'),
    onSuccess: (c) => {
      notify.success(`Cancelled delivery challan ${c.challan_number}. Any stock it took is back.`);
      queryClient.setQueryData(['challan', c.id], c);
      for (const key of ['challans', ...STOCK_QUERIES]) void queryClient.invalidateQueries({ queryKey: [key] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not cancel the challan')),
  });

  const challans = data?.items ?? [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtered = Boolean(debouncedSearch) || statusFilter !== 'all';
  const th = 'border-b border-[#E1E6EE] px-3 py-2';
  const td = 'border-b border-[#EEF1F5] px-3 py-2';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11.5px] text-[#64748B]">Transactions · Sales</p>
          <h1 className="mt-1 flex items-center gap-2 text-[21px] font-bold tracking-tight text-[#0F172A]">
            <Truck className="h-5 w-5 text-[#0F2147]" /> Delivery challans
          </h1>
          <p className="mt-0.5 text-[12px] text-[#64748B]">
            For goods given without an invoice. Saving a challan reduces stock but is not counted as a sale until you make an
            invoice. To make a challan from an invoice, open All Bills.
          </p>
        </div>
        {canCreate && (
          <button type="button" className={btnPrimary} onClick={() => navigate('/billing/challans/new')}>
            <Plus className="h-4 w-4" /> New challan
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {(
          [
            ['Open challans', String(data?.open_count ?? '–')],
            ['Value of goods on open challans', data ? `₹${rupees(data.open_value)}` : '–'],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="rounded-[6px] border border-[#DDE3EC] bg-white px-4 py-3">
            <p className="text-[11.5px] text-[#64748B]">{label}</p>
            <p className="mt-0.5 text-[18px] font-bold tabular-nums text-[#0F172A]">{value}</p>
          </div>
        ))}
      </div>

      <Card
        title={`Delivery challans (${total})`}
        aside={
          <div className="flex flex-wrap items-center gap-2 py-1.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
              <input
                aria-label="Search delivery challans"
                value={search}
                maxLength={100}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Challan, invoice, customer or order no."
                className={`${inputCls} h-8 w-72 pl-8`}
              />
            </div>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as 'all' | ChallanStatus);
                setPage(1);
              }}
              className={`${inputCls} h-8 !w-36`}
            >
              <option value="all">All statuses</option>
              {(Object.keys(CHALLAN_STATUS_LABEL) as ChallanStatus[]).map((s) => (
                <option key={s} value={s}>
                  {CHALLAN_STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#F3F5F9] text-left text-[11.5px] font-semibold text-[#334155]">
                <th className={`${th} pl-4`}>Challan no.</th>
                <th className={th}>Date</th>
                <th className={th}>Customer</th>
                <th className={th}>Reason</th>
                <th className={`${th} text-right`}>Value</th>
                <th className={th}>Status</th>
                <th className={`${th} pr-4 text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {challans.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-[#64748B]">
                    {isLoading ? (
                      'Loading delivery challans...'
                    ) : isError ? (
                      <>
                        Could not load the challans.{' '}
                        <button type="button" className="font-semibold underline" onClick={() => void refetch()}>
                          Try again
                        </button>
                      </>
                    ) : filtered ? (
                      'No challan matches this search.'
                    ) : (
                      'No delivery challans yet.'
                    )}
                  </td>
                </tr>
              ) : (
                challans.map((c) => (
                  <tr key={c.id} className="even:bg-[#FAFBFD]">
                    <td className={`${td} pl-4 font-semibold text-[#0F172A]`}>{c.challan_number}</td>
                    <td className={`${td} whitespace-nowrap`}>{formatDate(c.challan_date)}</td>
                    <td className={td}>
                      <span className="block font-medium text-[#0F172A]">{c.consignee_name}</span>
                      {c.order_ref_no && <span className="block text-[11px] text-[#64748B]">Order {c.order_ref_no}</span>}
                    </td>
                    <td className={td}>{challanReasonLabel(c.reason)}</td>
                    <td className={`${td} text-right font-semibold tabular-nums`}>₹{rupees(c.total_amount)}</td>
                    <td className={td}>
                      <span className={`rounded-[3px] border px-1.5 py-0.5 text-[10.5px] font-bold ${STATUS_STYLE[c.status]}`}>
                        {CHALLAN_STATUS_LABEL[c.status]}
                      </span>
                      {c.status === 'open' && !c.stock_posted && (
                        <span className="mt-0.5 block text-[11px] text-[#7A5600]" title="Saved before challans reduced stock. Its invoice will reduce it.">
                          Stock not reduced
                        </span>
                      )}
                      {c.converted_bill_number && <span className="mt-0.5 block text-[11px] text-[#64748B]">{c.converted_bill_number}</span>}
                    </td>
                    <td className={`${td} pr-4`}>
                      <div className="flex justify-end gap-1.5">
                        <button type="button" className={`${btnOutline} h-8 px-2.5`} onClick={() => setViewing(c.id)} title="View and print">
                          <Eye className="h-3.5 w-3.5" /> View
                        </button>
                        {canEditChallan(c.status) && canCreate && (
                          <>
                            <button type="button" className={`${btnOutline} h-8 px-2.5`} onClick={() => navigate(`/billing/challans/${c.id}/edit`)}>
                              <Pencil className="h-3.5 w-3.5" /> Edit
                            </button>
                            {canInvoiceChallan(c) && (
                              <button type="button" className={`${btnPrimary} h-8 px-2.5`} onClick={() => navigate(`/billing?challan=${c.id}`)}>
                                <ArrowRightLeft className="h-3.5 w-3.5" /> Make invoice
                              </button>
                            )}
                            <button
                              type="button"
                              className="rounded p-1.5 text-[#94A3B8] hover:bg-rose-50 hover:text-[#DC2626] disabled:opacity-50"
                              disabled={cancelChallan.isPending}
                              onClick={() => window.confirm(`Cancel delivery challan ${c.challan_number}?${c.stock_posted ? ' Its goods go back into stock.' : ''}`) && cancelChallan.mutate(c)}
                              title="Cancel challan"
                              aria-label={`Cancel delivery challan ${c.challan_number}`}
                            >
                              <Ban className="h-4 w-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="flex items-center justify-end gap-3 px-4 py-2.5 text-[12px] text-[#475569]">
            Page {page} of {pages}
            <button type="button" className={`${btnOutline} h-8 px-2`} disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button type="button" className={`${btnOutline} h-8 px-2`} disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Next page">
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </Card>

      {viewingId > 0 && viewError && (
        <p role="alert" className="text-[12.5px] text-[#DC2626]">
          {getApiErrorMessage(viewError, 'Could not open the challan')}
        </p>
      )}
      {viewingId > 0 && viewing && (
        <ChallanViewer challan={viewing.document} status={viewing.status} canPrint={canPrint} onClose={() => setViewing(0)} />
      )}
    </div>
  );
}
