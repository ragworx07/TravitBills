import type { ReactNode } from 'react';

export function SectionCard({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 overflow-x-auto rounded-[14px] border border-[#E6ECF5] bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
      <div className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="min-w-0 text-[16px] font-semibold tracking-tight text-[#0F172A]">{title}</h2>
          {description ? <p className="mt-0.5 text-[12.5px] text-[#64748B]">{description}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
