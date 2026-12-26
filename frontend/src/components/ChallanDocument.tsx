import { forwardRef, memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';

import { DOCUMENT_FONT, loadDocumentFonts } from '../brand/documentFonts';
import { companyLogoUri, SNB_NAME } from '../brand/SnbLogo';
import type { ChallanDocumentData, ChallanStatus, OrganizationSettings } from '../types/api';
import { challanReasonLabel } from '../utils/challans';
import { findGstState } from '../utils/gstStates';
import { isSafeRasterImageUri } from '../utils/sanitize';

/**
 * The SNB delivery challan (Rule 55) on A4. Only what was filled in is printed. Pages carry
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
const CONTINUED_H = 24;
const SAFETY = 12;

const INK = '#000000';
const MUTED = '#666666';
const LINE = '#bdbdbd';
const BOX = `1.5px solid ${INK}`;
const CELL = '1px solid #6f6f6f';
/** Products and quantities only, never prices. The HSN code column appears when a line has one. */
const HSN_W = 95;
const REMARKS_W = 130;
const FIXED_COLUMNS_W = 41 + 80 + 70 + REMARKS_W;

/** Also used by the invoice. */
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

type Detail = readonly [label: string, value: string | null | undefined];

/** Label and value rows. Empty ones are left out, so nothing prints as a blank line. */
function Details({ rows }: { rows: readonly Detail[] }) {
  return (
    <>
      {rows.map(([label, value], i) =>
        value ? (
          <div key={label} style={{ display: 'flex', padding: '2px 0' }}>
            <span style={{ width: '98px', flexShrink: 0, fontWeight: 600 }}>{label}</span>
            <span style={{ width: '12px', flexShrink: 0 }}>:</span>
            <span style={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere', fontWeight: i ? undefined : 700 }}>{value}</span>
          </div>
        ) : null,
      )}
    </>
  );
}

const boxTitle: CSSProperties = { fontWeight: 800, fontSize: '12px', marginBottom: '4px' };
const detailBox: CSSProperties = { flex: '1 1 0', minWidth: 0, padding: '9px 12px' };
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

const partyDetails = (p: Party): Detail[] => [
  ['Name', p.name],
  ['Address', [p.address, [p.city, p.pincode].filter(Boolean).join(' – ')].filter(Boolean).join(', ')],
  ['State & code', stateWithCode(p.state, p.gstin)],
  ['Phone', p.phone],
  ['GSTIN', p.gstin],
];

export interface ChallanDocumentProps {
  challan: ChallanDocumentData;
  status?: ChallanStatus;
  organization?: OrganizationSettings | null;
  /** One full set of pages is drawn for each copy, with its name under the title. */
  copies: ChallanCopy[];
}

interface PagePlan {
  from: number;
  to: number;
  /** Empty height under the last row, so the table reaches down to the foot of the A4 page. */
  fill: number;
}

/** Splits the item rows into full A4 pages. The last page also has to hold the total, if any, and the signatures. */
function planPages(rows: number[], top: number, nextTop: number, foot: number, totalH: number): PagePlan[] {
  const pages: PagePlan[] = [];
  let from = 0;
  for (;;) {
    const room = FOOTNOTE_TOP - SAFETY - (pages.length ? nextTop : top) - HEAD_H;
    const lastRoom = room - totalH - foot;
    const left = rows.slice(from).reduce((a, h) => a + h, 0);
    if (left <= lastRoom || from >= rows.length - 1) {
      return [...pages, { from, to: rows.length, fill: Math.max(0, Math.floor(lastRoom - left)) }];
    }
    let to = from;
    let used = 0;
    // Always keep one row for the last page, so the totals never stand alone.
    while (to < rows.length - 1 && (to === from || used + rows[to] <= room - CONTINUED_H)) {
      used += rows[to];
      to += 1;
    }
    pages.push({ from, to, fill: Math.max(0, Math.floor(room - CONTINUED_H - used)) });
    from = to;
  }
}

/** Kept as drawn while the viewer around it changes, such as when a PDF is being made. */
export const ChallanDocument = memo(forwardRef<HTMLDivElement, ChallanDocumentProps>(function ChallanDocument(
  { challan: c, status, organization: org, copies },
  ref,
) {
  const company = (org?.company_name || SNB_NAME).trim();
  const signature = isSafeRasterImageUri(org?.signature_image) ? org?.signature_image : null;
  const measurerRef = useRef<HTMLDivElement>(null);
  // Nothing is drawn until it is measured, so a long challan is not drawn for every copy only to be split again.
  const [plan, setPlan] = useState<PagePlan[]>([]);

  const units = useMemo(() => new Set(c.items.map((i) => i.unit.toLowerCase())), [c.items]);
  // Adding metres to pieces means nothing, so a quantity total needs one shared unit.
  const totalQty = units.size === 1 ? Number(c.items.reduce((a, i) => a + i.quantity, 0).toFixed(3)) : null;
  const totalH = totalQty === null ? 0 : TOTAL_H;

  useLayoutEffect(() => {
    let live = true;
    const measure = () => {
      const box = measurerRef.current;
      if (!live || !box) return;
      const height = (part: string) => box.querySelector<HTMLElement>(`[data-part="${part}"]`)?.getBoundingClientRect().height ?? 0;
      const rows = Array.from(box.querySelectorAll('[data-row]'), (row) => row.getBoundingClientRect().height);
      const next = planPages(rows, PAD_TOP + height('top'), PAD_TOP + height('next-top'), height('foot'), totalH);
      setPlan((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
    };
    measure();
    // Line breaks change once the document font is in.
    void loadDocumentFonts().then(measure);
    return () => {
      live = false;
    };
  }, [c, org, totalH]);

  const customer: Party = {
    name: c.consignee_name, address: c.consignee_address, city: c.consignee_city, pincode: c.consignee_pincode,
    state: c.consignee_state, gstin: c.consignee_gstin, phone: c.consignee_phone,
  };
  const buyer: Party | null = c.buyer_same === false
    ? { name: c.buyer_name, address: c.buyer_address, city: c.buyer_city, pincode: c.buyer_pincode, state: c.buyer_state, gstin: c.buyer_gstin, phone: c.buyer_phone }
    : null;
  const hasHsn = c.items.some((i) => i.hsn_code);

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
      <div style={{ textAlign: 'center', color: MUTED, fontWeight: 500, marginBottom: '12px' }}>{CHALLAN_COPIES.find(([key]) => key === copy)?.[1]}</div>

      <div style={{ display: 'flex', border: BOX, marginBottom: '12px' }}>
        <div style={{ ...detailBox, borderRight: BOX }}>
          <div style={boxTitle}>CHALLAN DETAILS</div>
          <Details
            rows={[
              ['Challan no.', c.challan_number],
              ['Challan date', dmy(c.challan_date)],
              ['Reason', (c.reason === 'others' && c.reason_other) || challanReasonLabel(c.reason)],
              ['Order / ref. no.', c.order_ref_no],
              ['Order date', dmy(c.order_date)],
              ['Transport', [c.transport_mode, c.vehicle_number].filter(Boolean).join(' · ')],
              ['Transporter', c.transporter_name],
              ['LR / docket no.', c.lr_number],
              ['E-way bill no.', c.eway_bill_no],
              ['Removed on', dmyTime(c.removal_at)],
            ]}
          />
        </div>
        <div style={detailBox}>
          <div style={boxTitle}>CUSTOMER</div>
          <Details rows={partyDetails(customer)} />
          {buyer && (
            <>
              <div style={{ ...boxTitle, marginTop: '9px' }}>BUYER</div>
              <Details rows={partyDetails(buyer)} />
            </>
          )}
        </div>
      </div>
    </>
  );

  const nextTop = <div style={{ paddingBottom: '14px' }}>{header(true)}</div>;

  const cell: CSSProperties = { borderLeft: CELL, borderBottom: `1px solid ${LINE}`, padding: '5px 5px', lineHeight: '17px', overflowWrap: 'anywhere' };
  const centre: CSSProperties = { ...cell, textAlign: 'center' };
  const totalCell: CSSProperties = { height: `${TOTAL_H}px`, padding: '0 5px', background: '#eeeeee', borderTop: BOX, borderBottom: BOX, fontWeight: 700 };

  const table = (page: PagePlan, last: boolean) => (
    <table style={{ width: `${BODY_W}px`, borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed', borderRight: BOX, borderTop: BOX, borderBottom: last && totalQty !== null ? undefined : BOX, fontSize: '10.5px' }}>
      <colgroup>
        <col style={{ width: '41px' }} />
        <col style={{ width: `${BODY_W - FIXED_COLUMNS_W - (hasHsn ? HSN_W : 0)}px` }} />
        {hasHsn && <col style={{ width: `${HSN_W}px` }} />}
        <col style={{ width: '80px' }} />
        <col style={{ width: '70px' }} />
        <col style={{ width: `${REMARKS_W}px` }} />
      </colgroup>
      <thead>
        <tr>
          {['S.NO', 'DESCRIPTION OF GOODS', ...(hasHsn ? ['HSN CODE'] : []), 'QTY', 'UNIT', 'REMARKS'].map((label, i) => (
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
            {hasHsn && <td style={centre}>{item.hsn_code}</td>}
            <td style={centre}>{item.quantity}</td>
            <td style={centre}>{item.unit}</td>
            <td style={cell}>{item.remarks}</td>
          </tr>
        ))}
        {page.fill > 0 && (
          <tr>
            {Array.from({ length: hasHsn ? 6 : 5 }, (_, i) => (
              <td key={i} style={{ height: `${page.fill}px`, padding: 0, borderLeft: i ? CELL : BOX }} />
            ))}
          </tr>
        )}
        {last && totalQty !== null && (
          <tr>
            <td style={{ ...totalCell, borderLeft: BOX }} />
            <td colSpan={hasHsn ? 2 : 1} style={{ ...totalCell, textAlign: 'right', paddingRight: '14px' }}>
              TOTAL QUANTITY
            </td>
            <td style={{ ...totalCell, textAlign: 'center' }}>{totalQty}</td>
            <td style={{ ...totalCell, textAlign: 'center' }}>{c.items[0]?.unit}</td>
            <td style={totalCell} />
          </tr>
        )}
      </tbody>
    </table>
  );

  const signBox: CSSProperties = { width: '220px', border: `1px solid ${INK}`, padding: '7px 10px 4px', display: 'flex', flexDirection: 'column' };
  const signSpace: CSSProperties = { textAlign: 'center', color: MUTED, marginTop: 'auto', borderTop: `1px solid ${INK}`, paddingTop: '1px' };
  const signLine = (label: string, value?: string | null) => (
    <div style={{ display: 'flex', alignItems: 'flex-end', minHeight: '19px', color: MUTED }}>
      <span style={{ width: '39px', flexShrink: 0 }}>{label}</span>
      <span style={{ flex: '1 1 0', minWidth: 0, minHeight: '17px', color: INK, borderBottom: `1px solid ${MUTED}`, overflowWrap: 'anywhere' }}>{value}</span>
    </div>
  );

  const foot = (
    <div style={{ paddingTop: '8px' }}>
      {c.remarks && (
        <div style={{ overflowWrap: 'anywhere' }}>
          <b>Remarks:</b> {c.remarks}
        </div>
      )}

      <div style={{ ...spaced, marginTop: '16px', minHeight: '112px', alignItems: 'stretch' }}>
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
        <div style={signBox}>
          <div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>For {company.toUpperCase()}</div>
          {signature && <img src={signature} alt="" style={{ maxHeight: '44px', maxWidth: '165px', objectFit: 'contain', display: 'block', margin: 'auto auto 2px' }} />}
          <div style={{ ...signSpace, marginTop: signature ? 0 : 'auto' }}>Authorised Signatory</div>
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
        {table({ from: 0, to: c.items.length, fill: 0 }, true)}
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
}));
