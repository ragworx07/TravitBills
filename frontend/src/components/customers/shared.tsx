import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

import { getApiErrorMessage } from '../../utils/errors';

export const PAGE_SIZE = 25;
/** The most rows the server sends at once. Used to collect everything for printing. */
export const PRINT_PAGE_SIZE = 500;

export function money(value: number | undefined | null) {
  const amount = Number(value || 0);
  const text = Math.abs(amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${amount < 0 ? '-' : ''}₹${text}`;
}

export const inputClass = 'w-full rounded-xl border border-line bg-white px-3 py-1.5 text-xs';
export const smallButton =
  'inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-2.5 py-1.5 text-xs font-bold text-graphite hover:bg-sand/40 disabled:cursor-not-allowed disabled:opacity-50';

export function Figure({ label, value, note, tone = 'text-graphite' }: { label: string; value: string; note?: string; tone?: string }) {
  return (
    <div className="rounded-[14px] border border-[#E6ECF5] bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
      <p className="text-[11px] font-bold uppercase tracking-wider text-muted">{label}</p>
      <p className={`mt-1 text-lg font-bold tabular-nums ${tone}`}>{value}</p>
      {note && <p className="mt-0.5 text-[11px] text-muted">{note}</p>}
    </div>
  );
}

/** Shows the loading, error or empty message, or the table once there are rows. */
export function ListState({
  query,
  count,
  empty,
  children,
}: {
  query: { isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  count: number;
  empty: string;
  children: ReactNode;
}) {
  if (query.isLoading) return <p className="py-10 text-center text-sm text-muted">Loading...</p>;
  if (query.isError) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-6 text-center text-sm text-rose-800">
        <p className="font-semibold">{getApiErrorMessage(query.error, 'Could not load this list.')}</p>
        <button
          type="button"
          onClick={() => void query.refetch()}
          className="mt-3 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-700"
        >
          Retry
        </button>
      </div>
    );
  }
  if (count === 0) return <p className="py-10 text-center text-sm text-muted">{empty}</p>;
  return <>{children}</>;
}

export function Pager({ page, total, onChange }: { page: number; total: number; onChange: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pages === 1) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs text-muted">
      <span>
        Page {page} of {pages} ({total.toLocaleString('en-IN')} in total)
      </span>
      <div className="flex items-center gap-2">
        <button type="button" disabled={page <= 1} onClick={() => onChange(page - 1)} className={smallButton}>
          <ChevronLeft className="h-3.5 w-3.5" /> Prev
        </button>
        <button type="button" disabled={page >= pages} onClick={() => onChange(page + 1)} className={smallButton}>
          Next <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

/** Loads every page of a list, for printing. */
export async function loadAll<T>(load: (page: number) => Promise<{ items: T[]; total: number }>): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; ; page += 1) {
    const { items, total } = await load(page);
    rows.push(...items);
    if (items.length === 0 || rows.length >= total) return rows;
  }
}
