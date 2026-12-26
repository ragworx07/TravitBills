import { http } from './http';
import type {
  AIChatClarification,
  AIChatHealthResponse,
  AIChatResponse,
  AISamplePromptsResponse,
  AuditHistoryItem,
  Bill,
  BillDocType,
  BillInput,
  BillPayment,
  BillRecordPaymentInput,
  BusinessExpense,
  BusinessExpenseInput,
  ExpenseFilters,
  ExpenseSummary,
  Challan,
  ChallanDraft,
  ChallanInput,
  ChatMessage,
  Customer,
  CustomerAuditPage,
  CustomerLedgerSummaryItem,
  CustomerOverviewPage,
  CustomerOverviewParams,
  CustomerProductItem,
  CustomerStatementResponse,
  CustomerTransactionsPage,
  CustomerTransactionsParams,
  FinanceAnalyticsResponse,
  FinanceDashboardResponse,
  GeneralSettings,
  GSTFilingResponse,
  InventoryDashboardResponse,
  NoteAttachment,
  OrganizationSettings,
  PageParams,
  Paged,
  PagedBillsResponse,
  PagedChallansResponse,
  Product,
  ProfitLossResponse,
  PurchaseBill,
  PurchaseBillInput,
  PurchasePayment,
  Quotation,
  Letter,
  LetterInput,
  StockAdjustmentInput,
  StockMovement,
  StoredNotes,
  Supplier,
  SupplierLedgerSummaryItem,
} from '../types/api';

// Temporary, for the one-time reset.
export interface SampleResetPreview {
  already_done: boolean;
  kept_login: string;
  removed_logins: string[];
  company_name: string;
  bills: number;
  customers: number;
  products: number;
}

