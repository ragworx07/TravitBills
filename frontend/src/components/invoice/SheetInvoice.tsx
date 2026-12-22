import { cloneElement, useEffect, useLayoutEffect, useReducer, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { DOCUMENT_FONT, loadDocumentFonts } from '../../brand/documentFonts';
import { INVOICE_COPIES, type InvoiceCopy } from '../../hooks/useInvoiceCopies';
import type { BillItem } from '../../types/api';
import { amountToIndianRupeesWords } from '../../utils/numberToWords';
import { isSafeRasterImageUri } from '../../utils/sanitize';
import type { PaperSpec } from './formats';
import { money, pct, quantity, signedMoney, type DetailCell, type InvoiceModel, type Party } from './model';
import { paginate, type FlowUnit } from './paginate';
import {
  bankRows,
  declaration,
  DetailRows,
  footerHead,
  FRAME,
  GAP,
  HAIR,
  HEAVY,
  INK,
  InvoiceLogo,
  Label,
  MUTED,
  NUM,
  Pair,
  QrSlot,
  sectionTitle,
  SHADE,
  textPieces,
  TickBox,
  WRAP,
} from './parts';

/*
 * The invoice on A4 sheets. Nothing has a guessed size:
 *
 * 1. A hidden copy with free column widths shows how wide each column wants to be (`fitColumns`).
 * 2. A second hidden copy, drawn with those widths, gives the real height of every row and block.
 * 3. `paginate` deals the rows and blocks out to pages.
 *
 * All three run before the browser paints, and again whenever the bill, the fonts or the logo
 * change. Preview, print and PDF then use the same finished pages.
 */

const LOGO_WIDTH = 170;
const TOTALS_MIN_WIDTH = 226;
/** Kept free on each page for rounding differences between screen and printer. */
const PAGE_SLACK = 8;
/** The item description keeps at least this share of the table; figures shrink instead. */
const DESCRIPTION_SHARE = 0.28;
const ITEM_FONT = 10;
const TAX_FONT = 9.5;
const MIN_FONT = 7;
/** A description typed over more lines than this continues in a second row, so it can cross pages. */
const MAX_ROW_LINES = 18;
/** Terms longer than this use the full page width and may run on to the next page. */
const LONG_TERMS = 900;
const LONG_NOTES = 900;
/** More tax rows than this get their own full-width table instead of the space beside the totals. */
const MAX_TAX_ROWS_BESIDE = 9;

interface Columns {
  widths: number[];
  font: number;
}

interface Fit {
  items: Columns;
  tax: Columns | null;
  /** The tax table fits beside the totals box. */
  taxBeside: boolean;
  totalsWidth: number;
}

interface Plan {
  pages: string[][];
  /** Below 1 when the pages are drawn slightly smaller to save a nearly empty last sheet. */
  scale: number;
}

interface Unit extends Omit<FlowUnit, 'height'> {
  node: ReactNode;
}

/** Widths of a table drawn with free column widths, scaled down when they cannot fit. */
function fitColumns(table: HTMLTableElement, available: number, font: number, flexible: number | null): Columns {
  const natural = Array.from(table.rows[0].cells, (cell) => Math.ceil(cell.getBoundingClientRect().width) + 1);
  if (flexible === null) {
    const wanted = natural.reduce((a, b) => a + b, 0);
    const scale = Math.max(MIN_FONT / font, Math.min(1, available / wanted));
    const widths = natural.map((width) => width * scale);
    const spare = Math.max(0, available - wanted * scale) / widths.length;
    return { widths: widths.map((width) => width + spare), font: font * scale };
  }
  const others = natural.reduce((a, b, i) => (i === flexible ? a : a + b), 0);
  const scale = Math.max(MIN_FONT / font, Math.min(1, (available * (1 - DESCRIPTION_SHARE)) / others));
  const widths = natural.map((width) => width * scale);
  widths[flexible] = available - others * scale;
  return { widths, font: font * scale };
}

/** Rows of up to four cells across the full width. A cell marked full takes a row of its own. */
function cellRows(cells: DetailCell[], perRow: number): DetailCell[][] {
  const rows: DetailCell[][] = [];
  let run: DetailCell[] = [];
  const flush = () => {
    // Spread evenly, so the last row is never one stretched cell under full rows.
    const count = run.length <= perRow + 1 && run.length <= 4 ? 1 : Math.ceil(run.length / perRow);
    for (let r = 0, start = 0; r < count && run.length; r += 1) {
      const size = Math.ceil((run.length - start) / (count - r));
      rows.push(run.slice(start, start + size));
      start += size;
    }
    run = [];
  };
  for (const cell of cells) {
    if (cell.full) {
      flush();
      rows.push([cell]);
    } else run.push(cell);
  }
  flush();
  return rows;
}

/* Table padding is in em, so a table drawn with smaller figures keeps its proportions. */
const th: CSSProperties = {
  background: SHADE,
  borderBottom: `1px solid ${INK}`,
  borderLeft: HAIR,
  fontWeight: 700,
  fontSize: '0.9em',
  padding: '0.65em 0.55em',
  verticalAlign: 'middle',
  lineHeight: 1.25,
  overflowWrap: 'normal',
  wordBreak: 'normal',
};
const td: CSSProperties = { borderLeft: HAIR, borderBottom: HAIR, padding: '0.5em', verticalAlign: 'middle', lineHeight: 1.35 };
const tot: CSSProperties = {
  borderLeft: HAIR,
  borderTop: HAIR,
  padding: '0.6em 0.5em',
  fontWeight: 700,
  background: SHADE,
  lineHeight: 1.35,
};
const first: CSSProperties = { borderLeft: 0 };
const center: CSSProperties = { textAlign: 'center' };

interface TableSpec {
  head: ReactNode;
  title?: string;
  /** The item table: thick top line, full width. */
  heavy?: boolean;
  /** Text size before any shrinking, in pixels. */
  font: number;
}

function FlowTable({ spec, columns, continued, children }: { spec: TableSpec; columns: Columns | null; continued?: boolean; children: ReactNode }) {
  return (
    <div>
      {spec.title && (
        <div style={{ ...sectionTitle, marginBottom: '4px' }}>
          {spec.title}
          {continued && ' (continued)'}
        </div>
      )}
      <table
        style={{
          borderCollapse: 'collapse',
          border: FRAME,
          borderTop: spec.heavy ? HEAVY : FRAME,
          width: columns ? `${columns.widths.reduce((a, b) => a + b, 1)}px` : spec.heavy ? '100%' : 'auto',
          tableLayout: columns ? 'fixed' : 'auto',
          fontSize: `${columns?.font ?? spec.font}px`,
        }}
      >
        {columns && (
          <colgroup>
            {columns.widths.map((w, i) => (
              <col key={i} style={{ width: `${w}px` }} />
            ))}
          </colgroup>
        )}
        <thead>{spec.head}</thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** A short code or unit: one line normally, wrapped inside a capped width when unusually long. */
function Short({ text, max }: { text: string; max: number }) {
  return text.length <= max ? (
    <span style={{ whiteSpace: 'nowrap' }}>{text}</span>
  ) : (
    <span style={{ display: 'inline-block', width: `${max * 0.68}em`, overflowWrap: 'anywhere' }}>{text}</span>
  );
}

function descriptionParts(item: BillItem): string[] {
  const lines = (item.description || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const parts: string[] = [];
  for (let i = 0; i < lines.length; i += MAX_ROW_LINES) parts.push(lines.slice(i, i + MAX_ROW_LINES).join('\n'));
  return parts.length ? parts : [''];
}

export function SheetInvoice({ model, paper, copies }: { model: InvoiceModel; paper: PaperSpec; copies: (InvoiceCopy | null)[] }) {
  const m = model;
  const width = paper.width - paper.side * 2;
  const pageHeight = paper.height ?? 0;
  const landscape = paper.width > pageHeight;

  const probeRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<Fit | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [, remeasure] = useReducer((n: number) => n + 1, 0);

  /* ---------- Items table ---------- */
  const itemsTable: TableSpec = {
    heavy: true,
    font: ITEM_FONT,
    head: (
      <tr>
        <th style={{ ...th, ...first, ...center }}>#</th>
        <th style={{ ...th, textAlign: 'left', width: fit ? undefined : '100%' }}>Description of Goods / Services</th>
        <th style={{ ...th, ...center }}>HSN/SAC</th>
        <th style={{ ...th, textAlign: 'right' }}>Qty</th>
        <th style={{ ...th, ...center }}>Unit</th>
        <th style={{ ...th, ...NUM }}>Rate (₹)</th>
        <th style={{ ...th, ...center }}>Disc %</th>
        <th style={{ ...th, textAlign: 'right' }}>{m.isGst ? 'Taxable Value (₹)' : 'Amount (₹)'}</th>
        {m.isGst && <th style={{ ...th, ...center }}>GST %</th>}
        {m.isGst && <th style={{ ...th, ...NUM }}>Amount (₹)</th>}
      </tr>
    ),
  };

  const units: Unit[] = [];

  m.items.forEach((item, index) => {
    const parts = descriptionParts(item);
    parts.forEach((text, part) => {
      const top = part === 0;
      units.push({
        id: `item-${index}-${part}`,
        table: 'items',
        gap: GAP,
        keepWithNext: index === m.items.length - 1 && part === parts.length - 1,
        node: (
          <tr>
            <td style={{ ...td, ...first, ...center, whiteSpace: 'nowrap' }}>{top ? index + 1 : ''}</td>
            <td style={{ ...td, ...WRAP, fontWeight: 500 }}>{text}</td>
            <td style={{ ...td, ...center }}>{top && <Short text={item.hsn_code || ''} max={12} />}</td>
            <td style={{ ...td, ...NUM }}>{top && quantity(item.quantity)}</td>
            <td style={{ ...td, ...center }}>{top && <Short text={item.unit || ''} max={10} />}</td>
            <td style={{ ...td, ...NUM }}>{top && money(item.rate)}</td>
            <td style={{ ...td, ...center, whiteSpace: 'nowrap' }}>{top && m.discPct(item)}</td>
            <td style={{ ...td, ...NUM, fontWeight: m.isGst ? 400 : 700 }}>{top && money(item.amount)}</td>
            {m.isGst && <td style={{ ...td, ...center, whiteSpace: 'nowrap' }}>{top && pct(item.tax_rate)}</td>}
            {m.isGst && <td style={{ ...td, ...NUM, fontWeight: 700 }}>{top && money(Number(item.amount || 0) + m.lineTax(item))}</td>}
          </tr>
        ),
      });
    });
  });

  const taxBeside = fit?.taxBeside ?? true;
  units.push({
    id: 'items-total',
    table: 'items',
    gap: GAP,
    keepWithNext: true,
    node: (
      <tr>
        <td style={{ ...tot, ...first }} />
        <td style={tot}>Total</td>
        <td style={tot} />
        <td style={{ ...tot, ...NUM }}>{quantity(m.totalQty)}</td>
        <td style={tot} />
        <td style={tot} />
        <td style={tot} />
        <td style={{ ...tot, ...NUM }}>{money(m.taxable)}</td>
        {m.isGst && <td style={tot} />}
        {m.isGst && <td style={{ ...tot, ...NUM }}>{money(m.itemsTotal)}</td>}
      </tr>
    ),
  });

  /* ---------- Tax summary ---------- */
  // Only the taxes this invoice uses get columns: CGST and SGST, or IGST, or all three if mixed.
  const useIgst = m.igst > 0 || (m.interState && m.cgst + m.sgst === 0);
  const useCgst = m.cgst + m.sgst > 0 || !useIgst;
  const taxTable: TableSpec = {
    title: 'HSN / SAC-wise Tax Summary',
    font: TAX_FONT,
    head: (
      <tr>
        <th style={{ ...th, ...first, ...center }}>HSN/SAC</th>
        <th style={{ ...th, ...NUM }}>Taxable (₹)</th>
        {useCgst && <th style={{ ...th, ...center }}>CGST</th>}
        {useCgst && <th style={{ ...th, ...NUM }}>Amt (₹)</th>}
        {useCgst && <th style={{ ...th, ...center }}>SGST</th>}
        {useCgst && <th style={{ ...th, ...NUM }}>Amt (₹)</th>}
        {useIgst && <th style={{ ...th, ...center }}>IGST</th>}
        {useIgst && <th style={{ ...th, ...NUM }}>Amt (₹)</th>}
        <th style={{ ...th, textAlign: 'right' }}>Total Tax (₹)</th>
      </tr>
    ),
  };
  const rate = (amount: number, value: number) => (
    <td style={{ ...td, ...center, whiteSpace: 'nowrap' }}>{amount > 0 ? pct(value) : '–'}</td>
  );
  const taxRows: ReactNode[] = m.hsnRows.map((row, i) => (
    <tr key={i}>
      <td style={{ ...td, ...first, ...center }}>
        <Short text={row.hsn} max={12} />
      </td>
      <td style={{ ...td, ...NUM }}>{money(row.taxable)}</td>
      {useCgst && rate(row.cgst, row.cgstRate)}
      {useCgst && <td style={{ ...td, ...NUM }}>{money(row.cgst)}</td>}
      {useCgst && rate(row.sgst, row.sgstRate)}
      {useCgst && <td style={{ ...td, ...NUM }}>{money(row.sgst)}</td>}
      {useIgst && rate(row.igst, row.igstRate)}
      {useIgst && <td style={{ ...td, ...NUM }}>{money(row.igst)}</td>}
      <td style={{ ...td, ...NUM }}>{money(row.cgst + row.sgst + row.igst)}</td>
    </tr>
  ));
  const taxTotalRow = (
    <tr key="total">
      <td style={{ ...tot, ...first }}>Total</td>
      <td style={{ ...tot, ...NUM }}>{money(m.taxable)}</td>
      {useCgst && <td style={tot} />}
      {useCgst && <td style={{ ...tot, ...NUM }}>{money(m.cgst)}</td>}
      {useCgst && <td style={tot} />}
      {useCgst && <td style={{ ...tot, ...NUM }}>{money(m.sgst)}</td>}
      {useIgst && <td style={tot} />}
      {useIgst && <td style={{ ...tot, ...NUM }}>{money(m.igst)}</td>}
      <td style={{ ...tot, ...NUM }}>{money(m.taxTotal)}</td>
    </tr>
  );
  const hasTax = m.isGst && taxRows.length > 0;
  /* ---------- Totals ---------- */
  const sumCell: CSSProperties = { padding: '5px 10px', borderBottom: HAIR, lineHeight: 1.4 };
  const sumRow = (label: string, value: string, bold = false) => (
    <tr key={label}>
      <td style={{ ...sumCell, fontWeight: bold ? 700 : 400, whiteSpace: 'nowrap' }}>{label}</td>
      <td style={{ ...sumCell, fontWeight: bold ? 700 : 400, ...NUM }}>{value}</td>
    </tr>
  );
  const totalsBox = (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '10px', border: FRAME }}>
      <tbody>
        {sumRow('Gross Value', money(m.grossValue))}
        {m.discount > 0 && sumRow('Less: Discount', `(${money(m.discount)})`)}
        {sumRow(m.isGst ? 'Taxable Value' : 'Sub Total', money(m.taxable), true)}
        {m.isGst && sumRow('CGST', money(m.cgst))}
        {m.isGst && sumRow('SGST / UTGST', money(m.sgst))}
        {m.isGst && sumRow('IGST', money(m.igst))}
        {sumRow('Round Off', signedMoney(m.roundOff))}
        <tr style={{ background: SHADE }}>
          <td style={{ padding: '8px 0 8px 10px', fontWeight: 700, whiteSpace: 'nowrap', borderTop: `1px solid ${INK}` }}>
            {`${m.docWord === 'Credit Note' ? 'NOTE' : m.docWord.toUpperCase()} TOTAL (₹)`}
          </td>
          <td style={{ padding: '8px 10px 8px 14px', fontWeight: 700, fontSize: '15px', lineHeight: 1.4, borderTop: `1px solid ${INK}`, ...NUM }}>
            {money(m.total)}
          </td>
        </tr>
        {m.paid > 0 && sumRow('Amount Received', money(m.paid))}
        {m.paid > 0 && sumRow('Balance Due', money(m.balance), true)}
      </tbody>
    </table>
  );
  const notePieces = m.notes.length > LONG_NOTES || m.notes.split('\n').length > 10 ? textPieces(m.notes) : null;
  const totalsWidth = fit?.totalsWidth ?? TOTALS_MIN_WIDTH;
  units.push({
    id: 'totals',
    gap: GAP,
    keepWithNext: true,
    node: (
      <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 0', minWidth: 0 }}>
          {hasTax && taxBeside && (
            <FlowTable spec={taxTable} columns={fit?.tax ?? null}>
              {taxRows}
              {taxTotalRow}
            </FlowTable>
          )}
          {m.notes && !notePieces && (
            <div style={{ marginTop: hasTax && taxBeside ? '6px' : 0, fontSize: '9px', ...WRAP }}>
              <b>Notes:</b> {m.notes}
            </div>
          )}
        </div>
        <div style={{ width: `${totalsWidth}px`, flexShrink: 0 }}>{totalsBox}</div>
      </div>
    ),
  });

  /* ---------- Amount in words ---------- */
  units.push({
    id: 'words',
    gap: GAP,
    node: (
      <div style={{ display: 'flex', alignItems: 'center', gap: '14px', border: FRAME, borderTop: HEAVY, padding: '7px 9px' }}>
        <div style={{ ...sectionTitle, flexShrink: 0 }}>Amount in Words</div>
        <div style={{ flex: '1 1 0', minWidth: 0, fontSize: '11px', fontWeight: 500 }}>
          Indian Rupees {amountToIndianRupeesWords(m.total)}
        </div>
        {m.isGst && m.taxTotal > 0 && (
          <div style={{ width: '34%', fontSize: '8.5px', color: MUTED, lineHeight: 1.35 }}>
            Tax amount: Rupees {amountToIndianRupeesWords(m.taxTotal)}
          </div>
        )}
      </div>
    ),
  });

  /* ---------- A tax summary too big for the space beside the totals ---------- */
  if (hasTax && !taxBeside) {
    taxRows.forEach((node, i) =>
      units.push({ id: `tax-${i}`, table: 'tax', gap: GAP, keepWithNext: i === taxRows.length - 1, node }),
    );
    units.push({ id: 'tax-total', table: 'tax', gap: GAP, node: taxTotalRow });
  }

  /* ---------- Long notes and terms, a few lines at a time ---------- */
  notePieces?.forEach((piece, i) =>
    units.push({
      id: `note-${i}`,
      gap: i ? 2 : GAP,
      node: (
        <div style={{ fontSize: '9px', ...WRAP }}>
          {i === 0 && <b>Notes: </b>}
          {piece}
        </div>
      ),
    }),
  );
  const longTerms = m.terms.join('').length > LONG_TERMS || m.terms.length > 12;
  const termRow = (term: string, number: number | null, key: number) => (
    <div key={key} style={{ display: 'flex', gap: '5px', marginTop: key && !longTerms ? '2px' : 0 }}>
      {m.terms.length > 1 && <span style={{ width: '14px', flexShrink: 0, ...NUM }}>{number && `${number}.`}</span>}
      <span style={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' }}>{term}</span>
    </div>
  );
  if (longTerms) {
    units.push({ id: 'terms', gap: GAP, keepWithNext: true, node: <div style={footerHead}>Terms &amp; Conditions</div> });
    m.terms.forEach((term, t) =>
      textPieces(term).forEach((piece, p) =>
        units.push({
          id: `term-${t}-${p}`,
          gap: p ? 0 : 3,
          node: <div style={{ fontSize: '8.5px', lineHeight: 1.4, padding: '0 9px' }}>{termRow(piece, p ? null : t + 1, 1)}</div>,
        }),
      ),
    );
  }

  /* ---------- Bank | UPI | Terms | Signatory ---------- */
  const columnEdge = { borderRight: FRAME };
  units.push({
    id: 'payment',
    gap: GAP,
    keepWithNext: true,
    node: (
      <div style={{ display: 'flex', border: FRAME, borderTop: HEAVY, fontSize: '9.5px' }}>
        {m.hasBank && (
          <div style={{ ...columnEdge, ...(longTerms ? { flex: '1 1 0', minWidth: 0 } : { width: '39%', flexShrink: 0 }) }}>
            <div style={footerHead}>Bank Details</div>
            <div style={{ display: 'flex', gap: '8px', padding: '5px 9px' }}>
              <div style={{ flex: '1 1 0', minWidth: 0 }}>
                <DetailRows rows={[['A/c Name', <b>{m.orgUpper}</b>]]} />
                {m.accounts.map((account, i) => (
                  <div key={i} style={{ borderTop: HAIR, marginTop: '3px', paddingTop: '3px' }}>
                    <DetailRows rows={bankRows(account)} />
                  </div>
                ))}
                {m.org?.upi_id && (
                  <div style={{ borderTop: HAIR, marginTop: '3px', paddingTop: '3px' }}>
                    <DetailRows rows={[['UPI', m.org.upi_id]]} />
                  </div>
                )}
              </div>
              {m.upiText && <QrSlot text={m.upiText} level="M" size={70} alt="UPI payment QR code" caption="Scan to pay" />}
            </div>
          </div>
        )}
        {!longTerms && (
          <div style={{ ...columnEdge, flex: '1 1 0', minWidth: 0 }}>
            <div style={footerHead}>Terms &amp; Conditions</div>
            <div style={{ padding: '5px 9px', fontSize: '8.5px', lineHeight: 1.4 }}>{m.terms.map((term, i) => termRow(term, i + 1, i))}</div>
          </div>
        )}
        {longTerms && !m.hasBank && <div style={{ ...columnEdge, flex: '1 1 0' }} />}
        <div style={{ width: '25%', flexShrink: 0, display: 'flex', flexDirection: 'column' }}>
          <div style={{ ...footerHead, textTransform: 'none', letterSpacing: 0, textAlign: 'center', overflowWrap: 'anywhere' }}>For {m.orgUpper}</div>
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
            {isSafeRasterImageUri(m.signature) ? (
              <img
                src={m.signature}
                alt="Authorised Signatory"
                style={{ height: '38px', maxWidth: '100%', objectFit: 'contain', marginBottom: '4px', display: 'block' }}
              />
            ) : null}
            <div style={{ width: '100%', borderTop: HAIR, paddingTop: '3px', fontWeight: 700 }}>Authorised Signatory</div>
            {(m.org?.signatory_name || m.org?.signatory_designation) && (
              <div style={{ fontSize: '8.5px', color: MUTED }}>
                {[m.org?.signatory_name, m.org?.signatory_designation].filter(Boolean).join(' · ')}
              </div>
            )}
          </div>
        </div>
      </div>
    ),
  });
  units.push({
    id: 'declaration',
    gap: 8,
    node: (
      <div style={{ fontSize: '8.5px', textAlign: 'center' }}>
        {declaration(m)}
        <div style={{ fontStyle: 'italic', color: MUTED, marginTop: '2px' }}>This is a computer-generated {m.docWord.toLowerCase()}.</div>
      </div>
    ),
  });

  /* ---------- Page 1 heading ---------- */
  const partyBlock = (title: string, party: Party, edge: boolean) => (
    <div key={title} style={{ flex: '1 1 0', minWidth: 0, padding: '6px 9px 7px', borderLeft: edge ? FRAME : 0, fontSize: '9.5px', overflowWrap: 'anywhere' }}>
      <div style={{ ...sectionTitle, marginBottom: '3px' }}>{title}</div>
      <div style={{ fontWeight: 700, fontSize: '10.5px' }}>{party.name}</div>
      {party.address && <div style={{ whiteSpace: 'pre-line' }}>{party.address}</div>}
      {party.cityLine && <div>{party.cityLine}</div>}
      {(m.isGst || party.stateCode) && (
        <div>
          {m.isGst && <Pair k="GSTIN" v={party.gstin || 'Unregistered'} />}
          <Pair k="State Code" v={party.stateCode} />
        </div>
      )}
      {party.contact && (
        <div>
          <b>Contact</b> {party.contact}
        </div>
      )}
    </div>
  );
  const rows = cellRows(m.cells, 3);
  const details = (
    <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start', flex: '1 1 0', minWidth: 0 }}>
      <div style={{ flex: '1 1 0', minWidth: 0, border: FRAME }}>
        {rows.map((row, r) => (
          <div key={r} style={{ display: 'flex', borderTop: r ? HAIR : 0 }}>
            {row.map((cell, c) => (
              <div key={cell.label} style={{ flex: '1 1 0', minWidth: 0, padding: '4px 7px 5px', borderLeft: c ? HAIR : 0 }}>
                <Label>{cell.label}</Label>
                <div
                  style={{
                    fontSize: cell.label === 'IRN' ? '9px' : '10.5px',
                    fontWeight: r === 0 ? 700 : 500,
                    overflowWrap: 'anywhere',
                    lineHeight: 1.35,
                  }}
                >
                  {cell.value}
                </div>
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
  const parties = (
    <div style={{ display: 'flex', border: FRAME, borderTop: HEAVY, ...(landscape ? { flex: '1.35 1 0', minWidth: 0 } : null) }}>
      {partyBlock('Billed To', m.billTo, false)}
      {partyBlock('Shipped To', m.shipTo, true)}
    </div>
  );
  const heading = (copy: InvoiceCopy | null) => (
    <div style={{ paddingBottom: `${GAP}px` }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '16px', paddingBottom: '8px', borderBottom: '2.5px solid #111' }}>
        <InvoiceLogo model={m} width={LOGO_WIDTH} />
        <div style={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' }}>
          <div style={{ fontSize: '13px', fontWeight: 700, lineHeight: 1.2, letterSpacing: '0.02em' }}>{m.orgUpper}</div>
          {(m.org?.tagline || (m.org?.trade_name && m.org.trade_name !== m.orgName)) && (
            <div style={{ fontStyle: 'italic', color: MUTED, fontSize: '9px', marginTop: '1px' }}>{m.org?.tagline || m.org?.trade_name}</div>
          )}
          <div style={{ fontSize: '9px', marginTop: '3px', lineHeight: 1.45 }}>
            {m.orgAddress && <div>{m.orgAddress}</div>}
            <div>
              {m.isGst && <Pair k="GSTIN" v={m.org?.gstin || 'Not configured'} />}
              <Pair k="PAN" v={m.org?.pan} />
              <Pair k="CIN/Udyam" v={m.org?.registration_no} />
            </div>
            <div>
              <Pair k="Tel" v={m.org?.phone} />
              <Pair k="Email" v={m.org?.email} />
              <Pair k="Web" v={m.org?.website} />
            </div>
          </div>
        </div>
        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div style={{ fontSize: '19px', fontWeight: 600, letterSpacing: '0.04em', lineHeight: 1.15 }}>{m.docHeading.toUpperCase()}</div>
          {m.cancelled && <div style={{ fontWeight: 700, fontSize: '11px', marginTop: '2px' }}>CANCELLED</div>}
          {m.isQuote ? (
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
      {landscape ? (
        <div style={{ display: 'flex', gap: '12px', marginTop: `${GAP}px`, alignItems: 'flex-start' }}>
          {details}
          {parties}
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', marginTop: `${GAP}px` }}>{details}</div>
          <div style={{ marginTop: `${GAP}px` }}>{parties}</div>
        </>
      )}
    </div>
  );

  /* ---------- Later pages and page footer ---------- */
  const shortHeading = (copy: InvoiceCopy | null) => (
    <div style={{ paddingBottom: `${GAP}px` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '16px', borderBottom: '2.5px solid #111', paddingBottom: '6px' }}>
        <div style={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' }}>
          <div style={{ fontWeight: 700, fontSize: '11px' }}>{m.orgUpper}</div>
          <div style={{ fontSize: '9px' }}>
            <b>Billed To</b> {m.billTo.name}
          </div>
        </div>
        <div style={{ textAlign: 'right', flexShrink: 0, maxWidth: '50%' }}>
          <div style={{ fontWeight: 600, fontSize: '11px', letterSpacing: '0.04em' }}>
            {m.docHeading.toUpperCase()}
            {m.cancelled && ' · CANCELLED'}
          </div>
          <div style={{ fontSize: '9px', overflowWrap: 'anywhere' }}>
            <b>{m.number}</b> · {m.date}
            {copy && ` · ${INVOICE_COPIES.find(([key]) => key === copy)?.[1]}`}
          </div>
        </div>
      </div>
    </div>
  );
  const footer = (page: number, pages: number) => (
    <div style={{ paddingTop: `${GAP}px` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', borderTop: `1px solid ${INK}`, paddingTop: '4px', fontSize: '8px', color: MUTED }}>
        <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          {[m.orgUpper, m.org?.city, m.isGst && m.org?.gstin ? `GSTIN ${m.org.gstin}` : ''].filter(Boolean).join(' · ')}
        </span>
        <span style={{ flexShrink: 0, maxWidth: '60%', overflowWrap: 'anywhere', textAlign: 'right' }}>
          {m.docWord} {m.number} · Page {page} of {pages}
        </span>
      </div>
    </div>
  );

  /* ---------- Measuring ---------- */
  useLayoutEffect(() => {
    const probe = probeRef.current;
    if (!probe || !probe.offsetWidth) return;
    const table = (name: string) => probe.querySelector<HTMLTableElement>(`[data-probe="${name}"] table`);
    const itemsProbe = table('items');
    const totalsProbe = table('totals');
    if (!itemsProbe || !totalsProbe) return;
    const totals = Math.max(TOTALS_MIN_WIDTH, Math.ceil(totalsProbe.getBoundingClientRect().width) + 2);
    const taxProbe = table('tax');
    const besideRoom = width - 12 - totals;
    const beside = !taxProbe || (taxProbe.getBoundingClientRect().width + taxProbe.rows[0].cells.length * 2 <= besideRoom && m.hsnRows.length <= MAX_TAX_ROWS_BESIDE);
    const next: Fit = {
      // One pixel less: the outer borders are drawn half outside the columns.
      items: fitColumns(itemsProbe, width - 1, ITEM_FONT, 1),
      tax: taxProbe && fitColumns(taxProbe, (beside ? besideRoom : width) - 1, TAX_FONT, null),
      taxBeside: beside,
      totalsWidth: totals,
    };
    if (JSON.stringify(next) !== JSON.stringify(fit)) setFit(next);
  });

  useLayoutEffect(() => {
    const root = measureRef.current;
    if (!root || !root.offsetWidth || !fit) return;
    const height = (selector: string) => root.querySelector(selector)?.getBoundingClientRect().height ?? 0;
    const flow: FlowUnit[] = units.map(({ node: _node, ...unit }) => ({
      ...unit,
      height: height(unit.table ? `tr[data-unit="${unit.id}"]` : `[data-unit="${unit.id}"]`),
    }));
    const tableHead = (name: string) => {
      const block = root.querySelector(`[data-table="${name}"]`);
      const body = block?.querySelector('tbody');
      // Everything around the rows: title, column headings and the outer border.
      return block && body ? block.getBoundingClientRect().height - body.getBoundingClientRect().height : 0;
    };
    const inner = pageHeight - paper.edge * 2 - height('[data-part="footer"]') - PAGE_SLACK;
    const heads = { items: tableHead('items'), tax: tableHead('tax') };
    const attempt = (scale: number) =>
      paginate(flow, {
        first: inner / scale - height('[data-part="heading"]'),
        rest: inner / scale - height('[data-part="short"]'),
        tableHeads: heads,
      });

    let pages = attempt(1);
    let scale = 1;
    // A second sheet for a few last lines is saved by drawing everything slightly smaller.
    if (pages.length > 1) {
      const smallest = pages.length === 2 ? 0.87 : 0.94;
      for (let s = 0.97; s >= smallest; s -= 0.02) {
        const tighter = attempt(s);
        if (tighter.length < pages.length) {
          pages = tighter;
          scale = Number(s.toFixed(2));
          break;
        }
      }
    }
    const next = { pages, scale };
    if (JSON.stringify(next) !== JSON.stringify(plan)) setPlan(next);
  });

  // Fonts and pictures arriving late change sizes without a render.
  useEffect(() => {
    let live = true;
    void loadDocumentFonts().then(() => live && remeasure());
    const root = measureRef.current;
    if (!root || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => remeasure());
    observer.observe(root);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, []);

  /* ---------- Drawing ---------- */
  const byId = new Map(units.map((unit) => [unit.id, unit]));
  const withRowId = (unit: Unit) =>
    cloneElement(unit.node as ReactElement<Record<string, unknown>>, { key: unit.id, 'data-unit': unit.id });
  /** Draws units in order, wrapping neighbouring rows of one table in a table with its header. */
  const draw = (ids: string[], seen: Set<string>) => {
    const out: ReactNode[] = [];
    for (let i = 0; i < ids.length; ) {
      const unit = byId.get(ids[i]);
      if (!unit) {
        i += 1;
        continue;
      }
      const run = [unit];
      while (unit.table && byId.get(ids[i + run.length])?.table === unit.table) run.push(byId.get(ids[i + run.length])!);
      const isTax = unit.table === 'tax';
      out.push(
        <div
          key={unit.id}
          data-unit={unit.table ? undefined : unit.id}
          data-table={unit.table}
          style={{ marginTop: i ? `${unit.gap ?? 0}px` : 0 }}
        >
          {unit.table ? (
            <FlowTable spec={isTax ? taxTable : itemsTable} columns={(isTax ? fit?.tax : fit?.items) ?? null} continued={seen.has(unit.table)}>
              {run.map(withRowId)}
            </FlowTable>
          ) : (
            unit.node
          )}
        </div>,
      );
      if (unit.table) seen.add(unit.table);
      i += run.length;
    }
    return out;
  };

  const base: CSSProperties = {
    backgroundColor: '#ffffff',
    color: INK,
    fontFamily: DOCUMENT_FONT,
    fontSize: '10px',
    fontWeight: 400,
    lineHeight: 1.4,
    letterSpacing: 'normal',
    textAlign: 'left',
  };
  const hidden: CSSProperties = { ...base, position: 'absolute', left: 0, top: 0, width: `${width}px`, visibility: 'hidden' };

  return (
    <>
      {/* Outside the page, so the preview's scaling and visibility never change a measurement. */}
      {createPortal(
        <div aria-hidden style={{ position: 'fixed', left: 0, top: 0, width: 0, height: 0, overflow: 'hidden' }}>
          <div ref={probeRef} style={hidden}>
            <div data-probe="items">
              <FlowTable spec={itemsTable} columns={null}>
                {units.filter((unit) => unit.table === 'items').map(withRowId)}
              </FlowTable>
            </div>
            {hasTax && (
              <div data-probe="tax">
                <FlowTable spec={taxTable} columns={null}>
                  {taxRows}
                  {taxTotalRow}
                </FlowTable>
              </div>
            )}
            <div data-probe="totals" style={{ display: 'inline-block' }}>
              {totalsBox}
            </div>
          </div>
          <div ref={measureRef} style={hidden}>
            <div data-part="heading">{heading('original')}</div>
            <div data-part="short">{shortHeading('duplicate')}</div>
            {fit && draw(units.map((unit) => unit.id), new Set())}
            <div data-part="footer">{footer(10, 10)}</div>
          </div>
        </div>,
        document.body,
      )}

      {plan &&
        fit &&
        copies.flatMap((copy) => {
          const seen = new Set<string>();
          return plan.pages.map((ids, index) => (
            <div
              key={`${copy ?? 'only'}-${index}`}
              data-invoice-page=""
              data-invoice-copy={copy ?? ''}
              style={{
                ...base,
                width: `${paper.width}px`,
                height: `${pageHeight}px`,
                padding: `${paper.edge}px ${paper.side}px`,
                boxSizing: 'border-box',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              {/* Shrunk content still counts at full height when printing, so the box keeps it from starting another sheet. */}
              <div style={{ flex: '1 1 0', minHeight: 0, ...(plan.scale < 1 ? { overflow: 'hidden', contain: 'size' } : null) }}>
                <div style={{ width: `${width}px`, ...(plan.scale < 1 ? { transform: `scale(${plan.scale})`, transformOrigin: 'top center' } : null) }}>
                  {index === 0 ? heading(copy) : shortHeading(copy)}
                  {draw(ids, seen)}
                </div>
              </div>
              <div style={{ flexShrink: 0 }}>{footer(index + 1, plan.pages.length)}</div>
            </div>
          ));
        })}
    </>
  );
}
