import type { Bill, BillItem, OrganizationSettings } from '../../types/api';
import { SNB_NAME } from '../../brand/SnbLogo';
import { bankAccounts } from '../../utils/bankAccounts';
import { findGstState } from '../../utils/gstStates';
import { termLines } from '../../utils/termLines';
import { splitTransport } from '../../utils/transport';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function money(val: number | undefined | null) {
  return Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Accounting style: negative values in brackets, e.g. (125.00). */
export function signedMoney(val: number) {
  const v = r2(val);
  return v < 0 ? `(${money(-v)})` : money(v);
}

/** Rounds halves away from zero as the server does: 1.005 is 1.01, though the computer holds it as 1.00499… */
export function r2(v: number) {
  const cents = Math.abs(v) * 100;
  return (Math.sign(v) * Math.round(Number(cents.toPrecision(15)))) / 100;
}

/** 22-Dec-2026 */
export function invoiceDate(value?: string | null) {
  if (!value) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return value;
  return `${m[3]}-${MONTHS[Number(m[2]) - 1] ?? m[2]}-${m[1]}`;
}

/** Up to three decimals, without the drift of adding decimals: 0.1 + 0.2 prints 0.3. */
export function quantity(val: number | undefined | null) {
  return Number(val || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });
}

/** Three decimals, because half of a 0.25% GST rate is 0.125%. */
export function pct(rate: number | undefined | null) {
  const r = Number(rate || 0);
  return `${Math.round(r * 1000) / 1000}%`;
}

