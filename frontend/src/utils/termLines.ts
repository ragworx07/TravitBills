/**
 * Splits terms into one entry per line for a numbered list. Blank lines are dropped, and so is
 * numbering typed by hand ("1.", "2)", "-", "•"), so a term is never numbered twice.
 */
export function termLines(text?: string | null): string[] {
  return (text || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:\d{1,2}[.)]|[-–•*])\s+/, '').trim())
    .filter(Boolean);
}
