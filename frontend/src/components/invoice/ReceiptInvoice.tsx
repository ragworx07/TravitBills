import type { CSSProperties, ReactNode } from 'react';

import { TEXT_FONT } from '../../brand/invoiceFonts';
import { INVOICE_COPIES, type InvoiceCopy } from '../../hooks/useInvoiceCopies';
import { amountToIndianRupeesWords } from '../../utils/numberToWords';
import { isSafeRasterImageUri } from '../../utils/sanitize';
import { money, pct, quantity, signedMoney, type InvoiceModel, type Party } from './model';
import { bankRows, declaration, DetailRows, InvoiceLogo, NUM, QrSlot, Strong, WRAP } from './parts';

const BLACK = '#000000';
const LINE = `1px dashed ${BLACK}`;

/** A label and a figure. The figure drops to its own line, still on the right, when both do not fit. */
function Line({ label, value, bold, size }: { label: ReactNode; value: ReactNode; bold?: boolean; size?: string }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: '8px', fontWeight: bold ? 600 : undefined, fontSize: size }}>
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{label}</span>
      <span style={{ marginLeft: 'auto', ...NUM }}>{value}</span>
    </div>
  );
}

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div style={{ borderTop: LINE, marginTop: '6px', paddingTop: '6px' }}>
      {title && <div style={{ fontWeight: 600 }}>{title}</div>}
      {children}
    </div>
  );
}

function PartyLines({ party, isGst }: { party: Party; isGst: boolean }) {
  return (
    <>
      <div style={{ fontWeight: 600 }}>{party.name}</div>
      {party.address && <div style={{ whiteSpace: 'pre-line' }}>{party.address}</div>}
      {party.cityLine && <div>{party.cityLine}</div>}
      {isGst && <div>GSTIN: {party.gstin || 'Unregistered'}</div>}
      {party.stateCode && <div>State Code: {party.stateCode}</div>}
      {party.contact && <div>Contact: {party.contact}</div>}
    </>
  );
}

/**
 * The invoice in one narrow column: on a thermal roll, or for reading on a phone. It carries the
 * same details and amounts as the A4 invoice. Plain black only, because thermal printers have no grey.
 */
