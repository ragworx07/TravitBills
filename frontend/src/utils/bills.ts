import type { Bill } from '../types/api';

export const editBillPath = (billId: number) => `/billing?edit=${billId}`;

/** Why a saved invoice cannot be opened for editing, or null when it can. */
export function editBlockedReason(bill: Pick<Bill, 'status'>) {
  return bill.status === 'cancelled' ? 'A cancelled invoice cannot be edited' : null;
}
