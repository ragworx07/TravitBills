import { isSafeRasterImageUri } from '../utils/sanitize';
import snbLogoPicture from './snb-logo.png?inline';
import { SNB_ARTWORK, type LogoLayerRole, type LogoVersion } from './snbArtwork';

/** Brand colours from the SNB guidelines, page 6. */
export const SNB_COLOURS = {
  navy: '#0F2147',
  gold: '#B08A50',
  lightGold: '#C9A86A',
  champagne: '#E8D3A2',
  graphite: '#4A4F57',
} as const;

export const SNB_NAME = 'SNB ENTERPRISES';

/**
 * The approved colour versions (guidelines, page 7):
 * - colour: navy and gold, on white
 * - onNavy: gold and white, on brand navy
 * - black:  every black and white print, including invoices
 */
export type LogoTone = 'colour' | 'onNavy' | 'black';

const { navy, gold, lightGold, champagne } = SNB_COLOURS;

const TONES: Record<LogoTone, Record<LogoLayerRole, string>> = {
  colour: { primary: navy, warp: gold, rule: gold, name: navy, sub: gold },
  onNavy: { primary: lightGold, warp: champagne, rule: lightGold, name: '#FFFFFF', sub: lightGold },
  black: { primary: '#000000', warp: '#000000', rule: '#000000', name: '#000000', sub: '#000000' },
};

/** The company's logo picture, for white backgrounds. Set only one of height or width in className. */
export function SnbLogoPicture({ className, title = SNB_NAME }: { className?: string; title?: string }) {
  return <img src={snbLogoPicture} alt={title} className={className} />;
}

/** One-colour logo drawn as shapes, for small marks and black prints. Set only one of height or width in className so it is never stretched. */
export function SnbLogo({
  version = 'horizontal',
  tone = 'colour',
  className,
  title = SNB_NAME,
}: {
  version?: LogoVersion;
  tone?: LogoTone;
  className?: string;
  /** Pass an empty string when the name is already written next to the logo. */
  title?: string;
}) {
  const art = SNB_ARTWORK[version];
  return (
    <svg
      viewBox={`0 0 ${art.width} ${art.height}`}
      className={className}
      role={title ? 'img' : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
    >
      {art.layers.map(([role, d]) => (
        <path key={role} d={d} fill={TONES[tone][role]} />
      ))}
    </svg>
  );
}

const uriCache = new Map<string, string>();

/** The logo as an image source, for documents that are printed or saved as PDF. */
export function snbLogoUri(version: LogoVersion, tone: LogoTone) {
  const key = `${version}:${tone}`;
  const cached = uriCache.get(key);
  if (cached) return cached;
  const art = SNB_ARTWORK[version];
  const paths = art.layers.map(([role, d]) => `<path fill="${TONES[tone][role]}" d="${d}"/>`).join('');
  // Drawn large so the PDF export, which copies the image as pixels, stays sharp.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${art.width * 8}" height="${art.height * 8}" viewBox="0 0 ${art.width} ${art.height}">${paths}</svg>`;
  const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  uriCache.set(key, uri);
  return uri;
}

/** Width divided by height of a logo version. */
export function snbLogoRatio(version: LogoVersion) {
  return SNB_ARTWORK[version].width / SNB_ARTWORK[version].height;
}

/** True when the logo already spells out this company name, so it need not be repeated beside it. */
export function isSnbName(name?: string | null) {
  return /^(m\/s\.?\s*)?snb\s+enterprises?$/i.test((name || '').trim());
}

/** The company's logo: the one uploaded in Organization Details, or the SNB logo picture. */
export function companyLogoUri(organization?: { logo_image?: string | null } | null) {
  const uploaded = organization?.logo_image;
  return isSafeRasterImageUri(uploaded) ? uploaded : snbLogoPicture;
}
