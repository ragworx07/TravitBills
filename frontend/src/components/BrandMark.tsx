const BRAND_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#0D1A2D"/><rect x="13" y="34" width="10" height="18" rx="3" fill="#1D63F5"/><rect x="27" y="22" width="10" height="30" rx="3" fill="#3B82F6"/><rect x="41" y="12" width="10" height="40" rx="3" fill="#60A5FA"/></svg>`;

export const BUSINESS_ERP_LOGO_DATA_URI = `data:image/svg+xml;utf8,${encodeURIComponent(BRAND_SVG)}`;

export function BrandMark({ className = 'h-8 w-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect x="3" y="16" width="6" height="12" rx="1.5" fill="#1D63F5" />
      <rect x="12" y="10" width="6" height="18" rx="1.5" fill="#3B82F6" />
      <rect x="21" y="4" width="6" height="24" rx="1.5" fill="#60A5FA" />
    </svg>
  );
}
