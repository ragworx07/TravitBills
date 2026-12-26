import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Download,
  Eye,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { InvoiceCopyPicker, InvoiceFormatPicker, NoCopyChosen } from '../components/InvoiceCopyPicker';
import { downloadInvoicePdf, InvoicePDF, printInvoiceElement } from '../components/InvoicePDF';
import { PaymentsToReverse } from '../components/PaymentsToReverse';
import { SectionCard } from '../components/SectionCard';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { useCustomers } from '../hooks/useCustomers';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useInvoiceCopies } from '../hooks/useInvoiceCopies';
import { useInvoiceFormat } from '../hooks/useInvoiceFormat';
import { api } from '../services/api';
import type { Bill, PagedBillsResponse } from '../types/api';
import { hasPermission } from '../utils/access';
import { editBillPath, editBlockedReason } from '../utils/bills';
import { customerLabel, partyContact, partyLabel, partyName } from '../utils/customers';
import { getApiErrorMessage } from '../utils/errors';
import { printHtmlDocument } from '../utils/fileActions';
import { formatDate, localDateKey } from '../utils/format';
import { escapeHtml } from '../utils/sanitize';

function money(val: number | undefined | null) {
  return `₹${Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function AllBillsPage({ contextSection = 'billing' }: { contextSection?: 'billing' | 'finance' }) {
  const { user } = useAuth();
  const notify = useNotify();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [gstFilter, setGstFilter] = useState<'all' | 'gst' | 'non_gst'>('all');
  const [clientId, setClientId] = useState<string>('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [sortBy, setSortBy] = useState<'bill_date' | 'total_amount' | 'bill_number' | 'client_name'>('bill_date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const copies = useInvoiceCopies();
  const format = useInvoiceFormat();
  const [selectedBill, setSelectedBill] = useState<Bill | null>(null);
  const [paymentModalBill, setPaymentModalBill] = useState<Bill | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(localDateKey());
  const [payMode, setPayMode] = useState('Bank Transfer');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');

  const [cancelTarget, setCancelTarget] = useState<Bill | null>(null);
  const [cancelBlocked, setCancelBlocked] = useState(true);
  const [cancelReason, setCancelReason] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Bill | null>(null);
  const printRef = useRef<HTMLDivElement>(null);

  const canCreate = hasPermission(user?.role, 'bill_create');
  const canEdit = hasPermission(user?.role, 'bill_edit') && hasPermission(user?.role, 'tab_billing');
  const canPrint = hasPermission(user?.role, 'bill_print');
  const canPay = hasPermission(user?.role, 'bill_payment_record');
  const canCancel = hasPermission(user?.role, 'bill_cancel');
  const canDelete = hasPermission(user?.role, 'bill_delete');

  const customers = useCustomers();

  const { data: organization } = useQuery({
    queryKey: ['org-settings'],
    queryFn: api.getOrganizationSettings,
  });

  const debouncedSearch = useDebouncedValue(search, 250);
  const debouncedMinAmount = useDebouncedValue(minAmount, 250);
  const debouncedMaxAmount = useDebouncedValue(maxAmount, 250);

  const billsQuery = useQuery({
    queryKey: [
      'all-bills-paged',
      debouncedSearch,
      statusFilter,
      gstFilter,
      clientId,
      dateFrom,
      dateTo,
      debouncedMinAmount,
      debouncedMaxAmount,
      sortBy,
      sortDir,
      page,
    ],
    queryFn: () =>
      api.getBillsPaged({
        search: debouncedSearch.trim() || undefined,
        status_filter: statusFilter || undefined,
        is_gst: gstFilter === 'all' ? undefined : gstFilter === 'gst',
        client_id: clientId ? Number(clientId) : undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        min_amount: debouncedMinAmount ? Number(debouncedMinAmount) : undefined,
        max_amount: debouncedMaxAmount ? Number(debouncedMaxAmount) : undefined,
        sort_by: sortBy,
        sort_dir: sortDir,
        page,
        page_size: pageSize,
      }),
    // The rows on screen stay until the next page or filter result arrives.
    placeholderData: keepPreviousData,
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPaymentModalBill(null);
        setCancelTarget(null);
        setDeleteTarget(null);
        setSelectedBill(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const bills = billsQuery.data?.items ?? [];
  const totalCount = billsQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  const pageTotals = useMemo(() => {
    const active = bills.filter((b) => b.status !== 'cancelled');
    return {
      billed: active.reduce((s, b) => s + Number(b.total_amount || 0), 0),
      paid: active.reduce((s, b) => s + Number(b.paid_amount || 0), 0),
      balance: active.reduce((s, b) => s + Number(b.balance_amount || 0), 0),
    };
  }, [bills]);

  const paymentMutation = useMutation({
    mutationFn: () =>
      api.recordBillPayment(paymentModalBill!.id, {
        payment_date: payDate,
        amount: Number(payAmount),
        payment_mode: payMode,
        reference_no: payRef || undefined,
        notes: payNotes || undefined,
      }),
    onSuccess: (updated) => {
      notify.success(`Payment recorded for ${updated.bill_number}.`);
      setPaymentModalBill(null);
      if (selectedBill?.id === updated.id) setSelectedBill(updated);
      void queryClient.invalidateQueries({ queryKey: ['all-bills-paged'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-dashboard'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not record payment')),
  });

  const cancelMutation = useMutation({
    mutationFn: () => api.cancelBill(cancelTarget!.id, cancelReason.trim()),
    onSuccess: (updated) => {
      notify.success(`Invoice ${updated.bill_number} cancelled and stock reversed.`);
      setCancelTarget(null);
      setCancelReason('');
      if (selectedBill?.id === updated.id) setSelectedBill(updated);
      void queryClient.invalidateQueries({ queryKey: ['all-bills-paged'] });
      void queryClient.invalidateQueries({ queryKey: ['products-list'] });
      void queryClient.invalidateQueries({ queryKey: ['products-active'] });
      void queryClient.invalidateQueries({ queryKey: ['stock-movements'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-dashboard'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not cancel invoice')),
  });

  const deleteMutation = useMutation({
    mutationFn: (bill: Bill) => api.deleteCancelledBill(bill.id),
    onSuccess: (_, bill) => {
      notify.success(`Invoice ${bill.bill_number} deleted.`);
      setDeleteTarget(null);
      // The row goes at once; the lists are then checked against the server.
      queryClient.setQueriesData<PagedBillsResponse>({ queryKey: ['all-bills-paged'] }, (old) =>
        old?.items.some((b) => b.id === bill.id)
          ? { ...old, items: old.items.filter((b) => b.id !== bill.id), total: old.total - 1 }
          : old,
      );
      if (bills.length === 1 && page > 1) setPage(page - 1);
      void queryClient.invalidateQueries({ queryKey: ['all-bills-paged'] });
      void queryClient.invalidateQueries({ queryKey: ['report-sales'] });
      void queryClient.invalidateQueries({ queryKey: ['customer-transactions'] });
    },
    onError: (err) => {
      notify.error(getApiErrorMessage(err, 'Could not delete the invoice'));
      void queryClient.invalidateQueries({ queryKey: ['all-bills-paged'] });
    },
  });

  function openPaymentModal(bill: Bill) {
    setPaymentModalBill(bill);
    setPayAmount(String(Number(bill.balance_amount || 0).toFixed(2)));
    setPayDate(localDateKey());
    setPayMode('Bank Transfer');
    setPayRef('');
    setPayNotes('');
  }

  function clearFilters() {
    setSearch('');
    setStatusFilter('');
    setGstFilter('all');
    setClientId('');
    setDateFrom('');
    setDateTo('');
    setMinAmount('');
    setMaxAmount('');
    setPage(1);
  }

  function handlePrintRegister() {
    if (bills.length === 0) return;
    const rowsHtml = bills
      .map((bill) => {
        const typeLabel = bill.doc_type === 'credit_note' ? 'Credit Note' : bill.is_gst ? 'GST' : 'Non-GST';
        const balance = bill.status === 'cancelled' ? 0 : bill.balance_amount;
        return `<tr>
          <td><strong>${escapeHtml(bill.bill_number)}</strong></td>
          <td>${escapeHtml(formatDate(bill.bill_date))}</td>
          <td>${escapeHtml(partyLabel(bill.company_name, bill.client_name))}${bill.party_gstin ? `<div class="sub">GSTIN: ${escapeHtml(bill.party_gstin)}</div>` : ''}</td>
          <td>${escapeHtml(typeLabel)}</td>
          <td class="num">${escapeHtml(money(bill.subtotal))}</td>
          <td class="num">${escapeHtml(money(bill.tax_amount))}</td>
          <td class="num"><strong>${escapeHtml(money(bill.total_amount))}</strong></td>
          <td class="num">${escapeHtml(money(bill.paid_amount))}</td>
          <td class="num">${escapeHtml(money(balance))}</td>
          <td class="status">${escapeHtml(bill.status.toUpperCase())}</td>
        </tr>`;
      })
      .join('');

    const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>All Bills Register</title>
  <style>
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { font-family: Inter, system-ui, -apple-system, sans-serif; color: #0f172a; margin: 18px; }
    h1 { font-size: 18px; margin: 0 0 4px; color: #0f2147; }
    .meta { font-size: 11px; color: #64748b; margin-bottom: 12px; display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .totals { font-size: 11px; font-weight: 700; display: flex; gap: 14px; }
    table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
    th { background: #f1f5f9; color: #334155; text-align: left; padding: 6px 8px; border-bottom: 1.5px solid #cbd5e1; text-transform: uppercase; font-size: 9.5px; letter-spacing: 0.04em; }
    td { padding: 6px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    .num { text-align: right; white-space: nowrap; }
    .sub { font-size: 9px; color: #64748b; }
    .status { font-weight: 700; font-size: 9.5px; }
    @page { size: A4 landscape; margin: 10mm; }
  </style>
</head>
<body>
  <h1>All Bills Register</h1>
  <div class="meta">
    <span>Showing ${bills.length} of ${totalCount} invoice(s) (Page ${page} of ${totalPages})${dateFrom || dateTo ? ` &middot; Date: ${escapeHtml(dateFrom || 'Start')} to ${escapeHtml(dateTo || 'End')}` : ''}</span>
    <span class="totals">
      <span>Active Total: ${escapeHtml(money(pageTotals.billed))}</span>
      <span>Paid: ${escapeHtml(money(pageTotals.paid))}</span>
      <span>Balance: ${escapeHtml(money(pageTotals.balance))}</span>
    </span>
  </div>
  <table>
    <thead>
      <tr>
        <th>Invoice #</th>
        <th>Date</th>
        <th>Customer</th>
        <th>Type</th>
        <th class="num">Taxable / Sub</th>
        <th class="num">GST</th>
        <th class="num">Total</th>
        <th class="num">Paid</th>
        <th class="num">Balance</th>
        <th>Status</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body>
</html>`;

    void printHtmlDocument(html);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-clay">
            {contextSection === 'finance' ? 'Finance / All Bills' : 'Billing / All Bills'}
          </p>
          <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">All Bills Register</h1>
          <p className="text-sm text-muted">
            Shared invoice register across Billing and Finance. Search, filter, collect payments, cancel, or print GST/Non-GST documents.
          </p>
        </div>
        {canCreate && (
          <Link
            to="/billing"
            className="inline-flex items-center gap-2 rounded-xl bg-clay px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-graphite transition"
          >
            <Plus className="h-4 w-4" />
            New Bill
          </Link>
        )}
      </div>

      {/* Filters */}
      <SectionCard
        title="Search & Filters"
        action={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrintRegister}
              disabled={bills.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-bold text-graphite hover:bg-sand/40 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={clearFilters}
              className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-bold text-graphite hover:bg-sand/40"
            >
              Reset Filters
            </button>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
          <div className="relative xl:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted" />
            <input
              id="all-bills-search"
              name="billsSearch"
              aria-label="Search invoices"
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Invoice #, customer name, GSTIN..."
              className="w-full rounded-xl border border-line bg-white py-2 pl-9 pr-3 text-sm"
            />
          </div>

          <select
            value={clientId}
            onChange={(e) => {
              setClientId(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-line bg-white px-3 py-2 text-sm"
          >
            <option value="">All Customers</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {customerLabel(c)}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-line bg-white px-3 py-2 text-sm"
          >
            <option value="">All Statuses</option>
            <option value="unpaid">Unpaid</option>
            <option value="partial">Partial</option>
            <option value="paid">Paid</option>
            <option value="cancelled">Cancelled</option>
          </select>

          <select
            value={gstFilter}
            onChange={(e) => {
              setGstFilter(e.target.value as 'all' | 'gst' | 'non_gst');
              setPage(1);
            }}
            className="rounded-xl border border-line bg-white px-3 py-2 text-sm"
          >
            <option value="all">GST & Non-GST</option>
            <option value="gst">GST Invoices Only</option>
            <option value="non_gst">Non-GST Bills Only</option>
          </select>

          <div className="flex gap-2">
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="w-full rounded-xl border border-line bg-white px-2.5 py-2 text-sm"
            >
              <option value="bill_date">Sort: Date</option>
              <option value="total_amount">Sort: Amount</option>
              <option value="bill_number">Sort: Invoice #</option>
              <option value="client_name">Sort: Customer</option>
            </select>
            <button
              type="button"
              onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
              className="rounded-xl border border-line bg-white px-3 py-2 text-xs font-bold uppercase"
              title="Toggle Sort Order"
            >
              {sortDir}
            </button>
          </div>

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-line bg-white px-3 py-2 text-sm"
            aria-label="Date From"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-line bg-white px-3 py-2 text-sm"
            aria-label="Date To"
          />
          <input
            type="number"
            min="0"
            value={minAmount}
            onChange={(e) => {
              setMinAmount(e.target.value);
              setPage(1);
            }}
            placeholder="Min ₹ Amount"
            className="rounded-xl border border-line bg-white px-3 py-2 text-sm"
          />
          <input
            type="number"
            min="0"
            value={maxAmount}
            onChange={(e) => {
              setMaxAmount(e.target.value);
              setPage(1);
            }}
            placeholder="Max ₹ Amount"
            className="rounded-xl border border-line bg-white px-3 py-2 text-sm"
          />
        </div>
      </SectionCard>

      {/* Results Table */}
      <SectionCard
        title={`Invoices (${totalCount})`}
        action={
          <div className="flex flex-wrap gap-4 text-xs font-bold text-graphite">
            <span>Page Active Total: {money(pageTotals.billed)}</span>
            <span className="text-emerald-700">Paid: {money(pageTotals.paid)}</span>
            <span className="text-rose-700">Balance: {money(pageTotals.balance)}</span>
          </div>
        }
      >
        {billsQuery.isLoading ? (
          <div className="py-12 text-center text-sm text-muted">Loading invoices...</div>
        ) : billsQuery.isError ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-6 text-center text-sm text-rose-800">
            <p className="font-semibold">{getApiErrorMessage(billsQuery.error, 'Could not load invoices.')}</p>
            <button
              type="button"
              onClick={() => void billsQuery.refetch()}
              className="mt-3 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-700"
            >
              Retry
            </button>
          </div>
        ) : bills.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted">No invoices matched your filters.</div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-line bg-sand/30 text-xs uppercase tracking-wider text-muted">
                    <th className="px-3 py-2.5 font-bold">Invoice #</th>
                    <th className="px-3 py-2.5 font-bold">Date</th>
                    <th className="px-3 py-2.5 font-bold">Customer</th>
                    <th className="px-3 py-2.5 font-bold">Type</th>
                    <th className="px-3 py-2.5 font-bold text-right">Taxable / Sub</th>
                    <th className="px-3 py-2.5 font-bold text-right">GST</th>
                    <th className="px-3 py-2.5 font-bold text-right">Total</th>
                    <th className="px-3 py-2.5 font-bold text-right">Paid</th>
                    <th className="px-3 py-2.5 font-bold text-right">Balance</th>
                    <th className="px-3 py-2.5 font-bold">Status</th>
                    <th className="px-3 py-2.5 font-bold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60">
                  {bills.map((bill) => {
                    const statusBadge =
                      bill.status === 'paid'
                        ? 'bg-emerald-100 text-emerald-800'
                        : bill.status === 'partial'
                          ? 'bg-amber-100 text-amber-800'
                          : bill.status === 'cancelled'
                            ? 'bg-slate-200 text-slate-600 line-through'
                            : 'bg-rose-100 text-rose-800';
                    return (
                      <tr key={bill.id} className="hover:bg-sand/20">
                        <td className="px-3 py-2.5 font-bold text-graphite">{bill.bill_number}</td>
                        <td className="px-3 py-2.5 text-muted">{formatDate(bill.bill_date)}</td>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-graphite">{partyName(bill.company_name, bill.client_name)}</div>
                          {partyContact(bill.company_name, bill.client_name) && (
                            <div className="text-[11px] text-muted">{partyContact(bill.company_name, bill.client_name)}</div>
                          )}
                          {bill.party_gstin && <div className="text-[11px] text-muted">GSTIN: {bill.party_gstin}</div>}
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${
                              bill.is_gst ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {bill.doc_type === 'credit_note' ? 'Credit Note' : bill.is_gst ? 'GST' : 'Non-GST'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right">{money(bill.subtotal)}</td>
                        <td className="px-3 py-2.5 text-right">{money(bill.tax_amount)}</td>
                        <td className="px-3 py-2.5 text-right font-bold">{money(bill.total_amount)}</td>
                        <td className="px-3 py-2.5 text-right text-emerald-700">{money(bill.paid_amount)}</td>
                        <td className="px-3 py-2.5 text-right font-semibold text-rose-700">
                          {bill.status === 'cancelled' ? '₹0.00' : money(bill.balance_amount)}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${statusBadge}`}>
                            {bill.status}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => setSelectedBill(bill)}
                              className="rounded-lg p-1.5 text-graphite hover:bg-sand/60"
                              title="View & Print"
                            >
                              <Eye className="h-4 w-4" />
                            </button>
                            {canEdit && (
                              <button
                                type="button"
                                disabled={editBlockedReason(bill) !== null}
                                onClick={() => navigate(editBillPath(bill.id))}
                                className="rounded-lg p-1.5 text-graphite hover:bg-sand/60 disabled:cursor-not-allowed disabled:opacity-30"
                                title={editBlockedReason(bill) ?? 'Edit Invoice'}
                                aria-label={`Edit ${bill.bill_number}`}
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                            )}
                            {canPay && bill.status !== 'cancelled' && Number(bill.balance_amount) > 0 && (
                              <button
                                type="button"
                                onClick={() => openPaymentModal(bill)}
                                className="rounded-lg p-1.5 text-emerald-700 hover:bg-emerald-50"
                                title="Record Payment"
                              >
                                <CreditCard className="h-4 w-4" />
                              </button>
                            )}
                            {canCancel && bill.status !== 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCancelBlocked(true);
                                  setCancelTarget(bill);
                                }}
                                className="rounded-lg p-1.5 text-rose-700 hover:bg-rose-50"
                                title="Cancel Invoice"
                              >
                                <Ban className="h-4 w-4" />
                              </button>
                            )}
                            {canDelete && bill.status === 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(bill)}
                                className="rounded-lg p-1.5 text-rose-700 hover:bg-rose-50"
                                title="Delete Cancelled Invoice"
                                aria-label={`Delete ${bill.bill_number}`}
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs text-muted">
              <span>
                Page {page} of {totalPages} ({totalCount} total invoices)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-3 py-1.5 font-bold text-graphite disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-3 py-1.5 font-bold text-graphite disabled:opacity-40"
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </>
        )}
      </SectionCard>

      {/* Invoice Details & Print Modal */}
      {selectedBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-5xl rounded-2xl border border-line bg-white shadow-2xl max-h-[92vh] flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
              <div>
                <h3 className="text-lg font-bold text-graphite">Invoice {selectedBill.bill_number}</h3>
                {selectedBill.cancel_reason && (
                  <p className="text-xs font-semibold text-rose-700">Cancelled Reason: {selectedBill.cancel_reason}</p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canPrint && (
                  <>
                    <InvoiceCopyPicker />
                    <InvoiceFormatPicker />
                    <button
                      type="button"
                      disabled={!copies.length}
                      onClick={() => printRef.current && printInvoiceElement(printRef.current, selectedBill.bill_number)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-clay px-3 py-1.5 text-xs font-bold text-white hover:bg-graphite disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Printer className="h-3.5 w-3.5" /> Print
                    </button>
                    <button
                      type="button"
                      disabled={!copies.length}
                      onClick={() => printRef.current && downloadInvoicePdf(printRef.current, `${selectedBill.bill_number}.pdf`).catch(() => notify.error('The PDF could not be made. Try again, or use Print and choose Save as PDF.'))}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3 py-1.5 text-xs font-bold text-graphite hover:bg-sand/40 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" /> Download PDF
                    </button>
                  </>
                )}
                {canEdit && !editBlockedReason(selectedBill) && (
                  <button
                    type="button"
                    onClick={() => navigate(editBillPath(selectedBill.id))}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3 py-1.5 text-xs font-bold text-graphite hover:bg-sand/40"
                  >
                    <Pencil className="h-3.5 w-3.5" /> Edit
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedBill(null)}
                  className="rounded-lg p-1.5 text-muted hover:bg-sand/40"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="overflow-y-auto p-5 bg-slate-50">
              {copies.length ? (
                <InvoicePDF ref={printRef} bill={selectedBill} organization={organization} copies={copies} format={format} />
              ) : (
                <NoCopyChosen />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Record Payment Modal */}
      {paymentModalBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-line bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-graphite">Record Customer Payment</h3>
              <button type="button" onClick={() => setPaymentModalBill(null)} className="text-muted">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-muted">
              Invoice <strong>{paymentModalBill.bill_number}</strong> — Balance Due:{' '}
              <strong className="text-rose-700">{money(paymentModalBill.balance_amount)}</strong>
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-graphite mb-1">Amount (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-graphite mb-1">Payment Date</label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-graphite mb-1">Mode</label>
                  <select
                    value={payMode}
                    onChange={(e) => setPayMode(e.target.value)}
                    className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                  >
                    <option value="Cash">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Card">Card</option>
                    <option value="Cheque">Cheque</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-graphite mb-1">Reference #</label>
                <input
                  type="text"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="UTR / Cheque / Receipt #"
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-graphite mb-1">Notes</label>
                <input
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPaymentModalBill(null)}
                className="rounded-xl border border-line px-4 py-2 text-xs font-bold"
              >
                Close
              </button>
              <button
                type="button"
                disabled={
                  paymentMutation.isPending ||
                  !(Number(payAmount) > 0) ||
                  Number(payAmount) > Number(paymentModalBill.balance_amount || 0) + 0.01
                }
                onClick={() => paymentMutation.mutate()}
                className="rounded-xl bg-clay px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {paymentMutation.isPending ? 'Saving...' : 'Save Payment'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Cancelled Invoice Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-invoice-title"
            className="w-full max-w-md rounded-2xl border border-line bg-white p-5 shadow-2xl space-y-4"
          >
            <h3 id="delete-invoice-title" className="text-lg font-bold text-rose-700">
              Delete Invoice {deleteTarget.bill_number}?
            </h3>
            <p className="text-sm text-graphite">
              {partyName(deleteTarget.company_name, deleteTarget.client_name)} · {formatDate(deleteTarget.bill_date)} ·{' '}
              {money(deleteTarget.total_amount)}
            </p>
            <p className="text-xs text-muted">
              It will disappear from All Bills, reports and the customer's account, and cannot be brought back from the
              app. The audit log keeps a record, and the number will not be used again.
            </p>
            {deleteTarget.is_gst && (
              <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-900">
                This is a GST document. Cancelled numbers are still counted in GSTR-1 (documents issued), so save its PDF
                and tell your accountant before deleting.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl border border-line px-4 py-2 text-xs font-bold"
              >
                Keep Invoice
              </button>
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate(deleteTarget)}
                className="rounded-xl bg-rose-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {deleteMutation.isPending ? 'Deleting...' : 'Delete Invoice'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel Invoice Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-line bg-white p-5 shadow-2xl space-y-4">
            <h3 className="text-lg font-bold text-rose-700">Cancel Invoice {cancelTarget.bill_number}?</h3>
            <p className="text-xs text-muted">
              Cancelling reverses any posted inventory deductions cleanly with stock movement audit records. Financial history is preserved.
            </p>
            <PaymentsToReverse
              key={cancelTarget.id}
              kind="sale"
              billId={cancelTarget.id}
              canReverse={canPay}
              onBlockedChange={setCancelBlocked}
            />
            <div>
              <label className="block text-xs font-bold text-graphite mb-1">Cancellation Reason *</label>
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Reason for cancellation"
                className="w-full rounded-xl border border-line px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setCancelTarget(null);
                  setCancelReason('');
                }}
                className="rounded-xl border border-line px-4 py-2 text-xs font-bold"
              >
                Keep Invoice
              </button>
              <button
                type="button"
                disabled={cancelBlocked || cancelMutation.isPending || cancelReason.trim().length < 2}
                onClick={() => cancelMutation.mutate()}
                className="rounded-xl bg-rose-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {cancelMutation.isPending ? 'Cancelling...' : 'Confirm Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
