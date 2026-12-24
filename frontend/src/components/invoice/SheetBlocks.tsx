import type { CSSProperties, ReactNode } from 'react';

import { NAME_FONT, TITLE_FONT } from '../../brand/invoiceFonts';
import { INVOICE_COPIES, type InvoiceCopy } from '../../hooks/useInvoiceCopies';
import { amountToIndianRupeesWords } from '../../utils/numberToWords';
import { isSafeRasterImageUri } from '../../utils/sanitize';
import { money, signedMoney, type DetailCell, type InvoiceModel, type Party } from './model';
import {
  bankRows,
  barTitle,
  DetailRows,
  FRAME,
  GAP,
  HAIR,
  HAIR_LIGHT,
  InvoiceLogo,
  Label,
  MUTED,
  NAVY,
  NUM,
  QrSlot,
  sectionTitle,
  SHADE_STRONG,
  Strong,
  TickBox,
  WRITE_LINE,
} from './parts';

/* The boxes of the A4 and A5 invoice, in the order they are printed. Sizes follow the invoice template. */

/** Width of the logo box in the letterhead. */
const LETTERHEAD_SIDE = 195;
const LETTERHEAD_HEIGHT = 128;
/** Layout widths in pixels: below the first the logo box is narrower, above the second the details fit on one line. */
const NARROW_SHEET = 700;
const WIDE_SHEET = 900;

const pieces = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean) as string[];

function copyName(copy: InvoiceCopy | null) {
  return INVOICE_COPIES.find(([key]) => key === copy)?.[1];
}

