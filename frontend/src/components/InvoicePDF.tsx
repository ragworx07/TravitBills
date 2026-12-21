import { forwardRef, type CSSProperties, type ReactNode } from 'react';

import type { Bill, OrganizationSettings } from '../types/api';
import { formatDate } from '../utils/format';
import { printHtmlDocument } from '../utils/fileActions';
import { amountToIndianRupeesWords } from '../utils/numberToWords';
import { escapeHtml, isSafeRasterImageUri } from '../utils/sanitize';

export interface InvoicePDFProps {
  bill: Bill;
  organization?: OrganizationSettings | null;
}

/* A4 at 96 dpi is 794px wide; 8mm margins leave ~734px of content. */
const PAGE_WIDTH_PX = 734;

function money(val: number | undefined | null) {
  return Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function plain(val: number | undefined | null, digits = 2) {
  return Number(val || 0).toFixed(digits);
}

const METER_UNITS = /^(m|mt|mtr|mtrs|meter|meters|metre|metres)$/i;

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
    if (document.fonts?.ready) await document.fonts.ready;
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
  const [canvas, { jsPDF }] = await Promise.all([renderInvoiceCanvas(element), import('jspdf')]);
  const imgData = canvas.toDataURL('image/jpeg', 0.92);
  const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 8;
  const maxWidth = pageWidth - margin * 2;
  const maxHeight = pageHeight - margin * 2;
  const imgHeight = (canvas.height * maxWidth) / canvas.width;

  if (imgHeight <= maxHeight * 1.08) {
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

  pdf.save(filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
}

export function printInvoiceElement(element: HTMLElement, title: string) {
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; padding: 0; background: #fff; }
    table { width: 100%; border-collapse: collapse; }
    @page { size: A4; margin: 8mm; }
  </style>
</head>
<body>${element.outerHTML}</body>
</html>`;
  return printHtmlDocument(html);
}

/* ---------- Black & white theme: no fills or colour, so it prints cleanly on any printer ---------- */

const C = {
  ink: '#000000',
  text: '#000000',
  label: '#333333',
  brand: '#000000',
  brandSoft: '#ffffff',
  rule: '#000000',
  frame: '#000000',
};

const FONT = '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const RULE = `1px solid ${C.rule}`;
const FRAME = `1.5px solid ${C.frame}`;
const NUM: CSSProperties = { fontVariantNumeric: 'tabular-nums', textAlign: 'right', whiteSpace: 'nowrap' };

const sectionBar: CSSProperties = {
  color: C.ink,
  borderBottom: RULE,
  fontSize: '9px',
  fontWeight: 700,
  letterSpacing: '0.12em',
  textTransform: 'uppercase',
  padding: '4px 8px',
  lineHeight: 1.5,
};

function Field({
  label,
  value,
  labelWidth = 92,
  strong = false,
}: {
  label: string;
  value?: ReactNode;
  labelWidth?: number;
  strong?: boolean;
}) {
  return (
    <div style={{ display: 'flex', minHeight: '16px', lineHeight: 1.55 }}>
      <span style={{ width: `${labelWidth}px`, flexShrink: 0, color: C.label }}>{label}</span>
      <span style={{ color: C.label, width: '10px', flexShrink: 0 }}>:</span>
      <span style={{ fontWeight: strong ? 700 : 600, color: C.ink }}>{value ?? ''}</span>
    </div>
  );
}

function daysBetween(from?: string | null, to?: string | null) {
  if (!from || !to) return 0;
  const a = new Date(from).getTime();
  const b = new Date(to).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

function uniformRate(values: number[]) {
  const unique = Array.from(new Set(values.map((v) => Number(v || 0))));
  return unique.length === 1 ? unique[0] : null;
}

export const InvoicePDF = forwardRef<HTMLDivElement, InvoicePDFProps>(function InvoicePDF(
  { bill, organization },
  ref,
) {
  const orgName = organization?.company_name || 'Business ERP';
  const orgAddress = [
    organization?.address_line1,
    organization?.address_line2,
    organization?.city,
    organization?.state,
    organization?.pincode,
  ]
    .filter(Boolean)
    .join(', ');
  const contactLine = [
    organization?.phone && `Ph: ${organization.phone}`,
    organization?.email && `Email: ${organization.email}`,
    organization?.website,
  ]
    .filter(Boolean)
    .join('   |   ');

  const isGst = Boolean(bill.is_gst && bill.doc_type !== 'non_gst_bill');
  const isCredit = bill.doc_type === 'credit_note';
  const docHeading = isCredit ? 'Credit Note' : isGst ? 'Tax Invoice' : 'Bill of Supply / Cash Memo';

  const orgStateCode = [organization?.state_code, organization?.state].filter(Boolean).join(' - ');
  const partyName = bill.company_name || bill.client_name;
  const partyAttn = bill.company_name && bill.company_name !== bill.client_name ? bill.client_name : null;
  const partyState = bill.place_of_supply || '';
  const placeOfSupply = bill.place_of_supply || organization?.state || '';
  const partyCity = [bill.billing_city, bill.billing_pincode].filter(Boolean).join(' - ');

  const items = bill.items || [];
  const isMeterUnit = (unit?: string | null) => METER_UNITS.test(String(unit || '').trim());
  const totalPcs = items.reduce((acc, it) => acc + (isMeterUnit(it.unit) ? 0 : Number(it.quantity || 0)), 0);
  const totalMeters = items.reduce((acc, it) => acc + (isMeterUnit(it.unit) ? Number(it.quantity || 0) : 0), 0);

  const taxable = Number(bill.subtotal || 0);
  const cgstRate = uniformRate(items.map((it) => it.cgst_rate));
  const sgstRate = uniformRate(items.map((it) => it.sgst_rate));
  const igstRate = uniformRate(items.map((it) => it.igst_rate));
  const creditDays = daysBetween(bill.bill_date, bill.due_date);
  const jurisdiction = organization?.city || '';
  const terms = bill.terms_and_conditions || organization?.default_terms || '';
  const signature = bill.signature_image || organization?.signature_image;

  const lineTax = (it: (typeof items)[number]) =>
    Number(it.cgst_amount || 0) + Number(it.sgst_amount || 0) + Number(it.igst_amount || 0);
  const totalLineTax = items.reduce((acc, it) => acc + lineTax(it), 0);
  const totalLineAmount = items.reduce((acc, it) => acc + Number(it.amount || 0) + lineTax(it), 0);
  const totalItemTaxable = items.reduce((acc, it) => acc + Number(it.amount || 0), 0);
  const isInterstate =
    bill.supply_type === 'inter_state' || bill.supply_type === 'interstate' || Number(bill.igst_amount || 0) > 0;

  /* HSN-wise tax summary, grouped by HSN code and GST rate */
  const hsnRows = Array.from(
    items
      .reduce((map, it) => {
        const key = `${it.hsn_code || '-'}|${Number(it.tax_rate || 0)}`;
        const row = map.get(key) ?? {
          hsn: it.hsn_code || '-',
          taxable: 0,
          cgstRate: Number(it.cgst_rate || 0),
          sgstRate: Number(it.sgst_rate || 0),
          igstRate: Number(it.igst_rate || 0),
          cgst: 0,
          sgst: 0,
          igst: 0,
        };
        row.taxable += Number(it.amount || 0);
        row.cgst += Number(it.cgst_amount || 0);
        row.sgst += Number(it.sgst_amount || 0);
        row.igst += Number(it.igst_amount || 0);
        map.set(key, row);
        return map;
      }, new Map<string, { hsn: string; taxable: number; cgstRate: number; sgstRate: number; igstRate: number; cgst: number; sgst: number; igst: number }>())
      .values(),
  );

  /* Item table cells */
  const th: CSSProperties = {
    color: C.ink,
    borderBottom: FRAME,
    fontSize: '9px',
    fontWeight: 700,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    padding: '5px 6px',
    lineHeight: 1.5,
    borderLeft: RULE,
    textAlign: 'left',
  };
  const thR: CSSProperties = { ...th, textAlign: 'right' };
  const td: CSSProperties = { borderLeft: RULE, padding: '4px 6px', verticalAlign: 'top', lineHeight: 1.5 };
  const tdR: CSSProperties = { ...td, ...NUM };
  const tfoot: CSSProperties = {
    borderLeft: RULE,
    borderTop: FRAME,
    padding: '5px 6px',
    fontWeight: 700,
    background: C.brandSoft,
    lineHeight: 1.5,
  };

  const summaryRow = (label: string, rate: ReactNode, amount: ReactNode) => (
    <tr>
      <td style={{ padding: '4px 8px', borderBottom: RULE, color: C.label, lineHeight: 1.5 }}>{label}</td>
      <td style={{ padding: '4px 8px', borderBottom: RULE, color: C.label, width: '56px', ...NUM }}>{rate}</td>
      <td style={{ padding: '4px 8px', borderBottom: RULE, fontWeight: 600, width: '104px', ...NUM }}>{amount}</td>
    </tr>
  );

  return (
    <div
      ref={ref}
      style={{
        backgroundColor: '#ffffff',
        color: C.text,
        fontFamily: FONT,
        fontSize: '10.5px',
        lineHeight: 1.5,
        border: FRAME,
        maxWidth: `${PAGE_WIDTH_PX}px`,
        margin: '0 auto',
      }}
    >
      {/* ---------- Firm header ---------- */}
      <div style={{ position: 'relative', textAlign: 'center', padding: '14px 12px 10px', borderBottom: `2px solid ${C.brand}` }}>
        <div
          style={{
            position: 'absolute',
            top: '5px',
            right: '8px',
            fontSize: '8px',
            fontWeight: 700,
            letterSpacing: '0.1em',
            textTransform: 'uppercase',
            border: RULE,
            padding: '0 5px',
          }}
        >
          Original for Recipient
        </div>
        <div style={{ fontSize: '22px', fontWeight: 700, letterSpacing: '0.06em', color: C.brand, lineHeight: 1.35 }}>
          {orgName.toUpperCase()}
        </div>
        {organization?.trade_name && organization.trade_name !== orgName && (
          <div style={{ fontSize: '10px', color: C.label, fontStyle: 'italic' }}>{organization.trade_name}</div>
        )}
        {orgAddress && <div style={{ marginTop: '4px', color: C.text }}>{orgAddress}</div>}
        {contactLine && <div style={{ color: C.label, fontSize: '9.5px', whiteSpace: 'pre' }}>{contactLine}</div>}
      </div>

      <div style={{ ...sectionBar, textAlign: 'center', fontSize: '11px', letterSpacing: '0.24em', padding: '5px 8px' }}>
        {docHeading}
        {bill.status === 'cancelled' && <span style={{ color: C.ink, marginLeft: '10px' }}>(Cancelled)</span>}
      </div>

      {/* ---------- Firm tax block | transport ---------- */}
      <div style={{ display: 'flex', borderBottom: RULE }}>
        <div style={{ width: '58%', padding: '6px 8px', borderRight: RULE }}>
          {isGst && <Field label="Firm GSTIN" value={organization?.gstin || 'Not configured'} strong />}
          <Field label="Firm PAN" value={organization?.pan || ''} />
          <Field label="State & Code" value={orgStateCode} />
        </div>
        <div style={{ width: '42%', padding: '6px 8px' }}>
          <Field label="Transport" value="" labelWidth={100} />
          <Field label="Veh. No & L.R No" value="" labelWidth={100} />
          <Field label="Place of Supply" value={placeOfSupply} labelWidth={100} />
        </div>
      </div>

      {/* ---------- Party | invoice details ---------- */}
      <div style={{ display: 'flex', borderBottom: FRAME }}>
        <div style={{ width: '58%', padding: '6px 8px 8px', borderRight: RULE }}>
          <div style={{ fontSize: '8.5px', fontWeight: 700, letterSpacing: '0.12em', color: C.label, textTransform: 'uppercase' }}>
            Billed To
          </div>
          <div style={{ fontSize: '13px', fontWeight: 700, color: C.ink, lineHeight: 1.5, margin: '1px 0 3px' }}>
            M/s {partyName}
          </div>
          {partyAttn && <Field label="Contact" value={partyAttn} labelWidth={58} />}
          <Field label="Address" value={bill.billing_address || ''} labelWidth={58} />
          <div style={{ display: 'flex' }}>
            <div style={{ width: '55%' }}>
              <Field label="City" value={partyCity} labelWidth={58} />
              {isGst && <Field label="GSTIN" value={bill.party_gstin || ''} labelWidth={58} strong />}
            </div>
            <div style={{ width: '45%' }}>
              <Field label="State" value={partyState} labelWidth={44} />
              <Field label="Ref No" value={bill.reference_no || ''} labelWidth={44} />
            </div>
          </div>
        </div>
        <div style={{ width: '42%', padding: '6px 8px 8px' }}>
          <div
            style={{
              background: C.brandSoft,
              border: `1px solid ${C.rule}`,
              padding: '4px 8px',
              marginBottom: '4px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
            }}
          >
            <span style={{ fontSize: '8.5px', fontWeight: 700, letterSpacing: '0.12em', color: C.label, textTransform: 'uppercase' }}>
              {isCredit ? 'Note No' : 'Invoice No'}
            </span>
            <span style={{ fontSize: '14px', fontWeight: 700, color: C.brand }}>{bill.bill_number}</span>
          </div>
          <Field label="Invoice Date" value={formatDate(bill.bill_date)} labelWidth={84} strong />
          <Field label="Challan No" value="" labelWidth={84} />
          <Field label="Challan Date" value="" labelWidth={84} />
          <Field label="eWay Bill No" value="" labelWidth={84} />
          <Field label="L.R No" value="" labelWidth={84} />
        </div>
      </div>

      {/* ---------- Items ---------- */}
      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: isGst ? '10px' : undefined }}>
        <colgroup>
          <col style={{ width: isGst ? '26px' : '30px' }} />
          <col />
          <col style={{ width: isGst ? '56px' : '60px' }} />
          <col style={{ width: isGst ? '34px' : '42px' }} />
          <col style={{ width: isGst ? '42px' : '52px' }} />
          <col style={{ width: isGst ? '50px' : '58px' }} />
          <col style={{ width: isGst ? '34px' : '42px' }} />
          <col style={{ width: isGst ? '62px' : '70px' }} />
          <col style={{ width: isGst ? '72px' : '86px' }} />
          {isGst && <col style={{ width: '70px' }} />}
          {isGst && <col style={{ width: '76px' }} />}
        </colgroup>
        <thead>
          <tr>
            <th style={{ ...th, borderLeft: 0, textAlign: 'center' }}>Sr.</th>
            <th style={th}>Description of Goods</th>
            <th style={{ ...th, textAlign: 'center' }}>{isGst ? 'HSN/SAC' : 'Code'}</th>
            <th style={thR}>Taka</th>
            <th style={thR}>Pcs</th>
            <th style={thR}>Meters</th>
            <th style={th}>Unit</th>
            <th style={thR}>Rate</th>
            <th style={thR}>{isGst ? 'Taxable' : 'Amount'}</th>
            {isGst && <th style={thR}>GST</th>}
            {isGst && <th style={thR}>Amount</th>}
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => {
            const meters = isMeterUnit(item.unit);
            const qty = Number(item.quantity || 0);
            return (
              <tr key={item.id ?? idx}>
                <td style={{ ...td, borderLeft: 0, textAlign: 'center', color: C.label }}>{idx + 1}</td>
                <td style={td}>
                  <div style={{ fontWeight: 600, color: C.ink }}>{item.description}</div>
                  {Number(item.discount_amount || 0) > 0 && (
                    <div style={{ fontSize: '9px', color: C.label }}>
                      Discount {Number(item.discount_percent || 0) > 0 ? `${plain(item.discount_percent)}% ` : ''}(−{money(item.discount_amount)})
                    </div>
                  )}
                </td>
                <td style={{ ...td, textAlign: 'center' }}>{item.hsn_code || ''}</td>
                <td style={tdR}></td>
                <td style={tdR}>{meters ? '' : plain(qty)}</td>
                <td style={tdR}>{meters ? plain(qty, 3) : ''}</td>
                <td style={td}>{item.unit || ''}</td>
                <td style={tdR}>{money(item.rate)}</td>
                <td style={{ ...tdR, fontWeight: isGst ? 400 : 600, color: C.ink }}>{money(item.amount)}</td>
                {isGst && (
                  <td style={tdR}>
                    <div>{money(lineTax(item))}</div>
                    <div style={{ fontSize: '8.5px', color: C.label }}>({plain(item.tax_rate, Number.isInteger(Number(item.tax_rate)) ? 0 : 2)}%)</div>
                  </td>
                )}
                {isGst && (
                  <td style={{ ...tdR, fontWeight: 600, color: C.ink }}>{money(Number(item.amount || 0) + lineTax(item))}</td>
                )}
              </tr>
            );
          })}
          {/* Filler keeps the column rules running down the page like a printed bill book */}
          <tr style={{ height: `${Math.max(40, (isGst ? 170 : 255) - items.length * 24)}px` }}>
            {Array.from({ length: isGst ? 11 : 9 }, (_, i) => (
              <td key={i} style={i === 0 ? { ...td, borderLeft: 0 } : td} />
            ))}
          </tr>
          <tr>
            <td colSpan={3} style={{ ...tfoot, borderLeft: 0, color: C.text }}>
              Total
              <span style={{ fontWeight: 400, color: C.label }}>
                {`   ·   Credit Days: ${creditDays}`}
                {bill.due_date ? `   ·   Due: ${formatDate(bill.due_date)}` : ''}
              </span>
            </td>
            <td style={{ ...tfoot, ...NUM }}></td>
            <td style={{ ...tfoot, ...NUM }}>{plain(totalPcs)}</td>
            <td style={{ ...tfoot, ...NUM }}>{plain(totalMeters, 3)}</td>
            {isGst ? (
              <>
                <td colSpan={2} style={tfoot}></td>
                <td style={{ ...tfoot, ...NUM }}>{money(totalItemTaxable)}</td>
                <td style={{ ...tfoot, ...NUM }}>{money(totalLineTax)}</td>
                <td style={{ ...tfoot, ...NUM }}>{money(totalLineAmount)}</td>
              </>
            ) : (
              <td colSpan={3} style={{ ...tfoot, textAlign: 'right', fontWeight: 600, color: C.label }}>
                {String(bill.status || '').toUpperCase()}
                {bill.payment_mode ? ` · ${bill.payment_mode}` : ''}
              </td>
            )}
          </tr>
        </tbody>
      </table>

      {/* ---------- Note + bank | tax summary ---------- */}
      <div style={{ display: 'flex', borderTop: FRAME }}>
        <div style={{ width: '58%', borderRight: RULE, padding: '6px 8px' }}>
          <div style={{ fontSize: '8.5px', fontWeight: 700, letterSpacing: '0.12em', color: C.label, textTransform: 'uppercase' }}>
            Note
          </div>
          <div style={{ minHeight: '20px', whiteSpace: 'pre-line' }}>{bill.notes || ''}</div>
          {(organization?.bank_name || organization?.upi_id) && (
            <>
              <div
                style={{
                  fontSize: '8.5px',
                  fontWeight: 700,
                  letterSpacing: '0.12em',
                  color: C.label,
                  textTransform: 'uppercase',
                  margin: '6px 0 2px',
                }}
              >
                Bank Details
              </div>
              {organization?.bank_name && <Field label="Bank" value={organization.bank_name} labelWidth={70} strong />}
              {organization?.bank_account_no && <Field label="A/c No." value={organization.bank_account_no} labelWidth={70} strong />}
              {organization?.bank_ifsc && <Field label="IFSC Code" value={organization.bank_ifsc} labelWidth={70} strong />}
              {organization?.bank_branch && <Field label="Branch" value={organization.bank_branch} labelWidth={70} />}
              {organization?.upi_id && <Field label="UPI ID" value={organization.upi_id} labelWidth={70} />}
            </>
          )}
        </div>
        <div style={{ width: '42%' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              {Number(bill.invoice_discount_amount || 0) > 0 &&
                summaryRow('Invoice Discount (−)', '', money(bill.invoice_discount_amount))}
              {summaryRow(isGst ? 'Taxable Amount' : 'Sub Total', '', money(taxable))}
              {isGst && (
                <>
                  {!isInterstate &&
                    summaryRow('SGST', sgstRate !== null ? `${plain(sgstRate)}%` : '', money(bill.sgst_amount))}
                  {!isInterstate &&
                    summaryRow('CGST', cgstRate !== null ? `${plain(cgstRate)}%` : '', money(bill.cgst_amount))}
                  {isInterstate &&
                    summaryRow('IGST', igstRate !== null ? `${plain(igstRate)}%` : '', money(bill.igst_amount))}
                  {summaryRow('Total Tax', '', money(bill.tax_amount))}
                </>
              )}
              {summaryRow('Round Off (+/−)', '', money(bill.round_off))}
              <tr style={{ borderTop: FRAME, color: C.ink }}>
                <td colSpan={2} style={{ padding: '7px 8px', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', fontSize: '10px' }}>
                  {isCredit ? 'Note Amount' : 'Invoice Amount'}
                </td>
                <td style={{ padding: '7px 8px', fontWeight: 700, fontSize: '13px', ...NUM }}>₹ {money(bill.total_amount)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* ---------- Amount in words ---------- */}
      <div style={{ borderTop: RULE, padding: '6px 8px', background: C.brandSoft, display: 'flex', gap: '8px' }}>
        <span style={{ color: C.label, flexShrink: 0 }}>Amount in words:</span>
        <span style={{ fontWeight: 700, color: C.ink }}>{amountToIndianRupeesWords(Number(bill.total_amount || 0))}</span>
      </div>

      {/* ---------- HSN-wise tax summary ---------- */}
      {isGst && hsnRows.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse', borderTop: FRAME, fontSize: '9.5px' }}>
          <thead>
            <tr>
              <th rowSpan={2} style={{ ...th, borderLeft: 0, borderBottom: RULE, verticalAlign: 'middle' }}>HSN/SAC</th>
              <th rowSpan={2} style={{ ...thR, borderBottom: RULE, verticalAlign: 'middle' }}>Taxable Amount</th>
              {isInterstate ? (
                <th colSpan={2} style={{ ...th, borderBottom: RULE, textAlign: 'center' }}>IGST</th>
              ) : (
                <>
                  <th colSpan={2} style={{ ...th, borderBottom: RULE, textAlign: 'center' }}>CGST</th>
                  <th colSpan={2} style={{ ...th, borderBottom: RULE, textAlign: 'center' }}>SGST</th>
                </>
              )}
              <th rowSpan={2} style={{ ...thR, borderBottom: RULE, verticalAlign: 'middle' }}>Total Tax</th>
            </tr>
            <tr>
              {(isInterstate ? ['Rate', 'Amount'] : ['Rate', 'Amount', 'Rate', 'Amount']).map((h, i) => (
                <th key={i} style={{ ...thR, borderBottom: RULE, padding: '2px 6px', fontWeight: 600 }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {hsnRows.map((row) => {
              const cells = isInterstate
                ? [`${plain(row.igstRate)}%`, money(row.igst)]
                : [`${plain(row.cgstRate)}%`, money(row.cgst), `${plain(row.sgstRate)}%`, money(row.sgst)];
              return (
                <tr key={`${row.hsn}-${row.cgstRate}-${row.igstRate}`}>
                  <td style={{ ...td, borderLeft: 0, borderBottom: RULE, padding: '2px 6px' }}>{row.hsn}</td>
                  <td style={{ ...tdR, borderBottom: RULE, padding: '2px 6px' }}>{money(row.taxable)}</td>
                  {cells.map((c, i) => (
                    <td key={i} style={{ ...tdR, borderBottom: RULE, padding: '2px 6px' }}>
                      {c}
                    </td>
                  ))}
                  <td style={{ ...tdR, borderBottom: RULE, padding: '2px 6px', fontWeight: 600 }}>
                    {money(row.cgst + row.sgst + row.igst)}
                  </td>
                </tr>
              );
            })}
            <tr style={{ fontWeight: 700 }}>
              <td style={{ ...td, borderLeft: 0, padding: '2px 6px' }}>Total</td>
              <td style={{ ...tdR, padding: '2px 6px' }}>{money(hsnRows.reduce((a, r) => a + r.taxable, 0))}</td>
              {isInterstate ? (
                <>
                  <td style={{ ...tdR, padding: '2px 6px' }} />
                  <td style={{ ...tdR, padding: '2px 6px' }}>{money(hsnRows.reduce((a, r) => a + r.igst, 0))}</td>
                </>
              ) : (
                <>
                  <td style={{ ...tdR, padding: '2px 6px' }} />
                  <td style={{ ...tdR, padding: '2px 6px' }}>{money(hsnRows.reduce((a, r) => a + r.cgst, 0))}</td>
                  <td style={{ ...tdR, padding: '2px 6px' }} />
                  <td style={{ ...tdR, padding: '2px 6px' }}>{money(hsnRows.reduce((a, r) => a + r.sgst, 0))}</td>
                </>
              )}
              <td style={{ ...tdR, padding: '2px 6px' }}>{money(totalLineTax)}</td>
            </tr>
          </tbody>
        </table>
      )}

      {/* ---------- Deliver to | paid details ---------- */}
      <div style={{ display: 'flex', borderTop: FRAME }}>
        <div style={{ width: '58%', borderRight: RULE }}>
          <div style={sectionBar}>Deliver To</div>
          <div style={{ padding: '5px 8px 6px' }}>
            <Field label="Party" value={partyName} labelWidth={58} strong />
            <Field label="Address" value={bill.billing_address || ''} labelWidth={58} />
            <div style={{ display: 'flex' }}>
              <div style={{ width: '55%' }}>
                <Field label="City" value={bill.billing_city || ''} labelWidth={58} />
                {isGst && <Field label="GSTIN" value={bill.party_gstin || ''} labelWidth={58} />}
              </div>
              <div style={{ width: '45%' }}>
                <Field label="State" value={partyState} labelWidth={44} />
              </div>
            </div>
          </div>
        </div>
        <div style={{ width: '42%' }}>
          <div style={sectionBar}>Payment Details</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              {[
                ['Mode', bill.payment_mode || ''],
                ['Paid Amount', `₹ ${money(bill.paid_amount)}`],
                ['Balance Due', `₹ ${money(bill.balance_amount)}`],
                ['Ref No', bill.reference_no || ''],
              ].map(([label, value], i, rows) => (
                <tr key={label}>
                  <td style={{ padding: '4px 8px', color: C.label, width: '90px', borderBottom: i < rows.length - 1 ? RULE : 0, lineHeight: 1.5 }}>
                    {label}
                  </td>
                  <td style={{ padding: '4px 8px', fontWeight: 600, color: C.ink, borderBottom: i < rows.length - 1 ? RULE : 0, ...NUM }}>
                    {value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ---------- Terms | receiver | signatory ---------- */}
      <div style={{ display: 'flex', borderTop: FRAME, minHeight: '116px' }}>
        <div style={{ width: '46%', borderRight: RULE }}>
          <div style={sectionBar}>Terms &amp; Conditions</div>
          <div style={{ padding: '5px 8px 6px' }}>
            <div style={{ fontWeight: 700, color: C.ink }}>
              {jurisdiction ? `Subject to ${jurisdiction} jurisdiction only. ` : ''}E. &amp; O.E.
            </div>
            {terms && (
              <div style={{ fontSize: '9px', color: C.label, whiteSpace: 'pre-line', marginTop: '2px', lineHeight: 1.5 }}>{terms}</div>
            )}
          </div>
        </div>
        <div
          style={{
            width: '20%',
            borderRight: RULE,
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
            padding: '6px',
          }}
        >
          <div style={{ borderTop: `1px solid ${C.label}`, width: '100%', textAlign: 'center', paddingTop: '3px', color: C.label, fontSize: '9.5px' }}>
            Receiver's Signature
          </div>
        </div>
        <div
          style={{
            width: '34%',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '8px 10px 6px',
          }}
        >
          <div style={{ fontWeight: 700, color: C.brand, fontSize: '11px', textAlign: 'center' }}>For {orgName}</div>
          {isSafeRasterImageUri(signature) ? (
            <img src={signature} alt="Authorized Signatory" style={{ maxHeight: '44px', maxWidth: '100%', objectFit: 'contain' }} />
          ) : null}
          <div style={{ borderTop: `1px solid ${C.label}`, width: '100%', textAlign: 'center', paddingTop: '3px', color: C.label, fontSize: '9.5px' }}>
            Authorized Signatory
          </div>
        </div>
      </div>

      <div style={{ borderTop: RULE, textAlign: 'center', fontSize: '8.5px', color: C.label, padding: '3px 8px' }}>
        {isGst ? 'Certified that the particulars given above are true and correct.' : 'This is a computer-generated bill.'}
      </div>
    </div>
  );
});
