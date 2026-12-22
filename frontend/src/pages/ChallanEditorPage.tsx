import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ChevronRight, Eye, Plus, Save, Trash2, Truck, UserPlus } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { NewCustomerModal } from '../components/billing/QuickCreateModals';
import { btnOutline, btnPrimary, Card, Field, inputCls } from '../components/billing/ui';
import { ChallanViewer } from '../components/ChallanViewer';
import { WorkspaceLoader } from '../components/WorkspaceLoader';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { api } from '../services/api';
import type { Challan, ChallanDraft, ChallanInput, ChallanItemInput, ChallanReason, Customer, Product } from '../types/api';
import { hasPermission } from '../utils/access';
import { calculateChallan, canEditChallan, CHALLAN_REASONS, customerStreet, rupees } from '../utils/challans';
import { getApiErrorMessage } from '../utils/errors';
import { localDateKey } from '../utils/format';
import { findGstState, GST_STATES, sameState } from '../utils/gstStates';

const GST_RATES = [0, 0.25, 3, 5, 12, 18, 28];
const TRANSPORT_MODES = ['Road', 'Rail', 'Air', 'Ship', 'Courier', 'By hand'];

type Line = ChallanItemInput & { key: number };
type TextKey =
  | 'challan_number' | 'challan_date' | 'order_ref_no' | 'order_date'
  | 'consignee_name' | 'consignee_address' | 'consignee_city' | 'consignee_pincode' | 'consignee_state' | 'consignee_gstin'
  | 'reason_other' | 'transport_mode' | 'vehicle_number' | 'transporter_name' | 'lr_number' | 'eway_bill_no' | 'removal_at' | 'remarks';
type Form = Record<TextKey, string> & { client_id: number | null; reason: ChallanReason; charge_gst: boolean; lines: Line[] };

let lineKey = 0;
const withKey = (item: ChallanItemInput): Line => ({ ...item, key: (lineKey += 1) });

/** GST is printed when the goods are, or may become, a supply to the consignee. */
const chargesGst = (reason: ChallanReason) => reason === 'sale' || reason === 'supply_on_approval';

function blankForm(): Form {
  return {
    challan_number: '', challan_date: localDateKey(), order_ref_no: '', order_date: '',
    consignee_name: '', consignee_address: '', consignee_city: '', consignee_pincode: '', consignee_state: '', consignee_gstin: '',
    reason_other: '', transport_mode: '', vehicle_number: '', transporter_name: '', lr_number: '', eway_bill_no: '', removal_at: '', remarks: '',
    client_id: null, reason: 'sale', charge_gst: true, lines: [],
  };
}

function formFrom(entry: ChallanInput): Form {
  const form = blankForm();
  for (const key of Object.keys(form) as (keyof Form)[]) {
    if (key !== 'lines') Object.assign(form, { [key]: entry[key] ?? (key === 'client_id' ? null : '') });
  }
  form.lines = entry.items.map(withKey);
  return form;
}

function savedEntry({ document }: Challan): ChallanInput {
  return { ...document, items: document.items.map(({ amount: _amount, ...item }) => item) };
}

export function ChallanEditorPage() {
  const id = Number(useParams().challanId) || 0;
  const [params] = useSearchParams();
  const billId = id ? 0 : Number(params.get('bill')) || 0;
  const { data, error } = useQuery({
    queryKey: ['challan', id],
    queryFn: () => api.getChallan(id),
    enabled: id > 0,
    refetchOnMount: true,
  });
  const { data: source, error: sourceError } = useQuery({
    queryKey: ['challans', 'from-bill', billId],
    queryFn: () => api.getChallanDraftFromBill(billId),
    enabled: billId > 0,
    // Always read again: the invoice, or the challans already made from it, may have changed.
    gcTime: 0,
    staleTime: 0,
    refetchOnMount: true,
  });
  if (billId) {
    if (sourceError) return <p role="alert" className="text-[13px] text-[#DC2626]">{getApiErrorMessage(sourceError, 'Could not open the invoice')}</p>;
    if (!source) return <WorkspaceLoader label="Copying the invoice" />;
    return <ChallanEditor key={`bill-${billId}`} source={source} />;
  }
  if (!id) return <ChallanEditor />;
  if (error) return <p role="alert" className="text-[13px] text-[#DC2626]">{getApiErrorMessage(error, 'Could not open the challan')}</p>;
  if (!data) return <WorkspaceLoader label="Opening the challan" />;
  if (!canEditChallan(data.status)) {
    return <p className="text-[13px] text-[#475569]">Delivery challan {data.challan_number} is already {data.status}, so it cannot be changed.</p>;
  }
  return <ChallanEditor key={data.id} saved={data} />;
}

