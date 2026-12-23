from datetime import date, datetime
from typing import Annotated

from pydantic import BaseModel, Field

from src.schemas.common import ORMModel


# The largest values the database columns hold. Anything over them used to end in a server error.
MAX_MONEY = 9_999_999_999.99
MAX_QUANTITY = 999_999_999.999
Money = Annotated[float, Field(ge=0, le=MAX_MONEY, allow_inf_nan=False)]
Percent = Annotated[float, Field(ge=0, le=100, allow_inf_nan=False)]


class BillItemBase(BaseModel):
    product_id: int | None = None
    description: str = Field(min_length=1, max_length=255)
    hsn_code: str | None = Field(default="", max_length=50)
    unit: str = Field(default="pcs", max_length=30)
    quantity: float = Field(default=1, gt=0, le=MAX_QUANTITY, allow_inf_nan=False)
    rate: Money = 0
    discount_percent: Percent = 0
    discount_amount: Money = 0
    tax_rate: Percent = 0
    cgst_rate: Percent = 0
    sgst_rate: Percent = 0
    igst_rate: Percent = 0
    cgst_amount: Money = 0
    sgst_amount: Money = 0
    igst_amount: Money = 0
    amount: Money = 0


class BillItemResponse(ORMModel):
    """A saved line, sent as it is stored: old invoices must open whatever today's input limits are."""

    id: int
    bill_id: int
    product_id: int | None = None
    description: str
    hsn_code: str | None = ""
    unit: str = "pcs"
    quantity: float
    rate: float = 0
    discount_percent: float = 0
    discount_amount: float = 0
    tax_rate: float = 0
    cgst_rate: float = 0
    sgst_rate: float = 0
    igst_rate: float = 0
    cgst_amount: float = 0
    sgst_amount: float = 0
    igst_amount: float = 0
    amount: float = 0


class BillBase(BaseModel):
    doc_type: str = "gst_tax_invoice"
    is_gst: bool = True
    client_id: int | None = None
    bill_date: date
    due_date: date | None = None
    client_name: str = Field(default="", max_length=150)
    company_name: str | None = Field(default=None, max_length=150)
    party_gstin: str | None = Field(default=None, max_length=30)
    place_of_supply: str | None = Field(default=None, max_length=80)
    supply_type: str = "intra_state"
    billing_address: str | None = Field(default=None, max_length=255)
    billing_city: str | None = Field(default=None, max_length=120)
    billing_pincode: str | None = Field(default=None, max_length=12)
    shipping_name: str | None = Field(default=None, max_length=150)
    shipping_address: str | None = Field(default=None, max_length=255)
    shipping_city: str | None = Field(default=None, max_length=120)
    shipping_pincode: str | None = Field(default=None, max_length=12)
    shipping_state: str | None = Field(default=None, max_length=80)
    shipping_gstin: str | None = Field(default=None, max_length=30)
    reverse_charge: bool = False
    transport_name: str | None = Field(default=None, max_length=120)
    vehicle_number: str | None = Field(default=None, max_length=40)
    eway_bill_no: str | None = Field(default=None, max_length=40)
    billing_state: str | None = Field(default=None, max_length=80)
    billing_phone: str | None = Field(default=None, max_length=30)
    shipping_phone: str | None = Field(default=None, max_length=30)
    po_date: date | None = None
    irn: str | None = Field(default=None, max_length=80)
    ack_no: str | None = Field(default=None, max_length=40)
    ack_date: date | None = None
    einvoice_qr: str | None = Field(default=None, max_length=4000)
    seal_type: str = Field(default="primary", max_length=50)
    invoice_discount_amount: Money = 0
    discount_amount: Money = 0
    round_off: float = Field(default=0, allow_inf_nan=False)
    auto_round: bool = True
    payment_mode: str | None = Field(default=None, max_length=50)
    reference_no: str | None = Field(default=None, max_length=80)
    terms_and_conditions: str | None = None
    notes: str | None = None
    signature_image: str | None = None


class BillCreate(BillBase):
    bill_number: str | None = Field(default=None, max_length=50)
    initial_paid_amount: Money = 0
    # Set when the invoice is created from a quotation; marks that quotation as converted.
    source_quotation_id: int | None = None
    # Set when the invoice bills the goods of a delivery challan; marks that challan as invoiced.
    source_challan_id: int | None = None
    items: list[BillItemBase] = Field(min_length=1)


class BillUpdate(BillBase):
    bill_number: str | None = Field(default=None, max_length=50)
    # From the copy being edited; the save is refused when the invoice has changed since.
    revision: str | None = None
    items: list[BillItemBase] = Field(min_length=1)


class NextBillNumberResponse(BaseModel):
    bill_number: str


class BillRecordPaymentRequest(BaseModel):
    payment_date: date
    amount: float = Field(gt=0, le=MAX_MONEY, allow_inf_nan=False)
    payment_mode: str = Field(default="Bank Transfer", max_length=50)
    reference_no: str | None = Field(default=None, max_length=80)
    notes: str | None = None


class BillCancelRequest(BaseModel):
    reason: str = Field(default="Cancelled by user", max_length=300)


class BillPaymentResponse(ORMModel):
    id: int
    bill_id: int
    bill_number: str | None = None
    client_id: int | None = None
    party_name: str | None = None
    payment_date: date
    amount: float
    payment_mode: str
    reference_no: str | None = None
    notes: str | None = None
    created_at: datetime


class BillResponse(ORMModel):
    id: int
    bill_number: str
    doc_type: str
    is_gst: bool
    client_id: int | None = None
    bill_date: date
    due_date: date | None = None
    client_name: str
    company_name: str | None = None
    party_gstin: str | None = None
    place_of_supply: str | None = None
    supply_type: str
    billing_address: str | None = None
    billing_city: str | None = None
    billing_pincode: str | None = None
    shipping_name: str | None = None
    shipping_address: str | None = None
    shipping_city: str | None = None
    shipping_pincode: str | None = None
    shipping_state: str | None = None
    shipping_gstin: str | None = None
    reverse_charge: bool = False
    transport_name: str | None = None
    vehicle_number: str | None = None
    eway_bill_no: str | None = None
    billing_state: str | None = None
    billing_phone: str | None = None
    shipping_phone: str | None = None
    po_date: date | None = None
    irn: str | None = None
    ack_no: str | None = None
    ack_date: date | None = None
    einvoice_qr: str | None = None
    subtotal: float = 0
    item_discount_total: float = 0
    invoice_discount_amount: float = 0
    discount_amount: float = 0
    cgst_amount: float = 0
    sgst_amount: float = 0
    igst_amount: float = 0
    tax_amount: float = 0
    round_off: float = 0
    total_amount: float = 0
    paid_amount: float = 0
    balance_amount: float = 0
    status: str = "unpaid"
    payment_mode: str | None = None
    reference_no: str | None = None
    terms_and_conditions: str | None = None
    notes: str | None = None
    signature_image: str | None = None
    stock_posted: bool = False
    cancelled_at: datetime | None = None
    cancel_reason: str | None = None
    created_at: datetime
    items: list[BillItemResponse] = Field(default_factory=list)
    # Filled in only when one invoice is opened or saved, not in lists.
    revision: str | None = None
    linked_challans: list[str] = Field(default_factory=list)


class PagedBillsResponse(BaseModel):
    items: list[BillResponse]
    total: int
    page: int
    page_size: int
