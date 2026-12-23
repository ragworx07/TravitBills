import { useQuery } from '@tanstack/react-query';
import { Download, Info, Printer } from 'lucide-react';
import { useState } from 'react';

import { SectionCard } from '../components/SectionCard';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../services/api';
import { hasPermission } from '../utils/access';
import { downloadBlob } from '../utils/fileActions';
import { formatDate, localDateKey } from '../utils/format';
import { printReportDocument } from '../utils/printTable';

function money(val: number | undefined | null) {
  return `₹${Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function GSTFilingPage() {
  const { user } = useAuth();
  const canExport = hasPermission(user?.role, 'reports_export');

  const today = new Date();
  const [dateFrom, setDateFrom] = useState(`${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`);
  const [dateTo, setDateTo] = useState(localDateKey(today));

  const { data: gst, isLoading } = useQuery({
    queryKey: ['gst-summary', dateFrom, dateTo],
    queryFn: () => api.getGSTSummary({ date_from: dateFrom || undefined, date_to: dateTo || undefined }),
  });

  function toSafeCsv(val: unknown) {
    let s = String(val ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  }

  function exportGstCsv() {
    if (!gst) return;
    const header = ['Bill Number', 'Date', 'Customer', 'GSTIN', 'Supply Type', 'Classification', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Total'];
    const lines = gst.invoices.map((inv) =>
      [
        toSafeCsv(inv.bill_number),
        toSafeCsv(inv.bill_date),
        toSafeCsv(inv.customer_name),
        toSafeCsv(inv.party_gstin || ''),
        toSafeCsv(inv.supply_type),
        inv.is_gst ? 'GST' : 'Non-GST',
        inv.taxable_value.toFixed(2),
        inv.cgst_amount.toFixed(2),
        inv.sgst_amount.toFixed(2),
        inv.igst_amount.toFixed(2),
        inv.total_amount.toFixed(2),
      ].join(','),
    );
    const blob = new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    void downloadBlob(blob, `gst-register-${dateFrom}-to-${dateTo}.csv`);
  }

  function handlePrintGst() {
    if (!gst) return;
    void printReportDocument({
      title: 'GST Filing Summary',
      subtitle: `Period: ${dateFrom || 'Start'} to ${dateTo || 'Today'}`,
      kpis: [
        { label: 'GST Taxable Turnover', value: money(gst.gst_sales_taxable) },
        { label: 'Outward GST Collected', value: money(gst.outward_total_tax) },
        { label: 'Inward ITC (Pur + Exp)', value: money(gst.inward_total_itc) },
        { label: 'Est. Net GST Payable', value: money(gst.net_gst_payable) },
      ],
      sections: [
        {
          heading: `HSN / SAC Summary (${gst.hsn_summary.length})`,
          headers: ['HSN/SAC', 'Description', 'Qty', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Total Tax'],
          alignRightCols: [2, 3, 4, 5, 6, 7],
          rows: gst.hsn_summary.map((r) => [
            r.hsn_code,
            r.description,
            r.quantity,
            money(r.taxable_value),
            money(r.cgst_amount),
            money(r.sgst_amount),
            money(r.igst_amount),
            money(r.total_tax),
          ]),
        },
        {
          heading: `Sales Invoice Register (${gst.invoices.length})`,
          headers: ['Invoice #', 'Date', 'Customer', 'GSTIN', 'Type', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'],
          alignRightCols: [5, 6, 7, 8, 9],
          rows: gst.invoices.map((inv) => [
            inv.bill_number,
            formatDate(inv.bill_date),
            inv.customer_name,
            inv.party_gstin || '-',
            inv.is_gst ? 'GST' : 'Non-GST',
            money(inv.taxable_value),
            money(inv.cgst_amount),
            money(inv.sgst_amount),
            money(inv.igst_amount),
            money(inv.total_amount),
          ]),
        },
      ],
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-clay">Finance / GST Compliance</p>
          <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">GST Filing Details</h1>
          <p className="text-sm text-muted">
            Period-wise taxable turnover, non-GST sales, outward CGST/SGST/IGST, inward purchase/expense ITC, and HSN breakups.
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
          {gst && (
            <button
              type="button"
              onClick={handlePrintGst}
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3 py-2 text-xs font-bold text-graphite hover:bg-sand/40"
            >
              <Printer className="h-3.5 w-3.5" /> Print
            </button>
          )}
          {canExport && gst && (
            <button
              type="button"
              onClick={exportGstCsv}
              className="inline-flex items-center gap-1.5 rounded-xl bg-clay px-3.5 py-2 text-xs font-bold text-white hover:bg-graphite"
            >
              <Download className="h-3.5 w-3.5" /> Export GST CSV
            </button>
          )}
        </div>
      </div>

      {/* Portal Disclaimer */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-sky-200 bg-sky-50 p-3.5 text-xs text-sky-900">
        <Info className="h-4 w-4 shrink-0 text-sky-700 mt-0.5" />
        <span>
          {gst?.summary_disclaimer ||
            'Internal GST preparation summary computed from saved invoices and purchases. This is not filed on the GSTN portal.'}
        </span>
      </div>

      {/* GST Summary KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <p className="text-xs font-bold text-muted">GST TAXABLE TURNOVER</p>
          <p className="mt-2 text-2xl font-extrabold text-graphite">{isLoading ? '—' : money(gst?.gst_sales_taxable)}</p>
          <p className="mt-1 text-[11px] text-muted">Non-GST Sales: {money(gst?.non_gst_sales_total)}</p>
        </div>

        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <p className="text-xs font-bold text-muted">OUTWARD GST COLLECTED</p>
          <p className="mt-2 text-2xl font-extrabold text-clay">{isLoading ? '—' : money(gst?.outward_total_tax)}</p>
          <p className="mt-1 text-[11px] text-muted">
            CGST {money(gst?.outward_cgst)} · SGST {money(gst?.outward_sgst)} · IGST {money(gst?.outward_igst)}
          </p>
        </div>

        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <p className="text-xs font-bold text-muted">INWARD ITC (PURCHASES + EXP)</p>
          <p className="mt-2 text-2xl font-extrabold text-emerald-700">{isLoading ? '—' : money(gst?.inward_total_itc)}</p>
          <p className="mt-1 text-[11px] text-muted">
            Purchases Taxable: {money(gst?.inward_taxable)} · Exp ITC: {money(gst?.expense_itc)}
          </p>
        </div>

        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <p className="text-xs font-bold text-muted">EST. NET GST PAYABLE</p>
          <p className="mt-2 text-2xl font-extrabold text-graphite">{isLoading ? '—' : money(gst?.net_gst_payable)}</p>
          <p className="mt-1 text-[11px] text-muted">Outward Tax − Inward ITC (negative = excess ITC credit)</p>
        </div>
      </div>

      {/* HSN Summary */}
      <SectionCard title={`HSN / SAC Summary (${gst?.hsn_summary?.length ?? 0})`}>
        {(gst?.hsn_summary?.length ?? 0) === 0 ? (
          <p className="py-8 text-center text-sm text-muted">No GST invoice lines in this date range.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-sand/30 uppercase text-muted">
                  <th className="px-3 py-2 font-bold">HSN/SAC</th>
                  <th className="px-3 py-2 font-bold">Sample Description</th>
                  <th className="px-3 py-2 font-bold text-right">Total Qty</th>
                  <th className="px-3 py-2 font-bold text-right">Taxable Value</th>
                  <th className="px-3 py-2 font-bold text-right">CGST</th>
                  <th className="px-3 py-2 font-bold text-right">SGST</th>
                  <th className="px-3 py-2 font-bold text-right">IGST</th>
                  <th className="px-3 py-2 font-bold text-right">Total Tax</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {gst?.hsn_summary.map((row) => (
                  <tr key={row.hsn_code}>
                    <td className="px-3 py-2 font-bold">{row.hsn_code}</td>
                    <td className="px-3 py-2">{row.description}</td>
                    <td className="px-3 py-2 text-right">{row.quantity}</td>
                    <td className="px-3 py-2 text-right font-semibold">{money(row.taxable_value)}</td>
                    <td className="px-3 py-2 text-right">{money(row.cgst_amount)}</td>
                    <td className="px-3 py-2 text-right">{money(row.sgst_amount)}</td>
                    <td className="px-3 py-2 text-right">{money(row.igst_amount)}</td>
                    <td className="px-3 py-2 text-right font-bold">{money(row.total_tax)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {/* Invoice Register */}
      <SectionCard title={`Sales Invoice Register (${gst?.invoices?.length ?? 0})`}>
        {(gst?.invoices?.length ?? 0) === 0 ? (
          <p className="py-8 text-center text-sm text-muted">No sales documents recorded in this period.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-sand/30 uppercase text-muted">
                  <th className="px-3 py-2 font-bold">Invoice #</th>
                  <th className="px-3 py-2 font-bold">Date</th>
                  <th className="px-3 py-2 font-bold">Customer</th>
                  <th className="px-3 py-2 font-bold">GSTIN</th>
                  <th className="px-3 py-2 font-bold">Type</th>
                  <th className="px-3 py-2 font-bold text-right">Taxable</th>
                  <th className="px-3 py-2 font-bold text-right">CGST</th>
                  <th className="px-3 py-2 font-bold text-right">SGST</th>
                  <th className="px-3 py-2 font-bold text-right">IGST</th>
                  <th className="px-3 py-2 font-bold text-right">Invoice Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {gst?.invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="px-3 py-2 font-bold">{inv.bill_number}</td>
                    <td className="px-3 py-2 text-muted">{formatDate(inv.bill_date)}</td>
                    <td className="px-3 py-2 font-semibold">{inv.customer_name}</td>
                    <td className="px-3 py-2 text-muted">{inv.party_gstin || '-'}</td>
                    <td className="px-3 py-2">{inv.is_gst ? 'GST' : 'Non-GST'}</td>
                    <td className="px-3 py-2 text-right">{money(inv.taxable_value)}</td>
                    <td className="px-3 py-2 text-right">{money(inv.cgst_amount)}</td>
                    <td className="px-3 py-2 text-right">{money(inv.sgst_amount)}</td>
                    <td className="px-3 py-2 text-right">{money(inv.igst_amount)}</td>
                    <td className="px-3 py-2 text-right font-bold">{money(inv.total_amount)}</td>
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
