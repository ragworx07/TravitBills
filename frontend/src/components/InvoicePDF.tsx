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

export async function downloadInvoicePdf(element: HTMLElement, filename: string) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);
  const canvas = await html2canvas(element, {
    scale: 2,
    useCORS: true,
    backgroundColor: '#ffffff',
  });
  const imgData = canvas.toDataURL('image/png');
  const pdf = new jsPDF('p', 'mm', 'a4');
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 8;
  const maxWidth = pageWidth - margin * 2;
  const imgHeight = (canvas.height * maxWidth) / canvas.width;

  let heightLeft = imgHeight;
  let position = margin;

  pdf.addImage(imgData, 'PNG', margin, position, maxWidth, imgHeight);
  heightLeft -= pageHeight - margin * 2;

  while (heightLeft > 0) {
    position = heightLeft - imgHeight + margin;
    pdf.addPage();
    pdf.addImage(imgData, 'PNG', margin, position, maxWidth, imgHeight);
    heightLeft -= pageHeight - margin * 2;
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
    body { margin: 0; padding: 0; font-family: Arial, Helvetica, sans-serif; color: #000; background: #fff; }
    table { width: 100%; border-collapse: collapse; }
    @page { size: A4; margin: 8mm; }
  </style>
</head>
<body>${element.outerHTML}</body>
</html>`;
  return printHtmlDocument(html);
}

/* ---------- Layout helpers (inline styles so html2canvas and print match) ---------- */

const LINE = '1px solid #000';
const BAR_BG = '#d9d9d9';

const cell: CSSProperties = { border: LINE, padding: '3px 5px', verticalAlign: 'top' };
const bar: CSSProperties = {
  background: BAR_BG,
  borderTop: LINE,
  borderBottom: LINE,
  textAlign: 'center',
  fontWeight: 700,
  padding: '2px 0',
};

function Field({ label, value, labelWidth = 92, bold = false }: { label: string; value?: ReactNode; labelWidth?: number; bold?: boolean }) {
  return (
    <div style={{ display: 'flex', minHeight: '17px' }}>
      <span style={{ width: `${labelWidth}px`, flexShrink: 0 }}>{label}</span>
      <span style={{ fontWeight: bold ? 700 : 600 }}>: {value ?? ''}</span>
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
    organization?.email && `Email - ${organization.email}`,
    organization?.phone && `Ph - ${organization.phone}`,
  ]
    .filter(Boolean)
    .join(' / ');

  const isGst = Boolean(bill.is_gst && bill.doc_type !== 'non_gst_bill');
  const docHeading =
    bill.doc_type === 'credit_note'
      ? 'CREDIT NOTE'
      : isGst
        ? 'TAX INVOICE'
        : 'BILL OF SUPPLY / CASH MEMO (NON-GST)';

  const orgStateCode = [organization?.state_code, organization?.state].filter(Boolean).join('-');
  const partyName = bill.company_name || bill.client_name;
  const partyAttn = bill.company_name && bill.company_name !== bill.client_name ? bill.client_name : null;
  const partyState = bill.place_of_supply || '';
  const placeOfSupply = bill.place_of_supply || organization?.state || '';

  const items = bill.items || [];
  const isMeterUnit = (unit?: string | null) => METER_UNITS.test(String(unit || '').trim());
  const totalPcs = items.reduce((acc, it) => acc + (isMeterUnit(it.unit) ? 0 : Number(it.quantity || 0)), 0);
  const totalMeters = items.reduce((acc, it) => acc + (isMeterUnit(it.unit) ? Number(it.quantity || 0) : 0), 0);

  const taxable = Number(bill.subtotal || 0);
  const cgstRate = uniformRate(items.map((it) => it.cgst_rate));
  const sgstRate = uniformRate(items.map((it) => it.sgst_rate));
  const igstRate = uniformRate(items.map((it) => it.igst_rate));
  const creditDays = daysBetween(bill.bill_date, bill.due_date);
  const jurisdiction = organization?.city ? organization.city.toUpperCase() : '';
  const terms = bill.terms_and_conditions || organization?.default_terms || '';
  const signature = bill.signature_image || organization?.signature_image;

  const th: CSSProperties = { ...cell, fontWeight: 700, textAlign: 'right', borderTop: 0 };
  const td: CSSProperties = { borderLeft: LINE, borderRight: LINE, padding: '2px 5px', verticalAlign: 'top' };
  const tdR: CSSProperties = { ...td, textAlign: 'right' };

  const summaryRow = (label: ReactNode, rate: ReactNode, amount: ReactNode, strong = false) => (
    <tr>
      <td style={{ ...cell, borderLeft: 0, fontWeight: strong ? 700 : 600 }}>{label}</td>
      <td style={{ ...cell, textAlign: 'right', width: '58px' }}>{rate}</td>
      <td style={{ ...cell, borderRight: 0, textAlign: 'right', width: '92px', fontWeight: strong ? 700 : 600 }}>{amount}</td>
    </tr>
  );

  return (
    <div
      ref={ref}
      style={{
        backgroundColor: '#ffffff',
        color: '#000000',
        fontFamily: 'Arial, Helvetica, sans-serif',
        fontSize: '11px',
        lineHeight: 1.35,
        border: '1.5px solid #000',
      }}
    >
      {/* Firm header */}
      <div style={{ textAlign: 'center', padding: '8px 8px 4px' }}>
        <div style={{ fontSize: '24px', fontWeight: 800, letterSpacing: '0.02em' }}>{orgName.toUpperCase()}</div>
        {organization?.trade_name && organization.trade_name !== orgName && (
          <div style={{ fontWeight: 600 }}>({organization.trade_name})</div>
        )}
        {orgAddress && <div style={{ fontWeight: 700, marginTop: '4px' }}>{orgAddress.toUpperCase()}</div>}
        {contactLine && <div style={{ fontWeight: 600 }}>{contactLine}</div>}
      </div>
      <div style={bar}>
        {docHeading}
        {bill.status === 'cancelled' && <span style={{ color: '#b91c1c', marginLeft: '10px' }}>(CANCELLED)</span>}
      </div>

      {/* Firm tax block | transport */}
      <div style={{ display: 'grid', gridTemplateColumns: '58% 42%', borderBottom: LINE }}>
        <div style={{ padding: '4px 6px', borderRight: LINE }}>
          {isGst && <Field label="Firm GST No" value={organization?.gstin || 'Not Configured'} />}
          <Field label="Firm Pan No" value={organization?.pan || ''} />
          <Field label="State & Code" value={orgStateCode} />
        </div>
        <div style={{ padding: '4px 6px' }}>
          <Field label="Transport Name" value="" labelWidth={110} />
          <Field label="Veh.No & L.R No" value="" labelWidth={110} />
          <Field label="Place To Supply" value={placeOfSupply} labelWidth={110} />
        </div>
      </div>

      {/* Party | invoice details */}
      <div style={{ display: 'grid', gridTemplateColumns: '58% 42%' }}>
        <div style={{ padding: '4px 6px', borderRight: LINE }}>
          <div style={{ display: 'flex', fontSize: '13px', fontWeight: 700 }}>
            <span style={{ width: '50px' }}>M/s</span>
            <span>: {partyName}</span>
          </div>
          {partyAttn && <Field label="Contact" value={partyAttn} labelWidth={50} />}
          <div style={{ display: 'flex' }}>
            <span style={{ width: '50px', flexShrink: 0 }}>Address</span>
            <span style={{ fontWeight: 600 }}>: {(bill.billing_address || '').toUpperCase()}</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: '8px', marginTop: '4px' }}>
            <Field label="City" value={[bill.billing_city, bill.billing_pincode].filter(Boolean).join(' - ')} labelWidth={50} />
            <Field label="State" value={partyState} labelWidth={50} />
            {isGst && <Field label="GST No" value={bill.party_gstin || ''} labelWidth={50} />}
            <Field label="Ref No" value={bill.reference_no || ''} labelWidth={50} />
          </div>
        </div>
        <div style={{ padding: '4px 6px' }}>
          <div style={{ display: 'flex', fontSize: '14px', fontWeight: 700, marginBottom: '4px' }}>
            <span style={{ width: '110px' }}>{bill.doc_type === 'credit_note' ? 'Note No' : 'Invoice No'}</span>
            <span>: {bill.bill_number}</span>
          </div>
          <Field label="Date" value={formatDate(bill.bill_date)} labelWidth={110} />
          <Field label="Challan No" value="" labelWidth={110} />
          <Field label="Challan Date" value="" labelWidth={110} />
          <Field label="eWayBill No" value="" labelWidth={110} />
          <Field label="LR No" value="" labelWidth={110} />
        </div>
      </div>

      {/* Items */}
      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
        <colgroup>
          <col style={{ width: '30px' }} />
          <col />
          <col style={{ width: '62px' }} />
          <col style={{ width: '46px' }} />
          <col style={{ width: '56px' }} />
          <col style={{ width: '56px' }} />
          <col style={{ width: '46px' }} />
          <col style={{ width: '74px' }} />
          <col style={{ width: '88px' }} />
        </colgroup>
        <thead>
          <tr>
            <th style={{ ...th, borderLeft: 0, textAlign: 'left' }}>Sr.</th>
            <th style={{ ...th, textAlign: 'left' }}>Description of Goods</th>
            <th style={{ ...th, textAlign: 'center' }}>{isGst ? 'HSN' : 'Code'}</th>
            <th style={th}>Taka</th>
            <th style={th}>Pcs</th>
            <th style={th}>Meters</th>
            <th style={{ ...th, textAlign: 'left' }}>Unit</th>
            <th style={th}>Rate</th>
            <th style={{ ...th, borderRight: 0 }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => {
            const meters = isMeterUnit(item.unit);
            const qty = Number(item.quantity || 0);
            return (
              <tr key={item.id ?? idx}>
                <td style={{ ...td, borderLeft: 0 }}>{idx + 1}</td>
                <td style={td}>
                  <div style={{ fontWeight: 600 }}>{(item.description || '').toUpperCase()}</div>
                  {Number(item.discount_amount || 0) > 0 && (
                    <div style={{ fontSize: '9.5px' }}>
                      Disc {Number(item.discount_percent || 0) > 0 ? `${plain(item.discount_percent)}% ` : ''}(-{money(item.discount_amount)})
                    </div>
                  )}
                </td>
                <td style={{ ...td, textAlign: 'center' }}>{item.hsn_code || ''}</td>
                <td style={tdR}></td>
                <td style={tdR}>{meters ? '' : plain(qty)}</td>
                <td style={tdR}>{meters ? plain(qty, 3) : ''}</td>
                <td style={td}>{item.unit || ''}</td>
                <td style={tdR}>{plain(item.rate, 3)}</td>
                <td style={{ ...tdR, borderRight: 0 }}>{plain(item.amount)}</td>
              </tr>
            );
          })}
          {/* Filler keeps the column rules running down the page like a printed bill book */}
          <tr style={{ height: `${Math.max(60, 340 - items.length * 22)}px` }}>
            <td style={{ ...td, borderLeft: 0 }} />
            <td style={td} />
            <td style={td} />
            <td style={td} />
            <td style={td} />
            <td style={td} />
            <td style={td} />
            <td style={td} />
            <td style={{ ...td, borderRight: 0 }} />
          </tr>
          <tr style={{ fontWeight: 700 }}>
            <td colSpan={3} style={{ ...cell, borderLeft: 0 }}>
              Credit Days:{creditDays}
              {bill.due_date ? ` & Due Date:${formatDate(bill.due_date)}` : ''}
            </td>
            <td style={{ ...cell, textAlign: 'right' }}></td>
            <td style={{ ...cell, textAlign: 'right' }}>{plain(totalPcs)}</td>
            <td style={{ ...cell, textAlign: 'right' }}>{plain(totalMeters, 3)}</td>
            <td colSpan={3} style={{ ...cell, borderRight: 0 }}>
              Status : {String(bill.status || '').toUpperCase()}
              {bill.payment_mode ? ` / ${bill.payment_mode}` : ''}
            </td>
          </tr>
        </tbody>
      </table>

      {/* Note + bank | tax summary */}
      <div style={{ display: 'grid', gridTemplateColumns: '58% 42%' }}>
        <div style={{ borderRight: LINE, display: 'flex', flexDirection: 'column' }}>
          <div style={{ padding: '3px 6px', minHeight: '40px' }}>
            <span style={{ fontWeight: 700 }}>Note</span>
            {bill.notes && <div style={{ whiteSpace: 'pre-line' }}>{bill.notes}</div>}
          </div>
          <div style={{ padding: '3px 6px', flex: 1 }}>
            {organization?.bank_name && <Field label="Bank" value={organization.bank_name.toUpperCase()} labelWidth={70} bold />}
            {organization?.bank_account_no && <Field label="A/c No." value={organization.bank_account_no} labelWidth={70} bold />}
            {organization?.bank_ifsc && <Field label="IFSC Code" value={organization.bank_ifsc} labelWidth={70} bold />}
            {organization?.bank_branch && <Field label="Branch" value={organization.bank_branch.toUpperCase()} labelWidth={70} bold />}
            {organization?.upi_id && <Field label="UPI ID" value={organization.upi_id} labelWidth={70} bold />}
          </div>
        </div>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <tbody>
            {Number(bill.invoice_discount_amount || 0) > 0 &&
              summaryRow('Invoice Discount (-)', '', plain(bill.invoice_discount_amount))}
            {summaryRow(isGst ? 'Taxable Amt :' : 'Sub Total :', '', plain(taxable), true)}
            {isGst && (
              <>
                {summaryRow('SGST', sgstRate !== null ? plain(sgstRate) : '', plain(bill.sgst_amount))}
                {summaryRow('CGST', cgstRate !== null ? plain(cgstRate) : '', plain(bill.cgst_amount))}
                {summaryRow('IGST', igstRate !== null ? plain(igstRate) : '', plain(bill.igst_amount))}
              </>
            )}
            {summaryRow('Round off (+/-)', '', plain(bill.round_off))}
            {summaryRow(bill.doc_type === 'credit_note' ? 'Note Amt :' : 'Invoice Amt :', '', plain(bill.total_amount), true)}
          </tbody>
        </table>
      </div>

      {/* Amount in words */}
      <div style={{ borderTop: LINE, padding: '3px 6px', fontWeight: 700, fontSize: '12px' }}>
        {amountToIndianRupeesWords(Number(bill.total_amount || 0))}
      </div>

      {/* Deliver to | paid details */}
      <div style={{ display: 'grid', gridTemplateColumns: '58% 42%' }}>
        <div style={{ borderRight: LINE }}>
          <div style={bar}>Deliver To</div>
          <div style={{ padding: '3px 6px' }}>
            <Field label="Party" value={partyName.toUpperCase()} labelWidth={60} bold />
            <div style={{ display: 'flex' }}>
              <span style={{ width: '60px', flexShrink: 0 }}>Address</span>
              <span style={{ fontWeight: 700 }}>: {(bill.billing_address || '').toUpperCase()}</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: '8px', marginTop: '3px' }}>
              <Field label="City" value={bill.billing_city || ''} labelWidth={60} bold />
              <Field label="State" value={partyState} labelWidth={50} bold />
              {isGst && <Field label="GST No" value={bill.party_gstin || ''} labelWidth={60} bold />}
            </div>
          </div>
        </div>
        <div>
          <div style={bar}>Paid Details</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              {[
                ['Mode', bill.payment_mode || ''],
                ['Paid Amt', money(bill.paid_amount)],
                ['Balance', money(bill.balance_amount)],
                ['Ref No', bill.reference_no || ''],
              ].map(([label, value], i) => (
                <tr key={label}>
                  <td style={{ ...cell, borderLeft: 0, borderTop: i === 0 ? 0 : LINE, width: '72px' }}>{label}</td>
                  <td style={{ ...cell, borderRight: 0, borderTop: i === 0 ? 0 : LINE, fontWeight: 700 }}>{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Terms | receiver | signatory */}
      <div style={{ display: 'grid', gridTemplateColumns: '45% 20% 35%', borderTop: LINE, minHeight: '120px' }}>
        <div style={{ borderRight: LINE }}>
          <div style={{ ...bar, borderTop: 0 }}>Terms and Conditions</div>
          <div style={{ padding: '3px 6px' }}>
            <div style={{ fontWeight: 700, fontSize: '12px' }}>
              {jurisdiction ? `Subject to ${jurisdiction} Jurisdiction Only. ` : ''}E. & O. E.
            </div>
            {terms && <div style={{ fontSize: '9.5px', whiteSpace: 'pre-line', marginTop: '2px' }}>{terms}</div>}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'center', padding: '4px', fontWeight: 700 }}>
          Receiver's Sign
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', alignItems: 'flex-end', padding: '6px 8px 4px' }}>
          <div style={{ fontWeight: 700, fontSize: '13px' }}>For, {orgName.toUpperCase()}</div>
          {isSafeRasterImageUri(signature) ? (
            <img src={signature} alt="Authorized Signatory" style={{ maxHeight: '46px', objectFit: 'contain' }} />
          ) : null}
          <div style={{ fontWeight: 700 }}>Authorized Signatory</div>
        </div>
      </div>
    </div>
  );
});
