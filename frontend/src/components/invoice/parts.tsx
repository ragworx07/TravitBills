import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';

import { SNB_NAME, snbLogoRatio, snbLogoUri } from '../../brand/SnbLogo';
import { isSafeRasterImageUri } from '../../utils/sanitize';
import { TICK } from '../ChallanDocument';
import type { InvoiceModel } from './model';

/* Corporate black and white theme. Inline styles, so screen, print and PDF match. */

export const INK = '#111111';
export const MUTED = '#555555';
export const SHADE = '#ededed';
const RULE = '#b4b4b4';
export const HAIR = `1px solid ${RULE}`;
export const FRAME = '1px solid #8a8a8a';
export const HEAVY = '2px solid #111111';
/** Space between blocks. */
export const GAP = 10;

export const NUM: CSSProperties = { fontVariantNumeric: 'tabular-nums', textAlign: 'right', whiteSpace: 'nowrap' };
/** Typed text wraps between words, and inside a word only when the word alone is too long. */
export const WRAP: CSSProperties = { overflowWrap: 'anywhere', wordBreak: 'normal', whiteSpace: 'pre-line' };

export const sectionTitle: CSSProperties = { fontWeight: 700, fontSize: '9.5px', letterSpacing: '0.03em', textTransform: 'uppercase' };
export const footerHead: CSSProperties = { ...sectionTitle, background: SHADE, borderBottom: FRAME, padding: '3px 9px' };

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
    <span
      style={{
        display: 'inline-block',
        width: '8px',
        height: '8px',
        border: `1px solid ${INK}`,
        marginRight: '4px',
        verticalAlign: '-1px',
      }}
    >
      {on && <img src={TICK} alt="Yes" style={{ width: '6px', height: '6px', display: 'block' }} />}
    </span>
  );
}

export function Label({ children }: { children: ReactNode }) {
  return (
    <div style={{ fontSize: '8px', color: MUTED, letterSpacing: '0.05em', textTransform: 'uppercase', lineHeight: 1.3 }}>
      {children}
    </div>
  );
}

/** Bold key followed by its value; renders nothing when the value is blank. */
export function Pair({ k, v }: { k: string; v?: ReactNode }) {
  if (v === undefined || v === null || v === '') return null;
  return (
    <span style={{ marginRight: '9px' }}>
      <b>{k}</b> {v}
    </span>
  );
}

/** Label and value columns that line up. Rows without a value are left out. */
export function DetailRows({ rows, labelWidth = 54, labelColor = MUTED }: { rows: [string, ReactNode][]; labelWidth?: number; labelColor?: string }) {
  return (
    <>
      {rows.map(
        ([label, value]) =>
          value && (
            <div key={label} style={{ display: 'flex', lineHeight: 1.45 }}>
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
      {caption && <div style={{ fontSize: '8px', color: MUTED, marginTop: '3px' }}>{caption}</div>}
    </div>
  );
}

/** The uploaded logo in a fixed box, or the built-in SNB logo at the size its guidelines ask for. */
export function InvoiceLogo({ model, width }: { model: InvoiceModel; width: number }) {
  const { logo, orgName } = model;
  if (isSafeRasterImageUri(logo)) {
    return (
      <img
        src={logo}
        alt={orgName}
        style={{ maxWidth: `${width}px`, height: '64px', objectFit: 'contain', flexShrink: 0, display: 'block' }}
      />
    );
  }
  return (
    <img
      src={snbLogoUri('horizontal', 'black')}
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
          <b>{account.accountNo}</b>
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
      <b>Note:</b> This quotation is an offer of prices and is not a tax invoice.
      {model.validUntil ? ` Prices are valid until ${model.validUntil}.` : ''}
    </>
  ) : (
    <>
      <b>Declaration:</b> We declare that this invoice shows the actual price of the goods/services described and that all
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
