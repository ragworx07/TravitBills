import type { ChallanReason, ChallanStatus, Customer } from '../types/api';

/** In the order they are printed on the challan. */
export const CHALLAN_REASONS: ReadonlyArray<readonly [ChallanReason, string]> = [
  ['job_work', 'Job Work'],
  ['supply_on_approval', 'Supply on Approval'],
  ['sale', 'Sale'],
  ['sales_return', 'Sales Return'],
  ['repair_service', 'Repair / Service'],
  ['others', 'Others'],
];

/** The two with an invoice are only on challans from before challans were separate from invoices. */
export const CHALLAN_STATUS_LABEL: Record<ChallanStatus, string> = {
  open: 'Open',
  invoiced: 'Invoiced',
  with_invoice: 'With invoice',
  cancelled: 'Cancelled',
};

export function challanReasonLabel(reason: ChallanReason) {
  return CHALLAN_REASONS.find(([key]) => key === reason)?.[1] ?? reason;
}

/** Older challans that were billed later are locked. */
export function canEditChallan(status: ChallanStatus) {
  return status === 'open' || status === 'with_invoice';
}

/** A customer's address as it is filled in on a challan. */
export function customerStreet(c: Customer) {
  return [c.address_line1, c.address_line2].filter(Boolean).join(', ').slice(0, 255);
}

/** Everything that shows stock, refreshed after a challan takes goods out or puts them back. */
export const STOCK_QUERIES = ['products-active', 'products-list', 'stock-movements', 'inventory-dashboard'] as const;

/** Quantity per product on a challan. */
export function challanQuantities(items: ReadonlyArray<{ product_id?: number | null; quantity: number }>) {
  const taken: Record<number, number> = {};
  for (const { product_id: id, quantity } of items) if (id) taken[id] = Number(((taken[id] || 0) + Number(quantity)).toFixed(3));
  return taken;
}
