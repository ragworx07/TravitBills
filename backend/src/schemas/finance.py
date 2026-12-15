from datetime import date
from pydantic import BaseModel, Field


class MonthlyTrendPoint(BaseModel):
    month: str
    sales: float = 0
    purchases: float = 0
    expenses: float = 0
    collections: float = 0


class FinanceDashboardResponse(BaseModel):
    total_sales: float = 0
    total_purchases: float = 0
    amount_received: float = 0
    outstanding_receivables: float = 0
    outstanding_payables: float = 0
    total_expenses: float = 0
    cogs: float = 0
    cogs_complete: bool = True
    uncosted_line_items_count: int = 0
    gross_profit: float = 0
    net_profit: float = 0
    sales_count: int = 0
    purchases_count: int = 0
    monthly_trends: list[MonthlyTrendPoint] = Field(default_factory=list)


class ExpenseCategoryRow(BaseModel):
    category: str
    amount: float = 0
    gst_itc: float = 0
    count: int = 0


class ProfitLossResponse(BaseModel):
    date_from: date | None = None
    date_to: date | None = None
    gross_sales_revenue: float = 0
    sales_returns: float = 0
    net_revenue: float = 0
    cogs: float = 0
    cogs_complete: bool = True
    uncosted_line_items_count: int = 0
    gross_profit: float = 0
    gross_margin_pct: float = 0
    operating_expenses: float = 0
    net_profit: float = 0
    net_margin_pct: float = 0
    expense_breakdown: list[ExpenseCategoryRow] = Field(default_factory=list)
    monthly_trends: list[MonthlyTrendPoint] = Field(default_factory=list)


class GSTHSNRow(BaseModel):
    hsn_code: str
    description: str
    quantity: float = 0
    taxable_value: float = 0
    cgst_amount: float = 0
    sgst_amount: float = 0
    igst_amount: float = 0
    total_tax: float = 0


class GSTInvoiceRow(BaseModel):
    id: int
    bill_number: str
    bill_date: date
    customer_name: str
    party_gstin: str | None = None
    supply_type: str
    is_gst: bool
    taxable_value: float
    cgst_amount: float
    sgst_amount: float
    igst_amount: float
    total_amount: float


class GSTFilingResponse(BaseModel):
    summary_disclaimer: str = (
        "Internal GST tax summary computed from recorded invoices, purchases, and expenses. "
        "This is not an external GSTN portal submission."
    )
    date_from: date | None = None
    date_to: date | None = None
    gst_sales_taxable: float = 0
    non_gst_sales_total: float = 0
    credit_note_taxable: float = 0
    credit_note_tax: float = 0
    outward_cgst: float = 0
    outward_sgst: float = 0
    outward_igst: float = 0
    outward_total_tax: float = 0
    inward_taxable: float = 0
    inward_cgst: float = 0
    inward_sgst: float = 0
    inward_igst: float = 0
    expense_itc: float = 0
    inward_total_itc: float = 0
    net_gst_payable: float = 0
    hsn_summary: list[GSTHSNRow] = Field(default_factory=list)
    invoices: list[GSTInvoiceRow] = Field(default_factory=list)


class ProductPerformanceItem(BaseModel):
    product_id: int | None = None
    name: str
    quantity_sold: float = 0
    revenue: float = 0
    estimated_cost: float = 0


class CustomerPerformanceItem(BaseModel):
    client_id: int | None = None
    customer_name: str
    invoice_count: int = 0
    total_sales: float = 0
    total_paid: float = 0
    outstanding: float = 0


class FinanceAnalyticsResponse(BaseModel):
    monthly_trends: list[MonthlyTrendPoint] = Field(default_factory=list)
    top_products: list[ProductPerformanceItem] = Field(default_factory=list)
    top_customers: list[CustomerPerformanceItem] = Field(default_factory=list)
    inventory_value_by_category: list[dict] = Field(default_factory=list)
