import type { jsPDF } from 'jspdf';

import { INVOICE_FONT_FILES } from '../../brand/invoiceFonts';

/*
 * Copies a finished invoice page into a PDF as real text and lines: sharp at any size, searchable
 * and small. It reads positions from the page the browser has laid out, so the PDF cannot differ from
 * the preview. It knows what the invoice uses, which is boxes, borders, text and pictures, and is not
 * a general HTML converter.
 */

const PX_TO_PT = 0.75;

const fontFiles = new Map<string, Promise<string>>();

function fontData(url: string) {
  let data = fontFiles.get(url);
  if (!data) {
    data = fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error(`Font ${url} could not be loaded`);
        return response.arrayBuffer();
      })
      .then((buffer) => {
        const bytes = new Uint8Array(buffer);
        let text = '';
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(text);
      });
    data.catch(() => fontFiles.delete(url));
    fontFiles.set(url, data);
  }
  return data;
}

const pdfFontName = (family: string, weight: number) => `${family.replace(/\s/g, '')}-${weight}`;

/** Makes the invoice fonts known to the PDF. */
export async function addInvoiceFonts(pdf: jsPDF) {
  const files = await Promise.all(INVOICE_FONT_FILES.map(({ url }) => fontData(url)));
  INVOICE_FONT_FILES.forEach(({ family, weight }, i) => {
    const name = pdfFontName(family, weight);
    pdf.addFileToVFS(`${name}.ttf`, files[i]);
    pdf.addFont(`${name}.ttf`, name, 'normal');
  });
}

/** The PDF font for an element, choosing the nearest weight the way browsers do. */
function fontFor(style: CSSStyleDeclaration) {
  const family = style.fontFamily.split(',')[0].replace(/["']/g, '').trim();
  const weights = INVOICE_FONT_FILES.filter((file) => file.family === family).map((file) => file.weight as number);
  if (!weights.length) return null;
  const wanted = Number(style.fontWeight) || 400;
  const heavier = weights.find((weight) => weight >= wanted);
  return pdfFontName(family, wanted <= 500 && weights.includes(400) ? 400 : (heavier ?? weights[weights.length - 1]));
}

/** False when the page has letters the invoice fonts lack, such as Tamil. Those need the browser to draw them. */
export function canWriteAsText(pdf: jsPDF, page: HTMLElement) {
  const texts = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const text = node.textContent ?? '';
    if (!text.trim() || !node.parentElement) continue;
    const font = fontFor(getComputedStyle(node.parentElement));
    if (!font) return false;
    pdf.setFont(font, 'normal');
    const glyphs = (pdf.getFont() as unknown as { metadata: { characterToGlyph(code: number): number } }).metadata;
    for (const letter of text) {
      if (!/\s/.test(letter) && !glyphs.characterToGlyph(letter.codePointAt(0) ?? 0)) return false;
    }
  }
  return true;
}

type Rgb = [number, number, number];

function colour(value: string): Rgb | null {
  const parts = value.match(/[\d.]+/g)?.map(Number) ?? [];
  if (parts.length < 3 || parts[3] === 0) return null;
  return [parts[0], parts[1], parts[2]];
}

interface Line {
  text: string;
  left: number;
  right: number;
  top: number;
}

/** The lines a piece of text was broken into, with where each one sits. */
function textLines(node: Text): Line[] {
  const lines: Line[] = [];
  const range = document.createRange();
  const add = (text: string, rect: DOMRect, spaced: boolean) => {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line.top - rect.top) < 2) {
      line.text += (spaced ? ' ' : '') + text;
      line.right = rect.right;
    } else lines.push({ text, left: rect.left, right: rect.right, top: rect.top });
  };
  for (const word of node.data.matchAll(/\S+/g)) {
    range.setStart(node, word.index);
    range.setEnd(node, word.index + word[0].length);
    const rects = range.getClientRects();
    if (rects.length === 1) {
      add(word[0], rects[0], true);
      continue;
    }
    // A long word broken inside: letter by letter.
    for (let i = 0; i < word[0].length; i += 1) {
      range.setStart(node, word.index + i);
      range.setEnd(node, word.index + i + 1);
      const rect = range.getClientRects()[0];
      if (rect) add(word[0][i], rect, i === 0);
    }
  }
  return lines;
}

/** Longest side of an embedded picture, enough for 300 dots per inch at the sizes on the invoice. */
const MAX_IMAGE_SIDE = 1400;

