export type BuiltInUserRole =
  | 'owner'
  | 'administrator'
  | 'client_manager'
  | 'project_manager'
  | 'project_coordinator'
  | 'supervisor'
  | 'accountant';

export type UserRole = BuiltInUserRole | (string & {});

export type NotePriority = 'urgent' | 'high' | 'medium' | 'low';

export interface User {
  id: number;
  name: string;
  email: string;
  role: UserRole | null;
  is_active: boolean;
  phone?: string | null;
  created_at?: string;
}

export interface AuditActor {
  initials: string;
  name: string;
  email: string;
  action: string;
  timestamp: string;
}

export interface AuditHistoryItem {
  id: number;
  user_id: number;
  user_name: string;
  user_email: string;
  user_role: string;
  user_initials: string;
  action: string;
  table_name: string;
  category_label: string;
  tab_label: string;
  record_id: number;
  subject?: string | null;
  details?: string | null;
  timestamp: string;
}

export interface SignupPayload {
  name: string;
  email: string;
  password: string;
  phone?: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: User;
}

export interface Customer {
  id: number;
  name: string;
  company_name?: string | null;
  phone: string;
  alternate_phone?: string | null;
  email?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  state_code?: string | null;
  pincode?: string | null;
  gst_number?: string | null;
  pan_number?: string | null;
  opening_balance: number;
  credit_limit: number;
  payment_terms_days: number;
  notes?: string | null;
  active: boolean;
  created_at: string;
}

export type Client = Customer;

export interface CustomerLedgerSummaryItem {
  id: number;
  name: string;
  company_name?: string | null;
  phone: string;
  email?: string | null;
  city?: string | null;
  state?: string | null;
  state_code?: string | null;
  gst_number?: string | null;
  opening_balance: number;
  credit_limit: number;
  payment_terms_days: number;
  total_invoiced: number;
  total_credited: number;
  total_received: number;
  outstanding_balance: number;
  overdue_amount: number;
  invoice_count: number;
}

export interface PageParams {
  page: number;
  page_size: number;
}

export interface Paged<T> extends PageParams {
  items: T[];
  total: number;
}

export interface CustomerTotals {
  invoice_count: number;
  total_invoiced: number;
  total_credited: number;
  total_received: number;
  outstanding_balance: number;
  overdue_amount: number;
}

export interface CustomerOverviewItem extends CustomerTotals {
  id: number;
  name: string;
  company_name?: string | null;
  phone?: string | null;
  email?: string | null;
  city?: string | null;
  state?: string | null;
  gst_number?: string | null;
  opening_balance: number;
  credit_limit: number;
  active: boolean;
  archived: boolean;
  last_sale_date?: string | null;
}

export type CustomerBalanceFilter = 'all' | 'due' | 'overdue' | 'clear';
export type CustomerSortKey = 'name' | 'last_sale_date' | 'total_invoiced' | 'total_received' | 'outstanding_balance';

export interface CustomerOverviewParams extends PageParams {
  search?: string;
  balance: CustomerBalanceFilter;
  sort_by: CustomerSortKey;
  sort_dir: 'asc' | 'desc';
}

export interface CustomerOverviewPage extends Paged<CustomerOverviewItem> {
  totals: CustomerTotals & { customer_count: number; opening_balance: number };
  unlinked: CustomerTotals;
}

export type CustomerTransactionFilter = 'all' | 'sales' | 'payments' | 'voided';

export interface CustomerTransactionsParams extends PageParams {
  kind: CustomerTransactionFilter;
  search?: string;
  date_from?: string;
  date_to?: string;
}

export interface CustomerTransaction {
  entry_date: string;
  kind: 'invoice' | 'credit_note' | 'payment' | 'refund' | 'unrecorded_payment';
  source_id: number;
  bill_id: number;
  bill_number: string;
  client_name: string;
  payment_mode?: string | null;
  reference_no?: string | null;
  amount: number;
  debit: number;
  credit: number;
  running_balance: number;
  /** Cancelled invoice or reversed payment: listed, but it moves no money. */
  voided: boolean;
  note?: string | null;
}

