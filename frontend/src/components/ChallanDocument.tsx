import { forwardRef, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import { DOCUMENT_FONT, loadDocumentFonts } from '../brand/documentFonts';
import { companyLogoUri, SNB_NAME } from '../brand/SnbLogo';
import type { ChallanDocumentData, ChallanStatus, OrganizationSettings } from '../types/api';
import { CHALLAN_REASONS, rupees } from '../utils/challans';
import { findGstState } from '../utils/gstStates';
import { amountToIndianRupeesWords } from '../utils/numberToWords';
import { isSafeRasterImageUri } from '../utils/sanitize';

/**
 * The SNB delivery challan (Rule 55), drawn to the company's A4 template. Pages carry
 * data-letter-page, so printLetterhead and downloadLetterheadPdf print and save them.
 */

export type ChallanCopy = 'original' | 'duplicate' | 'triplicate';

export const CHALLAN_COPIES: ReadonlyArray<readonly [ChallanCopy, string]> = [
  ['original', 'Original for Consignee'],
  ['duplicate', 'Duplicate for Transporter'],
  ['triplicate', 'Triplicate for Consignor'],
];

/* A4 at 96 dpi. */
const PAGE_W = 794;
const PAGE_H = 1123;
const SIDE = 53;
const BODY_W = PAGE_W - SIDE * 2;
const PAD_TOP = 32;
/** The legal note starts here; nothing else may go below it. */
const FOOTNOTE_TOP = 1077;
const HEAD_H = 34;
const TOTAL_H = 29;
const ROW_H = 28;
const TEMPLATE_ROWS = 9;
const CONTINUED_H = 24;
const SAFETY = 4;

const INK = '#000000';
const MUTED = '#666666';
const LINE = '#bdbdbd';
const BOX = `1.5px solid ${INK}`;
const CELL = '1px solid #6f6f6f';
const COLUMNS = [41, 251, 68, 55, 48, 72, 87, 66];

export const TICK = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 10 10"><path d="M1.6 5.3 4 7.8 8.5 2.3" fill="none" stroke="#000" stroke-width="1.7"/></svg>',
)}`;

function dmy(value?: string | null) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

/** 2026-12-22T14:30 → 22-12-2026, 2:30 PM */
function dmyTime(value?: string | null) {
  const time = /T(\d{2}):(\d{2})/.exec(value || '');
  if (!time) return dmy(value);
  const hour = Number(time[1]);
  return `${dmy(value)}, ${hour % 12 || 12}:${time[2]} ${hour < 12 ? 'AM' : 'PM'}`;
}

function stateWithCode(state?: string | null, gstin?: string | null) {
  const code = findGstState(state)?.code || /^\d{2}/.exec(gstin?.trim() || '')?.[0];
  return [state, code].filter(Boolean).join(' – ');
}

function Tick({ on }: { on: boolean }) {
  return (
    <span style={{ display: 'inline-block', width: '10px', height: '10px', border: `1px solid ${INK}`, marginRight: '5px', flexShrink: 0 }}>
      {on && <img src={TICK} alt="Yes" style={{ width: '8px', height: '8px', display: 'block' }} />}
    </span>
  );
}

function Line({ label, value, labelWidth, height = 21 }: { label: string; value?: ReactNode; labelWidth: number; height?: number }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', minHeight: `${height}px` }}>
      <span style={{ width: `${labelWidth}px`, flexShrink: 0, fontWeight: 600 }}>{label}</span>
      <span style={{ width: '12px', flexShrink: 0 }}>{label && ':'}</span>
      <span style={{ flex: '1 1 0', minWidth: 0, borderBottom: `1px solid ${LINE}`, minHeight: '17px', overflowWrap: 'anywhere' }}>{value}</span>
    </div>
  );
}

const boxTitle: CSSProperties = { fontWeight: 800, fontSize: '12px', marginBottom: '3px' };
const leftBox: CSSProperties = { flex: '1 1 0', minWidth: 0, padding: '8px 14px 6px 11px', borderRight: BOX };
const rightBox: CSSProperties = { ...leftBox, padding: '8px 14px 6px 10px', borderRight: undefined };
const spaced: CSSProperties = { display: 'flex', justifyContent: 'space-between' };

interface Party {
  name?: string | null;
  address?: string | null;
  city?: string | null;
  pincode?: string | null;
  state?: string | null;
  gstin?: string | null;
  phone?: string | null;
}

const party = (p: Party) => (
  <>
    <Line label="Name" labelWidth={83} value={<b>{p.name}</b>} />
    <Line label="Address" labelWidth={83} value={p.address} />
    <Line label="" labelWidth={83} value={[p.city, p.pincode].filter(Boolean).join(' – ')} />
    <Line label="Phone" labelWidth={83} value={p.phone} />
    <Line label="GSTIN" labelWidth={83} value={p.gstin} />
    <Line label="State & Code" labelWidth={83} value={stateWithCode(p.state, p.gstin)} />
  </>
);

export interface ChallanDocumentProps {
  challan: ChallanDocumentData;
  status?: ChallanStatus;
  organization?: OrganizationSettings | null;
  /** One full set of pages is drawn for each copy, with its box ticked. */
  copies: ChallanCopy[];
}

interface PagePlan {
  from: number;
  to: number;
  blanks: number;
}

/** Splits the item rows into pages. The last page also has to hold the totals and signatures. */
function planPages(rows: number[], top: number, nextTop: number, foot: number): PagePlan[] {
  const pages: PagePlan[] = [];
  let from = 0;
  for (;;) {
    const room = FOOTNOTE_TOP - SAFETY - (pages.length ? nextTop : top) - HEAD_H;
    const lastRoom = room - TOTAL_H - foot;
    const left = rows.slice(from).reduce((a, h) => a + h, 0);
    if (left <= lastRoom || from >= rows.length - 1) {
      const wanted = pages.length ? 0 : TEMPLATE_ROWS - rows.length;
      const blanks = Math.max(0, Math.min(wanted, Math.floor((lastRoom - left) / ROW_H)));
      return [...pages, { from, to: rows.length, blanks }];
    }
    let to = from;
    let used = 0;
    // Always keep one row for the last page, so the totals never stand alone.
    while (to < rows.length - 1 && (to === from || used + rows[to] <= room - CONTINUED_H)) {
      used += rows[to];
      to += 1;
    }
    pages.push({ from, to, blanks: 0 });
    from = to;
  }
}

export const ChallanDocument = forwardRef<HTMLDivElement, ChallanDocumentProps>(function ChallanDocument(
  { challan: c, status, organization: org, copies },
  ref,
) {
  const company = (org?.company_name || SNB_NAME).trim();
  const signature = isSafeRasterImageUri(org?.signature_image) ? org?.signature_image : null;
  const measurerRef = useRef<HTMLDivElement>(null);
  const [plan, setPlan] = useState<PagePlan[]>(() => [{ from: 0, to: c.items.length, blanks: 0 }]);

  useLayoutEffect(() => {
    let live = true;
    const measure = () => {
      const box = measurerRef.current;
      if (!live || !box) return;
      const height = (part: string) => box.querySelector<HTMLElement>(`[data-part="${part}"]`)?.getBoundingClientRect().height ?? 0;
      const rows = Array.from(box.querySelectorAll('[data-row]'), (row) => row.getBoundingClientRect().height);
      setPlan(planPages(rows, PAD_TOP + height('top'), PAD_TOP + height('next-top'), height('foot')));
    };
    measure();
    // Line breaks change once the document font is in.
    void loadDocumentFonts().then(measure);
    return () => {
      live = false;
    };
  }, [c, org]);

  const units = useMemo(() => new Set(c.items.map((i) => i.unit.toLowerCase())), [c.items]);
  // Adding metres to pieces means nothing, so a quantity total needs one shared unit.
  const totalQty = units.size === 1 ? Number(c.items.reduce((a, i) => a + i.quantity, 0).toFixed(3)) : null;

  const customer: Party = {
    name: c.consignee_name, address: c.consignee_address, city: c.consignee_city, pincode: c.consignee_pincode,
    state: c.consignee_state, gstin: c.consignee_gstin, phone: c.consignee_phone,
  };
  const buyer: Party =
    c.buyer_same === false
      ? { name: c.buyer_name, address: c.buyer_address, city: c.buyer_city, pincode: c.buyer_pincode, state: c.buyer_state, gstin: c.buyer_gstin, phone: c.buyer_phone }
      : customer;

  const header = (compact: boolean) => (
    <div style={{ ...spaced, alignItems: 'center', borderBottom: BOX, paddingBottom: compact ? '10px' : '12px' }}>
      <img
        src={companyLogoUri(org)}
        alt={company}
        style={{ height: compact ? '44px' : '76px', maxWidth: '300px', objectFit: 'contain', objectPosition: 'left', display: 'block' }}
      />
      {compact ? (
        <div style={{ textAlign: 'right', lineHeight: 1.5 }}>
          <div style={{ fontWeight: 700, letterSpacing: '0.1em' }}>DELIVERY CHALLAN</div>
          <div>
            {c.challan_number} · {dmy(c.challan_date)} (continued)
          </div>
        </div>
      ) : (
        <div style={{ textAlign: 'right', color: MUTED, fontSize: '11.5px', lineHeight: 1.42, maxWidth: '360px' }}>
          {company.toUpperCase() !== SNB_NAME && <div style={{ color: INK, fontWeight: 600 }}>{company}</div>}
          <div>{[org?.address_line1, org?.address_line2].filter(Boolean).join(', ')}</div>
          <div>
            {[[org?.city, org?.pincode].filter(Boolean).join(' – '), org?.state, org?.state && 'India'].filter(Boolean).join(', ')}
          </div>
          <div>{[org?.phone, org?.email].filter(Boolean).join('  |  ')}</div>
          {org?.gstin && <div>GSTIN: {org.gstin}</div>}
        </div>
      )}
    </div>
  );

  const top = (copy: ChallanCopy) => (
    <>
      {header(false)}
      <div style={{ textAlign: 'center', fontSize: '22px', fontWeight: 700, letterSpacing: '0.15em', lineHeight: 1.2, margin: '10px 0 8px' }}>
        DELIVERY CHALLAN
        {status === 'cancelled' && <span style={{ fontSize: '12px', letterSpacing: '0.05em' }}> (CANCELLED)</span>}
      </div>
      <div style={{ ...spaced, paddingRight: '60px', fontWeight: 500, fontSize: '11.5px', marginBottom: '11px' }}>
        {CHALLAN_COPIES.map(([key, label]) => (
          <span key={key} style={{ display: 'flex', alignItems: 'center' }}>
            <Tick on={key === copy} />
            {label}
          </span>
        ))}
      </div>

      <div style={{ display: 'flex', border: BOX }}>
        <div style={leftBox}>
          <div style={boxTitle}>CHALLAN DETAILS</div>
          <Line label="Challan No." labelWidth={108} value={<b>{c.challan_number}</b>} />
          <Line label="Challan Date" labelWidth={108} value={dmy(c.challan_date)} />
          <Line label="Order / Ref. No." labelWidth={108} value={c.order_ref_no} />
          <Line label="Order Date" labelWidth={108} value={dmy(c.order_date)} />
          <Line label="State & Code" labelWidth={108} value={stateWithCode(org?.state, org?.gstin)} />
        </div>
        <div style={rightBox}>
          <div style={boxTitle}>TRANSPORT DETAILS</div>
          <Line label="Mode / Vehicle No." labelWidth={132} value={[c.transport_mode, c.vehicle_number].filter(Boolean).join(' · ')} />
          <Line label="Transporter Name" labelWidth={132} value={c.transporter_name} />
          <Line label="LR / Docket No." labelWidth={132} value={c.lr_number} />
          <Line label="E-Way Bill No." labelWidth={132} value={c.eway_bill_no} />
          <Line label="Removal Date & Time" labelWidth={132} value={dmyTime(c.removal_at)} />
        </div>
      </div>

      <div style={{ display: 'flex', border: BOX, marginTop: '12px' }}>
        <div style={leftBox}>
          <div style={boxTitle}>CUSTOMER / CONSIGNEE (SHIP TO)</div>
          {party(customer)}
        </div>
        <div style={rightBox}>
          <div style={boxTitle}>BUYER (BILL TO)</div>
          {party(buyer)}
        </div>
      </div>

      <div style={{ border: BOX, margin: '12px 0', padding: '8px 11px 8px' }}>
        <div style={boxTitle}>REASON FOR TRANSPORT</div>
        <div style={{ ...spaced, alignItems: 'flex-end', paddingRight: '18px', marginTop: '6px' }}>
          {CHALLAN_REASONS.map(([key, label]) => (
            <span key={key} style={{ display: 'flex', alignItems: 'center' }}>
              <Tick on={key === c.reason} />
              {label}
              {key === 'others' && (
                <span style={{ minWidth: '78px', maxWidth: '150px', minHeight: '15px', marginLeft: '6px', borderBottom: `1px solid ${MUTED}` }}>
                  {c.reason_other}
                </span>
              )}
            </span>
          ))}
        </div>
      </div>
    </>
  );

  const nextTop = <div style={{ paddingBottom: '14px' }}>{header(true)}</div>;

  const cell: CSSProperties = { borderLeft: CELL, borderBottom: `1px solid ${LINE}`, padding: '5px 5px', lineHeight: '17px', overflowWrap: 'anywhere' };
  const right: CSSProperties = { ...cell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
  const centre: CSSProperties = { ...cell, textAlign: 'center' };
  const totalCell: CSSProperties = { height: `${TOTAL_H}px`, padding: '0 5px', background: '#eeeeee', borderTop: BOX, borderBottom: BOX, fontWeight: 700 };

  const table = (page: PagePlan, last: boolean) => (
    <table style={{ width: `${BODY_W}px`, borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed', borderRight: BOX, borderTop: BOX, borderBottom: last ? undefined : BOX, fontSize: '10.5px' }}>
      <colgroup>
        {COLUMNS.map((w, i) => (
          <col key={i} style={{ width: `${w}px` }} />
        ))}
      </colgroup>
      <thead>
        <tr>
          {['S.NO', 'DESCRIPTION OF GOODS', 'HSN CODE', 'QTY', 'UNIT', 'RATE (₹)', 'VALUE (₹)', 'REMARKS'].map((label, i) => (
            <th
              key={label}
              style={{ height: `${HEAD_H}px`, padding: 0, background: '#e3e3e3', borderLeft: i ? CELL : BOX, borderBottom: BOX, fontWeight: 600, fontSize: '9.5px', letterSpacing: '0.04em', textAlign: 'center' }}
            >
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {c.items.slice(page.from, page.to).map((item, i) => (
          <tr key={page.from + i} data-row="">
            <td style={{ ...centre, borderLeft: BOX }}>{page.from + i + 1}</td>
            <td style={{ ...cell, fontWeight: 500, paddingLeft: '8px' }}>{item.description}</td>
            <td style={centre}>{item.hsn_code}</td>
            <td style={right}>{item.quantity}</td>
            <td style={centre}>{item.unit}</td>
            <td style={right}>{rupees(item.rate)}</td>
            <td style={right}>{rupees(item.amount)}</td>
            <td style={{ ...cell, fontSize: '9.5px' }}>{item.remarks}</td>
          </tr>
        ))}
        {Array.from({ length: page.blanks }, (_, r) => (
          <tr key={`blank-${r}`}>
            {COLUMNS.map((_w, i) => (
              <td key={i} style={{ ...cell, height: `${ROW_H}px`, padding: 0, borderLeft: i ? CELL : BOX }} />
            ))}
          </tr>
        ))}
        {last && (
          <tr>
            <td style={{ ...totalCell, borderLeft: BOX }} />
            <td colSpan={2} style={{ ...totalCell, textAlign: 'right', paddingRight: '60px' }}>
              TOTAL
            </td>
            <td style={{ ...totalCell, textAlign: 'right' }}>{totalQty}</td>
            <td style={totalCell} />
            <td colSpan={2} style={{ ...totalCell, textAlign: 'right' }}>{rupees(c.taxable_amount)}</td>
            <td style={totalCell} />
          </tr>
        )}
      </tbody>
    </table>
  );

  const taxLine = (label: string, value: number | null) => (
    <div key={label} style={{ ...spaced, alignItems: 'flex-end', height: '18px' }}>
      <span style={{ fontWeight: 600 }}>{label}</span>
      <span style={{ width: '136px', height: '17px', borderBottom: `1px solid ${LINE}`, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
        {value === null ? '' : rupees(value)}
      </span>
    </div>
  );
  // Tax that does not apply stays blank, as on the printed template.
  const taxOrBlank = (value: number) => (c.charge_gst && value > 0 ? value : null);

  const signBox: CSSProperties = { width: '232px', border: `1px solid ${INK}`, padding: '7px 10px 4px' };
  const signSpace: CSSProperties = { textAlign: 'center', color: MUTED, marginTop: '32px', borderTop: `1px solid ${INK}`, paddingTop: '1px' };
  const signLine = (label: string, value?: string | null) => (
    <div style={{ display: 'flex', alignItems: 'flex-end', minHeight: '19px', color: MUTED }}>
      <span style={{ width: '39px', flexShrink: 0 }}>{label}</span>
      <span style={{ flex: '1 1 0', minWidth: 0, minHeight: '17px', color: INK, borderBottom: `1px solid ${MUTED}`, overflowWrap: 'anywhere' }}>{value}</span>
    </div>
  );

  const foot = (
    <div style={{ paddingTop: '8px' }}>
      <div style={{ ...spaced, gap: '30px' }}>
        <div style={{ width: '393px' }}>
          <div style={{ fontWeight: 600 }}>Total Value in Words:</div>
          <div style={{ minHeight: '18px', borderBottom: `1px solid ${MUTED}`, fontSize: '10.5px' }}>
            Rupees {amountToIndianRupeesWords(c.total_amount)}
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', marginTop: '10px' }}>
            <span style={{ fontWeight: 600, marginRight: '5px', alignSelf: 'flex-start' }}>Remarks:</span>
            <span style={{ flex: '1 1 0', minWidth: 0, minHeight: '18px', borderBottom: `1px solid ${MUTED}`, fontSize: '10.5px', overflowWrap: 'anywhere' }}>{c.remarks}</span>
          </div>
          <div style={{ height: '22px', borderBottom: `1px solid ${LINE}` }} />
        </div>
        <div style={{ width: '257px' }}>
          <div style={{ color: MUTED, fontSize: '10.5px', letterSpacing: '0.08em', marginBottom: '2px' }}>TAX DETAILS (IF APPLICABLE)</div>
          {taxLine('Taxable Value', c.charge_gst ? c.taxable_amount : null)}
          {taxLine('CGST', taxOrBlank(c.cgst_amount))}
          {taxLine('SGST', taxOrBlank(c.sgst_amount))}
          {taxLine('IGST', taxOrBlank(c.igst_amount))}
          <div style={{ borderTop: BOX, margin: '4px 0 0 -7px' }} />
          <div style={{ ...spaced, alignItems: 'flex-end', height: '21px', fontWeight: 800 }}>
            <span>TOTAL VALUE</span>
            <span style={{ width: '136px', borderBottom: `1px solid ${LINE}`, textAlign: 'right' }}>₹ {rupees(c.total_amount)}</span>
          </div>
        </div>
      </div>

      <div style={{ ...spaced, marginTop: '8px', alignItems: 'stretch' }}>
        <div style={signBox}>
          <div style={{ fontWeight: 600 }}>Goods received in good condition</div>
          {signLine('Name')}
          {signLine('Date')}
          <div style={signSpace}>Receiver&apos;s Signature &amp; Seal</div>
        </div>
        <div style={signBox}>
          <div style={{ fontWeight: 600 }}>Goods given by (staff)</div>
          {signLine('Name', c.staff_name)}
          {signLine('Phone', c.staff_phone)}
          <div style={signSpace}>Staff Signature</div>
        </div>
        <div style={{ width: '200px', textAlign: 'right', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', paddingTop: '6px' }}>
          <div style={{ fontWeight: 600, fontSize: '12px' }}>For {company.toUpperCase()}</div>
          <div style={{ flex: '1 1 0', display: 'flex', alignItems: 'flex-end' }}>
            {signature && <img src={signature} alt="" style={{ maxHeight: '34px', maxWidth: '165px', objectFit: 'contain', display: 'block' }} />}
          </div>
          <div style={{ width: '174px', borderTop: `1px solid ${INK}`, color: MUTED, paddingTop: '2px' }}>Authorised Signatory</div>
        </div>
      </div>
    </div>
  );

  const base: CSSProperties = { fontFamily: DOCUMENT_FONT, fontSize: '11px', lineHeight: '16px', color: INK, textAlign: 'left' };

  return (
    <>
      {/* Off-screen copy at the printed width, used to work out what fits on each page. */}
      <div ref={measurerRef} aria-hidden="true" style={{ ...base, position: 'fixed', left: '-10000px', top: 0, width: `${BODY_W}px`, visibility: 'hidden' }}>
        <div data-part="top" style={{ display: 'flow-root' }}>{top('original')}</div>
        <div data-part="next-top">{nextTop}</div>
        {table({ from: 0, to: c.items.length, blanks: 0 }, true)}
        <div data-part="foot">{foot}</div>
      </div>

      <div ref={ref} style={{ display: 'flex', flexDirection: 'column', gap: '18px', alignItems: 'center' }}>
        {copies.map((copy, copyIndex) =>
          plan.map((page, index) => {
            const last = index === plan.length - 1;
            const veryLast = last && copyIndex === copies.length - 1;
            return (
              <div
                key={`${copy}-${index}`}
                data-letter-page=""
                style={{
                  ...base,
                  position: 'relative',
                  width: `${PAGE_W}px`,
                  height: `${PAGE_H}px`,
                  flexShrink: 0,
                  overflow: 'hidden',
                  background: '#ffffff',
                  padding: `${PAD_TOP}px ${SIDE}px 0`,
                  boxShadow: '0 1px 3px rgba(15,23,42,0.12)',
                  breakAfter: veryLast ? 'auto' : 'page',
                }}
              >
                <div style={{ display: 'flow-root' }}>{index ? nextTop : top(copy)}</div>
                {table(page, last)}
                {last ? (
                  foot
                ) : (
                  <div style={{ height: `${CONTINUED_H - 3}px`, paddingTop: '4px', textAlign: 'right', fontStyle: 'italic', color: MUTED }}>
                    Continued on the next page
                  </div>
                )}
                <div
                  style={{ position: 'absolute', left: `${SIDE}px`, right: `${SIDE}px`, top: `${FOOTNOTE_TOP}px`, borderTop: `1px solid ${MUTED}`, paddingTop: '6px', textAlign: 'center', color: MUTED, fontSize: '10px' }}
                >
                  Delivery challan issued under Rule 55 of the CGST Rules, 2017. Subject to local jurisdiction.
                  {plan.length > 1 && ` Page ${index + 1} of ${plan.length}.`}
                </div>
              </div>
            );
          }),
        )}
      </div>
    </>
  );
});
