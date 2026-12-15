import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowUpRight, Boxes, ClipboardList, Package, TrendingDown } from 'lucide-react';
import { Link } from 'react-router-dom';

import { SectionCard } from '../components/SectionCard';
import { api } from '../services/api';
import { formatDate } from '../utils/format';

function money(val: number | undefined | null) {
  return `₹${Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function InventoryDashboardPage() {
  const { data: dash, isLoading } = useQuery({
    queryKey: ['inventory-dashboard'],
    queryFn: api.getInventoryDashboard,
  });

  const { data: purchases = [] } = useQuery({
    queryKey: ['purchase-bills-list'],
    queryFn: () => api.getPurchaseBills(),
  });

  const recentPurchases = purchases.slice(0, 6);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-clay">Section 2 · Inventory Management</p>
          <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">Inventory Dashboard</h1>
          <p className="text-sm text-muted">
            Live product counts, stock valuation at cost price, low-stock alerts, recent purchases, and stock audit movements.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/inventory/products"
            className="inline-flex items-center gap-1.5 rounded-xl bg-clay px-3.5 py-2 text-xs font-bold text-white hover:bg-graphite transition"
          >
            Manage Products <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
          <Link
            to="/inventory/purchase-bills"
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2 text-xs font-bold text-graphite hover:bg-sand/40 transition"
          >
            New Purchase Bill <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <div className="flex items-center justify-between text-xs font-bold text-muted">
            <span>ACTIVE PRODUCTS</span>
            <Package className="h-4 w-4 text-clay" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-graphite">{isLoading ? '—' : dash?.total_active_products ?? 0}</p>
          <p className="mt-1 text-[11px] text-muted">
            {dash?.goods_count ?? 0} Goods · {dash?.services_count ?? 0} Services ({dash?.total_inactive_products ?? 0} inactive)
          </p>
        </div>

        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <div className="flex items-center justify-between text-xs font-bold text-muted">
            <span>TOTAL STOCK UNITS</span>
            <Boxes className="h-4 w-4 text-indigo-700" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-graphite">
            {isLoading ? '—' : Number(dash?.total_stock_quantity ?? 0).toLocaleString('en-IN')}
          </p>
          <p className="mt-1 text-[11px] text-muted">Across active stocked goods</p>
        </div>

        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <div className="flex items-center justify-between text-xs font-bold text-muted">
            <span>INVENTORY VALUATION</span>
            <ClipboardList className="h-4 w-4 text-emerald-700" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-emerald-700">
            {isLoading ? '—' : money(dash?.inventory_valuation)}
          </p>
          <p className="mt-1 text-[11px] text-muted">Sum of positive stock × purchase cost</p>
        </div>

        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <div className="flex items-center justify-between text-xs font-bold text-muted">
            <span>LOW STOCK ITEMS</span>
            <AlertTriangle className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-amber-700">{isLoading ? '—' : dash?.low_stock_count ?? 0}</p>
          <p className="mt-1 text-[11px] text-muted">At or below reorder threshold</p>
        </div>

        <div className="rounded-2xl border border-line bg-white p-4 shadow-panel">
          <div className="flex items-center justify-between text-xs font-bold text-muted">
            <span>OUT OF STOCK</span>
            <TrendingDown className="h-4 w-4 text-rose-600" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-rose-700">{isLoading ? '—' : dash?.out_of_stock_count ?? 0}</p>
          <p className="mt-1 text-[11px] text-muted">Stock quantity ≤ 0</p>
        </div>
      </div>

      {/* Low Stock & Out of Stock */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SectionCard
          title="Low-Stock Alerts"
          action={
            <Link to="/inventory/stock" className="text-xs font-bold text-clay hover:underline">
              Adjust Stock →
            </Link>
          }
        >
          {(dash?.low_stock_products?.length ?? 0) === 0 ? (
            <p className="py-6 text-center text-sm text-muted">No low-stock products.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-muted uppercase">
                    <th className="py-2 pr-2">Product</th>
                    <th className="py-2 pr-2 text-right">Stock</th>
                    <th className="py-2 pr-2 text-right">Reorder</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60">
                  {dash?.low_stock_products.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 pr-2 font-semibold">{p.name}</td>
                      <td className="py-2 pr-2 text-right font-bold text-amber-700">
                        {p.current_stock} {p.unit}
                      </td>
                      <td className="py-2 pr-2 text-right text-muted">
                        {p.reorder_level} {p.unit}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Out-of-Stock Products"
          action={
            <Link to="/inventory/purchase-bills" className="text-xs font-bold text-clay hover:underline">
              Create Purchase Bill →
            </Link>
          }
        >
          {(dash?.out_of_stock_products?.length ?? 0) === 0 ? (
            <p className="py-6 text-center text-sm text-muted">All active stocked items have positive quantity.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-muted uppercase">
                    <th className="py-2 pr-2">Product</th>
                    <th className="py-2 pr-2">SKU</th>
                    <th className="py-2 pr-2 text-right">Stock</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60">
                  {dash?.out_of_stock_products.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 pr-2 font-semibold">{p.name}</td>
                      <td className="py-2 pr-2 text-muted">{p.sku || '-'}</td>
                      <td className="py-2 pr-2 text-right font-bold text-rose-700">
                        {p.current_stock} {p.unit}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      </div>

      {/* Recent Stock Movements & Recent Purchases */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SectionCard
          title="Recent Stock Movements"
          action={
            <Link to="/inventory/stock" className="text-xs font-bold text-clay hover:underline">
              Full History →
            </Link>
          }
        >
          {(dash?.recent_movements?.length ?? 0) === 0 ? (
            <p className="py-6 text-center text-sm text-muted">No stock movements recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-muted uppercase">
                    <th className="py-2 pr-2">Date</th>
                    <th className="py-2 pr-2">Product</th>
                    <th className="py-2 pr-2">Type</th>
                    <th className="py-2 pr-2 text-right">Change</th>
                    <th className="py-2 pr-2 text-right">After</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60">
                  {dash?.recent_movements.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2 pr-2 text-muted">{formatDate(m.movement_date)}</td>
                      <td className="py-2 pr-2 font-semibold">{m.product_name || `#${m.product_id}`}</td>
                      <td className="py-2 pr-2 uppercase text-[10px] font-bold">{m.movement_type.replace('_', ' ')}</td>
                      <td className={`py-2 pr-2 text-right font-bold ${m.quantity_change >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {m.quantity_change >= 0 ? '+' : ''}
                        {m.quantity_change}
                      </td>
                      <td className="py-2 pr-2 text-right font-semibold">{m.quantity_after}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Recent Purchases"
          action={
            <Link to="/inventory/purchase-bills" className="text-xs font-bold text-clay hover:underline">
              All Purchases →
            </Link>
          }
        >
          {recentPurchases.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">No purchase bills recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-muted uppercase">
                    <th className="py-2 pr-2">Ref #</th>
                    <th className="py-2 pr-2">Supplier</th>
                    <th className="py-2 pr-2">Date</th>
                    <th className="py-2 pr-2 text-right">Total</th>
                    <th className="py-2 pr-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60">
                  {recentPurchases.map((pb) => (
                    <tr key={pb.id}>
                      <td className="py-2 pr-2 font-bold">{pb.bill_number}</td>
                      <td className="py-2 pr-2">{pb.supplier_name}</td>
                      <td className="py-2 pr-2 text-muted">{formatDate(pb.purchase_date)}</td>
                      <td className="py-2 pr-2 text-right font-semibold">{money(pb.total_amount)}</td>
                      <td className="py-2 pr-2 uppercase text-[10px] font-bold">{pb.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