function ChallanEditor({ saved, source }: { saved?: Challan; source?: ChallanDraft }) {
  const { user } = useAuth();
  const notify = useNotify();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canSave = hasPermission(user?.role, 'bill_create');
  const canAddCustomer = hasPermission(user?.role, 'customer_manage');

  // The same cached lists as the invoice screen, so moving between them loads nothing twice.
  const { data: organization } = useQuery({ queryKey: ['org-settings'], queryFn: api.getOrganizationSettings });
  const { data: generalSettings } = useQuery({ queryKey: ['general-settings'], queryFn: api.getGeneralSettings });
  const { data: customers = [] } = useQuery({ queryKey: ['customers-active'], queryFn: () => api.getCustomers({ active_only: true }) });
  const { data: products = [] } = useQuery({ queryKey: ['products-active'], queryFn: () => api.getProducts({ active_only: true }) });
  const { data: next } = useQuery({
    queryKey: ['challans', 'next-number'],
    queryFn: api.getNextChallanNumber,
    enabled: !saved,
    refetchOnMount: true,
  });

  const [form, setForm] = useState<Form>(() => {
    if (saved) return formFrom(savedEntry(saved));
    // The goods leave today, whatever the date on the invoice.
    return source ? { ...formFrom(source.draft), challan_date: localDateKey() } : blankForm();
  });
  const [dirty, setDirty] = useState(false);
  const [gstChosen, setGstChosen] = useState(Boolean(saved || source));
  const [customerOpen, setCustomerOpen] = useState(false);
  const [customerModal, setCustomerModal] = useState(false);
  const [itemQuery, setItemQuery] = useState('');
  const [itemOpen, setItemOpen] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const itemRef = useRef<HTMLInputElement>(null);

  const patch = (changes: Partial<Form>) => {
    setForm((f) => ({ ...f, ...changes }));
    setDirty(true);
  };
  const patchLine = (key: number, changes: Partial<ChallanItemInput>) =>
    patch({ lines: form.lines.map((l) => (l.key === key ? { ...l, ...changes } : l)) });

  // A challan that goes with an invoice keeps the invoice's kind of GST, even when the goods go to another state.
  const billedSupply = source?.draft.supply_type ?? (saved?.status === 'with_invoice' ? saved.document.supply_type : null);
  const interState = billedSupply ? billedSupply === 'inter_state' : Boolean(form.consignee_state && organization?.state && !sameState(form.consignee_state, organization.state));
  const entry = useMemo<ChallanInput>(() => {
    const { lines, ...fields } = form;
    return {
      ...fields,
      order_date: form.order_date || null,
      removal_at: form.removal_at || null,
      supply_type: interState ? 'inter_state' : 'intra_state',
      items: lines.map(({ key: _key, ...item }) => item),
    };
  }, [form, interState]);
  const totals = useMemo(() => calculateChallan(entry), [entry]);

  const customerMatches = useMemo(() => {
    const q = form.consignee_name.trim().toLowerCase();
    const matches = q && !form.client_id
      ? customers.filter((c) => [c.name, c.company_name, c.phone, c.gst_number].some((v) => v?.toLowerCase().includes(q)))
      : customers;
    return matches.slice(0, 12);
  }, [customers, form.consignee_name, form.client_id]);

  const productMatches = useMemo(() => {
    const q = itemQuery.trim().toLowerCase();
    const matches = q
      ? products.filter((p) => [p.name, p.sku, p.barcode, p.hsn_code].some((v) => v?.toLowerCase().includes(q)))
      : products;
    return matches.slice(0, 15);
  }, [products, itemQuery]);

  function pickCustomer(c: Customer) {
    patch({
      client_id: c.id,
      consignee_name: (c.company_name || c.name).slice(0, 150),
      consignee_address: customerStreet(c),
      consignee_city: c.city || '',
      consignee_pincode: c.pincode || '',
      consignee_state: findGstState(c.state)?.name || c.state || '',
      consignee_gstin: c.gst_number || '',
    });
    setCustomerOpen(false);
  }

  function addLine(product?: Product) {
    const description = (product?.name ?? itemQuery).trim().slice(0, 255);
    if (!description) return;
    const line = withKey({
      product_id: product?.id ?? null,
      description,
      hsn_code: product?.hsn_code || '',
      unit: product?.unit || 'pcs',
      quantity: 1,
      rate: Number(product?.selling_price || 0),
      tax_rate: Number(product?.tax_rate ?? generalSettings?.default_tax_rate ?? 18),
      remarks: '',
    });
    patch({ lines: [...form.lines, line] });
    setItemQuery('');
    itemRef.current?.focus();
  }

  function onItemKey(e: KeyboardEvent) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = itemQuery.trim().toLowerCase();
    if (!q) return;
    // A scanned barcode or exact name picks the product; otherwise the first match; otherwise a one-off line.
    addLine(products.find((p) => [p.barcode, p.sku, p.name].some((v) => v?.toLowerCase() === q)) ?? productMatches[0]);
  }

  function setReason(reason: ChallanReason) {
    patch({ reason, ...(gstChosen ? {} : { charge_gst: chargesGst(reason) }) });
  }

  function problem() {
    if (!form.consignee_name.trim()) return 'Enter the consignee name.';
    if (!form.challan_date) return 'Enter the challan date.';
    if (form.reason === 'others' && !form.reason_other.trim()) return 'Write the reason next to Others.';
    if (!form.lines.length) return 'Add at least one item.';
    if (form.lines.some((l) => !l.description.trim() || !(l.quantity > 0))) return 'Every item needs a description and a quantity above 0.';
    return null;
  }

  const save = useMutation({
    mutationFn: () => (saved ? api.updateChallan(saved.id, entry) : api.createChallan({ ...entry, source_bill_id: source?.bill_id })),
    onSuccess: (challan) => {
      notify.success(`${saved ? 'Updated' : 'Saved'} delivery challan ${challan.challan_number}.`);
      queryClient.setQueryData(['challan', challan.id], challan);
      void queryClient.invalidateQueries({ queryKey: ['challans'] });
      navigate(`/billing/challans?view=${challan.id}`, { replace: true });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not save the challan')),
  });

  function ifComplete(action: () => void) {
    const message = problem();
    if (message) notify.warning(message);
    else action();
  }

  const text = (key: TextKey, label: string, options: { type?: string; max?: number; placeholder?: string; className?: string; list?: string } = {}) => (
    <Field label={label} htmlFor={`dc-${key}`} className={options.className}>
      <input
        id={`dc-${key}`}
        type={options.type || 'text'}
        value={form[key]}
        maxLength={options.max}
        placeholder={options.placeholder}
        list={options.list}
        onChange={(e) => patch({ [key]: e.target.value } as Partial<Form>)}
        className={inputCls}
      />
    </Field>
  );
  const grid = 'grid grid-cols-1 gap-x-4 gap-y-3 p-4 sm:grid-cols-2 lg:grid-cols-6';
  const th = 'border-b border-[#E1E6EE] px-2 py-2';
  const td = 'border-b border-[#EEF1F5] px-1.5 py-1';
  const small = `${inputCls} h-8 px-2 text-[12.5px]`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11.5px] text-[#64748B]">
            Transactions <ChevronRight className="inline h-3 w-3" /> Delivery challans
          </p>
          <h1 className="mt-1 text-[21px] font-bold tracking-tight text-[#0F172A]">{saved ? `Edit ${saved.challan_number}` : 'New delivery challan'}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={btnOutline}
            onClick={() => (!dirty || window.confirm('Leave without saving this challan?')) && navigate(source ? '/billing/all-bills' : '/billing/challans')}
          >
            Back
          </button>
          <button type="button" className={btnOutline} onClick={() => ifComplete(() => setPreviewing(true))}>
            <Eye className="h-4 w-4" /> Preview
          </button>
          {canSave && (
            <button type="button" className={btnPrimary} disabled={save.isPending || !organization} onClick={() => ifComplete(() => save.mutate())}>
              <Save className="h-4 w-4" /> {save.isPending ? 'Saving...' : 'Save and view'}
            </button>
          )}
        </div>
      </div>

      {source && (
        <div className="space-y-1 rounded-[4px] border border-[#A7E3C4] bg-[#ECFDF3] px-3 py-2 text-[12px] text-[#166534]">
          <p className="flex items-center gap-2">
            <Truck className="h-3.5 w-3.5 shrink-0" />
            <span>
              Copied from invoice <b>{source.bill_number}</b>. The invoice already reduced stock, so this challan does not reduce it again.
            </span>
          </p>
          {source.services_left_out.length > 0 && <p className="pl-[22px]">Left out because they are services: {source.services_left_out.join(', ')}.</p>}
        </div>
      )}
      {source && source.existing_challans.length > 0 && (
        <p role="status" className="flex items-center gap-2 rounded-[4px] border border-[#F2C94C] bg-[#FFF8E1] px-3 py-2 text-[12px] text-[#7A5600]">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>
            This invoice already has {source.existing_challans.length === 1 ? 'challan' : 'challans'} <b>{source.existing_challans.join(', ')}</b>. If you are
            sending the goods in parts, keep only what goes out now.
          </span>
        </p>
      )}

      <Card title="Challan details">
        <div className={grid}>
          {text('challan_number', 'Challan no.', { max: 16, placeholder: next ? `${next.challan_number} (automatic)` : 'Automatic', className: 'lg:col-span-2' })}
          {text('challan_date', 'Challan date', { type: 'date' })}
          {text('order_ref_no', 'Order / ref. no.', { max: 50, className: 'lg:col-span-2' })}
          {text('order_date', 'Order date', { type: 'date' })}
        </div>
      </Card>

      <Card title="Consignee (ship to)">
        <div className={grid}>
          <Field label="Name" htmlFor="dc-consignee_name" required className="relative sm:col-span-2">
            <div className="flex gap-1.5">
              <div className="relative min-w-0 flex-1">
                <input
                  id="dc-consignee_name"
                  autoComplete="off"
                  value={form.consignee_name}
                  maxLength={150}
                  placeholder="Search customers or type a name"
                  onFocus={() => setCustomerOpen(true)}
                  onBlur={() => setCustomerOpen(false)}
                  onChange={(e) => {
                    patch({ consignee_name: e.target.value, client_id: null });
                    setCustomerOpen(true);
                  }}
                  className={inputCls}
                />
                {customerOpen && customerMatches.length > 0 && (
                  <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-[4px] border border-[#DDE3EC] bg-white py-1 shadow-xl">
                    {customerMatches.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        tabIndex={-1}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          pickCustomer(c);
                        }}
                        className="block w-full px-3 py-2 text-left text-[12.5px] hover:bg-[#EEF0F5]"
                      >
                        <span className="block truncate font-semibold text-[#0F172A]">{c.company_name || c.name}</span>
                        <span className="block truncate text-[11px] text-[#64748B]">{[c.phone, c.gst_number, c.city].filter(Boolean).join(' · ')}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {canAddCustomer && (
                <button type="button" className={`${btnOutline} px-2.5`} onClick={() => setCustomerModal(true)} title="Add new customer" aria-label="Add new customer">
                  <UserPlus className="h-4 w-4" />
                </button>
              )}
            </div>
          </Field>
          {text('consignee_address', 'Address', { max: 255, className: 'sm:col-span-2 lg:col-span-4' })}
          {text('consignee_city', 'City', { max: 120 })}
          {text('consignee_pincode', 'PIN code', { max: 12 })}
          <Field label="State" htmlFor="dc-consignee_state" className="lg:col-span-2">
            <select id="dc-consignee_state" value={form.consignee_state} onChange={(e) => patch({ consignee_state: e.target.value })} className={inputCls}>
              <option value="">Select state</option>
              {form.consignee_state && !findGstState(form.consignee_state) && <option value={form.consignee_state}>{form.consignee_state}</option>}
              {GST_STATES.map((s) => (
                <option key={s.code} value={s.name}>
                  {s.code} – {s.name}
                </option>
              ))}
            </select>
          </Field>
          {text('consignee_gstin', 'GSTIN', { max: 15, className: 'lg:col-span-2' })}
        </div>
      </Card>

      <Card title="Reason and transport">
        <div className={grid}>
          <div role="radiogroup" aria-label="Reason for transport" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-[#0F172A] sm:col-span-2 lg:col-span-6">
            {CHALLAN_REASONS.map(([key, label]) => (
              <label key={key} className="flex items-center gap-1.5">
                <input type="radio" name="dc-reason" checked={form.reason === key} onChange={() => setReason(key)} className="h-4 w-4 accent-[#0F2147]" />
                {label}
              </label>
            ))}
            {form.reason === 'others' && (
              <input
                aria-label="Other reason"
                autoFocus
                value={form.reason_other}
                maxLength={60}
                placeholder="Write the reason"
                onChange={(e) => patch({ reason_other: e.target.value })}
                className={`${small} !w-56`}
              />
            )}
          </div>
          {text('transport_mode', 'Mode of transport', { max: 40, list: 'dc-modes', className: 'lg:col-span-2' })}
          {text('vehicle_number', 'Vehicle no.', { max: 40, className: 'lg:col-span-2' })}
          {text('transporter_name', 'Transporter name', { max: 120, className: 'lg:col-span-2' })}
          {text('lr_number', 'LR / docket no.', { max: 40, className: 'lg:col-span-2' })}
          {text('eway_bill_no', 'E-way bill no.', { max: 40, className: 'lg:col-span-2' })}
          {text('removal_at', 'Date and time of removal', { type: 'datetime-local', className: 'lg:col-span-2' })}
          <datalist id="dc-modes">
            {TRANSPORT_MODES.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </div>
      </Card>

      <Card
        title="Goods"
        aside={
          <label className="flex items-center gap-1.5 text-[12px] font-medium text-[#334155]">
            <input
              type="checkbox"
              checked={form.charge_gst}
              onChange={(e) => {
                setGstChosen(true);
                patch({ charge_gst: e.target.checked });
              }}
              className="h-3.5 w-3.5 accent-[#0F2147]"
            />
            Show GST {form.charge_gst && (interState ? '(IGST)' : '(CGST + SGST)')}
          </label>
        }
      >
        <div className="relative flex gap-2 p-4 pb-3">
          <div className="relative min-w-0 max-w-xl flex-1">
            <input
              ref={itemRef}
              aria-label="Add an item"
              autoComplete="off"
              value={itemQuery}
              placeholder="Scan a barcode, search products or type an item, then press Enter"
              onFocus={() => setItemOpen(true)}
              onBlur={() => setItemOpen(false)}
              onChange={(e) => setItemQuery(e.target.value)}
              onKeyDown={onItemKey}
              className={inputCls}
            />
            {itemOpen && productMatches.length > 0 && (
              <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-[4px] border border-[#DDE3EC] bg-white py-1 shadow-xl">
                {productMatches.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    tabIndex={-1}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      addLine(p);
                    }}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-[12.5px] hover:bg-[#EEF0F5]"
                  >
                    <span className="min-w-0 truncate font-semibold text-[#0F172A]">{p.name}</span>
                    <span className="shrink-0 text-[11px] text-[#64748B]">
                      ₹{rupees(p.selling_price)}
                      {p.item_type !== 'service' && ` · Stock ${p.current_stock} ${p.unit}`}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button type="button" className={btnOutline} disabled={!itemQuery.trim()} onClick={() => addLine()} title="Add exactly what is typed, without a saved product">
            <Plus className="h-4 w-4" /> Add as typed
          </button>
        </div>

        <div className="overflow-x-auto border-t border-[#E7EBF1]">
          <table className="w-full min-w-[980px] border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#F3F5F9] text-left text-[11.5px] font-semibold text-[#334155]">
                <th className={`${th} w-10 pl-4`}>S.No</th>
                <th className={th}>Description of goods</th>
                <th className={`${th} w-28`}>HSN code</th>
                <th className={`${th} w-24 text-right`}>Qty</th>
                <th className={`${th} w-20`}>Unit</th>
                <th className={`${th} w-28 text-right`}>Rate (₹)</th>
                {form.charge_gst && <th className={`${th} w-20 text-right`}>GST %</th>}
                <th className={`${th} w-28 text-right`}>Value (₹)</th>
                <th className={`${th} w-40`}>Remarks</th>
                <th className={`${th} w-10`} aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {form.lines.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-[#64748B]">
                    No goods added yet.
                  </td>
                </tr>
              )}
              {form.lines.map((line, i) => {
                const field = (key: 'description' | 'hsn_code' | 'unit' | 'remarks', label: string, max: number) => (
                  <input
                    aria-label={`Line ${i + 1} ${label}`}
                    value={line[key]}
                    maxLength={max}
                    onChange={(e) => patchLine(line.key, { [key]: e.target.value })}
                    className={small}
                  />
                );
                const number = (key: 'quantity' | 'rate', label: string) => (
                  <input
                    aria-label={`Line ${i + 1} ${label}`}
                    type="number"
                    min="0"
                    step={key === 'rate' ? '0.01' : 'any'}
                    value={line[key]}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => patchLine(line.key, { [key]: Math.max(0, Number(e.target.value)) })}
                    className={`${small} text-right tabular-nums`}
                  />
                );
                return (
                  <tr key={line.key}>
                    <td className={`${td} pl-4 text-[#64748B]`}>{i + 1}</td>
                    <td className={td}>{field('description', 'description', 255)}</td>
                    <td className={td}>{field('hsn_code', 'HSN code', 12)}</td>
                    <td className={td}>{number('quantity', 'quantity')}</td>
                    <td className={td}>{field('unit', 'unit', 12)}</td>
                    <td className={td}>{number('rate', 'rate')}</td>
                    {form.charge_gst && (
                      <td className={td}>
                        <select
                          aria-label={`Line ${i + 1} GST rate`}
                          value={line.tax_rate}
                          onChange={(e) => patchLine(line.key, { tax_rate: Number(e.target.value) })}
                          className={small}
                        >
                          {[...new Set([...GST_RATES, line.tax_rate])]
                            .sort((a, b) => a - b)
                            .map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                        </select>
                      </td>
                    )}
                    <td className={`${td} px-2 text-right font-semibold tabular-nums`}>{rupees(totals.items[i].amount)}</td>
                    <td className={td}>{field('remarks', 'remarks', 100)}</td>
                    <td className={`${td} text-center`}>
                      <button
                        type="button"
                        onClick={() => patch({ lines: form.lines.filter((l) => l.key !== line.key) })}
                        className="rounded p-1.5 text-[#94A3B8] hover:bg-rose-50 hover:text-[#DC2626]"
                        aria-label={`Remove line ${i + 1}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-1 gap-6 p-4 md:grid-cols-[1fr_280px]">
          <Field label="Remarks" htmlFor="dc-remarks">
            <textarea
              id="dc-remarks"
              rows={3}
              maxLength={300}
              value={form.remarks}
              onChange={(e) => patch({ remarks: e.target.value })}
              className={`${inputCls} h-auto py-2`}
            />
          </Field>
          <dl className="space-y-1 text-[12.5px] text-[#334155]">
            {(form.charge_gst
              ? [
                  ['Taxable value', totals.taxable_amount],
                  ...(interState ? [['IGST', totals.igst_amount]] : [['CGST', totals.cgst_amount], ['SGST', totals.sgst_amount]]),
                ]
              : []
            ).map(([label, value]) => (
              <div key={label} className="flex justify-between">
                <dt>{label}</dt>
                <dd className="tabular-nums">₹{rupees(Number(value))}</dd>
              </div>
            ))}
            <div className="flex justify-between border-t border-[#0F2147] pt-1.5 text-[15px] font-bold text-[#0F172A]">
              <dt>Total value</dt>
              <dd className="tabular-nums">₹{rupees(totals.total_amount)}</dd>
            </div>
          </dl>
        </div>
      </Card>

      {customerModal && (
        <NewCustomerModal
          defaultState={organization?.state}
          onClose={() => setCustomerModal(false)}
          onCreated={(c) => {
            setCustomerModal(false);
            pickCustomer(c);
          }}
        />
      )}
      {previewing && <ChallanViewer challan={totals} canPrint={false} onClose={() => setPreviewing(false)} />}
    </div>
  );
}
