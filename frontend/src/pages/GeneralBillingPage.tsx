import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Download,
  Eye,
  PanelRight,
  PauseCircle,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  Truck,
  UserPlus,
  X,
} from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { BillDispatchFields, dispatchPayload, EMPTY_DISPATCH, hasDispatchDetails, type DispatchForm } from '../components/BillDispatchFields';
import { InvoiceCopyPicker, InvoiceFormatPicker, NoCopyChosen } from '../components/InvoiceCopyPicker';
import { downloadInvoicePdf, InvoicePDF, printInvoiceElement } from '../components/InvoicePDF';
import { NewCustomerModal, NewProductModal } from '../components/billing/QuickCreateModals';
import { btnOutline, btnPrimary, Card, Field, inputCls, readOnlyCls } from '../components/billing/ui';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { useInvoiceCopies } from '../hooks/useInvoiceCopies';
import { useInvoiceFormat } from '../hooks/useInvoiceFormat';
import { api } from '../services/api';
import type { Bill, BillDocType, BillInput, Challan, Customer, Product, Quotation, SupplyType } from '../types/api';
import { hasPermission } from '../utils/access';
import { bankAccounts } from '../utils/bankAccounts';
import { editBillPath, editBlockedReason } from '../utils/bills';
import { joinTransport, splitTransport } from '../utils/transport';
import { canMakeChallan, challanFromBillPath, customerStreet } from '../utils/challans';
import { getApiErrorMessage } from '../utils/errors';
import { addDaysToDateKey, formatDate, localDateKey } from '../utils/format';
import { findGstState, GST_STATES, sameState } from '../utils/gstStates';
import { amountToIndianRupeesWords } from '../utils/numberToWords';

/* ------------------------------------------------------------------ */
/* Types, constants and pure helpers                                   */
/* ------------------------------------------------------------------ */

interface DraftLine {
  key: string;
  product_id: number | null;
  description: string;
  hsn_code: string;
  unit: string;
  quantity: number;
  rate: number;
  discount_percent: number;
  /** A discount saved as an amount instead of a percentage. Used while discount_percent is 0. */
  fixed_discount?: number;
  tax_rate: number;
  available_stock: number | null;
}

interface ComputedLine extends DraftLine {
  gross: number;
  discount: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  tax: number;
  amount: number;
}

/** Everything needed to bring back an invoice put on hold (F8). Kept in this browser only. */
interface HeldInvoice {
  savedAt: string;
  docType: BillDocType;
  billDate: string;
  terms: string;
  dueDate: string;
  placeOfSupply: string;
  supplyType: SupplyType;
  customer: Customer | null;
  lines: DraftLine[];
  invoiceDiscount: number;
  autoRound: boolean;
  paymentMode: string;
  amountReceived: string;
  referenceNo: string;
  notes: string;
  dispatch: DispatchForm;
  isQuotation?: boolean;
  quoteGst?: boolean;
  /** Kept only in an open tab's draft: the quotation it edits or bills. */
  editingQuotation?: LinkedQuotation | null;
  sourceQuotation?: LinkedQuotation | null;
  /** Kept only in an open tab's draft: the delivery challan it bills. */
  sourceChallan?: LinkedQuotation | null;
  /** Kept only in an open tab's draft: the saved invoice it edits. */
  editingBill?: EditingBill | null;
}

/** The saved invoice being edited, as it was when it was opened. */
interface EditingBill {
  id: number;
  number: string;
  isGst: boolean;
  billDate: string;
  total: number;
  paid: number;
  irn: string;
  terms: string | null;
  revision: string | null;
  linkedChallans: string[];
  /** Quantity per product this invoice already took out of stock. */
  taken: Record<number, number>;
}

/** A quotation or challan linked to the form: being edited, or being turned into an invoice. */
interface LinkedQuotation {
  id: number;
  number: string;
}

/** What an invoice tab shows in the tab strip. */
export interface BillingTabSummary {
  customer: string;
  total: number;
  lines: number;
  kind: 'gst' | 'non_gst' | 'quotation';
  dirty: boolean;
  number: string;
  editingBillId?: number;
}

export interface GeneralBillingPageProps {
  /** Set when the screen runs inside an invoice tab: its draft is kept in this browser. */
  tabId?: string;
  /** Only the visible tab reacts to keyboard shortcuts and links. */
  active?: boolean;
  /** Changes whenever any tab saves, so the others pick up the next free number. */
  numberEpoch?: number;
  onSaved?: () => void;
  onSummary?: (summary: BillingTabSummary) => void;
  /** A link asked to open a quotation while this tab holds work: open it in a new tab instead. */
  onNeedFreshTab?: () => void;
}

const HOLD_KEY = 'travitbills.heldSalesInvoice';
const LIVE_PREVIEW_KEY = 'travitbills.livePreview';
const TAB_DRAFT_PREFIX = 'travitbills.billingTab.';

export function readTabDraft(tabId: string): HeldInvoice | null {
  try {
    const raw = window.localStorage.getItem(TAB_DRAFT_PREFIX + tabId);
    return raw ? (JSON.parse(raw) as HeldInvoice) : null;
  } catch {
    return null;
  }
}

export function clearTabDraft(tabId: string) {
  window.localStorage.removeItem(TAB_DRAFT_PREFIX + tabId);
}
const GST_RATES = [0, 0.25, 3, 5, 12, 18, 28];
const PAYMENT_MODES = ['Cash', 'UPI', 'Card', 'Bank Transfer', 'Cheque', 'Credit'];
const TERM_DAYS = [7, 15, 30, 45, 60];
const MIN_GRID_ROWS = 8;
/** Longest item description an invoice can store. */
const MAX_DESCRIPTION = 255;

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const fmt = (n: number | null | undefined) =>
  Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyFmt = (n: number) => Number(n.toFixed(3)).toLocaleString('en-IN');
const lineKey = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function readHeld(): HeldInvoice | null {
  try {
    const raw = window.localStorage.getItem(HOLD_KEY);
    return raw ? (JSON.parse(raw) as HeldInvoice) : null;
  } catch {
    return null;
  }
}

/** Mirrors backend calculation_service.py so the screen matches the saved bill. */
function computeInvoice(
  lines: DraftLine[],
  opts: { invoiceDiscount: number; isGst: boolean; interState: boolean; autoRound: boolean; allowDiscount: boolean },
) {
  const nets = lines.map((line) => {
    const gross = r2(Math.max(0, line.quantity || 0) * Math.max(0, line.rate || 0));
    const percent = Math.min(100, Math.max(0, line.discount_percent || 0));
    const discount = !opts.allowDiscount ? 0 : percent > 0 ? r2((gross * percent) / 100) : Math.min(gross, line.fixed_discount || 0);
    return { gross, discount, net: r2(Math.max(0, gross - discount)) };
  });
  const gross = r2(nets.reduce((s, n) => s + n.gross, 0));
  const subtotal = r2(nets.reduce((s, n) => s + n.net, 0));
  const invoiceDiscount = opts.allowDiscount ? r2(Math.min(subtotal, Math.max(0, opts.invoiceDiscount || 0))) : 0;

  const rows: ComputedLine[] = lines.map((line, i) => {
    const { net, discount } = nets[i];
    const share = subtotal > 0 && invoiceDiscount > 0 ? r2((net / subtotal) * invoiceDiscount) : 0;
    const taxable = r2(Math.max(0, net - share));
    const rate = opts.isGst ? Math.max(0, line.tax_rate || 0) : 0;
    let cgst = 0;
    let sgst = 0;
    let igst = 0;
    if (rate > 0 && taxable > 0) {
      if (opts.interState) igst = r2((taxable * rate) / 100);
      else {
        cgst = r2((taxable * rate) / 200);
        sgst = cgst;
      }
    }
    const tax = r2(cgst + sgst + igst);
    return { ...line, gross: nets[i].gross, discount, taxable, cgst, sgst, igst, tax, amount: r2(taxable + tax) };
  });

  const cgst = r2(rows.reduce((s, r) => s + r.cgst, 0));
  const sgst = r2(rows.reduce((s, r) => s + r.sgst, 0));
  const igst = r2(rows.reduce((s, r) => s + r.igst, 0));
  const taxTotal = r2(cgst + sgst + igst);
  const unrounded = r2(Math.max(0, subtotal - invoiceDiscount + taxTotal));
  const total = opts.autoRound ? Math.round(unrounded) : unrounded;

  return {
    rows,
    gross,
    itemDiscount: r2(gross - subtotal),
    invoiceDiscount,
    taxable: r2(subtotal - invoiceDiscount),
    cgst,
    sgst,
    igst,
    taxTotal,
    roundOff: r2(total - unrounded),
    total,
    quantity: rows.reduce((s, r) => s + Math.max(0, r.quantity || 0), 0),
  };
}

/** Rebuilds the fold-out dispatch fields from a saved entry. */
function dispatchFromPayload(p: BillInput): DispatchForm {
  const s = (v?: string | null) => v || '';
  const transport = splitTransport(p.transport_name);
  return {
    ...EMPTY_DISPATCH,
    shipToDifferent: Boolean(p.shipping_name || p.shipping_address || p.shipping_city || p.shipping_state || p.shipping_gstin),
    shipping_name: s(p.shipping_name),
    shipping_address: s(p.shipping_address),
    shipping_city: s(p.shipping_city),
    shipping_pincode: s(p.shipping_pincode),
    shipping_state: s(p.shipping_state),
    shipping_gstin: s(p.shipping_gstin),
    shipping_phone: s(p.shipping_phone),
    reverse_charge: Boolean(p.reverse_charge),
    transport_mode: transport.mode,
    transporter: transport.name,
    vehicle_number: s(p.vehicle_number),
    eway_bill_no: s(p.eway_bill_no),
    po_date: s(p.po_date),
  };
}

/** What a saved invoice took out of stock, per product. */
function stockTaken(bill: Bill) {
  const taken: Record<number, number> = {};
  if (bill.stock_posted && bill.doc_type !== 'credit_note') {
    for (const it of bill.items) if (it.product_id) taken[it.product_id] = (taken[it.product_id] || 0) + Number(it.quantity);
  }
  return taken;
}

/** A delivery challan as an invoice entry, so it loads into the form the same way as a quotation. */
function billInputFromChallan(c: Challan, customer?: Customer): BillInput {
  const d = c.document;
  // The invoice bills the customer's own address, so goods sent anywhere else need a Ship To.
  const sentElsewhere =
    d.client_id && !(customer && customerStreet(customer) === (d.consignee_address || '') && (customer.city || '') === (d.consignee_city || ''));
  return {
    is_gst: d.charge_gst,
    client_id: d.client_id,
    bill_date: d.challan_date,
    client_name: d.consignee_name,
    party_gstin: d.consignee_gstin,
    place_of_supply: d.consignee_state,
    supply_type: d.supply_type,
    billing_address: d.consignee_address,
    billing_city: d.consignee_city,
    billing_pincode: d.consignee_pincode,
    billing_state: d.consignee_state,
    ...(sentElsewhere && {
      shipping_name: d.consignee_name,
      shipping_address: d.consignee_address,
      shipping_city: d.consignee_city,
      shipping_pincode: d.consignee_pincode,
      shipping_state: d.consignee_state,
      shipping_gstin: d.consignee_gstin,
    }),
    transport_name: joinTransport(d.transport_mode || '', d.transporter_name || '').slice(0, 120) || null,
    vehicle_number: d.vehicle_number,
    eway_bill_no: d.eway_bill_no,
    reference_no: d.order_ref_no,
    po_date: d.order_date,
    notes: `Against delivery challan ${c.challan_number}`,
    items: d.items.map(({ amount: _amount, remarks: _remarks, ...item }) => item),
  };
}

function customerAddress(c: Customer | null) {
  if (!c) return '';
  return [c.address_line1, c.address_line2, c.city, c.state && c.pincode ? `${c.state} – ${c.pincode}` : c.state || c.pincode]
    .filter(Boolean)
    .join(', ');
}

