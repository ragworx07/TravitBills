import gelasio700 from '../assets/fonts/invoice/gelasio-700.ttf?url';
import inter400 from '../assets/fonts/invoice/inter-400.ttf?url';
import inter600 from '../assets/fonts/invoice/inter-600.ttf?url';
import inter700 from '../assets/fonts/invoice/inter-700.ttf?url';
import montserrat700 from '../assets/fonts/invoice/montserrat-700.ttf?url';

/*
 * Typefaces of the invoice. Screen, print and PDF all read these same files, so a line breaks in
 * the same place everywhere. They are built by scripts/build-invoice-fonts.py. Only the weights listed here exist; do not use others on an invoice.
 */

export interface InvoiceFontFile {
  family: string;
  weight: 400 | 600 | 700;
  url: string;
}

export const INVOICE_FONT_FILES: InvoiceFontFile[] = [
  { family: 'Invoice Inter', weight: 400, url: inter400 },
  { family: 'Invoice Inter', weight: 600, url: inter600 },
  { family: 'Invoice Inter', weight: 700, url: inter700 },
  { family: 'Invoice Montserrat', weight: 700, url: montserrat700 },
  { family: 'Invoice Gelasio', weight: 700, url: gelasio700 },
];

/** Everything on the invoice except the two lines below. */
export const TEXT_FONT = '"Invoice Inter", Inter, Arial, sans-serif';
/** The document title, e.g. TAX INVOICE. */
export const TITLE_FONT = '"Invoice Montserrat", Montserrat, Arial, sans-serif';
/** The company name. */
export const NAME_FONT = '"Invoice Gelasio", Georgia, serif';

/** Font rules for the app and for print windows, which do not share the app's stylesheet. */
export function invoiceFontCss() {
  return INVOICE_FONT_FILES.map(
    ({ family, weight, url }) =>
      `@font-face{font-family:"${family}";font-style:normal;font-weight:${weight};font-display:block;src:url("${new URL(url, window.location.href).href}") format("truetype");}`,
  ).join('');
}

let loading: Promise<void> | undefined;

/** Resolves once the invoice fonts are ready; never rejects. */
export function loadInvoiceFonts() {
  if (!loading) {
    const style = document.createElement('style');
    style.dataset.invoiceFonts = '';
    style.textContent = invoiceFontCss();
    document.head.appendChild(style);
    loading = Promise.all(INVOICE_FONT_FILES.map(({ family, weight }) => document.fonts.load(`${weight} 12px "${family}"`, 'A1'))).then(
      () => undefined,
      () => {
        // The fallback fonts are used now, and the next invoice tries again.
        style.remove();
        loading = undefined;
      },
    );
  }
  return loading;
}
