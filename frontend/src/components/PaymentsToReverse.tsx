import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useNotify } from '../contexts/NotificationContext';
import { api } from '../services/api';
import { getApiErrorMessage } from '../utils/errors';

type Props = {
  kind: 'sale' | 'purchase';
  billId: number;
  canReverse: boolean;
  /** Reports whether the document still has payments that block cancelling it. */
  onBlockedChange: (blocked: boolean) => void;
};

export function PaymentsToReverse({ kind, billId, canReverse, onBlockedChange }: Props) {
  const queryClient = useQueryClient();
  const notify = useNotify();
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const queryKey = ['payments-to-reverse', kind, billId];

  const paymentsQuery = useQuery({
    queryKey,
    queryFn: async () => {
      const rows = kind === 'sale' ? await api.getBillPayments(billId) : await api.getPurchasePayments(billId);
      onBlockedChange(rows.length > 0);
      return rows;
    },
    staleTime: 0,
    gcTime: 0,
  });

  const reverseMutation = useMutation({
    mutationFn: (paymentId: number) =>
      kind === 'sale' ? api.reverseBillPayment(paymentId) : api.reversePurchasePayment(paymentId),
    onSuccess: () => {
      notify.success('Payment reversed.');
      setConfirmId(null);
      for (const key of [queryKey, ['all-bills-paged'], ['purchase-bills-list'], ['suppliers-ledger'], ['finance-dashboard']]) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not reverse the payment')),
  });

  if (paymentsQuery.isLoading) return <p className="text-xs text-muted">Checking payments...</p>;
  if (paymentsQuery.isError) return <p className="text-xs text-rose-700">Could not load the payments. Close this and try again.</p>;

  const payments = paymentsQuery.data ?? [];
  if (payments.length === 0) return null;

  return (
    <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3">
      <p className="text-xs font-semibold text-amber-900">
        Payments are recorded on this document. Reverse them before cancelling, so the money is not lost from your records.
      </p>
      {payments.map((payment) => (
        <div key={payment.id} className="flex items-center justify-between gap-2 text-xs text-graphite">
          <span>
            {payment.payment_date} · ₹{Number(payment.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            {payment.payment_mode ? ` · ${payment.payment_mode}` : ''}
          </span>
          {canReverse && (
            <button
              type="button"
              disabled={reverseMutation.isPending}
              onClick={() => (confirmId === payment.id ? reverseMutation.mutate(payment.id) : setConfirmId(payment.id))}
              className="rounded-lg border border-rose-300 bg-white px-2 py-1 font-bold text-rose-700 disabled:opacity-50"
            >
              {confirmId === payment.id ? 'Confirm reverse' : 'Reverse'}
            </button>
          )}
        </div>
      ))}
      {!canReverse && <p className="text-xs text-amber-900">Ask someone who can record payments to reverse them.</p>}
    </div>
  );
}
