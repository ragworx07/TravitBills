import { printHtmlDocument } from './fileActions';
import { escapeHtml } from './sanitize';

export type PrintTableSection = {
  heading?: string;
  headers: string[];
  rows: Array<Array<unknown>>;
  alignRightCols?: number[];
};

export type PrintReportOptions = {
  title: string;
  subtitle?: string;
  kpis?: Array<{ label: string; value: string | number }>;
  text?: string;
  sections?: PrintTableSection[];
  orientation?: 'portrait' | 'landscape';
};

/**
 * Prints a clean A4 report/register using the app's existing iframe print helper.
 * All dynamic text is HTML-escaped.
 */
export function printReportDocument({
  title,
  subtitle,
  kpis,
  text,
  sections = [],
  orientation = 'landscape',
}: PrintReportOptions) {
  const kpiHtml = kpis?.length
    ? `<div class="kpis">${kpis
        .map(
          (k) =>
            `<div class="kpi"><div class="kpi-label">${escapeHtml(k.label)}</div><div class="kpi-value">${escapeHtml(k.value)}</div></div>`,
        )
        .join('')}</div>`
    : '';

  const textHtml = text ? `<div class="body-text">${escapeHtml(text)}</div>` : '';

  const sectionsHtml = sections
    .map((section) => {
      const right = new Set(section.alignRightCols ?? []);
      const headHtml = section.headers
        .map((h, i) => `<th${right.has(i) ? ' class="num"' : ''}>${escapeHtml(h)}</th>`)
        .join('');
      const bodyHtml = section.rows.length
        ? section.rows
            .map(
              (row) =>
                `<tr>${section.headers
                  .map((_, i) => `<td${right.has(i) ? ' class="num"' : ''}>${escapeHtml(row[i] ?? '-')}</td>`)
                  .join('')}</tr>`,
            )
            .join('')
        : `<tr><td colspan="${Math.max(section.headers.length, 1)}" class="empty">No records.</td></tr>`;

      return `${section.heading ? `<h2>${escapeHtml(section.heading)}</h2>` : ''}<table><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`;
    })
    .join('');

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { font-family: Inter, system-ui, -apple-system, sans-serif; color: #0f172a; margin: 16px; }
    h1 { font-size: 18px; margin: 0 0 4px; color: #0f2147; }
    h2 { font-size: 12px; margin: 14px 0 6px; color: #0f2147; text-transform: uppercase; letter-spacing: 0.04em; }
    .meta { font-size: 11px; color: #64748b; margin-bottom: 12px; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; margin-bottom: 12px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 10px; background: #f8fafc; }
    .kpi-label { font-size: 9px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.04em; }
    .kpi-value { font-size: 14px; font-weight: 800; color: #0f2147; margin-top: 2px; }
    .body-text { white-space: pre-line; font-size: 11.5px; line-height: 1.5; padding: 10px; border: 1px solid #e2e8f0; border-radius: 6px; background: #f8fafc; margin-bottom: 12px; }
    table { width: 100%; border-collapse: collapse; font-size: 10px; margin-bottom: 10px; }
    th { background: #f1f5f9; color: #334155; text-align: left; padding: 6px 7px; border-bottom: 1.5px solid #cbd5e1; text-transform: uppercase; font-size: 9px; letter-spacing: 0.04em; }
    td { padding: 5px 7px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    .num { text-align: right; white-space: nowrap; }
    .empty { text-align: center; color: #64748b; padding: 12px; }
    @page { size: A4 ${orientation}; margin: 10mm; }
  </style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  ${subtitle ? `<div class="meta">${escapeHtml(subtitle)}</div>` : ''}
  ${kpiHtml}
  ${textHtml}
  ${sectionsHtml}
</body>
</html>`;

  return printHtmlDocument(html);
}
