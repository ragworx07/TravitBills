import latinUrl from '../assets/fonts/montserrat-latin.woff2?url';
import rupeeUrl from '../assets/fonts/montserrat-rupee.woff2?url';

/** Brand typeface for printed documents, with the guidelines' fallback. */
export const DOCUMENT_FONT = 'Montserrat, Arial, sans-serif';

/** Font rules for print windows, which do not share the app's stylesheet. */
export function documentFontCss() {
  const face = (url: string, range: string) =>
    `@font-face{font-family:Montserrat;font-style:normal;font-weight:100 900;font-display:block;src:url("${new URL(url, window.location.href).href}") format("woff2");unicode-range:${range};}`;
  return face(latinUrl, 'U+0000-20B8,U+20BA-FFFF') + face(rupeeUrl, 'U+20B9');
}

/** Resolves once the weights used on documents are ready; never rejects. */
export async function loadDocumentFonts(target: Document = document) {
  try {
    await Promise.all([400, 500, 600, 700].map((weight) => target.fonts.load(`${weight} 12px Montserrat`, 'A1₹')));
  } catch {
    // Printing goes ahead with the fallback font.
  }
}
