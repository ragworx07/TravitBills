import { forwardRef } from 'react';

import { BUSINESS_ERP_LOGO_DATA_URI } from './BrandMark';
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
    * { box-sizing: border-box; }
    body { margin: 0; padding: 14mm; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; background: #fff; }
    table { width: 100%; border-collapse: collapse; }
    @page { size: A4; margin: 10mm; }
  </style>
</head>
<body>${element.outerHTML}</body>
</html>`;
  return printHtmlDocument(html);
}

export const InvoicePDF = forwardRef<HTMLDivElement, InvoicePDFProps>(function InvoicePDF(
  { bill, organization },
  ref,
) {
  const orgName = organization?.company_name || 'Business ERP';
  const addressParts = [
    organization?.address_line1,
    organization?.address_line2,
    [organization?.city, organization?.state, organization?.pincode].filter(Boolean).join(', '),
  ].filter(Boolean);

  const isGst = Boolean(bill.is_gst && bill.doc_type !== 'non_gst_bill');
  const isInterstate = bill.supply_type === 'inter_state' || bill.supply_type === 'interstate';
  const docHeading =
    bill.doc_type === 'credit_note'
      ? 'CREDIT NOTE'
      : isGst
        ? 'TAX INVOICE'
        : 'BILL OF SUPPLY / CASH MEMO (NON-GST)';

  const items = bill.items || [];
  const totalQty = items.reduce((acc, item) => acc + Number(item.quantity || 0), 0);
  const netTaxable = Number(bill.subtotal || 0);
  const grossAfterItemDisc = netTaxable + Number(bill.invoice_discount_amount || 0);

  return (
    <div
      ref={ref}
      style={{
        backgroundColor: '#ffffff',
        color: '#0f172a',
        padding: '22px',
        fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        fontSize: '11.5px',
        lineHeight: 1.45,
        border: '1px solid #cbd5e1',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '2px solid #0f172a', paddingBottom: '12px', marginBottom: '12px' }}>
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', maxWidth: '62%' }}>
          <img src={BUSINESS_ERP_LOGO_DATA_URI} alt={orgName} style={{ width: '54px', height: '54px', objectFit: 'contain' }} />
          <div>
            <div style={{ fontSize: '18px', fontWeight: 800, letterSpacing: '0.02em', color: '#0f172a' }}>{orgName}</div>
            {organization?.trade_name && organization.trade_name !== orgName && (
              <div style={{ fontSize: '11px', color: '#475569', fontWeight: 600 }}>Trade Name: {organization.trade_name}</div>
            )}
            {addressParts.map((line, idx) => (
              <div key={idx} style={{ fontSize: '10.5px', color: '#334155' }}>{line}</div>
            ))}
            <div style={{ fontSize: '10.5px', color: '#334155', marginTop: '2px' }}>
              {[organization?.phone && `Ph: ${organization.phone}`, organization?.email].filter(Boolean).join(' | ')}
            </div>
            {isGst && (
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#0f172a', marginTop: '3px' }}>
                {organization?.gstin ? `GSTIN: ${organization.gstin}` : 'GSTIN: Not Configured'}
                {organization?.state_code ? ` (State Code: ${organization.state_code})` : ''}
              </div>
            )}
          </div>
        </div>

        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: '15px', fontWeight: 900, letterSpacing: '0.06em', color: isGst ? '#9a3412' : '#1e293b' }}>
            {docHeading}
          </div>
          {bill.status === 'cancelled' && (
            <div style={{ display: 'inline-block', marginTop: '4px', padding: '2px 8px', background: '#fee2e2', color: '#991b1b', fontWeight: 800, fontSize: '10px', borderRadius: '4px' }}>
              CANCELLED
            </div>
          )}
          <div style={{ marginTop: '8px', fontSize: '11px' }}>
            <div><span style={{ color: '#64748b' }}>Document #:</span> <strong>{bill.bill_number}</strong></div>
            <div><span style={{ color: '#64748b' }}>Date:</span> <strong>{formatDate(bill.bill_date)}</strong></div>
            {bill.due_date && <div><span style={{ color: '#64748b' }}>Due Date:</span> <strong>{formatDate(bill.due_date)}</strong></div>}
            {isGst && (
              <div><span style={{ color: '#64748b' }}>Place of Supply:</span> <strong>{bill.place_of_supply || organization?.state || 'Same State'}</strong></div>
            )}
          </div>
        </div>
      </div>

      {/* Customer & Payment Block */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '12px' }}>
        <div style={{ border: '1px solid #cbd5e1', borderRadius: '6px', padding: '8px 10px', backgroundColor: '#f8fafc' }}>
          <div style={{ fontSize: '10px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#64748b', marginBottom: '4px' }}>
            Bill To
          </div>
          <div style={{ fontWeight: 800, fontSize: '12.5px', color: '#0f172a' }}>{bill.client_name}</div>
          {bill.company_name && bill.company_name !== bill.client_name && (
            <div style={{ fontWeight: 600, fontSize: '11px', color: '#334155' }}>{bill.company_name}</div>
          )}
          {(bill.billing_address || bill.billing_city || bill.billing_pincode) && (
            <div style={{ fontSize: '10.5px', color: '#475569', marginTop: '2px' }}>
              {[bill.billing_address, bill.billing_city, bill.billing_pincode].filter(Boolean).join(', ')}
            </div>
          )}
          {isGst && bill.party_gstin && (
            <div style={{ fontSize: '10.5px', fontWeight: 700, marginTop: '3px' }}>Customer GSTIN: {bill.party_gstin}</div>
          )}
        </div>

        <div style={{ border: '1px solid #cbd5e1', borderRadius: '6px', padding: '8px 10px' }}>
          <div style={{ fontSize: '10px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#64748b', marginBottom: '4px' }}>
            Payment & Supply Info
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px', fontSize: '11px' }}>
            <div><span style={{ color: '#64748b' }}>Status:</span> <strong style={{ textTransform: 'uppercase' }}>{bill.status}</strong></div>
            <div><span style={{ color: '#64748b' }}>Mode:</span> <strong>{bill.payment_mode || 'Credit'}</strong></div>
            <div><span style={{ color: '#64748b' }}>Paid:</span> <strong>₹{money(bill.paid_amount)}</strong></div>
            <div><span style={{ color: '#64748b' }}>Balance:</span> <strong>₹{money(bill.balance_amount)}</strong></div>
            {bill.reference_no && (
              <div style={{ gridColumn: 'span 2' }}><span style={{ color: '#64748b' }}>Ref #:</span> <strong>{bill.reference_no}</strong></div>
            )}
          </div>
        </div>
      </div>

      {/* Line Items Table */}
      <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '12px' }}>
        <thead>
          <tr style={{ backgroundColor: '#1e293b', color: '#ffffff', fontSize: '10.5px' }}>
            <th style={{ border: '1px solid #1e293b', padding: '6px', textAlign: 'center', width: '32px' }}>#</th>
            <th style={{ border: '1px solid #1e293b', padding: '6px', textAlign: 'left' }}>Product / Description</th>
            {isGst && <th style={{ border: '1px solid #1e293b', padding: '6px', textAlign: 'center', width: '70px' }}>HSN/SAC</th>}
            <th style={{ border: '1px solid #1e293b', padding: '6px', textAlign: 'right', width: '64px' }}>Qty</th>
            <th style={{ border: '1px solid #1e293b', padding: '6px', textAlign: 'right', width: '78px' }}>Rate (₹)</th>
            <th style={{ border: '1px solid #1e293b', padding: '6px', textAlign: 'right', width: '68px' }}>Disc (₹)</th>
            {isGst && (
              <>
                <th style={{ border: '1px solid #1e293b', padding: '6px', textAlign: 'right', width: '54px' }}>GST %</th>
                <th style={{ border: '1px solid #1e293b', padding: '6px', textAlign: 'right', width: '76px' }}>Tax (₹)</th>
              </>
            )}
            <th style={{ border: '1px solid #1e293b', padding: '6px', textAlign: 'right', width: '92px' }}>Line Total (₹)</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => {
            const lineTax = Number(item.cgst_amount || 0) + Number(item.sgst_amount || 0) + Number(item.igst_amount || 0);
            const lineTotal = Number(item.amount || 0) + (isGst ? lineTax : 0);
            return (
              <tr key={item.id ?? idx} style={{ borderBottom: '1px solid #cbd5e1' }}>
                <td style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>{idx + 1}</td>
                <td style={{ border: '1px solid #cbd5e1', padding: '6px' }}>
                  <div style={{ fontWeight: 600 }}>{item.description}</div>
                  <div style={{ fontSize: '9.5px', color: '#64748b' }}>Unit: {item.unit || 'pcs'}</div>
                </td>
                {isGst && <td style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>{item.hsn_code || '-'}</td>}
                <td style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'right' }}>{Number(item.quantity || 0)}</td>
                <td style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'right' }}>{money(item.rate)}</td>
                <td style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'right' }}>{money(item.discount_amount)}</td>
                {isGst && (
                  <>
                    <td style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'right' }}>{Number(item.tax_rate || 0)}%</td>
                    <td style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'right' }}>{money(lineTax)}</td>
                  </>
                )}
                <td style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'right', fontWeight: 700 }}>{money(lineTotal)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {/* Totals & Words */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr', gap: '14px', alignItems: 'start' }}>
        <div style={{ border: '1px solid #cbd5e1', borderRadius: '6px', padding: '10px', backgroundColor: '#f8fafc' }}>
          <div style={{ fontSize: '10px', fontWeight: 800, textTransform: 'uppercase', color: '#64748b' }}>Amount in Words</div>
          <div style={{ fontWeight: 700, fontSize: '11.5px', marginTop: '2px', color: '#0f172a' }}>
            {amountToIndianRupeesWords(Number(bill.total_amount || 0))}
          </div>
          <div style={{ fontSize: '10.5px', color: '#475569', marginTop: '6px' }}>Total Quantity: <strong>{totalQty}</strong></div>
          {(organization?.bank_name || organization?.upi_id) && (
            <div style={{ marginTop: '8px', borderTop: '1px dashed #cbd5e1', paddingTop: '6px', fontSize: '10.5px', color: '#334155' }}>
              <div style={{ fontWeight: 700, marginBottom: '2px' }}>Bank / UPI Details</div>
              {organization.bank_name && <div>Bank: {organization.bank_name} ({organization.bank_branch || ''})</div>}
              {organization.bank_account_no && <div>A/C: {organization.bank_account_no} | IFSC: {organization.bank_ifsc || '-'}</div>}
              {organization.upi_id && <div>UPI ID: {organization.upi_id}</div>}
            </div>
          )}
          {(bill.terms_and_conditions || organization?.default_terms) && (
            <div style={{ marginTop: '8px', borderTop: '1px dashed #cbd5e1', paddingTop: '6px', fontSize: '10px', color: '#475569', whiteSpace: 'pre-line' }}>
              <strong>Terms & Conditions:</strong>
              <div>{bill.terms_and_conditions || organization?.default_terms}</div>
            </div>
          )}
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px' }}>
          <tbody>
            <tr>
              <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', color: '#475569' }}>Subtotal (After Item Disc)</td>
              <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', textAlign: 'right', fontWeight: 600 }}>₹{money(grossAfterItemDisc)}</td>
            </tr>
            {Number(bill.item_discount_total || 0) > 0 && (
              <tr>
                <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', color: '#475569' }}>Item Discounts Saved</td>
                <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', textAlign: 'right', color: '#047857' }}>-₹{money(bill.item_discount_total)}</td>
              </tr>
            )}
            {Number(bill.invoice_discount_amount || 0) > 0 && (
              <tr>
                <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', color: '#475569' }}>Invoice Discount</td>
                <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', textAlign: 'right', color: '#047857' }}>-₹{money(bill.invoice_discount_amount)}</td>
              </tr>
            )}
            {isGst && (
              <>
                <tr>
                  <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', color: '#475569' }}>Taxable Value</td>
                  <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', textAlign: 'right', fontWeight: 600 }}>₹{money(netTaxable)}</td>
                </tr>
                {isInterstate ? (
                  <tr>
                    <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', color: '#475569' }}>IGST</td>
                    <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', textAlign: 'right' }}>₹{money(bill.igst_amount)}</td>
                  </tr>
                ) : (
                  <>
                    <tr>
                      <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', color: '#475569' }}>CGST</td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', textAlign: 'right' }}>₹{money(bill.cgst_amount)}</td>
                    </tr>
                    <tr>
                      <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', color: '#475569' }}>SGST</td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', textAlign: 'right' }}>₹{money(bill.sgst_amount)}</td>
                    </tr>
                  </>
                )}
              </>
            )}
            {Math.abs(Number(bill.round_off || 0)) > 0.001 && (
              <tr>
                <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', color: '#475569' }}>Round Off</td>
                <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', textAlign: 'right' }}>
                  {Number(bill.round_off) >= 0 ? '+' : ''}₹{money(bill.round_off)}
                </td>
              </tr>
            )}
            <tr style={{ backgroundColor: '#1e293b', color: '#ffffff', fontSize: '13px', fontWeight: 800 }}>
              <td style={{ border: '1px solid #1e293b', padding: '7px 8px' }}>Grand Total</td>
              <td style={{ border: '1px solid #1e293b', padding: '7px 8px', textAlign: 'right' }}>₹{money(bill.total_amount)}</td>
            </tr>
            <tr>
              <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', color: '#475569' }}>Paid Amount</td>
              <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', textAlign: 'right', fontWeight: 600 }}>₹{money(bill.paid_amount)}</td>
            </tr>
            <tr>
              <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', fontWeight: 700 }}>Balance Due</td>
              <td style={{ border: '1px solid #cbd5e1', padding: '5px 8px', textAlign: 'right', fontWeight: 800, color: Number(bill.balance_amount) > 0 ? '#b91c1c' : '#047857' }}>
                ₹{money(bill.balance_amount)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Signature */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: '24px', paddingTop: '10px', borderTop: '1px solid #e2e8f0' }}>
        <div style={{ fontSize: '10px', color: '#64748b' }}>
          {isGst ? 'Certified that the particulars given above are true and correct.' : 'Non-GST Bill / Cash Receipt generated via Business ERP.'}
        </div>
        <div style={{ textAlign: 'center', minWidth: '170px' }}>
          {(() => {
            const sig = bill.signature_image || organization?.signature_image;
            return isSafeRasterImageUri(sig) ? (
              <img
                src={sig}
                alt="Authorized Signatory"
                style={{ maxHeight: '46px', margin: '0 auto 4px', objectFit: 'contain' }}
              />
            ) : null;
          })()}
          <div style={{ borderTop: '1px solid #334155', paddingTop: '3px', fontSize: '10.5px', fontWeight: 700 }}>
            For {orgName}
          </div>
          <div style={{ fontSize: '9.5px', color: '#64748b' }}>Authorized Signatory</div>
        </div>
      </div>
    </div>
  );
});
