import { INVOICE_COPIES, toggleInvoiceCopy, useInvoiceCopies } from '../hooks/useInvoiceCopies';

/** Tick boxes for which copies of an invoice to print or save as PDF. */
export function InvoiceCopyPicker() {
  const copies = useInvoiceCopies();
  return (
    <div role="group" aria-label="Copies to print" className="flex gap-3 pr-2 text-[12px] font-medium text-[#334155]">
      {INVOICE_COPIES.map(([key, label]) => (
        <label key={key} title={label} className="flex cursor-pointer items-center gap-1.5">
          <input
            type="checkbox"
            checked={copies.includes(key)}
            onChange={() => toggleInvoiceCopy(key)}
            className="h-3.5 w-3.5 accent-[#0F2147]"
          />
          {label.split(' ')[0]}
        </label>
      ))}
    </div>
  );
}

export function NoCopyChosen() {
  return <p className="py-10 text-center text-[13px] text-[#64748B]">Tick at least one copy.</p>;
}
