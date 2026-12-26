import { useQuery } from '@tanstack/react-query';
import { Download, Printer } from 'lucide-react';
import { useMemo, useState } from 'react';

import { SectionCard } from '../components/SectionCard';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../services/api';
import { hasPermission } from '../utils/access';
import { customerLabel, partyLabel } from '../utils/customers';
import { downloadBlob } from '../utils/fileActions';
import { formatDate, localDateKey } from '../utils/format';
import { printReportDocument } from '../utils/printTable';

type ReportTab =
  | 'sales'
  | 'purchases'
  | 'products'
  | 'stock'
  | 'customers'
  | 'suppliers'
  | 'payments'
  | 'expenses'
  | 'pl'
  | 'gst';

function money(val: number | undefined | null) {
  return `₹${Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function toCsvCell(val: unknown) {
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

export function ReportsPage() {
  const { user } = useAuth();
  const canExport = hasPermission(user?.role, 'reports_export');

  const today = new Date();
  const [activeTab, setActiveTab] = useState<ReportTab>('sales');
  const [dateFrom, setDateFrom] = useState(`${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`);
  const [dateTo, setDateTo] = useState(localDateKey(today));
  const [search, setSearch] = useState('');

  const { data: bills = [] } = useQuery({
    queryKey: ['report-sales', dateFrom, dateTo],
    queryFn: () => api.getBills({ date_from: dateFrom || undefined, date_to: dateTo || undefined, include_items: false }),
    enabled: activeTab === 'sales',
  });

  const { data: purchases = [] } = useQuery({
    queryKey: ['report-purchases'],
    queryFn: () => api.getPurchaseBills(),
    enabled: activeTab === 'purchases',
  });

  const { data: products = [] } = useQuery({
    queryKey: ['report-products'],
    queryFn: () => api.getProducts(),
    enabled: activeTab === 'products',
  });

  const { data: movements = [] } = useQuery({
    queryKey: ['report-stock'],
    queryFn: () => api.getStockMovements({ limit: 300 }),
    enabled: activeTab === 'stock',
  });

  const { data: customers = [] } = useQuery({
    queryKey: ['report-customers'],
    queryFn: api.getCustomerLedgerSummary,
    enabled: activeTab === 'customers',
  });

  const { data: suppliers = [] } = useQuery({
    queryKey: ['report-suppliers'],
    queryFn: api.getSupplierLedgerSummary,
    enabled: activeTab === 'suppliers',
  });

  const { data: payments = [] } = useQuery({
    queryKey: ['report-payments'],
    queryFn: () => api.getBillPayments(),
    enabled: activeTab === 'payments',
  });

  const { data: expenses = [] } = useQuery({
    queryKey: ['report-expenses', dateFrom, dateTo],
    queryFn: () => api.getExpenses({ date_from: dateFrom || undefined, date_to: dateTo || undefined }),
    enabled: activeTab === 'expenses',
  });

  const { data: pl } = useQuery({
    queryKey: ['report-pl', dateFrom, dateTo],
    queryFn: () => api.getProfitLoss({ date_from: dateFrom || undefined, date_to: dateTo || undefined }),
    enabled: activeTab === 'pl',
  });

  const { data: gst } = useQuery({
    queryKey: ['report-gst', dateFrom, dateTo],
    queryFn: () => api.getGSTSummary({ date_from: dateFrom || undefined, date_to: dateTo || undefined }),
    enabled: activeTab === 'gst',
  });

  const tableSpec = useMemo((): { headers: string[]; rows: Array<Array<string | number>> } => {
    const q = search.trim().toLowerCase();
    const match = (...vals: Array<unknown>) =>
      !q || vals.some((v) => String(v ?? '').toLowerCase().includes(q));

    switch (activeTab) {
      case 'sales':
        return {
          headers: ['Invoice #', 'Date', 'Customer', 'Type', 'Taxable', 'Tax', 'Total', 'Paid', 'Balance', 'Status'],
          rows: bills
            .filter((b) => match(b.bill_number, b.company_name, b.client_name, b.status))
            .map((b) => [
              b.bill_number,
              formatDate(b.bill_date),
              partyLabel(b.company_name, b.client_name),
              b.is_gst ? 'GST' : 'Non-GST',
              money(b.subtotal),
              money(b.tax_amount),
              money(b.total_amount),
              money(b.paid_amount),
              money(b.balance_amount),
              b.status,
            ]),
        };
      case 'purchases':
        return {
          headers: ['Ref #', 'Supplier Inv #', 'Date', 'Supplier', 'Tax', 'Total', 'Paid', 'Balance', 'Status'],
          rows: purchases
            .filter((p) => {
              if (dateFrom && p.purchase_date < dateFrom) return false;
              if (dateTo && p.purchase_date > dateTo) return false;
              return match(p.bill_number, p.supplier_invoice_no, p.supplier_name);
            })
            .map((p) => [
              p.bill_number,
              p.supplier_invoice_no,
              formatDate(p.purchase_date),
              p.supplier_name,
              money(p.tax_amount),
              money(p.total_amount),
              money(p.paid_amount),
              money(p.balance_amount),
              p.status,
            ]),
        };
      case 'products':
        return {
          headers: ['Product', 'SKU', 'Category', 'HSN', 'Cost Price', 'Selling Price', 'GST %', 'Stock', 'Status'],
          rows: products
            .filter((p) => match(p.name, p.sku, p.category, p.hsn_code))
            .map((p) => [
              p.name,
              p.sku || '-',
              p.category || '-',
              p.hsn_code || '-',
              money(p.purchase_price),
              money(p.selling_price),
              `${p.tax_rate}%`,
              p.item_type === 'service' ? 'Service' : `${p.current_stock} ${p.unit}`,
              p.active ? 'Active' : 'Inactive',
            ]),
        };
      case 'stock':
        return {
          headers: ['Date', 'Product', 'Movement', 'Ref #', 'Before', 'Change', 'After', 'Notes'],
          rows: movements
            .filter((m) => match(m.product_name, m.movement_type, m.reference_no, m.notes))
            .map((m) => [
              formatDate(m.movement_date),
              m.product_name || `#${m.product_id}`,
              m.movement_type,
              m.reference_no || '-',
              m.quantity_before,
              m.quantity_change,
              m.quantity_after,
              m.notes || '-',
            ]),
        };
      case 'customers':
        return {
          headers: ['Customer', 'Phone', 'GSTIN', 'Invoices', 'Billed', 'Received', 'Outstanding'],
          rows: customers
            .filter((c) => match(c.company_name, c.name, c.phone, c.gst_number))
            .map((c) => [
              customerLabel(c),
              c.phone,
              c.gst_number || '-',
              c.invoice_count,
              money(c.total_invoiced),
              money(c.total_received),
              money(c.outstanding_balance),
            ]),
        };
      case 'suppliers':
        return {
          headers: ['Supplier', 'Phone', 'GSTIN', 'Bills', 'Purchased', 'Paid', 'Payable'],
          rows: suppliers
            .filter((s) => match(s.name, s.phone, s.gst_number))
            .map((s) => [
              s.name,
              s.phone || '-',
              s.gst_number || '-',
              s.bill_count,
              money(s.total_purchased),
              money(s.total_paid),
              money(s.outstanding_payable),
            ]),
        };
      case 'payments':
        return {
          headers: ['Date', 'Invoice #', 'Customer', 'Mode', 'Reference', 'Amount'],
          rows: payments
            .filter((p) => {
              if (dateFrom && p.payment_date < dateFrom) return false;
              if (dateTo && p.payment_date > dateTo) return false;
              return match(p.bill_number, p.party_name, p.payment_mode, p.reference_no);
            })
            .map((p) => [
              formatDate(p.payment_date),
              p.bill_number || `#${p.bill_id}`,
              p.party_name || '-',
              p.payment_mode || '-',
              p.reference_no || '-',
              money(p.amount),
            ]),
        };
      case 'expenses':
        return {
          headers: ['Date', 'Expense', 'Category', 'Vendor', 'Mode', 'Amount', 'GST ITC'],
          rows: expenses
            .filter((e) => match(e.item_name, e.category, e.vendor_name))
            .map((e) => [
              formatDate(e.date),
              e.item_name,
              e.category,
              e.vendor_name || '-',
              e.payment_mode || '-',
              money(e.amount),
              e.is_gst_eligible ? money(e.gst_amount) : '-',
            ]),
        };
      case 'pl':
        return {
          headers: ['Line Item', 'Amount'],
          rows: pl
            ? [
                ['Gross Sales Revenue (Excl. Tax)', money(pl.gross_sales_revenue)],
                ['Less: Sales Returns', `-${money(pl.sales_returns)}`],
                ['Net Revenue', money(pl.net_revenue)],
                ['Less: Cost of Goods Sold (COGS)', `-${money(pl.cogs)}`],
                ['Gross Profit', money(pl.gross_profit)],
                ['Less: Operating Expenses', `-${money(pl.operating_expenses)}`],
                ['Net Profit', money(pl.net_profit)],
              ]
            : [],
        };
      case 'gst':
        return {
          headers: ['Invoice #', 'Date', 'Customer', 'GSTIN', 'Classification', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'],
          rows: (gst?.invoices || [])
            .filter((i) => match(i.bill_number, i.customer_name, i.party_gstin))
            .map((i) => [
              i.bill_number,
              formatDate(i.bill_date),
              i.customer_name,
              i.party_gstin || '-',
              i.is_gst ? 'GST' : 'Non-GST',
              money(i.taxable_value),
              money(i.cgst_amount),
              money(i.sgst_amount),
              money(i.igst_amount),
              money(i.total_amount),
            ]),
        };
    }
  }, [activeTab, bills, purchases, products, movements, customers, suppliers, payments, expenses, pl, gst, search, dateFrom, dateTo]);

  function handleExportCsv() {
    const csvLines = [
      tableSpec.headers.map(toCsvCell).join(','),
      ...tableSpec.rows.map((r) => r.map(toCsvCell).join(',')),
    ];
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    void downloadBlob(blob, `${activeTab}-report-${dateFrom}-to-${dateTo}.csv`);
  }

  function handlePrintReport() {
    const tabLabel = tabs.find((t) => t.key === activeTab)?.label ?? 'Report';
    void printReportDocument({
      title: `${tabLabel} Report`,
      subtitle: `Period: ${dateFrom || 'Start'} to ${dateTo || 'Today'} · ${tableSpec.rows.length} row(s)`,
      sections: [{ headers: tableSpec.headers, rows: tableSpec.rows }],
    });
  }

  const tabs: Array<{ key: ReportTab; label: string }> = [
    { key: 'sales', label: 'Sales' },
    { key: 'purchases', label: 'Purchases' },
    { key: 'products', label: 'Products' },
    { key: 'stock', label: 'Stock' },
    { key: 'customers', label: 'Customers' },
    { key: 'suppliers', label: 'Suppliers' },
    { key: 'payments', label: 'Payments' },
    { key: 'expenses', label: 'Expenses' },
    { key: 'pl', label: 'Profit & Loss' },
    { key: 'gst', label: 'GST' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-clay">Finance / Reports</p>
          <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">Unified Business Reports</h1>
          <p className="text-sm text-muted">
            Filter and export sales, purchases, products, stock movements, customers, suppliers, payments, expenses, P&L, and GST reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="rounded-xl border border-line bg-white px-3 py-2 text-xs font-semibold"
          />
          <span className="text-xs text-muted">to</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="rounded-xl border border-line bg-white px-3 py-2 text-xs font-semibold"
          />
          <button
            type="button"
            onClick={handlePrintReport}
            disabled={tableSpec.rows.length === 0}
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3 py-2 text-xs font-bold text-graphite hover:bg-sand/40 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Printer className="h-3.5 w-3.5" /> Print
          </button>
          {canExport && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-xl bg-clay px-3.5 py-2 text-xs font-bold text-white hover:bg-graphite"
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
          )}
        </div>
      </div>

      {/* Category Pills */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-line bg-white p-2 shadow-xs">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setActiveTab(t.key)}
            className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              activeTab === t.key ? 'bg-clay text-white shadow-xs' : 'text-graphite hover:bg-sand/40'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <SectionCard
        title={`${tabs.find((t) => t.key === activeTab)?.label ?? 'Report'} (${tableSpec.rows.length} rows)`}
        action={
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter report rows..."
            className="rounded-xl border border-line bg-white px-3 py-1.5 text-xs"
          />
        }
      >
        {tableSpec.rows.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">No rows in this report for the selected filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-sand/30 uppercase tracking-wider text-muted">
                  {tableSpec.headers.map((h) => (
                    <th key={h} className="px-3 py-2 font-bold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {tableSpec.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-sand/20">
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="px-3 py-2">
                        {cell}
                      </td>
                    ))}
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
