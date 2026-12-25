import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';

import { companyLogoUri, SNB_NAME, snbLogoRatio, snbLogoUri } from '../../brand/SnbLogo';
import { isSafeRasterImageUri } from '../../utils/sanitize';
import { TICK } from '../ChallanDocument';
import type { InvoiceModel } from './model';

/* Navy and grey theme of the invoice template. Inline styles, so screen, print and PDF match. */

export const INK = '#111111';
export const NAVY = '#14275a';
export const MUTED = '#444444';
/** Section headings, table headings and total rows. */
export const SHADE = '#f0f1f4';
/** Behind the invoice total. */
export const SHADE_STRONG = '#e6e8ee';
export const HAIR = '1px solid #c4c4c4';
export const HAIR_LIGHT = '1px solid #d6d6d6';
export const FRAME = '1px solid #8c8c8c';
/** Lines to write or sign on. */
export const WRITE_LINE = '1px solid #555555';
/** Space between blocks. */
export const GAP = 9;

export const NUM: CSSProperties = { textAlign: 'right', whiteSpace: 'nowrap' };
/** Typed text wraps between words, and inside a word only when the word alone is too long. */
export const WRAP: CSSProperties = { overflowWrap: 'anywhere', wordBreak: 'normal', whiteSpace: 'pre-line' };

export const sectionTitle: CSSProperties = {
  color: NAVY,
  fontWeight: 600,
  fontSize: '11.5px',
  letterSpacing: '0.5px',
  lineHeight: '14px',
};
/** The shaded bar at the top of a box. */
export const barTitle: CSSProperties = { ...sectionTitle, background: SHADE, borderBottom: FRAME, padding: '5px 12px' };

/** Generates a QR code image (data URI) in the browser; empty until ready or when there is no text. */
export function useQrCode(text: string | null | undefined, level: 'L' | 'M') {
  const [uri, setUri] = useState('');
  useEffect(() => {
    let alive = true;
    setUri('');
    if (!text) return undefined;
    import('qrcode')
      .then((QR) =>
        QR.toDataURL(text, { errorCorrectionLevel: level, margin: 0, width: 240, color: { dark: '#000000', light: '#ffffff' } }),
      )
      .then((data) => {
        if (alive) setUri(data);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [text, level]);
  return uri;
}

/** Small printable tick box (drawn with CSS, so it looks the same in print and PDF). */
export function TickBox({ on }: { on: boolean }) {
  return (
    <span style={{ width: '10px', height: '10px', border: `1px solid ${INK}`, flexShrink: 0, padding: '1px' }}>
      {on && <img src={TICK} alt="Yes" style={{ width: '6px', height: '6px', display: 'block' }} />}
    </span>
  );
}

/** The invoice fonts have no weight between 400 and 600, and 700 is kept for the total. */
export function Strong({ children }: { children: ReactNode }) {
  return <b style={{ fontWeight: 600 }}>{children}</b>;
}

export function Label({ children }: { children: ReactNode }) {
  return <div style={{ fontSize: '10.7px', color: MUTED, lineHeight: '13px' }}>{children}</div>;
}

/** Label and value columns that line up. Rows without a value are left out. */
export function DetailRows({ rows, labelWidth = 69, labelColor = MUTED }: { rows: [string, ReactNode][]; labelWidth?: number; labelColor?: string }) {
  return (
    <>
      {rows.map(
        ([label, value]) =>
          value && (
            <div key={label} style={{ display: 'flex', lineHeight: 1.35 }}>
              <span style={{ width: `${labelWidth}px`, flexShrink: 0, color: labelColor }}>{label}</span>
              <span style={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' }}>{value}</span>
            </div>
          ),
      )}
    </>
  );
}

/** A QR code in a box of fixed size, so nothing moves when the picture arrives. */
export function QrSlot({ text, level, caption, size, alt }: { text: string; level: 'L' | 'M'; caption?: string; size: number; alt: string }) {
  const src = useQrCode(text, level);
  return (
    <div style={{ textAlign: 'center', flexShrink: 0 }} data-qr-pending={text && !src ? '' : undefined}>
      <div style={{ width: `${size}px`, height: `${size}px`, border: src ? 'none' : `1px dashed ${MUTED}`, margin: '0 auto' }}>
        {src ? <img src={src} alt={alt} style={{ width: `${size}px`, height: `${size}px`, display: 'block' }} /> : null}
      </div>
      {caption && <div style={{ fontSize: '9px', color: MUTED, marginTop: '3px' }}>{caption}</div>}
    </div>
  );
}

/** The company's logo in a fixed box. Thermal printers get the plain black SNB logo unless another one is uploaded. */
export function InvoiceLogo({ model, width, height, tone }: { model: InvoiceModel; width: number; height: number; tone: 'colour' | 'black' }) {
  const { logo, orgName } = model;
  if (tone === 'colour' || isSafeRasterImageUri(logo)) {
    return <img src={companyLogoUri({ logo_image: logo })} alt={orgName} style={{ width: `${width}px`, height: `${height}px`, objectFit: 'contain', flexShrink: 0, display: 'block' }} />;
  }
  return (
    <img
      src={snbLogoUri('horizontal', tone)}
      alt={SNB_NAME}
      style={{ width: `${width}px`, height: `${width / snbLogoRatio('horizontal')}px`, flexShrink: 0, display: 'block' }}
    />
  );
}

export function bankRows(account: InvoiceModel['accounts'][number]): [string, ReactNode][] {
  return [
    ['Bank', [account.name, account.branch].filter(Boolean).join(', ')],
    [
      'A/c No.',
      (account.accountNo || account.type) && (
        <>
          <Strong>{account.accountNo}</Strong>
          {account.type && ` (${account.type})`}
        </>
      ),
    ],
    ['IFSC', account.ifsc],
  ];
}

export function declaration(model: InvoiceModel) {
  return model.isQuote ? (
    <>
      <Strong>Note:</Strong> This quotation is an offer of prices and is not a tax invoice.
      {model.validUntil ? ` Prices are valid until ${model.validUntil}.` : ''}
    </>
  ) : (
    <>
      <Strong>Declaration:</Strong> We declare that this invoice shows the actual price of the goods/services described and that all
      particulars are true and correct.
    </>
  );
}

/** Cuts long typed text into pieces of a few lines, so it can run on to another page. */
export function textPieces(text: string, size = 500): string[] {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .flatMap((line) => {
      const pieces: string[] = [];
      let rest = line.trim();
      while (rest.length > size) {
        const space = rest.lastIndexOf(' ', size);
        const at = space > size / 2 ? space : size;
        pieces.push(rest.slice(0, at));
        rest = rest.slice(at).trimStart();
      }
      return [...pieces, rest];
    });
}
