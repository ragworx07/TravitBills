import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Download, FilePlus2, FolderOpen, NotebookPen, Printer, Save, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { btnOutline, btnPrimary, Card, Field, inputCls } from '../components/billing/ui';
import {
  downloadLetterheadPdf,
  LETTER_PAGE_WIDTH,
  LetterheadDocument,
  letterDate,
  printLetterhead,
  type LetterheadOptions,
} from '../components/LetterheadDocument';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { api } from '../services/api';
import type { Customer, Letter, LetterInput } from '../types/api';
import { hasPermission } from '../utils/access';
import { getApiErrorMessage } from '../utils/errors';
import { localDateKey } from '../utils/format';

const OPTIONS_KEY = 'travitbills.letterPadOptions';
const SALUTATIONS = ['Dear Sir/Madam,', 'Dear Sir,', 'Dear Madam,', 'Dear Customer,', 'Respected Sir/Madam,'];
const CLOSINGS = ['Yours faithfully,', 'Yours sincerely,', 'Thanking you,', 'Warm regards,', 'With best regards,'];
/** Words in square brackets are template blanks that still need filling in. */
const PLACEHOLDER = /\[[^\]\n]{1,40}\]/;

interface Template {
  id: string;
  label: string;
  subject: string;
  body: string;
  enclosures?: string;
}

const TEMPLATES: Template[] = [
  { id: 'blank', label: 'Blank letter', subject: '', body: '' },
  {
    id: 'quotation',
    label: 'Quotation cover letter',
    subject: 'Quotation for [items / work]',
    body:
      'Thank you for your enquiry dated [date]. We are pleased to enclose our quotation [Quotation No.] for your requirement.\n\n' +
      'The prices, taxes and validity are shown in the enclosed quotation. Please feel free to contact us for any clarification.\n\n' +
      'We look forward to receiving your order.',
    enclosures: 'Quotation [Quotation No.]',
  },
  {
    id: 'reminder',
    label: 'Payment reminder',
    subject: 'Reminder: payment due against Invoice [Invoice No.]',
    body:
      'This is a gentle reminder that a payment of ₹[amount] against our Invoice [Invoice No.] dated [date] is due.\n\n' +
      'We request you to kindly arrange the payment at the earliest. If you have already made the payment, please share the details and ignore this reminder.\n\n' +
      'Thank you for your continued business.',
  },
  {
    id: 'order',
    label: 'Order confirmation',
    subject: 'Confirmation of your order [PO No.]',
    body:
      'We acknowledge with thanks the receipt of your purchase order [PO No.] dated [date].\n\n' +
      'We confirm that the order has been accepted and will be processed as per the agreed terms. We will keep you informed about the dispatch details.\n\n' +
      'Thank you for choosing us.',
  },
  {
    id: 'price',
    label: 'Price revision notice',
    subject: 'Revision of prices',
    body:
      'We wish to inform you that the prices of [products] will be revised with effect from [date].\n\n' +
      'The revised price list is enclosed for your reference. Orders confirmed before this date will be supplied at the existing prices.\n\n' +
      'We value your support and look forward to serving you.',
    enclosures: 'Revised price list',
  },
  {
    id: 'thanks',
    label: 'Thank you letter',
    subject: 'Thank you for your business',
    body:
      'We sincerely thank you for your valued order and the trust you have placed in us.\n\n' +
      'It has been a pleasure serving you, and we look forward to a long and mutually beneficial relationship.\n\n' +
      'Please do not hesitate to contact us for any of your future requirements.',
  },
];

type Draft = Required<{ [K in keyof LetterInput]: NonNullable<LetterInput[K]> }>;

function emptyDraft(signatoryName = '', signatoryDesignation = ''): Draft {
  return {
    letter_number: '',
    letter_date: localDateKey(),
    client_id: 0,
    recipient_name: '',
    recipient_designation: '',
    recipient_company: '',
    recipient_address: '',
    subject: '',
    salutation: 'Dear Sir/Madam,',
    body: '',
    closing: 'Yours faithfully,',
    signatory_name: signatoryName,
    signatory_designation: signatoryDesignation,
    enclosures: '',
    cc: '',
  };
}

