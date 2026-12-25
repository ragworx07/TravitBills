import { forwardRef, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import { DOCUMENT_FONT, documentFontCss, loadDocumentFonts } from '../brand/documentFonts';
import { companyLogoUri, isSnbName, SNB_COLOURS, SNB_NAME, snbLogoRatio, snbLogoUri } from '../brand/SnbLogo';
import type { LetterInput, OrganizationSettings } from '../types/api';
import { printHtmlDocument } from '../utils/fileActions';
import { escapeHtml, isSafeRasterImageUri } from '../utils/sanitize';

/**
 * Company letter pad: A4 letterhead pages (full header on page 1, a compact header after),
 * with the letter body split across pages so nothing is cut off. Screen, print and PDF share
 * the same inline styles.
 */

/* A4 at 96 dpi. */
const PAGE_W = 794;
const PAGE_H = 1123;
const SIDE = 70;
const BODY_W = PAGE_W - SIDE * 2;
const HEADER_FIRST = 236;
const HEADER_NEXT = 112;
const FOOTER = 92;
const BODY_PAD_TOP = 20;
const BODY_PAD_BOTTOM = 14;
const BODY_FIRST = PAGE_H - HEADER_FIRST - FOOTER - BODY_PAD_TOP - BODY_PAD_BOTTOM;
const BODY_NEXT = PAGE_H - HEADER_NEXT - FOOTER - BODY_PAD_TOP - BODY_PAD_BOTTOM;

const WATERMARK = 360;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface Palette {
  navy: string;
  gold: string;
  ink: string;
  muted: string;
  rule: string;
}

const COLOUR: Palette = { navy: SNB_COLOURS.navy, gold: SNB_COLOURS.gold, ink: '#1F2433', muted: SNB_COLOURS.graphite, rule: '#A3A8B4' };
const MONO: Palette = { navy: '#111111', gold: '#4D4D4D', ink: '#111111', muted: '#555555', rule: '#9A9A9A' };

export interface LetterheadOptions {
  /** Black and white for printers without colour. */
  monochrome?: boolean;
  /** Faint logo symbol in the middle of each page. */
  watermark?: boolean;
  /** Print the signature image saved in Organisation Details. */
  signature?: boolean;
}

export interface LetterheadDocumentProps extends LetterheadOptions {
  /** Leave out to print an empty letter pad. */
  letter?: (LetterInput & { letter_number?: string | null }) | null;
  organization?: OrganizationSettings | null;
}

/** 22 Dec 2026 */
export function letterDate(value?: string | null) {
  if (!value) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return value;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

function clean(value?: string | null) {
  return (value || '').trim();
}

type Block =
  | { key: string; kind: 'recipient' | 'subject' | 'salutation' | 'signoff' | 'extras' }
  | { key: string; kind: 'para'; text: string };

function buildBlocks(letter: LetterheadDocumentProps['letter']): Block[] {
  if (!letter) return [];
  const blocks: Block[] = [];
  if (clean(letter.recipient_name) || clean(letter.recipient_company) || clean(letter.recipient_address)) {
    blocks.push({ key: 'recipient', kind: 'recipient' });
  }
  if (clean(letter.subject)) blocks.push({ key: 'subject', kind: 'subject' });
  if (clean(letter.salutation)) blocks.push({ key: 'salutation', kind: 'salutation' });
  (letter.body || '')
    .replace(/\r\n/g, '\n')
    .split(/\n[ \t]*\n/)
    .map((p) => p.replace(/^\n+|\s+$/g, ''))
    .filter((p) => p.trim())
    .forEach((text, i) => blocks.push({ key: `p${i}`, kind: 'para', text }));
  if (blocks.length) blocks.push({ key: 'signoff', kind: 'signoff' });
  if (clean(letter.enclosures) || clean(letter.cc)) blocks.push({ key: 'extras', kind: 'extras' });
  return blocks;
}

const TEXT: CSSProperties = { fontFamily: DOCUMENT_FONT, fontSize: '12px', lineHeight: 1.65 };
const PARA: CSSProperties = { ...TEXT, whiteSpace: 'pre-wrap', textAlign: 'justify', paddingBottom: '11px', margin: 0 };
const LINE_PX = 12 * 1.65;

/** Splits a block list into pages, breaking long paragraphs between words. */
function paginate(blocks: Block[], measurer: HTMLElement): Block[][] {
  const heights = new Map<string, number>();
  measurer.querySelectorAll<HTMLElement>('[data-mkey]').forEach((el) => heights.set(el.dataset.mkey || '', el.offsetHeight));
  const probe = document.createElement('p');
  Object.assign(probe.style, PARA);
  measurer.appendChild(probe);
  const measure = (text: string) => {
    probe.textContent = text;
    return probe.offsetHeight;
  };

  const pages: Block[][] = [[]];
  let room = BODY_FIRST;
  const newPage = () => {
    pages.push([]);
    room = BODY_NEXT;
  };
  const place = (block: Block, h: number) => {
    pages[pages.length - 1].push(block);
    room -= h;
  };

  try {
    blocks.forEach((block) => {
      if (block.kind !== 'para') {
        const h = heights.get(block.key) ?? 0;
        if (h > room && pages[pages.length - 1].length) newPage();
        place(block, h);
        return;
      }
      let text = block.text;
      let part = 0;
      for (;;) {
        const h = measure(text);
        if (h <= room) {
          place({ ...block, key: `${block.key}.${part}`, text }, h);
          return;
        }
        if (room < LINE_PX * 3 + 11) {
          if (pages[pages.length - 1].length) newPage();
          else {
            place({ ...block, key: `${block.key}.${part}`, text }, h);
            return;
          }
          continue;
        }
        // Largest run of words that still fits in the space left on this page.
        const tokens = text.split(/(\s+)/);
        let lo = 1;
        let hi = tokens.length;
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2);
          if (measure(tokens.slice(0, mid).join('')) <= room) lo = mid;
          else hi = mid - 1;
        }
        const head = tokens.slice(0, lo).join('').trimEnd();
        const tail = tokens.slice(lo).join('').trimStart();
        if (!head || !tail) {
          if (pages[pages.length - 1].length) newPage();
          else {
            place({ ...block, key: `${block.key}.${part}`, text }, h);
            return;
          }
          continue;
        }
        place({ ...block, key: `${block.key}.${part}`, text: head }, room);
        part += 1;
        text = tail;
        newPage();
      }
    });
  } finally {
    probe.remove();
  }
  return pages.filter((p, i) => p.length || i === 0);
}

