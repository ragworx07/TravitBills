from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, EmailStr, Field

from src.schemas.common import ORMModel


class ClientBase(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    company_name: str = Field(default="", max_length=150)
    phone: str = Field(min_length=1, max_length=20)
    alternate_phone: str | None = None
    email: EmailStr | None = None
    address_line1: str = Field(default="", max_length=255)
    address_line2: str | None = None
    city: str = Field(default="", max_length=120)
    state: str = Field(default="Tamil Nadu", max_length=120)
    state_code: str | None = None
    pincode: str = Field(default="", max_length=12)
    gst_number: str | None = None
    pan_number: str | None = None
    opening_balance: float = Field(default=0)
    credit_limit: float = Field(default=0, ge=0)
    payment_terms_days: int = Field(default=30, ge=0)
    notes: str | None = None
    active: bool = True


class ClientResponse(ClientBase, ORMModel):
    id: int
    created_at: datetime


class ClientLedgerSummaryItem(ORMModel):
    id: int
    name: str
    company_name: str
    phone: str
    email: str | None = None
    city: str
    state: str
    state_code: str | None = None
    gst_number: str | None = None
    opening_balance: float = 0
    credit_limit: float = 0
    payment_terms_days: int = 30
    total_invoiced: float = 0
    total_credited: float = 0
    total_received: float = 0
    outstanding_balance: float = 0
    overdue_amount: float = 0
    invoice_count: int = 0


class ClientStatementEntry(BaseModel):
    entry_date: date
    entry_type: str
    reference_no: str
    description: str
    debit: float = 0
    credit: float = 0
    running_balance: float = 0


class ClientStatementResponse(BaseModel):
    client: ClientResponse
    opening_balance: float = 0
    total_invoiced: float = 0
    total_credited: float = 0
    total_received: float = 0
    closing_balance: float = 0
    entries: list[ClientStatementEntry] = Field(default_factory=list)


class Page(BaseModel):
    total: int
    page: int
    page_size: int


class CustomerTotals(BaseModel):
    invoice_count: int = 0
    total_invoiced: float = 0
    total_credited: float = 0
    total_received: float = 0
    outstanding_balance: float = 0
    overdue_amount: float = 0


class CustomerOverviewTotals(CustomerTotals):
    customer_count: int
    opening_balance: float = 0


class CustomerOverviewItem(CustomerTotals):
    id: int
    name: str
    company_name: str | None = None
    phone: str | None = None
    email: str | None = None
    city: str | None = None
    state: str | None = None
    gst_number: str | None = None
    opening_balance: float = 0
    credit_limit: float = 0
    active: bool = True
    archived: bool = False
    last_sale_date: date | None = None


class CustomerOverviewPage(Page):
    items: list[CustomerOverviewItem]
    totals: CustomerOverviewTotals
    # Sales saved with only a typed name. They are not part of `totals`.
    unlinked: CustomerTotals


class CustomerTransaction(BaseModel):
    entry_date: date
    kind: str
    source_id: int
    bill_id: int
    bill_number: str
    client_name: str
    payment_mode: str | None = None
    reference_no: str | None = None
    amount: float
    debit: float
    credit: float
    running_balance: float
    voided: bool
    note: str | None = None


class CustomerTransactionsPage(Page):
    customer: CustomerOverviewItem
    items: list[CustomerTransaction]
    total_debit: float
    total_credit: float


class CustomerProduct(BaseModel):
    product_id: int | None = None
    description: str
    unit: str
    quantity: float
    taxable_amount: float
    tax_amount: float
    total_amount: float
    bill_count: int
    last_sold: date


class CustomerProductsPage(Page):
    items: list[CustomerProduct]


class CustomerAuditEvent(BaseModel):
    id: int
    timestamp: datetime
    action: str
    table_name: str
    details: str | None = None
    user_name: str
    bill_id: int | None = None
    bill_number: str | None = None


class CustomerAuditFinding(BaseModel):
    bill_id: int
    bill_number: str
    bill_date: date
    check: Literal["payments", "total", "history"]
    message: str


class CustomerAuditPage(Page):
    items: list[CustomerAuditEvent]
    checked_count: int
    findings: list[CustomerAuditFinding]