export interface CustomerTransactionsPage extends Paged<CustomerTransaction> {
  customer: CustomerOverviewItem;
  total_debit: number;
  total_credit: number;
}

export interface CustomerProductItem {
  product_id?: number | null;
  description: string;
  unit: string;
  quantity: number;
  taxable_amount: number;
  tax_amount: number;
  total_amount: number;
  bill_count: number;
  last_sold: string;
}

export interface CustomerAuditEvent {
  id: number;
  timestamp: string;
  action: string;
  table_name: string;
  details?: string | null;
  user_name: string;
  bill_id?: number | null;
  bill_number?: string | null;
}

export interface CustomerAuditFinding {
  bill_id: number;
  bill_number: string;
  bill_date: string;
  check: 'payments' | 'total' | 'history';
  message: string;
}

export interface CustomerAuditPage extends Paged<CustomerAuditEvent> {
  checked_count: number;
  findings: CustomerAuditFinding[];
}

export interface CustomerStatementEntry {
  entry_date: string;
  entry_type: string;
  reference_no: string;
  description: string;
  debit: number;
  credit: number;
  running_balance: number;
}

export interface CustomerStatementResponse {
  client: Customer;
  opening_balance: number;
  total_invoiced: number;
  total_credited: number;
  total_received: number;
  closing_balance: number;
  entries: CustomerStatementEntry[];
}

export interface Product {
  id: number;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  category?: string | null;
  description?: string | null;
  supplier?: string | null;
  unit: string;
  item_type: 'goods' | 'service' | string;
  purchase_price: number;
  selling_price: number;
  mrp?: number | null;
  tax_rate: number;
  hsn_code?: string | null;
  opening_stock: number;
  current_stock: number;
  reorder_level: number;
  active: boolean;
  default_unit_cost: number;
  has_bundle_conversion?: boolean;
  default_bundle_weight?: number | null;
}

export type MaterialMaster = Product;

export interface StockMovement {
  id: number;
  product_id: number;
  product_name?: string | null;
  product_sku?: string | null;
  unit?: string | null;
  movement_type: string;
  quantity_change: number;
  quantity_before: number;
  quantity_after: number;
  unit_cost?: number | null;
  reference_type?: string | null;
  reference_id?: number | null;
  reference_no?: string | null;
  movement_date: string;
  notes?: string | null;
  created_at: string;
}

export interface StockAdjustmentInput {
  movement_type: 'adjustment_in' | 'adjustment_out' | 'opening' | string;
  quantity: number;
  unit_cost?: number | null;
  movement_date?: string;
  reference_no?: string | null;
  notes?: string | null;
}

export interface InventoryDashboardResponse {
  total_active_products: number;
  total_inactive_products: number;
  goods_count: number;
  services_count: number;
  total_stock_quantity: number;
  inventory_valuation: number;
  low_stock_count: number;
  out_of_stock_count: number;
  low_stock_products: Product[];
  out_of_stock_products: Product[];
  recent_movements: StockMovement[];
}

export interface Supplier {
  id: number;
  name: string;
  company_name?: string | null;
  party_type?: string | null;
  work_field?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  state_code?: string | null;
  pincode?: string | null;
  gst_number?: string | null;
  pan_number?: string | null;
  payment_terms?: string | null;
  credit_days: number;
  opening_balance: number;
  notes?: string | null;
  active: boolean;
}

export type VendorMaster = Supplier;

export interface SupplierLedgerSummaryItem {
  id: number;
  name: string;
  company_name?: string | null;
  phone?: string | null;
  email?: string | null;
  city?: string | null;
  state?: string | null;
  gst_number?: string | null;
  payment_terms?: string | null;
  credit_days: number;
  opening_balance: number;
  total_purchased: number;
  total_paid: number;
  outstanding_payable: number;
  bill_count: number;
  active: boolean;
}

