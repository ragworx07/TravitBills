from datetime import date, datetime
from pydantic import BaseModel, Field

from src.schemas.common import ORMModel


class BusinessExpenseCreate(BaseModel):
    item_name: str = Field(min_length=1, max_length=120)
    category: str = Field(min_length=1, max_length=80)
    amount: float = Field(gt=0)
    gst_amount: float = Field(default=0, ge=0)
    is_gst_eligible: bool = False
    vendor_name: str | None = None
    payment_mode: str | None = "Bank Transfer"
    reference_no: str | None = None
    description: str | None = None
    date: date


class BusinessExpenseResponse(ORMModel):
    id: int
    item_name: str | None = None
    category: str
    amount: float
    gst_amount: float = 0
    is_gst_eligible: bool = False
    vendor_name: str | None = None
    payment_mode: str | None = None
    reference_no: str | None = None
    description: str | None = None
    date: date
    created_at: datetime


class ExpenseSummaryRow(BaseModel):
    label: str
    count: int = 0
    amount: float = 0
    gst_itc: float = 0
    # Amount less GST claimed as input credit: what Profit & Loss counts.
    net: float = 0


class ExpenseSummaryResponse(BaseModel):
    total: ExpenseSummaryRow
    by_category: list[ExpenseSummaryRow] = Field(default_factory=list)
    by_payment_mode: list[ExpenseSummaryRow] = Field(default_factory=list)
    by_month: list[ExpenseSummaryRow] = Field(default_factory=list)


OfficeExpenseBase = BusinessExpenseCreate
OfficeExpenseResponse = BusinessExpenseResponse
