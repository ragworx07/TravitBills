export type InvoiceFormat = 'a4' | 'a4-landscape' | 'thermal-80' | 'thermal-58';

export interface PaperSpec {
  label: string;
  kind: 'sheet' | 'receipt';
  /** Paper size in mm. A receipt is as long as its content. */
  widthMm: number;
  heightMm?: number;
  /** The same in CSS pixels (96 dpi), rounded down so a page never spills onto a second sheet. */
  width: number;
  height?: number;
  /** Blank edge in pixels: left and right, then top and bottom. */
  side: number;
  edge: number;
}

export const PAPERS: Record<InvoiceFormat, PaperSpec> = {
  a4: { label: 'A4 portrait', kind: 'sheet', widthMm: 210, heightMm: 297, width: 793, height: 1122, side: 38, edge: 34 },
  'a4-landscape': { label: 'A4 landscape', kind: 'sheet', widthMm: 297, heightMm: 210, width: 1122, height: 793, side: 38, edge: 30 },
  // Thermal heads print about 72mm of an 80mm roll and 48mm of a 58mm roll.
  'thermal-80': { label: 'Receipt 80mm', kind: 'receipt', widthMm: 80, width: 302, side: 15, edge: 12 },
  'thermal-58': { label: 'Receipt 58mm', kind: 'receipt', widthMm: 58, width: 219, side: 19, edge: 12 },
};

export const INVOICE_FORMATS = Object.keys(PAPERS) as InvoiceFormat[];
