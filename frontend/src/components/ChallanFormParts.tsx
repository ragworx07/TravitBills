import { Trash2, UserPlus } from 'lucide-react';
import { memo, useMemo, useState } from 'react';

import type { ChallanItemInput, Customer } from '../types/api';
import { rupees } from '../utils/challans';
import { btnOutline, Field, inputCls } from './billing/ui';

const GST_RATES = [0, 0.25, 3, 5, 12, 18, 28];

export const smallInputCls = `${inputCls} h-8 px-2 text-[12.5px]`;
export const challanCell = 'border-b border-[#EEF1F5] px-1.5 py-1';

/** A name box that also searches the saved customers. Typing a name unlinks the customer picked before. */
export function CustomerNameField({
  id,
  value,
  linked,
  customers,
  onType,
  onPick,
  onAddNew,
}: {
  id: string;
  value: string;
  linked: boolean;
  customers: Customer[];
  onType: (name: string) => void;
  onPick: (customer: Customer) => void;
  onAddNew?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const matches = useMemo(() => {
    if (!open) return [];
    const q = value.trim().toLowerCase();
    const found =
      q && !linked ? customers.filter((c) => [c.name, c.company_name, c.phone, c.gst_number].some((v) => v?.toLowerCase().includes(q))) : customers;
    return found.slice(0, 12);
  }, [open, customers, value, linked]);

  return (
    <Field label="Name" htmlFor={id} required className="relative sm:col-span-2">
      <div className="flex gap-1.5">
        <div className="relative min-w-0 flex-1">
          <input
            id={id}
            autoComplete="off"
            value={value}
            maxLength={150}
            placeholder="Search customers or type a name"
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onChange={(e) => {
              onType(e.target.value);
              setOpen(true);
            }}
            className={inputCls}
          />
          {matches.length > 0 && (
            <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-[4px] border border-[#DDE3EC] bg-white py-1 shadow-xl">
              {matches.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onPick(c);
                    setOpen(false);
                  }}
                  className="block w-full px-3 py-2 text-left text-[12.5px] hover:bg-[#EEF0F5]"
                >
                  <span className="block truncate font-semibold text-[#0F172A]">{c.company_name || c.name}</span>
                  <span className="block truncate text-[11px] text-[#64748B]">{[c.phone, c.gst_number, c.city].filter(Boolean).join(' · ')}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {onAddNew && (
          <button type="button" className={`${btnOutline} px-2.5`} onClick={onAddNew} title="Add new customer" aria-label="Add new customer">
            <UserPlus className="h-4 w-4" />
          </button>
        )}
      </div>
    </Field>
  );
}

export type ChallanLine = ChallanItemInput & { key: number };

/** One line of goods. Only the lines that changed are drawn again, so long challans stay quick to type in. */
export const ChallanLineRow = memo(function ChallanLineRow({
  line,
  index,
  amount,
  chargeGst,
  stock,
  short,
  onChange,
  onRemove,
}: {
  line: ChallanLine;
  index: number;
  amount: number;
  chargeGst: boolean;
  /** What this challan can take, or null when the line does not touch stock. */
  stock: number | null;
  short: boolean;
  onChange: (key: number, changes: Partial<ChallanItemInput>) => void;
  onRemove: (key: number) => void;
}) {
  const field = (key: 'description' | 'hsn_code' | 'unit' | 'remarks', label: string, max: number) => (
    <input
      aria-label={`Line ${index + 1} ${label}`}
      value={line[key]}
      maxLength={max}
      onChange={(e) => onChange(line.key, { [key]: e.target.value })}
      className={smallInputCls}
    />
  );
  const number = (key: 'quantity' | 'rate', label: string) => (
    <input
      aria-label={`Line ${index + 1} ${label}`}
      type="number"
      min="0"
      step={key === 'rate' ? '0.01' : 'any'}
      value={line[key]}
      onFocus={(e) => e.target.select()}
      onChange={(e) => onChange(line.key, { [key]: Math.max(0, Number(e.target.value)) })}
      className={`${smallInputCls} text-right tabular-nums`}
    />
  );
  return (
    <tr>
      <td className={`${challanCell} pl-4 text-[#64748B]`}>{index + 1}</td>
      <td className={challanCell}>
        {field('description', 'description', 255)}
        {stock !== null && (
          <p className={`px-2 pt-0.5 text-[10.5px] ${short ? 'font-semibold text-[#DC2626]' : 'text-[#64748B]'}`}>
            {short ? 'Not enough stock. ' : ''}In stock: {stock} {line.unit}
          </p>
        )}
      </td>
      <td className={challanCell}>{field('hsn_code', 'HSN code', 12)}</td>
      <td className={challanCell}>{number('quantity', 'quantity')}</td>
      <td className={challanCell}>{field('unit', 'unit', 12)}</td>
      <td className={challanCell}>{number('rate', 'rate')}</td>
      {chargeGst && (
        <td className={challanCell}>
          <select
            aria-label={`Line ${index + 1} GST rate`}
            value={line.tax_rate}
            onChange={(e) => onChange(line.key, { tax_rate: Number(e.target.value) })}
            className={smallInputCls}
          >
            {[...new Set([...GST_RATES, line.tax_rate])]
              .sort((a, b) => a - b)
              .map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
          </select>
        </td>
      )}
      <td className={`${challanCell} px-2 text-right font-semibold tabular-nums`}>{rupees(amount)}</td>
      <td className={challanCell}>{field('remarks', 'remarks', 100)}</td>
      <td className={`${challanCell} text-center`}>
        <button
          type="button"
          onClick={() => onRemove(line.key)}
          className="rounded p-1.5 text-[#94A3B8] hover:bg-rose-50 hover:text-[#DC2626]"
          aria-label={`Remove line ${index + 1}`}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </td>
    </tr>
  );
});