export const api = {
  // Audit
  getAuditActors: async (records: Array<{ table_name: string; record_id: number | string }>) => {
    if (!Array.isArray(records) || records.length === 0) return {};
    const sanitized = records
      .filter((r) => r && r.table_name && r.record_id != null)
      .map((r) => ({
        table_name: String(r.table_name).trim(),
        record_id: Number(r.record_id),
      }))
      .filter((r) => r.table_name.length > 0 && Number.isInteger(r.record_id) && r.record_id > 0);
    if (sanitized.length === 0) return {};
    const deduped = Array.from(new Map(sanitized.map((r) => [`${r.table_name}:${r.record_id}`, r])).values()).slice(0, 2000);
    return (await http.post<Record<string, import('../types/api').AuditActor>>('/audit/actors', { records: deduped })).data;
  },
  getAuditHistory: async (params?: {
    user_id?: number | null;
    action?: string | null;
    table_name?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    search?: string | null;
  }) => {
    const query = Object.fromEntries(
      Object.entries(params ?? {}).filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== ''),
    );
    return (await http.get<AuditHistoryItem[]>('/audit/history', { params: query })).data;
  },
  logAuditEvent: async (payload: { action: string; table_name: string; record_id?: number; details?: string }) => {
    try {
      await http.post('/audit/event', payload);
    } catch {
      // Never block primary workflows on audit telemetry
    }
  },

  // Customers (backed by /clients)
  getCustomers: async (params?: { search?: string; active_only?: boolean }) =>
    (await http.get<Customer[]>('/clients/', { params })).data,
  getCustomerLedgerSummary: async () =>
    (await http.get<CustomerLedgerSummaryItem[]>('/clients/ledger-summary')).data,
  getCustomerStatement: async (customerId: number) =>
    (await http.get<CustomerStatementResponse>(`/clients/${customerId}/statement`)).data,
  getCustomerOverview: async (params: CustomerOverviewParams) =>
    (await http.get<CustomerOverviewPage>('/clients/overview', { params })).data,
  /** Customer 0 stands for sales saved without a customer record. */
  getCustomerTransactions: async (customerId: number, params: CustomerTransactionsParams) =>
    (await http.get<CustomerTransactionsPage>(`/clients/${customerId}/transactions`, { params })).data,
  getCustomerProducts: async (customerId: number, params: PageParams) =>
    (await http.get<Paged<CustomerProductItem>>(`/clients/${customerId}/products`, { params })).data,
  getCustomerAudit: async (customerId: number, params: PageParams) =>
    (await http.get<CustomerAuditPage>(`/clients/${customerId}/audit`, { params })).data,
  createCustomer: async (payload: Partial<Customer>) =>
    (await http.post<Customer>('/clients/', payload)).data,
  updateCustomer: async (customerId: number, payload: Partial<Customer>) =>
    (await http.put<Customer>(`/clients/${customerId}`, payload)).data,
  deleteCustomer: async (customerId: number) =>
    (await http.delete(`/clients/${customerId}`)).data,

  // Sales Billing & Invoices
  getNextBillNumber: async (docType: BillDocType = 'gst_tax_invoice') =>
    (await http.get<{ bill_number: string }>('/billing/bills/next-number', { params: { doc_type: docType } })).data,
  getBills: async (params?: {
    search?: string;
    doc_type?: string;
    is_gst?: boolean;
    client_id?: number;
    status_filter?: string;
    date_from?: string;
    date_to?: string;
    min_amount?: number;
    max_amount?: number;
    sort_by?: string;
    sort_dir?: 'asc' | 'desc';
    /** False leaves out the item lines, which makes long lists much smaller. */
    include_items?: boolean;
  }) => (await http.get<Bill[]>('/billing/bills', { params })).data,
  getBillsPaged: async (params?: {
    search?: string;
    doc_type?: string;
    is_gst?: boolean;
    client_id?: number;
    status_filter?: string;
    date_from?: string;
    date_to?: string;
    min_amount?: number;
    max_amount?: number;
    sort_by?: string;
    sort_dir?: 'asc' | 'desc';
    page?: number;
    page_size?: number;
  }) => (await http.get<PagedBillsResponse>('/billing/bills/paged', { params })).data,
  getBill: async (billId: number) => (await http.get<Bill>(`/billing/bills/${billId}`)).data,
  createBill: async (payload: BillInput) => (await http.post<Bill>('/billing/bills', payload)).data,
  updateBill: async (billId: number, payload: BillInput) =>
    (await http.put<Bill>(`/billing/bills/${billId}`, payload)).data,
  cancelBill: async (billId: number, reason: string) =>
    (await http.post<Bill>(`/billing/bills/${billId}/cancel`, { reason })).data,
  recordBillPayment: async (billId: number, payload: BillRecordPaymentInput) =>
    (await http.post<Bill>(`/billing/bills/${billId}/record-payment`, payload)).data,
  getBillPayments: async (billId?: number) =>
    (await http.get<BillPayment[]>('/billing/payments', { params: billId ? { bill_id: billId } : undefined })).data,

  reverseBillPayment: async (paymentId: number) => {
    await http.delete(`/billing/payments/${paymentId}`);
  },

  // Quotations (kept apart from sales: no stock or ledger effect until converted to an invoice)
  getNextQuotationNumber: async () =>
    (await http.get<{ quotation_number: string }>('/quotations/next-number')).data,
  getQuotations: async (params?: { search?: string; status_filter?: string; client_id?: number }) =>
    (await http.get<Quotation[]>('/quotations', { params })).data,
  getQuotation: async (quotationId: number) => (await http.get<Quotation>(`/quotations/${quotationId}`)).data,
  createQuotation: async (payload: BillInput) => (await http.post<Quotation>('/quotations', payload)).data,
  updateQuotation: async (quotationId: number, payload: BillInput) =>
    (await http.put<Quotation>(`/quotations/${quotationId}`, payload)).data,
  cancelQuotation: async (quotationId: number, reason: string) =>
    (await http.post<Quotation>(`/quotations/${quotationId}/cancel`, { reason })).data,

  // Delivery challans (goods sent out: they reduce stock, but are no sale until an invoice is made)
  getNextChallanNumber: async () =>
    (await http.get<{ challan_number: string }>('/delivery-challans/next-number')).data,
  getChallans: async (params: { search?: string; status_filter?: string; page: number; page_size: number }) =>
    (await http.get<PagedChallansResponse>('/delivery-challans', { params })).data,
  getChallan: async (challanId: number) => (await http.get<Challan>(`/delivery-challans/${challanId}`)).data,
  getChallanDraftFromBill: async (billId: number) =>
    (await http.get<ChallanDraft>(`/delivery-challans/from-bill/${billId}`)).data,
  createChallan: async (payload: ChallanInput & { source_bill_id?: number }) => (await http.post<Challan>('/delivery-challans', payload)).data,
  updateChallan: async (challanId: number, payload: ChallanInput) =>
    (await http.put<Challan>(`/delivery-challans/${challanId}`, payload)).data,
  cancelChallan: async (challanId: number, reason: string) =>
    (await http.post<Challan>(`/delivery-challans/${challanId}/cancel`, { reason })).data,

  // Letter Pad (letters on the company letterhead; no accounting effect)
  getNextLetterNumber: async () => (await http.get<{ letter_number: string }>('/letters/next-number')).data,
  getLetters: async (params?: { search?: string; client_id?: number }) =>
    (await http.get<Letter[]>('/letters', { params })).data,
  createLetter: async (payload: LetterInput) => (await http.post<Letter>('/letters', payload)).data,
  updateLetter: async (letterId: number, payload: LetterInput) =>
    (await http.put<Letter>(`/letters/${letterId}`, payload)).data,
  deleteLetter: async (letterId: number) => {
    await http.delete(`/letters/${letterId}`);
  },

  // Products & Inventory
  getInventoryDashboard: async () =>
    (await http.get<InventoryDashboardResponse>('/products/dashboard')).data,
  getProducts: async (params?: { search?: string; category?: string; active_only?: boolean }) =>
    (
      await http.get<Product[]>('/products/', {
        params: {
          search: params?.search,
          category: params?.category,
          include_inactive: params?.active_only === undefined ? true : !params.active_only,
        },
      })
    ).data,
  createProduct: async (payload: Partial<Product>) =>
    (await http.post<Product>('/products/', payload)).data,
  updateProduct: async (productId: number, payload: Partial<Product>) =>
    (await http.put<Product>(`/products/${productId}`, payload)).data,
  toggleProductActive: async (productId: number) =>
    (await http.patch<Product>(`/products/${productId}/toggle-active`)).data,
  adjustProductStock: async (productId: number, payload: StockAdjustmentInput) =>
    (await http.post<StockMovement>(`/products/${productId}/adjust-stock`, payload)).data,
  getStockMovements: async (params?: { product_id?: number; movement_type?: string; limit?: number }) =>
    (await http.get<StockMovement[]>('/products/movements', { params })).data,
  deleteProduct: async (productId: number) => (await http.delete(`/products/${productId}`)).data,

  // Suppliers
  getSuppliers: async (params?: { search?: string; active_only?: boolean }) =>
    (await http.get<Supplier[]>('/suppliers/', { params })).data,
  getSupplierLedgerSummary: async () =>
    (await http.get<SupplierLedgerSummaryItem[]>('/suppliers/ledger-summary')).data,
  createSupplier: async (payload: Partial<Supplier>) =>
    (await http.post<Supplier>('/suppliers/', payload)).data,
  updateSupplier: async (supplierId: number, payload: Partial<Supplier>) =>
    (await http.put<Supplier>(`/suppliers/${supplierId}`, payload)).data,
  toggleSupplierActive: async (supplierId: number) =>
    (await http.patch<Supplier>(`/suppliers/${supplierId}/toggle-active`)).data,
  deleteSupplier: async (supplierId: number) => (await http.delete(`/suppliers/${supplierId}`)).data,

  // Purchase Bills
  getPurchaseBills: async (params?: { search?: string; supplier_id?: number; status_filter?: string }) =>
    (await http.get<PurchaseBill[]>('/purchase-bills/', { params })).data,
  createPurchaseBill: async (payload: PurchaseBillInput) =>
    (await http.post<PurchaseBill>('/purchase-bills/', payload)).data,
  recordPurchasePayment: async (billId: number, payload: BillRecordPaymentInput) =>
    (await http.post<PurchaseBill>(`/purchase-bills/${billId}/record-payment`, payload)).data,
  cancelPurchaseBill: async (billId: number, reason: string) =>
    (await http.post<PurchaseBill>(`/purchase-bills/${billId}/cancel`, { reason })).data,
  getPurchasePayments: async (billId?: number) =>
    (await http.get<PurchasePayment[]>('/purchase-bills/payments', { params: billId ? { bill_id: billId } : undefined })).data,

  reversePurchasePayment: async (paymentId: number) => {
    await http.delete(`/purchase-bills/payments/${paymentId}`);
  },

  // Business Expenses
  getExpenses: async (params?: ExpenseFilters) => (await http.get<BusinessExpense[]>('/expenses/', { params })).data,
  getExpenseSummary: async (params?: ExpenseFilters) =>
    (await http.get<ExpenseSummary>('/expenses/summary', { params })).data,
  getExpenseCategories: async () => (await http.get<string[]>('/expenses/categories')).data,
  createExpense: async (payload: BusinessExpenseInput) =>
    (await http.post<BusinessExpense>('/expenses/', payload)).data,
  updateExpense: async (expenseId: number, payload: BusinessExpenseInput) =>
    (await http.put<BusinessExpense>(`/expenses/${expenseId}`, payload)).data,
  deleteExpense: async (expenseId: number) => (await http.delete(`/expenses/${expenseId}`)).data,

  // Finance, P&L, GST & Analytics
  getFinanceDashboard: async () =>
    (await http.get<FinanceDashboardResponse>('/finance/dashboard')).data,
  getProfitLoss: async (params?: { date_from?: string; date_to?: string }) =>
    (await http.get<ProfitLossResponse>('/finance/profit-loss', { params })).data,
  getGSTSummary: async (params?: { date_from?: string; date_to?: string }) =>
    (await http.get<GSTFilingResponse>('/finance/gst-summary', { params })).data,
  getFinanceAnalytics: async (params?: { date_from?: string; date_to?: string }) =>
    (await http.get<FinanceAnalyticsResponse>('/finance/analytics', { params })).data,

  // Settings & RBAC
  getOrganizationSettings: async () =>
    (await http.get<OrganizationSettings>('/settings/organization')).data,
  updateOrganizationSettings: async (payload: OrganizationSettings) =>
    (await http.put<OrganizationSettings>('/settings/organization', payload)).data,
  getGeneralSettings: async () =>
    (await http.get<GeneralSettings>('/settings/general')).data,
  updateGeneralSettings: async (payload: GeneralSettings) =>
    (await http.put<GeneralSettings>('/settings/general', payload)).data,
  getPermissionsSettings: async () =>
    (await http.get<{ role_permissions: Record<string, string[]>; custom_user_roles: any[] }>('/settings/permissions')).data,
  updatePermissionsSettings: async (payload: { role_permissions?: Record<string, string[]>; custom_user_roles?: any[] }) =>
    (await http.put<{ role_permissions: Record<string, string[]>; custom_user_roles: any[] }>('/settings/permissions', payload)).data,

  // Notes
  getNotesBoard: async () => (await http.get<StoredNotes>('/notes/board')).data,
  saveNotesBoard: async (payload: StoredNotes) => (await http.put<StoredNotes>('/notes/board', payload)).data,
  uploadNoteAttachment: async (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return (await http.post<NoteAttachment>('/notes/attachments', formData)).data;
  },

  // AI Query
  askAI: async (question: string, history: ChatMessage[] = [], pendingClarification: AIChatClarification | null = null) =>
    (
      await http.post<AIChatResponse>('/chat/query', {
        question,
        history,
        pending_clarification: pendingClarification,
      })
    ).data,
  getAISamplePrompts: async () => (await http.get<AISamplePromptsResponse>('/chat/sample-prompts')).data,
  getAIHealth: async () => (await http.get<AIChatHealthResponse>('/chat/health')).data,

  // Backups
  getBackupConfig: async () =>
    (await http.get<{
      config: any;
      last_status: any;
      is_gdrive_connected: boolean;
      google_email: string;
      can_connect_drive: boolean;
      oauth_configured: boolean;
      default_gdrive_root_id: string;
    }>('/backups/config')).data,
  connectGoogleDrive: async () =>
    (await http.post<{ url: string }>('/backups/google/connect')).data,
  disconnectGoogleDrive: async () =>
    (await http.delete<{ message: string }>('/backups/google')).data,
  updateBackupConfig: async (payload: any) =>
    (await http.put<{ config: any; message: string }>('/backups/config', payload)).data,
  exportLocalBackup: async (payload: { include_database: boolean; include_financials: boolean; include_manifest: boolean }) =>
    http.post('/backups/export-local', payload, { responseType: 'blob', timeout: 300000 }),
  exportGdriveBackup: async (payload: { include_database: boolean; include_financials: boolean; include_manifest: boolean; custom_folder_id?: string }) =>
    (await http.post<{ status: string; filename: string; size_mb: number; view_url: string }>('/backups/export-gdrive', payload, { timeout: 300000 })).data,
  getBackupHistory: async (customFolderId?: string) =>
    (
      await http.get<{
        backups: Array<{
          id: string;
          name: string;
          size_formatted: string;
          created_at: string;
          view_url: string;
          destination: string;
        }>;
      }>('/backups/history', { params: customFolderId ? { custom_folder_id: customFolderId } : undefined })
    ).data,
  deleteBackup: async (fileId: string) => (await http.delete(`/backups/history/${fileId}`)).data,
  getSampleReset: async () => (await http.get<SampleResetPreview>('/backups/sample-reset')).data,
  runSampleReset: async (confirm: string) =>
    (await http.post<{ copied_rows: number; bills: number }>('/backups/sample-reset', { confirm }, { timeout: 120000 })).data,
  downloadGdriveBackup: async (fileId: string) =>
    http.get(`/backups/download/${fileId}`, { responseType: 'blob' }),
};
