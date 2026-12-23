/*
 * An invoice keeps the mode of transport and the transporter in one field, "Road · Transporter".
 * The server reads it the same way in challan_billing.py.
 */

export const TRANSPORT_MODES = ['Road', 'Rail', 'Air', 'Ship', 'Courier', 'Hand delivery'];

/** Room for both parts in the 120 characters of the field. */
export const MODE_LENGTH = 40;
export const TRANSPORTER_LENGTH = 77;

const isMode = (text: string) => TRANSPORT_MODES.some((mode) => mode.toLowerCase() === text.toLowerCase());

export function splitTransport(value?: string | null): { mode: string; name: string } {
  const text = (value || '').trim();
  const dot = text.indexOf(' ·');
  if (dot >= 0) return { mode: text.slice(0, dot).trim(), name: text.slice(dot + 2).trim() };
  return isMode(text) ? { mode: text, name: '' } : { mode: '', name: text };
}

export function joinTransport(mode: string, name: string): string {
  const [m, n] = [mode.trim(), name.trim()];
  if (!m) return n;
  if (!n && isMode(m)) return m;
  return `${m} · ${n}`.trim();
}
