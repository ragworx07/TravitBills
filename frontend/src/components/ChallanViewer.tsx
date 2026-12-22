import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, Printer, X } from 'lucide-react';
import { useRef, useState } from 'react';

import { useNotify } from '../contexts/NotificationContext';
import { api } from '../services/api';
import type { ChallanDocumentData, ChallanStatus } from '../types/api';
import { CHALLAN_STATUS_LABEL } from '../utils/challans';
import { btnOutline, btnPrimary } from './billing/ui';
import { CHALLAN_COPIES, ChallanDocument, type ChallanCopy } from './ChallanDocument';
import { downloadLetterheadPdf, printLetterhead } from './LetterheadDocument';

/** Shows a challan as it prints, with a choice of copies. Leave out `status` for an unsaved preview. */
export function ChallanViewer({
  challan,
  status,
  canPrint,
  onClose,
}: {
  challan: ChallanDocumentData;
  status?: ChallanStatus;
  canPrint: boolean;
  onClose: () => void;
}) {
  const notify = useNotify();
  const pagesRef = useRef<HTMLDivElement>(null);
  const [copies, setCopies] = useState<ChallanCopy[]>(CHALLAN_COPIES.map(([key]) => key));
  const { data: organization } = useQuery({ queryKey: ['org-settings'], queryFn: api.getOrganizationSettings });

  const pdf = useMutation({
    mutationFn: async () => {
      if (pagesRef.current) await downloadLetterheadPdf(pagesRef.current, `${challan.challan_number.replace(/[^\w.-]+/g, '-')}.pdf`);
    },
    onError: () => notify.error('Could not make the PDF. Use Print and choose Save as PDF instead.'),
  });

  // Copies always print in the order original, duplicate, triplicate.
  const toggle = (copy: ChallanCopy) =>
    setCopies((now) => CHALLAN_COPIES.map(([key]) => key).filter((key) => (key === copy) !== now.includes(key)));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label="Delivery challan">
      <div className="flex max-h-[94vh] w-full max-w-4xl flex-col rounded-[6px] border border-[#DDE3EC] bg-white shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7EBF1] px-5 py-3">
          <div>
            <p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#64748B]">
              Delivery challan · {status ? CHALLAN_STATUS_LABEL[status] : 'Preview, not saved yet'}
            </p>
            <h3 className="text-[16px] font-bold text-[#0F172A]">{challan.challan_number || 'New challan'}</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Copies" className="flex gap-3 pr-2 text-[12px] font-medium text-[#334155]">
              {CHALLAN_COPIES.map(([key, label]) => (
                <label key={key} title={label} className="flex items-center gap-1.5">
                  <input type="checkbox" checked={copies.includes(key)} onChange={() => toggle(key)} className="h-3.5 w-3.5 accent-[#0F2147]" />
                  {label.split(' ')[0]}
                </label>
              ))}
            </div>
            {canPrint && status && (
              <>
                <button
                  type="button"
                  className={btnPrimary}
                  disabled={!copies.length}
                  onClick={() => pagesRef.current && printLetterhead(pagesRef.current, challan.challan_number)}
                >
                  <Printer className="h-4 w-4" /> Print
                </button>
                <button type="button" className={btnOutline} disabled={!copies.length || pdf.isPending} onClick={() => pdf.mutate()}>
                  <Download className="h-4 w-4" /> {pdf.isPending ? 'Making PDF...' : 'PDF'}
                </button>
              </>
            )}
            <button type="button" onClick={onClose} className="rounded p-1.5 text-[#64748B] hover:bg-[#F1F5F9]" aria-label="Close">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
        <div className="overflow-auto bg-[#EEF1F5] p-5">
          {copies.length ? (
            <ChallanDocument ref={pagesRef} challan={challan} status={status} organization={organization} copies={copies} />
          ) : (
            <p className="py-10 text-center text-[13px] text-[#64748B]">Tick at least one copy.</p>
          )}
        </div>
      </div>
    </div>
  );
}
