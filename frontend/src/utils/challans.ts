import type { Bill, ChallanDocumentData, ChallanInput, ChallanReason, ChallanStatus, Customer } from '../types/api';

/** In the order they are printed on the challan. */
export const CHALLAN_REASONS: ReadonlyArray<readonly [ChallanReason, string]> = [
  ['job_work', 'Job Work'],
  ['supply_on_approval', 'Supply on Approval'],
  ['sale', 'Sale'],
  ['sales_return', 'Sales Return'],
  ['repair_service', 'Repair / Service'],
  ['others', 'Others'],
];

export const CHALLAN_STATUS_LABEL: Record<ChallanStatus, string> = {
  open: 'Open',
  invoiced: 'Invoiced',
  with_invoice: 'With invoice',
  cancelled: 'Cancelled',
};

export function challanReasonLabel(reason: ChallanReason) {
  return CHALLAN_REASONS.find(([key]) => key === reason)?.[1] ?? reason;
}

/** A challan made from an invoice can still be corrected; one that was billed later is locked. */
export function canEditChallan(status: ChallanStatus) {
  return status === 'open' || status === 'with_invoice';
}

/** Whether a saved bill can be turned into a delivery challan. */
export function canMakeChallan(bill: Pick<Bill, 'doc_type' | 'status'>) {
  return bill.status !== 'cancelled' && bill.doc_type !== 'credit_note' && bill.doc_type !== 'quotation';
}

export const challanFromBillPath = (billId: number) => `/billing/challans/new?bill=${billId}`;

/** Goods coming back to a supplier are not a sale, so they are never invoiced. */
export function canInvoiceChallan(challan: { status: ChallanStatus; reason: ChallanReason }) {
  return challan.status === 'open' && challan.reason !== 'sales_return';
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

export const rupees = (n: number) =>
  Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Adds the amounts to an entry. Mirrors calculation_service.py so the screen matches the saved challan. */
export function calculateChallan(entry: ChallanInput): ChallanDocumentData {
  let taxable = 0;
  let cgst = 0;
  let sgst = 0;
  let igst = 0;
  const items = entry.items.map((item) => {
    const amount = r2(item.quantity * item.rate);
    const rate = entry.charge_gst ? item.tax_rate : 0;
    taxable += amount;
    if (entry.supply_type === 'inter_state') igst += r2((amount * rate) / 100);
    else {
      const half = r2(rate / 2);
      cgst += r2((amount * half) / 100);
      sgst += r2((amount * r2(rate - half)) / 100);
    }
    return { ...item, amount };
  });
  return {
    ...entry,
    challan_number: entry.challan_number || '',
    items,
    taxable_amount: r2(taxable),
    cgst_amount: r2(cgst),
    sgst_amount: r2(sgst),
    igst_amount: r2(igst),
    total_amount: r2(taxable + cgst + sgst + igst),
  };
}