export type SupplyType = 'intra_state' | 'inter_state';
export type BillDocType = 'gst_tax_invoice' | 'non_gst_bill' | 'credit_note';

export interface BillItemInput {
  product_id?: number | null;
  description: string;
  hsn_code?: string | null;
  unit?: string;
  quantity: number;
  rate: number;
  discount_percent?: number;
  discount_amount?: number;
  tax_rate?: number;
  cgst_rate?: number;
  sgst_rate?: number;
  igst_rate?: number;
  cgst_amount?: number;
  sgst_amount?: number;
  igst_amount?: number;
  amount?: number;
}

export interface BillItem extends BillItemInput {
  id: number;
  bill_id: number;
  unit: string;
  discount_percent: number;
  discount_amount: number;
  tax_rate: number;
  cgst_rate: number;
  sgst_rate: number;
  igst_rate: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  amount: number;
}

/** Ship To, reverse charge and transport details printed on the invoice. */
export interface BillDispatchDetails {
  shipping_name?: string | null;
  shipping_address?: string | null;
  shipping_city?: string | null;
  shipping_pincode?: string | null;
  shipping_state?: string | null;
  shipping_gstin?: string | null;
  reverse_charge?: boolean;
  transport_name?: string | null;
  vehicle_number?: string | null;
  eway_bill_no?: string | null;
  billing_state?: string | null;
  billing_phone?: string | null;
  shipping_phone?: string | null;
  po_date?: string | null;
  irn?: string | null;
  ack_no?: string | null;
  ack_date?: string | null;
  /** Signed QR payload returned by the e-invoice portal (IRP). */
  einvoice_qr?: string | null;
}

export interface BillInput extends BillDispatchDetails {
  bill_number?: string | null;
  doc_type?: BillDocType;
  is_gst: boolean;
  client_id?: number | null;
  bill_date: string;
  due_date?: string | null;
  client_name: string;
  company_name?: string | null;
  party_gstin?: string | null;
  place_of_supply?: string | null;
  supply_type?: SupplyType;
  billing_address?: string | null;
  billing_city?: string | null;
  billing_pincode?: string | null;
  seal_type?: string | null;
  invoice_discount_amount?: number;
  discount_amount?: number;
  round_off?: number;
  auto_round?: boolean;
  payment_mode?: string | null;
  reference_no?: string | null;
  terms_and_conditions?: string | null;
  notes?: string | null;
  signature_image?: string | null;
  initial_paid_amount?: number;
  /** Set when this invoice is made from a quotation; the quotation is then marked converted. */
  source_quotation_id?: number | null;
  /** Set when this invoice bills a delivery challan; the challan is then marked invoiced. */
  source_challan_id?: number | null;
  /** Edits only: the copy being changed, so a newer one is never overwritten. */
  revision?: string | null;
  items: BillItemInput[];
}

export type QuotationStatus = 'open' | 'converted' | 'cancelled';

/** A saved quotation. `payload` reloads into the billing screen; `document` is the printable, invoice-shaped copy. */
export interface Quotation {
  id: number;
  quotation_number: string;
  quotation_date: string;
  valid_until?: string | null;
  client_id?: number | null;
  client_name: string;
  company_name?: string | null;
  is_gst: boolean;
  total_amount: number;
  status: QuotationStatus;
  converted_bill_id?: number | null;
  payload: BillInput;
  document: Bill;
  created_at: string;
}

export type ChallanReason = 'job_work' | 'supply_on_approval' | 'sale' | 'sales_return' | 'repair_service' | 'others';
/** `with_invoice`: made from an invoice, so its goods are already billed. */
export type ChallanStatus = 'open' | 'invoiced' | 'with_invoice' | 'cancelled';

