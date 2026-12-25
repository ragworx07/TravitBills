import { forwardRef, memo, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { invoiceFontCss, loadInvoiceFonts } from '../brand/invoiceFonts';
import type { InvoiceCopy } from '../hooks/useInvoiceCopies';
import type { Bill, OrganizationSettings } from '../types/api';
import { printHtmlDocument } from '../utils/fileActions';
import { escapeHtml } from '../utils/sanitize';
import { PAPERS, type InvoiceFormat, type PaperSpec } from './invoice/formats';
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
 *
 * Drawing and measuring an invoice is work, so it is only done again when something passed to it changes.
 */
export const InvoicePDF = memo(forwardRef<HTMLDivElement, InvoicePDFProps>(function InvoicePDF({ bill, organization, copies, format = 'a4' }, ref) {
  const model = useMemo(() => buildInvoiceModel(bill, organization), [bill, organization]);
  const paper = PAPERS[format];
  const drawn = useMemo(() => (model.isQuote || !copies ? [null] : copies), [model.isQuote, copies]);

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
}));

/* ---------- Print and PDF ---------- */

const READY_TIMEOUT_MS = 4000;

function invoicePages(element: HTMLElement) {
  return Array.from(element.querySelectorAll<HTMLElement>('[data-invoice-page]'));
}

/** Waits for the fonts, the page layout and any QR code, so none of them is missing on paper. */
async function readyPages(element: HTMLElement) {
  await loadInvoiceFonts();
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

const POINTS_PER_MM = 72 / 25.4;

/** Draws one page as a picture, for the few pages whose text the PDF fonts cannot write. */
async function pictureOfPage(page: HTMLElement, paper: PaperSpec) {
  const { default: html2canvas } = await import('html2canvas');
  // html2canvas measures font baselines with a hidden <img> it adds to the live document.
  // Tailwind's `img { display:block }` breaks that measurement and every line of text is
  // drawn several pixels low, so restore inline images for that probe while rendering.
  const probeFix = document.createElement('style');
  probeFix.textContent =
    'body > div[style*="visibility: hidden"] img { display: inline !important; vertical-align: baseline !important; }';
  document.head.appendChild(probeFix);
  // It also stretches pictures that should keep their shape, so those get their exact size here.
  for (const image of page.querySelectorAll<HTMLImageElement>('img[style*="object-fit"]')) {
    const [width, height] = [image.offsetWidth, image.offsetHeight];
    const fit = Math.min(width / image.naturalWidth, height / image.naturalHeight);
    if (!Number.isFinite(fit)) continue;
    const [w, h] = [image.naturalWidth * fit, image.naturalHeight * fit];
    image.style.width = `${w}px`;
    image.style.height = `${h}px`;
    image.style.margin = `${(height - h) / 2}px ${(width - w) / 2}px`;
  }
  try {
    // Browsers refuse canvases much taller than this, which only a very long receipt could reach.
    const scale = Math.min(3, 16000 / page.offsetHeight);
    return await html2canvas(page, { scale, useCORS: true, backgroundColor: '#ffffff', windowWidth: paper.width, logging: false });
  } finally {
    probeFix.remove();
  }
}

/** The invoice as a PDF: the previewed pages, written as real text and lines. */
export async function invoicePdf(element: HTMLElement, title: string) {
  const [{ jsPDF }, { addInvoiceFonts, canWriteAsText, writePage }, { pages, paper }] = await Promise.all([
    import('jspdf'),
    import('./invoice/pdfWriter'),
    readyPages(element),
  ]);
  if (!pages.length) return null;
  const { host, clones } = offscreen(pages, paper.width);
  try {
    const sizes = clones.map((clone): [number, number] => [
      paper.widthMm * POINTS_PER_MM,
      (paper.heightMm ?? Math.ceil(clone.offsetHeight / PX_PER_MM)) * POINTS_PER_MM,
    ]);
    const direction = ([width, height]: [number, number]) => (width > height ? 'l' : 'p');
    const pdf = new jsPDF({ orientation: direction(sizes[0]), unit: 'pt', format: sizes[0], compress: true });
    pdf.setProperties({ title });
    const fonts = await addInvoiceFonts(pdf).then(
      () => true,
      () => false,
    );
    for (const [i, clone] of clones.entries()) {
      if (i) pdf.addPage(sizes[i], direction(sizes[i]));
      if (fonts && canWriteAsText(pdf, clone)) {
        try {
          await writePage(pdf, clone);
          continue;
        } catch (error) {
          // A picture that cannot be copied, for example. Start the page again below.
          console.warn('Invoice page saved as a picture instead of text', error);
          pdf.deletePage(i + 1);
          pdf.addPage(sizes[i], direction(sizes[i]));
        }
      }
      const canvas = await pictureOfPage(clone, paper);
      const [width, height] = sizes[i];
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, width, paper.heightMm ? height : (canvas.height / canvas.width) * width, undefined, 'FAST');
    }
    return pdf;
  } finally {
    host.remove();
  }
}

/** Saves the invoice as a PDF file. */
export async function downloadInvoicePdf(element: HTMLElement, filename: string) {
  const title = filename.replace(/\.pdf$/i, '');
  const pdf = await invoicePdf(element, title);
  pdf?.save(`${title}.pdf`);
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
    ${invoiceFontCss()}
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
