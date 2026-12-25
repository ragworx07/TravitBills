export type InvoiceFormat = 'a4' | 'a4-landscape' | 'a5' | 'thermal-80' | 'thermal-58';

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
  /** Sheets smaller than A4 are laid out larger than the paper and drawn at this scale. */
  zoom?: number;
}

export const PAPERS: Record<InvoiceFormat, PaperSpec> = {
  a4: { label: 'A4 portrait', kind: 'sheet', widthMm: 210, heightMm: 297, width: 793, height: 1122, side: 35, edge: 23 },
  'a4-landscape': { label: 'A4 landscape', kind: 'sheet', widthMm: 297, heightMm: 210, width: 1122, height: 793, side: 35, edge: 23 },
  a5: { label: 'A5 portrait', kind: 'sheet', widthMm: 148, heightMm: 210, width: 559, height: 793, side: 20, edge: 15, zoom: 0.8 },
  // Thermal heads print about 72mm of an 80mm roll and 48mm of a 58mm roll.
  'thermal-80': { label: 'Receipt 80mm', kind: 'receipt', widthMm: 80, width: 302, side: 15, edge: 12 },
  'thermal-58': { label: 'Receipt 58mm', kind: 'receipt', widthMm: 58, width: 219, side: 19, edge: 12 },
};

export const INVOICE_FORMATS = Object.keys(PAPERS) as InvoiceFormat[];
