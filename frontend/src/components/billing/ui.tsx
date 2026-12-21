import type { ReactNode } from 'react';

/** Shared look for the sales invoice screen: square inputs, hairline borders, navy accents. */
export const labelCls = 'mb-1 block text-[11.5px] font-medium text-[#475569]';
export const inputCls =
  'h-9 w-full rounded-[4px] border border-[#CBD3DF] bg-white px-2.5 text-[13px] text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1E3A8A] focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/15 disabled:bg-[#F4F6F9] disabled:text-[#64748B]';
export const readOnlyCls =
  'flex h-9 w-full items-center truncate rounded-[4px] border border-[#E1E6EE] bg-[#F7F9FB] px-2.5 text-[13px] text-[#334155]';
export const btnPrimary =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-[4px] bg-[#1E3A8A] px-4 text-[12.5px] font-semibold text-white hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-50';
export const btnOutline =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-[4px] border border-[#CBD3DF] bg-white px-4 text-[12.5px] font-semibold text-[#1E293B] hover:bg-[#F5F7FA] disabled:cursor-not-allowed disabled:opacity-50';

export function Card({
  title,
  aside,
  children,
  className = '',
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-[6px] border border-[#DDE3EC] bg-white ${className}`}>
      <header className="flex min-h-[44px] items-center justify-between gap-3 border-b border-[#E7EBF1] px-4">
        <h2 className="text-[11.5px] font-bold uppercase tracking-[0.08em] text-[#1E293B]">{title}</h2>
        {aside && <div className="text-[11.5px] text-[#64748B]">{aside}</div>}
      </header>
      {children}
    </section>
  );
}

export function Field({
  label,
  htmlFor,
  required,
  hint,
  className = '',
  children,
}: {
  label: string;
  htmlFor?: string;
  required?: boolean;
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={htmlFor} className={labelCls}>
        {label}
        {required && <span className="text-[#DC2626]"> *</span>}
        {hint && <span className="ml-1 font-normal text-[#94A3B8]">({hint})</span>}
      </label>
      {children}
    </div>
  );
}
