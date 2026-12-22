import { forwardRef, useEffect, useState, type CSSProperties, type ReactNode } from 'react';

import { DOCUMENT_FONT, documentFontCss, loadDocumentFonts } from '../brand/documentFonts';
import { SNB_NAME, snbLogoRatio, snbLogoUri } from '../brand/SnbLogo';
import { INVOICE_COPIES, type InvoiceCopy } from '../hooks/useInvoiceCopies';
import type { Bill, BillItem, OrganizationSettings } from '../types/api';
import { bankAccounts } from '../utils/bankAccounts';
import { printHtmlDocument } from '../utils/fileActions';
import { findGstState } from '../utils/gstStates';
import { amountToIndianRupeesWords } from '../utils/numberToWords';
import { escapeHtml, isSafeRasterImageUri } from '../utils/sanitize';
import { termLines } from '../utils/termLines';
import { TICK } from './ChallanDocument';

export interface InvoicePDFProps {
  bill: Bill;
  organization?: OrganizationSettings | null;
  /** The invoice is drawn once for each copy, with its box ticked. Quotations have no copies and ignore this. */
  copies?: InvoiceCopy[];
}

/* A4 at 96 dpi is 794px wide; 8mm margins leave ~734px of content. */
const PAGE_WIDTH_PX = 734;
/* 297mm less the same margins, a little under so rounding never starts a second sheet. */
const PAGE_HEIGHT_PX = 1056;
/** An invoice up to this much too tall is shrunk onto one sheet instead of spilling a few lines onto a second. */
const MAX_SHRINK = 1.15;

/** The invoice's copies, each at the print page width and shrunk if it is slightly too tall. */
function fittedCopiesHtml(element: HTMLElement): string {
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${PAGE_WIDTH_PX}px;background:#fff;`;
  const clone = element.cloneNode(true) as HTMLElement;
  host.appendChild(clone);
  document.body.appendChild(host);
  try {
    for (const copy of clone.querySelectorAll<HTMLElement>('[data-invoice-copy]')) {
      const ratio = copy.offsetHeight / PAGE_HEIGHT_PX;
      if (ratio > 1 && ratio <= MAX_SHRINK) copy.style.setProperty('zoom', (1 / ratio).toFixed(4));
    }
    return clone.outerHTML;
  } finally {
    host.remove();
  }
}

/**
 * Renders the invoice element to a canvas for the PDF.
 * The element is cloned into an off-screen box at a fixed page width so the modal's
 * size and scroll position never affect the output.
 */
export async function renderInvoiceCanvas(element: HTMLElement) {
  const { default: html2canvas } = await import('html2canvas');
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${PAGE_WIDTH_PX}px;background:#fff;`;
  const clone = element.cloneNode(true) as HTMLElement;
  clone.style.width = `${PAGE_WIDTH_PX}px`;
  host.appendChild(clone);
  document.body.appendChild(host);
  // html2canvas measures font baselines with a hidden <img> it adds to the live document.
  // Tailwind's `img { display:block }` breaks that measurement and every line of text is
  // drawn several pixels low, so restore inline images for that probe while rendering.
  const probeFix = document.createElement('style');
  probeFix.textContent =
    'body > div[style*="visibility: hidden"] img { display: inline !important; vertical-align: baseline !important; }';
  document.head.appendChild(probeFix);

  try {
    await loadDocumentFonts();
    const canvas = await html2canvas(clone, {
      scale: 2,
      useCORS: true,
      backgroundColor: '#ffffff',
      windowWidth: PAGE_WIDTH_PX,
    });
    return canvas;
  } finally {
    host.remove();
    probeFix.remove();
  }
}

export async function downloadInvoicePdf(element: HTMLElement, filename: string) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 8;
  const maxWidth = pageWidth - margin * 2;
  const maxHeight = pageHeight - margin * 2;

  for (const [index, copy] of Array.from(element.querySelectorAll<HTMLElement>('[data-invoice-copy]')).entries()) {
    const canvas = await renderInvoiceCanvas(copy);
    const imgData = canvas.toDataURL('image/jpeg', 0.92);
    const imgHeight = (canvas.height * maxWidth) / canvas.width;
    if (index > 0) pdf.addPage();

    if (imgHeight <= maxHeight * MAX_SHRINK) {
      // One page: shrink slightly if needed so it never spills onto a second sheet.
      const h = Math.min(imgHeight, maxHeight);
      const w = (canvas.width * h) / canvas.height;
      pdf.addImage(imgData, 'JPEG', (pageWidth - w) / 2, margin, w, h, undefined, 'FAST');
    } else {
      let heightLeft = imgHeight;
      let position = margin;
      pdf.addImage(imgData, 'JPEG', margin, position, maxWidth, imgHeight, undefined, 'FAST');
      heightLeft -= maxHeight;
      while (heightLeft > 0) {
        position = heightLeft - imgHeight + margin;
        pdf.addPage();
        pdf.addImage(imgData, 'JPEG', margin, position, maxWidth, imgHeight, undefined, 'FAST');
        heightLeft -= maxHeight;
      }
    }
  }

  pdf.save(filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
}

