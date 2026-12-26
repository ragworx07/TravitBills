import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Edit2, LayoutGrid, List, Plus, Power, Printer, Search, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';

import { DeleteDialog } from '../components/DeleteDialog';
import { SectionCard } from '../components/SectionCard';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { api } from '../services/api';
import type { Product } from '../types/api';
import { hasPermission } from '../utils/access';
import { analyzeApiError, getApiErrorMessage } from '../utils/errors';
import { printReportDocument } from '../utils/printTable';

function money(val: number | undefined | null) {
  return `₹${Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

// Filter value for products saved without a category. The space keeps it apart from real names, which are trimmed.
const NO_CATEGORY = ' none';

const categoryKey = (p: Product) => p.category?.trim() || NO_CATEGORY;
const categoryLabel = (key: string) => (key === NO_CATEGORY ? 'Uncategorized' : key);

const isLowStock = (p: Product) =>
  p.active &&
  p.item_type !== 'service' &&
  (p.current_stock <= 0 || (p.reorder_level > 0 && p.current_stock <= p.reorder_level));

const emptyForm = {
  name: '',
  sku: '',
  barcode: '',
  category: 'General',
  description: '',
  unit: 'pcs',
  item_type: 'goods',
  purchase_price: '0',
  selling_price: '0',
  mrp: '',
  tax_rate: '18',
  hsn_code: '',
  opening_stock: '0',
  reorder_level: '5',
  active: true,
};

export function ProductsPage() {
  const { user } = useAuth();
  const notify = useNotify();
  const queryClient = useQueryClient();

  const canManage = hasPermission(user?.role, 'product_manage');
  const canToggle = hasPermission(user?.role, 'product_toggle_active');
  const canDelete = hasPermission(user?.role, 'product_delete');

  const [search, setSearch] = useState('');
  const [view, setView] = useState<'products' | 'categories'>('products');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);

  const { data: products = [], isLoading } = useQuery({
    queryKey: ['products-list'],
    queryFn: () => api.getProducts(),
  });

  const categories = useMemo(
    () =>
      Array.from(new Set(products.map(categoryKey))).sort((a, b) =>
        a === NO_CATEGORY ? 1 : b === NO_CATEGORY ? -1 : a.localeCompare(b),
      ),
    [products],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (statusFilter === 'active' && !p.active) return false;
      if (statusFilter === 'inactive' && p.active) return false;
      if (categoryFilter && categoryKey(p) !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.hsn_code || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
      );
    });
  }, [products, search, categoryFilter, statusFilter]);

  // In the categories view, no selected category means the cards are showing.
  const showCards = view === 'categories' && !categoryFilter;
  const openCategory = view === 'categories' ? categoryFilter : '';

  const categoryCards = useMemo(
    () =>
      categories
        .map((key) => {
          const items = filtered.filter((p) => categoryKey(p) === key);
          return { key, count: items.length, lowStock: items.filter(isLowStock).length };
        })
        .filter((card) => card.count > 0),
    [categories, filtered],
  );

  function switchView(next: 'products' | 'categories') {
    setView(next);
    setCategoryFilter('');
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload: Partial<Product> = {
        name: form.name.trim(),
        sku: form.sku.trim() || undefined,
        barcode: form.barcode.trim() || undefined,
        category: form.category.trim() || undefined,
        description: form.description.trim() || undefined,
        unit: form.unit.trim() || 'pcs',
        item_type: form.item_type,
        purchase_price: Number(form.purchase_price || 0),
        selling_price: Number(form.selling_price || 0),
        mrp: form.mrp ? Number(form.mrp) : undefined,
        tax_rate: Number(form.tax_rate || 0),
        hsn_code: form.hsn_code.trim() || undefined,
        opening_stock: Number(form.opening_stock || 0),
        reorder_level: Number(form.reorder_level || 0),
        active: form.active,
      };
      return editingProduct
        ? api.updateProduct(editingProduct.id, payload)
        : api.createProduct(payload);
    },
    onSuccess: (saved) => {
      notify.success(`${editingProduct ? 'Updated' : 'Created'} product "${saved.name}".`);
      setModalOpen(false);
      setEditingProduct(null);
      setForm(emptyForm);
      void queryClient.invalidateQueries({ queryKey: ['products-list'] });
      void queryClient.invalidateQueries({ queryKey: ['products-active'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not save product')),
  });

  const toggleMutation = useMutation({
    mutationFn: (id: number) => api.toggleProductActive(id),
    onSuccess: (updated) => {
      notify.success(`"${updated.name}" marked ${updated.active ? 'active' : 'inactive'}.`);
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['products-list'] });
      void queryClient.invalidateQueries({ queryKey: ['products-active'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not change product status')),
  });

  const deleteMutation = useMutation({
    mutationFn: (product: Product) => api.deleteProduct(product.id),
    onSuccess: (_, product) => {
      notify.success(`"${product.name}" deleted.`);
      setDeleteTarget(null);
      // Taken out of the lists already loaded, so the whole catalogue is not loaded again.
      for (const key of ['products-list', 'products-active']) {
        queryClient.setQueryData<Product[]>([key], (old) => old?.filter((p) => p.id !== product.id));
      }
      void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['stock-movements'] });
    },
    onError: (err) => {
      // Refused because it was used: the dialog says why and offers to make it inactive.
      if (analyzeApiError(err).statusCode !== 409) notify.error(getApiErrorMessage(err, 'Could not delete the product'));
    },
  });
  const deleteRefused =
    analyzeApiError(deleteMutation.error).statusCode === 409 ? getApiErrorMessage(deleteMutation.error) : null;

  function openDelete(p: Product) {
    deleteMutation.reset();
    setDeleteTarget(p);
  }

  function openCreate() {
    setEditingProduct(null);
    setForm(openCategory ? { ...emptyForm, category: openCategory === NO_CATEGORY ? '' : openCategory } : emptyForm);
    setModalOpen(true);
  }

  function openEdit(p: Product) {
    setEditingProduct(p);
    setForm({
      name: p.name,
      sku: p.sku || '',
      barcode: p.barcode || '',
      category: p.category || '',
      description: p.description || '',
      unit: p.unit || 'pcs',
      item_type: p.item_type || 'goods',
      purchase_price: String(p.purchase_price ?? 0),
      selling_price: String(p.selling_price ?? 0),
      mrp: p.mrp !== null && p.mrp !== undefined ? String(p.mrp) : '',
      tax_rate: String(p.tax_rate ?? 0),
      hsn_code: p.hsn_code || '',
      opening_stock: String(p.opening_stock ?? 0),
      reorder_level: String(p.reorder_level ?? 0),
      active: p.active,
    });
    setModalOpen(true);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-clay">Inventory Management / Products</p>
          <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">Products</h1>
          <p className="text-sm text-muted">
            Manage SKUs, barcodes, HSN codes, purchase & selling prices, GST slabs, stock levels, and reorder thresholds.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 rounded-xl bg-clay px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-graphite transition"
          >
            <Plus className="h-4 w-4" />
            Add Product
          </button>
        )}
      </div>

      <div className="inline-flex rounded-xl border border-line bg-white p-1" role="group" aria-label="Product view">
        {(
          [
            ['products', 'Products', List],
            ['categories', 'Categories', LayoutGrid],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            aria-pressed={view === key}
            onClick={() => switchView(key)}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold transition ${
              view === key ? 'bg-clay text-white' : 'text-muted hover:text-graphite'
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {openCategory && (
        <button
          type="button"
          onClick={() => setCategoryFilter('')}
          className="flex items-center gap-1.5 text-sm font-bold text-clay hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          All categories
        </button>
      )}

      <SectionCard
        title={
          showCards
            ? `Categories (${categoryCards.length})`
            : `${openCategory ? categoryLabel(openCategory) : 'Products Catalog'} (${filtered.length})`
        }
        action={
          <div className="flex flex-wrap gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-muted" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, SKU, HSN..."
                className="rounded-xl border border-line bg-white py-1.5 pl-8 pr-3 text-xs"
              />
            </div>
            {view === 'products' && (
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded-xl border border-line bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">All Categories</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {categoryLabel(c)}
                  </option>
                ))}
              </select>
            )}
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
              className="rounded-xl border border-line bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="all">All Status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
            {!showCards && (
              <button
                type="button"
                disabled={filtered.length === 0}
                onClick={() =>
                  void printReportDocument({
                    title: openCategory ? `Products: ${categoryLabel(openCategory)}` : 'Products Catalog',
                    subtitle: `${filtered.length} product(s)`,
                    sections: [
                      {
                        headers: ['Product', 'SKU', 'Category', 'HSN', 'Purchase ₹', 'Selling ₹', 'GST %', 'Stock', 'Reorder', 'Status'],
                        alignRightCols: [4, 5, 6, 7, 8],
                        rows: filtered.map((p) => [
                          p.name,
                          p.sku || '-',
                          p.category || '-',
                          p.hsn_code || '-',
                          money(p.purchase_price),
                          money(p.selling_price),
                          `${Number(p.tax_rate || 0)}%`,
                          p.item_type === 'service' ? 'N/A' : `${p.current_stock} ${p.unit}`,
                          p.item_type === 'service' ? '-' : `${p.reorder_level} ${p.unit}`,
                          p.active ? 'ACTIVE' : 'INACTIVE',
                        ]),
                      },
                    ],
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-2.5 py-1.5 text-xs font-bold text-graphite hover:bg-sand/40 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Printer className="h-3.5 w-3.5" /> Print
              </button>
            )}
          </div>
        }
      >
        {isLoading ? (
          <p className="py-10 text-center text-sm text-muted">Loading products...</p>
        ) : filtered.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">No products found.</p>
        ) : showCards ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {categoryCards.map((card) => (
              <button
                key={card.key}
                type="button"
                onClick={() => setCategoryFilter(card.key)}
                className="flex flex-col items-start rounded-xl border border-line bg-white p-4 text-left transition hover:border-clay hover:bg-sand/30"
              >
                <span className="max-w-full break-words text-base font-bold text-graphite">{categoryLabel(card.key)}</span>
                <span className="mt-1 block text-sm text-muted">
                  {card.count} {card.count === 1 ? 'product' : 'products'}
                </span>
                {card.lowStock > 0 && (
                  <span className="mt-3 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
                    {card.lowStock} low on stock
                  </span>
                )}
              </button>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-sand/30 uppercase tracking-wider text-muted">
                  <th className="px-3 py-2.5 font-bold">Product</th>
                  <th className="px-3 py-2.5 font-bold">SKU / Barcode</th>
                  <th className="px-3 py-2.5 font-bold">Category</th>
                  <th className="px-3 py-2.5 font-bold">HSN</th>
                  <th className="px-3 py-2.5 font-bold text-right">Purchase ₹</th>
                  <th className="px-3 py-2.5 font-bold text-right">Selling ₹</th>
                  <th className="px-3 py-2.5 font-bold text-right">GST %</th>
                  <th className="px-3 py-2.5 font-bold text-right">Stock</th>
                  <th className="px-3 py-2.5 font-bold text-right">Reorder</th>
                  <th className="px-3 py-2.5 font-bold">Status</th>
                  <th className="px-3 py-2.5 font-bold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {filtered.map((p) => (
                  <tr key={p.id} className="hover:bg-sand/20">
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-graphite">{p.name}</div>
                      <div className="text-[11px] text-muted">{p.item_type === 'service' ? 'Service' : `Unit: ${p.unit}`}</div>
                    </td>
                    <td className="px-3 py-2.5 text-muted">
                      <div>{p.sku || '-'}</div>
                      {p.barcode && <div className="text-[10px]">{p.barcode}</div>}
                    </td>
                    <td className="px-3 py-2.5">{p.category || '-'}</td>
                    <td className="px-3 py-2.5">{p.hsn_code || '-'}</td>
                    <td className="px-3 py-2.5 text-right">{money(p.purchase_price)}</td>
                    <td className="px-3 py-2.5 text-right font-bold">{money(p.selling_price)}</td>
                    <td className="px-3 py-2.5 text-right">{Number(p.tax_rate || 0)}%</td>
                    <td className="px-3 py-2.5 text-right font-bold">
                      {p.item_type === 'service' ? 'N/A' : `${p.current_stock} ${p.unit}`}
                    </td>
                    <td className="px-3 py-2.5 text-right text-muted">
                      {p.item_type === 'service' ? '-' : p.reorder_level}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          p.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {p.active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex justify-end gap-1">
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => openEdit(p)}
                            className="rounded-lg p-1.5 text-graphite hover:bg-sand/60"
                            title="Edit Product"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canToggle && (
                          <button
                            type="button"
                            onClick={() => toggleMutation.mutate(p.id)}
                            className="rounded-lg p-1.5 text-amber-700 hover:bg-amber-50"
                            title={p.active ? 'Deactivate' : 'Activate'}
                          >
                            <Power className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => openDelete(p)}
                            className="rounded-lg p-1.5 text-rose-700 hover:bg-rose-50"
                            title="Delete Product"
                            aria-label={`Delete ${p.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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

      {deleteTarget && (
        <DeleteDialog
          title="Delete this product?"
          subject={[deleteTarget.name, deleteTarget.sku].filter(Boolean).join(' · ')}
          note="It will disappear from Products and from new bills, and cannot be brought back from the app. The audit log keeps a record. A product that was already used cannot be deleted, only made inactive."
          warning={
            deleteTarget.item_type !== 'service' && Number(deleteTarget.current_stock) > 0
              ? `It still has ${deleteTarget.current_stock} ${deleteTarget.unit} in stock, which will no longer be counted.`
              : undefined
          }
          noun="Product"
          pending={deleteMutation.isPending || toggleMutation.isPending}
          onDelete={() => deleteMutation.mutate(deleteTarget)}
          onClose={() => setDeleteTarget(null)}
          refused={deleteRefused}
          onDeactivate={canToggle && deleteTarget.active ? () => toggleMutation.mutate(deleteTarget.id) : undefined}
        />
      )}

      {/* Product Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl border border-line bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-graphite">{editingProduct ? 'Edit Product' : 'Add New Product'}</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-muted">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-graphite">Product Name *</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Type</label>
                <select
                  value={form.item_type}
                  onChange={(e) => setForm({ ...form, item_type: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                >
                  <option value="goods">Goods (Stocked)</option>
                  <option value="service">Service</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">SKU / Code</label>
                <input
                  type="text"
                  value={form.sku}
                  onChange={(e) => setForm({ ...form, sku: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Barcode</label>
                <input
                  type="text"
                  value={form.barcode}
                  onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Category</label>
                <input
                  type="text"
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Unit of Measure</label>
                <input
                  type="text"
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">HSN / SAC Code</label>
                <input
                  type="text"
                  value={form.hsn_code}
                  onChange={(e) => setForm({ ...form, hsn_code: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">GST Rate %</label>
                <select
                  value={form.tax_rate}
                  onChange={(e) => setForm({ ...form, tax_rate: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                >
                  {[0, 5, 12, 18, 28].map((r) => (
                    <option key={r} value={String(r)}>
                      {r}%
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Purchase Price (₹)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.purchase_price}
                  onChange={(e) => setForm({ ...form, purchase_price: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Selling Price (₹)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.selling_price}
                  onChange={(e) => setForm({ ...form, selling_price: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">MRP (₹)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.mrp}
                  onChange={(e) => setForm({ ...form, mrp: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              {!editingProduct && (
                <div>
                  <label className="mb-1 block text-xs font-bold text-graphite">Opening Stock</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.opening_stock}
                    onChange={(e) => setForm({ ...form, opening_stock: e.target.value })}
                    className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                  />
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Reorder Threshold</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.reorder_level}
                  onChange={(e) => setForm({ ...form, reorder_level: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="mb-1 block text-xs font-bold text-graphite">Description</label>
                <input
                  type="text"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-xl border border-line px-4 py-2 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saveMutation.isPending || !form.name.trim()}
                onClick={() => saveMutation.mutate()}
                className="rounded-xl bg-clay px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {saveMutation.isPending ? 'Saving...' : 'Save Product'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
