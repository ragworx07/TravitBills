import { useSyncExternalStore } from 'react';

export type InvoiceCopy = 'original' | 'duplicate' | 'triplicate';

/** In printing order, with the wording of Rule 48 of the CGST Rules. */
export const INVOICE_COPIES: ReadonlyArray<readonly [InvoiceCopy, string]> = [
  ['original', 'Original for Recipient'],
  ['duplicate', 'Duplicate for Transporter'],
  ['triplicate', 'Triplicate for Supplier'],
];

const STORAGE_KEY = 'invoice_print_copies';

function inOrder(wanted: (copy: InvoiceCopy) => boolean) {
  return INVOICE_COPIES.map(([key]) => key).filter(wanted);
}

function load(): InvoiceCopy[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    const copies = Array.isArray(saved) ? inOrder((copy) => saved.includes(copy)) : [];
    if (copies.length) return copies;
  } catch {
    /* unreadable: use the default */
  }
  return ['original'];
}

let current = load();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function toggleInvoiceCopy(copy: InvoiceCopy) {
  current = inOrder((key) => (key === copy) !== current.includes(key));
  try {
    if (current.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    /* storage is full or blocked: the choice lasts until the page is closed */
  }
  listeners.forEach((listener) => listener());
}

/**
 * The invoice copies to print. One choice is shared by every screen and open invoice tab and
 * remembered on this computer, because Save & Print prints without asking.
 */
export function useInvoiceCopies() {
  return useSyncExternalStore(subscribe, () => current);
}
