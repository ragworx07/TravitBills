import { PackagePlus, PenLine } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';

import type { Product } from '../../types/api';

/** A box inside the item table. The one being typed in stands out clearly. */
export const cellInput =
  'h-8 w-full rounded-[3px] border border-transparent bg-transparent px-1.5 text-[12.5px] hover:border-[#CBD3DF] focus:border-[#0F2147] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#F2C14E] disabled:hover:border-transparent';

/** A number box that keeps what is being typed ("", "1.") until it is left, and selects its value when entered. */
export function NumberCell({
  value,
  onCommit,
  className = '',
  ...rest
}: {
  value: number;
  onCommit: (value: number) => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'>) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      {...rest}
      type="number"
      min="0"
      step="any"
      value={text ?? String(value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => setText(null)}
      onChange={(e) => {
        setText(e.target.value);
        onCommit(Math.max(0, Number(e.target.value) || 0));
      }}
      className={`${cellInput} text-right tabular-nums ${className}`}
    />
  );
}

type Option = { kind: 'product'; product: Product } | { kind: 'one-off' } | { kind: 'new' };

const LIST_WIDTH = 440;
const LIST_HEIGHT = 300;

/** The item box on the first empty row: search, scan, or press Enter twice to finish the list. */
export function ItemEntryCell({
  id,
  inputRef,
  query,
  onQueryChange,
  products,
  maxLength,
  onPick,
  onScan,
  onOneOff,
  onNewProduct,
  onUnknown,
  finishArmed,
  onEmptyEnter,
  onLeave,
}: {
  id: string;
  inputRef: RefObject<HTMLInputElement>;
  query: string;
  onQueryChange: (query: string) => void;
  products: Product[];
  maxLength: number;
  onPick: (product: Product) => void;
  /** Barcode or SKU typed in full: added at once, ready for the next scan. */
  onScan: (product: Product) => void;
  /** Left out when this role may only bill saved products. */
  onOneOff?: (name: string) => void;
  onNewProduct?: () => void;
  onUnknown: (query: string) => void;
  finishArmed: boolean;
  onEmptyEnter: () => void;
  onLeave: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(-1);
  const [place, setPlace] = useState<React.CSSProperties | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();

  const options = useMemo<Option[]>(() => {
    const found = q
      ? products
          .filter((p) => [p.name, p.sku, p.barcode, p.hsn_code, p.category].some((v) => (v || '').toLowerCase().includes(q)))
          // Names that start with what was typed come first.
          .sort((a, b) => Number(b.name.toLowerCase().startsWith(q)) - Number(a.name.toLowerCase().startsWith(q)))
          .slice(0, 20)
      : products.slice(0, 16);
    const list: Option[] = found.map((product) => ({ kind: 'product', product }));
    if (q && onOneOff) list.push({ kind: 'one-off' });
    if (q && onNewProduct) list.push({ kind: 'new' });
    return list;
  }, [products, q, Boolean(onOneOff), Boolean(onNewProduct)]); // eslint-disable-line react-hooks/exhaustive-deps

  const showList = open && !finishArmed && (options.length > 0 || Boolean(q));

  // The table scrolls sideways and would cut the list off, so the list is drawn over the page.
  useLayoutEffect(() => {
    if (!showList) return undefined;
    const update = () => {
      const box = inputRef.current?.getBoundingClientRect();
      if (!box) return;
      const width = Math.min(LIST_WIDTH, window.innerWidth - 16);
      const below = window.innerHeight - box.bottom - 12;
      const above = box.top - 12;
      const up = below < LIST_HEIGHT && above > below;
      setPlace({
        position: 'fixed',
        left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)),
        width,
        maxHeight: Math.min(LIST_HEIGHT, up ? above : below),
        ...(up ? { bottom: window.innerHeight - box.top + 4 } : { top: box.bottom + 4 }),
      });
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [showList, inputRef]);

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  function choose(option: Option) {
    setOpen(false);
    setCursor(-1);
    if (option.kind === 'product') onPick(option.product);
    else if (option.kind === 'one-off') onOneOff?.(query.trim());
    else onNewProduct?.();
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || (e.key === 'ArrowUp' && showList && cursor >= 0)) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(true);
      if (options.length) setCursor((c) => (e.key === 'ArrowDown' ? (c + 1) % options.length : (c - 1 + options.length) % options.length));
      return;
    }
    if (e.key === 'Escape' && showList) {
      // Closes the list only; Escape on the page itself clears the invoice.
      e.stopPropagation();
      setOpen(false);
      setCursor(-1);
      return;
    }
    if (e.key !== 'Enter' || (e.shiftKey && !q)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    const chosen = showList && cursor >= 0 ? options[cursor] : undefined;
    if (!q) {
      if (chosen) choose(chosen);
      else onEmptyEnter();
      return;
    }
    // A code typed in full wins unless another row was picked with the arrow keys.
    const scanned = cursor <= 0 && products.find((p) => [p.barcode, p.sku].some((v) => v && v.toLowerCase() === q));
    if (scanned) {
      setCursor(-1);
      onScan(scanned);
      return;
    }
    const target = chosen ?? options[0];
    // An unknown barcode must not become an item named after its digits.
    if (!target || (target.kind !== 'product' && cursor <= 0 && /^\d{8,}$/.test(q))) onUnknown(query.trim());
    else choose(target);
  }

  return (
    <>
      <input
        ref={inputRef}
        id={id}
        role="combobox"
        aria-label="Add item: name or barcode"
        aria-expanded={showList}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={showList && cursor >= 0 ? `${id}-option-${cursor}` : undefined}
        autoComplete="off"
        maxLength={maxLength}
        value={query}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          setCursor(-1);
          onLeave();
        }}
        onChange={(e) => {
          onQueryChange(e.target.value);
          setOpen(true);
          setCursor(e.target.value.trim() ? 0 : -1);
        }}
        onKeyDown={onKeyDown}
        placeholder="Type item name or scan barcode"
        className={`${cellInput.replace('border-transparent bg-transparent', 'border-[#CBD3DF] bg-white')} font-medium placeholder:font-normal`}
      />
      {showList &&
        place &&
        createPortal(
          <div
            ref={listRef}
            id={`${id}-list`}
            role="listbox"
            aria-label="Items"
            style={place}
            // Keeps the item box focused while the list is clicked or scrolled.
            onMouseDown={(e) => e.preventDefault()}
            className="z-40 overflow-y-auto rounded-[4px] border border-[#DDE3EC] bg-white py-1 shadow-xl"
          >
            {options.length === 0 && <p className="px-3 py-2.5 text-[12px] text-[#64748B]">No item matches.</p>}
            {options.map((option, i) => {
              const selected = i === cursor;
              const shared = {
                id: `${id}-option-${i}`,
                role: 'option',
                'aria-selected': selected,
                onMouseMove: () => setCursor(i),
                onClick: () => choose(option),
              };
              const look = `flex cursor-pointer items-center gap-3 px-3 py-2 text-[12.5px] ${selected ? 'bg-[#E3E9F5]' : ''}`;
              if (option.kind !== 'product') {
                const Icon = option.kind === 'one-off' ? PenLine : PackagePlus;
                return (
                  <div key={option.kind} {...shared} className={`${look} border-t border-[#EEF1F5] font-semibold text-[#0F2147]`}>
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 truncate">
                      {option.kind === 'one-off' ? `Use "${query.trim()}" on this invoice only` : `Save "${query.trim()}" as a new product`}
                    </span>
                  </div>
                );
              }
              const p = option.product;
              const service = p.item_type === 'service';
              return (
                <div key={p.id} {...shared} className={`${look} justify-between`}>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-[#0F172A]">{p.name}</span>
                    <span className="block truncate text-[11px] text-[#64748B]">
                      {[p.sku, p.hsn_code && `HSN ${p.hsn_code}`, `GST ${Number(p.tax_rate || 0)}%`].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block font-semibold tabular-nums text-[#0F172A]">
                      ₹{Number(p.selling_price || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                    <span className={`block text-[10.5px] ${!service && Number(p.current_stock) <= 0 ? 'text-[#DC2626]' : 'text-[#15803D]'}`}>
                      {service ? 'Service' : `Stock ${p.current_stock} ${p.unit}`}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
