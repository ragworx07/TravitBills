from datetime import date, datetime
from pydantic import BaseModel, Field

from src.schemas.common import ORMModel


class PurchaseBillItemInput(BaseModel):
    product_id: int | None = None
    description: str = Field(min_length=1, max_length=255)
    hsn_code: str | None = ""
    unit: str = "pcs"
    quantity: float = Field(gt=0)
    purchase_price: float = Field(ge=0)
    discount_percent: float = Field(default=0, ge=0, le=100)
    discount_amount: float = Field(default=0, ge=0)
    tax_rate: float = Field(default=18, ge=0, le=100)


class PurchaseBillItemResponse(PurchaseBillItemInput, ORMModel):
    id: int
    purchase_bill_id: int
    cgst_rate: float = 0
    sgst_rate: float = 0
    igst_rate: float = 0
    cgst_amount: float = 0
    sgst_amount: float = 0
    igst_amount: float = 0
    amount: float = 0


class PurchaseBillCreate(BaseModel):
    bill_number: str | None = Field(default=None, max_length=50)
    supplier_invoice_no: str | None = Field(default=None, max_length=80)
    supplier_id: int
    purchase_date: date
    due_date: date | None = None
    supply_type: str = "intra_state"
    is_gst: bool = True
    discount_amount: float = Field(default=0, ge=0)
    round_off: float = 0
    auto_round: bool = True
    notes: str | None = None
    items: list[PurchaseBillItemInput] = Field(min_length=1)


class PurchaseBillResponse(ORMModel):
    id: int
    bill_number: str
    supplier_invoice_no: str | None = None
    supplier_id: int
    supplier_name: str
    supplier_gstin: str | None = None
    place_of_supply: str | None = None
    supply_type: str
    is_gst: bool
    purchase_date: date
    due_date: date | None = None
    subtotal: float
    item_discount_total: float
    discount_amount: float
    cgst_amount: float
    sgst_amount: float
    igst_amount: float
    tax_amount: float
    round_off: float
    total_amount: float
    paid_amount: float
    balance_amount: float = 0
    status: str
    stock_posted: bool
    notes: str | None = None
    cancelled_at: datetime | None = None
    cancel_reason: str | None = None
    created_at: datetime
    items: list[PurchaseBillItemResponse] = Field(default_factory=list)


class PurchasePaymentCreate(BaseModel):
    payment_date: date
    amount: float = Field(gt=0)
    payment_mode: str = "Bank Transfer"
    reference_no: str | None = None
    notes: str | None = None


class PurchasePaymentResponse(ORMModel):
    id: int
    purchase_bill_id: int
    bill_number: str | None = None
    supplier_id: int
    supplier_name: str | None = None
    payment_date: date
    amount: float
    payment_mode: str
    reference_no: str | None = None
    notes: str | None = None
    created_at: datetime


class CancelDocumentRequest(BaseModel):
    reason: str = Field(default="Cancelled by user", max_length=300)
