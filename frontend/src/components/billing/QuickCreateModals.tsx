import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

import { useNotify } from '../../contexts/NotificationContext';
import { CUSTOMERS_QUERY } from '../../hooks/useCustomers';
import { api } from '../../services/api';
import type { Customer, Product } from '../../types/api';
import { addToCustomers, customerTitle } from '../../utils/customers';
import { getApiErrorMessage } from '../../utils/errors';
import { GST_STATES } from '../../utils/gstStates';
import { btnOutline, btnPrimary, Field, inputCls } from './ui';

function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-xl rounded-[6px] border border-[#DDE3EC] bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#E7EBF1] px-5 py-3">
          <h3 className="text-[12px] font-bold uppercase tracking-[0.08em] text-[#1E293B]">{title}</h3>
          <button type="button" onClick={onClose} className="rounded p-1 text-[#64748B] hover:bg-[#F1F5F9]" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="grid grid-cols-1 gap-3 px-5 py-4 sm:grid-cols-2">{children}</div>
        <div className="flex justify-end gap-2 border-t border-[#E7EBF1] px-5 py-3">{footer}</div>
      </div>
    </div>
  );
}

const EMPTY_CUSTOMER = {
  company_name: '',
  name: '',
  phone: '',
  email: '',
  gst_number: '',
  address_line1: '',
  city: '',
  state: '',
  pincode: '',
};

