import { forwardRef, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { documentFontCss, loadDocumentFonts } from '../brand/documentFonts';
import type { InvoiceCopy } from '../hooks/useInvoiceCopies';
import type { Bill, OrganizationSettings } from '../types/api';
import { printHtmlDocument } from '../utils/fileActions';
import { escapeHtml } from '../utils/sanitize';
import { PAPERS, type InvoiceFormat } from './invoice/formats';
import { buildInvoiceModel } from './invoice/model';
import { ReceiptInvoice } from './invoice/ReceiptInvoice';
import { SheetInvoice } from './invoice/SheetInvoice';

export interface InvoicePDFProps {
  bill: Bill;
  organization?: OrganizationSettings | null;
  /** The invoice is drawn once for each copy, with its box ticked. Quotations have no copies and ignore this. */
  copies?: InvoiceCopy[];
  format?: InvoiceFormat;
}

const PX_PER_MM = 96 / 25.4;
/** On a phone an A4 page is too small to read, so a one-column view is offered. */
const PHONE_SCREEN = '(max-width: 639px)';
const PAGE_GAP = 18;

/**
 * The invoice as finished pages. Give the ref to printInvoiceElement or downloadInvoicePdf: they
 * use the same pages, so the paper matches the preview. Wide pages are scaled down to the space
 * there is, on screen only.
 */
export const InvoicePDF = forwardRef<HTMLDivElement, InvoicePDFProps>(function InvoicePDF({ bill, organization, copies, format = 'a4' }, ref) {
  const model = useMemo(() => buildInvoiceModel(bill, organization), [bill, organization]);
  const paper = PAPERS[format];
  const drawn = model.isQuote || !copies ? [null] : copies;

  const boxRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const [pagesHeight, setPagesHeight] = useState(0);
  const [phone, setPhone] = useState(false);
  const [showPages, setShowPages] = useState(false);
  useLayoutEffect(() => {
    const box = boxRef.current;
    const drawing = pagesRef.current;
    if (!box || !drawing) return undefined;
    const update = () => {
      if (!box.offsetWidth) return;
      setRoom(box.offsetWidth);
      setPhone(window.matchMedia(PHONE_SCREEN).matches);
      setPagesHeight(drawing.offsetHeight);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(update);
    observer.observe(box);
    observer.observe(drawing);
    return () => observer.disconnect();
  }, []);

  const scale = room ? Math.min(1, room / paper.width) : 1;
  const canReflow = paper.kind === 'sheet' && phone;
  const reflow = canReflow && !showPages;

  let pages: ReactNode;
  if (paper.kind === 'sheet') {
    pages = <SheetInvoice key={format} model={model} paper={paper} copies={drawn} />;
  } else {
    pages = drawn.map((copy) => (
      <div key={copy ?? 'only'} data-invoice-page="" data-invoice-copy={copy ?? ''} style={{ width: `${paper.width}px` }}>
        <ReceiptInvoice model={model} copy={copy} width={paper.width} side={paper.side} edge={paper.edge} fontSize={paper.width < 260 ? 10 : 11} />
      </div>
    ));
  }

  return (
    <div ref={boxRef} style={{ position: 'relative', width: '100%' }}>
      {canReflow && (
        <div className="mb-3 flex justify-center">
          <button
            type="button"
            onClick={() => setShowPages((now) => !now)}
            className="rounded-[4px] border border-[#CBD3DF] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#0F2147]"
          >
            {showPages ? 'Easy to read' : 'Show printed page'}
          </button>
        </div>
      )}
      {reflow && <ReceiptInvoice model={model} copy={drawn[0]} width="100%" side={16} edge={16} fontSize={13} />}
      {/* The pages stay in place behind the phone view, because Print and PDF read them. */}
      <div
        style={
          reflow
            ? { height: 0, overflow: 'hidden', visibility: 'hidden' }
            : scale < 1
              ? { height: `${pagesHeight * scale}px`, overflow: 'hidden' }
              : undefined
        }
      >
        {/* A transform keeps every line break of the printed page, whatever the size on screen. */}
        <div
          ref={pagesRef}
          style={{
            width: `${paper.width}px`,
            ...(scale < 1 ? { transform: `scale(${scale})`, transformOrigin: 'top left' } : { margin: '0 auto' }),
          }}
        >
          <div ref={ref} data-invoice-format={format} style={{ display: 'flex', flexDirection: 'column', gap: `${PAGE_GAP}px` }}>
            {pages}
          </div>
        </div>
      </div>
    </div>
  );
});

/* ---------- Print and PDF ---------- */

const READY_TIMEOUT_MS = 4000;

function invoicePages(element: HTMLElement) {
  return Array.from(element.querySelectorAll<HTMLElement>('[data-invoice-page]'));
}

/** Waits for the fonts, the page layout and any QR code, so none of them is missing on paper. */
async function readyPages(element: HTMLElement) {
  await loadDocumentFonts();
  const giveUp = Date.now() + READY_TIMEOUT_MS;
  do {
    // One short pause even when all looks ready, for the layout that follows the fonts.
    await new Promise((resolve) => window.setTimeout(resolve, 60));
  } while (Date.now() < giveUp && (!invoicePages(element).length || element.querySelector('[data-qr-pending]')));
  return { pages: invoicePages(element), paper: PAPERS[(element.dataset.invoiceFormat as InvoiceFormat) || 'a4'] };
}

/** Copies pages into an off-screen box, away from any scaling of the preview. */
function offscreen(pages: HTMLElement[], width: number) {
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;background:#fff;`;
  const clones = pages.map((page) => page.cloneNode(true) as HTMLElement);
  host.append(...clones);
  document.body.appendChild(host);
  return { host, clones };
}

/**
 * html2canvas ignores equal-width digits and draws whole figures too narrow, short of the right
 * edge. Any letter spacing, even one too small to see, makes it place each digit where the page has
 * it. The digit 1 is much narrower than its place, so it is moved to the middle, as in print.
 */
function placeDigits(page: HTMLElement) {
  const context = document.createElement('canvas').getContext('2d');
  const shifts = new Map<string, number>();
  const shiftFor = (style: CSSStyleDeclaration) => {
    const key = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    let shift = shifts.get(key);
    if (shift === undefined) {
      const sample = document.createElement('span');
      sample.style.cssText = `position:absolute;font:${key};font-variant-numeric:tabular-nums;letter-spacing:normal;`;
      sample.textContent = '1111111111';
      page.parentElement?.appendChild(sample);
      if (context) context.font = key;
      shift = context ? (sample.getBoundingClientRect().width / 10 - context.measureText('1').width) / 2 : 0;
      sample.remove();
      shifts.set(key, shift);
    }
    return shift;
  };
  for (const node of page.querySelectorAll<HTMLElement>('[style*="tabular-nums"]')) {
    node.style.letterSpacing = '0.001px';
    const text = node.textContent ?? '';
    if (node.children.length || !text.includes('1')) continue;
    const shift = shiftFor(getComputedStyle(node));
    node.replaceChildren(
      ...text.split(/(1)/).map((part) => {
        if (part !== '1') return part;
        const digit = document.createElement('span');
        digit.style.cssText = `position:relative;left:${shift.toFixed(3)}px;`;
        digit.textContent = part;
        return digit;
      }),
    );
  }
}

/** Saves the invoice as a PDF with one image per page, exactly as previewed. */
export async function downloadInvoicePdf(element: HTMLElement, filename: string) {
  const [{ jsPDF }, { default: html2canvas }, { pages, paper }] = await Promise.all([
    import('jspdf'),
    import('html2canvas'),
    readyPages(element),
  ]);
  if (!pages.length) return;
  const { host, clones } = offscreen(pages, paper.width);
  // html2canvas measures font baselines with a hidden <img> it adds to the live document.
  // Tailwind's `img { display:block }` breaks that measurement and every line of text is
  // drawn several pixels low, so restore inline images for that probe while rendering.
  const probeFix = document.createElement('style');
  probeFix.textContent =
    'body > div[style*="visibility: hidden"] img { display: inline !important; vertical-align: baseline !important; }';
  document.head.appendChild(probeFix);
  clones.forEach(placeDigits);

  try {
    let pdf: InstanceType<typeof jsPDF> | undefined;
    for (const clone of clones) {
      const heightMm = paper.heightMm ?? Math.ceil(clone.offsetHeight / PX_PER_MM);
      const size: [number, number] = [paper.widthMm, heightMm];
      const orientation = paper.widthMm > heightMm ? 'l' : 'p';
      if (pdf) pdf.addPage(size, orientation);
      else pdf = new jsPDF({ orientation, unit: 'mm', format: size, compress: true });
      // Browsers refuse canvases much taller than this, which only a very long receipt could reach.
      const detail = Math.min(paper.kind === 'receipt' ? 3 : 2, 16000 / clone.offsetHeight);
      const canvas = await html2canvas(clone, { scale: detail, useCORS: true, backgroundColor: '#ffffff', windowWidth: paper.width });
      const imageHeight = paper.heightMm ?? (canvas.height / canvas.width) * paper.widthMm;
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, paper.widthMm, imageHeight, undefined, 'FAST');
    }
    pdf?.save(filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
  } finally {
    host.remove();
    probeFix.remove();
  }
}

/** Prints the invoice pages as text, on the paper size chosen for the preview. */
export async function printInvoiceElement(element: HTMLElement, title: string) {
  const { pages, paper } = await readyPages(element);
  if (!pages.length) return false;
  let heightMm = paper.heightMm;
  if (!heightMm) {
    // A roll has no page length, so the page is made as long as the longest copy.
    const { host, clones } = offscreen(pages, paper.width);
    heightMm = Math.ceil(Math.max(...clones.map((clone) => clone.offsetHeight)) / PX_PER_MM) + 1;
    host.remove();
  }
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    ${documentFontCss()}
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body { margin: 0; padding: 0; background: #fff; }
    [data-invoice-page] + [data-invoice-page] { break-before: page; }
    @page { size: ${paper.widthMm}mm ${heightMm}mm; margin: 0; }
  </style>
</head>
<body>${pages.map((page) => page.outerHTML).join('')}</body>
</html>`;
  return printHtmlDocument(html);
}
