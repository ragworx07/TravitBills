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


/* ---------- Professional black & white theme (inline styles so screen, print and PDF match) ---------- */

const INK = '#000000';
const MUTED = '#3f3f3f';
const SHADE = '#e9e9e9';
const LINE = `1px solid ${INK}`;
const HAIRLINE = '1px solid #9a9a9a';
const FONT = '"Segoe UI", "DejaVu Sans", Roboto, Arial, sans-serif';
const NUM: CSSProperties = { fontVariantNumeric: 'tabular-nums', textAlign: 'right', whiteSpace: 'nowrap' };
const MIN_ITEM_ROWS = 12;

const box: CSSProperties = { border: LINE };
const heading: CSSProperties = { fontWeight: 700, fontSize: '10px', letterSpacing: '0.04em', textTransform: 'uppercase' };

function Line({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div>
      <span style={{ fontWeight: 700 }}>{label}:</span> {children}
    </div>
  );
}

interface PartyBlock {
  name: string;
  attn?: string | null;
  address?: string | null;
  cityLine?: string | null;
  gstin?: string | null;
  state?: string | null;
}

function initials(name: string) {
  const words = name.replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'B';
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words
    .slice(0, 3)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

/** Round black-and-white badge built from the company's initials, used when no logo is uploaded. */
function Monogram({ name }: { name: string }) {
  return (
    <div
      style={{
        width: '74px',
        height: '74px',
        flexShrink: 0,
        borderRadius: '50%',
        border: '3px solid #000',
        boxShadow: 'inset 0 0 0 2px #fff, inset 0 0 0 3px #000',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
      }}
    >
      <div style={{ fontSize: '19px', fontWeight: 800, lineHeight: 1.2 }}>{initials(name)}</div>
      <div style={{ width: '44px', borderTop: '1px solid #000', margin: '2px 0' }} />
      <div style={{ fontSize: '6px', letterSpacing: '0.06em', lineHeight: 1.3, maxWidth: '58px', overflow: 'hidden' }}>
        {name.split(/\s+/).slice(1).join(' ').toUpperCase() || 'INVOICE'}
      </div>
    </div>
  );
}

/** Keeps only the label/value pairs that have a value. */
function optional(rows: [string, string | null | undefined][]): [string, string][] {
  return rows.filter((row): row is [string, string] => Boolean(row[1]));
}

function rateLabel(rate: number | undefined | null) {
  const r = Number(rate || 0);
  return `${Number.isInteger(r) ? r : r.toFixed(2)}%`;
}

export const InvoicePDF = forwardRef<HTMLDivElement, InvoicePDFProps>(function InvoicePDF(
  { bill, organization },
  ref,
) {
  const orgName = organization?.company_name || 'Business ERP';
  const orgLine1 = [organization?.address_line1, organization?.address_line2].filter(Boolean).join(', ');
  const orgLine2 = [organization?.city, [organization?.state, organization?.pincode].filter(Boolean).join(' – ')]
    .filter(Boolean)
    .join(', ');

  const isGst = Boolean(bill.is_gst && bill.doc_type !== 'non_gst_bill');
  const isCredit = bill.doc_type === 'credit_note';
  const docHeading = isCredit ? 'Credit Note' : isGst ? 'Tax Invoice' : 'Bill of Supply';
  const isInterstate =
    bill.supply_type === 'inter_state' || bill.supply_type === 'interstate' || Number(bill.igst_amount || 0) > 0;

  const supplierState = [organization?.state, organization?.state_code ? `(${organization.state_code})` : '']
    .filter(Boolean)
    .join(' ');
  const placeOfSupply = bill.place_of_supply || organization?.state || '';
  const partyName = bill.company_name || bill.client_name;
  const partyAttn = bill.company_name && bill.company_name !== bill.client_name ? bill.client_name : null;
  const partyCityLine = [bill.billing_city, bill.billing_pincode].filter(Boolean).join(' – ');
  const signature = bill.signature_image || organization?.signature_image;
  const logo = organization?.logo_image;

  const billTo: PartyBlock = {
    name: partyName,
    attn: partyAttn,
    address: bill.billing_address,
    cityLine: partyCityLine,
    gstin: bill.party_gstin,
    state: bill.place_of_supply,
  };
  const hasShipTo = Boolean(bill.shipping_name || bill.shipping_address || bill.shipping_city);
  const shipTo: PartyBlock = hasShipTo
    ? {
        name: bill.shipping_name || partyName,
        address: bill.shipping_address,
        cityLine: [bill.shipping_city, bill.shipping_pincode].filter(Boolean).join(' – '),
        gstin: bill.shipping_gstin,
        state: bill.shipping_state,
      }
    : billTo;
  const terms = bill.terms_and_conditions || organization?.default_terms || '';

  const items = bill.items || [];
  const lineTax = (it: (typeof items)[number]) =>
    Number(it.cgst_amount || 0) + Number(it.sgst_amount || 0) + Number(it.igst_amount || 0);
  const totalQty = items.reduce((a, it) => a + Number(it.quantity || 0), 0);
  const totalTaxable = items.reduce((a, it) => a + Number(it.amount || 0), 0);
  const totalTax = items.reduce((a, it) => a + lineTax(it), 0);
  const totalAmount = totalTaxable + totalTax;
  const fillerRows = Math.max(0, MIN_ITEM_ROWS - items.length);
  const colCount = isGst ? 10 : 7;

  /* Table cell styles */
  const th: CSSProperties = {
    border: LINE,
    background: SHADE,
    fontWeight: 700,
    fontSize: '9.5px',
    padding: '5px 4px',
    textAlign: 'center',
    verticalAlign: 'middle',
    lineHeight: 1.3,
  };
  const td: CSSProperties = {
    borderLeft: LINE,
    borderRight: LINE,
    borderBottom: HAIRLINE,
    padding: '4px 5px',
    verticalAlign: 'top',
    lineHeight: 1.4,
  };
  const tdNum: CSSProperties = { ...td, ...NUM };
  const tdC: CSSProperties = { ...td, textAlign: 'center' };
  const tot: CSSProperties = { border: LINE, background: SHADE, fontWeight: 700, padding: '5px 5px', lineHeight: 1.4 };

  const sumRow = (label: string, value: string, strong = false) => (
    <tr key={label}>
      <td style={{ borderBottom: LINE, borderRight: LINE, padding: '5px 8px', fontWeight: 700 }}>{label}</td>
      <td style={{ borderBottom: LINE, padding: '5px 8px', fontWeight: strong ? 700 : 400, ...NUM }}>{value}</td>
    </tr>
  );

  const paid = Number(bill.paid_amount || 0);

  return (
    <div
      ref={ref}
      style={{
        backgroundColor: '#ffffff',
        color: INK,
        fontFamily: FONT,
        fontSize: '10.5px',
        lineHeight: 1.45,
        border: '1.5px solid #000',
        padding: '14px',
        maxWidth: `${PAGE_WIDTH_PX}px`,
        margin: '0 auto',
      }}
    >
      {/* ---------- Title ---------- */}
      <div
        style={{
          border: '1.5px solid #000',
          background: SHADE,
          textAlign: 'center',
          fontSize: '19px',
          fontWeight: 800,
          letterSpacing: '0.08em',
          padding: '6px 0',
          lineHeight: 1.3,
        }}
      >
        {docHeading.toUpperCase()}
        {bill.status === 'cancelled' && <span style={{ fontSize: '12px', marginLeft: '10px' }}>(CANCELLED)</span>}
      </div>
      <div style={{ textAlign: 'right', fontStyle: 'italic', fontSize: '9.5px', color: MUTED, margin: '2px 0 4px' }}>
        Original for Recipient
      </div>

      {/* ---------- Supplier | invoice meta ---------- */}
      <div style={{ display: 'flex', gap: '10px' }}>
        <div style={{ ...box, flex: '1 1 0', display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 12px' }}>
          {isSafeRasterImageUri(logo) ? (
            <img src={logo} alt={orgName} style={{ width: '80px', height: '80px', objectFit: 'contain', flexShrink: 0 }} />
          ) : (
            <Monogram name={orgName} />
          )}
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: '20px', fontWeight: 800, letterSpacing: '0.02em', lineHeight: 1.25 }}>{orgName.toUpperCase()}</div>
            {organization?.trade_name && organization.trade_name !== orgName && (
              <div style={{ fontStyle: 'italic', color: MUTED }}>{organization.trade_name}</div>
            )}
            {orgLine1 && <div>{orgLine1}</div>}
            {orgLine2 && <div>{orgLine2}</div>}
            {isGst && <Line label="GSTIN">{organization?.gstin || 'Not configured'}</Line>}
            {organization?.pan && <Line label="PAN">{organization.pan}</Line>}
            {organization?.phone && <Line label="Phone">{organization.phone}</Line>}
            {organization?.email && <Line label="Email">{organization.email}</Line>}
          </div>
        </div>

        <div style={{ ...box, width: '42%', padding: '4px 10px' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              {(
                [
                  [isCredit ? 'Note No.' : 'Invoice No.', bill.bill_number],
                  [isCredit ? 'Note Date' : 'Invoice Date', formatDate(bill.bill_date)],
                  ['Due Date', bill.due_date ? formatDate(bill.due_date) : '—'],
                  ['Supplier State', supplierState || '—'],
                  ['Place of Supply', placeOfSupply || '—'],
                  ...optional([
                    ['Reference No.', bill.reference_no],
                    ['Transport', bill.transport_name],
                    ['Vehicle No.', bill.vehicle_number],
                    ['e-Way Bill No.', bill.eway_bill_no],
                  ]),
                  ['Reverse Charge', bill.reverse_charge ? 'Yes' : 'No'],
                ] as [string, string][]
              ).map(([label, value], i, rows) => (
                <tr key={label}>
                  <td
                    style={{
                      padding: '4px 0',
                      fontWeight: 700,
                      width: '44%',
                      borderBottom: i < rows.length - 1 ? HAIRLINE : 0,
                    }}
                  >
                    {label}
                  </td>
                  <td style={{ padding: '4px 0', borderBottom: i < rows.length - 1 ? HAIRLINE : 0 }}>{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ---------- Bill to | Ship to ---------- */}
      <div style={{ ...box, display: 'flex', marginTop: '12px' }}>
        {(
          [
            ['Bill To (Buyer)', billTo],
            ['Ship To (Consignee)', shipTo],
          ] as const
        ).map(([title, party], i) => (
          <div key={title} style={{ flex: '1 1 0', padding: '6px 10px 8px', borderLeft: i === 1 ? LINE : 0 }}>
            <div style={heading}>{title}</div>
            <div style={{ fontWeight: 700 }}>{party.name}</div>
            {party.attn && <div>Attn: {party.attn}</div>}
            {party.address && <div>{party.address}</div>}
            {party.cityLine && <div>{party.cityLine}</div>}
            {isGst && <Line label="GSTIN">{party.gstin || 'Unregistered'}</Line>}
            {party.state && <Line label="State">{party.state}</Line>}
          </div>
        ))}
      </div>

      {/* ---------- Items ---------- */}
      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', marginTop: '12px', fontSize: '10px' }}>
        <colgroup>
          <col style={{ width: '24px' }} />
          <col />
          <col style={{ width: '56px' }} />
          <col style={{ width: '42px' }} />
          <col style={{ width: '38px' }} />
          <col style={{ width: '70px' }} />
          <col style={{ width: '78px' }} />
          {isGst && <col style={{ width: '36px' }} />}
          {isGst && <col style={{ width: '66px' }} />}
          {isGst && <col style={{ width: '80px' }} />}
        </colgroup>
        <thead>
          <tr>
            <th style={th}>#</th>
            <th style={th}>Description of Goods / Services</th>
            <th style={th}>HSN / SAC</th>
            <th style={th}>Qty</th>
            <th style={th}>Unit</th>
            <th style={th}>Rate (₹)</th>
            <th style={th}>{isGst ? 'Taxable Value (₹)' : 'Amount (₹)'}</th>
            {isGst && <th style={th}>GST %</th>}
            {isGst && <th style={th}>GST (₹)</th>}
            {isGst && <th style={th}>Amount (₹)</th>}
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => (
            <tr key={item.id ?? idx}>
              <td style={tdC}>{idx + 1}</td>
              <td style={td}>
                <div>{item.description}</div>
                {Number(item.discount_amount || 0) > 0 && (
                  <div style={{ fontSize: '8.5px', color: MUTED }}>
                    Discount {Number(item.discount_percent || 0) > 0 ? `${rateLabel(item.discount_percent)} ` : ''}(−₹
                    {money(item.discount_amount)})
                  </div>
                )}
              </td>
              <td style={tdC}>{item.hsn_code || ''}</td>
              <td style={tdC}>{Number(item.quantity || 0)}</td>
              <td style={tdC}>{item.unit || ''}</td>
              <td style={tdNum}>{money(item.rate)}</td>
              <td style={tdNum}>{money(item.amount)}</td>
              {isGst && <td style={tdC}>{rateLabel(item.tax_rate)}</td>}
              {isGst && <td style={tdNum}>{money(lineTax(item))}</td>}
              {isGst && <td style={tdNum}>{money(Number(item.amount || 0) + lineTax(item))}</td>}
            </tr>
          ))}
          {Array.from({ length: fillerRows }, (_, r) => (
            <tr key={`blank-${r}`} style={{ height: '20px' }}>
              {Array.from({ length: colCount }, (_, c) => (
                <td key={c} style={td} />
              ))}
            </tr>
          ))}
          <tr>
            <td style={tot} />
            <td style={tot}>Total</td>
            <td style={tot} />
            <td style={{ ...tot, textAlign: 'center' }}>{totalQty}</td>
            <td style={tot} />
            <td style={tot} />
            <td style={{ ...tot, ...NUM }}>{money(totalTaxable)}</td>
            {isGst && <td style={tot} />}
            {isGst && <td style={{ ...tot, ...NUM }}>{money(totalTax)}</td>}
            {isGst && <td style={{ ...tot, ...NUM }}>{money(totalAmount)}</td>}
          </tr>
        </tbody>
      </table>

      {/* ---------- Words + bank | totals ---------- */}
      <div style={{ display: 'flex', gap: '12px', marginTop: '12px', alignItems: 'flex-start' }}>
        <div style={{ ...box, flex: '1 1 0', padding: '7px 10px' }}>
          <div style={heading}>Amount in Words</div>
          <div style={{ fontStyle: 'italic' }}>Rupees {amountToIndianRupeesWords(Number(bill.total_amount || 0))}</div>
          {(organization?.bank_name || organization?.bank_account_no || organization?.upi_id) && (
            <>
              <div style={{ ...heading, marginTop: '8px' }}>Bank Details</div>
              {organization?.bank_name && <Line label="Bank Name">{organization.bank_name}</Line>}
              <Line label="Account Name">{orgName.toUpperCase()}</Line>
              {organization?.bank_account_no && <Line label="Account No.">{organization.bank_account_no}</Line>}
              {(organization?.bank_ifsc || organization?.bank_branch) && (
                <div>
                  {organization?.bank_ifsc && (
                    <>
                      <span style={{ fontWeight: 700 }}>IFSC:</span> {organization.bank_ifsc}
                    </>
                  )}
                  {organization?.bank_ifsc && organization?.bank_branch && <span>{'  |  '}</span>}
                  {organization?.bank_branch && (
                    <>
                      <span style={{ fontWeight: 700 }}>Branch:</span> {organization.bank_branch}
                    </>
                  )}
                </div>
              )}
              {organization?.upi_id && <Line label="UPI ID">{organization.upi_id}</Line>}
            </>
          )}
          {bill.notes && (
            <>
              <div style={{ ...heading, marginTop: '8px' }}>Notes</div>
              <div style={{ whiteSpace: 'pre-line' }}>{bill.notes}</div>
            </>
          )}
        </div>

        <div style={{ width: '44%' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', border: LINE }}>
            <tbody>
              {Number(bill.invoice_discount_amount || 0) > 0 &&
                sumRow('Invoice Discount', `− ₹ ${money(bill.invoice_discount_amount)}`)}
              {sumRow(isGst ? 'Taxable Value' : 'Sub Total', `₹ ${money(bill.subtotal)}`)}
              {isGst && sumRow('CGST', `₹ ${money(bill.cgst_amount)}`)}
              {isGst && sumRow('SGST / UTGST', `₹ ${money(bill.sgst_amount)}`)}
              {isGst && sumRow('IGST', `₹ ${money(bill.igst_amount)}`)}
              {sumRow('Round Off', `₹ ${money(bill.round_off)}`)}
              <tr style={{ background: SHADE }}>
                <td style={{ borderRight: LINE, borderTop: '1.5px solid #000', padding: '7px 8px', fontWeight: 800, fontSize: '13px' }}>
                  {isCredit ? 'NOTE TOTAL' : 'GRAND TOTAL'}
                </td>
                <td style={{ borderTop: '1.5px solid #000', padding: '7px 8px', fontWeight: 800, fontSize: '14px', ...NUM }}>
                  ₹ {money(bill.total_amount)}
                </td>
              </tr>
              {paid > 0 && sumRow('Amount Paid', `₹ ${money(paid)}`)}
              {paid > 0 && sumRow('Balance Due', `₹ ${money(bill.balance_amount)}`, true)}
            </tbody>
          </table>
          {isGst && (
            <div style={{ textAlign: 'right', fontStyle: 'italic', fontSize: '9px', color: MUTED, marginTop: '2px' }}>
              {isInterstate ? 'Inter-state supply: IGST' : 'Intra-state supply: CGST + SGST'}
            </div>
          )}
        </div>
      </div>

      {/* ---------- Terms | signatory ---------- */}
      <div style={{ display: 'flex', gap: '12px', marginTop: '14px', alignItems: 'stretch' }}>
        <div style={{ ...box, flex: '1 1 0', padding: '7px 10px' }}>
          <div style={heading}>Terms &amp; Conditions</div>
          {terms ? (
            <div style={{ fontSize: '9.5px', whiteSpace: 'pre-line' }}>{terms}</div>
          ) : (
            <div style={{ fontSize: '9.5px' }}>
              {organization?.city ? `Subject to ${organization.city} jurisdiction only. ` : ''}E. &amp; O.E.
            </div>
          )}
        </div>
        <div
          style={{
            ...box,
            width: '36%',
            minHeight: '84px',
            padding: '7px 10px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
          }}
        >
          <div style={{ fontWeight: 700 }}>For {orgName.toUpperCase()}</div>
          {isSafeRasterImageUri(signature) ? (
            <img src={signature} alt="Authorised Signatory" style={{ maxHeight: '40px', maxWidth: '100%', objectFit: 'contain' }} />
          ) : null}
          <div style={{ color: MUTED }}>Authorised Signatory</div>
        </div>
      </div>

      <div style={{ textAlign: 'center', fontStyle: 'italic', fontSize: '9.5px', color: MUTED, marginTop: '10px' }}>
        This is a computer-generated invoice.
      </div>
    </div>
  );
});