export interface ChallanItemInput {
  product_id?: number | null;
  description: string;
  hsn_code: string;
  unit: string;
  quantity: number;
  rate: number;
  tax_rate: number;
  remarks: string;
}

export interface ChallanInput {
  /** Leave out to get the next free number. */
  challan_number?: string | null;
  challan_date: string;
  order_ref_no?: string | null;
  order_date?: string | null;
  client_id?: number | null;
  consignee_name: string;
  consignee_address?: string | null;
  consignee_city?: string | null;
  consignee_pincode?: string | null;
  consignee_state?: string | null;
  consignee_gstin?: string | null;
  consignee_phone?: string | null;
  /** Challans saved before buyers were added have no value here: the buyer is the consignee. */
  buyer_same?: boolean;
  buyer_client_id?: number | null;
  buyer_name?: string | null;
  buyer_address?: string | null;
  buyer_city?: string | null;
  buyer_pincode?: string | null;
  buyer_state?: string | null;
  buyer_gstin?: string | null;
  buyer_phone?: string | null;
  /** Who hands the goods over and signs. */
  staff_name?: string | null;
  staff_phone?: string | null;
  reason: ChallanReason;
  reason_other?: string | null;
  transport_mode?: string | null;
  vehicle_number?: string | null;
  transporter_name?: string | null;
  lr_number?: string | null;
  eway_bill_no?: string | null;
  /** Local date and time, e.g. 2026-12-22T14:30. */
  removal_at?: string | null;
  charge_gst: boolean;
  supply_type: SupplyType;
  remarks?: string | null;
  items: ChallanItemInput[];
}

/** An invoice turned into a challan entry, not saved yet. */
export interface ChallanDraft {
  bill_id: number;
  bill_number: string;
  draft: ChallanInput;
  existing_challans: string[];
  services_left_out: string[];
}

/** The saved challan with the amounts calculated by the server. */
export interface ChallanDocumentData extends ChallanInput {
  challan_number: string;
  items: Array<ChallanItemInput & { amount: number }>;
  taxable_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  total_amount: number;
}

export interface ChallanListItem {
  id: number;
  challan_number: string;
  challan_date: string;
  order_ref_no?: string | null;
  consignee_name: string;
  reason: ChallanReason;
  total_amount: number;
  status: ChallanStatus;
  /** False on an open challan saved before challans reduced stock. */
  stock_posted: boolean;
  converted_bill_id?: number | null;
  converted_bill_number?: string | null;
}

export interface Challan extends ChallanListItem {
  document: ChallanDocumentData;
  created_at: string;
}

export interface PagedChallansResponse {
  items: ChallanListItem[];
  total: number;
  page: number;
  page_size: number;
  open_count: number;
  open_value: number;
}

export interface Bill extends BillDispatchDetails {
  id: number;
  bill_number: string;
  doc_type: BillDocType | string;
  is_gst: boolean;
  client_id?: number | null;
  bill_date: string;
  due_date?: string | null;
  client_name: string;
  company_name?: string | null;
  party_gstin?: string | null;
  place_of_supply?: string | null;
  supply_type: SupplyType | string;
  billing_address?: string | null;
  billing_city?: string | null;
  billing_pincode?: string | null;
  subtotal: number;
  item_discount_total: number;
  invoice_discount_amount: number;
  discount_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  tax_amount: number;
  round_off: number;
  total_amount: number;
  paid_amount: number;
  balance_amount: number;
  status: 'unpaid' | 'partial' | 'paid' | 'cancelled' | string;
  payment_mode?: string | null;
  reference_no?: string | null;
  terms_and_conditions?: string | null;
  notes?: string | null;
  signature_image?: string | null;
  stock_posted: boolean;
  cancelled_at?: string | null;
  cancel_reason?: string | null;
  created_at: string;
  /** Sent only when one invoice is opened or saved. `revision` changes with every edit. */
  revision?: string | null;
  linked_challans?: string[];
  items: BillItem[];
}