export function printInvoiceElement(element: HTMLElement, title: string) {
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    ${documentFontCss()}
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; padding: 0; background: #fff; }
    table { width: 100%; border-collapse: collapse; }
    [data-invoice-copy] + [data-invoice-copy] { break-before: page; margin-top: 0 !important; }
    @page { size: A4; margin: 8mm; }
  </style>
</head>
<body>${fittedCopiesHtml(element)}</body>
</html>`;
  return printHtmlDocument(html);
}

/* ---------- Corporate black & white theme (inline styles so screen, print and PDF match) ---------- */

const INK = '#111111';
const MUTED = '#555555';
const SHADE = '#ededed';
const RULE = '#b4b4b4';
const HAIR = `1px solid ${RULE}`;
const FRAME = '1px solid #8a8a8a';
const HEAVY = '2px solid #111111';
/** Printed logo width; the guidelines set 30mm (113px) as the minimum. */
const LOGO_WIDTH_PX = 170;
const NUM: CSSProperties = { fontVariantNumeric: 'tabular-nums', textAlign: 'right', whiteSpace: 'nowrap' };
/** Item rows are padded with blank lines up to this count so short invoices keep their shape. */
const MIN_ITEM_ROWS = 5;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function money(val: number | undefined | null) {
  return Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Accounting style: negative values in brackets, e.g. (125.00). */
function signedMoney(val: number) {
  const v = Math.round(val * 100) / 100;
  return v < 0 ? `(${money(-v)})` : money(v);
}

function r2(v: number) {
  return Math.round(v * 100) / 100;
}

/** 22-Dec-2026 */
function invoiceDate(value?: string | null) {
  if (!value) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return value;
  return `${m[3]}-${MONTHS[Number(m[2]) - 1] ?? m[2]}-${m[1]}`;
}

function pct(rate: number | undefined | null) {
  const r = Number(rate || 0);
  return `${Number.isInteger(r) ? r : r2(r)}%`;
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

/** Generates a QR code image (data URI) in the browser; empty until ready or when there is no text. */
function useQrCode(text: string | null | undefined, level: 'L' | 'M') {
  const [uri, setUri] = useState('');
  useEffect(() => {
    let alive = true;
    setUri('');
    if (!text) return undefined;
    import('qrcode')
      .then((QR) =>
        QR.toDataURL(text, { errorCorrectionLevel: level, margin: 0, width: 240, color: { dark: '#000000', light: '#ffffff' } }),
      )
      .then((data) => {
        if (alive) setUri(data);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [text, level]);
  return uri;
}

/** Small printable tick box (drawn with CSS, so it looks the same in print and PDF). */
function TickBox({ on }: { on: boolean }) {
  return (
    <span
      style={{
        display: 'inline-block',
        width: '8px',
        height: '8px',
        border: `1px solid ${INK}`,
        marginRight: '4px',
        verticalAlign: '-1px',
      }}
    >
      {on && <img src={TICK} alt="Yes" style={{ width: '6px', height: '6px', display: 'block' }} />}
    </span>
  );
}

function Label({ children }: { children: ReactNode }) {
  return (
    <div style={{ fontSize: '8px', color: MUTED, letterSpacing: '0.05em', textTransform: 'uppercase', lineHeight: 1.3 }}>
      {children}
    </div>
  );
}

/** Bold key followed by its value; renders nothing when the value is blank. */
function Pair({ k, v }: { k: string; v?: ReactNode }) {
  if (v === undefined || v === null || v === '') return null;
  return (
    <span style={{ marginRight: '9px' }}>
      <b>{k}</b> {v}
    </span>
  );
}

const sectionTitle: CSSProperties = { fontWeight: 700, fontSize: '9.5px', letterSpacing: '0.03em', textTransform: 'uppercase' };
const footerHead: CSSProperties = { ...sectionTitle, background: SHADE, borderBottom: FRAME, padding: '3px 9px' };

/** Label and value columns that line up. Rows without a value are left out. */
function DetailRows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <>
      {rows.map(
        ([label, value]) =>
          value && (
            <div key={label} style={{ display: 'flex', lineHeight: 1.45 }}>
              <span style={{ width: '54px', flexShrink: 0, color: MUTED }}>{label}</span>
              <span style={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' }}>{value}</span>
            </div>
          ),
      )}
    </>
  );
}

function QrSlot({ src, caption, size, alt }: { src: string; caption?: string; size: number; alt: string }) {
  return (
    <div style={{ textAlign: 'center', flexShrink: 0 }}>
      <div
        style={{
          width: `${size}px`,
          height: `${size}px`,
          border: src ? 'none' : `1px dashed ${MUTED}`,
          margin: '0 auto',
        }}
      >
        {src ? <img src={src} alt={alt} style={{ width: `${size}px`, height: `${size}px` }} /> : null}
      </div>
      {caption && <div style={{ fontSize: '8px', color: MUTED, marginTop: '3px' }}>{caption}</div>}
    </div>
  );
}

interface Party {
  name: string;
  address?: string | null;
  cityLine?: string;
  gstin?: string | null;
  stateCode?: string;
  contact?: string;
}

interface HsnRow {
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

export const InvoicePDF = forwardRef<HTMLDivElement, InvoicePDFProps>(function InvoicePDF({ bill, organization, copies }, ref) {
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
      .join(' · '),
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
  const paymentTerms = termDays === null ? '—' : termDays <= 0 ? 'Due on receipt' : `Net ${termDays} days`;
  const transport = [bill.transport_name, bill.vehicle_number].filter(Boolean).join(' · ');

  type Cell = { label: string; value: string; full?: boolean };
  const placeCell: Cell = { label: 'Place of Supply', value: pos ? `${pos}${posCode ? ` (${posCode})` : ''}` : '—' };
  const cells: Cell[] = isQuote
    ? [
        { label: 'Quotation No.', value: bill.bill_number },
        { label: 'Quotation Date', value: invoiceDate(bill.bill_date) },
        { label: 'Valid Until', value: invoiceDate(bill.due_date) || '—' },
        placeCell,
        { label: 'Your Enquiry / Ref. No.', value: bill.reference_no || '—' },
        { label: 'Validity', value: termDays === null ? '—' : termDays <= 0 ? 'Same day' : `${termDays} days` },
      ]
    : [
        { label: isCredit ? 'Note No.' : 'Invoice No.', value: bill.bill_number },
        { label: isCredit ? 'Note Date' : 'Invoice Date', value: invoiceDate(bill.bill_date) },
        { label: 'Due Date', value: invoiceDate(bill.due_date) || '—' },
        placeCell,
        { label: "Buyer's PO No.", value: bill.reference_no || '—' },
        { label: 'PO Date', value: invoiceDate(bill.po_date) || '—' },
        { label: 'e-Way Bill No.', value: bill.eway_bill_no || '—' },
        { label: 'Reverse Charge', value: bill.reverse_charge ? 'Yes' : 'No' },
        { label: 'Payment Terms', value: paymentTerms },
      ];
  if (bill.irn && !isQuote) {
    cells.push({ label: 'IRN', value: bill.irn, full: true });
    cells.push({ label: 'Ack No.', value: bill.ack_no || '—' });
    cells.push({ label: 'Ack Date', value: invoiceDate(bill.ack_date) || '—' });
  }
  if (!isQuote) cells.push({ label: 'Transport / Vehicle', value: transport || '—' });
  // Rows of three; an IRN cell takes a row of its own and a short last row stretches its final cell.
  const cellRows: Cell[][] = [];
  for (const cell of cells) {
    const last = cellRows[cellRows.length - 1];
    if (cell.full || !last || last.length === 3 || last[0]?.full) cellRows.push([cell]);
    else last.push(cell);
  }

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
  const fillerRows = Math.max(0, MIN_ITEM_ROWS - items.length);
  const colCount = isGst ? 10 : 8;
  const hsnRows = isGst ? hsnSummary(items) : [];

  /* ---------- QR codes ---------- */
  const einvoiceQr = useQrCode(isQuote ? null : bill.einvoice_qr, 'L');
  const upiAmount = balance > 0 ? balance : total;
  const upiText =
    org?.upi_id && !isCredit && !isQuote && upiAmount > 0
      ? `upi://pay?pa=${encodeURIComponent(org.upi_id.trim())}&pn=${encodeURIComponent(orgName)}&am=${upiAmount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(bill.bill_number)}`
      : '';
  const upiQr = useQrCode(upiText, 'M');

  const ownTerms = termLines(bill.terms_and_conditions);
  const terms = ownTerms.length ? ownTerms : termLines(org?.default_terms);
  if (!terms.length) terms.push(`${org?.city ? `Subject to ${org.city} jurisdiction. ` : ''}E. & O.E.`);
  const accounts = bankAccounts(org);
  const hasBank = accounts.length > 0 || Boolean(org?.upi_id);

  /* ---------- Cell styles ---------- */
  const th: CSSProperties = {
    background: SHADE,
    borderBottom: `1px solid ${INK}`,
    borderLeft: HAIR,
    fontWeight: 700,
    fontSize: '9px',
    padding: '6px 5px',
    verticalAlign: 'middle',
    lineHeight: 1.25,
  };
  const td: CSSProperties = { borderLeft: HAIR, borderBottom: HAIR, padding: '5px 5px', verticalAlign: 'middle', lineHeight: 1.35 };
  const tdR: CSSProperties = { ...td, ...NUM };
  const tdC: CSSProperties = { ...td, textAlign: 'center' };
  const tot: CSSProperties = { borderLeft: HAIR, borderTop: `1px solid ${INK}`, padding: '6px 5px', fontWeight: 700, background: SHADE };

  const sth: CSSProperties = { ...th, fontSize: '8.5px', padding: '5px 4px', textAlign: 'center' };
  const std: CSSProperties = { ...td, padding: '4px 4px', fontSize: '9.5px' };
  const stdR: CSSProperties = { ...std, ...NUM };
  const stdC: CSSProperties = { ...std, textAlign: 'center' };
  const stot: CSSProperties = { ...tot, padding: '5px 4px', fontSize: '9.5px' };

  const sumRow = (label: string, value: string, bold = false) => (
    <tr key={label}>
      <td style={{ padding: '5px 10px', borderBottom: HAIR, fontWeight: bold ? 700 : 400 }}>{label}</td>
      <td style={{ padding: '5px 10px', borderBottom: HAIR, fontWeight: bold ? 700 : 400, ...NUM }}>{value}</td>
    </tr>
  );

  const page = (copy: InvoiceCopy | null, index: number) => (
    <div
      key={copy ?? 'only'}
      data-invoice-copy={copy ?? ''}
      style={{
        backgroundColor: '#ffffff',
        color: INK,
        fontFamily: DOCUMENT_FONT,
        fontSize: '10px',
        lineHeight: 1.4,
        padding: '18px 18px 12px',
        maxWidth: `${PAGE_WIDTH_PX}px`,
        margin: index ? '18px auto 0' : '0 auto',
      }}
    >
      {/* ---------- Letterhead ---------- */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', paddingBottom: '8px', borderBottom: '2.5px solid #111' }}>
        {isSafeRasterImageUri(logo) ? (
          <img src={logo} alt={orgName} style={{ maxWidth: `${LOGO_WIDTH_PX}px`, height: '64px', objectFit: 'contain', flexShrink: 0 }} />
        ) : (
          <img
            src={snbLogoUri('horizontal', 'black')}
            alt={SNB_NAME}
            style={{
              width: `${LOGO_WIDTH_PX}px`,
              height: `${LOGO_WIDTH_PX / snbLogoRatio('horizontal')}px`,
              flexShrink: 0,
              marginRight: '4px',
            }}
          />
        )}
        <div style={{ flex: '1 1 0', minWidth: 0 }}>
          <div style={{ fontSize: '13px', fontWeight: 700, lineHeight: 1.2, letterSpacing: '0.02em' }}>{orgUpper}</div>
          {(org?.tagline || (org?.trade_name && org.trade_name !== orgName)) && (
            <div style={{ fontStyle: 'italic', color: MUTED, fontSize: '9px', marginTop: '1px' }}>{org?.tagline || org?.trade_name}</div>
          )}
          <div style={{ fontSize: '9px', marginTop: '3px', lineHeight: 1.45 }}>
            {orgAddress && <div>{orgAddress}</div>}
            <div>
              {isGst && <Pair k="GSTIN" v={org?.gstin || 'Not configured'} />}
              <Pair k="PAN" v={org?.pan} />
              <Pair k="CIN/Udyam" v={org?.registration_no} />
            </div>
            <div>
              <Pair k="Tel" v={org?.phone} />
              <Pair k="Email" v={org?.email} />
              <Pair k="Web" v={org?.website} />
            </div>
          </div>
        </div>
        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div style={{ fontSize: '19px', fontWeight: 600, letterSpacing: '0.04em', lineHeight: 1.15 }}>{docHeading.toUpperCase()}</div>
          {bill.status === 'cancelled' && <div style={{ fontWeight: 700, fontSize: '11px', marginTop: '2px' }}>CANCELLED</div>}
          {isQuote ? (
            <div style={{ fontSize: '8.5px', marginTop: '6px', color: MUTED }}>Not a tax invoice</div>
          ) : (
            <div style={{ fontSize: '8.5px', marginTop: '6px', lineHeight: 1.5 }}>
              {INVOICE_COPIES.map(([key, label]) => (
                <div key={key}>
                  <TickBox on={key === copy} />
                  {label}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ---------- Invoice details | e-invoice QR ---------- */}
      <div style={{ display: 'flex', gap: '12px', marginTop: '10px', alignItems: 'flex-start' }}>
        <table style={{ flex: '1 1 0', borderCollapse: 'collapse', border: FRAME, tableLayout: 'fixed' }}>
          <tbody>
            {cellRows.map((row, ri) => (
              <tr key={ri}>
                {row.map((cell, ci) => (
                  <td
                    key={cell.label}
                    colSpan={cell.full ? 3 : ci === row.length - 1 ? 4 - row.length : 1}
                    style={{
                      padding: '4px 7px 5px',
                      borderBottom: ri < cellRows.length - 1 ? HAIR : 0,
                      borderLeft: ci > 0 ? HAIR : 0,
                      verticalAlign: 'top',
                      width: cell.full ? undefined : '33.33%',
                    }}
                  >
                    <Label>{cell.label}</Label>
                    <div
                      style={{
                        fontSize: cell.label === 'IRN' ? '9px' : '10.5px',
                        fontWeight: ri === 0 ? 700 : 500,
                        wordBreak: 'break-all',
                        lineHeight: 1.35,
                      }}
                    >
                      {cell.value}
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!isQuote && (bill.einvoice_qr || bill.irn) && (
          <div style={{ width: '128px', flexShrink: 0, paddingTop: '2px' }}>
            <QrSlot src={einvoiceQr} size={118} alt="e-Invoice QR code" caption="Signed QR from IRP" />
          </div>
        )}
      </div>

      {/* ---------- Billed to | Shipped to ---------- */}
      <div style={{ display: 'flex', marginTop: '10px', border: FRAME, borderTop: HEAVY }}>
        {(
          [
            ['Billed To', billTo],
            ['Shipped To', shipTo],
          ] as const
        ).map(([title, party], i) => (
          <div key={title} style={{ flex: '1 1 0', padding: '6px 9px 7px', borderLeft: i === 1 ? FRAME : 0, fontSize: '9.5px' }}>
            <div style={{ ...sectionTitle, marginBottom: '3px' }}>{title}</div>
            <div style={{ fontWeight: 700, fontSize: '10.5px' }}>{party.name}</div>
            {party.address && <div>{party.address}</div>}
            {party.cityLine && <div>{party.cityLine}</div>}
            {(isGst || party.stateCode) && (
              <div>
                {isGst && <Pair k="GSTIN" v={party.gstin || 'Unregistered'} />}
                <Pair k="State Code" v={party.stateCode} />
              </div>
            )}
            {party.contact && (
              <div>
                <b>Contact</b> {party.contact}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* ---------- Items ---------- */}
      <table
        style={{
          width: '100%',
          borderCollapse: 'collapse',
          tableLayout: 'fixed',
          marginTop: '10px',
          fontSize: '10px',
          border: FRAME,
          borderTop: HEAVY,
        }}
      >
        <colgroup>
          <col style={{ width: '24px' }} />
          <col />
          <col style={{ width: '50px' }} />
          <col style={{ width: '36px' }} />
          <col style={{ width: '44px' }} />
          <col style={{ width: '64px' }} />
          <col style={{ width: '44px' }} />
          <col style={{ width: isGst ? '74px' : '84px' }} />
          {isGst && <col style={{ width: '38px' }} />}
          {isGst && <col style={{ width: '80px' }} />}
        </colgroup>
        <thead>
          <tr>
            <th style={{ ...th, borderLeft: 0, textAlign: 'center' }}>#</th>
            <th style={{ ...th, textAlign: 'left' }}>Description of Goods / Services</th>
            <th style={{ ...th, textAlign: 'center' }}>HSN/SAC</th>
            <th style={{ ...th, textAlign: 'right' }}>Qty</th>
            <th style={{ ...th, textAlign: 'center' }}>Unit</th>
            <th style={{ ...th, textAlign: 'right' }}>Rate (₹)</th>
            <th style={{ ...th, textAlign: 'center' }}>Disc %</th>
            <th style={{ ...th, textAlign: 'right' }}>{isGst ? 'Taxable Value (₹)' : 'Amount (₹)'}</th>
            {isGst && <th style={{ ...th, textAlign: 'center' }}>GST %</th>}
            {isGst && <th style={{ ...th, textAlign: 'right' }}>Amount (₹)</th>}
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => (
            <tr key={item.id ?? idx}>
              <td style={{ ...tdC, borderLeft: 0 }}>{idx + 1}</td>
              <td style={{ ...td, fontWeight: 500 }}>{item.description}</td>
              <td style={tdC}>{item.hsn_code || ''}</td>
              <td style={tdR}>{Number(item.quantity || 0)}</td>
              <td style={tdC}>{item.unit || ''}</td>
              <td style={tdR}>{money(item.rate)}</td>
              <td style={tdC}>{discPct(item)}</td>
              <td style={{ ...tdR, fontWeight: isGst ? 400 : 700 }}>{money(item.amount)}</td>
              {isGst && <td style={tdC}>{pct(item.tax_rate)}</td>}
              {isGst && <td style={{ ...tdR, fontWeight: 700 }}>{money(Number(item.amount || 0) + lineTax(item))}</td>}
            </tr>
          ))}
          {Array.from({ length: fillerRows }, (_, r) => (
            <tr key={`blank-${r}`} style={{ height: '18px' }}>
              {Array.from({ length: colCount }, (_, c) => (
                <td key={c} style={{ ...td, borderLeft: c === 0 ? 0 : HAIR }} />
              ))}
            </tr>
          ))}
          <tr>
            <td style={{ ...tot, borderLeft: 0 }} />
            <td style={tot}>Total</td>
            <td style={tot} />
            <td style={{ ...tot, ...NUM }}>{totalQty}</td>
            <td style={tot} />
            <td style={tot} />
            <td style={tot} />
            <td style={{ ...tot, ...NUM }}>{money(taxable)}</td>
            {isGst && <td style={tot} />}
            {isGst && <td style={{ ...tot, ...NUM }}>{money(itemsTotal)}</td>}
          </tr>
        </tbody>
      </table>

      {/* ---------- HSN summary | totals ---------- */}
      <div style={{ display: 'flex', gap: '12px', marginTop: '10px', alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 0', minWidth: 0 }}>
          {isGst && hsnRows.length > 0 ? (
            <>
              <div style={{ ...sectionTitle, marginBottom: '4px' }}>HSN / SAC-wise Tax Summary</div>
              <table style={{ width: '100%', borderCollapse: 'collapse', border: FRAME, tableLayout: 'fixed' }}>
                <colgroup>
                  <col style={{ width: '50px' }} />
                  <col />
                  <col style={{ width: '30px' }} />
                  <col style={{ width: '52px' }} />
                  <col style={{ width: '30px' }} />
                  <col style={{ width: '52px' }} />
                  <col style={{ width: '30px' }} />
                  <col style={{ width: '48px' }} />
                  <col style={{ width: '56px' }} />
                </colgroup>
                <thead>
                  <tr>
                    <th style={{ ...sth, borderLeft: 0 }}>HSN/SAC</th>
                    <th style={{ ...sth, textAlign: 'right' }}>Taxable (₹)</th>
                    <th style={sth}>CGST</th>
                    <th style={{ ...sth, textAlign: 'right' }}>Amt (₹)</th>
                    <th style={sth}>SGST</th>
                    <th style={{ ...sth, textAlign: 'right' }}>Amt (₹)</th>
                    <th style={sth}>IGST</th>
                    <th style={{ ...sth, textAlign: 'right' }}>Amt (₹)</th>
                    <th style={{ ...sth, textAlign: 'right' }}>Total Tax (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  {hsnRows.map((row) => (
                    <tr key={`${row.hsn}-${row.cgstRate}-${row.igstRate}`}>
                      <td style={{ ...stdC, borderLeft: 0 }}>{row.hsn}</td>
                      <td style={stdR}>{money(row.taxable)}</td>
                      <td style={stdC}>{row.cgst > 0 ? pct(row.cgstRate) : '–'}</td>
                      <td style={stdR}>{money(row.cgst)}</td>
                      <td style={stdC}>{row.sgst > 0 ? pct(row.sgstRate) : '–'}</td>
                      <td style={stdR}>{money(row.sgst)}</td>
                      <td style={stdC}>{row.igst > 0 ? pct(row.igstRate) : '–'}</td>
                      <td style={stdR}>{money(row.igst)}</td>
                      <td style={stdR}>{money(row.cgst + row.sgst + row.igst)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td style={{ ...stot, borderLeft: 0 }}>Total</td>
                    <td style={{ ...stot, ...NUM }}>{money(taxable)}</td>
                    <td style={stot} />
                    <td style={{ ...stot, ...NUM }}>{money(cgst)}</td>
                    <td style={stot} />
                    <td style={{ ...stot, ...NUM }}>{money(sgst)}</td>
                    <td style={stot} />
                    <td style={{ ...stot, ...NUM }}>{money(igst)}</td>
                    <td style={{ ...stot, ...NUM }}>{money(taxTotal)}</td>
                  </tr>
                </tbody>
              </table>
              {bill.notes && (
                <div style={{ marginTop: '6px', fontSize: '9px' }}>
                  <b>Notes:</b> <span style={{ whiteSpace: 'pre-line' }}>{bill.notes}</span>
                </div>
              )}
            </>
          ) : (
            bill.notes && (
              <div style={{ border: FRAME, padding: '6px 9px' }}>
                <div style={sectionTitle}>Notes</div>
                <div style={{ whiteSpace: 'pre-line' }}>{bill.notes}</div>
              </div>
            )
          )}
        </div>

        <div style={{ width: '226px', flexShrink: 0, border: FRAME }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '10px' }}>
            <tbody>
              {sumRow('Gross Value', money(grossValue))}
              {discount > 0 && sumRow('Less: Discount', `(${money(discount)})`)}
              {sumRow(isGst ? 'Taxable Value' : 'Sub Total', money(taxable), true)}
              {isGst && sumRow('CGST', money(cgst))}
              {isGst && sumRow('SGST / UTGST', money(sgst))}
              {isGst && sumRow('IGST', money(igst))}
              {sumRow('Round Off', signedMoney(Number(bill.round_off || 0)))}
              <tr style={{ background: SHADE }}>
                <td style={{ padding: '8px 0 8px 10px', fontWeight: 700, fontSize: '10px', whiteSpace: 'nowrap', borderTop: `1px solid ${INK}` }}>
                  {`${docWord === 'Credit Note' ? 'NOTE' : docWord.toUpperCase()} TOTAL (₹)`}
                </td>
                <td style={{ padding: '8px 10px', fontWeight: 700, fontSize: '15px', borderTop: `1px solid ${INK}`, ...NUM }}>
                  {money(total)}
                </td>
              </tr>
              {paid > 0 && sumRow('Amount Received', money(paid))}
              {paid > 0 && sumRow('Balance Due', money(balance), true)}
            </tbody>
          </table>
        </div>
      </div>

      {/* ---------- Amount in words ---------- */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '14px',
          marginTop: '10px',
          border: FRAME,
          borderTop: HEAVY,
          padding: '7px 9px',
        }}
      >
        <div style={{ ...sectionTitle, flexShrink: 0 }}>Amount in Words</div>
        <div style={{ flex: '1 1 0', fontSize: '11px', fontWeight: 500 }}>Indian Rupees {amountToIndianRupeesWords(total)}</div>
        {isGst && taxTotal > 0 && (
          <div style={{ width: '34%', fontSize: '8.5px', color: MUTED, lineHeight: 1.35 }}>
            Tax amount: Rupees {amountToIndianRupeesWords(taxTotal)}
          </div>
        )}
      </div>

      {/* ---------- Bank | UPI | Terms | Signatory ---------- */}
      <div style={{ display: 'flex', marginTop: '8px', border: FRAME, borderTop: HEAVY, fontSize: '9.5px' }}>
        {hasBank && (
          <div style={{ borderRight: FRAME, width: '39%', flexShrink: 0 }}>
            <div style={footerHead}>Bank Details</div>
            <div style={{ display: 'flex', gap: '8px', padding: '5px 9px' }}>
              <div style={{ flex: '1 1 0', minWidth: 0 }}>
                <DetailRows rows={[['A/c Name', <b>{orgUpper}</b>]]} />
                {accounts.map((account, i) => (
                  <div key={i} style={{ borderTop: HAIR, marginTop: '3px', paddingTop: '3px' }}>
                    <DetailRows
                      rows={[
                        ['Bank', [account.name, account.branch].filter(Boolean).join(', ')],
                        [
                          'A/c No.',
                          (account.accountNo || account.type) && (
                            <>
                              <b>{account.accountNo}</b>
                              {account.type && ` (${account.type})`}
                            </>
                          ),
                        ],
                        ['IFSC', account.ifsc],
                      ]}
                    />
                  </div>
                ))}
                {org?.upi_id && (
                  <div style={{ borderTop: HAIR, marginTop: '3px', paddingTop: '3px' }}>
                    <DetailRows rows={[['UPI', org.upi_id]]} />
                  </div>
                )}
              </div>
              {upiText && <QrSlot src={upiQr} size={70} alt="UPI payment QR code" caption="Scan to pay" />}
            </div>
          </div>
        )}
        <div style={{ flex: '1 1 0', borderRight: FRAME, minWidth: 0 }}>
          <div style={footerHead}>Terms &amp; Conditions</div>
          <div style={{ padding: '5px 9px', fontSize: '8.5px', lineHeight: 1.4 }}>
            {terms.map((term, i) => (
              <div key={i} style={{ display: 'flex', gap: '5px', marginTop: i ? '2px' : 0 }}>
                {terms.length > 1 && <span style={{ width: '12px', flexShrink: 0, ...NUM }}>{i + 1}.</span>}
                <span style={{ flex: '1 1 0', minWidth: 0 }}>{term}</span>
              </div>
            ))}
          </div>
        </div>
        <div style={{ width: '25%', flexShrink: 0, display: 'flex', flexDirection: 'column' }}>
          <div style={{ ...footerHead, textTransform: 'none', letterSpacing: 0, textAlign: 'center' }}>For {orgUpper}</div>
          <div
            style={{
              flex: '1 1 auto',
              minHeight: '72px',
              padding: '5px 9px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'flex-end',
              textAlign: 'center',
            }}
          >
            {isSafeRasterImageUri(signature) ? (
              <img
                src={signature}
                alt="Authorised Signatory"
                style={{ maxHeight: '38px', maxWidth: '100%', objectFit: 'contain', marginBottom: '4px' }}
              />
            ) : null}
            <div style={{ width: '100%', borderTop: HAIR, paddingTop: '3px', fontWeight: 700 }}>Authorised Signatory</div>
            {(org?.signatory_name || org?.signatory_designation) && (
              <div style={{ fontSize: '8.5px', color: MUTED }}>
                {[org?.signatory_name, org?.signatory_designation].filter(Boolean).join(' · ')}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ---------- Declaration & footer ---------- */}
      <div style={{ fontSize: '8.5px', marginTop: '8px', textAlign: 'center' }}>
        {isQuote ? (
          <>
            <b>Note:</b> This quotation is an offer of prices and is not a tax invoice.
            {bill.due_date ? ` Prices are valid until ${invoiceDate(bill.due_date)}.` : ''}
          </>
        ) : (
          <>
            <b>Declaration:</b> We declare that this invoice shows the actual price of the goods/services described and that
            all particulars are true and correct.
          </>
        )}
      </div>
      <div style={{ fontSize: '8.5px', fontStyle: 'italic', color: MUTED, textAlign: 'center', marginTop: '2px' }}>
        This is a computer-generated {docWord.toLowerCase()}.
      </div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: '12px',
          borderTop: `1px solid ${INK}`,
          marginTop: '12px',
          paddingTop: '4px',
          fontSize: '8px',
          color: MUTED,
        }}
      >
        <span>{[orgUpper, org?.city, isGst && org?.gstin ? `GSTIN ${org.gstin}` : ''].filter(Boolean).join(' · ')}</span>
        <span>
          {docWord} {bill.bill_number} · Page 1 of 1
        </span>
      </div>
    </div>
  );

  return <div ref={ref}>{isQuote || !copies ? page(null, 0) : copies.map(page)}</div>;
});
