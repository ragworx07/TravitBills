import { useQuery } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { useState } from 'react';

import { SectionCard } from '../components/SectionCard';
import { api } from '../services/api';
import { localDateKey } from '../utils/format';

function money(val: number | undefined | null) {
  return `₹${Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function ProfitLossPage() {
  const today = new Date();
  const defaultFrom = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;
  const defaultTo = localDateKey(today);

  const [dateFrom, setDateFrom] = useState(defaultFrom);
  const [dateTo, setDateTo] = useState(defaultTo);

  const { data: pl, isLoading } = useQuery({
    queryKey: ['profit-loss', dateFrom, dateTo],
    queryFn: () => api.getProfitLoss({ date_from: dateFrom || undefined, date_to: dateTo || undefined }),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-clay">Finance / Profit & Loss</p>
          <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">Profit & Loss Statement</h1>
          <p className="text-sm text-muted">
            Accounting revenue (excluding GST), sales returns, item-level Cost of Goods Sold (COGS), and operating expenses.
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
        </div>
      </div>

      {pl && !pl.cogs_complete && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
          <div>
            <strong>Partial Cost Data Warning:</strong> {pl.uncosted_line_items_count} sold line item(s) in this period do
            not have a recorded product purchase cost (or are custom non-catalog items). Those lines contribute ₹0 to COGS;
            Gross & Net Profit reflect known cost records only.
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <p className="text-xs font-bold text-muted">NET REVENUE (EXCL. TAX)</p>
          <p className="mt-2 text-2xl font-extrabold text-graphite">{isLoading ? '—' : money(pl?.net_revenue)}</p>
          <p className="mt-1 text-[11px] text-muted">Returns deducted: {money(pl?.sales_returns)}</p>
        </div>
        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <p className="text-xs font-bold text-muted">COST OF GOODS SOLD</p>
          <p className="mt-2 text-2xl font-extrabold text-graphite">{isLoading ? '—' : money(pl?.cogs)}</p>
          <p className="mt-1 text-[11px] text-muted">{pl?.cogs_complete ? 'All items costed' : 'Partial product costing'}</p>
        </div>
        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <p className="text-xs font-bold text-muted">GROSS PROFIT</p>
          <p className={`mt-2 text-2xl font-extrabold ${(pl?.gross_profit ?? 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
            {isLoading ? '—' : money(pl?.gross_profit)}
          </p>
          <p className="mt-1 text-[11px] text-muted">Margin: {pl?.gross_margin_pct ?? 0}%</p>
        </div>
        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <p className="text-xs font-bold text-muted">NET PROFIT</p>
          <p className={`mt-2 text-2xl font-extrabold ${(pl?.net_profit ?? 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
            {isLoading ? '—' : money(pl?.net_profit)}
          </p>
          <p className="mt-1 text-[11px] text-muted">Net Margin: {pl?.net_margin_pct ?? 0}%</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SectionCard title="Income Statement Breakdown">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-line/60">
              <tr>
                <td className="py-2.5 text-muted">Gross Sales Revenue (Excl. GST)</td>
                <td className="py-2.5 text-right font-semibold">{money(pl?.gross_sales_revenue)}</td>
              </tr>
              <tr>
                <td className="py-2.5 text-muted">Less: Sales Returns / Credit Notes</td>
                <td className="py-2.5 text-right text-rose-700">-{money(pl?.sales_returns)}</td>
              </tr>
              <tr className="bg-sand/20 font-bold">
                <td className="py-2.5 px-2">Net Sales Revenue</td>
                <td className="py-2.5 px-2 text-right">{money(pl?.net_revenue)}</td>
              </tr>
              <tr>
                <td className="py-2.5 text-muted">Less: Cost of Goods Sold (COGS)</td>
                <td className="py-2.5 text-right text-rose-700">-{money(pl?.cogs)}</td>
              </tr>
              <tr className="bg-emerald-50/60 font-bold">
                <td className="py-2.5 px-2">Gross Profit</td>
                <td className="py-2.5 px-2 text-right">{money(pl?.gross_profit)}</td>
              </tr>
              <tr>
                <td className="py-2.5 text-muted">Less: Operating Expenses</td>
                <td className="py-2.5 text-right text-rose-700">-{money(pl?.operating_expenses)}</td>
              </tr>
              <tr className="bg-graphite text-white font-extrabold">
                <td className="py-3 px-2 rounded-l-lg">Net Profit / (Loss)</td>
                <td className="py-3 px-2 text-right rounded-r-lg">{money(pl?.net_profit)}</td>
              </tr>
            </tbody>
          </table>
        </SectionCard>

        <SectionCard title="Operating Expense Categories">
          {(pl?.expense_breakdown?.length ?? 0) === 0 ? (
            <p className="py-10 text-center text-sm text-muted">No operating expenses recorded in this period.</p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line text-muted uppercase">
                  <th className="py-2">Category</th>
                  <th className="py-2 text-right">Entries</th>
                  <th className="py-2 text-right">GST ITC</th>
                  <th className="py-2 text-right">Total Expense</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {pl?.expense_breakdown.map((row) => (
                  <tr key={row.category}>
                    <td className="py-2.5 font-bold">{row.category}</td>
                    <td className="py-2.5 text-right text-muted">{row.count}</td>
                    <td className="py-2.5 text-right text-emerald-700">{money(row.gst_itc)}</td>
                    <td className="py-2.5 text-right font-bold">{money(row.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
