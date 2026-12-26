import { useEffect } from 'react';

type Props = {
  title: string;
  /** What is being deleted, in a line. */
  subject: string;
  note: string;
  warning?: string;
  /** The word on the buttons, such as "Invoice". */
  noun: string;
  pending: boolean;
  onDelete: () => void;
  onClose: () => void;
  /** Why the server refused. Replaces the question, and offers to make it inactive instead when that is possible. */
  refused?: string | null;
  onDeactivate?: () => void;
};

const button = 'rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-50';

export function DeleteDialog({ title, subject, note, warning, noun, pending, onDelete, onClose, refused, onDeactivate }: Props) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-dialog-title"
        aria-describedby="delete-dialog-text"
        className="w-full max-w-md space-y-4 rounded-2xl border border-line bg-white p-5 shadow-2xl"
      >
        <h3 id="delete-dialog-title" className="break-words text-lg font-bold text-rose-700">
          {refused ? `This ${noun.toLowerCase()} cannot be deleted` : title}
        </h3>
        <p className="break-words text-sm text-graphite">{subject}</p>
        <p id="delete-dialog-text" className={refused ? 'text-sm text-graphite' : 'text-xs text-muted'}>
          {refused || note}
        </p>
        {warning && !refused && (
          <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-900">{warning}</p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" autoFocus onClick={onClose} className={`${button} border border-line`}>
            {refused ? 'Close' : `Keep ${noun}`}
          </button>
          {refused ? (
            onDeactivate && (
              <button type="button" disabled={pending} onClick={onDeactivate} className={`${button} bg-clay text-white`}>
                {pending ? 'Saving...' : 'Make inactive'}
              </button>
            )
          ) : (
            <button type="button" disabled={pending} onClick={onDelete} className={`${button} bg-rose-700 text-white`}>
              {pending ? 'Deleting...' : `Delete ${noun}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
