import { useSyncExternalStore } from 'react';

import { INVOICE_FORMATS, type InvoiceFormat } from '../components/invoice/formats';

const STORAGE_KEY = 'invoice_paper_format';

function load(): InvoiceFormat {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return INVOICE_FORMATS.find((format) => format === saved) ?? 'a4';
  } catch {
    return 'a4';
  }
}

let current = load();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setInvoiceFormat(format: InvoiceFormat) {
  current = format;
  try {
    localStorage.setItem(STORAGE_KEY, format);
  } catch {
    /* storage is full or blocked: the choice lasts until the page is closed */
  }
  listeners.forEach((listener) => listener());
}

/** The paper invoices print on. Remembered on this computer, because it depends on the printer there. */
export function useInvoiceFormat() {
  return useSyncExternalStore(subscribe, () => current);
}