function draftFrom(letter: Letter): Draft {
  const base = emptyDraft();
  (Object.keys(base) as (keyof Draft)[]).forEach((k) => {
    const v = letter[k];
    if (v !== null && v !== undefined) (base as Record<string, unknown>)[k] = v;
  });
  return base;
}

function toPayload(d: Draft): LetterInput {
  return { ...d, client_id: d.client_id || null, letter_number: d.letter_number.trim() || null };
}

function customerAddress(c: Customer) {
  return [c.address_line1, c.address_line2, [c.city, [c.state, c.pincode].filter(Boolean).join(' – ')].filter(Boolean).join(', ')]
    .filter((x) => x && String(x).trim())
    .join('\n');
}

function readOptions(): Required<LetterheadOptions> {
  try {
    return { monochrome: false, watermark: true, signature: true, ...JSON.parse(window.localStorage.getItem(OPTIONS_KEY) || '{}') };
  } catch {
    return { monochrome: false, watermark: true, signature: true };
  }
}

export function LetterPadPage() {
  const { user } = useAuth();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const canWrite = hasPermission(user?.role, 'bill_create') || hasPermission(user?.role, 'tab_billing');
  const canPrint = hasPermission(user?.role, 'bill_print') || canWrite;

  const { data: organization } = useQuery({ queryKey: ['org-settings'], queryFn: api.getOrganizationSettings });
  const { data: customers = [] } = useQuery({
    queryKey: ['customers-active'],
    queryFn: () => api.getCustomers({ active_only: true }),
  });

  const [draft, setDraft] = useState<Draft>(() => emptyDraft());
  const [editingId, setEditingId] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [blank, setBlank] = useState(false);
  const [options, setOptions] = useState(readOptions);
  const [search, setSearch] = useState('');
  const [pendingPrint, setPendingPrint] = useState(false);
  const debouncedSearch = useDebouncedValue(search, 300);

  const pagesRef = useRef<HTMLDivElement>(null);
  const previewBoxRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(0.6);

  const { data: letters = [], isLoading } = useQuery({
    queryKey: ['letters', debouncedSearch],
    queryFn: () => api.getLetters({ search: debouncedSearch.trim() || undefined }),
  });

  /* Signatory defaults come from Organisation Details. */
  const orgSignatory = organization?.signatory_name || '';
  const orgDesignation = organization?.signatory_designation || '';
  useEffect(() => {
    if (!orgSignatory && !orgDesignation) return;
    setDraft((d) =>
      d.signatory_name || d.signatory_designation ? d : { ...d, signatory_name: orgSignatory, signatory_designation: orgDesignation },
    );
  }, [orgSignatory, orgDesignation]);

  const refreshNumber = useCallback(() => {
    api
      .getNextLetterNumber()
      .then((r) => setDraft((d) => (d.letter_number ? d : { ...d, letter_number: r.letter_number })))
      .catch(() => {});
  }, []);
  useEffect(refreshNumber, [refreshNumber]);

  useEffect(() => {
    window.localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
  }, [options]);

  /* Scale the A4 preview to the width available. */
  useEffect(() => {
    const box = previewBoxRef.current;
    if (!box) return undefined;
    const fit = () => setZoom(Math.min(1, Math.max(0.3, (box.clientWidth - 24) / LETTER_PAGE_WIDTH)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  const update = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setDirty(true);
    setBlank(false);
  };

  const confirmDiscard = () => !dirty || window.confirm('Discard the changes to the letter you are writing?');

  function newLetter() {
    if (!confirmDiscard()) return;
    setDraft(emptyDraft(orgSignatory, orgDesignation));
    setEditingId(null);
    setDirty(false);
    setBlank(false);
    refreshNumber();
  }

  function openLetter(letter: Letter, copy = false) {
    if (!confirmDiscard()) return false;
    const d = draftFrom(letter);
    if (copy) {
      d.letter_number = '';
      d.letter_date = localDateKey();
    }
    setDraft(d);
    setEditingId(copy ? null : letter.id);
    setDirty(copy);
    setBlank(false);
    if (copy) refreshNumber();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return true;
  }

  function applyTemplate(id: string) {
    const t = TEMPLATES.find((x) => x.id === id);
    if (!t) return;
    if ((draft.body.trim() || draft.subject.trim()) && !window.confirm(`Replace the subject and text with the "${t.label}" template?`)) return;
    setDraft((d) => ({ ...d, subject: t.subject, body: t.body, enclosures: t.enclosures ?? d.enclosures }));
    setDirty(true);
    setBlank(false);
  }

  function fillCustomer(id: number) {
    const c = customers.find((x) => x.id === id);
    if (!c) {
      update('client_id', 0);
      return;
    }
    setDraft((d) => ({
      ...d,
      client_id: c.id,
      recipient_name: c.company_name ? c.name : '',
      recipient_company: c.company_name || c.name,
      recipient_address: customerAddress(c),
    }));
    setDirty(true);
    setBlank(false);
  }

  const hasBlanks = PLACEHOLDER.test(`${draft.subject}\n${draft.body}\n${draft.enclosures}`);
  const checkBlanks = () =>
    !hasBlanks || window.confirm('The letter still has blanks in [square brackets]. Continue anyway?');

  const save = useMutation({
    mutationFn: (_vars: { andPrint: boolean }) =>
      editingId ? api.updateLetter(editingId, toPayload(draft)) : api.createLetter(toPayload(draft)),
    onSuccess: (saved, { andPrint }) => {
      notify.success(`${editingId ? 'Updated' : 'Saved'} letter ${saved.letter_number}.`);
      setDraft(draftFrom(saved));
      setEditingId(saved.id);
      setDirty(false);
      void queryClient.invalidateQueries({ queryKey: ['letters'] });
      if (andPrint) setPendingPrint(true);
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not save the letter')),
  });

  const remove = useMutation({
    mutationFn: (letter: Letter) => api.deleteLetter(letter.id),
    onSuccess: (_r, letter) => {
      notify.success(`Deleted letter ${letter.letter_number}.`);
      if (editingId === letter.id) {
        setDraft(emptyDraft(orgSignatory, orgDesignation));
        setEditingId(null);
        setDirty(false);
        refreshNumber();
      }
      void queryClient.invalidateQueries({ queryKey: ['letters'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not delete the letter')),
  });

  function doSave(andPrint: boolean) {
    if (!canWrite || save.isPending) return;
    if (!draft.subject.trim() && !draft.body.trim()) {
      notify.warning('Write a subject or the letter text first.');
      return;
    }
    if (!checkBlanks()) return;
    save.mutate({ andPrint });
  }

  const title = blank ? 'Letterhead' : draft.letter_number || 'Letter';
  const print = () => {
    if (!blank && !checkBlanks()) return;
    if (pagesRef.current) printLetterhead(pagesRef.current, title);
  };
  const downloadPdf = () => {
    if (!blank && !checkBlanks()) return;
    if (pagesRef.current) {
      downloadLetterheadPdf(pagesRef.current, `${title.replace(/[\\/:*?"<>|]+/g, '-')}.pdf`).catch((err) =>
        notify.error(getApiErrorMessage(err, 'Could not create the PDF')),
      );
    }
  };

  useEffect(() => {
    if (!pendingPrint) return undefined;
    // Give the preview a moment to re-paginate before printing.
    const t = window.setTimeout(() => {
      setPendingPrint(false);
      if (pagesRef.current) printLetterhead(pagesRef.current, title);
      // The page is copied for printing straight away, so the letter can come back into view.
      setBlank(false);
    }, 300);
    return () => window.clearTimeout(t);
  }, [pendingPrint, title]);

  function printBlank() {
    setBlank(true);
    setPendingPrint(true);
  }

  /* Ctrl+S saves. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        doSave(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const previewLetter = useMemo(() => (blank ? null : toPayload(draft)), [blank, draft]);
  const words = draft.body.trim() ? draft.body.trim().split(/\s+/).length : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11.5px] text-[#64748B]">Transactions · Correspondence</p>
          <h1 className="mt-1 flex items-center gap-2 text-[21px] font-bold tracking-tight text-[#0F172A]">
            <NotebookPen className="h-5 w-5 text-[#1E3A8A]" /> Letter Pad
            {editingId && (
              <span className="rounded-[3px] border border-[#C7D2FE] bg-[#EEF2FF] px-1.5 py-0.5 text-[10px] font-bold tracking-[0.08em] text-[#3730A3]">
                EDITING {draft.letter_number}
              </span>
            )}
            {dirty && <span className="text-[11px] font-medium text-[#8A6100]">Unsaved changes</span>}
          </h1>
          <p className="mt-0.5 text-[12px] text-[#64748B]">
            Write letters on your company letterhead. Details come from Organisation Details. Letters have no effect on accounts or stock.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canPrint && (
            <button type="button" className={btnOutline} onClick={printBlank} title="Print an empty letterhead sheet">
              <Printer className="h-4 w-4" /> Print blank letterhead
            </button>
          )}
          {canWrite && (
            <button type="button" className={btnPrimary} onClick={newLetter}>
              <FilePlus2 className="h-4 w-4" /> New letter
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <Card
          title="Write letter"
          aside={
            <select
              aria-label="Start from a template"
              className={`${inputCls} h-8 w-48`}
              value=""
              onChange={(e) => applyTemplate(e.target.value)}
              disabled={!canWrite}
            >
              <option value="">Start from a template…</option>
              {TEMPLATES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          }
        >
          <fieldset disabled={!canWrite} className="grid grid-cols-1 gap-x-4 gap-y-3 p-4 sm:grid-cols-2">
            <Field label="Reference no." htmlFor="lp-ref">
              <input id="lp-ref" className={inputCls} value={draft.letter_number} onChange={(e) => update('letter_number', e.target.value)} />
            </Field>
            <Field label="Date" htmlFor="lp-date" required>
              <input id="lp-date" type="date" className={inputCls} value={draft.letter_date} onChange={(e) => update('letter_date', e.target.value)} />
            </Field>

            <Field label="Fill recipient from customer" htmlFor="lp-customer" className="sm:col-span-2">
              <select
                id="lp-customer"
                className={inputCls}
                value={draft.client_id || ''}
                onChange={(e) => fillCustomer(Number(e.target.value))}
              >
                <option value="">Not a saved customer</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.company_name ? `${c.company_name} (${c.name})` : c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Recipient name" htmlFor="lp-to">
              <input id="lp-to" className={inputCls} maxLength={150} value={draft.recipient_name} onChange={(e) => update('recipient_name', e.target.value)} />
            </Field>
            <Field label="Designation" htmlFor="lp-to-desig">
              <input
                id="lp-to-desig"
                className={inputCls}
                maxLength={100}
                placeholder="e.g. Purchase Manager"
                value={draft.recipient_designation}
                onChange={(e) => update('recipient_designation', e.target.value)}
              />
            </Field>
            <Field label="Company" htmlFor="lp-to-company">
              <input
                id="lp-to-company"
                className={inputCls}
                maxLength={150}
                value={draft.recipient_company}
                onChange={(e) => update('recipient_company', e.target.value)}
              />
            </Field>
            <Field label="Address" htmlFor="lp-to-address">
              <textarea
                id="lp-to-address"
                rows={2}
                maxLength={1000}
                className={`${inputCls} h-auto py-1.5`}
                value={draft.recipient_address}
                onChange={(e) => update('recipient_address', e.target.value)}
              />
            </Field>

            <Field label="Subject" htmlFor="lp-subject" className="sm:col-span-2">
              <input id="lp-subject" className={inputCls} maxLength={250} value={draft.subject} onChange={(e) => update('subject', e.target.value)} />
            </Field>
            <Field label="Salutation" htmlFor="lp-salutation">
              <input
                id="lp-salutation"
                list="lp-salutations"
                className={inputCls}
                maxLength={100}
                value={draft.salutation}
                onChange={(e) => update('salutation', e.target.value)}
              />
              <datalist id="lp-salutations">
                {SALUTATIONS.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </Field>
            <Field label="Closing" htmlFor="lp-closing">
              <input
                id="lp-closing"
                list="lp-closings"
                className={inputCls}
                maxLength={100}
                value={draft.closing}
                onChange={(e) => update('closing', e.target.value)}
              />
              <datalist id="lp-closings">
                {CLOSINGS.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </Field>
            <Field label="Letter text" htmlFor="lp-body" className="sm:col-span-2" hint="leave a blank line between paragraphs">
              <textarea
                id="lp-body"
                rows={12}
                maxLength={50000}
                className={`${inputCls} h-auto py-2 leading-relaxed`}
                value={draft.body}
                onChange={(e) => update('body', e.target.value)}
              />
              <div className="mt-1 flex justify-between text-[11px] text-[#94A3B8]">
                <span className={hasBlanks ? 'font-medium text-[#B45309]' : ''}>
                  {hasBlanks ? 'Fill in the blanks shown in [square brackets].' : 'Long letters continue onto a second page automatically.'}
                </span>
                <span>{words} words</span>
              </div>
            </Field>
            <Field label="Signatory name" htmlFor="lp-sign">
              <input id="lp-sign" className={inputCls} maxLength={100} value={draft.signatory_name} onChange={(e) => update('signatory_name', e.target.value)} />
            </Field>
            <Field label="Signatory designation" htmlFor="lp-sign-desig">
              <input
                id="lp-sign-desig"
                className={inputCls}
                maxLength={100}
                value={draft.signatory_designation}
                onChange={(e) => update('signatory_designation', e.target.value)}
              />
            </Field>
            <Field label="Enclosures" htmlFor="lp-encl">
              <input id="lp-encl" className={inputCls} maxLength={1000} value={draft.enclosures} onChange={(e) => update('enclosures', e.target.value)} />
            </Field>
            <Field label="Copy to (CC)" htmlFor="lp-cc">
              <input id="lp-cc" className={inputCls} maxLength={1000} value={draft.cc} onChange={(e) => update('cc', e.target.value)} />
            </Field>
          </fieldset>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E7EBF1] px-4 py-3">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[#475569]">
              {(
                [
                  ['monochrome', 'Black & white'],
                  ['watermark', 'Watermark'],
                  ['signature', 'Signature image'],
                ] as const
              ).map(([key, text]) => (
                <label key={key} className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-[#1E3A8A]"
                    checked={options[key]}
                    onChange={(e) => setOptions((o) => ({ ...o, [key]: e.target.checked }))}
                  />
                  {text}
                </label>
              ))}
            </div>
            {canWrite && (
              <div className="flex gap-2">
                <button type="button" className={btnOutline} disabled={save.isPending} onClick={() => doSave(false)} title="Ctrl+S">
                  <Save className="h-4 w-4" /> Save
                </button>
                {canPrint && (
                  <button type="button" className={btnPrimary} disabled={save.isPending} onClick={() => doSave(true)}>
                    <Printer className="h-4 w-4" /> {save.isPending ? 'Saving...' : 'Save & Print'}
                  </button>
                )}
              </div>
            )}
          </div>
        </Card>

        <Card
          title={blank ? 'Preview · blank letterhead' : 'Preview'}
          className="xl:sticky xl:top-4 xl:self-start"
          aside={
            canPrint && (
              <div className="flex gap-2">
                <button type="button" className={`${btnOutline} h-8 px-3`} onClick={print}>
                  <Printer className="h-3.5 w-3.5" /> Print
                </button>
                <button type="button" className={`${btnOutline} h-8 px-3`} onClick={downloadPdf}>
                  <Download className="h-3.5 w-3.5" /> PDF
                </button>
              </div>
            )
          }
        >
          <div ref={previewBoxRef} className="max-h-[calc(100vh-170px)] overflow-auto bg-[#EEF1F5] p-3">
            <div style={{ zoom }}>
              <LetterheadDocument ref={pagesRef} letter={previewLetter} organization={organization} {...options} />
            </div>
          </div>
        </Card>
      </div>

      <Card
        title={`Saved letters (${letters.length})`}
        aside={
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
            <input
              aria-label="Search letters"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Ref. no., subject or recipient"
              className={`${inputCls} h-8 w-60 pl-8`}
            />
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#F3F5F9] text-left text-[11.5px] font-semibold text-[#334155]">
                <th className="border-b border-[#E1E6EE] px-4 py-2">Ref. no.</th>
                <th className="border-b border-[#E1E6EE] px-3 py-2">Date</th>
                <th className="border-b border-[#E1E6EE] px-3 py-2">To</th>
                <th className="border-b border-[#E1E6EE] px-3 py-2">Subject</th>
                <th className="border-b border-[#E1E6EE] px-4 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-[#64748B]">
                    Loading letters...
                  </td>
                </tr>
              ) : letters.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-[#64748B]">
                    {debouncedSearch ? 'No letters match your search.' : 'No letters yet. Write one above and press Save.'}
                  </td>
                </tr>
              ) : (
                letters.map((l) => (
                  <tr key={l.id} className={editingId === l.id ? 'bg-[#EEF2FF]' : 'even:bg-[#FAFBFD]'}>
                    <td className="border-b border-[#EEF1F5] px-4 py-2 font-semibold text-[#0F172A]">{l.letter_number}</td>
                    <td className="border-b border-[#EEF1F5] px-3 py-2 whitespace-nowrap">{letterDate(l.letter_date)}</td>
                    <td className="border-b border-[#EEF1F5] px-3 py-2">{l.recipient_company || l.recipient_name || '—'}</td>
                    <td className="max-w-[320px] truncate border-b border-[#EEF1F5] px-3 py-2" title={l.subject || ''}>
                      {l.subject || '—'}
                    </td>
                    <td className="border-b border-[#EEF1F5] px-4 py-1.5">
                      <div className="flex justify-end gap-1.5">
                        <button type="button" className={`${btnOutline} h-8 px-2.5`} onClick={() => openLetter(l)}>
                          <FolderOpen className="h-3.5 w-3.5" /> Open
                        </button>
                        {canPrint && (
                          <button
                            type="button"
                            className={`${btnOutline} h-8 px-2.5`}
                            onClick={() => openLetter(l) && setPendingPrint(true)}
                            title="Open and print"
                          >
                            <Printer className="h-3.5 w-3.5" /> Print
                          </button>
                        )}
                        {canWrite && (
                          <>
                            <button
                              type="button"
                              className={`${btnOutline} h-8 px-2.5`}
                              onClick={() => openLetter(l, true)}
                              title="Start a new letter from this one"
                            >
                              <Copy className="h-3.5 w-3.5" /> Duplicate
                            </button>
                            <button
                              type="button"
                              className="rounded p-1.5 text-[#94A3B8] hover:bg-rose-50 hover:text-[#DC2626]"
                              onClick={() => window.confirm(`Delete letter ${l.letter_number}?`) && remove.mutate(l)}
                              aria-label={`Delete letter ${l.letter_number}`}
                              title="Delete letter"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
