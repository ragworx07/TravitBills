import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CreditCard, Plus, Printer, Search, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';

import { PaymentsToReverse } from '../components/PaymentsToReverse';
import { SectionCard } from '../components/SectionCard';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { api } from '../services/api';
import type { OrganizationSettings, PurchaseBill, SupplyType } from '../types/api';
import { hasPermission } from '../utils/access';
import { getApiErrorMessage } from '../utils/errors';
import { printHtmlDocument } from '../utils/fileActions';
import { formatDate, localDateKey } from '../utils/format';
import { printReportDocument } from '../utils/printTable';
import { escapeHtml } from '../utils/sanitize';
import { DOCUMENT_FONT, documentFontCss } from '../brand/documentFonts';
import { documentLogoUri } from '../brand/SnbLogo';

function money(val: number | undefined | null) {
  return `₹${Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

interface PurchaseLine {
  key: string;
  product_id: number | null;
  description: string;
  hsn_code: string;
  unit: string;
  quantity: number;
  purchase_price: number;
  discount_percent: number;
  tax_rate: number;
}

export function PurchaseBillsPage() {
  const { user } = useAuth();
  const notify = useNotify();
  const queryClient = useQueryClient();

  const canCreate = hasPermission(user?.role, 'purchase_create');
  const canPay = hasPermission(user?.role, 'purchase_payment_record');
  const canCancel = hasPermission(user?.role, 'purchase_cancel');

  const [search, setSearch] = useState('');
  const [supplierFilter, setSupplierFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const [supplierId, setSupplierId] = useState<string>('');
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(localDateKey());
  const [dueDate, setDueDate] = useState('');
  const [isGst, setIsGst] = useState(true);
  const [supplyType, setSupplyType] = useState<SupplyType>('intra_state');
  const [billDiscount, setBillDiscount] = useState(0);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<PurchaseLine[]>([]);

  const [payBill, setPayBill] = useState<PurchaseBill | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(localDateKey());
  const [payMode, setPayMode] = useState('Bank Transfer');
  const [payRef, setPayRef] = useState('');

  const [cancelBill, setCancelBill] = useState<PurchaseBill | null>(null);
  const [cancelBlocked, setCancelBlocked] = useState(true);
  const [cancelReason, setCancelReason] = useState('');

  const debouncedSearch = useDebouncedValue(search, 250);

  const { data: purchaseBills = [], isLoading } = useQuery({
    queryKey: ['purchase-bills-list', debouncedSearch, supplierFilter],
    queryFn: () =>
      api.getPurchaseBills({
        search: debouncedSearch.trim() || undefined,
        supplier_id: supplierFilter ? Number(supplierFilter) : undefined,
      }),
  });

  const { data: suppliers = [] } = useQuery({
    queryKey: ['suppliers-active'],
    queryFn: () => api.getSuppliers({ active_only: true }),
  });

  const { data: products = [] } = useQuery({
    queryKey: ['products-active'],
    queryFn: () => api.getProducts({ active_only: true }),
  });

  const estimatedTotal = useMemo(() => {
    let sub = 0;
    let tax = 0;
    for (const l of lines) {
      const gross = Math.max(0, l.quantity) * Math.max(0, l.purchase_price);
      const disc = (gross * Math.min(100, Math.max(0, l.discount_percent))) / 100;
      const net = Math.max(0, gross - disc);
      sub += net;
      if (isGst) tax += (net * Math.max(0, l.tax_rate)) / 100;
    }
    return Math.max(0, sub - Math.max(0, billDiscount) + tax);
  }, [lines, isGst, billDiscount]);

  const createMutation = useMutation({
    mutationFn: () =>
      api.createPurchaseBill({
        supplier_id: Number(supplierId),
        supplier_invoice_no: supplierInvoiceNo.trim(),
        purchase_date: purchaseDate,
        due_date: dueDate || undefined,
        is_gst: isGst,
        supply_type: supplyType,
        discount_amount: Number(billDiscount || 0),
        auto_round: true,
        notes: notes.trim() || undefined,
        items: lines.map((l) => ({
          product_id: l.product_id,
          description: l.description.trim(),
          hsn_code: l.hsn_code.trim() || undefined,
          unit: l.unit || 'pcs',
          quantity: Number(l.quantity),
          purchase_price: Number(l.purchase_price),
          discount_percent: Number(l.discount_percent || 0),
          tax_rate: isGst ? Number(l.tax_rate || 0) : 0,
        })),
      }),
    onSuccess: (created) => {
      notify.success(`Purchase bill ${created.bill_number} saved and inventory stock updated.`);
      setCreateOpen(false);
      setSupplierInvoiceNo('');
      setNotes('');
      setLines([]);
      setBillDiscount(0);
      void queryClient.invalidateQueries({ queryKey: ['purchase-bills-list'] });
      void queryClient.invalidateQueries({ queryKey: ['products-list'] });
      void queryClient.invalidateQueries({ queryKey: ['products-active'] });
      void queryClient.invalidateQueries({ queryKey: ['stock-movements'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['suppliers-ledger'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not save purchase bill')),
  });

  const payMutation = useMutation({
    mutationFn: () =>
      api.recordPurchasePayment(payBill!.id, {
        payment_date: payDate,
        amount: Number(payAmount),
        payment_mode: payMode,
        reference_no: payRef || undefined,
      }),
    onSuccess: (updated) => {
      notify.success(`Supplier payment recorded for ${updated.bill_number}.`);
      setPayBill(null);
      void queryClient.invalidateQueries({ queryKey: ['purchase-bills-list'] });
      void queryClient.invalidateQueries({ queryKey: ['suppliers-ledger'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not record payment')),
  });

  const cancelMutation = useMutation({
    mutationFn: () => api.cancelPurchaseBill(cancelBill!.id, cancelReason.trim()),
    onSuccess: (updated) => {
      notify.success(`Purchase bill ${updated.bill_number} cancelled and stock reversed.`);
      setCancelBill(null);
      setCancelReason('');
      void queryClient.invalidateQueries({ queryKey: ['purchase-bills-list'] });
      void queryClient.invalidateQueries({ queryKey: ['products-list'] });
      void queryClient.invalidateQueries({ queryKey: ['products-active'] });
      void queryClient.invalidateQueries({ queryKey: ['stock-movements'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-dashboard'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not cancel purchase bill')),
  });

  function addProductRow(productIdValue: string) {
    const prod = products.find((p) => p.id === Number(productIdValue));
    if (!prod) return;
    setLines((prev) => [
      ...prev,
      {
        key: `${prod.id}-${Date.now()}-${Math.random()}`,
        product_id: prod.id,
        description: prod.name,
        hsn_code: prod.hsn_code || '',
        unit: prod.unit || 'pcs',
        quantity: 1,
        purchase_price: Number(prod.purchase_price || 0),
        discount_percent: 0,
        tax_rate: Number(prod.tax_rate || 0),
      },
    ]);
  }

  function printPurchaseVoucher(pb: PurchaseBill) {
    const rowsHtml = pb.items
      .map(
        (it, idx) => `
      <tr>
        <td style="border:1px solid #cbd5e1;padding:6px;">${idx + 1}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;">${escapeHtml(it.description)}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${escapeHtml(it.quantity)} ${escapeHtml(it.unit)}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">₹${Number(it.purchase_price).toFixed(2)}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">₹${Number(it.amount).toFixed(2)}</td>
      </tr>`,
      )
      .join('');
    const organization = queryClient.getQueryData<OrganizationSettings>(['org-settings']);
    printHtmlDocument(`<!doctype html><html><head><title>${escapeHtml(pb.bill_number)}</title><style>${documentFontCss()}</style></head>
    <body style="font-family:${DOCUMENT_FONT};font-size:12px;padding:24px;">
      <div style="border-bottom:2px solid #111;padding-bottom:14px;">
        <img src="${escapeHtml(documentLogoUri(organization))}" alt="" style="width:170px;max-height:64px;object-fit:contain;" />
      </div>
      <h2 style="font-size:18px;font-weight:600;">Purchase Bill Voucher: ${escapeHtml(pb.bill_number)}</h2>
      <p><strong>Supplier:</strong> ${escapeHtml(pb.supplier_name)} | <strong>Supplier Inv #:</strong> ${escapeHtml(pb.supplier_invoice_no || '-')}</p>
      <p><strong>Purchase Date:</strong> ${escapeHtml(formatDate(pb.purchase_date))} | <strong>Status:</strong> ${escapeHtml(pb.status.toUpperCase())}</p>
      <table style="width:100%;border-collapse:collapse;margin-top:14px;">
        <thead><tr style="background:#f1f5f9;">
          <th style="border:1px solid #cbd5e1;padding:6px;">#</th>
          <th style="border:1px solid #cbd5e1;padding:6px;text-align:left;">Item</th>
          <th style="border:1px solid #cbd5e1;padding:6px;text-align:right;">Qty</th>
          <th style="border:1px solid #cbd5e1;padding:6px;text-align:right;">Rate</th>
          <th style="border:1px solid #cbd5e1;padding:6px;text-align:right;">Taxable Amount</th>
        </tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <h3 style="text-align:right;margin-top:16px;">Total: ${escapeHtml(money(pb.total_amount))} (Tax: ${escapeHtml(money(pb.tax_amount))})</h3>
    </body></html>`);
  }

  function handlePrintPurchaseRegister() {
    if (purchaseBills.length === 0) return;
    void printReportDocument({
      title: 'Purchase Bills Register',
      subtitle: `${purchaseBills.length} bill(s)`,
      sections: [
        {
          headers: ['Ref #', 'Supplier Inv #', 'Date', 'Supplier', 'Subtotal', 'GST ITC', 'Total', 'Balance', 'Status'],
          alignRightCols: [4, 5, 6, 7],
          rows: purchaseBills.map((pb) => [
            pb.bill_number,
            pb.supplier_invoice_no || '-',
            formatDate(pb.purchase_date),
            pb.supplier_name,
            money(pb.subtotal),
            money(pb.tax_amount),
            money(pb.total_amount),
            pb.status === 'cancelled' ? money(0) : money(pb.balance_amount),
            pb.status.toUpperCase(),
          ]),
        },
      ],
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-clay">Inventory Management / Purchases</p>
          <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">Purchase Bills</h1>
          <p className="text-sm text-muted">
            Record supplier purchases, verify GST input tax credit, prevent duplicate supplier invoice entries, and atomically update stock.
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-clay px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-graphite transition"
          >
            <Plus className="h-4 w-4" />
            New Purchase Bill
          </button>
        )}
      </div>

      <SectionCard
        title={`Purchase Bills (${purchaseBills.length})`}
        action={
          <div className="flex flex-wrap gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-muted" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ref #, supplier inv #..."
                className="rounded-xl border border-line bg-white py-1.5 pl-8 pr-3 text-xs"
              />
            </div>
            <select
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value)}
              className="rounded-xl border border-line bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All Suppliers</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handlePrintPurchaseRegister}
              disabled={purchaseBills.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-2.5 py-1.5 text-xs font-bold text-graphite hover:bg-sand/40 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" /> Print
            </button>
          </div>
        }
      >
        {isLoading ? (
          <p className="py-10 text-center text-sm text-muted">Loading purchase bills...</p>
        ) : purchaseBills.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">No purchase bills recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-sand/30 uppercase tracking-wider text-muted">
                  <th className="px-3 py-2.5 font-bold">Ref #</th>
                  <th className="px-3 py-2.5 font-bold">Supplier Inv #</th>
                  <th className="px-3 py-2.5 font-bold">Date</th>
                  <th className="px-3 py-2.5 font-bold">Supplier</th>
                  <th className="px-3 py-2.5 font-bold text-right">Subtotal</th>
                  <th className="px-3 py-2.5 font-bold text-right">GST ITC</th>
                  <th className="px-3 py-2.5 font-bold text-right">Total</th>
                  <th className="px-3 py-2.5 font-bold text-right">Balance</th>
                  <th className="px-3 py-2.5 font-bold">Status</th>
                  <th className="px-3 py-2.5 font-bold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {purchaseBills.map((pb) => (
                  <tr key={pb.id} className="hover:bg-sand/20">
                    <td className="px-3 py-2.5 font-bold text-graphite">{pb.bill_number}</td>
                    <td className="px-3 py-2.5 font-semibold">{pb.supplier_invoice_no}</td>
                    <td className="px-3 py-2.5 text-muted">{formatDate(pb.purchase_date)}</td>
                    <td className="px-3 py-2.5">{pb.supplier_name}</td>
                    <td className="px-3 py-2.5 text-right">{money(pb.subtotal)}</td>
                    <td className="px-3 py-2.5 text-right">{money(pb.tax_amount)}</td>
                    <td className="px-3 py-2.5 text-right font-bold">{money(pb.total_amount)}</td>
                    <td className="px-3 py-2.5 text-right font-semibold text-rose-700">
                      {pb.status === 'cancelled' ? '₹0.00' : money(pb.balance_amount)}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          pb.status === 'paid'
                            ? 'bg-emerald-100 text-emerald-800'
                            : pb.status === 'cancelled'
                              ? 'bg-slate-200 text-slate-600'
                              : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {pb.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => printPurchaseVoucher(pb)}
                          className="rounded-lg p-1.5 text-graphite hover:bg-sand/60"
                          title="Print Voucher"
                        >
                          <Printer className="h-3.5 w-3.5" />
                        </button>
                        {canPay && pb.status !== 'cancelled' && Number(pb.balance_amount) > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setPayBill(pb);
                              setPayAmount(String(Number(pb.balance_amount).toFixed(2)));
                              setPayDate(localDateKey());
                              setPayRef('');
                            }}
                            className="rounded-lg p-1.5 text-emerald-700 hover:bg-emerald-50"
                            title="Record Supplier Payment"
                          >
                            <CreditCard className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canCancel && pb.status !== 'cancelled' && (
                          <button
                            type="button"
                            onClick={() => {
                              setCancelBlocked(true);
                              setCancelBill(pb);
                            }}
                            className="rounded-lg p-1.5 text-rose-700 hover:bg-rose-50"
                            title="Cancel & Reverse Stock"
                          >
                            <Ban className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {/* Create Purchase Bill Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-4xl rounded-2xl border border-line bg-white p-5 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-graphite">New Purchase Bill</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-muted">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-graphite">Supplier *</label>
                <select
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                >
                  <option value="">Select Supplier...</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} {s.gst_number ? `(${s.gst_number})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Supplier Invoice # *</label>
                <input
                  type="text"
                  value={supplierInvoiceNo}
                  onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                  placeholder="SUP-INV-001"
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Purchase Date</label>
                <input
                  type="date"
                  value={purchaseDate}
                  onChange={(e) => setPurchaseDate(e.target.value)}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Due Date</label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">GST Bill?</label>
                <select
                  value={isGst ? 'yes' : 'no'}
                  onChange={(e) => setIsGst(e.target.value === 'yes')}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                >
                  <option value="yes">Yes (GST Input)</option>
                  <option value="no">No (Non-GST)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Supply Type</label>
                <select
                  value={supplyType}
                  onChange={(e) => setSupplyType(e.target.value as SupplyType)}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                >
                  <option value="intra_state">Intrastate</option>
                  <option value="inter_state">Interstate</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Add Product</label>
                <select
                  value=""
                  onChange={(e) => addProductRow(e.target.value)}
                  className="w-full rounded-xl border border-clay/60 bg-sand/20 px-3 py-2 text-sm font-semibold"
                >
                  <option value="">+ Pick product...</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (Stock: {p.current_stock} {p.unit})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {lines.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-line bg-sand/30 uppercase text-muted">
                      <th className="px-2 py-2">Product</th>
                      <th className="px-2 py-2 w-20">Qty</th>
                      <th className="px-2 py-2 w-28">Purchase Rate</th>
                      <th className="px-2 py-2 w-20">Disc %</th>
                      {isGst && <th className="px-2 py-2 w-20">GST %</th>}
                      <th className="px-2 py-2 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/60">
                    {lines.map((l) => (
                      <tr key={l.key}>
                        <td className="px-2 py-2 font-semibold">{l.description}</td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min="0.001"
                            step="0.01"
                            value={l.quantity}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((x) => (x.key === l.key ? { ...x, quantity: Number(e.target.value) } : x)),
                              )
                            }
                            className="w-full rounded-lg border border-line px-2 py-1 text-right"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={l.purchase_price}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((x) => (x.key === l.key ? { ...x, purchase_price: Number(e.target.value) } : x)),
                              )
                            }
                            className="w-full rounded-lg border border-line px-2 py-1 text-right"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min="0"
                            max="100"
                            value={l.discount_percent}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((x) => (x.key === l.key ? { ...x, discount_percent: Number(e.target.value) } : x)),
                              )
                            }
                            className="w-full rounded-lg border border-line px-2 py-1 text-right"
                          />
                        </td>
                        {isGst && (
                          <td className="px-2 py-2">
                            <input
                              type="number"
                              min="0"
                              max="28"
                              value={l.tax_rate}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((x) => (x.key === l.key ? { ...x, tax_rate: Number(e.target.value) } : x)),
                                )
                              }
                              className="w-full rounded-lg border border-line px-2 py-1 text-right"
                            />
                          </td>
                        )}
                        <td className="px-2 py-2">
                          <button
                            type="button"
                            onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}
                            className="text-rose-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
              <div className="flex items-center gap-3">
                <label className="text-xs font-bold text-graphite">Bill Discount ₹</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={billDiscount}
                  onChange={(e) => setBillDiscount(Number(e.target.value) || 0)}
                  className="w-28 rounded-xl border border-line px-3 py-1.5 text-sm text-right"
                />
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional notes"
                  className="rounded-xl border border-line px-3 py-1.5 text-sm"
                />
              </div>
              <div className="flex items-center gap-3">
                <span className="text-sm font-extrabold text-graphite">Estimated Total: {money(estimatedTotal)}</span>
                <button
                  type="button"
                  disabled={
                    createMutation.isPending ||
                    !supplierId ||
                    !supplierInvoiceNo.trim() ||
                    lines.length === 0
                  }
                  onClick={() => createMutation.mutate()}
                  className="rounded-xl bg-clay px-5 py-2 text-xs font-bold text-white disabled:opacity-50"
                >
                  {createMutation.isPending ? 'Saving...' : 'Save Purchase & Post Stock'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Supplier Payment Modal */}
      {payBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-line bg-white p-5 shadow-2xl space-y-4">
            <h3 className="text-lg font-bold text-graphite">Pay Supplier — {payBill.bill_number}</h3>
            <p className="text-xs text-muted">
              Supplier: <strong>{payBill.supplier_name}</strong> · Balance: <strong>{money(payBill.balance_amount)}</strong>
            </p>
            <div className="space-y-3">
              <input
                type="number"
                step="0.01"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                placeholder="Amount"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="rounded-xl border border-line px-3 py-2 text-sm"
                />
                <select
                  value={payMode}
                  onChange={(e) => setPayMode(e.target.value)}
                  className="rounded-xl border border-line px-3 py-2 text-sm"
                >
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Cash">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="Cheque">Cheque</option>
                </select>
              </div>
              <input
                type="text"
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder="Reference #"
                className="w-full rounded-xl border border-line px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPayBill(null)} className="rounded-xl border border-line px-4 py-2 text-xs font-bold">
                Close
              </button>
              <button
                type="button"
                disabled={payMutation.isPending || !(Number(payAmount) > 0)}
                onClick={() => payMutation.mutate()}
                className="rounded-xl bg-clay px-4 py-2 text-xs font-bold text-white"
              >
                {payMutation.isPending ? 'Saving...' : 'Save Payment'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel Purchase Bill Modal */}
      {cancelBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-line bg-white p-5 shadow-2xl space-y-4">
            <h3 className="text-lg font-bold text-rose-700">Cancel Purchase {cancelBill.bill_number}?</h3>
            <p className="text-xs text-muted">
              This reverses the stock added by this purchase bill (fails safely if stock has already been sold and negative stock is disabled).
            </p>
            <PaymentsToReverse
              key={cancelBill.id}
              kind="purchase"
              billId={cancelBill.id}
              canReverse={canPay}
              onBlockedChange={setCancelBlocked}
            />
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Cancellation reason *"
              className="w-full rounded-xl border border-line px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCancelBill(null)} className="rounded-xl border border-line px-4 py-2 text-xs font-bold">
                Keep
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
