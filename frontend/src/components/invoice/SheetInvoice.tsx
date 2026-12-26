import { cloneElement, memo, useEffect, useLayoutEffect, useReducer, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { loadInvoiceFonts, TEXT_FONT } from '../../brand/invoiceFonts';
import type { InvoiceCopy } from '../../hooks/useInvoiceCopies';
import type { BillItem } from '../../types/api';
import { center, fitColumns, FlowTable, last, Short, td, th, tot, type Columns, type TableSpec } from './FlowTable';
import type { PaperSpec } from './formats';
import { money, pct, quantity, type InvoiceModel } from './model';
import { paginate, type FlowUnit } from './paginate';
import { barTitle, declaration, GAP, INK, NUM, Strong, textPieces, WRAP } from './parts';
import { Heading, PageFooter, PaymentBox, ShortHeading, TotalsBox, WordsBox } from './SheetBlocks';

/*
 * The invoice on A4 and A5 sheets. Nothing has a guessed size:
 *
 * 1. A hidden copy with free column widths shows how wide each column wants to be (`fitColumns`).
 * 2. A second hidden copy, drawn with those widths, gives the real height of every row and block.
 * 3. `paginate` deals the rows and blocks out to pages.
 *
 * All three run before the browser paints, and again whenever the bill, the fonts or the logo
 * change. Preview, print and PDF then use the same finished pages.
 */

/** Space between the tax summary and the totals box. */
const TOTALS_GAP = 13;
const TOTALS_MIN_WIDTH = 235;
/** Kept free on each page for rounding differences between screen and printer. */
const PAGE_SLACK = 3;
/** Room left and right of a shrunk page before it is cut off, in pixels. */
const CLIP_ROOM = 4;
const ITEM_FONT = 12.7;
const TAX_FONT = 11.5;
/** The tax table is drawn this much smaller, if needed, to stay beside the totals. */
const MIN_TAX_SCALE = 0.88;
/** A description typed over more lines than this continues in a second row, so it can cross pages. */
const MAX_ROW_LINES = 18;
/** Terms longer than this use the full page width and may run on to the next page. */
const LONG_TERMS = 900;
/** More tax rows than this get their own full-width table instead of the space beside the totals. */
const MAX_TAX_ROWS_BESIDE = 9;
/** How small a page may be drawn to fit on one sheet. Item text stays above 7.5 points. */
const MIN_DENSITY = 0.8;
/** The same to save the last of several sheets. */
const MIN_DENSITY_LONG = 0.92;
/** The same on paper that is already drawn below full size. */
const MIN_DENSITY_SMALL_PAPER = 0.86;

interface Fit {
  /** The layout width these were measured for. */
  width: number;
  items: Columns;
  tax: Columns | null;
  /** The tax table fits beside the totals box. */
  taxBeside: boolean;
  totalsWidth: number;
}

interface Unit extends Omit<FlowUnit, 'height'> {
  node: ReactNode;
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

interface ItemRowProps {
  /** Left out, with the figures, on a row that only continues a long description. */
  number?: number;
  text: string;
  hsn?: string;
  qty?: string;
  unit?: string;
  rate?: string;
  discount?: string;
  taxable?: string;
  /** Undefined on invoices without GST, which have no GST and amount columns. */
  gst?: string;
  amount?: string;
  'data-unit'?: string;
}

/** One product. It takes finished texts, so changing one line of a long invoice redraws only that line. */
const ItemRow = memo(function ItemRow({ number, text, hsn = '', qty, unit = '', rate, discount, taxable, gst, amount, 'data-unit': id }: ItemRowProps) {
  const withGst = gst !== undefined;
  return (
    <tr data-unit={id}>
      <td style={{ ...td, ...center, whiteSpace: 'nowrap' }}>{number}</td>
      <td style={{ ...td, ...WRAP }}>{text}</td>
      <td style={{ ...td, ...center }}><Short text={hsn} max={12} /></td>
      <td style={{ ...td, ...center, whiteSpace: 'nowrap' }}>{qty}</td>
      <td style={{ ...td, ...center }}><Short text={unit} max={10} /></td>
      <td style={{ ...td, ...NUM }}>{rate}</td>
      <td style={{ ...td, ...center, whiteSpace: 'nowrap' }}>{discount}</td>
      <td style={{ ...td, ...NUM, ...(withGst ? null : { ...last, fontWeight: 600 }) }}>{taxable}</td>
      {withGst && <td style={{ ...td, ...center, whiteSpace: 'nowrap' }}>{gst}</td>}
      {withGst && <td style={{ ...td, ...last, ...NUM, fontWeight: 600 }}>{amount}</td>}
    </tr>
  );
});

export const SheetInvoice = memo(function SheetInvoice({ model, paper, copies }: { model: InvoiceModel; paper: PaperSpec; copies: (InvoiceCopy | null)[] }) {
  const m = model;
  const pageHeight = paper.height ?? 0;
  const zoom = paper.zoom ?? 1;

  // Below 1 the page is laid out wider and drawn smaller, to save a nearly empty last sheet.
  // Boxes may rearrange at a smaller size, so a size that only might save the sheet is tried, and
  // given up when the invoice still takes `trialOf` pages.
  const [size, setSize] = useState<{ density: number; trialOf?: number; failed?: boolean }>({ density: 1 });
  const { density } = size;
  const [laidOut, setLaidOut] = useState(m);
  if (laidOut !== m) {
    // Another bill, or a change to this one: start again at full size.
    setLaidOut(m);
    setSize({ density: 1 });
  }
  const fullWidth = (paper.width - paper.side * 2) / zoom;
  const width = fullWidth / density;

  const probeRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<Fit | null>(null);
  const [pages, setPages] = useState<string[][] | null>(null);
  const [, remeasure] = useReducer((n: number) => n + 1, 0);

  /* ---------- Items table ---------- */
  const itemsTable: TableSpec = {
    wide: true,
    font: ITEM_FONT,
    head: (
      <tr>
        <th style={{ ...th, ...center }}>#</th>
        <th style={{ ...th, textAlign: 'left', paddingLeft: '0.54em' }}>Description of Goods / Services</th>
        <th style={{ ...th, ...center, whiteSpace: 'nowrap' }}>HSN/SAC</th>
        <th style={{ ...th, ...center }}>Qty</th>
        <th style={{ ...th, ...center }}>Unit</th>
        <th style={{ ...th, ...NUM }}>Rate (₹)</th>
        <th style={{ ...th, ...center }}>Disc&nbsp;%</th>
        <th style={{ ...th, ...(m.isGst ? null : last), textAlign: 'right' }}>{m.isGst ? <>Taxable<br />Value&nbsp;(₹)</> : 'Amount (₹)'}</th>
        {m.isGst && <th style={{ ...th, ...center }}>GST&nbsp;%</th>}
        {m.isGst && <th style={{ ...th, ...last, ...NUM }}>Amount (₹)</th>}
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
        node: top ? (
          <ItemRow
            number={index + 1}
            text={text}
            hsn={item.hsn_code || ''}
            qty={quantity(item.quantity)}
            unit={item.unit || ''}
            rate={money(item.rate)}
            discount={m.discPct(item)}
            taxable={money(item.amount)}
            gst={m.isGst ? pct(item.tax_rate) : undefined}
            amount={m.isGst ? money(Number(item.amount || 0) + m.lineTax(item)) : undefined}
          />
        ) : (
          <ItemRow text={text} gst={m.isGst ? '' : undefined} />
        ),
      });
    });
  });

  units.push({
    id: 'items-total',
    table: 'items',
    gap: GAP,
    keepWithNext: true,
    node: (
      <tr>
        <td style={tot} />
        <td style={tot}>Total</td>
        <td style={tot} />
        <td style={{ ...tot, ...center, whiteSpace: 'nowrap' }}>{quantity(m.totalQty)}</td>
        <td style={tot} />
        <td style={tot} />
        <td style={tot} />
        <td style={{ ...tot, ...NUM, ...(m.isGst ? null : last) }}>{money(m.taxable)}</td>
        {m.isGst && <td style={tot} />}
        {m.isGst && <td style={{ ...tot, ...last, ...NUM }}>{money(m.itemsTotal)}</td>}
      </tr>
    ),
  });

  /* ---------- Tax summary ---------- */
  // Only the taxes this invoice uses get columns: CGST and SGST, or IGST, or all three if mixed.
  const useIgst = m.igst > 0 || (m.interState && m.cgst + m.sgst === 0);
  const useCgst = m.cgst + m.sgst > 0 || !useIgst;
  const taxTable: TableSpec = {
    title: 'HSN / SAC-WISE TAX SUMMARY',
    font: TAX_FONT,
    head: (
      <tr>
        <th style={{ ...th, ...center, whiteSpace: 'nowrap' }}>HSN/SAC</th>
        <th style={{ ...th, ...NUM }}>Taxable (₹)</th>
        {useCgst && <th style={{ ...th, ...center }}>CGST</th>}
        {useCgst && <th style={{ ...th, ...NUM }}>Amt (₹)</th>}
        {useCgst && <th style={{ ...th, ...center }}>SGST</th>}
        {useCgst && <th style={{ ...th, ...NUM }}>Amt (₹)</th>}
        {useIgst && <th style={{ ...th, ...center }}>IGST</th>}
        {useIgst && <th style={{ ...th, ...NUM }}>Amt (₹)</th>}
        <th style={{ ...th, ...last, ...NUM }}>Total Tax (₹)</th>
      </tr>
    ),
  };
  const rate = (amount: number, value: number) => (
    <td style={{ ...td, ...center, whiteSpace: 'nowrap' }}>{amount > 0 ? pct(value) : '–'}</td>
  );
  const taxRows: ReactNode[] = m.hsnRows.map((row, i) => (
    <tr key={i}>
      <td style={{ ...td, ...center }}>
        <Short text={row.hsn} max={12} />
      </td>
      <td style={{ ...td, ...NUM }}>{money(row.taxable)}</td>
      {useCgst && rate(row.cgst, row.cgstRate)}
      {useCgst && <td style={{ ...td, ...NUM }}>{money(row.cgst)}</td>}
      {useCgst && rate(row.sgst, row.sgstRate)}
      {useCgst && <td style={{ ...td, ...NUM }}>{money(row.sgst)}</td>}
      {useIgst && rate(row.igst, row.igstRate)}
      {useIgst && <td style={{ ...td, ...NUM }}>{money(row.igst)}</td>}
      <td style={{ ...td, ...last, ...NUM }}>{money(row.cgst + row.sgst + row.igst)}</td>
    </tr>
  ));
  const taxTotalRow = (
    <tr key="total">
      <td style={{ ...tot, ...center }}>Total</td>
      <td style={{ ...tot, ...NUM }}>{money(m.taxable)}</td>
      {useCgst && <td style={tot} />}
      {useCgst && <td style={{ ...tot, ...NUM }}>{money(m.cgst)}</td>}
      {useCgst && <td style={tot} />}
      {useCgst && <td style={{ ...tot, ...NUM }}>{money(m.sgst)}</td>}
      {useIgst && <td style={tot} />}
      {useIgst && <td style={{ ...tot, ...NUM }}>{money(m.igst)}</td>}
      <td style={{ ...tot, ...last, ...NUM }}>{money(m.taxTotal)}</td>
    </tr>
  );

  const hasTax = m.isGst && taxRows.length > 0;
  const taxBeside = fit?.taxBeside ?? true;

  /* ---------- Tax summary and amount in words | totals ---------- */
  units.push({
    id: 'totals',
    gap: GAP,
    node: (
      <div style={{ display: 'flex', gap: `${TOTALS_GAP}px`, alignItems: 'stretch' }}>
        <div style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {hasTax && taxBeside && (
            <FlowTable spec={taxTable} columns={fit?.tax ?? null}>
              {taxRows}
              {taxTotalRow}
            </FlowTable>
          )}
          <WordsBox m={m} />
        </div>
        <div style={{ width: `${fit?.totalsWidth ?? TOTALS_MIN_WIDTH}px`, flexShrink: 0 }}>
          <TotalsBox m={m} />
        </div>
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

  /* ---------- Notes and long terms, a few lines at a time ---------- */
  textPieces(m.notes).forEach((piece, i) =>
    units.push({
      id: `note-${i}`,
      gap: i ? 0 : GAP,
      node: (
        <div style={{ fontSize: '11.5px', lineHeight: '15.5px', padding: '0 12px', ...WRAP }}>
          {i === 0 && <Strong>Notes: </Strong>}
          {piece}
        </div>
      ),
    }),
  );
  const longTerms = m.terms.join('').length > LONG_TERMS || m.terms.length > 12;
  const termRow = (term: string, number: number | null, key: number) => (
    <div key={key} style={{ display: 'flex', gap: '4px' }}>
      {m.terms.length > 1 && <span style={{ width: '13px', flexShrink: 0, ...NUM }}>{number && `${number}.`}</span>}
      <span style={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' }}>{term}</span>
    </div>
  );
  if (longTerms) {
    units.push({ id: 'terms', gap: GAP, keepWithNext: true, node: <div style={barTitle}>TERMS &amp; CONDITIONS</div> });
    m.terms.forEach((term, t) =>
      textPieces(term).forEach((piece, p) =>
        units.push({
          id: `term-${t}-${p}`,
          gap: p ? 0 : 3,
          node: <div style={{ fontSize: '11.5px', lineHeight: '15.5px', padding: '0 12px' }}>{termRow(piece, p ? null : t + 1, 1)}</div>,
        }),
      ),
    );
  }

  /* ---------- Bank | terms | signature ---------- */
  units.push({
    id: 'payment',
    gap: GAP,
    keepWithNext: true,
    node: <PaymentBox m={m} terms={longTerms ? null : m.terms.map((term, i) => termRow(term, i + 1, i))} />,
  });
  units.push({
    id: 'declaration',
    gap: GAP,
    node: (
      <div style={{ fontSize: '10.7px', lineHeight: '15px', textAlign: 'center', color: '#333333' }}>
        {declaration(m)}
        <div>This is a computer-generated {m.docWord.toLowerCase()}.</div>
      </div>
    ),
  });

  /* ---------- Measuring ---------- */
  useLayoutEffect(() => {
    const probe = probeRef.current;
    if (!probe || !probe.offsetWidth) return;
    const table = (name: string) => probe.querySelector<HTMLTableElement>(`[data-probe="${name}"] table`);
    const itemsProbe = table('items');
    const totalsProbe = probe.querySelector('[data-probe="totals"]');
    if (!itemsProbe || !totalsProbe) return;
    const totals = Math.max(TOTALS_MIN_WIDTH, Math.ceil(totalsProbe.getBoundingClientRect().width) + 2);
    const taxProbe = table('tax');
    const besideRoom = width - TOTALS_GAP - totals;
    const beside = !taxProbe || (taxProbe.getBoundingClientRect().width * MIN_TAX_SCALE <= besideRoom && m.hsnRows.length <= MAX_TAX_ROWS_BESIDE);
    const next: Fit = {
      width,
      // Two pixels less, for the table's own frame.
      items: fitColumns(itemsProbe, width - 2, ITEM_FONT, 1),
      tax: taxProbe && fitColumns(taxProbe, (beside ? besideRoom : width) - 2, TAX_FONT, null),
      taxBeside: beside,
      totalsWidth: totals,
    };
    if (JSON.stringify(next) !== JSON.stringify(fit)) setFit(next);
  });

  useLayoutEffect(() => {
    const root = measureRef.current;
    if (!root || !root.offsetWidth || fit?.width !== width) return;
    const height = (selector: string) => root.querySelector(selector)?.getBoundingClientRect().height ?? 0;
    const heights = new Map<string | undefined, number>();
    for (const element of root.querySelectorAll<HTMLElement>('[data-unit]')) heights.set(element.dataset.unit, element.getBoundingClientRect().height);
    const flow: FlowUnit[] = units.map(({ node: _node, ...unit }) => ({ ...unit, height: heights.get(unit.id) ?? 0 }));
    const tableHead = (name: string) => {
      const block = root.querySelector(`[data-table="${name}"]`);
      const body = block?.querySelector('tbody');
      // Everything around the rows: title, column headings and the outer border.
      return block && body ? block.getBoundingClientRect().height - body.getBoundingClientRect().height : 0;
    };
    const inner = (pageHeight - paper.edge * 2) / zoom - height('[data-part="footer"]') - PAGE_SLACK;
    const heads = { items: tableHead('items'), tax: tableHead('tax') };
    const attempt = (scale: number) =>
      paginate(flow, {
        first: inner / scale - height('[data-part="heading"]'),
        rest: inner / scale - height('[data-part="short"]'),
        tableHeads: heads,
      });

    const next = attempt(density);
    if (size.trialOf && next.length >= size.trialOf) {
      setSize({ density: 1, failed: true });
      return;
    }
    if (density === 1 && !size.failed && next.length > 1) {
      const smallest = next.length > 2 ? MIN_DENSITY_LONG : zoom < 1 ? MIN_DENSITY_SMALL_PAPER : MIN_DENSITY;
      // The fewest sheets possible, at the largest size that gives them.
      const fewest = attempt(smallest).length;
      for (let scale = 0.98; fewest < next.length && scale > smallest - 0.01; scale -= 0.02) {
        if (attempt(scale).length === fewest) {
          setSize({ density: Number(scale.toFixed(2)) });
          return;
        }
      }
      if (next.length === 2) {
        setSize({ density: smallest, trialOf: next.length });
        return;
      }
    }
    if (JSON.stringify(next) !== JSON.stringify(pages)) setPages(next);
  });

  // Fonts and pictures arriving late change sizes without a render.
  useEffect(() => {
    let live = true;
    void loadInvoiceFonts().then(() => {
      if (!live) return;
      setSize({ density: 1 });
      remeasure();
    });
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
    fontFamily: TEXT_FONT,
    fontSize: '12.7px',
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
              <TotalsBox m={m} />
            </div>
          </div>
          <div ref={measureRef} style={hidden}>
            <div data-part="heading"><Heading m={m} copy="original" wide={fullWidth} /></div>
            <div data-part="short"><ShortHeading m={m} copy="duplicate" /></div>
            {fit && draw(units.map((unit) => unit.id), new Set())}
            <div data-part="footer"><PageFooter m={m} page={10} pages={10} /></div>
          </div>
        </div>,
        document.body,
      )}

      {pages &&
        fit &&
        copies.flatMap((copy) => {
          const seen = new Set<string>();
          return pages.map((ids, index) => (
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
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${fullWidth}px`,
                  height: `${(pageHeight - paper.edge * 2) / zoom}px`,
                  display: 'flex',
                  flexDirection: 'column',
                  ...(zoom < 1 ? { transform: `scale(${zoom})`, transformOrigin: 'top left' } : null),
                }}
              >
                {/* Shrunk content still counts at full height when printing, so the box keeps it from starting another sheet.
                    It reaches a little into the blank edges, or rounding would cut off the frame at the right. */}
                <div
                  style={{
                    flex: '1 1 0',
                    minHeight: 0,
                    ...(density < 1 ? { overflow: 'hidden', contain: 'size', margin: `0 -${CLIP_ROOM}px`, padding: `0 ${CLIP_ROOM}px` } : null),
                  }}
                >
                  <div style={{ width: `${width}px`, ...(density < 1 ? { transform: `scale(${density})`, transformOrigin: 'top left' } : null) }}>
                    {index === 0 ? <Heading m={m} copy={copy} wide={fullWidth} /> : <ShortHeading m={m} copy={copy} />}
                    {draw(ids, seen)}
                  </div>
                </div>
                <div style={{ flexShrink: 0 }}><PageFooter m={m} page={index + 1} pages={pages.length} /></div>
              </div>
            </div>
          ));
        })}
    </>
  );
});