export const LetterheadDocument = forwardRef<HTMLDivElement, LetterheadDocumentProps>(function LetterheadDocument(
  { letter, organization, monochrome = false, watermark = true, signature = true },
  ref,
) {
  const c = monochrome ? MONO : COLOUR;
  const org = organization;
  const company = clean(org?.company_name) || SNB_NAME;
  const logo = org?.logo_image && isSafeRasterImageUri(org.logo_image) ? org.logo_image : null;
  const tone = monochrome ? 'black' : 'colour';
  // On a colour letterhead the SNB logo is the picture; a black and white one gets the plain black version.
  const picture = logo || (monochrome ? null : companyLogoUri(null));
  // The SNB logo spells out the company name; any other name or logo still needs it in text.
  const showName = Boolean(logo) || !isSnbName(company);
  const signatureImage = signature && org?.signature_image && isSafeRasterImageUri(org.signature_image) ? org.signature_image : null;

  const blocks = useMemo(() => buildBlocks(letter), [letter]);
  const measurerRef = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<Block[][]>([blocks]);

  useEffect(() => {
    let cancelled = false;
    const run = () => {
      if (!cancelled && measurerRef.current) setPages(paginate(blocks, measurerRef.current));
    };
    run();
    // Measure again once the letterhead fonts have loaded, since they change line breaks.
    void loadDocumentFonts().then(run);
    return () => {
      cancelled = true;
    };
  }, [blocks, signatureImage, org?.company_name]);

  const contacts = (
    [
      ['Tel', clean(org?.phone)],
      ['Email', clean(org?.email)],
      ['Web', clean(org?.website)],
      ['GSTIN', clean(org?.gstin)],
      ['PAN', clean(org?.pan)],
    ] as const
  ).filter(([, v]) => v);
  const address = [
    clean(org?.address_line1),
    clean(org?.address_line2),
    [clean(org?.city), [clean(org?.state), clean(org?.pincode)].filter(Boolean).join(' – ')].filter(Boolean).join(', '),
  ]
    .filter(Boolean)
    .join(', ');
  const footerDetails = [
    clean(org?.website),
    clean(org?.registration_no) && `CIN / Udyam ${clean(org?.registration_no)}`,
    clean(org?.branches) && `Branches ${clean(org?.branches)}`,
    clean(org?.certifications),
  ].filter(Boolean) as string[];

  const label: CSSProperties = {
    fontSize: '8.5px',
    fontWeight: 500,
    letterSpacing: '0.18em',
    textTransform: 'uppercase',
  };

  const Logo = ({ height }: { height: number }) =>
    picture ? (
      <img src={picture} alt="" style={{ height: `${height}px`, maxWidth: `${height * 3.2}px`, objectFit: 'contain', display: 'block', flexShrink: 0 }} />
    ) : (
      <img
        src={snbLogoUri('horizontal', tone)}
        alt={SNB_NAME}
        style={{ height: `${height}px`, width: `${height * snbLogoRatio('horizontal')}px`, display: 'block', flexShrink: 0 }}
      />
    );

  const Rule = ({ goldWidth }: { goldWidth: number }) => (
    <div style={{ position: 'relative', height: '3px' }}>
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '1px', background: c.navy }} />
      <div style={{ position: 'absolute', left: 0, bottom: 0, width: `${goldWidth}px`, height: '3px', background: c.gold }} />
    </div>
  );

  const renderBlock = (block: Block): ReactNode => {
    const l = letter;
    if (!l) return null;
    switch (block.kind) {
      case 'recipient':
        return (
          <div style={{ ...TEXT, paddingBottom: '18px' }}>
            <div>To,</div>
            {clean(l.recipient_name) && <div style={{ fontWeight: 600 }}>{clean(l.recipient_name)}</div>}
            {clean(l.recipient_designation) && <div>{clean(l.recipient_designation)}</div>}
            {clean(l.recipient_company) && <div style={{ fontWeight: clean(l.recipient_name) ? 400 : 600 }}>{clean(l.recipient_company)}</div>}
            {clean(l.recipient_address) && <div style={{ whiteSpace: 'pre-wrap' }}>{clean(l.recipient_address)}</div>}
          </div>
        );
      case 'subject':
        return (
          <div style={{ ...TEXT, paddingBottom: '14px', fontWeight: 600 }}>
            <span style={{ color: c.navy }}>Subject: </span>
            <span style={{ textDecoration: 'underline', textDecorationColor: c.gold, textUnderlineOffset: '3px' }}>{clean(l.subject)}</span>
          </div>
        );
      case 'salutation':
        return <div style={{ ...TEXT, paddingBottom: '10px' }}>{clean(l.salutation)}</div>;
      case 'para':
        return <p style={PARA}>{block.text}</p>;
      case 'signoff':
        return (
          <div style={{ ...TEXT, paddingTop: '8px', paddingBottom: '6px' }}>
            <div>{clean(l.closing) || 'Yours faithfully,'}</div>
            <div style={{ fontWeight: 600, marginTop: '2px' }}>For {company}</div>
            <div style={{ height: '58px', display: 'flex', alignItems: 'flex-end' }}>
              {signatureImage && <img src={signatureImage} alt="" style={{ maxHeight: '52px', maxWidth: '180px', objectFit: 'contain', display: 'block' }} />}
            </div>
            <div style={{ fontWeight: 600 }}>{clean(l.signatory_name) || 'Authorised Signatory'}</div>
            {clean(l.signatory_designation) && <div style={{ color: c.muted }}>{clean(l.signatory_designation)}</div>}
          </div>
        );
      case 'extras':
        return (
          <div style={{ ...TEXT, fontSize: '11.5px', paddingTop: '12px' }}>
            {clean(l.enclosures) && (
              <div style={{ whiteSpace: 'pre-wrap' }}>
                <b>Encl.:</b> {clean(l.enclosures)}
              </div>
            )}
            {clean(l.cc) && (
              <div style={{ whiteSpace: 'pre-wrap' }}>
                <b>CC:</b> {clean(l.cc)}
              </div>
            )}
          </div>
        );
      default:
        return null;
    }
  };

  const total = pages.length;

  return (
    <>
      {/* Off-screen copy used to measure each block at the printed width. */}
      <div
        ref={measurerRef}
        aria-hidden="true"
        style={{ position: 'absolute', left: '-10000px', top: 0, width: `${BODY_W}px`, visibility: 'hidden', color: c.ink }}
      >
        {blocks.map((b) => (
          <div key={b.key} data-mkey={b.key}>
            {renderBlock(b)}
          </div>
        ))}
      </div>

      <div ref={ref} style={{ display: 'flex', flexDirection: 'column', gap: '18px', alignItems: 'center' }}>
        {pages.map((pageBlocks, index) => {
          const first = index === 0;
          return (
            <div
              key={index}
              data-letter-page=""
              style={{
                position: 'relative',
                width: `${PAGE_W}px`,
                height: `${PAGE_H}px`,
                flexShrink: 0,
                overflow: 'hidden',
                background: '#ffffff',
                color: c.ink,
                fontFamily: DOCUMENT_FONT,
                display: 'flex',
                flexDirection: 'column',
                boxShadow: '0 1px 3px rgba(15,23,42,0.12)',
                breakAfter: index < total - 1 ? 'page' : 'auto',
                pageBreakAfter: index < total - 1 ? 'always' : 'auto',
              }}
            >
              <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '4px', background: c.navy }} />
              <div style={{ position: 'absolute', top: '4px', left: 0, right: 0, height: '1.5px', background: c.gold }} />

              {watermark && (
                <img
                  src={picture || snbLogoUri('symbol', tone)}
                  alt=""
                  style={{
                    position: 'absolute',
                    left: `${(PAGE_W - WATERMARK) / 2}px`,
                    top: `${560 - WATERMARK / 2}px`,
                    width: `${WATERMARK}px`,
                    height: `${WATERMARK}px`,
                    objectFit: 'contain',
                    opacity: 0.05,
                  }}
                />
              )}

              {first ? (
                <div style={{ position: 'relative', height: `${HEADER_FIRST}px`, padding: `50px ${SIDE}px 0`, flexShrink: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '20px', height: '100px' }}>
                    <div style={{ minWidth: 0 }}>
                      <Logo height={72} />
                      {(showName || clean(org?.tagline)) && (
                        <div style={{ marginTop: '10px', lineHeight: 1.3 }}>
                          {showName && <div style={{ fontSize: '13px', fontWeight: 600, color: c.navy }}>{company}</div>}
                          {clean(org?.tagline) && <div style={{ fontSize: '10.5px', color: c.muted }}>{clean(org?.tagline)}</div>}
                        </div>
                      )}
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0, lineHeight: 1.38 }}>
                      {contacts.map(([k, v]) => (
                        <div key={k} style={{ whiteSpace: 'nowrap' }}>
                          <span style={{ ...label, color: c.gold, marginRight: '8px' }}>{k}</span>
                          <span style={{ fontSize: '11px' }}>{v}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div style={{ marginTop: '22px' }}>
                    <Rule goldWidth={150} />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: '26px' }}>
                    <div style={{ display: 'flex', alignItems: 'flex-end', gap: '14px' }}>
                      <span style={{ ...label, color: c.navy }}>Ref. No.</span>
                      <span style={{ minWidth: '270px', borderBottom: `1px solid ${c.rule}`, fontSize: '12.5px', paddingBottom: '1px', height: '19px' }}>
                        {clean(letter?.letter_number)}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'flex-end', gap: '14px' }}>
                      <span style={{ ...label, color: c.navy }}>Date</span>
                      <span style={{ minWidth: '190px', borderBottom: `1px solid ${c.rule}`, fontSize: '12.5px', paddingBottom: '1px', height: '19px' }}>
                        {letter ? letterDate(letter.letter_date) : ''}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div style={{ position: 'relative', height: `${HEADER_NEXT}px`, padding: `40px ${SIDE}px 0`, flexShrink: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', height: '50px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                      <Logo height={42} />
                      {showName && <span style={{ fontSize: '12px', fontWeight: 600, color: c.navy }}>{company}</span>}
                    </div>
                    <span style={{ ...label, color: c.muted }}>
                      {clean(letter?.letter_number) ? `${clean(letter?.letter_number)} · ` : ''}Page {index + 1} of {total}
                    </span>
                  </div>
                  <div style={{ marginTop: '10px' }}>
                    <Rule goldWidth={110} />
                  </div>
                </div>
              )}

              <div style={{ position: 'relative', flex: 1, padding: `${BODY_PAD_TOP}px ${SIDE}px ${BODY_PAD_BOTTOM}px`, overflow: 'hidden' }}>
                {pageBlocks.map((b) => (
                  <div key={b.key}>{renderBlock(b)}</div>
                ))}
              </div>

              <div style={{ position: 'relative', height: `${FOOTER}px`, padding: `0 ${SIDE}px`, flexShrink: 0 }}>
                <div style={{ borderTop: `1px solid ${c.navy}`, paddingTop: '11px', display: 'flex', gap: '18px', alignItems: 'flex-start' }}>
                  <div style={{ flex: '1 1 0', minWidth: 0, fontSize: '10px', lineHeight: 1.5, color: c.muted }}>
                    {address && <div>Registered Office: {address}</div>}
                    {footerDetails.length > 0 && <div style={{ marginTop: '2px' }}>{footerDetails.join('  ·  ')}</div>}
                  </div>
                  {!picture && <img src={snbLogoUri('symbol', tone)} alt="" style={{ width: '32px', height: '32px', flexShrink: 0 }} />}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
});