export interface PagedBillsResponse {
  items: Bill[];
  total: number;
  page: number;
  page_size: number;
}

export interface BillRecordPaymentInput {
  payment_date: string;
  amount: number;
  payment_mode?: string | null;
  reference_no?: string | null;
  notes?: string | null;
}

export interface BillPayment {
  id: number;
  bill_id: number;
  bill_number?: string | null;
  client_id?: number | null;
  party_name?: string | null;
  payment_date: string;
  amount: number;
  payment_mode?: string | null;
  reference_no?: string | null;
  notes?: string | null;
  created_at: string;
}

export interface PurchaseBillItemInput {
  product_id?: number | null;
  description: string;
  hsn_code?: string | null;
  unit?: string;
  quantity: number;
  purchase_price: number;
  discount_percent?: number;
  discount_amount?: number;
  tax_rate?: number;
}

export interface PurchaseBillItem extends PurchaseBillItemInput {
  id: number;
  purchase_bill_id: number;
  cgst_rate: number;
  sgst_rate: number;
  igst_rate: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  amount: number;
}

export interface PurchaseBillInput {
  bill_number?: string | null;
  supplier_invoice_no: string;
  supplier_id: number;
  purchase_date: string;
  due_date?: string | null;
  supply_type?: SupplyType;
  is_gst: boolean;
  discount_amount?: number;
  round_off?: number;
  auto_round?: boolean;
  notes?: string | null;
  items: PurchaseBillItemInput[];
}

export interface PurchaseBill {
  id: number;
  bill_number: string;
  supplier_invoice_no: string;
  supplier_id?: number | null;
  supplier_name: string;
  supplier_gstin?: string | null;
  place_of_supply?: string | null;
  supply_type: SupplyType | string;
  is_gst: boolean;
  purchase_date: string;
  due_date?: string | null;
  subtotal: number;
  item_discount_total: number;
  discount_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  tax_amount: number;
  round_off: number;
  total_amount: number;
  paid_amount: number;
  balance_amount: number;
  status: 'unpaid' | 'partial' | 'paid' | 'cancelled' | string;
  stock_posted: boolean;
  notes?: string | null;
  cancelled_at?: string | null;
  cancel_reason?: string | null;
  created_at: string;
  items: PurchaseBillItem[];
}

export interface PurchasePayment {
  id: number;
  purchase_bill_id: number;
  bill_number?: string | null;
  supplier_id?: number | null;
  supplier_name?: string | null;
  payment_date: string;
  amount: number;
  payment_mode?: string | null;
  reference_no?: string | null;
  notes?: string | null;
  created_at: string;
}

export interface BusinessExpense {
  id: number;
  item_name: string;
  category: string;
  amount: number;
  gst_amount: number;
  is_gst_eligible: boolean;
  vendor_name?: string | null;
  payment_mode?: string | null;
  reference_no?: string | null;
  description?: string | null;
  date: string;
  created_at: string;
}

export interface BusinessExpenseInput {
  item_name: string;
  category: string;
  amount: number;
  gst_amount?: number;
  is_gst_eligible?: boolean;
  vendor_name?: string | null;
  payment_mode?: string | null;
  reference_no?: string | null;
  description?: string | null;
  date: string;
}

export type OfficeExpense = BusinessExpense;

export interface ExpenseSummaryRow {
  label: string;
  count: number;
  amount: number;
  gst_itc: number;
  /** Amount less GST claimed as input credit: what Profit & Loss counts. */
  net: number;
}

export interface ExpenseSummary {
  total: ExpenseSummaryRow;
  by_category: ExpenseSummaryRow[];
  by_payment_mode: ExpenseSummaryRow[];
  by_month: ExpenseSummaryRow[];
}

