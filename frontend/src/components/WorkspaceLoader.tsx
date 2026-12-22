import clsx from 'clsx';

import { SnbLogo } from '../brand/SnbLogo';

/** Brand loading state for the whole page or the workspace area. */
export function WorkspaceLoader({ label = 'Loading workspace', fullPage = false }: { label?: string; fullPage?: boolean }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={clsx(
        'flex w-full flex-col items-center justify-center gap-5 px-4',
        fullPage ? 'fixed inset-0 z-50 bg-white' : 'min-h-[min(380px,70dvh)]',
      )}
    >
      <SnbLogo version={fullPage ? 'stacked' : 'symbol'} className={fullPage ? 'h-32 w-auto' : 'h-14 w-auto'} title="" />
      <div className="h-[3px] w-36 overflow-hidden rounded-full bg-[#E8D3A2]/50">
        <div className="brand-loader-bar h-full w-1/3 rounded-full bg-[#B08A50]" />
      </div>
      <p className="text-[12.5px] font-medium text-slate">{label}</p>
    </div>
  );
}