async function drawImage(pdf: jsPDF, image: HTMLImageElement, x: number, y: number, width: number, height: number) {
  await image.decode();
  const natural = image.naturalWidth / image.naturalHeight;
  let [w, h] = [width, height];
  if (getComputedStyle(image).objectFit === 'contain') {
    if (w / h > natural) w = h * natural;
    else h = w / natural;
  }
  let data = image.src;
  let format = 'JPEG';
  if (!/^data:image\/jpe?g;base64,/i.test(data)) {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
    // Fails for a picture from a site that does not allow copying; the caller then falls back.
    data = canvas.toDataURL('image/png');
    format = 'PNG';
  }
  pdf.addImage(data, format, x + (width - w) / 2, y + (height - h) / 2, w, h, undefined, 'FAST');
}

/** Draws one laid-out page on the current page of a PDF measured in points. */
export async function writePage(pdf: jsPDF, page: HTMLElement) {
  const origin = page.getBoundingClientRect();
  const x = (value: number) => (value - origin.left) * PX_TO_PT;
  const y = (value: number) => (value - origin.top) * PX_TO_PT;
  const ink = document.createElement('canvas').getContext('2d');
  const ascents = new Map<string, number>();
  /** From the top of a line of text to its baseline, in unscaled pixels. */
  const ascent = (style: CSSStyleDeclaration) => {
    const key = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    let value = ascents.get(key);
    if (value === undefined) {
      if (ink) ink.font = key;
      // Browsers round this to whole pixels when they place text.
      value = Math.round(ink?.measureText('A').fontBoundingBoxAscent ?? parseFloat(style.fontSize) * 0.97);
      ascents.set(key, value);
    }
    return value;
  };
  const block = (rgb: Rgb, left: number, top: number, width: number, height: number) => {
    pdf.setFillColor(...rgb);
    pdf.rect(x(left), y(top), width * PX_TO_PT, height * PX_TO_PT, 'F');
  };

  const drawText = (node: Text, style: CSSStyleDeclaration, scale: number) => {
    const font = fontFor(style);
    const rgb = colour(style.color);
    if (!font || !rgb) return;
    pdf.setFont(font, 'normal');
    pdf.setFontSize(parseFloat(style.fontSize) * scale * PX_TO_PT);
    pdf.setTextColor(...rgb);
    for (const line of textLines(node)) {
      const letters = [...line.text].length;
      // The browser adds letter spacing after the last letter too, and pulls some pairs together.
      const spacing = parseFloat(style.letterSpacing) || 0;
      const width = (line.right - line.left - spacing * scale) * PX_TO_PT;
      const charSpace = letters > 1 ? (width - pdf.getTextWidth(line.text)) / (letters - 1) : 0;
      pdf.text(line.text, x(line.left), y(line.top + ascent(style) * scale), { charSpace, baseline: 'alphabetic' });
    }
  };

  const drawBorders = (rect: DOMRect, style: CSSStyleDeclaration, scale: number) => {
    const sides = [
      ['Top', rect.left, rect.top, true],
      ['Bottom', rect.left, rect.bottom, true],
      ['Left', rect.left, rect.top, false],
      ['Right', rect.right, rect.top, false],
    ] as const;
    for (const [side, left, top, level] of sides) {
      const kind = style[`border${side}Style`];
      const size = parseFloat(style[`border${side}Width`]) * scale;
      const rgb = colour(style[`border${side}Color`]);
      if (kind === 'none' || !size || !rgb) continue;
      const startX = side === 'Right' ? left - size : left;
      const startY = side === 'Bottom' ? top - size : top;
      const length = level ? rect.width : rect.height;
      if (kind === 'dashed') {
        for (let at = 0; at < length; at += size * 6) {
          const dash = Math.min(size * 3, length - at);
          block(rgb, startX + (level ? at : 0), startY + (level ? 0 : at), level ? dash : size, level ? size : dash);
        }
      } else block(rgb, startX, startY, level ? length : size, level ? size : length);
    }
  };

  const draw = async (element: Element, outerScale: number): Promise<void> => {
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return;
    const scale = style.transform === 'none' ? outerScale : outerScale * new DOMMatrix(style.transform).a;
    const rect = element.getBoundingClientRect();
    if (rect.width && rect.height) {
      const fill = colour(style.backgroundColor);
      if (fill && fill.some((part) => part < 255)) block(fill, rect.left, rect.top, rect.width, rect.height);
    }
    drawBorders(rect, style, scale);
    if (element instanceof HTMLImageElement) {
      await drawImage(pdf, element, x(rect.left), y(rect.top), rect.width * PX_TO_PT, rect.height * PX_TO_PT);
      return;
    }
    for (const child of element.childNodes) {
      if (child instanceof Text) drawText(child, style, scale);
      else if (child instanceof Element) await draw(child, scale);
    }
  };
  await draw(page, 1);
}
