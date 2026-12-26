import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, History, Printer, SlidersHorizontal } from 'lucide-react';
import { useMemo, useState } from 'react';

import { SectionCard } from '../components/SectionCard';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { api } from '../services/api';
import { hasPermission } from '../utils/access';
import { getApiErrorMessage } from '../utils/errors';
import { formatDate, localDateKey } from '../utils/format';
import { printReportDocument } from '../utils/printTable';

export function StockManagementPage() {
  const { user } = useAuth();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const canAdjust = hasPermission(user?.role, 'stock_adjust');

  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [movementType, setMovementType] = useState<'adjustment_in' | 'adjustment_out' | 'opening'>('adjustment_in');
  const [quantity, setQuantity] = useState('');
  const [movementDate, setMovementDate] = useState(localDateKey());
  const [referenceNo, setReferenceNo] = useState('');
  const [notes, setNotes] = useState('');

  const [filterProductId, setFilterProductId] = useState<string>('');
  const [filterType, setFilterType] = useState<string>('');

  const { data: products = [] } = useQuery({
    queryKey: ['products-list'],
    queryFn: () => api.getProducts(),
  });

  const goodsProducts = useMemo(() => products.filter((p) => p.item_type !== 'service'), [products]);

  const { data: movements = [], isLoading } = useQuery({
    queryKey: ['stock-movements', filterProductId, filterType],
    queryFn: () =>
      api.getStockMovements({
        product_id: filterProductId ? Number(filterProductId) : undefined,
        movement_type: filterType || undefined,
        limit: 200,
      }),
  });

  const adjustMutation = useMutation({
    mutationFn: () =>
      api.adjustProductStock(Number(selectedProductId), {
        movement_type: movementType,
        quantity: Number(quantity),
        movement_date: movementDate,
        reference_no: referenceNo.trim() || undefined,
        notes: notes.trim() || undefined,
      }),
    onSuccess: (m) => {
      notify.success(`Stock updated for ${m.product_name || `#${m.product_id}`}. New stock: ${m.quantity_after}`);
      setQuantity('');
      setReferenceNo('');
      setNotes('');
      void queryClient.invalidateQueries({ queryKey: ['stock-movements'] });
      void queryClient.invalidateQueries({ queryKey: ['products-list'] });
      void queryClient.invalidateQueries({ queryKey: ['products-active'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not post stock adjustment')),
  });

  const lowStockList = useMemo(
    () =>
      goodsProducts.filter(
        (p) => p.active && (p.current_stock <= 0 || (p.reorder_level > 0 && p.current_stock <= p.reorder_level)),
      ),
    [goodsProducts],
  );

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-widest text-clay">Inventory Management / Stock Ledger</p>
        <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">Stock Management</h1>
        <p className="text-sm text-muted">
          Post audited stock additions/deductions, monitor low-stock thresholds, and trace every product movement.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Stock Adjustment Form */}
        <div className="lg:col-span-5">
          <SectionCard
            title="Manual Stock Adjustment"
            action={<SlidersHorizontal className="h-4 w-4 text-clay" />}
          >
            {!canAdjust ? (
              <p className="text-sm text-muted">Your role does not have permission (`stock_adjust`) to post manual stock changes.</p>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-graphite">Product *</label>
                  <select
                    value={selectedProductId}
                    onChange={(e) => setSelectedProductId(e.target.value)}
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Select Product...</option>
                    {goodsProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — Current: {p.current_stock} {p.unit}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-bold text-graphite">Adjustment Type</label>
                    <select
                      value={movementType}
                      onChange={(e) => setMovementType(e.target.value as typeof movementType)}
                      className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm"
                    >
                      <option value="adjustment_in">Stock Addition (+)</option>
                      <option value="adjustment_out">Stock Deduction (-)</option>
                      <option value="opening">Opening Stock (+)</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-bold text-graphite">Quantity *</label>
                    <input
                      type="number"
                      min="0.001"
                      step="0.01"
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                      className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-bold text-graphite">Date</label>
                    <input
                      type="date"
                      value={movementDate}
                      onChange={(e) => setMovementDate(e.target.value)}
                      className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-bold text-graphite">Reference #</label>
                    <input
                      type="text"
                      value={referenceNo}
                      onChange={(e) => setReferenceNo(e.target.value)}
                      placeholder="Optional memo #"
                      className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-bold text-graphite">Reason / Notes</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Damage, audit recount, physical stock verification..."
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm"
                  />
                </div>

                <button
                  type="button"
                  disabled={adjustMutation.isPending || !selectedProductId || !(Number(quantity) > 0)}
                  onClick={() => adjustMutation.mutate()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-clay px-4 py-2.5 text-sm font-bold text-white hover:bg-graphite transition disabled:opacity-50"
                >
                  {movementType === 'adjustment_out' ? <ArrowDown className="h-4 w-4" /> : <ArrowUp className="h-4 w-4" />}
                  {adjustMutation.isPending ? 'Posting...' : 'Post Stock Movement'}
                </button>
              </div>
            )}
          </SectionCard>
        </div>

        {/* Low Stock Watch */}
        <div className="lg:col-span-7">
          <SectionCard
            title={`Low & Out-of-Stock Watch (${lowStockList.length})`}
            action={
              <button
                type="button"
                disabled={lowStockList.length === 0}
                onClick={() =>
                  void printReportDocument({
                    title: 'Low & Out-of-Stock Watch',
                    subtitle: `${lowStockList.length} item(s)`,
                    orientation: 'portrait',
                    sections: [
                      {
                        headers: ['Product', 'Available', 'Reorder At', 'Status'],
                        alignRightCols: [1, 2],
                        rows: lowStockList.map((p) => [
                          p.name,
                          `${p.current_stock} ${p.unit}`,
                          `${p.reorder_level} ${p.unit}`,
                          p.current_stock <= 0 ? 'OUT OF STOCK' : 'LOW STOCK',
                        ]),
                      },
                    ],
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1 text-xs font-bold text-graphite hover:bg-sand/40 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Printer className="h-3.5 w-3.5" /> Print
              </button>
            }
          >
            {lowStockList.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted">All active stocked items are above their reorder threshold.</p>
            ) : (
              <div className="max-h-72 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-line text-muted uppercase">
                      <th className="py-2 pr-2">Product</th>
                      <th className="py-2 pr-2 text-right">Available</th>
                      <th className="py-2 pr-2 text-right">Reorder At</th>
                      <th className="py-2 pr-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/60">
                    {lowStockList.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2 pr-2 font-bold">{p.name}</td>
                        <td className="py-2 pr-2 text-right font-bold">{p.current_stock} {p.unit}</td>
                        <td className="py-2 pr-2 text-right text-muted">{p.reorder_level} {p.unit}</td>
                        <td className="py-2 pr-2">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                              p.current_stock <= 0 ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {p.current_stock <= 0 ? 'Out of Stock' : 'Low Stock'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </div>
      </div>

      {/* Stock Movement History */}
      <SectionCard
        title="Stock Movement History"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <History className="h-4 w-4 text-muted" />
            <select
              value={filterProductId}
              onChange={(e) => setFilterProductId(e.target.value)}
              className="rounded-xl border border-line bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All Products</option>
              {goodsProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="rounded-xl border border-line bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All Movement Types</option>
              <option value="opening">Opening</option>
              <option value="purchase">Purchase (+)</option>
              <option value="sale">Sale (-)</option>
              <option value="adjustment_in">Adjustment In (+)</option>
              <option value="adjustment_out">Adjustment Out (-)</option>
              <option value="sale_cancel">Sale Cancelled (+)</option>
              <option value="purchase_cancel">Purchase Cancelled (-)</option>
              <option value="challan">Delivery Challan (-)</option>
              <option value="challan_edit">Challan Edited (+/-)</option>
              <option value="challan_cancel">Challan Cancelled (+)</option>
              <option value="challan_billed">Challan Moved to Invoice (+)</option>
            </select>
            <button
              type="button"
              disabled={movements.length === 0}
              onClick={() =>
                void printReportDocument({
                  title: 'Stock Movement History',
                  subtitle: `${movements.length} movement(s)`,
                  sections: [
                    {
                      headers: ['Date', 'Product', 'Type', 'Ref #', 'Before', 'Change', 'After', 'Notes'],
                      alignRightCols: [4, 5, 6],
                      rows: movements.map((m) => [
                        formatDate(m.movement_date),
                        m.product_name || `#${m.product_id}`,
                        m.movement_type.replace('_', ' ').toUpperCase(),
                        m.reference_no || m.reference_type || '-',
                        m.quantity_before,
                        `${m.quantity_change >= 0 ? '+' : ''}${m.quantity_change} ${m.unit || ''}`.trim(),
                        m.quantity_after,
                        m.notes || '-',
                      ]),
                    },
                  ],
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-2.5 py-1.5 text-xs font-bold text-graphite hover:bg-sand/40 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" /> Print
            </button>
          </div>
        }
      >
        {isLoading ? (
          <p className="py-10 text-center text-sm text-muted">Loading movement ledger...</p>
        ) : movements.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">No stock movements found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-sand/30 uppercase tracking-wider text-muted">
                  <th className="px-3 py-2 font-bold">Date</th>
                  <th className="px-3 py-2 font-bold">Product</th>
                  <th className="px-3 py-2 font-bold">Type</th>
                  <th className="px-3 py-2 font-bold">Ref #</th>
                  <th className="px-3 py-2 font-bold text-right">Before</th>
                  <th className="px-3 py-2 font-bold text-right">Change</th>
                  <th className="px-3 py-2 font-bold text-right">After</th>
                  <th className="px-3 py-2 font-bold">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {movements.map((m) => (
                  <tr key={m.id} className="hover:bg-sand/20">
                    <td className="px-3 py-2 text-muted">{formatDate(m.movement_date)}</td>
                    <td className="px-3 py-2 font-bold">{m.product_name || `#${m.product_id}`}</td>
                    <td className="px-3 py-2 uppercase text-[10px] font-bold">{m.movement_type.replace('_', ' ')}</td>
                    <td className="px-3 py-2 text-muted">{m.reference_no || m.reference_type || '-'}</td>
                    <td className="px-3 py-2 text-right text-muted">{m.quantity_before}</td>
                    <td className={`px-3 py-2 text-right font-bold ${m.quantity_change >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {m.quantity_change >= 0 ? '+' : ''}
                      {m.quantity_change} {m.unit || ''}
                    </td>
                    <td className="px-3 py-2 text-right font-bold">{m.quantity_after}</td>
                    <td className="px-3 py-2 text-muted">{m.notes || '-'}</td>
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