export function NewCustomerModal({
  defaultState,
  onClose,
  onCreated,
}: {
  defaultState?: string | null;
  onClose: () => void;
  onCreated: (customer: Customer) => void;
}) {
  const notify = useNotify();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ ...EMPTY_CUSTOMER, state: defaultState || '' });
  const set = (patch: Partial<typeof form>) => setForm((prev) => ({ ...prev, ...patch }));

  const mutation = useMutation({
    mutationFn: () => {
      const state = GST_STATES.find((s) => s.name === form.state);
      return api.createCustomer({
        company_name: form.company_name.trim(),
        name: form.name.trim(),
        phone: form.phone.trim(),
        email: form.email.trim() || undefined,
        gst_number: form.gst_number.trim().toUpperCase() || undefined,
        address_line1: form.address_line1.trim() || undefined,
        city: form.city.trim() || undefined,
        state: form.state.trim() || undefined,
        state_code: state?.code,
        pincode: form.pincode.trim() || undefined,
        active: true,
      });
    },
    onSuccess: (created) => {
      notify.success(`Customer "${customerTitle(created)}" created and selected.`);
      // Added to the loaded list, so the whole list is not loaded again for one new customer.
      queryClient.setQueryData<Customer[]>(CUSTOMERS_QUERY, (list) => list && addToCustomers(list, created));
      onCreated(created);
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Failed to create customer')),
  });

  return (
    <Modal
      title="Add new customer"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={btnOutline}>
            Cancel
          </button>
          <button
            type="button"
            className={btnPrimary}
            disabled={mutation.isPending || !form.company_name.trim() || !form.name.trim() || !form.phone.trim()}
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending ? 'Saving...' : 'Create & select'}
          </button>
        </>
      }
    >
      <Field label="Business / trade name" htmlFor="nc-company" required>
        <input
          id="nc-company"
          autoFocus
          required
          maxLength={150}
          className={inputCls}
          value={form.company_name}
          onChange={(e) => set({ company_name: e.target.value })}
        />
      </Field>
      <Field label="Customer name" htmlFor="nc-name" required>
        <input id="nc-name" required maxLength={120} className={inputCls} value={form.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="Mobile" htmlFor="nc-phone" required>
        <input id="nc-phone" className={inputCls} value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
      </Field>
      <Field label="GSTIN" htmlFor="nc-gstin">
        <input
          id="nc-gstin"
          className={`${inputCls} uppercase`}
          maxLength={15}
          value={form.gst_number}
          onChange={(e) => set({ gst_number: e.target.value.toUpperCase() })}
        />
      </Field>
      <Field label="Billing address" htmlFor="nc-address" className="sm:col-span-2">
        <input id="nc-address" className={inputCls} value={form.address_line1} onChange={(e) => set({ address_line1: e.target.value })} />
      </Field>
      <Field label="City" htmlFor="nc-city">
        <input id="nc-city" className={inputCls} value={form.city} onChange={(e) => set({ city: e.target.value })} />
      </Field>
      <Field label="PIN code" htmlFor="nc-pin">
        <input id="nc-pin" className={inputCls} maxLength={6} value={form.pincode} onChange={(e) => set({ pincode: e.target.value })} />
      </Field>
      <Field label="State" htmlFor="nc-state">
        <select id="nc-state" className={inputCls} value={form.state} onChange={(e) => set({ state: e.target.value })}>
          <option value="">Select state</option>
          {GST_STATES.map((s) => (
            <option key={s.code} value={s.name}>
              {s.code} – {s.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Email" htmlFor="nc-email">
        <input id="nc-email" type="email" className={inputCls} value={form.email} onChange={(e) => set({ email: e.target.value })} />
      </Field>
    </Modal>
  );
}

export function NewProductModal({
  defaultTaxRate,
  initialName,
  onClose,
  onCreated,
}: {
  defaultTaxRate: number;
  initialName?: string;
  onClose: () => void;
  onCreated: (product: Product) => void;
}) {
  const notify = useNotify();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: initialName || '',
    sku: '',
    unit: 'pcs',
    item_type: 'goods' as 'goods' | 'service',
    hsn_code: '',
    purchase_price: '0',
    selling_price: '0',
    tax_rate: String(defaultTaxRate),
    opening_stock: '0',
    reorder_level: '5',
  });
  const set = (patch: Partial<typeof form>) => setForm((prev) => ({ ...prev, ...patch }));
  useEffect(() => set({ tax_rate: String(defaultTaxRate) }), [defaultTaxRate]);

  const mutation = useMutation({
    mutationFn: () =>
      api.createProduct({
        name: form.name.trim(),
        sku: form.sku.trim() || undefined,
        category: 'General',
        unit: form.unit.trim() || 'pcs',
        item_type: form.item_type,
        hsn_code: form.hsn_code.trim() || undefined,
        purchase_price: Number(form.purchase_price || 0),
        selling_price: Number(form.selling_price || 0),
        tax_rate: Number(form.tax_rate || 0),
        opening_stock: Number(form.opening_stock || 0),
        reorder_level: Number(form.reorder_level || 0),
        active: true,
      }),
    onSuccess: (created) => {
      notify.success(`Product "${created.name}" created and added to the invoice.`);
      void queryClient.invalidateQueries({ queryKey: ['products-active'] });
      void queryClient.invalidateQueries({ queryKey: ['products-list'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      onCreated(created);
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Failed to create product')),
  });

  const num = (key: keyof typeof form, label: string) => (
    <Field label={label} htmlFor={`np-${key}`}>
      <input
        id={`np-${key}`}
        type="number"
        min="0"
        step="0.01"
        className={`${inputCls} text-right tabular-nums`}
        value={form[key]}
        onChange={(e) => set({ [key]: e.target.value })}
      />
    </Field>
  );

  return (
    <Modal
      title="Add new item"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={btnOutline}>
            Cancel
          </button>
          <button type="button" className={btnPrimary} disabled={mutation.isPending || !form.name.trim()} onClick={() => mutation.mutate()}>
            {mutation.isPending ? 'Adding...' : 'Create & add to invoice'}
          </button>
        </>
      }
    >
      <Field label="Item name" htmlFor="np-name" required className="sm:col-span-2">
        <input id="np-name" autoFocus className={inputCls} value={form.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="Type" htmlFor="np-type">
        <select
          id="np-type"
          className={inputCls}
          value={form.item_type}
          onChange={(e) => set({ item_type: e.target.value as 'goods' | 'service' })}
        >
          <option value="goods">Goods</option>
          <option value="service">Service</option>
        </select>
      </Field>
      <Field label="SKU / barcode" htmlFor="np-sku">
        <input id="np-sku" className={inputCls} value={form.sku} onChange={(e) => set({ sku: e.target.value })} />
      </Field>
      <Field label="HSN / SAC" htmlFor="np-hsn">
        <input id="np-hsn" className={inputCls} value={form.hsn_code} onChange={(e) => set({ hsn_code: e.target.value })} />
      </Field>
      <Field label="Unit" htmlFor="np-unit">
        <input id="np-unit" className={inputCls} value={form.unit} onChange={(e) => set({ unit: e.target.value })} />
      </Field>
      {num('selling_price', 'Selling price (₹)')}
      {num('purchase_price', 'Purchase cost (₹)')}
      <Field label="GST %" htmlFor="np-tax">
        <select id="np-tax" className={inputCls} value={form.tax_rate} onChange={(e) => set({ tax_rate: e.target.value })}>
          {[0, 0.25, 3, 5, 12, 18, 28].map((r) => (
            <option key={r} value={String(r)}>
              {r}%
            </option>
          ))}
        </select>
      </Field>
      {form.item_type === 'goods' && num('opening_stock', 'Opening stock')}
      {form.item_type === 'goods' && num('reorder_level', 'Reorder level')}
    </Modal>
  );
}
