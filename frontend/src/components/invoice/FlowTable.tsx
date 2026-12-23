import type { CSSProperties, ReactNode } from 'react';

import { FRAME, HAIR, NAVY, sectionTitle, SHADE } from './parts';

/* Tables of the A4 invoice: column widths come from the content, and rows can move to other pages. */

/** Table text is never drawn smaller than this. */
const MIN_FONT = 8;
/** The item description keeps at least this share of the table; figures shrink instead. */
const DESCRIPTION_SHARE = 0.23;

/* Padding is in em, so a table drawn with smaller figures keeps its proportions. */
export const th: CSSProperties = {
  background: SHADE,
  color: NAVY,
  borderBottom: FRAME,
  borderRight: HAIR,
  fontWeight: 600,
  fontSize: '0.92em',
  padding: '0.46em 0.4em',
  verticalAlign: 'middle',
  lineHeight: 1.22,
  overflowWrap: 'normal',
  wordBreak: 'normal',
};
export const td: CSSProperties = { borderRight: HAIR, borderBottom: HAIR, padding: '0.43em 0.5em', verticalAlign: 'middle', lineHeight: 1.2 };
/** The total row. The table's own frame closes it at the bottom. */
export const tot: CSSProperties = { borderRight: HAIR, padding: '0.45em 0.5em', fontWeight: 600, background: SHADE, lineHeight: 1.2 };
export const last: CSSProperties = { borderRight: 0 };
export const center: CSSProperties = { textAlign: 'center' };

export interface Columns {
  widths: number[];
  font: number;
}

/** Widths of a table drawn with free column widths, scaled down when they cannot fit. */
export function fitColumns(table: HTMLTableElement, available: number, font: number, flexible: number | null): Columns {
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

export interface TableSpec {
  head: ReactNode;
  title?: string;
  /** One column takes the spare width, so the others are measured at their narrowest. */
  wide?: boolean;
  /** Text size before any shrinking, in pixels. */
  font: number;
}

export function FlowTable({ spec, columns, continued, children }: { spec: TableSpec; columns: Columns | null; continued?: boolean; children: ReactNode }) {
  return (
    <div>
      {spec.title && (
        <div style={{ ...sectionTitle, marginBottom: '5px' }}>
          {spec.title}
          {continued && ' (CONTINUED)'}
        </div>
      )}
      <table
        style={{
          // Separate borders sit inside their own cell, where the PDF writer can find them.
          borderCollapse: 'separate',
          borderSpacing: 0,
          border: FRAME,
          boxSizing: 'border-box',
          width: columns ? `${columns.widths.reduce((a, b) => a + b, 2)}px` : spec.wide ? '1px' : 'auto',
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
export function Short({ text, max }: { text: string; max: number }) {
  return text.length <= max ? (
    <span style={{ whiteSpace: 'nowrap' }}>{text}</span>
  ) : (
    <span style={{ display: 'inline-block', width: `${max * 0.68}em`, overflowWrap: 'anywhere' }}>{text}</span>
  );
}