function daysBetween(from?: string | null, to?: string | null) {
  if (!from || !to) return null;
  const a = Date.parse(`${from.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${to.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

/** GST state code from the state name, falling back to the first two digits of a GSTIN. */
function stateCode(state?: string | null, gstin?: string | null) {
  const found = findGstState(state);
  if (found) return found.code;
  const fromGstin = gstin?.trim().slice(0, 2);
  return fromGstin && /^\d{2}$/.test(fromGstin) ? fromGstin : '';
}

export interface Party {
  name: string;
  address?: string | null;
  cityLine?: string;
  gstin?: string | null;
  stateCode?: string;
  contact?: string;
}

export interface HsnRow {
  hsn: string;
  taxable: number;
  cgstRate: number;
  cgst: number;
  sgstRate: number;
  sgst: number;
  igstRate: number;
  igst: number;
}

/** Groups the lines by HSN/SAC code and GST rate for the tax summary table. */
function hsnSummary(items: BillItem[]): HsnRow[] {
  const map = new Map<string, HsnRow>();
  for (const it of items) {
    const hsn = (it.hsn_code || '').trim() || '—';
    const key = `${hsn}|${Number(it.tax_rate || 0)}`;
    const row: HsnRow = map.get(key) ?? {
      hsn,
      taxable: 0,
      cgstRate: Number(it.cgst_rate || 0),
      cgst: 0,
      sgstRate: Number(it.sgst_rate || 0),
      sgst: 0,
      igstRate: Number(it.igst_rate || 0),
      igst: 0,
    };
    row.taxable += Number(it.amount || 0);
    row.cgst += Number(it.cgst_amount || 0);
    row.sgst += Number(it.sgst_amount || 0);
    row.igst += Number(it.igst_amount || 0);
    map.set(key, row);
  }
  return [...map.values()];
}

export interface DetailCell {
  label: string;
  value: string;
}

/** Everything the invoice layouts print, worked out once from the bill. Amounts come from the bill as saved. */
export function buildInvoiceModel(bill: Bill, organization?: OrganizationSettings | null) {
  const org = organization;
  const orgName = org?.company_name || SNB_NAME;
  const orgUpper = orgName.toUpperCase();
  const logo = org?.logo_image;
  const signature = bill.signature_image || org?.signature_image;

  const isGst = Boolean(bill.is_gst && bill.doc_type !== 'non_gst_bill');
  const isCredit = bill.doc_type === 'credit_note';
  const isQuote = bill.doc_type === 'quotation';
  const docHeading = isQuote ? 'Quotation' : isCredit ? 'Credit Note' : isGst ? 'Tax Invoice' : 'Bill of Supply';
  const docWord = isQuote ? 'Quotation' : isCredit ? 'Credit Note' : 'Invoice';

  /* ---------- Supplier ---------- */
  const orgAddress = [
    [org?.address_line1, org?.address_line2].filter(Boolean).join(', '),
    org?.city,
    [org?.state, org?.pincode].filter(Boolean).join(' – '),
  ]
    .filter(Boolean)
    .join(', ');

  /* ---------- Parties ---------- */
  const buyerState = bill.billing_state || bill.place_of_supply || '';
  const billTo: Party = {
    name: bill.company_name || bill.client_name,
    address: bill.billing_address,
    cityLine: [bill.billing_city, [buyerState, bill.billing_pincode].filter(Boolean).join(' – ')].filter(Boolean).join(', '),
    gstin: bill.party_gstin,
    stateCode: stateCode(buyerState, bill.party_gstin),
    contact: [bill.company_name && bill.company_name !== bill.client_name ? bill.client_name : '', bill.billing_phone]
      .filter(Boolean)
      .join(', '),
  };
  const hasShipTo = Boolean(bill.shipping_name || bill.shipping_address || bill.shipping_city);
  const shipTo: Party = hasShipTo
    ? {
        name: bill.shipping_name || billTo.name,
        address: bill.shipping_address,
        cityLine: [bill.shipping_city, [bill.shipping_state, bill.shipping_pincode].filter(Boolean).join(' – ')]
          .filter(Boolean)
          .join(', '),
        gstin: bill.shipping_gstin,
        stateCode: stateCode(bill.shipping_state, bill.shipping_gstin),
        contact: bill.shipping_phone || '',
      }
    : billTo;

  /* ---------- Header details ---------- */
  const pos = bill.place_of_supply || org?.state || '';
  const posCode = stateCode(pos);
  const termDays = daysBetween(bill.bill_date, bill.due_date);
  const paymentTerms = termDays === null ? '' : termDays <= 0 ? 'Due on receipt' : `Net ${termDays} days`;
  const transport = splitTransport(bill.transport_name);

  const placeCell: DetailCell = { label: 'Place of Supply', value: pos ? `${pos}${posCode ? ` (${posCode})` : ''}` : '—' };
  /** Details that take no space when they were not filled in. */
  const filled = (cells: DetailCell[]) => cells.filter((cell) => cell.value);
  const cellGroups: DetailCell[][] = isQuote
    ? [
        [
          { label: 'Quotation No.', value: bill.bill_number },
          { label: 'Quotation Date', value: invoiceDate(bill.bill_date) },
          { label: 'Valid Until', value: invoiceDate(bill.due_date) },
        ],
        [
          placeCell,
          { label: 'Your Enquiry / Ref. No.', value: bill.reference_no || '' },
          { label: 'Validity', value: termDays === null ? '' : termDays <= 0 ? 'Same day' : `${termDays} days` },
        ],
      ]
    : [
        [
          { label: isCredit ? 'Note No.' : 'Invoice No.', value: bill.bill_number },
          { label: isCredit ? 'Note Date' : 'Invoice Date', value: invoiceDate(bill.bill_date) },
          { label: 'Due Date', value: invoiceDate(bill.due_date) },
        ],
        [
          placeCell,
          { label: 'Reverse Charge', value: bill.reverse_charge ? 'Yes' : 'No' },
          { label: 'Payment Terms', value: paymentTerms },
        ],
        filled([
          { label: "Buyer's PO No.", value: bill.reference_no || '' },
          { label: 'PO Date', value: invoiceDate(bill.po_date) },
          { label: 'e-Way Bill No.', value: bill.eway_bill_no || '' },
        ]),
        ...(bill.irn
          ? [
              [{ label: 'IRN', value: bill.irn }],
              filled([
                { label: 'Ack No.', value: bill.ack_no || '' },
                { label: 'Ack Date', value: invoiceDate(bill.ack_date) },
              ]),
            ]
          : []),
        // Printed even when blank, so the transport can be written in by hand at dispatch.
        [
          { label: 'Transporter Name', value: transport.name },
          { label: 'Mode of Transport', value: transport.mode },
          { label: 'Vehicle No.', value: bill.vehicle_number || '' },
        ],
      ];
  const cellRows = cellGroups.filter((row) => row.length > 0);

  /* ---------- Items & totals ---------- */
  const items = bill.items || [];
  const lineTax = (it: BillItem) => Number(it.cgst_amount || 0) + Number(it.sgst_amount || 0) + Number(it.igst_amount || 0);
  const lineGross = (it: BillItem) => r2(Number(it.quantity || 0) * Number(it.rate || 0));
  const discPct = (it: BillItem) => {
    const p = Number(it.discount_percent || 0);
    if (p > 0) return String(r2(p));
    const gross = lineGross(it);
    const d = Number(it.discount_amount || 0);
    return d > 0 && gross > 0 ? String(r2((d / gross) * 100)) : '–';
  };
  const totalQty = items.reduce((a, it) => a + Number(it.quantity || 0), 0);
  const taxable = r2(items.reduce((a, it) => a + Number(it.amount || 0), 0));
  const grossValue = r2(items.reduce((a, it) => a + lineGross(it), 0));
  const discount = r2(Math.max(0, grossValue - taxable));
  const cgst = Number(bill.cgst_amount || 0);
  const sgst = Number(bill.sgst_amount || 0);
  const igst = Number(bill.igst_amount || 0);
  const taxTotal = r2(cgst + sgst + igst);
  const itemsTotal = r2(taxable + items.reduce((a, it) => a + lineTax(it), 0));
  const total = Number(bill.total_amount || 0);
  const paid = isQuote ? 0 : Number(bill.paid_amount || 0);
  const balance = Number(bill.balance_amount ?? total - paid);
  const hsnRows = isGst ? hsnSummary(items) : [];

  /* ---------- Payment and terms ---------- */
  const einvoiceText = isQuote ? '' : bill.einvoice_qr || '';
  const upiAmount = balance > 0 ? balance : total;
  const upiText =
    org?.upi_id && !isCredit && !isQuote && upiAmount > 0
      ? `upi://pay?pa=${encodeURIComponent(org.upi_id.trim())}&pn=${encodeURIComponent(orgName)}&am=${upiAmount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(bill.bill_number)}`
      : '';

  const ownTerms = termLines(bill.terms_and_conditions);
  const terms = ownTerms.length ? ownTerms : termLines(org?.default_terms);
  if (!terms.length) terms.push(`${org?.city ? `Subject to ${org.city} jurisdiction. ` : ''}E. & O.E.`);
  const accounts = bankAccounts(org);
  const hasBank = accounts.length > 0 || Boolean(org?.upi_id);

  return {
    org,
    orgName,
    orgUpper,
    orgAddress,
    logo,
    signature,
    isGst,
    isQuote,
    headerImage: org?.header_image,
    docHeading,
    docWord,
    number: bill.bill_number,
    date: invoiceDate(bill.bill_date),
    validUntil: isQuote ? invoiceDate(bill.due_date) : '',
    cancelled: bill.status === 'cancelled',
    hasEinvoice: !isQuote && Boolean(bill.einvoice_qr || bill.irn),
    interState: bill.supply_type === 'inter_state',
    billTo,
    shipTo,
    hasShipTo,
    cellRows,
    items,
    lineTax,
    discPct,
    totalQty,
    taxable,
    grossValue,
    discount,
    cgst,
    sgst,
    igst,
    taxTotal,
    itemsTotal,
    roundOff: Number(bill.round_off || 0),
    total,
    paid,
    balance,
    hsnRows,
    notes: (bill.notes || '').trim(),
    einvoiceText,
    upiText,
    terms,
    accounts,
    hasBank,
  };
}

export type InvoiceModel = ReturnType<typeof buildInvoiceModel>;