const cellInput =
  'h-8 w-full rounded-[3px] border border-transparent bg-transparent px-1.5 text-[12.5px] hover:border-[#CBD3DF] focus:border-[#0F2147] focus:bg-white focus:outline-none disabled:hover:border-transparent';

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export function GeneralBillingPage({
  tabId,
  active = true,
  numberEpoch = 0,
  onSaved,
  onSummary,
  onNeedFreshTab,
}: GeneralBillingPageProps = {}) {
  const idSfx = tabId ? `-${tabId}` : '';
  const rootRef = useRef<HTMLDivElement>(null);
  const restoredRef = useRef(false);
  const autoNumberRef = useRef('');
  const { user } = useAuth();
  const notify = useNotify();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const canCreateBill = hasPermission(user?.role, 'bill_create');
  const canEditBill = hasPermission(user?.role, 'bill_edit');
  const canOverridePrice = hasPermission(user?.role, 'bill_price_override');
  const canApplyDiscount = hasPermission(user?.role, 'bill_discount_apply');
  const canPrint = hasPermission(user?.role, 'bill_print');
  const canManageCustomer = hasPermission(user?.role, 'customer_manage');
  const canManageProduct = hasPermission(user?.role, 'product_manage');

  const { data: generalSettings } = useQuery({ queryKey: ['general-settings'], queryFn: api.getGeneralSettings });
  const { data: organization } = useQuery({ queryKey: ['org-settings'], queryFn: api.getOrganizationSettings });
  const { data: customers = [] } = useQuery({
    queryKey: ['customers-active'],
    queryFn: () => api.getCustomers({ active_only: true }),
  });
  const { data: products = [] } = useQuery({
    queryKey: ['products-active'],
    queryFn: () => api.getProducts({ active_only: true }),
  });

  const defaultTax = Number(generalSettings?.default_tax_rate ?? 18);

  /* ---------- invoice state ---------- */
  const [docType, setDocType] = useState<BillDocType>('gst_tax_invoice');
  const [isQuotation, setIsQuotation] = useState(false);
  const [quoteGst, setQuoteGst] = useState(true);
  const [editingQuotation, setEditingQuotation] = useState<LinkedQuotation | null>(null);
  const [sourceQuotation, setSourceQuotation] = useState<LinkedQuotation | null>(null);
  const [sourceChallan, setSourceChallan] = useState<LinkedQuotation | null>(null);
  const [editingBill, setEditingBill] = useState<EditingBill | null>(null);
  const [billNumber, setBillNumber] = useState('');
  const [billDate, setBillDate] = useState(localDateKey());
  const [terms, setTerms] = useState(''); // '' none, number of days, or 'custom'
  const [dueDate, setDueDate] = useState('');
  const [placeOfSupply, setPlaceOfSupply] = useState('');
  const [supplyType, setSupplyType] = useState<SupplyType>('intra_state');
  const [autoRound, setAutoRound] = useState(true);
  const [invoiceDiscount, setInvoiceDiscount] = useState(0);
  const [discountInput, setDiscountInput] = useState('');
  const [paymentMode, setPaymentMode] = useState('Cash');
  const [amountReceived, setAmountReceived] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [notes, setNotes] = useState('');
  const [dispatch, setDispatch] = useState<DispatchForm>(EMPTY_DISPATCH);
  const [showDispatch, setShowDispatch] = useState(false);
  const [lines, setLines] = useState<DraftLine[]>([]);

  const [customerSearch, setCustomerSearch] = useState('');
  const [customerOpen, setCustomerOpen] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);

  /* quick item entry row */
  const [entryQuery, setEntryQuery] = useState('');
  const [entryProduct, setEntryProduct] = useState<Product | null>(null);
  const [entryOpen, setEntryOpen] = useState(false);
  const [entryQty, setEntryQty] = useState('1');
  const [entryRate, setEntryRate] = useState('');
  const [entryDisc, setEntryDisc] = useState('');
  const [entryGst, setEntryGst] = useState(18);

  /* modals and on-hold invoice */
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [productModalOpen, setProductModalOpen] = useState(false);
  const copies = useInvoiceCopies();
  const format = useInvoiceFormat();
  const [livePreview, setLivePreview] = useState(() => window.localStorage.getItem(LIVE_PREVIEW_KEY) === 'on');
  const [viewer, setViewer] = useState<{ bill: Bill; preview: boolean } | null>(null);
  const [pendingPrint, setPendingPrint] = useState<string | null>(null);
  const [held, setHeld] = useState<HeldInvoice | null>(() => readHeld());

  const customerInputRef = useRef<HTMLInputElement>(null);
  const itemInputRef = useRef<HTMLInputElement>(null);
  const entryQtyRef = useRef<HTMLInputElement>(null);
  const printRef = useRef<HTMLDivElement>(null);
  const settingsAppliedRef = useRef(false);

  const isGst = editingBill ? editingBill.isGst : isQuotation ? quoteGst : docType === 'gst_tax_invoice';
  const canSave = editingBill ? canEditBill : canCreateBill;
  // A discount already on a saved invoice stays, even when this role cannot give new ones.
  const keepDiscounts = canApplyDiscount || editingBill !== null;
  const docLabel = isQuotation ? 'Quotation' : docType === 'credit_note' ? 'Credit Note' : isGst ? 'Sales Invoice' : 'Bill of Supply';
  const orgState = organization?.state || '';

  /* ---------- effects ---------- */
  useEffect(() => {
    if (!generalSettings || settingsAppliedRef.current) return;
    settingsAppliedRef.current = true;
    if (restoredRef.current) {
      // A restored tab keeps its own invoice type and options.
      setEntryGst(Number(generalSettings.default_tax_rate ?? 18));
      return;
    }
    setDocType(generalSettings.default_bill_type || 'gst_tax_invoice');
    setSupplyType(generalSettings.default_supply_type || 'intra_state');
    setAutoRound(generalSettings.auto_round_off ?? true);
    setEntryGst(Number(generalSettings.default_tax_rate ?? 18));
  }, [generalSettings]);

  useEffect(() => {
    if (orgState && !placeOfSupply) setPlaceOfSupply(orgState);
  }, [orgState, placeOfSupply]);

  const editingNumber = editingQuotation?.number ?? editingBill?.number;
  useEffect(() => {
    if (editingNumber) {
      setBillNumber(editingNumber);
      return undefined;
    }
    if (!active) return undefined;
    let live = true;
    const next = isQuotation
      ? api.getNextQuotationNumber().then((res) => res.quotation_number)
      : api.getNextBillNumber(docType).then((res) => res.bill_number);
    next
      .then((n) => {
        if (!live) return;
        // Keep a number the user typed; replace only the one filled in automatically.
        const lastAuto = autoNumberRef.current;
        autoNumberRef.current = n;
        setBillNumber((prev) => (!prev || prev === lastAuto ? n : prev));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [docType, isQuotation, editingNumber, active, numberEpoch]);

  /* Open a saved quotation from the Quotations page: ?quotation=<id>&mode=edit|convert, or ?quotation=new */
  const rawQuotationParam = active ? searchParams.get('quotation') : null;
  const quotationParam = Number(rawQuotationParam) || 0;
  const busyWithOtherWork = () => Boolean(onNeedFreshTab) && (keys.current.isDirty || (tabId ? readTabDraft(tabId) !== null : false));
  useEffect(() => {
    if (rawQuotationParam !== 'new') return;
    if (busyWithOtherWork()) {
      onNeedFreshTab?.();
      return;
    }
    setIsQuotation(true);
    setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawQuotationParam, setSearchParams]);
  const quotationMode = searchParams.get('mode') === 'convert' ? 'convert' : 'edit';
  const { data: linkedQuotation } = useQuery({
    queryKey: ['quotation', quotationParam],
    queryFn: () => api.getQuotation(quotationParam),
    enabled: quotationParam > 0,
  });
  useEffect(() => {
    if (!linkedQuotation || linkedQuotation.id !== quotationParam) return;
    if (busyWithOtherWork()) {
      onNeedFreshTab?.();
      return;
    }
    loadQuotation(linkedQuotation, quotationMode);
    setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedQuotation, quotationParam]);

  /* Bill a delivery challan from the Delivery Challans page: ?challan=<id> */
  const challanParam = active ? Number(searchParams.get('challan')) || 0 : 0;
  const { data: linkedChallan } = useQuery({
    queryKey: ['challan', challanParam],
    queryFn: () => api.getChallan(challanParam),
    enabled: challanParam > 0,
    refetchOnMount: true,
  });
  useEffect(() => {
    if (!linkedChallan || linkedChallan.id !== challanParam) return;
    if (linkedChallan.status !== 'open') {
      notify.warning(`Delivery challan ${linkedChallan.challan_number} is already ${linkedChallan.status === 'cancelled' ? 'cancelled' : `billed on ${linkedChallan.converted_bill_number || 'an invoice'}`}.`);
      setSearchParams({}, { replace: true });
      return;
    }
    if (busyWithOtherWork()) {
      onNeedFreshTab?.();
      return;
    }
    const { id, challan_number: number, document } = linkedChallan;
    const customer = customers.find((c) => c.id === document.client_id);
    loadEntry(billInputFromChallan(linkedChallan, customer), { isGst: document.charge_gst, createdAt: linkedChallan.created_at });
    setSourceChallan({ id, number });
    setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedChallan, challanParam]);

  /* Edit a saved invoice from All Bills: ?edit=<id>. Always the latest copy, never a cached one. */
  const editParam = active ? Number(searchParams.get('edit')) || 0 : 0;
  const { data: savedBill, error: savedBillError } = useQuery({
    queryKey: ['bill', editParam],
    queryFn: () => api.getBill(editParam),
    enabled: editParam > 0,
    staleTime: 0,
    gcTime: 0,
  });
  useEffect(() => {
    if (!editParam || !savedBillError) return;
    notify.error(getApiErrorMessage(savedBillError, 'Could not open the invoice'));
    setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedBillError, editParam]);
  const openedEditRef = useRef(0);
  useEffect(() => {
    if (!editParam) openedEditRef.current = 0;
    // Once per link: a refetch must not load the saved copy over what is being typed.
    if (!savedBill || savedBill.id !== editParam || openedEditRef.current === editParam) return;
    const blocked = canEditBill ? editBlockedReason(savedBill) : 'Your role cannot edit invoices';
    if (blocked) {
      notify.warning(`${blocked}.`);
      setSearchParams({}, { replace: true });
      return;
    }
    if (busyWithOtherWork()) {
      onNeedFreshTab?.();
      return;
    }
    openedEditRef.current = editParam;
    loadSavedBill(savedBill);
    setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedBill, editParam]);

  useEffect(() => {
    if (terms === '') setDueDate('');
    else if (terms !== 'custom') setDueDate(addDaysToDateKey(billDate, Number(terms)));
  }, [billDate, terms]);

  useEffect(() => {
    if (pendingPrint && viewer?.bill.bill_number === pendingPrint) {
      setPendingPrint(null);
      // Nothing is drawn when no copy is ticked; the viewer then asks for one.
      if (printRef.current) printInvoiceElement(printRef.current, viewer.bill.bill_number);
    }
  }, [pendingPrint, viewer]);

  /* ---------- derived ---------- */
  const totals = useMemo(
    () =>
      computeInvoice(lines, {
        invoiceDiscount,
        isGst,
        interState: supplyType === 'inter_state',
        autoRound,
        allowDiscount: keepDiscounts,
      }),
    [lines, invoiceDiscount, isGst, supplyType, autoRound, keepDiscounts],
  );

  const received = editingBill ? editingBill.paid : isQuotation || paymentMode === 'Credit' ? 0 : Math.max(0, Number(amountReceived || 0));
  const balanceDue = r2(Math.max(0, totals.total - received));

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q || selectedCustomer?.name === customerSearch) return customers.slice(0, 12);
    return customers
      .filter((c) =>
        [c.name, c.company_name, c.phone, c.gst_number].some((v) => (v || '').toLowerCase().includes(q)),
      )
      .slice(0, 15);
  }, [customers, customerSearch, selectedCustomer]);

  const filteredProducts = useMemo(() => {
    const q = entryQuery.trim().toLowerCase();
    if (!q) return products.slice(0, 16);
    return products
      .filter((p) => [p.name, p.sku, p.barcode, p.hsn_code, p.category].some((v) => (v || '').toLowerCase().includes(q)))
      .slice(0, 20);
  }, [products, entryQuery]);

  const placeOptions = useMemo(() => {
    const listed = GST_STATES.map((s) => ({ value: s.name, label: `${s.code} – ${s.name}` }));
    if (placeOfSupply && !findGstState(placeOfSupply)) listed.unshift({ value: placeOfSupply, label: placeOfSupply });
    return listed;
  }, [placeOfSupply]);

  const isDirty = lines.length > 0 || selectedCustomer !== null || notes.trim() !== '' || referenceNo.trim() !== '';

  /* ---------- actions ---------- */
  function applyPlace(place: string) {
    const listed = findGstState(place);
    const value = listed?.name || place;
    setPlaceOfSupply(value);
    if (orgState && value) setSupplyType(sameState(value, orgState) ? 'intra_state' : 'inter_state');
  }

  function selectCustomer(customer: Customer) {
    setSelectedCustomer(customer);
    setCustomerSearch(customer.name);
    setCustomerOpen(false);
    if (customer.state) applyPlace(customer.state);
    if (customer.payment_terms_days > 0) setTerms(String(customer.payment_terms_days));
  }

  function clearCustomer() {
    setSelectedCustomer(null);
    setCustomerSearch('');
    customerInputRef.current?.focus();
  }

  function resetEntry() {
    setEntryQuery('');
    setEntryProduct(null);
    setEntryQty('1');
    setEntryRate('');
    setEntryDisc('');
    setEntryGst(defaultTax);
  }

  function pushLine(line: Omit<DraftLine, 'key'>) {
    setLines((prev) => {
      const same = prev.findIndex(
        (l) =>
          line.product_id !== null &&
          l.product_id === line.product_id &&
          l.rate === line.rate &&
          l.discount_percent === line.discount_percent &&
          !l.fixed_discount &&
          l.tax_rate === line.tax_rate,
      );
      if (same >= 0) {
        return prev.map((l, i) => (i === same ? { ...l, quantity: Number((l.quantity + line.quantity).toFixed(3)) } : l));
      }
      return [...prev, { ...line, key: lineKey() }];
    });
  }

  function productLine(product: Product, quantity: number, overrides?: { rate?: number; disc?: number; gst?: number }) {
    return {
      product_id: product.id,
      description: product.name,
      hsn_code: product.hsn_code || '',
      unit: product.unit || 'pcs',
      quantity,
      rate: canOverridePrice && overrides?.rate !== undefined ? overrides.rate : Number(product.selling_price || 0),
      discount_percent: canApplyDiscount ? Math.min(100, Math.max(0, overrides?.disc ?? 0)) : 0,
      tax_rate: overrides?.gst ?? Number(product.tax_rate ?? defaultTax),
      available_stock: product.item_type === 'service' ? null : Number(product.current_stock ?? 0) + (editingBill?.taken[product.id] || 0),
    };
  }

  function pickEntryProduct(product: Product) {
    setEntryProduct(product);
    setEntryQuery(product.name);
    setEntryRate(String(Number(product.selling_price || 0)));
    setEntryGst(Number(product.tax_rate ?? defaultTax));
    setEntryOpen(false);
    entryQtyRef.current?.select();
  }

  function commitEntry() {
    const quantity = Number(entryQty);
    if (!(quantity > 0)) {
      notify.warning('Quantity must be more than 0.');
      entryQtyRef.current?.focus();
      return;
    }
    const disc = Number(entryDisc || 0);
    if (entryProduct) {
      pushLine(
        productLine(entryProduct, quantity, {
          rate: entryRate === '' ? undefined : Number(entryRate),
          disc,
          gst: entryGst,
        }),
      );
    } else if (entryQuery.trim() && !canOverridePrice) {
      notify.warning('Choose a saved item from the list. Your role cannot bill one-off items.');
      itemInputRef.current?.focus();
      return;
    } else if (entryQuery.trim()) {
      pushLine({
        product_id: null,
        description: entryQuery.trim(),
        hsn_code: '',
        unit: 'pcs',
        quantity,
        rate: Math.max(0, Number(entryRate || 0)),
        discount_percent: canApplyDiscount ? Math.min(100, Math.max(0, disc)) : 0,
        tax_rate: entryGst,
        available_stock: null,
      });
    } else {
      notify.warning('Scan a barcode or type an item name first.');
      itemInputRef.current?.focus();
      return;
    }
    resetEntry();
    itemInputRef.current?.focus();
  }

  function onItemKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = entryQuery.trim().toLowerCase();
    if (!entryProduct && q) {
      const scanned = products.find((p) => [p.barcode, p.sku].some((v) => v && v.toLowerCase() === q));
      if (scanned) {
        pushLine(productLine(scanned, 1));
        resetEntry();
        return;
      }
      if (filteredProducts.length > 0) {
        pickEntryProduct(filteredProducts[0]);
        return;
      }
    }
    commitEntry();
  }

  const onEntryEnter = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitEntry();
    }
  };

  function updateLine(key: string, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function applyInvoiceDiscount() {
    const raw = discountInput.trim();
    if (!raw) {
      setInvoiceDiscount(0);
      return;
    }
    const subtotal = r2(totals.gross - totals.itemDiscount);
    const isPct = raw.endsWith('%');
    const value = Number(isPct ? raw.slice(0, -1) : raw);
    if (!Number.isFinite(value) || value < 0 || (isPct && value > 100)) {
      notify.warning('Enter an amount, or a percentage between 0% and 100%.');
      return;
    }
    const amount = isPct ? r2((subtotal * value) / 100) : r2(value);
    if (amount > subtotal && subtotal > 0) {
      notify.warning('The discount cannot be more than the item total.');
      return;
    }
    setInvoiceDiscount(amount);
  }

  /** Switches between GST invoice, non-GST bill and quotation. Leaving a quotation for an invoice converts it. */
  function setMode(mode: 'gst_tax_invoice' | 'non_gst_bill' | 'quotation') {
    if (mode === 'quotation') {
      if (sourceQuotation) {
        setEditingQuotation(sourceQuotation);
        setSourceQuotation(null);
      }
      setIsQuotation(true);
      return;
    }
    if (editingQuotation) {
      setSourceQuotation(editingQuotation);
      setEditingQuotation(null);
    }
    setIsQuotation(false);
    setDocType(mode);
  }

  /** Fills the form from a saved quotation, to edit it or to turn it into an invoice. */
  function loadQuotation(q: Quotation, mode: 'edit' | 'convert') {
    const converting = mode === 'convert';
    loadEntry(q.payload, { isGst: q.is_gst, createdAt: q.created_at, asQuotation: !converting });
    const link = { id: q.id, number: q.quotation_number };
    setEditingQuotation(converting ? null : link);
    setSourceQuotation(converting ? link : null);
  }

  /** Fills the form from a saved invoice, exactly as it was billed, to change it. */
  function loadSavedBill(bill: Bill) {
    const taken = stockTaken(bill);
    const items = [...bill.items].sort((a, b) => a.id - b.id);
    loadEntry(
      { ...bill, doc_type: undefined, supply_type: bill.supply_type === 'inter_state' ? 'inter_state' : 'intra_state', items },
      { isGst: bill.is_gst, createdAt: bill.created_at },
    );
    setDocType(bill.doc_type as BillDocType);
    setBillNumber(bill.bill_number);
    setEditingBill({
      id: bill.id,
      number: bill.bill_number,
      isGst: bill.is_gst,
      billDate: bill.bill_date,
      total: Number(bill.total_amount),
      paid: Number(bill.paid_amount || 0),
      irn: bill.irn || '',
      terms: bill.terms_and_conditions || null,
      revision: bill.revision || null,
      linkedChallans: bill.linked_challans || [],
      taken,
    });
    // The buyer as printed on this invoice. Choosing the customer again brings in their current details.
    setSelectedCustomer({
      id: bill.client_id ?? 0,
      name: bill.client_name,
      company_name: bill.company_name,
      phone: bill.billing_phone || '',
      gst_number: bill.party_gstin,
      state: bill.billing_state,
      address_line1: bill.billing_address,
      city: bill.billing_city,
      pincode: bill.billing_pincode,
      opening_balance: 0,
      credit_limit: 0,
      payment_terms_days: 0,
      active: true,
      created_at: bill.created_at,
    } as Customer);
    setCustomerSearch(bill.client_name);
    setBillDate(bill.bill_date);
    const hasDueDate = Boolean(bill.due_date && bill.due_date !== bill.bill_date);
    setTerms(hasDueDate ? 'custom' : '');
    setDueDate(hasDueDate ? bill.due_date! : '');
    setAutoRound(Number.isInteger(Number(bill.total_amount)));
    setPaymentMode(bill.payment_mode || '');
    const savedDispatch: DispatchForm = {
      ...dispatchFromPayload(bill as BillInput),
      irn: bill.irn || '',
      ack_no: bill.ack_no || '',
      ack_date: bill.ack_date || '',
      einvoice_qr: bill.einvoice_qr || '',
    };
    setDispatch(savedDispatch);
    setShowDispatch(hasDispatchDetails(savedDispatch));
    setLines(
      items.map((it) => {
        const product = it.product_id ? products.find((p) => p.id === it.product_id) : undefined;
        const percent = Number(it.discount_percent || 0);
        return {
          key: lineKey(),
          product_id: it.product_id ?? null,
          description: it.description,
          hsn_code: it.hsn_code || '',
          unit: it.unit || 'pcs',
          quantity: Number(it.quantity),
          rate: Number(it.rate),
          discount_percent: percent,
          fixed_discount: percent > 0 ? 0 : Number(it.discount_amount || 0),
          // Older bills kept only the CGST, SGST and IGST rates.
          tax_rate: Number(it.tax_rate || 0) || Number(it.cgst_rate || 0) + Number(it.sgst_rate || 0) + Number(it.igst_rate || 0),
          available_stock:
            product && product.item_type !== 'service' ? Number(product.current_stock ?? 0) + (taken[product.id] || 0) : null,
        };
      }),
    );
  }

  /** Fills the form from a saved entry. A new invoice gets today's date and no due date. */
  function loadEntry(p: BillInput, { isGst: gst, createdAt, asQuotation = false }: { isGst: boolean; createdAt: string; asQuotation?: boolean }) {
    const customer =
      customers.find((c) => c.id === p.client_id) ??
      ({
        id: p.client_id ?? 0,
        name: p.client_name,
        company_name: p.company_name,
        phone: p.billing_phone || '',
        gst_number: p.party_gstin,
        state: p.billing_state || p.place_of_supply,
        address_line1: p.billing_address,
        city: p.billing_city,
        pincode: p.billing_pincode,
        opening_balance: 0,
        credit_limit: 0,
        payment_terms_days: 0,
        active: true,
        created_at: createdAt,
      } as Customer);
    setIsQuotation(asQuotation);
    setQuoteGst(gst);
    if (!asQuotation) setDocType(gst ? 'gst_tax_invoice' : 'non_gst_bill');
    setEditingQuotation(null);
    setSourceQuotation(null);
    setSourceChallan(null);
    setEditingBill(null);
    setSelectedCustomer(customer);
    setCustomerSearch(customer.name);
    setBillDate(asQuotation ? p.bill_date : localDateKey());
    setTerms(asQuotation && p.due_date ? 'custom' : '');
    setDueDate(asQuotation && p.due_date ? p.due_date : '');
    setPlaceOfSupply(p.place_of_supply || orgState);
    setSupplyType(p.supply_type === 'inter_state' ? 'inter_state' : 'intra_state');
    setInvoiceDiscount(Number(p.invoice_discount_amount || 0));
    setDiscountInput(p.invoice_discount_amount ? String(p.invoice_discount_amount) : '');
    setAutoRound(p.auto_round ?? true);
    setReferenceNo(p.reference_no || '');
    setNotes(p.notes || '');
    const loadedDispatch = dispatchFromPayload(p);
    setDispatch(loadedDispatch);
    setShowDispatch(hasDispatchDetails(loadedDispatch));
    setAmountReceived('');
    setLines(
      p.items.map((it) => {
        const product = it.product_id ? products.find((pr) => pr.id === it.product_id) : undefined;
        return {
          key: lineKey(),
          product_id: it.product_id ?? null,
          description: it.description,
          hsn_code: it.hsn_code || '',
          unit: it.unit || 'pcs',
          quantity: Number(it.quantity),
          rate: Number(it.rate),
          discount_percent: Number(it.discount_percent || 0),
          tax_rate: Number(it.tax_rate || 0),
          available_stock: product && product.item_type !== 'service' ? Number(product.current_stock ?? 0) : null,
        };
      }),
    );
    resetEntry();
  }

  function resetForm() {
    if (tabId) clearTabDraft(tabId); // now, not after the autosave delay, so this tab counts as free
    setEditingQuotation(null);
    setSourceQuotation(null);
    setSourceChallan(null);
    if (editingBill || editingQuotation) setBillNumber(''); // the next free number is filled in again
    if (editingBill) {
      setEditingBill(null);
      setDocType(generalSettings?.default_bill_type || 'gst_tax_invoice');
      setBillDate(localDateKey());
      setAutoRound(generalSettings?.auto_round_off ?? true);
    }
    setLines([]);
    setSelectedCustomer(null);
    setCustomerSearch('');
    setTerms('');
    setDueDate('');
    setInvoiceDiscount(0);
    setDiscountInput('');
    setAmountReceived('');
    setPaymentMode('Cash');
    setReferenceNo('');
    setNotes('');
    setDispatch(EMPTY_DISPATCH);
    setShowDispatch(false);
    resetEntry();
    if (orgState) applyPlace(orgState);
  }

  function holdInvoice() {
    if (editingBill) {
      notify.warning('A saved invoice cannot be put on hold. Your changes stay in this tab until you save or stop editing.');
      return;
    }
    if (!isDirty) {
      notify.warning('There is nothing to put on hold yet.');
      return;
    }
    if (held && !window.confirm('Another invoice is already on hold. Replace it with this one?')) return;
    const snapshot = makeSnapshot();
    window.localStorage.setItem(HOLD_KEY, JSON.stringify(snapshot));
    setHeld(snapshot);
    resetForm();
    notify.success('Invoice put on hold. Resume it from the banner when you are ready.');
  }

  /** The whole form, for Hold (F8) and for keeping an open tab's draft. */
  function makeSnapshot(): HeldInvoice {
    return {
      savedAt: new Date().toISOString(),
      docType,
      billDate,
      terms,
      dueDate,
      placeOfSupply,
      supplyType,
      customer: selectedCustomer,
      lines,
      invoiceDiscount,
      autoRound,
      paymentMode,
      amountReceived,
      referenceNo,
      notes,
      dispatch,
      isQuotation,
      quoteGst,
    };
  }

  function applySnapshot(s: HeldInvoice) {
    setEditingQuotation(s.editingQuotation ?? null);
    setSourceQuotation(s.sourceQuotation ?? null);
    setSourceChallan(s.sourceChallan ?? null);
    setEditingBill(s.editingBill ?? null);
    setDocType(s.docType);
    setIsQuotation(Boolean(s.isQuotation));
    setQuoteGst(s.quoteGst ?? true);
    setBillDate(s.billDate);
    setTerms(s.terms);
    setDueDate(s.dueDate);
    setPlaceOfSupply(s.placeOfSupply);
    setSupplyType(s.supplyType);
    setSelectedCustomer(s.customer);
    setCustomerSearch(s.customer?.name || '');
    setLines(s.lines);
    setInvoiceDiscount(s.invoiceDiscount);
    setDiscountInput(s.invoiceDiscount ? String(s.invoiceDiscount) : '');
    setAutoRound(s.autoRound);
    setPaymentMode(s.paymentMode);
    setAmountReceived(s.amountReceived);
    setReferenceNo(s.referenceNo);
    setNotes(s.notes);
    // Drafts kept before the two transport boxes existed hold both in one.
    const oldTransport = splitTransport((s.dispatch as { transport_name?: string } | undefined)?.transport_name);
    const restoredDispatch = { ...EMPTY_DISPATCH, transport_mode: oldTransport.mode, transporter: oldTransport.name, ...s.dispatch };
    setDispatch(restoredDispatch);
    setShowDispatch(hasDispatchDetails(restoredDispatch));
  }

  function resumeHeld() {
    if (!held) return;
    if (isDirty && !window.confirm('Replace the invoice you are working on with the one on hold?')) return;
    applySnapshot({ ...held, editingQuotation: null, sourceQuotation: null, sourceChallan: null, editingBill: null });
    discardHeld();
  }

  function discardHeld() {
    window.localStorage.removeItem(HOLD_KEY);
    setHeld(null);
  }

  /* ---------- invoice tabs: restore, keep and summarise this tab's draft ---------- */
  useEffect(() => {
    if (!tabId) return;
    const draft = readTabDraft(tabId);
    if (draft) {
      restoredRef.current = true;
      applySnapshot(draft);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId]);

  useEffect(() => {
    if (!tabId) return undefined;
    const t = window.setTimeout(() => {
      if (isDirty || editingQuotation || sourceQuotation || sourceChallan || editingBill) {
        window.localStorage.setItem(
          TAB_DRAFT_PREFIX + tabId,
          JSON.stringify({ ...makeSnapshot(), editingQuotation, sourceQuotation, sourceChallan, editingBill }),
        );
      } else {
        clearTabDraft(tabId);
      }
    }, 400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    tabId,
    isDirty,
    docType,
    isQuotation,
    quoteGst,
    billDate,
    terms,
    dueDate,
    placeOfSupply,
    supplyType,
    selectedCustomer,
    lines,
    invoiceDiscount,
    autoRound,
    paymentMode,
    amountReceived,
    referenceNo,
    notes,
    dispatch,
    editingQuotation,
    sourceQuotation,
    sourceChallan,
    editingBill,
  ]);

  const summaryCustomer = selectedCustomer?.company_name || selectedCustomer?.name || '';
  const summaryKind: BillingTabSummary['kind'] = isQuotation ? 'quotation' : docType === 'gst_tax_invoice' ? 'gst' : 'non_gst';
  useEffect(() => {
    onSummary?.({
      customer: summaryCustomer,
      total: totals.total,
      lines: lines.length,
      kind: summaryKind,
      dirty: isDirty,
      number: billNumber,
      editingBillId: editingBill?.id,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summaryCustomer, totals.total, lines.length, summaryKind, isDirty, billNumber, editingBill?.id]);

  /* Another tab may have put an invoice on hold. */
  useEffect(() => {
    if (active && tabId) setHeld(readHeld());
  }, [active, tabId]);

  function cancelInvoice() {
    const question = editingBill
      ? `Stop editing ${editingBill.number}? Changes you have not saved will be lost. The saved invoice stays as it is.`
      : 'Clear this invoice? Anything not saved will be lost.';
    if (isDirty && !window.confirm(question)) return;
    resetForm();
  }

  function buildPayloadItems() {
    return totals.rows.map((l) => ({
      product_id: l.product_id,
      description: l.description.trim(),
      hsn_code: l.hsn_code.trim() || undefined,
      unit: l.unit || 'pcs',
      quantity: Number(l.quantity),
      rate: Number(l.rate),
      discount_percent: keepDiscounts ? Number(l.discount_percent || 0) : 0,
      discount_amount: keepDiscounts && !(l.discount_percent > 0) ? l.discount : 0,
      tax_rate: isGst ? Number(l.tax_rate || 0) : 0,
    }));
  }

  /** The invoice as it would be saved, for the Preview button. Nothing is sent to the server. */
  function buildPreviewBill(): Bill {
    const c = selectedCustomer;
    return {
      id: 0,
      bill_number: editingBill?.number || billNumber || 'Preview',
      doc_type: isQuotation ? 'quotation' : docType,
      is_gst: isGst,
      client_id: c?.id,
      bill_date: billDate,
      due_date: dueDate || null,
      client_name: c?.name || '—',
      company_name: c?.company_name,
      party_gstin: c?.gst_number,
      place_of_supply: placeOfSupply,
      supply_type: supplyType,
      billing_address: c ? customerStreet(c) : undefined,
      billing_city: c?.city,
      billing_pincode: c?.pincode,
      billing_state: c?.state,
      billing_phone: c?.phone,
      subtotal: r2(totals.gross - totals.itemDiscount),
      item_discount_total: totals.itemDiscount,
      invoice_discount_amount: totals.invoiceDiscount,
      discount_amount: r2(totals.itemDiscount + totals.invoiceDiscount),
      cgst_amount: totals.cgst,
      sgst_amount: totals.sgst,
      igst_amount: totals.igst,
      tax_amount: totals.taxTotal,
      round_off: totals.roundOff,
      total_amount: totals.total,
      paid_amount: received,
      balance_amount: balanceDue,
      status: 'draft',
      payment_mode: paymentMode,
      reference_no: referenceNo || null,
      notes: notes || null,
      terms_and_conditions: editingBill ? editingBill.terms : organization?.default_terms,
      stock_posted: false,
      created_at: new Date().toISOString(),
      ...dispatchPayload(dispatch),
      items: totals.rows.map((l, i) => ({
        id: i + 1,
        bill_id: 0,
        product_id: l.product_id,
        description: l.description || '—',
        hsn_code: l.hsn_code,
        unit: l.unit,
        quantity: l.quantity,
        rate: l.rate,
        discount_percent: l.discount_percent,
        discount_amount: l.discount,
        tax_rate: isGst ? l.tax_rate : 0,
        cgst_rate: l.cgst ? l.tax_rate / 2 : 0,
        sgst_rate: l.sgst ? l.tax_rate / 2 : 0,
        igst_rate: l.igst ? l.tax_rate : 0,
        cgst_amount: l.cgst,
        sgst_amount: l.sgst,
        igst_amount: l.igst,
        amount: l.taxable,
      })),
    };
  }

  /** Fields shared by invoices and quotations, as the API expects them. */
  function buildPayload(): BillInput {
    return {
      // Never the box itself for an edit: a late "next number" answer could still land in it.
      bill_number: editingBill ? editingBill.number : billNumber.trim() || undefined,
      is_gst: isGst,
        client_id: selectedCustomer?.id || undefined,
        bill_date: billDate,
        due_date: dueDate || undefined,
        client_name: selectedCustomer?.name || '',
        company_name: selectedCustomer?.company_name || undefined,
        party_gstin: selectedCustomer?.gst_number || undefined,
        place_of_supply: placeOfSupply || selectedCustomer?.state || orgState || undefined,
        supply_type: supplyType,
        billing_address: (selectedCustomer && customerStreet(selectedCustomer)) || undefined,
        billing_city: selectedCustomer?.city || undefined,
        billing_pincode: selectedCustomer?.pincode || undefined,
        billing_state: selectedCustomer?.state || undefined,
        billing_phone: selectedCustomer?.phone || undefined,
        invoice_discount_amount: totals.invoiceDiscount,
        auto_round: autoRound,
        round_off: autoRound ? 0 : totals.roundOff,
        payment_mode: isQuotation ? undefined : paymentMode || undefined,
        reference_no: referenceNo.trim() || undefined,
        notes: notes.trim() || undefined,
        ...dispatchPayload(dispatch),
        items: buildPayloadItems(),
    };
  }

  const saveBill = useMutation({
    mutationFn: (_vars: { andPrint: boolean }) =>
      api.createBill({
        ...buildPayload(),
        doc_type: docType,
        initial_paid_amount: received,
        source_quotation_id: sourceQuotation?.id,
        source_challan_id: sourceChallan?.id,
      }),
    onSuccess: (created, { andPrint }) => {
      notify.success(
        `Saved ${created.is_gst ? 'tax invoice' : 'bill'} ${created.bill_number}${sourceQuotation ? ` from quotation ${sourceQuotation.number}` : ''}${sourceChallan ? ` for delivery challan ${sourceChallan.number}` : ''}.`,
      );
      setViewer({ bill: created, preview: false });
      if (andPrint) setPendingPrint(created.bill_number);
      resetForm();
      if (sourceQuotation) void queryClient.invalidateQueries({ queryKey: ['quotations'] });
      if (sourceChallan) {
        void queryClient.invalidateQueries({ queryKey: ['challans'] });
        void queryClient.invalidateQueries({ queryKey: ['challan', sourceChallan.id] });
      }
      for (const key of [
        'products-active',
        'products-list',
        'stock-movements',
        'inventory-dashboard',
        'all-bills-paged',
        'recent-bills-sidebar',
        'finance-dashboard',
      ]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      api
        .getNextBillNumber(docType)
        .then((r) => {
          autoNumberRef.current = r.bill_number;
          setBillNumber(r.bill_number);
        })
        .catch(() => {});
      onSaved?.();
    },
    onError: (err) => {
      setPendingPrint(null);
      notify.error(getApiErrorMessage(err, 'Could not save the invoice'));
    },
  });

  const saveEdit = useMutation({
    mutationFn: (_vars: { andPrint: boolean }) =>
      api.updateBill(editingBill!.id, { ...buildPayload(), doc_type: docType, revision: editingBill!.revision }),
    onSuccess: (updated, { andPrint }) => {
      notify.success(`Updated ${updated.bill_number}. Stock, tax and balance now match the changes.`);
      setViewer({ bill: updated, preview: false });
      if (andPrint) setPendingPrint(updated.bill_number);
      resetForm();
      // Sales, stock, GST and customer balances may all have moved, so nothing already loaded is kept.
      queryClient.removeQueries({ type: 'inactive' });
      void queryClient.invalidateQueries();
      onSaved?.();
    },
    onError: (err) => {
      setPendingPrint(null);
      notify.error(getApiErrorMessage(err, 'Could not save the changes'));
    },
  });

  const saveQuote = useMutation({
    mutationFn: (_vars: { andPrint: boolean }) =>
      editingQuotation ? api.updateQuotation(editingQuotation.id, buildPayload()) : api.createQuotation(buildPayload()),
    onSuccess: (saved, { andPrint }) => {
      notify.success(`${editingQuotation ? 'Updated' : 'Saved'} quotation ${saved.quotation_number}. It does not affect stock or sales.`);
      setViewer({ bill: saved.document, preview: false });
      if (andPrint) setPendingPrint(saved.document.bill_number);
      resetForm();
      void queryClient.invalidateQueries({ queryKey: ['quotations'] });
      api
        .getNextQuotationNumber()
        .then((r) => {
          autoNumberRef.current = r.quotation_number;
          setBillNumber(r.quotation_number);
        })
        .catch(() => {});
      onSaved?.();
    },
    onError: (err) => {
      setPendingPrint(null);
      notify.error(getApiErrorMessage(err, 'Could not save the quotation'));
    },
  });
  const saving = saveBill.isPending || saveQuote.isPending || saveEdit.isPending;

  function validate() {
    if (!selectedCustomer) {
      notify.warning('Select or add a customer first (F2).');
      customerInputRef.current?.focus();
      return false;
    }
    if (lines.length === 0) {
      notify.warning('Add at least one item to the invoice (F3).');
      itemInputRef.current?.focus();
      return false;
    }
    if (lines.some((l) => !l.description.trim() || !(Number(l.quantity) > 0))) {
      notify.warning('Every item needs a description and a quantity above 0.');
      return false;
    }
    if (received > totals.total + 0.01) {
      notify.warning(
        editingBill
          ? `₹${fmt(received)} is already paid on this invoice, so the total cannot be less. Reverse the payment first.`
          : 'Amount received cannot be more than the grand total.',
      );
      return false;
    }
    return true;
  }

  function save(andPrint: boolean) {
    if (!canSave) {
      notify.warning(`Your role cannot ${editingBill ? 'edit' : 'create'} ${isQuotation ? 'quotations' : 'invoices'}.`);
      return;
    }
    if (saving || !validate()) return;
    (editingBill ? saveEdit : isQuotation ? saveQuote : saveBill).mutate({ andPrint: andPrint && canPrint });
  }

  function preview() {
    if (lines.length === 0) {
      notify.warning(`Add an item to preview the ${isQuotation ? 'quotation' : 'invoice'}.`);
      return;
    }
    setViewer({ bill: buildPreviewBill(), preview: true });
  }

  function toggleLivePreview() {
    window.localStorage.setItem(LIVE_PREVIEW_KEY, livePreview ? 'off' : 'on');
    setLivePreview(!livePreview);
  }

  /** The live preview follows every change, a moment behind so typing stays quick. */
  const showLive = livePreview && active;
  const liveCopies = useMemo(() => (copies.length ? copies.slice(0, 1) : undefined), [copies]);
  const liveBill = useDeferredValue(
    useMemo(
      () => (showLive && lines.length > 0 ? buildPreviewBill() : null),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [
        showLive,
        totals,
        selectedCustomer,
        editingBill,
        billNumber,
        isQuotation,
        docType,
        isGst,
        billDate,
        dueDate,
        placeOfSupply,
        supplyType,
        received,
        paymentMode,
        referenceNo,
        notes,
        dispatch,
        organization,
      ],
    ),
  );

  /* ---------- keyboard shortcuts (latest handlers via ref) ---------- */
  const keys = useRef({ save, holdInvoice, cancelInvoice, isDirty, modalOpen: false, closeModal: () => {} });
  keys.current = {
    save,
    holdInvoice,
    cancelInvoice,
    isDirty,
    modalOpen: customerModalOpen || productModalOpen || viewer !== null,
    closeModal: () => {
      setCustomerModalOpen(false);
      setProductModalOpen(false);
      setViewer(null);
    },
  };

  useEffect(() => {
    if (!active) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      const k = keys.current;
      if (e.key === 'Escape') {
        if (k.modalOpen) k.closeModal();
        else if (!(document.activeElement instanceof HTMLInputElement && document.activeElement.value)) k.cancelInvoice();
        return;
      }
      if (k.modalOpen) return;
      const actions: Record<string, () => void> = {
        F2: () => customerInputRef.current?.focus(),
        F3: () => itemInputRef.current?.focus(),
        F4: () => {
          const qtys = (rootRef.current ?? document).querySelectorAll<HTMLInputElement>('[data-line-qty]');
          qtys[qtys.length - 1]?.select();
        },
        F8: () => k.holdInvoice(),
        F9: () => k.save(false),
        F10: () => k.save(true),
      };
      const action = actions[e.key];
      if (action) {
        e.preventDefault();
        action();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active]);

  /* ---------- render ---------- */
  const fillerRows = Math.max(0, MIN_GRID_ROWS - lines.length);
  const colCount = isGst ? 12 : 9;
  const heldLabel = held
    ? `${held.customer?.name || 'No customer'} · ${held.lines.length} ${held.lines.length === 1 ? 'item' : 'items'} · held ${new Date(held.savedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`
    : '';

  const form = (
    <div ref={rootRef} className="min-w-0 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11.5px] text-[#64748B]">
            Transactions <ChevronRight className="inline h-3 w-3" /> Sales <ChevronRight className="inline h-3 w-3" />{' '}
            <span className="text-[#334155]">
              {editingQuotation || editingBill ? 'Edit' : 'New'} {docLabel}
            </span>
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            <h1 className="text-[21px] font-bold tracking-tight text-[#0F172A]">{docLabel}</h1>
            <span className="rounded-[3px] border border-[#F2C94C] bg-[#FFF8E1] px-1.5 py-0.5 text-[10px] font-bold tracking-[0.08em] text-[#8A6100]">
              {editingQuotation || editingBill ? 'EDITING' : 'DRAFT'}
            </span>
            <input
              aria-label={isQuotation ? 'Quotation number' : 'Invoice number'}
              value={editingBill ? editingBill.number : billNumber}
              readOnly={editingBill !== null}
              title={editingBill ? 'The number stays the same when you edit' : undefined}
              onChange={(e) => setBillNumber(e.target.value)}
              className="h-7 w-[170px] rounded-[3px] border border-transparent bg-transparent px-1.5 text-[12.5px] text-[#475569] hover:border-[#CBD3DF] focus:border-[#0F2147] focus:bg-white focus:outline-none"
            />
            <div
              role="group"
              aria-label="Document type"
              className="inline-flex rounded-[4px] border border-[#CBD3DF] bg-white p-0.5 text-[11.5px] font-semibold"
            >
              {(
                [
                  ['gst_tax_invoice', 'GST invoice'],
                  ['non_gst_bill', 'Non-GST bill'],
                  ['quotation', 'Quotation'],
                ] as const
              ).map(([value, label]) => {
                const active = value === 'quotation' ? isQuotation : !isQuotation && docType === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={active}
                    disabled={editingBill !== null}
                    onClick={() => setMode(value)}
                    title={
                      editingBill
                        ? 'The type of a saved invoice cannot be changed'
                        : value === 'quotation'
                          ? 'Create a price quotation (no stock or sales effect)'
                          : undefined
                    }
                    className={`disabled:cursor-not-allowed ${editingBill && !active ? 'opacity-40' : ''} inline-flex items-center gap-1 rounded-[3px] px-2.5 py-1 ${active ? 'bg-[#0F2147] text-white' : 'text-[#475569] hover:text-[#0F172A]'}`}
                  >
                    {value === 'quotation' && <ClipboardList className="h-3.5 w-3.5" />}
                    {label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => navigate('/billing/challans/new')}
                title="Make a delivery challan (no stock or sales effect until it is invoiced). For a saved invoice, use All Bills."
                className="inline-flex items-center gap-1 rounded-[3px] px-2.5 py-1 text-[#475569] hover:text-[#0F172A]"
              >
                <Truck className="h-3.5 w-3.5" /> Delivery challan
              </button>
            </div>
            {isQuotation && (
              <label className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#475569]">
                <input
                  type="checkbox"
                  checked={quoteGst}
                  onChange={(e) => setQuoteGst(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#0F2147]"
                />
                Include GST
              </label>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={btnOutline} onClick={() => navigate('/billing/quotations')}>
            <ClipboardList className="h-4 w-4" /> Quotations
          </button>
          <button type="button" className={btnOutline} onClick={() => navigate('/billing/challans')}>
            <Truck className="h-4 w-4" /> Challans
          </button>
          <button type="button" className={btnOutline} onClick={preview}>
            <Eye className="h-4 w-4" /> Preview
          </button>
          <button
            type="button"
            className={`${btnOutline} ${livePreview ? 'border-[#0F2147] bg-[#EEF0F5] text-[#0F2147]' : ''}`}
            aria-pressed={livePreview}
            onClick={toggleLivePreview}
            title="Show the invoice beside the form and update it as you type"
          >
            <PanelRight className="h-4 w-4" /> Live preview
          </button>
          {!editingBill && (
            <button type="button" className={btnOutline} onClick={holdInvoice}>
              <PauseCircle className="h-4 w-4" /> Hold (F8)
            </button>
          )}
          {canSave && (
            <button type="button" className={btnPrimary} disabled={saving} onClick={() => save(canPrint)}>
              <Printer className="h-4 w-4" /> {`${editingBill ? 'Update' : 'Save'}${canPrint ? ' & Print (F10)' : ' (F9)'}`}
            </button>
          )}
        </div>
      </div>

      {editingBill && (
        <EditingBanner bill={editingBill} total={totals.total} isGst={isGst} onStop={cancelInvoice} />
      )}

      {(editingQuotation || sourceQuotation) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-[#A7E3C4] bg-[#ECFDF3] px-3 py-2 text-[12px] text-[#166534]">
          <span className="flex min-w-0 items-center gap-2">
            <ClipboardList className="h-3.5 w-3.5 shrink-0" />
            {editingQuotation ? (
              <span>
                Editing quotation <b>{editingQuotation.number}</b>. To bill it, switch to GST invoice or Non-GST bill and save.
              </span>
            ) : (
              <span>
                Converting quotation <b>{sourceQuotation?.number}</b> into an invoice. Check prices and stock, then save. The
                quotation will be marked as converted.
              </span>
            )}
          </span>
          <button type="button" onClick={cancelInvoice} className="shrink-0 font-semibold underline">
            Start a new one instead
          </button>
        </div>
      )}

      {sourceChallan && !isQuotation && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-[#A7E3C4] bg-[#ECFDF3] px-3 py-2 text-[12px] text-[#166534]">
          <span className="flex min-w-0 items-center gap-2">
            <Truck className="h-3.5 w-3.5 shrink-0" />
            <span>
              Billing delivery challan <b>{sourceChallan.number}</b>. Check prices and stock, then save. Stock is reduced now, and the
              challan will be marked as invoiced.
            </span>
          </span>
          <button type="button" onClick={cancelInvoice} className="shrink-0 font-semibold underline">
            Start a new one instead
          </button>
        </div>
      )}

      {isGst && organization && !organization.gstin && (
        <div className="flex items-center justify-between gap-3 rounded-[4px] border border-[#F2C94C] bg-[#FFF8E1] px-3 py-2 text-[12px] text-[#7A5600]">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> Your GSTIN is not set yet, so it will not print on the invoice.
          </span>
          <button type="button" onClick={() => navigate('/settings/organization/details')} className="shrink-0 font-semibold underline">
            Add GSTIN
          </button>
        </div>
      )}

      {held && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-[#C7D2FE] bg-[#EEF0F5] px-3 py-2 text-[12px] text-[#0F2147]">
          <span className="flex min-w-0 items-center gap-2">
            <PauseCircle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Invoice on hold: {heldLabel}</span>
          </span>
          <span className="flex shrink-0 gap-3 font-semibold">
            <button type="button" onClick={resumeHeld} className="underline">
              Resume
            </button>
            <button
              type="button"
              onClick={() => window.confirm('Discard the invoice on hold?') && discardHeld()}
              className="text-[#64748B] underline"
            >
              Discard
            </button>
          </span>
        </div>
      )}

      {/* Party & invoice details */}
      <Card
        title="Party & invoice details"
        aside={
          isQuotation
            ? 'Quotation · not a tax invoice, no stock or sales effect'
            : isGst
              ? 'Tax Invoice · Original for Recipient'
              : 'Bill of Supply · Original for Recipient'
        }
      >
        <div className={`grid grid-cols-1 gap-x-4 gap-y-3 p-4 sm:grid-cols-2 ${livePreview ? '2xl:grid-cols-6' : 'lg:grid-cols-6'}`}>
          <Field label="Customer name" hint="F2" htmlFor={`billing-customer${idSfx}`} required className="relative sm:col-span-2">
            <div className="flex gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
                <input
                  ref={customerInputRef}
                  id={`billing-customer${idSfx}`}
                  autoComplete="off"
                  value={customerSearch}
                  onFocus={() => setCustomerOpen(true)}
                  onBlur={() => window.setTimeout(() => setCustomerOpen(false), 160)}
                  onChange={(e) => {
                    setCustomerSearch(e.target.value);
                    setCustomerOpen(true);
                    if (selectedCustomer && e.target.value !== selectedCustomer.name) setSelectedCustomer(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && filteredCustomers[0]) {
                      e.preventDefault();
                      selectCustomer(filteredCustomers[0]);
                      itemInputRef.current?.focus();
                    }
                  }}
                  placeholder="Search by name, mobile or GSTIN"
                  className={`${inputCls} pl-8 ${selectedCustomer ? 'pr-8 font-semibold' : ''}`}
                />
                {selectedCustomer && (
                  <button
                    type="button"
                    onClick={clearCustomer}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#DC2626]"
                    aria-label="Clear customer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
                {customerOpen && (
                  <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-[4px] border border-[#DDE3EC] bg-white py-1 shadow-xl">
                    {filteredCustomers.length === 0 ? (
                      <p className="px-3 py-2.5 text-[12px] text-[#64748B]">
                        No customer matches.{canManageCustomer && ' Use + to add one.'}
                      </p>
                    ) : (
                      filteredCustomers.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onMouseDown={() => selectCustomer(c)}
                          className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-[12.5px] hover:bg-[#EEF0F5]"
                        >
                          <span className="min-w-0">
                            <span className="block truncate font-semibold text-[#0F172A]">{c.name}</span>
                            <span className="block truncate text-[11px] text-[#64748B]">
                              {c.phone}
                              {c.gst_number ? ` · ${c.gst_number}` : ''}
                            </span>
                          </span>
                          {c.state && <span className="shrink-0 text-[11px] text-[#64748B]">{c.state}</span>}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
              {canManageCustomer && (
                <button
                  type="button"
                  onClick={() => setCustomerModalOpen(true)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-[#CBD3DF] bg-white text-[#0F2147] hover:bg-[#EEF0F5]"
                  title="Add new customer"
                  aria-label="Add new customer"
                >
                  <UserPlus className="h-4 w-4" />
                </button>
              )}
            </div>
          </Field>
          <Field label="Customer GSTIN">
            <div className={readOnlyCls}>{selectedCustomer?.gst_number || <span className="text-[#94A3B8]">Unregistered</span>}</div>
          </Field>
          <Field label="Place of supply" htmlFor={`billing-pos${idSfx}`} required>
            <select id={`billing-pos${idSfx}`} value={placeOfSupply} onChange={(e) => applyPlace(e.target.value)} className={inputCls}>
              <option value="">Select state</option>
              {placeOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label={isQuotation ? 'Quotation date' : 'Invoice date'} htmlFor={`billing-date${idSfx}`} required>
            <input id={`billing-date${idSfx}`} type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} className={inputCls} />
          </Field>
          <Field label={isQuotation ? 'Valid until' : 'Due date'} htmlFor={`billing-due${idSfx}`}>
            <input
              id={`billing-due${idSfx}`}
              type="date"
              value={dueDate}
              min={billDate}
              onChange={(e) => {
                setTerms(e.target.value ? 'custom' : '');
                setDueDate(e.target.value);
              }}
              className={inputCls}
            />
          </Field>

          <Field label="Billing address" className="sm:col-span-2">
            <div className={readOnlyCls} title={customerAddress(selectedCustomer)}>
              {customerAddress(selectedCustomer) || <span className="text-[#94A3B8]">Filled from the customer</span>}
            </div>
          </Field>
          <Field label={isQuotation ? 'Validity' : 'Payment terms'} htmlFor={`billing-terms${idSfx}`}>
            <select id={`billing-terms${idSfx}`} value={terms} onChange={(e) => setTerms(e.target.value)} className={inputCls}>
              <option value="">{isQuotation ? 'No validity date' : 'No due date'}</option>
              <option value="0">{isQuotation ? 'Same day only' : 'Due on receipt'}</option>
              {TERM_DAYS.map((d) => (
                <option key={d} value={String(d)}>
                  {isQuotation ? `Valid ${d} days` : `Net ${d}`}
                </option>
              ))}
              {terms && terms !== 'custom' && terms !== '0' && !TERM_DAYS.includes(Number(terms)) && (
                <option value={terms}>{isQuotation ? `Valid ${terms} days` : `Net ${terms}`}</option>
              )}
              <option value="custom">Custom date</option>
            </select>
          </Field>
          <Field label={isQuotation ? 'Enquiry / Reference no.' : 'PO / Reference no.'} htmlFor={`billing-ref${idSfx}`}>
            <input
              id={`billing-ref${idSfx}`}
              value={referenceNo}
              maxLength={60}
              onChange={(e) => setReferenceNo(e.target.value)}
              placeholder="PO, UTR or order no."
              className={inputCls}
            />
          </Field>
          <Field label="Reverse charge" htmlFor={`billing-rcm${idSfx}`}>
            <select
              id={`billing-rcm${idSfx}`}
              value={dispatch.reverse_charge ? 'yes' : 'no'}
              onChange={(e) => setDispatch((d) => ({ ...d, reverse_charge: e.target.value === 'yes' }))}
              className={inputCls}
            >
              <option value="no">No</option>
              <option value="yes">Yes</option>
            </select>
          </Field>
          <Field label="Supply type" htmlFor={`billing-supply${idSfx}`}>
            <select
              id={`billing-supply${idSfx}`}
              value={supplyType}
              disabled={!isGst}
              onChange={(e) => setSupplyType(e.target.value as SupplyType)}
              className={inputCls}
            >
              <option value="intra_state">Intra-state (CGST + SGST)</option>
              <option value="inter_state">Inter-state (IGST)</option>
            </select>
          </Field>
        </div>

        <div className="border-t border-[#EEF1F5] px-4 py-2.5">
          <button
            type="button"
            onClick={() => setShowDispatch((v) => !v)}
            className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#0F2147] hover:underline"
          >
            {showDispatch ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            Transport, PO date, e-Invoice &amp; Ship To
            {!showDispatch && hasDispatchDetails(dispatch) && (
              <span className="ml-1 font-normal text-[#64748B]">(filled)</span>
            )}
          </button>
          {showDispatch && (
            <div className="mt-3 grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-6">
              <BillDispatchFields value={dispatch} idSuffix={idSfx} onChange={(patch) => setDispatch((d) => ({ ...d, ...patch }))} />
            </div>
          )}
        </div>
      </Card>

      <div className={`grid grid-cols-1 items-start gap-4 ${livePreview ? '' : 'xl:grid-cols-[minmax(0,1fr)_340px]'}`}>
        {/* Item details */}
        <Card
          title="Item details"
          aside={`${lines.length} ${lines.length === 1 ? 'line' : 'lines'} · ${qtyFmt(totals.quantity)} units`}
          className="min-w-0"
        >
          <div
            className={`grid grid-cols-2 gap-x-3 gap-y-3 p-4 sm:grid-cols-[repeat(4,minmax(0,1fr))_auto] sm:items-end ${livePreview ? '' : '2xl:grid-cols-[minmax(0,1fr)_84px_116px_84px_92px_auto]'}`}
          >
            <Field label="Item / barcode" hint="F3" htmlFor={`billing-item${idSfx}`} className={`relative col-span-2 sm:col-span-5 ${livePreview ? '' : '2xl:col-span-1'}`}>
              <input
                ref={itemInputRef}
                id={`billing-item${idSfx}`}
                autoComplete="off"
                maxLength={MAX_DESCRIPTION}
                value={entryQuery}
                onFocus={() => setEntryOpen(true)}
                onBlur={() => window.setTimeout(() => setEntryOpen(false), 160)}
                onChange={(e) => {
                  setEntryQuery(e.target.value);
                  setEntryOpen(true);
                  if (entryProduct && e.target.value !== entryProduct.name) setEntryProduct(null);
                }}
                onKeyDown={onItemKeyDown}
                placeholder="Scan barcode or type item name"
                className={inputCls}
              />
              {entryOpen && !entryProduct && (
                <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-[4px] border border-[#DDE3EC] bg-white py-1 shadow-xl">
                  {filteredProducts.length === 0 ? (
                    <p className="px-3 py-2.5 text-[12px] text-[#64748B]">
                      No item matches.
                      {canOverridePrice && ` Press Enter to add "${entryQuery.trim()}" as a one-off line.`}
                      {canManageProduct && ' Use + Item to save it as a product.'}
                    </p>
                  ) : (
                    filteredProducts.map((p) => {
                      const out = p.item_type !== 'service' && Number(p.current_stock) <= 0;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onMouseDown={() => pickEntryProduct(p)}
                          className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-[12.5px] hover:bg-[#EEF0F5]"
                        >
                          <span className="min-w-0">
                            <span className="block truncate font-semibold text-[#0F172A]">{p.name}</span>
                            <span className="block truncate text-[11px] text-[#64748B]">
                              {[p.sku, p.hsn_code && `HSN ${p.hsn_code}`, `GST ${Number(p.tax_rate || 0)}%`].filter(Boolean).join(' · ')}
                            </span>
                          </span>
                          <span className="shrink-0 text-right">
                            <span className="block font-semibold tabular-nums text-[#0F172A]">₹{fmt(p.selling_price)}</span>
                            <span className={`block text-[10.5px] ${out ? 'text-[#DC2626]' : 'text-[#15803D]'}`}>
                              {p.item_type === 'service' ? 'Service' : `Stock ${p.current_stock} ${p.unit}`}
                            </span>
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </Field>
            <Field label="Qty" htmlFor={`entry-qty${idSfx}`}>
              <input
                ref={entryQtyRef}
                id={`entry-qty${idSfx}`}
                type="number"
                min="0"
                step="any"
                value={entryQty}
                onChange={(e) => setEntryQty(e.target.value)}
                onKeyDown={onEntryEnter}
                className={`${inputCls} text-right tabular-nums`}
              />
            </Field>
            <Field label="Rate (₹)" htmlFor={`entry-rate${idSfx}`}>
              <input
                id={`entry-rate${idSfx}`}
                type="number"
                min="0"
                step="0.01"
                value={entryRate}
                disabled={entryProduct !== null && !canOverridePrice}
                onChange={(e) => setEntryRate(e.target.value)}
                onKeyDown={onEntryEnter}
                placeholder="0.00"
                className={`${inputCls} text-right tabular-nums`}
              />
            </Field>
            <Field label="Disc %" htmlFor={`entry-disc${idSfx}`}>
              <input
                id={`entry-disc${idSfx}`}
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={entryDisc}
                disabled={!canApplyDiscount}
                onChange={(e) => setEntryDisc(e.target.value)}
                onKeyDown={onEntryEnter}
                placeholder="0"
                className={`${inputCls} text-right tabular-nums`}
              />
            </Field>
            {isGst ? (
              <Field label="GST %" htmlFor={`entry-gst${idSfx}`}>
                <select id={`entry-gst${idSfx}`} value={entryGst} onChange={(e) => setEntryGst(Number(e.target.value))} className={inputCls}>
                  {Array.from(new Set([...GST_RATES, entryGst]))
                    .sort((a, b) => a - b)
                    .map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                </select>
              </Field>
            ) : (
              <div className="hidden sm:block" />
            )}
            <div className="col-span-2 flex gap-2 sm:col-span-1">
              <button type="button" onClick={commitEntry} className={`${btnOutline} flex-1 border-[#0F2147] text-[#0F2147] sm:flex-none`}>
                <Plus className="h-4 w-4" /> Add line
              </button>
              {canManageProduct && (
                <button type="button" onClick={() => setProductModalOpen(true)} className={btnOutline} title="Create a new item">
                  + Item
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto border-t border-[#E7EBF1]">
            <table className={`w-full border-collapse text-[12.5px] ${livePreview ? 'min-w-[1060px]' : 'min-w-[900px]'}`}>
              <thead>
                <tr className="bg-[#F3F5F9] text-left text-[11.5px] font-semibold text-[#334155]">
                  <th className="w-12 border-b border-r border-[#E1E6EE] px-3 py-2">S.No</th>
                  <th className="border-b border-r border-[#E1E6EE] px-3 py-2">Item description</th>
                  <th className="w-24 border-b border-r border-[#E1E6EE] px-3 py-2">HSN/SAC</th>
                  <th className="w-20 border-b border-r border-[#E1E6EE] px-3 py-2 text-right">Qty</th>
                  <th className="w-16 border-b border-r border-[#E1E6EE] px-3 py-2">Unit</th>
                  <th className="w-28 border-b border-r border-[#E1E6EE] px-3 py-2 text-right">Rate</th>
                  <th className="w-20 border-b border-r border-[#E1E6EE] px-3 py-2 text-right">Disc %</th>
                  <th className="w-28 border-b border-r border-[#E1E6EE] px-3 py-2 text-right">Taxable</th>
                  {isGst && <th className="w-20 border-b border-r border-[#E1E6EE] px-3 py-2 text-right">GST %</th>}
                  {isGst && <th className="w-24 border-b border-r border-[#E1E6EE] px-3 py-2 text-right">GST</th>}
                  {isGst && <th className="w-28 border-b border-r border-[#E1E6EE] px-3 py-2 text-right">Amount</th>}
                  <th className="w-10 border-b border-[#E1E6EE]" aria-label="Remove" />
                </tr>
              </thead>
              <tbody>
                {totals.rows.map((line, i) => {
                  const overStock = line.available_stock !== null && line.quantity > line.available_stock;
                  return (
                    <tr key={line.key} className="even:bg-[#FAFBFD]">
                      <td className="border-b border-r border-[#EEF1F5] px-3 py-1 text-[#64748B]">{i + 1}</td>
                      <td className="border-b border-r border-[#EEF1F5] px-1.5 py-1">
                        {line.product_id ? (
                          <div className="px-1.5">
                            <p className="whitespace-pre-line break-words font-medium text-[#0F172A]">{line.description}</p>
                            {line.available_stock !== null && (
                              <p className={`text-[10.5px] ${overStock ? 'font-semibold text-[#DC2626]' : 'text-[#94A3B8]'}`}>
                                In stock: {line.available_stock} {line.unit}
                              </p>
                            )}
                          </div>
                        ) : (
                          <textarea
                            aria-label={`Line ${i + 1} description`}
                            title="Press Enter for a new line"
                            rows={line.description.split('\n').length}
                            maxLength={MAX_DESCRIPTION}
                            value={line.description}
                            onChange={(e) => updateLine(line.key, { description: e.target.value })}
                            className={`${cellInput.replace('h-8', 'min-h-8')} block resize-none py-1.5 font-medium leading-[1.35] [field-sizing:content]`}
                          />
                        )}
                      </td>
                      <td className="border-b border-r border-[#EEF1F5] px-1.5 py-1">
                        <input
                          aria-label={`Line ${i + 1} HSN or SAC`}
                          value={line.hsn_code}
                          maxLength={12}
                          onChange={(e) => updateLine(line.key, { hsn_code: e.target.value })}
                          className={cellInput}
                        />
                      </td>
                      <td className="border-b border-r border-[#EEF1F5] px-1.5 py-1">
                        <input
                          data-line-qty
                          aria-label={`Line ${i + 1} quantity`}
                          type="number"
                          min="0"
                          step="any"
                          value={line.quantity}
                          onChange={(e) => updateLine(line.key, { quantity: Number(e.target.value) })}
                          className={`${cellInput} text-right tabular-nums ${overStock ? 'text-[#DC2626]' : ''}`}
                        />
                      </td>
                      <td className="border-b border-r border-[#EEF1F5] px-1.5 py-1">
                        <input
                          aria-label={`Line ${i + 1} unit`}
                          value={line.unit}
                          maxLength={12}
                          disabled={line.product_id !== null}
                          onChange={(e) => updateLine(line.key, { unit: e.target.value })}
                          className={`${cellInput} capitalize`}
                        />
                      </td>
                      <td className="border-b border-r border-[#EEF1F5] px-1.5 py-1">
                        <input
                          aria-label={`Line ${i + 1} rate`}
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.rate}
                          disabled={line.product_id !== null && !canOverridePrice}
                          onChange={(e) => updateLine(line.key, { rate: Number(e.target.value) })}
                          className={`${cellInput} text-right tabular-nums`}
                        />
                      </td>
                      <td className="border-b border-r border-[#EEF1F5] px-1.5 py-1">
                        <input
                          aria-label={`Line ${i + 1} discount percent`}
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={line.discount_percent}
                          disabled={!canApplyDiscount}
                          onChange={(e) => updateLine(line.key, { fixed_discount: 0, discount_percent: Math.min(100, Math.max(0, Number(e.target.value))) })}
                          className={`${cellInput} text-right tabular-nums`}
                        />
                      </td>
                      <td className="border-b border-r border-[#EEF1F5] px-3 py-1 text-right tabular-nums">{fmt(line.taxable)}</td>
                      {isGst && (
                        <td className="border-b border-r border-[#EEF1F5] px-1.5 py-1">
                          <select
                            aria-label={`Line ${i + 1} GST rate`}
                            value={line.tax_rate}
                            onChange={(e) => updateLine(line.key, { tax_rate: Number(e.target.value) })}
                            className={`${cellInput} text-right`}
                          >
                            {Array.from(new Set([...GST_RATES, line.tax_rate]))
                              .sort((a, b) => a - b)
                              .map((r) => (
                                <option key={r} value={r}>
                                  {r}
                                </option>
                              ))}
                          </select>
                        </td>
                      )}
                      {isGst && <td className="border-b border-r border-[#EEF1F5] px-3 py-1 text-right tabular-nums">{fmt(line.tax)}</td>}
                      {isGst && (
                        <td className="border-b border-r border-[#EEF1F5] px-3 py-1 text-right font-semibold tabular-nums text-[#0F172A]">
                          {fmt(line.amount)}
                        </td>
                      )}
                      <td className="border-b border-[#EEF1F5] text-center">
                        <button
                          type="button"
                          onClick={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
                          className="rounded p-1.5 text-[#94A3B8] hover:bg-rose-50 hover:text-[#DC2626]"
                          aria-label={`Remove line ${i + 1}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {Array.from({ length: fillerRows }, (_, i) => (
                  <tr key={`filler-${i}`} className="h-[37px] even:bg-[#FAFBFD]">
                    <td className="border-b border-r border-[#EEF1F5] px-3 text-[#CBD3DF]">{lines.length + i + 1}</td>
                    <td colSpan={colCount - 1} className="border-b border-[#EEF1F5] px-3 text-[12px] text-[#94A3B8]">
                      {lines.length === 0 && i === 0 ? 'Scan a barcode or type an item name above (F3), then press Enter.' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-[#0F2147] bg-[#F3F5F9] font-semibold text-[#0F172A]">
                  <td className="px-3 py-2.5" />
                  <td className="px-3 py-2.5 text-[11.5px] uppercase tracking-[0.06em]">Total</td>
                  <td />
                  <td className="px-3 py-2.5 text-right tabular-nums">{qtyFmt(totals.quantity)}</td>
                  <td colSpan={3} />
                  <td className="px-3 py-2.5 text-right tabular-nums">{fmt(totals.taxable)}</td>
                  {isGst && <td />}
                  {isGst && <td className="px-3 py-2.5 text-right tabular-nums">{fmt(totals.taxTotal)}</td>}
                  {isGst && <td className="px-3 py-2.5 text-right tabular-nums">{fmt(r2(totals.taxable + totals.taxTotal))}</td>}
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2">
            <Field label="Narration / notes" htmlFor={`billing-notes${idSfx}`}>
              <input
                id={`billing-notes${idSfx}`}
                value={notes}
                maxLength={500}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Printed on the invoice, e.g. delivery details"
                className={inputCls}
              />
            </Field>
            <Field label="Amount in words">
              <div className={`${readOnlyCls} font-semibold text-[#0F172A]`}>
                {totals.total > 0 ? `Rupees ${amountToIndianRupeesWords(totals.total)}` : '—'}
              </div>
            </Field>
          </div>
        </Card>

        {/* Tax summary and payment */}
        <Card
          title="Tax summary"
          className="xl:sticky xl:top-0"
          aside={
            <span
              className={`rounded-[3px] border px-1.5 py-0.5 text-[10px] font-bold tracking-[0.06em] ${
                !isGst
                  ? 'border-[#CBD3DF] bg-[#F3F5F9] text-[#475569]'
                  : supplyType === 'inter_state'
                    ? 'border-[#C7D2FE] bg-[#EEF0F5] text-[#3730A3]'
                    : 'border-[#A7E3C4] bg-[#ECFDF3] text-[#166534]'
              }`}
            >
              {!isGst ? 'NON-GST' : supplyType === 'inter_state' ? 'INTER-STATE' : 'INTRA-STATE'}
            </span>
          }
        >
          <dl className="text-[12.5px]">
            <SummaryRow label="Gross amount" value={fmt(totals.gross)} />
            <SummaryRow
              label="Less: Discount"
              value={totals.itemDiscount + totals.invoiceDiscount > 0 ? `(${fmt(totals.itemDiscount + totals.invoiceDiscount)})` : '0.00'}
            />
            {canApplyDiscount && (
              <div className="flex items-center justify-between gap-2 border-b border-[#EEF1F5] px-4 py-1.5">
                <label htmlFor={`billing-inv-disc${idSfx}`} className="text-[11.5px] text-[#64748B]">
                  Bill discount (₹ or %)
                </label>
                <input
                  id={`billing-inv-disc${idSfx}`}
                  value={discountInput}
                  onChange={(e) => setDiscountInput(e.target.value)}
                  onBlur={applyInvoiceDiscount}
                  onKeyDown={(e) => e.key === 'Enter' && applyInvoiceDiscount()}
                  placeholder="0 or 5%"
                  className="h-7 w-24 rounded-[3px] border border-[#CBD3DF] px-2 text-right text-[12px] tabular-nums focus:border-[#0F2147] focus:outline-none"
                />
              </div>
            )}
            <SummaryRow label="Taxable value" value={fmt(totals.taxable)} strong />
            {isGst && <SummaryRow label="CGST" value={fmt(totals.cgst)} />}
            {isGst && <SummaryRow label="SGST / UTGST" value={fmt(totals.sgst)} />}
            {isGst && <SummaryRow label="IGST" value={fmt(totals.igst)} />}
            <div className="flex items-center justify-between border-b border-[#EEF1F5] px-4 py-[7px]">
              <label className="flex items-center gap-2 text-[#475569]">
                Round off
                <span className="flex items-center gap-1 text-[11px] text-[#94A3B8]">
                  <input
                    type="checkbox"
                    checked={autoRound}
                    onChange={(e) => setAutoRound(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#0F2147]"
                  />
                  auto
                </span>
              </label>
              <span className="tabular-nums">{totals.roundOff < 0 ? `(${fmt(-totals.roundOff)})` : fmt(totals.roundOff)}</span>
            </div>
          </dl>

          <div className="flex items-center justify-between bg-[#0F2147] px-4 py-3.5 text-white">
            <span className="text-[11.5px] font-bold uppercase tracking-[0.08em]">Grand total (₹)</span>
            <span className="text-[24px] font-bold tabular-nums text-[#F2C14E]">₹ {fmt(totals.total)}</span>
          </div>

          <div className="space-y-3 p-4">
            {isQuotation ? (
              <p className="rounded-[4px] border border-[#E1E6EE] bg-[#F8FAFC] px-3 py-2 text-[11.5px] leading-relaxed text-[#475569]">
                A quotation does not take payment, reduce stock or count as a sale. Open it from Quotations later to turn it into
                an invoice.
              </p>
            ) : (
              <>
              <div>
                <p className="mb-1.5 text-[11.5px] font-medium text-[#475569]">Payment mode</p>
                <div className="grid grid-cols-3 overflow-hidden rounded-[4px] border border-[#CBD3DF]">
                  {PAYMENT_MODES.map((mode, i) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setPaymentMode(mode)}
                      className={`h-9 text-[12px] font-medium ${i % 3 !== 0 ? 'border-l border-[#CBD3DF]' : ''} ${i >= 3 ? 'border-t border-[#CBD3DF]' : ''} ${
                        paymentMode === mode ? 'bg-[#0F2147] text-white' : 'bg-white text-[#334155] hover:bg-[#F5F7FA]'
                      }`}
                    >
                      {mode === 'Bank Transfer' ? 'Bank' : mode}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {editingBill ? (
                <Field label="Paid so far">
                  <div className={`${readOnlyCls} justify-end tabular-nums`} title="Record or reverse payments from All Bills">
                    {fmt(editingBill.paid)}
                  </div>
                </Field>
                ) : (
                <Field label="Amount received" htmlFor={`billing-received${idSfx}`}>
                  <div className="relative">
                    <input
                      id={`billing-received${idSfx}`}
                      type="number"
                      min="0"
                      step="0.01"
                      value={paymentMode === 'Credit' ? '' : amountReceived}
                      disabled={paymentMode === 'Credit'}
                      onChange={(e) => setAmountReceived(e.target.value)}
                      placeholder="0.00"
                      className={`${inputCls} pr-11 text-right tabular-nums`}
                    />
                    <button
                      type="button"
                      disabled={paymentMode === 'Credit'}
                      onClick={() => setAmountReceived(String(totals.total))}
                      className="absolute right-1 top-1/2 -translate-y-1/2 rounded-[3px] px-1.5 py-0.5 text-[10.5px] font-bold text-[#0F2147] hover:bg-[#EEF0F5] disabled:opacity-40"
                      title="Received in full"
                    >
                      Full
                    </button>
                  </div>
                </Field>
                )}
                <Field label="Balance due">
                  <div className={`${readOnlyCls} justify-end font-semibold tabular-nums ${balanceDue > 0 ? 'text-[#B45309]' : ''}`}>
                    {fmt(balanceDue)}
                  </div>
                </Field>
              </div>
              {bankAccounts(organization).map((account, i) => (
                <p key={i} className="text-[11px] text-[#64748B]">
                  Bank on invoice: {account.name || 'Account'}
                  {account.accountNo ? ` · A/c ending ${account.accountNo.slice(-4)}` : ''}
                </p>
              ))}
              </>
            )}

            {canSave && (
              <button
                type="button"
                className={`${btnPrimary} h-11 w-full text-[13px]`}
                disabled={saving}
                onClick={() => save(canPrint)}
              >
                <Printer className="h-4 w-4" />
                {saving
                  ? 'Saving...'
                  : `${editingBill ? 'Update Invoice' : isQuotation ? 'Save Quotation' : 'Save'}${canPrint ? ' & Print (F10)' : ' (F9)'}`}
              </button>
            )}
            <div className="grid grid-cols-3 gap-2">
              {canSave && (
                <button type="button" className={btnOutline} disabled={saving} onClick={() => save(false)}>
                  {editingBill ? 'Update (F9)' : 'Save (F9)'}
                </button>
              )}
              {!editingBill && (
                <button type="button" className={btnOutline} onClick={holdInvoice}>
                  Hold (F8)
                </button>
              )}
              <button
                type="button"
                className={`${btnOutline} border-[#F3B4B4] text-[#DC2626] hover:bg-rose-50`}
                onClick={cancelInvoice}
              >
                Cancel
              </button>
            </div>
          </div>
        </Card>
      </div>

      {customerModalOpen && (
        <NewCustomerModal
          defaultState={orgState}
          onClose={() => setCustomerModalOpen(false)}
          onCreated={(c) => {
            setCustomerModalOpen(false);
            selectCustomer(c);
          }}
        />
      )}

      {productModalOpen && (
        <NewProductModal
          defaultTaxRate={defaultTax}
          initialName={entryProduct ? '' : entryQuery.trim()}
          onClose={() => setProductModalOpen(false)}
          onCreated={(p) => {
            setProductModalOpen(false);
            resetEntry();
            pushLine(productLine(p, 1));
          }}
        />
      )}

      {viewer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col rounded-[6px] border border-[#DDE3EC] bg-white shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7EBF1] px-5 py-3">
              <div>
                <p className={`text-[10.5px] font-bold uppercase tracking-[0.08em] ${viewer.preview ? 'text-[#8A6100]' : 'text-[#15803D]'}`}>
                  {viewer.preview ? 'Preview · not saved yet' : viewer.bill.doc_type === 'quotation' ? 'Saved quotation' : 'Saved'}
                </p>
                <h3 className="text-[16px] font-bold text-[#0F172A]">{viewer.bill.bill_number}</h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {viewer.bill.doc_type !== 'quotation' && <InvoiceCopyPicker />}
                <InvoiceFormatPicker />
                {!viewer.preview && canPrint && (
                  <>
                    <button
                      type="button"
                      className={btnPrimary}
                      disabled={viewer.bill.doc_type !== 'quotation' && !copies.length}
                      onClick={() => printRef.current && printInvoiceElement(printRef.current, viewer.bill.bill_number)}
                    >
                      <Printer className="h-4 w-4" /> Print
                    </button>
                    <button
                      type="button"
                      className={btnOutline}
                      disabled={viewer.bill.doc_type !== 'quotation' && !copies.length}
                      onClick={() => printRef.current && downloadInvoicePdf(printRef.current, `${viewer.bill.bill_number}.pdf`).catch(() => notify.error('The PDF could not be made. Try again, or use Print and choose Save as PDF.'))}
                    >
                      <Download className="h-4 w-4" /> PDF
                    </button>
                  </>
                )}
                {!viewer.preview && canEditBill && viewer.bill.doc_type !== 'quotation' && (
                  <button
                    type="button"
                    className={btnOutline}
                    onClick={() => {
                      setViewer(null);
                      navigate(editBillPath(viewer.bill.id));
                    }}
                  >
                    <Pencil className="h-4 w-4" /> Edit
                  </button>
                )}
                {!viewer.preview && canCreateBill && canMakeChallan(viewer.bill) && (
                  <button type="button" className={btnOutline} onClick={() => navigate(challanFromBillPath(viewer.bill.id))}>
                    <Truck className="h-4 w-4" /> Make delivery challan
                  </button>
                )}
                <button type="button" onClick={() => setViewer(null)} className="rounded p-1.5 text-[#64748B] hover:bg-[#F1F5F9]" aria-label="Close">
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="overflow-y-auto bg-[#EEF1F5] p-5">
              {copies.length || viewer.bill.doc_type === 'quotation' ? (
                <InvoicePDF ref={printRef} bill={viewer.bill} organization={organization} copies={copies} format={format} />
              ) : (
                <NoCopyChosen />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className={showLive ? 'grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(360px,37%)]' : undefined}>
      {form}
      {showLive && (
        <Card title="Live preview" aside={<InvoiceFormatPicker />} className="min-w-0 xl:sticky xl:top-0">
          <div className="max-h-[calc(100vh-150px)] overflow-y-auto bg-[#EEF1F5] p-3">
            {liveBill ? (
              <InvoicePDF bill={liveBill} organization={organization} copies={liveCopies} format={format} />
            ) : (
              <p className="py-10 text-center text-[13px] text-[#64748B]">Add an item to see the {isQuotation ? 'quotation' : 'invoice'} here.</p>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

function SummaryRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between border-b border-[#EEF1F5] px-4 py-[7px]">
      <dt className={strong ? 'font-semibold text-[#0F172A]' : 'text-[#475569]'}>{label}</dt>
      <dd className={`tabular-nums ${strong ? 'font-semibold text-[#0F172A]' : 'text-[#0F172A]'}`}>{value}</dd>
    </div>
  );
}

/** What is being edited, and anything outside the app that the change may affect. */
function EditingBanner({ bill, total, isGst, onStop }: { bill: EditingBill; total: number; isGst: boolean; onStop: () => void }) {
  const notes: string[] = [];
  if (bill.irn) {
    notes.push(
      'It has an e-invoice number (IRN), so the customer, date, items and amounts are locked. You can still change transport, due date and notes.',
    );
  }
  if (isGst && bill.billDate.slice(0, 7) < localDateKey().slice(0, 7)) {
    notes.push(
      `It is dated ${formatDate(bill.billDate)}. If GSTR-1 for that month is already filed, the return needs the same correction, so tell your accountant.`,
    );
  }
  if (bill.linkedChallans.length) {
    notes.push(`Delivery challan ${bill.linkedChallans.join(', ')} is linked and will not change by itself.`);
  }
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-[4px] border border-[#F2C94C] bg-[#FFF8E1] px-3 py-2 text-[12px] text-[#7A5600]">
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <Pencil className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <div className="space-y-1">
          <p>
            Editing saved invoice <b>{bill.number}</b>. Stock and the balance due are adjusted when you update it.
            {r2(total - bill.total) !== 0 && (
              <>
                {' '}
                Total was ₹{fmt(bill.total)}, now <b>₹{fmt(total)}</b>.
              </>
            )}
          </p>
          {notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </div>
      </div>
      <button type="button" onClick={onStop} className="shrink-0 font-semibold underline">
        Stop editing
      </button>
    </div>
  );
}
