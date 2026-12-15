from datetime import date, datetime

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
