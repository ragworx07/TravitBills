import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { SectionCard } from '../components/SectionCard';
import { api } from '../services/api';

const PIE_COLORS = ['#b4653d', '#047857', '#1d4ed8', '#7c3aed', '#d97706', '#be123c', '#0f766e'];

function money(val: number | undefined | null) {
  return `₹${Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function FinanceAnalyticsPage() {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const { data: analytics, isLoading } = useQuery({
    queryKey: ['finance-analytics', dateFrom, dateTo],
    queryFn: () =>
      api.getFinanceAnalytics({
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
      }),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-clay">Finance / Analytics</p>
          <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">Business Analytics</h1>
          <p className="text-sm text-muted">
            Interactive charts for sales, purchases, payment collections, top products, customer concentration, and inventory value.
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

      {/* Trends Charts */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SectionCard title="Monthly Sales vs Purchases vs Expenses">
          {isLoading ? (
            <p className="py-12 text-center text-sm text-muted">Loading analytics...</p>
          ) : (analytics?.monthly_trends?.length ?? 0) === 0 ? (
            <p className="py-12 text-center text-sm text-muted">No monthly data available yet.</p>
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics?.monthly_trends || []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="sales" name="Sales" fill="#047857" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="purchases" name="Purchases" fill="#b4653d" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="expenses" name="Expenses" fill="#be123c" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </SectionCard>

        <SectionCard title="Sales & Payment Collection Trends">
          {isLoading ? (
            <p className="py-12 text-center text-sm text-muted">Loading analytics...</p>
          ) : (analytics?.monthly_trends?.length ?? 0) === 0 ? (
            <p className="py-12 text-center text-sm text-muted">No collection history available yet.</p>
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={analytics?.monthly_trends || []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="sales" name="Billed Sales" stroke="#1d4ed8" strokeWidth={2.5} />
                  <Line type="monotone" dataKey="collections" name="Collections" stroke="#047857" strokeWidth={2.5} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </SectionCard>
      </div>

      {/* Category Inventory Pie + Top Products */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <SectionCard title="Inventory Value by Category">
            {(analytics?.inventory_value_by_category?.length ?? 0) === 0 ? (
              <p className="py-12 text-center text-sm text-muted">No positive stocked inventory value yet.</p>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={analytics?.inventory_value_by_category || []}
                      dataKey="value"
                      nameKey="category"
                      cx="50%"
                      cy="50%"
                      outerRadius={90}
                      label
                    >
                      {(analytics?.inventory_value_by_category || []).map((entry, idx) => (
                        <Cell key={entry.category} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(val: number) => money(val)} />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
          </SectionCard>
        </div>

        <div className="lg:col-span-7">
          <SectionCard title="Top Products by Revenue">
            {(analytics?.top_products?.length ?? 0) === 0 ? (
              <p className="py-12 text-center text-sm text-muted">No product sales recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-line text-muted uppercase">
                      <th className="py-2">Product / Item</th>
                      <th className="py-2 text-right">Qty Sold</th>
                      <th className="py-2 text-right">Revenue</th>
                      <th className="py-2 text-right">Est. Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/60">
                    {analytics?.top_products.map((p, idx) => (
                      <tr key={`${p.product_id ?? idx}-${p.name}`}>
                        <td className="py-2 font-bold">{p.name}</td>
                        <td className="py-2 text-right">{p.quantity_sold}</td>
                        <td className="py-2 text-right font-bold text-emerald-700">{money(p.revenue)}</td>
                        <td className="py-2 text-right text-muted">{money(p.estimated_cost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </div>
      </div>

      {/* Top Customers */}
      <SectionCard title="Customer Performance">
        {(analytics?.top_customers?.length ?? 0) === 0 ? (
          <p className="py-8 text-center text-sm text-muted">No customer sales recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-sand/30 uppercase text-muted">
                  <th className="px-3 py-2 font-bold">Customer</th>
                  <th className="px-3 py-2 font-bold text-right">Invoices</th>
                  <th className="px-3 py-2 font-bold text-right">Total Billed</th>
                  <th className="px-3 py-2 font-bold text-right">Collected</th>
                  <th className="px-3 py-2 font-bold text-right">Outstanding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {analytics?.top_customers.map((c, idx) => (
                  <tr key={`${c.client_id ?? idx}-${c.customer_name}`}>
                    <td className="px-3 py-2 font-bold">{c.customer_name}</td>
                    <td className="px-3 py-2 text-right">{c.invoice_count}</td>
                    <td className="px-3 py-2 text-right font-semibold">{money(c.total_sales)}</td>
                    <td className="px-3 py-2 text-right text-emerald-700">{money(c.total_paid)}</td>
                    <td className="px-3 py-2 text-right font-bold text-rose-700">{money(c.outstanding)}</td>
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