export interface ExpenseFilters {
  category?: string;
  date_from?: string;
  date_to?: string;
  search?: string;
  payment_mode?: string;
  gst_only?: boolean;
}

export interface MonthlyTrendPoint {
  month: string;
  sales: number;
  purchases: number;
  expenses: number;
  collections: number;
}

export interface FinanceDashboardResponse {
  total_sales: number;
  total_purchases: number;
  amount_received: number;
  outstanding_receivables: number;
  outstanding_payables: number;
  total_expenses: number;
  cogs: number;
  cogs_complete: boolean;
  uncosted_line_items_count: number;
  gross_profit: number;
  net_profit: number;
  sales_count: number;
  purchases_count: number;
  monthly_trends: MonthlyTrendPoint[];
}

export interface ExpenseCategoryRow {
  category: string;
  amount: number;
  gst_itc: number;
  count: number;
}

export interface ProfitLossResponse {
  date_from: string;
  date_to: string;
  gross_sales_revenue: number;
  sales_returns: number;
  net_revenue: number;
  cogs: number;
  cogs_complete: boolean;
  uncosted_line_items_count: number;
  gross_profit: number;
  gross_margin_pct: number;
  operating_expenses: number;
  net_profit: number;
  net_margin_pct: number;
  expense_breakdown: ExpenseCategoryRow[];
  monthly_trends: MonthlyTrendPoint[];
}

export interface GSTHSNRow {
  hsn_code: string;
  description: string;
  quantity: number;
  taxable_value: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  total_tax: number;
}

export interface GSTInvoiceRow {
  id: number;
  bill_number: string;
  bill_date: string;
  customer_name: string;
  party_gstin?: string | null;
  supply_type: string;
  is_gst: boolean;
  taxable_value: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  total_amount: number;
}

export interface GSTFilingResponse {
  summary_disclaimer: string;
  date_from: string;
  date_to: string;
  gst_sales_taxable: number;
  non_gst_sales_total: number;
  credit_note_taxable: number;
  credit_note_tax: number;
  outward_cgst: number;
  outward_sgst: number;
  outward_igst: number;
  outward_total_tax: number;
  inward_taxable: number;
  inward_cgst: number;
  inward_sgst: number;
  inward_igst: number;
  expense_itc: number;
  inward_total_itc: number;
  net_gst_payable: number;
  hsn_summary: GSTHSNRow[];
  invoices: GSTInvoiceRow[];
}

export interface ProductPerformanceItem {
  product_id?: number | null;
  name: string;
  quantity_sold: number;
  revenue: number;
  estimated_cost: number;
}

export interface CustomerPerformanceItem {
  client_id?: number | null;
  customer_name: string;
  invoice_count: number;
  total_sales: number;
  total_paid: number;
  outstanding: number;
}

export interface FinanceAnalyticsResponse {
  monthly_trends: MonthlyTrendPoint[];
  top_products: ProductPerformanceItem[];
  top_customers: CustomerPerformanceItem[];
  inventory_value_by_category: Array<{ category: string; value: number }>;
}

export interface OrganizationSettings {
  company_name: string;
  trade_name?: string | null;
  gstin?: string | null;
  pan?: string | null;
  state: string;
  state_code: string;
  address_line1: string;
  address_line2?: string | null;
  city: string;
  pincode: string;
  phone: string;
  email: string;
  website?: string | null;
  bank_name?: string | null;
  bank_account_no?: string | null;
  bank_ifsc?: string | null;
  bank_branch?: string | null;
  bank2_name?: string | null;
  bank2_account_no?: string | null;
  bank2_ifsc?: string | null;
  bank2_branch?: string | null;
  bank2_account_type?: string | null;
  upi_id?: string | null;
  default_terms: string;
  signature_image?: string | null;
  logo_image?: string | null;
  /** Picture printed at the right of the invoice header. */
  tagline?: string | null;
  /** CIN or Udyam registration number printed in the invoice header. */
  registration_no?: string | null;
  bank_account_type?: string | null;
  signatory_name?: string | null;
  signatory_designation?: string | null;
  /** Branch cities printed in the letterhead footer. */
  branches?: string | null;
  certifications?: string | null;
}