export function ReceiptInvoice({
  model: m,
  copy,
  width,
  side,
  edge,
  fontSize,
}: {
  model: InvoiceModel;
  copy: InvoiceCopy | null;
  /** Full width in pixels, or 100% of the screen. */
  width: number | '100%';
  side: number;
  edge: number;
  fontSize: number;
}) {
  const narrow = width !== '100%' && width < 260;
  const labelWidth = Math.round(fontSize * 5.8);
  const root: CSSProperties = {
    width: width === '100%' ? width : `${width}px`,
    boxSizing: 'border-box',
    padding: `${edge}px ${side}px`,
    background: '#ffffff',
    color: BLACK,
    fontFamily: TEXT_FONT,
    fontSize: `${fontSize}px`,
    fontWeight: 400,
    lineHeight: 1.4,
    letterSpacing: 'normal',
    textAlign: 'left',
    overflowWrap: 'anywhere',
  };
  const middle: CSSProperties = { textAlign: 'center' };
  const copyLabel = INVOICE_COPIES.find(([key]) => key === copy)?.[1];

  return (
    <div style={root}>
      <div style={{ ...middle, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <InvoiceLogo model={m} width={narrow ? 113 : 140} height={64} tone="black" />
        <div style={{ fontWeight: 600, fontSize: '1.2em', marginTop: '5px', lineHeight: 1.25 }}>{m.orgUpper}</div>
        {m.orgAddress && <div>{m.orgAddress}</div>}
        {m.isGst && <div>GSTIN: {m.org?.gstin || 'Not configured'}</div>}
        {m.org?.pan && <div>PAN: {m.org.pan}</div>}
        {m.org?.registration_no && <div>CIN/Udyam: {m.org.registration_no}</div>}
        {m.org?.phone && <div>Tel: {m.org.phone}</div>}
        {m.org?.email && <div>{m.org.email}</div>}
        {m.org?.website && <div>{m.org.website}</div>}
      </div>

      <Section>
        <div style={{ ...middle, fontWeight: 600, fontSize: '1.2em' }}>{m.docHeading.toUpperCase()}</div>
        {m.cancelled && <div style={{ ...middle, fontWeight: 600 }}>CANCELLED</div>}
        {(copyLabel || m.isQuote) && <div style={middle}>{m.isQuote ? 'Not a tax invoice' : copyLabel}</div>}
      </Section>

      <Section>
        {m.cellRows
          .flat()
          .filter((cell) => cell.value)
          .map((cell) =>
            cell.label === 'IRN' ? (
              <div key={cell.label}>IRN: {cell.value}</div>
            ) : (
              <div key={cell.label} style={{ display: 'flex', gap: '8px' }}>
                <span style={{ flexShrink: 0, maxWidth: '50%' }}>{cell.label}</span>
                <span style={{ flex: '1 1 0', minWidth: 0, textAlign: 'right', fontWeight: 600 }}>{cell.value}</span>
              </div>
            ),
          )}
        {m.einvoiceText && (
          <div style={{ marginTop: '6px' }}>
            <QrSlot text={m.einvoiceText} level="L" size={narrow ? 170 : 190} alt="e-Invoice QR code" />
            <div style={middle}>Signed QR from IRP</div>
          </div>
        )}
      </Section>

      <Section title={m.hasShipTo ? 'Billed To' : 'Billed and Shipped To'}>
        <PartyLines party={m.billTo} isGst={m.isGst} />
      </Section>
      {m.hasShipTo && (
        <Section title="Shipped To">
          <PartyLines party={m.shipTo} isGst={m.isGst} />
        </Section>
      )}

      <Section>
        <Line label="Item" value="Amount (₹)" bold />
        {m.items.map((item, i) => {
          const discount = m.discPct(item);
          const extras = [item.hsn_code && `HSN/SAC ${item.hsn_code}`, m.isGst && `GST ${pct(item.tax_rate)}`, discount !== '–' && `Disc ${discount}%`];
          return (
            <div key={item.id ?? i} style={{ marginTop: '5px', breakInside: 'avoid' }}>
              <div style={{ ...WRAP, fontWeight: 600 }}>
                {i + 1}. {item.description}
              </div>
              <Line label={`${quantity(item.quantity)} ${item.unit || ''} × ${money(item.rate)}`} value={money(item.amount)} />
              {extras.some(Boolean) && <div style={{ fontSize: '0.92em' }}>{extras.filter(Boolean).join(' · ')}</div>}
              {m.isGst && <Line size="0.92em" label="With GST" value={money(Number(item.amount || 0) + m.lineTax(item))} />}
            </div>
          );
        })}
      </Section>

      <Section>
        <Line label="Total quantity" value={quantity(m.totalQty)} />
        <Line label="Gross Value" value={money(m.grossValue)} />
        {m.discount > 0 && <Line label="Less: Discount" value={`(${money(m.discount)})`} />}
        <Line label={m.isGst ? 'Taxable Value' : 'Sub Total'} value={money(m.taxable)} bold />
        {m.isGst && <Line label="CGST" value={money(m.cgst)} />}
        {m.isGst && <Line label="SGST / UTGST" value={money(m.sgst)} />}
        {m.isGst && <Line label="IGST" value={money(m.igst)} />}
        <Line label="Round Off" value={signedMoney(m.roundOff)} />
      </Section>
      <div style={{ borderTop: `2px solid ${BLACK}`, borderBottom: `2px solid ${BLACK}`, margin: '6px 0', padding: '5px 0' }}>
        <Line label="TOTAL (₹)" value={money(m.total)} bold size="1.3em" />
      </div>
      {m.paid > 0 && <Line label="Amount Received" value={money(m.paid)} />}
      {m.paid > 0 && <Line label="Balance Due" value={money(m.balance)} bold />}
      <div>Indian Rupees {amountToIndianRupeesWords(m.total)}</div>
      {m.isGst && m.taxTotal > 0 && <div style={{ fontSize: '0.92em' }}>Tax amount: Rupees {amountToIndianRupeesWords(m.taxTotal)}</div>}

      {m.isGst && m.hsnRows.length > 0 && (
        <Section title="HSN / SAC-wise Tax Summary">
          {m.hsnRows.map((row, i) => (
            <div key={i} style={{ marginTop: '3px', breakInside: 'avoid' }}>
              <Line label={`HSN/SAC ${row.hsn}`} value={money(row.taxable)} />
              {row.cgst > 0 && <Line label={`CGST ${pct(row.cgstRate)}`} value={money(row.cgst)} />}
              {row.sgst > 0 && <Line label={`SGST ${pct(row.sgstRate)}`} value={money(row.sgst)} />}
              {row.igst > 0 && <Line label={`IGST ${pct(row.igstRate)}`} value={money(row.igst)} />}
            </div>
          ))}
          <Line label="Total Tax" value={money(m.taxTotal)} bold />
        </Section>
      )}

      {m.notes && (
        <Section title="Notes">
          <div style={WRAP}>{m.notes}</div>
        </Section>
      )}

      {m.hasBank && (
        <Section title="Bank Details">
          <DetailRows labelColor={BLACK} labelWidth={labelWidth} rows={[['A/c Name', <Strong>{m.orgUpper}</Strong>]]} />
          {m.accounts.map((account, i) => (
            <div key={i} style={{ marginTop: '4px' }}>
              <DetailRows labelColor={BLACK} labelWidth={labelWidth} rows={bankRows(account)} />
            </div>
          ))}
          {m.org?.upi_id && <DetailRows labelColor={BLACK} labelWidth={labelWidth} rows={[['UPI', m.org.upi_id]]} />}
          {m.upiText && (
            <div style={{ marginTop: '6px' }}>
              <QrSlot text={m.upiText} level="M" size={130} alt="UPI payment QR code" />
              <div style={middle}>Scan to pay</div>
            </div>
          )}
        </Section>
      )}

      <Section title="Terms & Conditions">
        {m.terms.map((term, i) => (
          <div key={i}>
            {m.terms.length > 1 && `${i + 1}. `}
            {term}
          </div>
        ))}
      </Section>

      <Section>
        <div style={middle}>
          <div style={{ fontWeight: 600 }}>For {m.orgUpper}</div>
          {isSafeRasterImageUri(m.signature) ? (
            <img
              src={m.signature}
              alt="Authorised Signatory"
              style={{ height: '38px', maxWidth: '100%', objectFit: 'contain', display: 'block', margin: '4px auto' }}
            />
          ) : (
            <div style={{ height: '34px' }} />
          )}
          <div>Authorised Signatory</div>
          {(m.org?.signatory_name || m.org?.signatory_designation) && (
            <div>{[m.org?.signatory_name, m.org?.signatory_designation].filter(Boolean).join(' · ')}</div>
          )}
          <div style={{ marginTop: '6px', fontSize: '0.92em' }}>{declaration(m)}</div>
          <div style={{ fontSize: '0.92em' }}>This is a computer-generated {m.docWord.toLowerCase()}.</div>
        </div>
      </Section>
    </div>
  );
}
