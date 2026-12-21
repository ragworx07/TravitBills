import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  BarChart2,
  Check,
  CheckCircle2,
  ChevronDown,
  Coins,
  Download,
  FileText,
  Package,
  PackagePlus,
  Percent,
  Plus,
  Printer,
  Receipt,
  Search,
  ShoppingCart,
  Tag,
  Trash2,
  UserPlus,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { BillDispatchFields, dispatchPayload, EMPTY_DISPATCH, type DispatchForm } from '../components/BillDispatchFields';
import { downloadInvoicePdf, InvoicePDF, printInvoiceElement } from '../components/InvoicePDF';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { api } from '../services/api';
import type { Bill, BillDocType, Customer, Product, SupplyType } from '../types/api';
import { hasPermission } from '../utils/access';
import { getApiErrorMessage } from '../utils/errors';
import { formatDate, localDateKey } from '../utils/format';

interface DraftLine {
  key: string;
  product_id: number | null;
  description: string;
  hsn_code: string;
  unit: string;
  quantity: number;
  rate: number;
  discount_percent: number;
  discount_amount: number;
  tax_rate: number;
  available_stock: number | null;
  item_type: string;
}

function r2(n: number) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function money(val: number | undefined | null) {
  return `₹${Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function compactMoney(val: number | undefined | null) {
  return `₹${Math.round(Number(val || 0)).toLocaleString('en-IN')}`;
}

function Sparkline({
  points,
  stroke,
  fillFrom,
}: {
  points: number[];
  stroke: string;
  fillFrom: string;
}) {
  const gradId = useId().replace(/:/g, '');
  const normalized = useMemo(() => {
    const src = points.length >= 2 ? points : [0, 0, 0, 0, 0, 0];
    const max = Math.max(...src);
    const min = Math.min(...src);
    const span = max - min;
    return src.map((v, i) => {
      const x = (i / Math.max(src.length - 1, 1)) * 220;
      const y = span > 0 ? 34 - ((v - min) / span) * 24 : 26;
      return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
    });
  }, [points]);

  const linePath = normalized.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  const areaPath = `${linePath} L 220 40 L 0 40 Z`;

  return (
    <svg viewBox="0 0 220 40" preserveAspectRatio="none" className="h-9 w-full block" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={fillFrom} stopOpacity="0.22" />
          <stop offset="100%" stopColor={fillFrom} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path d={linePath} fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function GeneralBillingPage() {
  const { user } = useAuth();
  const notify = useNotify();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const canCreateBill = hasPermission(user?.role, 'bill_create');
  const canOverridePrice = hasPermission(user?.role, 'bill_price_override');
  const canApplyDiscount = hasPermission(user?.role, 'bill_discount_apply');
  const canPrint = hasPermission(user?.role, 'bill_print');
  const canManageCustomer = hasPermission(user?.role, 'customer_manage');
  const canManageProduct = hasPermission(user?.role, 'product_manage');
  const canViewFinance = hasPermission(user?.role, 'finance_dashboard_view');

  const { data: generalSettings } = useQuery({
    queryKey: ['general-settings'],
    queryFn: api.getGeneralSettings,
  });

  const { data: organization } = useQuery({
    queryKey: ['org-settings'],
    queryFn: api.getOrganizationSettings,
  });

  const { data: customers = [] } = useQuery({
    queryKey: ['customers-active'],
    queryFn: () => api.getCustomers({ active_only: true }),
  });

  const { data: products = [] } = useQuery({
    queryKey: ['products-active'],
    queryFn: () => api.getProducts({ active_only: true }),
  });

  const { data: financeDash } = useQuery({
    queryKey: ['finance-dashboard'],
    queryFn: api.getFinanceDashboard,
    enabled: canViewFinance,
  });

  const { data: recentBillsPaged } = useQuery({
    queryKey: ['recent-bills-sidebar'],
    queryFn: () => api.getBillsPaged({ page: 1, page_size: 4, sort_by: 'bill_date', sort_dir: 'desc' }),
  });

  const [docType, setDocType] = useState<BillDocType>('gst_tax_invoice');
  const [billNumber, setBillNumber] = useState('');
  const [billDate, setBillDate] = useState(localDateKey());
  const [dueDate, setDueDate] = useState('');
  const [supplyType, setSupplyType] = useState<SupplyType>('intra_state');
  const [placeOfSupply, setPlaceOfSupply] = useState('');
  const [autoRound, setAutoRound] = useState(true);
  const [discountInput, setDiscountInput] = useState('');
  const [invoiceDiscount, setInvoiceDiscount] = useState<number>(0);
  const [paymentMode, setPaymentMode] = useState('Cash');
  const [referenceNo, setReferenceNo] = useState('');
  const [initialPaidAmount, setInitialPaidAmount] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [dispatch, setDispatch] = useState<DispatchForm>(EMPTY_DISPATCH);
  const updateDispatch = (patch: Partial<DispatchForm>) => setDispatch((prev) => ({ ...prev, ...patch }));

  const [showAdvancedMeta, setShowAdvancedMeta] = useState(false);
  const [printMenuOpen, setPrintMenuOpen] = useState(false);

  const [customerSearch, setCustomerSearch] = useState('');
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);

  const [productSearch, setProductSearch] = useState('');
  const [productDropdownOpen, setProductDropdownOpen] = useState(false);
  const [lines, setLines] = useState<DraftLine[]>([]);

  const discountInputRef = useRef<HTMLInputElement>(null);
  const printMenuRef = useRef<HTMLDivElement>(null);
  const initializedSettingsRef = useRef(false);

  // Inline Customer Modal
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [newCustomerForm, setNewCustomerForm] = useState({
    name: '',
    company_name: '',
    phone: '',
    email: '',
    gst_number: '',
    address_line1: '',
    city: '',
    state: 'Tamil Nadu',
    state_code: '33',
    pincode: '',
  });

  // Inline Product Modal
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [newProductForm, setNewProductForm] = useState({
    name: '',
    sku: '',
    category: 'General',
    unit: 'pcs',
    item_type: 'goods',
    hsn_code: '',
    purchase_price: '0',
    selling_price: '0',
    tax_rate: '18',
    opening_stock: '0',
    reorder_level: '5',
  });

  // Saved / Viewed Invoice Print Modal
  const [savedBill, setSavedBill] = useState<Bill | null>(null);
  const printRef = useRef<HTMLDivElement>(null);
  const [pendingPrintBillId, setPendingPrintBillId] = useState<number | null>(null);

  const isGst = docType === 'gst_tax_invoice';

  useEffect(() => {
    if (generalSettings && !initializedSettingsRef.current) {
      initializedSettingsRef.current = true;
      setDocType(generalSettings.default_bill_type || 'gst_tax_invoice');
      setSupplyType(generalSettings.default_supply_type || 'intra_state');
      setAutoRound(generalSettings.auto_round_off ?? true);
    }
  }, [generalSettings]);

  useEffect(() => {
    if (pendingPrintBillId && savedBill?.id === pendingPrintBillId && printRef.current) {
      setPendingPrintBillId(null);
      printInvoiceElement(printRef.current, savedBill.bill_number);
    }
  }, [pendingPrintBillId, savedBill]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPrintMenuOpen(false);
        setCustomerDropdownOpen(false);
        setProductDropdownOpen(false);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (printMenuRef.current && !printMenuRef.current.contains(e.target as Node)) {
        setPrintMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, []);

  useEffect(() => {
    if (organization?.state && !placeOfSupply) {
      setPlaceOfSupply(organization.state);
    }
  }, [organization, placeOfSupply]);

  useEffect(() => {
    let active = true;
    void api
      .getNextBillNumber(docType)
      .then((res) => {
        if (active) setBillNumber(res.bill_number);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [docType]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers.slice(0, 12);
    return customers
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.company_name || '').toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          (c.gst_number || '').toLowerCase().includes(q),
      )
      .slice(0, 15);
  }, [customers, customerSearch]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products.slice(0, 16);
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.sku || '').toLowerCase().includes(q) ||
          (p.barcode || '').toLowerCase().includes(q) ||
          (p.hsn_code || '').toLowerCase().includes(q) ||
          (p.category || '').toLowerCase().includes(q),
      )
      .slice(0, 20);
  }, [products, productSearch]);

  function selectCustomer(customer: Customer) {
    setSelectedCustomer(customer);
    setCustomerSearch(customer.name);
    setCustomerDropdownOpen(false);
    if (customer.state && organization?.state) {
      const same = customer.state.trim().toLowerCase() === organization.state.trim().toLowerCase();
      setSupplyType(same ? 'intra_state' : 'inter_state');
      setPlaceOfSupply(customer.state);
    }
  }

  function addProductToBill(product: Product) {
    setProductDropdownOpen(false);
    setProductSearch('');
    setLines((prev) => {
      const existingIdx = prev.findIndex((l) => l.product_id === product.id);
      if (existingIdx >= 0) {
        return prev.map((l, idx) =>
          idx === existingIdx ? { ...l, quantity: Number((l.quantity + 1).toFixed(3)) } : l,
        );
      }
      return [
        ...prev,
        {
          key: `${product.id}-${Date.now()}-${Math.random()}`,
          product_id: product.id,
          description: product.name,
          hsn_code: product.hsn_code || '',
          unit: product.unit || 'pcs',
          quantity: 1,
          rate: Number(product.selling_price || 0),
          discount_percent: 0,
          discount_amount: 0,
          tax_rate: isGst ? Number(product.tax_rate ?? generalSettings?.default_tax_rate ?? 18) : 0,
          available_stock: product.item_type === 'service' ? null : Number(product.current_stock ?? 0),
          item_type: product.item_type,
        },
      ];
    });
  }

  function addManualLine() {
    setLines((prev) => [
      ...prev,
      {
        key: `custom-${Date.now()}-${Math.random()}`,
        product_id: null,
        description: '',
        hsn_code: '',
        unit: 'pcs',
        quantity: 1,
        rate: 0,
        discount_percent: 0,
        discount_amount: 0,
        tax_rate: isGst ? Number(generalSettings?.default_tax_rate ?? 18) : 0,
        available_stock: null,
        item_type: 'goods',
      },
    ]);
  }

  function updateLine(key: string, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function removeLine(key: string) {
    setLines((prev) => prev.filter((l) => l.key !== key));
  }

  // Mirror authoritative calculation_service.py logic for accurate preview
  const totals = useMemo(() => {
    const computed = lines.map((line) => {
      const qty = Math.max(0, Number(line.quantity || 0));
      const rate = Math.max(0, Number(line.rate || 0));
      const gross = r2(qty * rate);
      let disc = 0;
      if (canApplyDiscount) {
        if (line.discount_percent > 0) {
          disc = r2((gross * Math.min(100, line.discount_percent)) / 100);
        } else {
          disc = r2(Math.min(gross, Math.max(0, line.discount_amount || 0)));
        }
      }
      const lineNet = r2(Math.max(0, gross - disc));
      return { ...line, lineNet };
    });

    const subtotal = r2(computed.reduce((s, c) => s + c.lineNet, 0));
    const safeInvDisc = canApplyDiscount ? r2(Math.min(subtotal, Math.max(0, Number(invoiceDiscount || 0)))) : 0;

    let cgst = 0;
    let sgst = 0;
    let igst = 0;

    computed.forEach((c) => {
      const share = subtotal > 0 && safeInvDisc > 0 ? r2((c.lineNet / subtotal) * safeInvDisc) : 0;
      const taxable = r2(Math.max(0, c.lineNet - share));
      const taxRate = isGst ? Math.max(0, Number(c.tax_rate || 0)) : 0;
      if (taxRate > 0 && taxable > 0) {
        if (supplyType === 'inter_state') {
          igst = r2(igst + r2((taxable * taxRate) / 100));
        } else {
          const half = taxRate / 2;
          cgst = r2(cgst + r2((taxable * half) / 100));
          sgst = r2(sgst + r2((taxable * half) / 100));
        }
      }
    });

    const taxTotal = r2(cgst + sgst + igst);
    const unrounded = r2(Math.max(0, subtotal - safeInvDisc + taxTotal));
    const total = autoRound ? Math.round(unrounded) : unrounded;
    const roundOff = r2(total - unrounded);

    return {
      subtotal,
      invoiceDiscount: safeInvDisc,
      cgst,
      sgst,
      igst,
      taxTotal,
      roundOff,
      total,
    };
  }, [lines, invoiceDiscount, isGst, supplyType, autoRound, canApplyDiscount]);

  function handleApplyDiscount() {
    if (!canApplyDiscount) {
      notify.warning('Your role does not allow applying discounts.');
      return;
    }
    const raw = discountInput.trim();
    if (!raw) {
      setInvoiceDiscount(0);
      return;
    }
    if (raw.endsWith('%')) {
      const pct = Number(raw.slice(0, -1).trim());
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
        notify.warning('Enter a valid percentage between 0% and 100%.');
        return;
      }
      const computedAmt = r2((totals.subtotal * pct) / 100);
      setInvoiceDiscount(computedAmt);
      notify.success(`Applied ${pct}% discount (${money(computedAmt)}).`);
      return;
    }
    const amt = Number(raw);
    if (!Number.isFinite(amt) || amt < 0) {
      notify.warning('Enter a valid non-negative discount amount or percentage.');
      return;
    }
    if (amt > totals.subtotal && totals.subtotal > 0) {
      notify.warning('Discount cannot exceed subtotal.');
      return;
    }
    setInvoiceDiscount(r2(amt));
    notify.success(`Applied discount of ${money(amt)}.`);
  }

  const createCustomerMutation = useMutation({
    mutationFn: () =>
      api.createCustomer({
        name: newCustomerForm.name.trim(),
        company_name: newCustomerForm.company_name.trim() || undefined,
        phone: newCustomerForm.phone.trim(),
        email: newCustomerForm.email.trim() || undefined,
        gst_number: newCustomerForm.gst_number.trim().toUpperCase() || undefined,
        address_line1: newCustomerForm.address_line1.trim() || undefined,
        city: newCustomerForm.city.trim() || undefined,
        state: newCustomerForm.state.trim() || undefined,
        state_code: newCustomerForm.state_code.trim() || undefined,
        pincode: newCustomerForm.pincode.trim() || undefined,
        active: true,
      }),
    onSuccess: (created) => {
      notify.success(`Customer "${created.name}" created and selected.`);
      void queryClient.invalidateQueries({ queryKey: ['customers-active'] });
      void queryClient.invalidateQueries({ queryKey: ['customers-list'] });
      selectCustomer(created);
      setCustomerModalOpen(false);
      setNewCustomerForm({
        name: '',
        company_name: '',
        phone: '',
        email: '',
        gst_number: '',
        address_line1: '',
        city: '',
        state: organization?.state || 'Tamil Nadu',
        state_code: organization?.state_code || '33',
        pincode: '',
      });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Failed to create customer')),
  });

  const createProductMutation = useMutation({
    mutationFn: () =>
      api.createProduct({
        name: newProductForm.name.trim(),
        sku: newProductForm.sku.trim() || undefined,
        category: newProductForm.category.trim() || undefined,
        unit: newProductForm.unit.trim() || 'pcs',
        item_type: newProductForm.item_type as 'goods' | 'service',
        hsn_code: newProductForm.hsn_code.trim() || undefined,
        purchase_price: Number(newProductForm.purchase_price || 0),
        selling_price: Number(newProductForm.selling_price || 0),
        tax_rate: Number(newProductForm.tax_rate || 0),
        opening_stock: Number(newProductForm.opening_stock || 0),
        reorder_level: Number(newProductForm.reorder_level || 0),
        active: true,
      }),
    onSuccess: (created) => {
      notify.success(`Product "${created.name}" created and added to bill.`);
      void queryClient.invalidateQueries({ queryKey: ['products-active'] });
      void queryClient.invalidateQueries({ queryKey: ['products-list'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      addProductToBill(created);
      setProductModalOpen(false);
      setNewProductForm({
        name: '',
        sku: '',
        category: 'General',
        unit: 'pcs',
        item_type: 'goods',
        hsn_code: '',
        purchase_price: '0',
        selling_price: '0',
        tax_rate: '18',
        opening_stock: '0',
        reorder_level: '5',
      });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Failed to create product')),
  });

  const saveBillMutation = useMutation({
    mutationFn: ({ andPrint, docTypeOverride }: { andPrint: boolean; docTypeOverride?: BillDocType }) => {
      const effectiveDocType = docTypeOverride || docType;
      const effectiveIsGst = effectiveDocType === 'gst_tax_invoice';
      const defaultTax = Number(generalSettings?.default_tax_rate ?? 18);
      return api.createBill({
        bill_number: billNumber.trim() || undefined,
        doc_type: effectiveDocType,
        is_gst: effectiveIsGst,
        client_id: selectedCustomer?.id,
        bill_date: billDate,
        due_date: dueDate || undefined,
        client_name: selectedCustomer?.name || '',
        company_name: selectedCustomer?.company_name || undefined,
        party_gstin: selectedCustomer?.gst_number || undefined,
        place_of_supply: placeOfSupply || selectedCustomer?.state || organization?.state || undefined,
        supply_type: supplyType,
        billing_address: selectedCustomer?.address_line1 || undefined,
        billing_city: selectedCustomer?.city || undefined,
        billing_pincode: selectedCustomer?.pincode || undefined,
        invoice_discount_amount: totals.invoiceDiscount,
        auto_round: autoRound,
        round_off: autoRound ? 0 : totals.roundOff,
        payment_mode: paymentMode,
        reference_no: referenceNo.trim() || undefined,
        notes: notes.trim() || undefined,
        ...dispatchPayload(dispatch),
        initial_paid_amount: initialPaidAmount ? Number(initialPaidAmount) : 0,
        items: lines.map((l) => ({
          product_id: l.product_id,
          description: l.description.trim(),
          hsn_code: l.hsn_code.trim() || undefined,
          unit: l.unit || 'pcs',
          quantity: Number(l.quantity),
          rate: Number(l.rate),
          discount_percent: canApplyDiscount ? Number(l.discount_percent || 0) : 0,
          discount_amount: canApplyDiscount && l.discount_percent <= 0 ? Number(l.discount_amount || 0) : 0,
          tax_rate: effectiveIsGst ? Number(l.tax_rate || defaultTax) : 0,
        })),
      });
    },
    onSuccess: (created, variables) => {
      notify.success(`Saved ${created.is_gst ? 'GST Tax Invoice' : 'Bill'} ${created.bill_number}.`);
      setSavedBill(created);
      if (variables.andPrint) {
        setPendingPrintBillId(created.id);
      }
      setLines([]);
      setSelectedCustomer(null);
      setCustomerSearch('');
      setDueDate('');
      setInvoiceDiscount(0);
      setDiscountInput('');
      setInitialPaidAmount('');
      setReferenceNo('');
      setNotes('');
      setDispatch(EMPTY_DISPATCH);
      void queryClient.invalidateQueries({ queryKey: ['products-active'] });
      void queryClient.invalidateQueries({ queryKey: ['products-list'] });
      void queryClient.invalidateQueries({ queryKey: ['stock-movements'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['all-bills-paged'] });
      void queryClient.invalidateQueries({ queryKey: ['recent-bills-sidebar'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-dashboard'] });
      const nextDoc = variables.docTypeOverride || docType;
      void api.getNextBillNumber(nextDoc).then((r) => setBillNumber(r.bill_number)).catch(() => {});
    },
    onError: (err) => {
      setPendingPrintBillId(null);
      notify.error(getApiErrorMessage(err, 'Could not save invoice'));
    },
  });

  function handleSave(andPrint: boolean, docTypeOverride?: BillDocType) {
    if (!selectedCustomer) {
      notify.warning('Please select or create a customer first.');
      return;
    }
    if (lines.length === 0) {
      notify.warning('Add at least one product or line item to the invoice.');
      return;
    }
    if (lines.some((l) => !l.description.trim() || !(Number(l.quantity) > 0))) {
      notify.warning('Every item needs a description and quantity greater than 0.');
      return;
    }
    const paidVal = initialPaidAmount ? Number(initialPaidAmount) : 0;
    if (paidVal < 0 || paidVal > totals.total + 0.01) {
      notify.warning('Amount paid now must be between 0 and the invoice total.');
      return;
    }
    if (docTypeOverride) {
      setDocType(docTypeOverride);
    }
    saveBillMutation.mutate({ andPrint, docTypeOverride });
  }

  const salesSparkPoints = useMemo(() => {
    const pts = (financeDash?.monthly_trends || []).map((m) => Number(m.sales || 0));
    return pts.length >= 2 ? pts : [0, Number(financeDash?.total_sales || 0)];
  }, [financeDash]);

  const collectionsSparkPoints = useMemo(() => {
    const pts = (financeDash?.monthly_trends || []).map((m) => Number(m.collections || 0));
    return pts.length >= 2 ? pts : [0, customers.length];
  }, [financeDash, customers.length]);

  const productSparkPoints = useMemo(() => {
    return products.length > 0
      ? products.slice(0, 8).map((p) => Number(p.current_stock || p.selling_price || 0))
      : [0, 0];
  }, [products]);

  const recentBills = recentBillsPaged?.items ?? [];

  return (
    <div className="space-y-5">
      {/* Page Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-[12px] bg-[#155EEF] text-white shadow-[0_4px_12px_rgba(21,94,239,0.28)]">
            <Receipt className="h-[22px] w-[22px]" />
          </div>
          <div>
            <h1 className="text-[23px] font-bold leading-tight tracking-tight text-[#0F172A]">General Billing</h1>
            <p className="text-[13px] font-normal text-[#64748B]">Create professional invoices with GST support</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => navigate('/billing/all-bills')}
          className="inline-flex h-[40px] items-center gap-2 rounded-[10px] bg-[#155EEF] px-4 text-[13.5px] font-semibold text-white shadow-[0_2px_8px_rgba(21,94,239,0.28)] hover:bg-[#1D4ED8] transition"
        >
          <FileText className="h-4 w-4" />
          All Bills
        </button>
      </div>

      {/* Row of 4 Metric Sparkline Cards (100% genuine DB data) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="overflow-hidden rounded-[14px] border border-[#E6ECF5] bg-white pt-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          <div className="flex items-center gap-3.5 px-4 pb-2">
            <div className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[11px] bg-[#EFF6FF] text-[#155EEF]">
              <ShoppingCart className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[12.5px] font-medium text-[#64748B]">Total Sales</p>
              <div className="flex items-baseline gap-2">
                <p className="text-[21px] font-bold tabular-nums tracking-tight text-[#0F172A]">
                  {canViewFinance ? compactMoney(financeDash?.total_sales) : compactMoney(recentBills.reduce((s, b) => s + Number(b.total_amount || 0), 0))}
                </p>
                {canViewFinance && (
                  <span className="text-[11.5px] font-semibold text-[#16A34A]">
                    {financeDash?.sales_count ?? 0} {(financeDash?.sales_count ?? 0) === 1 ? 'bill' : 'bills'}
                  </span>
                )}
              </div>
            </div>
          </div>
          <Sparkline points={salesSparkPoints} stroke="#2563EB" fillFrom="#2563EB" />
        </div>

        <div className="overflow-hidden rounded-[14px] border border-[#E6ECF5] bg-white pt-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          <div className="flex items-center gap-3.5 px-4 pb-2">
            <div className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[11px] bg-[#ECFDF5] text-[#16A34A]">
              <Users className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[12.5px] font-medium text-[#64748B]">Total Customers</p>
              <div className="flex items-baseline gap-2">
                <p className="text-[21px] font-bold tabular-nums tracking-tight text-[#0F172A]">
                  {customers.length}
                </p>
                <span className="text-[11.5px] font-semibold text-[#16A34A]">Active</span>
              </div>
            </div>
          </div>
          <Sparkline points={collectionsSparkPoints} stroke="#16A34A" fillFrom="#16A34A" />
        </div>

        <div className="overflow-hidden rounded-[14px] border border-[#E6ECF5] bg-white pt-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          <div className="flex items-center gap-3.5 px-4 pb-2">
            <div className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[11px] bg-[#F3E8FF] text-[#7C3AED]">
              <Package className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[12.5px] font-medium text-[#64748B]">Total Products</p>
              <div className="flex items-baseline gap-2">
                <p className="text-[21px] font-bold tabular-nums tracking-tight text-[#0F172A]">
                  {products.length}
                </p>
                <span className="text-[11.5px] font-semibold text-[#7C3AED]">Catalog</span>
              </div>
            </div>
          </div>
          <Sparkline points={productSparkPoints} stroke="#7C3AED" fillFrom="#7C3AED" />
        </div>

        <div className="overflow-hidden rounded-[14px] border border-[#E6ECF5] bg-white pt-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          <div className="flex items-center gap-3.5 px-4 pb-2">
            <div className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[11px] bg-[#FEF3C7] text-[#D97706]">
              <Coins className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[12.5px] font-medium text-[#64748B]">Outstanding</p>
              <p className="text-[21px] font-bold tabular-nums tracking-tight text-[#0F172A]">
                {canViewFinance
                  ? compactMoney(financeDash?.outstanding_receivables)
                  : compactMoney(recentBills.reduce((s, b) => s + Number(b.balance_amount || 0), 0))}
              </p>
            </div>
          </div>
          <Sparkline
            points={[0, Number(financeDash?.outstanding_receivables || 0)]}
            stroke="#D97706"
            fillFrom="#D97706"
          />
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 items-start">
        {/* Left Primary Column */}
        <div className="space-y-5 xl:col-span-8">
          {/* Create New Invoice Card */}
          <section className="rounded-[14px] border border-[#E6ECF5] bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-[17px] font-bold tracking-tight text-[#0F172A]">Create New Invoice</h2>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[11.5px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setDocType('gst_tax_invoice')}
                    className={`rounded-[7px] px-2.5 py-1 transition ${
                      docType === 'gst_tax_invoice' ? 'bg-[#155EEF] text-white shadow-xs' : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    GST Invoice
                  </button>
                  <button
                    type="button"
                    onClick={() => setDocType('non_gst_bill')}
                    className={`rounded-[7px] px-2.5 py-1 transition ${
                      docType === 'non_gst_bill' ? 'bg-[#0F172A] text-white shadow-xs' : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    Non-GST
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowAdvancedMeta((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-[9px] border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#475569] hover:bg-[#F8FAFC]"
                >
                  <span>{billNumber || 'INV-AUTO'}</span>
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {isGst && !organization?.gstin && (
              <div className="mt-3 flex items-center justify-between gap-3 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span>Organization GSTIN is not configured yet. Configure it in Organization Details.</span>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/settings/organization/details')}
                  className="shrink-0 font-semibold underline"
                >
                  Configure
                </button>
              </div>
            )}

            {showAdvancedMeta && (
              <div className="mt-3 grid grid-cols-1 gap-3 rounded-[12px] border border-[#E6ECF5] bg-[#F8FAFC] p-3.5 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[11.5px] font-semibold text-[#475569]">Invoice #</label>
                  <input
                    type="text"
                    value={billNumber}
                    onChange={(e) => setBillNumber(e.target.value)}
                    className="h-[36px] rounded-[9px] border border-[#E2E8F0] bg-white px-2.5 text-[12.5px] font-semibold"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11.5px] font-semibold text-[#475569]">Bill Date</label>
                  <input
                    type="date"
                    value={billDate}
                    onChange={(e) => setBillDate(e.target.value)}
                    className="h-[36px] rounded-[9px] border border-[#E2E8F0] bg-white px-2.5 text-[12.5px]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11.5px] font-semibold text-[#475569]">Due Date</label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="h-[36px] rounded-[9px] border border-[#E2E8F0] bg-white px-2.5 text-[12.5px]"
                  />
                </div>
                {isGst && (
                  <div>
                    <label className="mb-1 block text-[11.5px] font-semibold text-[#475569]">Supply Type</label>
                    <select
                      value={supplyType}
                      onChange={(e) => setSupplyType(e.target.value as SupplyType)}
                      className="h-[36px] rounded-[9px] border border-[#E2E8F0] bg-white px-2.5 text-[12.5px]"
                    >
                      <option value="intra_state">Intrastate (CGST + SGST)</option>
                      <option value="inter_state">Interstate (IGST)</option>
                    </select>
                  </div>
                )}
                <div>
                  <label className="mb-1 block text-[11.5px] font-semibold text-[#475569]">Payment Mode</label>
                  <select
                    value={paymentMode}
                    onChange={(e) => setPaymentMode(e.target.value)}
                    className="h-[36px] rounded-[9px] border border-[#E2E8F0] bg-white px-2.5 text-[12.5px]"
                  >
                    <option value="Cash">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Card">Card</option>
                    <option value="Cheque">Cheque</option>
                    <option value="Credit">Credit (Pay Later)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11.5px] font-semibold text-[#475569]">Amount Paid Now (₹)</label>
                  <div className="flex gap-1">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={initialPaidAmount}
                      onChange={(e) => setInitialPaidAmount(e.target.value)}
                      placeholder="0.00"
                      className="h-[36px] rounded-[9px] border border-[#E2E8F0] bg-white px-2.5 text-[12.5px]"
                    />
                    <button
                      type="button"
                      onClick={() => setInitialPaidAmount(String(totals.total))}
                      className="rounded-[9px] border border-[#E2E8F0] bg-white px-2 text-[11px] font-semibold text-[#155EEF]"
                    >
                      Full
                    </button>
                  </div>
                </div>
                <div>
                  <label htmlFor="billing-ref-no" className="mb-1 block text-[11.5px] font-semibold text-[#475569]">Reference #</label>
                  <input
                    id="billing-ref-no"
                    name="referenceNo"
                    type="text"
                    value={referenceNo}
                    onChange={(e) => setReferenceNo(e.target.value)}
                    placeholder="Optional UTR / PO #"
                    className="h-[36px] rounded-[9px] border border-[#E2E8F0] bg-white px-2.5 text-[12.5px]"
                  />
                </div>
                <div>
                  <label htmlFor="billing-notes" className="mb-1 block text-[11.5px] font-semibold text-[#475569]">Notes</label>
                  <input
                    id="billing-notes"
                    name="notes"
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Invoice remarks"
                    className="h-[36px] rounded-[9px] border border-[#E2E8F0] bg-white px-2.5 text-[12.5px]"
                  />
                </div>
                <BillDispatchFields value={dispatch} onChange={updateDispatch} />
              </div>
            )}

            {/* Side-by-Side Customer * & Product * */}
            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
              {/* Customer * */}
              <div className="relative">
                <label htmlFor="billing-customer-search" className="mb-1.5 block text-[12.5px] font-semibold text-[#334155]">
                  Customer <span className="text-[#EF4444]">*</span>
                </label>
                <div className="flex items-center gap-2">
                  <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                    <input
                      id="billing-customer-search"
                      name="customerSearch"
                      type="text"
                      value={customerSearch}
                      onFocus={() => setCustomerDropdownOpen(true)}
                      onBlur={() => window.setTimeout(() => setCustomerDropdownOpen(false), 180)}
                      onChange={(e) => {
                        setCustomerSearch(e.target.value);
                        setCustomerDropdownOpen(true);
                        if (selectedCustomer && e.target.value !== selectedCustomer.name) {
                          setSelectedCustomer(null);
                        }
                      }}
                      placeholder="Search or select customer..."
                      className="h-[38px] w-full rounded-[10px] border border-[#E2E8F0] bg-white pl-9 pr-3 text-[13px] text-[#0F172A] placeholder:text-[#94A3B8]"
                    />
                    {customerDropdownOpen && (
                      <div className="absolute left-0 right-0 top-full mt-1.5 z-30 max-h-56 overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-1 shadow-xl">
                        {filteredCustomers.length === 0 ? (
                          <div className="p-3 text-center text-xs text-[#64748B]">
                            No customers matched. Click <strong>+ Add Customer</strong>.
                          </div>
                        ) : (
                          filteredCustomers.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onMouseDown={() => selectCustomer(c)}
                              className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs hover:bg-[#EFF6FF]"
                            >
                              <div>
                                <p className="font-semibold text-[#0F172A]">{c.name}</p>
                                <p className="text-[11px] text-[#64748B]">
                                  {c.phone} {c.gst_number ? `· ${c.gst_number}` : ''}
                                </p>
                              </div>
                              {c.state && <span className="text-[10.5px] font-medium text-[#64748B]">{c.state}</span>}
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
                      className="inline-flex h-[38px] shrink-0 items-center gap-1 rounded-[10px] border border-[#BFDBFE] bg-[#EFF6FF] px-3 text-[12.5px] font-semibold text-[#155EEF] hover:bg-[#DBEAFE] transition whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Customer
                    </button>
                  )}
                </div>

                {selectedCustomer && (
                  <div className="mt-1.5 flex items-center justify-between rounded-lg border border-[#DBEAFE] bg-[#F8FAFF] px-2.5 py-1.5 text-[11.5px]">
                    <span className="truncate font-medium text-[#1E293B]">
                      <strong>{selectedCustomer.name}</strong> · {selectedCustomer.phone}
                      {selectedCustomer.gst_number ? ` · GSTIN ${selectedCustomer.gst_number}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCustomer(null);
                        setCustomerSearch('');
                      }}
                      className="ml-2 text-[#64748B] hover:text-[#EF4444]"
                      title="Clear customer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* Product * */}
              <div className="relative">
                <label htmlFor="billing-product-search" className="mb-1.5 block text-[12.5px] font-semibold text-[#334155]">
                  Product <span className="text-[#EF4444]">*</span>
                </label>
                <div className="flex items-center gap-2">
                  <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                    <input
                      id="billing-product-search"
                      name="productSearch"
                      type="text"
                      value={productSearch}
                      onFocus={() => setProductDropdownOpen(true)}
                      onBlur={() => window.setTimeout(() => setProductDropdownOpen(false), 180)}
                      onChange={(e) => {
                        setProductSearch(e.target.value);
                        setProductDropdownOpen(true);
                      }}
                      placeholder="Search or select product..."
                      className="h-[38px] w-full rounded-[10px] border border-[#E2E8F0] bg-white pl-9 pr-3 text-[13px] text-[#0F172A] placeholder:text-[#94A3B8]"
                    />
                    {productDropdownOpen && (
                      <div className="absolute left-0 right-0 top-full mt-1.5 z-30 max-h-60 overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-1 shadow-xl">
                        {filteredProducts.length === 0 ? (
                          <div className="p-3 text-center text-xs text-[#64748B]">
                            No products matched. Click <strong>+ Add Product</strong>.
                          </div>
                        ) : (
                          filteredProducts.map((p) => {
                            const outOfStock = p.item_type !== 'service' && Number(p.current_stock) <= 0;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onMouseDown={() => addProductToBill(p)}
                            className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs hover:bg-[#EFF6FF]"
                          >
                            <div className="min-w-0 pr-2">
                              <p className="truncate font-semibold text-[#0F172A]">{p.name}</p>
                              <p className="text-[11px] text-[#64748B]">
                                {p.sku || 'No SKU'} · GST {Number(p.tax_rate || 0)}%
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="font-bold text-[#155EEF]">{money(p.selling_price)}</p>
                              <p className={`text-[10.5px] font-semibold ${outOfStock ? 'text-[#EF4444]' : 'text-[#16A34A]'}`}>
                                {p.item_type === 'service' ? 'Service' : `Stock: ${p.current_stock} ${p.unit}`}
                              </p>
                            </div>
                          </button>
                        );
                      })
                    )}
                      </div>
                    )}
                  </div>
                  {canManageProduct && (
                    <button
                      type="button"
                      onClick={() => setProductModalOpen(true)}
                      className="inline-flex h-[38px] shrink-0 items-center gap-1 rounded-[10px] border border-[#BFDBFE] bg-[#EFF6FF] px-3 text-[12.5px] font-semibold text-[#155EEF] hover:bg-[#DBEAFE] transition whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Product
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Product Line-Item Table */}
            <div className="mt-4 overflow-hidden rounded-[12px] border border-[#E6ECF5]">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[660px] border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="bg-[#F8FAFC] text-[12px] font-semibold text-[#475569]">
                      <th className="px-4 py-2.5">Product</th>
                      <th className="px-2 py-2.5 w-20 text-center">Qty</th>
                      <th className="px-2 py-2.5 w-28 text-right">Unit Price (₹)</th>
                      <th className="px-2 py-2.5 w-24 text-left">Discount</th>
                      <th className="px-2 py-2.5 w-28 text-left">Tax</th>
                      <th className="px-3 py-2.5 w-28 text-right">Amount (₹)</th>
                      <th className="px-2 py-2.5 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF2F6]">
                    {lines.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-6 text-center text-[13px] text-[#64748B]">
                          Search and select a product above, or click <strong>+ Add More Items</strong> to add a row.
                        </td>
                      </tr>
                    ) : (
                      lines.map((line) => {
                        const gross = r2(Math.max(0, line.quantity) * Math.max(0, line.rate));
                        const disc = canApplyDiscount
                          ? line.discount_percent > 0
                            ? r2((gross * Math.min(100, line.discount_percent)) / 100)
                            : r2(Math.min(gross, line.discount_amount))
                          : 0;
                        const net = r2(Math.max(0, gross - disc));
                        return (
                          <tr key={line.key} className="bg-white">
                            <td className="px-4 py-2.5">
                              <div className="flex items-center gap-2.5">
                                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#155EEF]">
                                  <Package className="h-4 w-4" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  {line.product_id ? (
                                    <p className="truncate font-semibold text-[#0F172A]">{line.description}</p>
                                  ) : (
                                    <input
                                      type="text"
                                      value={line.description}
                                      onChange={(e) => updateLine(line.key, { description: e.target.value })}
                                      placeholder="Item description"
                                      className="h-[34px] rounded-[8px] border border-[#E2E8F0] px-2.5 text-[13px] font-medium"
                                    />
                                  )}
                                  {line.available_stock !== null && (
                                    <p
                                      className={`text-[10.5px] font-medium ${
                                        line.quantity > line.available_stock ? 'text-[#EF4444]' : 'text-[#64748B]'
                                      }`}
                                    >
                                      Stock: {line.available_stock} {line.unit}
                                    </p>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="px-2 py-2.5">
                              <input
                                type="number"
                                min="0.001"
                                step="0.01"
                                value={line.quantity}
                                onChange={(e) => updateLine(line.key, { quantity: Number(e.target.value) })}
                                className="h-[34px] w-16 rounded-[8px] border border-[#E2E8F0] px-2 text-center text-[13px] tabular-nums"
                              />
                            </td>
                            <td className="px-2 py-2.5">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                disabled={line.product_id !== null && !canOverridePrice}
                                value={line.rate}
                                onChange={(e) => updateLine(line.key, { rate: Number(e.target.value) })}
                                className="h-[34px] w-24 rounded-[8px] border border-[#E2E8F0] px-2 text-right text-[13px] tabular-nums disabled:bg-[#F8FAFC]"
                              />
                            </td>
                            <td className="px-2 py-2.5">
                              <select
                                disabled={!canApplyDiscount}
                                value={line.discount_percent}
                                onChange={(e) => updateLine(line.key, { discount_percent: Number(e.target.value) })}
                                className="h-[34px] w-20 rounded-[8px] border border-[#E2E8F0] bg-white px-2 text-[12.5px] disabled:bg-[#F8FAFC]"
                              >
                                {[0, 2, 5, 10, 15, 20, 25].map((d) => (
                                  <option key={d} value={d}>
                                    {d}%
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-2 py-2.5">
                              {isGst ? (
                                <select
                                  value={line.tax_rate}
                                  onChange={(e) => updateLine(line.key, { tax_rate: Number(e.target.value) })}
                                  className="h-[34px] w-24 rounded-[8px] border border-[#E2E8F0] bg-white px-2 text-[12.5px]"
                                >
                                  {Array.from(new Set([0, 0.25, 3, 5, 12, 18, 28, line.tax_rate]))
                                    .sort((a, b) => a - b)
                                    .map((r) => (
                                      <option key={r} value={r}>
                                        {r}% GST
                                      </option>
                                    ))}
                                </select>
                              ) : (
                                <span className="inline-block rounded-md bg-[#F1F5F9] px-2 py-1 text-[11.5px] font-medium text-[#475569]">
                                  Non-GST
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-[#0F172A]">
                              {net.toFixed(2)}
                            </td>
                            <td className="px-2 py-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => removeLine(line.key)}
                                className="rounded-lg p-1.5 text-[#EF4444] hover:bg-rose-50"
                                title="Remove line"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="mt-3">
              <button
                type="button"
                onClick={addManualLine}
                className="inline-flex h-[36px] items-center gap-1.5 rounded-[10px] border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 text-[12.5px] font-semibold text-[#155EEF] hover:bg-[#DBEAFE] transition"
              >
                <Plus className="h-3.5 w-3.5" /> Add More Items
              </button>
            </div>

            {/* Discount + Totals + Print/Create Footer */}
            <div className="mt-5 flex flex-col justify-between gap-6 border-t border-[#EEF2F6] pt-4 sm:flex-row sm:items-stretch">
              {/* Left side: Apply Discount + Print Options */}
              <div className="flex flex-col justify-between gap-4">
                <div className="flex flex-wrap items-center gap-2.5">
                  <Tag className="h-4 w-4 text-[#155EEF]" />
                  <label htmlFor="billing-discount-input" className="text-[13px] font-semibold text-[#334155]">Apply Discount</label>
                  <input
                    id="billing-discount-input"
                    name="discountInput"
                    ref={discountInputRef}
                    type="text"
                    disabled={!canApplyDiscount}
                    value={discountInput}
                    onChange={(e) => setDiscountInput(e.target.value)}
                    placeholder="Enter amount or %"
                    className="h-[36px] w-40 rounded-[9px] border border-[#E2E8F0] bg-white px-3 text-[12.5px] placeholder:text-[#94A3B8] disabled:bg-[#F8FAFC]"
                  />
                  <button
                    type="button"
                    disabled={!canApplyDiscount}
                    onClick={handleApplyDiscount}
                    className="h-[36px] rounded-[9px] bg-[#155EEF] px-4 text-[13px] font-semibold text-white hover:bg-[#1D4ED8] transition disabled:opacity-50"
                  >
                    Apply
                  </button>
                </div>

                <div ref={printMenuRef} className="relative inline-block self-start">
                  <button
                    type="button"
                    onClick={() => setPrintMenuOpen((v) => !v)}
                    className="inline-flex h-[40px] items-center gap-2 rounded-[10px] border border-[#E2E8F0] bg-white px-4 text-[13px] font-semibold text-[#1E293B] hover:bg-[#F8FAFC] transition"
                  >
                    <Printer className="h-4 w-4 text-[#475569]" />
                    Print Options
                    <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" />
                  </button>

                  {printMenuOpen && (
                    <div className="absolute bottom-11 left-0 z-30 w-64 rounded-xl border border-[#E2E8F0] bg-white p-1.5 shadow-xl">
                      {canPrint && (
                        <button
                          type="button"
                          onClick={() => {
                            setPrintMenuOpen(false);
                            handleSave(true, 'gst_tax_invoice');
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[12.5px] font-medium text-[#0F172A] hover:bg-[#EFF6FF]"
                        >
                          <Printer className="h-3.5 w-3.5 text-[#155EEF]" />
                          Save & Print GST Tax Invoice
                        </button>
                      )}
                      {canPrint && (
                        <button
                          type="button"
                          onClick={() => {
                            setPrintMenuOpen(false);
                            handleSave(true, 'non_gst_bill');
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[12.5px] font-medium text-[#0F172A] hover:bg-[#EFF6FF]"
                        >
                          <FileText className="h-3.5 w-3.5 text-[#475569]" />
                          Save & Print Non-GST Receipt
                        </button>
                      )}
                      <label className="flex items-center justify-between rounded-lg px-3 py-2 text-[12px] text-[#475569] hover:bg-[#F8FAFC] cursor-pointer">
                        <span>Auto Round-Off</span>
                        <input
                          type="checkbox"
                          checked={autoRound}
                          onChange={(e) => setAutoRound(e.target.checked)}
                        />
                      </label>
                    </div>
                  )}
                </div>
              </div>

              {/* Right side: Totals + Create Invoice */}
              <div className="w-full space-y-2 sm:w-[270px]">
                <div className="flex justify-between text-[13px] text-[#475569]">
                  <span>Subtotal</span>
                  <span className="font-semibold tabular-nums text-[#0F172A]">{money(totals.subtotal)}</span>
                </div>
                {totals.invoiceDiscount > 0 && (
                  <div className="flex justify-between text-[13px] text-[#16A34A]">
                    <span>Discount</span>
                    <span className="font-semibold tabular-nums">-{money(totals.invoiceDiscount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-[13px] text-[#475569]">
                  <span>{isGst ? (supplyType === 'inter_state' ? 'IGST' : 'GST (CGST + SGST)') : 'Non-GST Tax'}</span>
                  <span className="font-semibold tabular-nums text-[#0F172A]">{money(totals.taxTotal)}</span>
                </div>
                <div className="flex items-center justify-between rounded-[10px] bg-[#F1F5F9] px-3.5 py-2.5 text-[15px] font-bold text-[#0F172A]">
                  <span>Total</span>
                  <span className="tabular-nums">{money(totals.total)}</span>
                </div>

                {canCreateBill && (
                  <div className="flex justify-end pt-2">
                    <button
                      type="button"
                      disabled={saveBillMutation.isPending}
                      onClick={() => handleSave(false)}
                      className="inline-flex h-[40px] items-center justify-center gap-2 rounded-[10px] bg-[#155EEF] px-5 text-[13.5px] font-semibold text-white shadow-[0_2px_8px_rgba(21,94,239,0.28)] hover:bg-[#1D4ED8] transition disabled:opacity-50"
                    >
                      <Check className="h-4 w-4" />
                      {saveBillMutation.isPending ? 'Creating...' : 'Create Invoice'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Bottom Complete Business Management Strip */}
          <div className="relative flex flex-wrap items-center justify-between gap-4 overflow-hidden rounded-[14px] border border-[#DCE8FC] bg-gradient-to-r from-[#EAF2FF] via-[#EFF5FF] to-[#E6F0FF] px-5 py-4">
            <div className="flex items-center gap-3.5 z-10">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[11px] bg-white text-[#155EEF] shadow-xs">
                <BarChart2 className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-[14.5px] font-bold text-[#0F172A]">Complete Business Management</h3>
                <p className="text-[12.5px] text-[#475569]">Billing, Inventory, Finance and more – all in one place.</p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigate('/inventory')}
              className="z-10 inline-flex h-[38px] items-center gap-1.5 rounded-[10px] bg-[#155EEF] px-4 text-[13px] font-semibold text-white shadow-xs hover:bg-[#1D4ED8] transition"
            >
              Explore Features <ArrowRight className="h-3.5 w-3.5" />
            </button>

            <svg
              viewBox="0 0 120 70"
              className="pointer-events-none absolute right-2 bottom-0 h-16 w-28 opacity-20"
              aria-hidden="true"
            >
              <rect x="10" y="45" width="12" height="25" rx="2" fill="#2563EB" />
              <rect x="28" y="34" width="12" height="36" rx="2" fill="#2563EB" />
              <rect x="46" y="25" width="12" height="45" rx="2" fill="#2563EB" />
              <rect x="64" y="16" width="12" height="54" rx="2" fill="#2563EB" />
              <rect x="82" y="8" width="12" height="62" rx="2" fill="#1D4ED8" />
            </svg>
          </div>
        </div>

        {/* Right Utility Rail */}
        <div className="space-y-5 xl:col-span-4">
          {/* Quick Actions Card */}
          <section className="rounded-[14px] border border-[#E6ECF5] bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <h3 className="mb-3.5 flex items-center gap-2 text-[15.5px] font-bold text-[#0F172A]">
              <Zap className="h-4 w-4 fill-[#F59E0B] text-[#F59E0B]" />
              Quick Actions
            </h3>
            <div className="space-y-2.5">
              {canManageCustomer && (
                <button
                  type="button"
                  onClick={() => setCustomerModalOpen(true)}
                  className="flex h-[42px] w-full items-center justify-center gap-2 rounded-[10px] border border-[#E6ECF5] bg-white px-4 text-[13px] font-semibold text-[#1E293B] hover:border-[#BFDBFE] hover:bg-[#F8FAFF] transition"
                >
                  <UserPlus className="h-4 w-4 text-[#155EEF]" />
                  Add New Customer
                </button>
              )}
              {canManageProduct && (
                <button
                  type="button"
                  onClick={() => setProductModalOpen(true)}
                  className="flex h-[42px] w-full items-center justify-center gap-2 rounded-[10px] border border-[#E6ECF5] bg-white px-4 text-[13px] font-semibold text-[#1E293B] hover:border-[#BFDBFE] hover:bg-[#F8FAFF] transition"
                >
                  <PackagePlus className="h-4 w-4 text-[#155EEF]" />
                  Add New Product
                </button>
              )}
              <button
                type="button"
                onClick={() => discountInputRef.current?.focus()}
                className="flex h-[42px] w-full items-center justify-center gap-2 rounded-[10px] border border-[#E6ECF5] bg-white px-4 text-[13px] font-semibold text-[#1E293B] hover:border-[#BFDBFE] hover:bg-[#F8FAFF] transition"
              >
                <Percent className="h-4 w-4 text-[#155EEF]" />
                Apply Discount
              </button>
            </div>
          </section>

          {/* GST Ready Banner Card */}
          <section className="flex items-start gap-3.5 rounded-[14px] border border-[#CBEFD9] bg-[#EBF9F1] p-4">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#16A34A] text-white">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <div>
              <p className="text-[14px] font-bold text-[#0F172A]">GST Ready</p>
              <p className="mt-0.5 text-[12.5px] leading-snug text-[#166534]">
                Generate GST or Non-GST invoices as per requirement
              </p>
            </div>
          </section>

          {/* Recent Bills Card */}
          <section className="rounded-[14px] border border-[#E6ECF5] bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="mb-3.5 flex items-center justify-between">
              <h3 className="text-[15.5px] font-bold text-[#0F172A]">Recent Bills</h3>
              <button
                type="button"
                onClick={() => navigate('/billing/all-bills')}
                className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#155EEF] hover:underline"
              >
                View All <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {recentBills.length === 0 ? (
              <p className="py-6 text-center text-[12.5px] text-[#64748B]">No invoices created yet.</p>
            ) : (
              <div className="divide-y divide-[#EEF2F6]">
                {recentBills.slice(0, 3).map((rb) => {
                  const statusColor =
                    rb.status === 'paid'
                      ? 'bg-[#DCFCE7] text-[#15803D]'
                      : rb.status === 'cancelled'
                        ? 'bg-slate-100 text-slate-600'
                        : 'bg-[#FEF3C7] text-[#B45309]';
                  const statusLabel = rb.status.charAt(0).toUpperCase() + rb.status.slice(1);
                  return (
                    <button
                      key={rb.id}
                      type="button"
                      onClick={() => setSavedBill(rb)}
                      className="flex w-full items-center justify-between py-2.5 text-left hover:bg-[#F8FAFC] rounded-lg px-1 transition"
                    >
                      <div className="min-w-0 pr-2">
                        <p className="text-[13px] font-bold text-[#0F172A]">{rb.bill_number}</p>
                        <p className="truncate text-[11px] text-[#64748B]">{rb.client_name}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-[13px] font-bold tabular-nums text-[#0F172A]">{money(rb.total_amount)}</p>
                        <span className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${statusColor}`}>
                          {formatDate(rb.bill_date)} · {statusLabel}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Inline New Customer Modal */}
      {customerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#0F172A]">Add New Customer</h3>
              <button type="button" onClick={() => setCustomerModalOpen(false)} className="text-[#64748B]">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#0F172A]">Customer Name *</label>
                <input
                  type="text"
                  value={newCustomerForm.name}
                  onChange={(e) => setNewCustomerForm({ ...newCustomerForm, name: e.target.value })}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#0F172A]">Phone *</label>
                <input
                  type="text"
                  value={newCustomerForm.phone}
                  onChange={(e) => setNewCustomerForm({ ...newCustomerForm, phone: e.target.value })}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#0F172A]">Business / Trade Name</label>
                <input
                  type="text"
                  value={newCustomerForm.company_name}
                  onChange={(e) => setNewCustomerForm({ ...newCustomerForm, company_name: e.target.value })}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#0F172A]">GSTIN</label>
                <input
                  type="text"
                  value={newCustomerForm.gst_number}
                  onChange={(e) => setNewCustomerForm({ ...newCustomerForm, gst_number: e.target.value.toUpperCase() })}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm uppercase"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-[#0F172A]">Billing Address</label>
                <input
                  type="text"
                  value={newCustomerForm.address_line1}
                  onChange={(e) => setNewCustomerForm({ ...newCustomerForm, address_line1: e.target.value })}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#0F172A]">City</label>
                <input
                  type="text"
                  value={newCustomerForm.city}
                  onChange={(e) => setNewCustomerForm({ ...newCustomerForm, city: e.target.value })}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#0F172A]">State</label>
                <input
                  type="text"
                  value={newCustomerForm.state}
                  onChange={(e) => setNewCustomerForm({ ...newCustomerForm, state: e.target.value })}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCustomerModalOpen(false)}
                className="rounded-xl border border-[#E2E8F0] px-4 py-2 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={createCustomerMutation.isPending || !newCustomerForm.name.trim() || !newCustomerForm.phone.trim()}
                onClick={() => createCustomerMutation.mutate()}
                className="rounded-xl bg-[#155EEF] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {createCustomerMutation.isPending ? 'Saving...' : 'Create & Select'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inline New Product Modal */}
      {productModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#0F172A]">Add New Product to Bill</h3>
              <button type="button" onClick={() => setProductModalOpen(false)} className="text-[#64748B]">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-[#0F172A]">Product Name *</label>
                <input
                  type="text"
                  value={newProductForm.name}
                  onChange={(e) => setNewProductForm({ ...newProductForm, name: e.target.value })}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#0F172A]">SKU / Code</label>
                <input
                  type="text"
                  value={newProductForm.sku}
                  onChange={(e) => setNewProductForm({ ...newProductForm, sku: e.target.value })}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#0F172A]">HSN / SAC</label>
                <input
                  type="text"
                  value={newProductForm.hsn_code}
                  onChange={(e) => setNewProductForm({ ...newProductForm, hsn_code: e.target.value })}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#0F172A]">Selling Price (₹) *</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={newProductForm.selling_price}
                  onChange={(e) => setNewProductForm({ ...newProductForm, selling_price: e.target.value })}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#0F172A]">Purchase Cost (₹)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={newProductForm.purchase_price}
                  onChange={(e) => setNewProductForm({ ...newProductForm, purchase_price: e.target.value })}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#0F172A]">GST Rate %</label>
                <select
                  value={newProductForm.tax_rate}
                  onChange={(e) => setNewProductForm({ ...newProductForm, tax_rate: e.target.value })}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                >
                  {[0, 5, 12, 18, 28].map((r) => (
                    <option key={r} value={String(r)}>
                      {r}%
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#0F172A]">Unit</label>
                <input
                  type="text"
                  value={newProductForm.unit}
                  onChange={(e) => setNewProductForm({ ...newProductForm, unit: e.target.value })}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#0F172A]">Opening Stock</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={newProductForm.opening_stock}
                  onChange={(e) => setNewProductForm({ ...newProductForm, opening_stock: e.target.value })}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#0F172A]">Reorder Level</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={newProductForm.reorder_level}
                  onChange={(e) => setNewProductForm({ ...newProductForm, reorder_level: e.target.value })}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="rounded-xl border border-[#E2E8F0] px-4 py-2 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={createProductMutation.isPending || !newProductForm.name.trim()}
                onClick={() => createProductMutation.mutate()}
                className="rounded-xl bg-[#155EEF] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {createProductMutation.isPending ? 'Adding...' : 'Create & Add to Bill'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Saved / Recent Invoice Print & PDF Preview Modal */}
      {savedBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] px-5 py-3">
              <div>
                <p className="text-xs font-bold uppercase text-[#16A34A]">Invoice Ready</p>
                <h3 className="text-lg font-bold text-[#0F172A]">{savedBill.bill_number}</h3>
              </div>
              <div className="flex items-center gap-2">
                {canPrint && (
                  <>
                    <button
                      type="button"
                      onClick={() => printRef.current && printInvoiceElement(printRef.current, savedBill.bill_number)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#155EEF] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#1D4ED8]"
                    >
                      <Printer className="h-3.5 w-3.5" /> Print
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        printRef.current && void downloadInvoicePdf(printRef.current, `${savedBill.bill_number}.pdf`)
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-[#F8FAFC]"
                    >
                      <Download className="h-3.5 w-3.5" /> Download PDF
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setSavedBill(null)}
                  className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#F1F5F9]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="overflow-y-auto bg-slate-50 p-5">
              <InvoicePDF ref={printRef} bill={savedBill} organization={organization} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