/** A letter written on the company letter pad. */
export interface LetterInput {
  letter_number?: string | null;
  letter_date: string;
  client_id?: number | null;
  recipient_name?: string | null;
  recipient_designation?: string | null;
  recipient_company?: string | null;
  recipient_address?: string | null;
  subject?: string | null;
  salutation?: string | null;
  body: string;
  closing?: string | null;
  signatory_name?: string | null;
  signatory_designation?: string | null;
  enclosures?: string | null;
  cc?: string | null;
}

export interface Letter extends LetterInput {
  id: number;
  letter_number: string;
  created_at: string;
  updated_at?: string | null;
}

export interface GeneralSettings {
  invoice_prefix: string;
  non_gst_prefix: string;
  credit_note_prefix: string;
  purchase_prefix: string;
  quotation_prefix?: string;
  challan_prefix?: string;
  letter_prefix?: string;
  default_bill_type: 'gst_tax_invoice' | 'non_gst_bill';
  default_tax_rate: number;
  default_supply_type: SupplyType;
  auto_round_off: boolean;
  allow_negative_stock: boolean;
  financial_year_start_month: number;
  currency_symbol: string;
}

export interface NoteAttachment {
  id: string;
  name: string;
  type: string;
  size: number;
  dataUrl: string;
  storageBucket?: string | null;
  storagePath?: string | null;
}

export interface StickyNoteItem {
  id: string;
  order: number;
  x: number;
  y: number;
  topic: string;
  importantInfo: string;
  reminderWhen: string;
  details: string;
  createdAt: string;
  updatedAt: string;
  reminderLabel: string;
  color: string;
  priority: NotePriority;
  attachments: NoteAttachment[];
  archivedAt?: string | null;
}

export interface StoredNotes {
  active: StickyNoteItem[];
  archived: StickyNoteItem[];
}

export interface AIChatAction {
  label: string;
  url: string;
  type: 'navigate' | 'external' | 'copy';
  variant?: 'primary' | 'secondary' | 'outline';
  description?: string | null;
}

export interface AIChatGuideStep {
  title: string;
  detail: string;
}

export interface AIChatGuide {
  target_key: string;
  label: string;
  url: string;
  menu_path?: string | null;
  highlight_selector?: string | null;
  auto_navigate?: boolean;
  steps?: AIChatGuideStep[];
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface AIChatClarification {
  question: string;
  field?: string | null;
  options: string[];
  allow_free_text?: boolean;
}

export interface AIChatResponse {
  type: 'table' | 'chart' | 'card' | 'text' | 'summary' | 'clarification';
  title: string;
  summary?: string | null;
  columns?: string[] | null;
  rows?: Array<Array<string | number | boolean | null>> | null;
  cards?: Array<{ label: string; value: string | number; subtitle?: string; detail?: string }> | null;
  chart_type?: 'bar' | 'line' | 'pie' | null;
  x_key?: string | null;
  y_keys?: string[] | null;
  data?: Array<Record<string, string | number | boolean | null>> | null;
  text?: string | null;
  intent?: string | null;
  filters?: Record<string, unknown>;
  actions?: AIChatAction[] | null;
  guide?: AIChatGuide | null;
  sample_prompts?: string[] | null;
  clarification?: AIChatClarification | null;
  sql?: string | null;
}

export interface AISamplePromptsResponse {
  sample_prompts: string[];
}

export interface AIChatHealthCheckItem {
  name: string;
  ok: boolean;
  detail: string;
}

export interface AIChatHealthResponse {
  ok: boolean;
  groq_configured: boolean;
  model: string;
  checks: AIChatHealthCheckItem[];
}