function pageNodes(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>('[data-letter-page]'));
}

/** Prints the letter pages as vector text, on the brand letterhead. */
export function printLetterhead(container: HTMLElement, title: string) {
  const pages = pageNodes(container)
    .map((p) => {
      const clone = p.cloneNode(true) as HTMLElement;
      clone.style.boxShadow = 'none';
      return clone.outerHTML;
    })
    .join('');
  const html = `<!doctype html>
<html><head><meta charset="utf-8" /><title>${escapeHtml(title)}</title>
<style>
  ${documentFontCss()}
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; padding: 0; background: #fff; }
  @page { size: A4; margin: 0; }
</style></head><body>${pages}</body></html>`;

  return printHtmlDocument(html);
}

/** Saves the letter as an A4 PDF, one image per page. */
export async function downloadLetterheadPdf(container: HTMLElement, filename: string) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  await loadDocumentFonts();
  const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${PAGE_W}px;background:#fff;`;
  document.body.appendChild(host);
  // See renderInvoiceCanvas: keeps html2canvas's font baseline probe accurate under Tailwind.
  const probeFix = document.createElement('style');
  probeFix.textContent =
    'body > div[style*="visibility: hidden"] img { display: inline !important; vertical-align: baseline !important; }';
  document.head.appendChild(probeFix);
  try {
    const pages = pageNodes(container);
    for (let i = 0; i < pages.length; i += 1) {
      const clone = pages[i].cloneNode(true) as HTMLElement;
      clone.style.boxShadow = 'none';
      host.replaceChildren(clone);
      const canvas = await html2canvas(clone, { scale: 2, useCORS: true, backgroundColor: '#ffffff', windowWidth: PAGE_W });
      if (i > 0) pdf.addPage();
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
    }
  } finally {
    host.remove();
    probeFix.remove();
  }
  pdf.save(filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
}

export const LETTER_PAGE_WIDTH = PAGE_W;