/** The document title, with the copy boxes at the right. */
function TitleRow({ m, copy }: { m: InvoiceModel; copy: InvoiceCopy | null }) {
  const side: CSSProperties = { flex: '1 1 0', minWidth: 0 };
  return (
    <div style={{ display: 'flex', alignItems: 'center', minHeight: '45px', marginBottom: '8px' }}>
      <div style={side} />
      <div style={{ textAlign: 'center', color: NAVY, flexShrink: 0 }}>
        <div style={{ fontFamily: TITLE_FONT, fontWeight: 700, fontSize: '22.7px', letterSpacing: '1px', lineHeight: '27px', padding: '0 1px 4px', borderBottom: `1px solid ${NAVY}` }}>
          {m.docHeading.toUpperCase()}
        </div>
        {m.cancelled && <div style={{ fontWeight: 700, fontSize: '12px', marginTop: '3px' }}>CANCELLED</div>}
      </div>
      <div style={{ ...side, display: 'flex', justifyContent: 'flex-end', fontSize: '11.2px', lineHeight: '15px' }}>
        {m.isQuote ? (
          <div style={{ color: MUTED }}>Not a tax invoice</div>
        ) : (
          <div>
            {INVOICE_COPIES.map(([key, label]) => (
              <div key={key} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <TickBox on={key === copy} />
                <span>{label}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** An address that only breaks after a comma, so "Naduvaneri (PO)" stays on one line. */
function AddressLines({ text }: { text: string }) {
  const parts = text.split(', ');
  return (
    <div style={{ textWrap: 'balance', lineHeight: 1.35 }}>
      {parts.map((part, i) => (
        <span key={i}>
          <span style={part.length <= 32 ? { whiteSpace: 'nowrap' } : undefined}>
            {part}
            {i < parts.length - 1 && ','}
          </span>{' '}
        </span>
      ))}
    </div>
  );
}

/** Logo, then the company: its name across the top, the address and the registration and contact details below. */
function Letterhead({ m, narrow }: { m: InvoiceModel; narrow: boolean }) {
  const { org } = m;
  const nameSize = m.orgUpper.length <= 16 ? 30 : m.orgUpper.length <= 26 ? 23 : 18;
  const tagline = org?.tagline || (org?.trade_name !== m.orgName && org?.trade_name);
  const facts = (
    [
      ['GSTIN', m.isGst && <Strong>{org?.gstin || 'Not configured'}</Strong>],
      ['PAN', org?.pan],
      ['CIN/Udyam', org?.registration_no],
      ['Phone', org?.phone],
      ['Email', org?.email],
      ['Website', org?.website],
    ] as [string, ReactNode][]
  ).filter(([, value]) => value);
  return (
    <div style={{ display: 'flex', minHeight: `${LETTERHEAD_HEIGHT}px`, border: FRAME, borderTop: `2px solid ${NAVY}` }}>
      <div style={{ width: `${narrow ? 146 : LETTERHEAD_SIDE}px`, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRight: FRAME }}>
        <InvoiceLogo model={m} width={narrow ? 126 : 164} height={108} tone="colour" />
      </div>
      <div
        style={{
          flex: '1 1 0',
          minWidth: 0,
          padding: '10px 14px 11px 16px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          fontSize: '12px',
          lineHeight: '17px',
          overflowWrap: 'anywhere',
        }}
      >
        <div style={{ fontFamily: NAME_FONT, fontWeight: 700, fontSize: `${nameSize}px`, letterSpacing: '0.8px', lineHeight: 1.15, color: NAVY }}>{m.orgUpper}</div>
        {tagline && <div style={{ color: MUTED, fontSize: '11.5px', lineHeight: '15px', marginTop: '2px' }}>{tagline}</div>}
        <div style={{ borderTop: HAIR, marginTop: '7px', paddingTop: '8px', display: 'flex', gap: '14px', alignItems: 'flex-start' }}>
          {m.orgAddress && (
            <div style={{ flex: '1 1 0', minWidth: 0 }}>
              <AddressLines text={m.orgAddress} />
            </div>
          )}
          {facts.length > 0 && (
            <div style={{ flex: '0 1 auto', maxWidth: m.orgAddress ? '56%' : undefined, minWidth: 0 }}>
              <DetailRows rows={facts} labelWidth={org?.registration_no ? 70 : 44} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Invoice and transport details, `perRow` to a line. The last cell of a short line fills it. */
function Details({ m, perRow, narrow }: { m: InvoiceModel; perRow: number; narrow: boolean }) {
  const rows: DetailCell[][] = [];
  for (const row of m.cellRows) {
    // Small paper has no room for a line of empty boxes to write in.
    if (narrow && !row.some((cell) => cell.value)) continue;
    const before = rows[rows.length - 1];
    if (before && row[0].label !== 'IRN' && before[0].label !== 'IRN' && before.length + row.length <= perRow) before.push(...row);
    else rows.push([...row]);
  }
  return (
    <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
      <div style={{ flex: '1 1 0', minWidth: 0, border: FRAME }}>
        <div style={barTitle}>{m.isQuote ? 'QUOTATION DETAILS' : 'INVOICE & TRANSPORT DETAILS'}</div>
        {rows.map((row, r) => (
          <div key={r} style={{ display: 'flex', borderTop: r ? HAIR : 0 }}>
            {row.map((cell, c) => (
              <div
                key={cell.label}
                style={{
                  ...(c === row.length - 1 ? { flex: '1 1 0' } : { width: `${100 / perRow}%`, flexShrink: 0 }),
                  boxSizing: 'border-box',
                  minWidth: 0,
                  minHeight: '40px',
                  padding: '4px 12px 3px',
                  borderLeft: c ? HAIR : 0,
                }}
              >
                <Label>{cell.label.toUpperCase()}</Label>
                <div style={{ fontSize: cell.label === 'IRN' ? '11px' : '13.9px', fontWeight: 600, overflowWrap: 'anywhere', lineHeight: 1.3 }}>{cell.value}</div>
              </div>
            ))}
          </div>
        ))}
      </div>
      {m.hasEinvoice && (
        <div style={{ width: '122px', flexShrink: 0 }}>
          <QrSlot text={m.einvoiceText} level="L" size={118} alt="e-Invoice QR code" caption="Signed QR from IRP" />
        </div>
      )}
    </div>
  );
}

function PartyBox({ m, title, party, edge }: { m: InvoiceModel; title: string; party: Party; edge: boolean }) {
  const note: CSSProperties = { color: MUTED };
  return (
    <div style={{ flex: '1 1 0', minWidth: 0, borderLeft: edge ? FRAME : 0 }}>
      <div style={barTitle}>{title}</div>
      <div style={{ padding: '5px 12px 6px', fontSize: '12.9px', lineHeight: '17.8px', overflowWrap: 'anywhere' }}>
        <div style={{ fontWeight: 600, fontSize: '14.7px', lineHeight: '19px' }}>{party.name}</div>
        {party.address && <div style={{ whiteSpace: 'pre-line' }}>{party.address}</div>}
        {party.cityLine && <div>{party.cityLine}</div>}
        {(m.isGst || party.stateCode) && (
          <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: '8px' }}>
            {m.isGst && (
              <div style={{ display: 'flex', gap: '4px', minWidth: 0 }}>
                <span style={note}>GSTIN</span>
                {/* Left to write on when the customer has not given one. */}
                {party.gstin ? <span>{party.gstin}</span> : <span style={{ width: '152px', borderBottom: WRITE_LINE, marginBottom: '3px' }} />}
              </div>
            )}
            {party.stateCode && (
              <div>
                <span style={note}>State Code</span> {party.stateCode}
              </div>
            )}
          </div>
        )}
        {party.contact && (
          <div>
            <span style={note}>Contact</span> {party.contact}
          </div>
        )}
      </div>
    </div>
  );
}

/** Top of page 1. */
export function Heading({ m, copy, wide }: { m: InvoiceModel; copy: InvoiceCopy | null; /** Width of the page inside its edges. */ wide: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: `${GAP}px`, paddingBottom: `${GAP}px` }}>
      <div>
        <TitleRow m={m} copy={copy} />
        <Letterhead m={m} narrow={wide < NARROW_SHEET} />
      </div>
      <Details m={m} perRow={wide > WIDE_SHEET ? 6 : 3} narrow={wide < NARROW_SHEET} />
      <div style={{ display: 'flex', border: FRAME }}>
        <PartyBox m={m} title="BILLED TO" party={m.billTo} edge={false} />
        <PartyBox m={m} title="SHIPPED TO" party={m.shipTo} edge />
      </div>
    </div>
  );
}

/** Top of every later page. */
export function ShortHeading({ m, copy }: { m: InvoiceModel; copy: InvoiceCopy | null }) {
  return (
    <div style={{ paddingBottom: `${GAP}px` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '16px', borderBottom: `2px solid ${NAVY}`, paddingBottom: '6px', fontSize: '11.5px', lineHeight: '16px' }}>
        <div style={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' }}>
          <div style={{ ...sectionTitle, fontSize: '13px', lineHeight: '18px' }}>{m.orgUpper}</div>
          <div>
            <span style={{ color: MUTED }}>Billed To</span> {m.billTo.name}
          </div>
        </div>
        <div style={{ textAlign: 'right', flexShrink: 0, maxWidth: '50%' }}>
          <div style={{ ...sectionTitle, fontSize: '13px', lineHeight: '18px' }}>
            {m.docHeading.toUpperCase()}
            {m.cancelled && ' · CANCELLED'}
          </div>
          <div style={{ overflowWrap: 'anywhere' }}>{pieces([m.number, m.date, copyName(copy)]).join(' · ')}</div>
        </div>
      </div>
    </div>
  );
}

/** Amounts from gross value to the invoice total. It grows to the height of its neighbour. */
export function TotalsBox({ m }: { m: InvoiceModel }) {
  const row = (label: string, value: string, bold = false) => (
    <div
      key={label}
      style={{
        flex: '1 0 auto',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '14px',
        padding: '3.5px 12px',
        borderBottom: HAIR_LIGHT,
        fontWeight: bold ? 600 : 400,
        whiteSpace: 'nowrap',
      }}
    >
      <span>{label}</span>
      <span style={NUM}>{value}</span>
    </div>
  );
  return (
    <div style={{ height: '100%', boxSizing: 'border-box', border: FRAME, display: 'flex', flexDirection: 'column', fontSize: '12.9px', lineHeight: '16px' }}>
      {row('Gross Value', money(m.grossValue))}
      {m.discount > 0 && row('Less: Discount', `(${money(m.discount)})`)}
      {row(m.isGst ? 'Taxable Value' : 'Sub Total', money(m.taxable), true)}
      {m.isGst && row('CGST', money(m.cgst))}
      {m.isGst && row('SGST / UTGST', money(m.sgst))}
      {m.isGst && row('IGST', money(m.igst))}
      {row('Round Off', signedMoney(m.roundOff))}
      {/* One line, on the same left and right edges as the rows above. The box widens for a very large total. */}
      <div
        style={{
          background: SHADE_STRONG,
          borderTop: `1px solid ${NAVY}`,
          marginTop: '-1px',
          padding: '9px 12px',
          color: NAVY,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '14px',
          whiteSpace: 'nowrap',
        }}
      >
        <span style={{ ...sectionTitle, fontSize: '12px', lineHeight: '24px' }}>{`${m.docWord === 'Credit Note' ? 'NOTE' : m.docWord.toUpperCase()} TOTAL`}</span>
        <span style={{ ...NUM, fontWeight: 700, fontSize: '19px', lineHeight: '24px' }}>₹ {money(m.total)}</span>
      </div>
      {m.paid > 0 && <div style={{ borderTop: HAIR_LIGHT }}>{row('Amount Received', money(m.paid))}</div>}
      {m.paid > 0 && <div style={{ marginBottom: '-1px' }}>{row('Balance Due', money(m.balance), true)}</div>}
    </div>
  );
}

export function WordsBox({ m }: { m: InvoiceModel }) {
  return (
    <div style={{ flex: '1 0 auto', border: FRAME, display: 'flex', flexDirection: 'column' }}>
      <div style={barTitle}>AMOUNT IN WORDS</div>
      <div style={{ flex: '1 0 auto', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '7px 12px' }}>
        <div style={{ fontWeight: 600, fontSize: '13.3px', lineHeight: '18px' }}>Indian Rupees {amountToIndianRupeesWords(m.total)}</div>
        {m.isGst && m.taxTotal > 0 && (
          <div style={{ fontSize: '11.3px', lineHeight: '15px', color: '#333333', marginTop: '4px' }}>
            Tax amount: Rupees {amountToIndianRupeesWords(m.taxTotal)}
          </div>
        )}
      </div>
    </div>
  );
}

/** Bank accounts and UPI, terms, and the place to sign. Long terms are printed elsewhere. */
export function PaymentBox({ m, terms }: { m: InvoiceModel; terms: ReactNode }) {
  const holder: [string, ReactNode] = ['A/c Name', <Strong>{m.orgUpper}</Strong>];
  // Two accounts share the height of the box equally, with their rows spread over it up to a limit.
  // One account alone keeps its rows together at the top, like the terms beside it.
  const bankRowsBox: CSSProperties = {
    flex: '1 1 auto',
    // The minimum wins over the limit when a long name or branch wraps.
    minHeight: 'max-content',
    maxHeight: '88px',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: m.accounts.length > 1 ? 'space-between' : 'flex-start',
  };
  return (
    <div style={{ display: 'flex', border: FRAME, fontSize: '12.3px', lineHeight: '16.5px' }}>
      {m.hasBank && (
        <div style={{ borderRight: FRAME, display: 'flex', flexDirection: 'column', ...(terms ? { width: '45.5%', flexShrink: 0 } : { flex: '1 1 0', minWidth: 0 }) }}>
          <div style={barTitle}>BANK DETAILS</div>
          <div style={{ flex: '1 1 auto', display: 'flex', alignItems: 'stretch' }}>
            <div style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column' }}>
              {m.accounts.map((account, i) => (
                <div key={i} style={{ flex: '1 1 0', padding: '6px 12px', display: 'flex', flexDirection: 'column', ...(i ? { borderTop: HAIR } : null) }}>
                  <div style={bankRowsBox}>
                    <DetailRows rows={[holder, ...bankRows(account)]} />
                  </div>
                </div>
              ))}
              {m.org?.upi_id && (
                <div style={{ padding: '6px 12px', ...(m.accounts.length ? { borderTop: HAIR } : null) }}>
                  <DetailRows rows={[...(m.accounts.length ? [] : [holder]), ['UPI', m.org.upi_id]]} />
                </div>
              )}
            </div>
            {m.upiText && (
              <div style={{ display: 'flex', alignItems: 'center', padding: '6px 12px 6px 0' }}>
                <QrSlot text={m.upiText} level="M" size={70} alt="UPI payment QR code" caption="Scan to pay" />
              </div>
            )}
          </div>
        </div>
      )}
      {(terms || !m.hasBank) && (
        <div style={{ borderRight: FRAME, flex: '1 1 0', minWidth: 0 }}>
          {terms && <div style={barTitle}>TERMS &amp; CONDITIONS</div>}
          {terms && <div style={{ padding: '6px 12px' }}>{terms}</div>}
        </div>
      )}
      <div style={{ width: '25.6%', flexShrink: 0, display: 'flex', flexDirection: 'column' }}>
        <div style={{ ...barTitle, letterSpacing: 0, textAlign: 'center', overflowWrap: 'anywhere' }}>For {m.orgUpper}</div>
        <div style={{ flex: '1 1 auto', minHeight: '79px', boxSizing: 'border-box', padding: '6px 16px', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', textAlign: 'center' }}>
          {isSafeRasterImageUri(m.signature) && (
            <img src={m.signature} alt="Authorised Signatory" style={{ width: '100%', height: '38px', objectFit: 'contain', marginBottom: '2px', display: 'block' }} />
          )}
          <div style={{ borderTop: WRITE_LINE, paddingTop: '4px', fontSize: '12px' }}>Authorised Signatory</div>
          {(m.org?.signatory_name || m.org?.signatory_designation) && (
            <div style={{ fontSize: '10.7px', lineHeight: '14px', color: MUTED }}>{pieces([m.org?.signatory_name, m.org?.signatory_designation]).join(' · ')}</div>
          )}
        </div>
      </div>
    </div>
  );
}

export function PageFooter({ m, page, pages }: { m: InvoiceModel; page: number; pages: number }) {
  return (
    <div style={{ paddingTop: `${GAP}px` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', borderTop: FRAME, paddingTop: '5px', fontSize: '10.7px', lineHeight: '13px', color: MUTED }}>
        <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          {pieces([m.orgUpper, m.org?.city?.toUpperCase(), m.isGst && m.org?.gstin && `GSTIN ${m.org.gstin}`]).join(' · ')}
        </span>
        <span style={{ flexShrink: 0, maxWidth: '60%', overflowWrap: 'anywhere', textAlign: 'right' }}>
          {m.docWord} {m.number} · Page {page} of {pages}
        </span>
      </div>
    </div>
  );
}
