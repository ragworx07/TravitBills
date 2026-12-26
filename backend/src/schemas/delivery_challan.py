from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from src.schemas.common import ORMModel

ChallanReason = Literal["job_work", "supply_on_approval", "sale", "sales_return", "repair_service", "others"]

BUYER_FIELDS = (
    "buyer_client_id",
    "buyer_name",
    "buyer_address",
    "buyer_city",
    "buyer_pincode",
    "buyer_state",
    "buyer_gstin",
    "buyer_phone",
)


class ChallanItemInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    product_id: int | None = None
    description: str = Field(min_length=1, max_length=255)
    hsn_code: str = Field(default="", max_length=50)
    unit: str = Field(default="pcs", max_length=30)
    quantity: float = Field(gt=0, le=999_999_999)
    rate: float = Field(default=0, ge=0, le=9_999_999_999)
    tax_rate: float = Field(default=0, ge=0, le=100)
    remarks: str = Field(default="", max_length=100)


class ChallanInput(BaseModel):
    # Rule 55 allows at most 16 characters. Leave blank for the next free number.
    challan_number: str | None = Field(default=None, max_length=16)
    challan_date: date
    order_ref_no: str | None = Field(default=None, max_length=50)
    order_date: date | None = None
    client_id: int | None = None
    consignee_name: str = Field(min_length=1, max_length=150)
    consignee_address: str | None = Field(default=None, max_length=255)
    consignee_city: str | None = Field(default=None, max_length=120)
    consignee_pincode: str | None = Field(default=None, max_length=12)
    consignee_state: str | None = Field(default=None, max_length=80)
    consignee_gstin: str | None = Field(default=None, max_length=30)
    consignee_phone: str | None = Field(default=None, max_length=30)
    # The buyer (bill to), when the goods go to someone else. An invoice made from the challan bills them.
    buyer_same: bool = True
    buyer_client_id: int | None = None
    buyer_name: str | None = Field(default=None, max_length=150)
    buyer_address: str | None = Field(default=None, max_length=255)
    buyer_city: str | None = Field(default=None, max_length=120)
    buyer_pincode: str | None = Field(default=None, max_length=12)
    buyer_state: str | None = Field(default=None, max_length=80)
    buyer_gstin: str | None = Field(default=None, max_length=30)
    buyer_phone: str | None = Field(default=None, max_length=30)
    # Who handed the goods over and signs the challan. Left blank, it is the person saving it.
    staff_name: str | None = Field(default=None, max_length=120)
    staff_phone: str | None = Field(default=None, max_length=30)
    reason: ChallanReason = "sale"
    reason_other: str | None = Field(default=None, max_length=60)
    transport_mode: str | None = Field(default=None, max_length=40)
    vehicle_number: str | None = Field(default=None, max_length=40)
    transporter_name: str | None = Field(default=None, max_length=120)
    lr_number: str | None = Field(default=None, max_length=40)
    eway_bill_no: str | None = Field(default=None, max_length=40)
    # Local date and time as typed, such as 2026-12-22T14:30 (no time zone).
    removal_at: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$")
    charge_gst: bool = True
    supply_type: Literal["intra_state", "inter_state"] = "intra_state"
    remarks: str | None = Field(default=None, max_length=300)
    items: list[ChallanItemInput] = Field(min_length=1, max_length=200)

    @field_validator("*", mode="before")
    @classmethod
    def trim_text(cls, value, info):
        if not isinstance(value, str):
            return value
        value = value.strip()
        return value or (None if info.field_name != "consignee_name" else "")

    @model_validator(mode="after")
    def tidy(self):
        if self.buyer_same:
            for field in BUYER_FIELDS:
                setattr(self, field, None)
        elif not self.buyer_name:
            raise ValueError("Enter the buyer's name")
        for field in ("consignee_gstin", "buyer_gstin", "vehicle_number"):
            value = getattr(self, field)
            if value:
                setattr(self, field, value.upper())
        if self.reason != "others":
            self.reason_other = None
        return self


class ChallanCreate(ChallanInput):
    # Set when the challan is made from a saved invoice, which already bills these goods.
    source_bill_id: int | None = None


class ChallanItem(ChallanItemInput):
    amount: float


class ChallanDocument(ChallanInput):
    """The saved challan with its calculated tax."""

    items: list[ChallanItem]
    taxable_amount: float
    cgst_amount: float
    sgst_amount: float
    igst_amount: float
    total_amount: float


class ChallanListItem(ORMModel):
    id: int
    challan_number: str
    challan_date: date
    order_ref_no: str | None = None
    consignee_name: str
    reason: ChallanReason
    total_amount: float
    status: str
    stock_posted: bool = False
    converted_bill_id: int | None = None
    converted_bill_number: str | None = None


class ChallanResponse(ChallanListItem):
    document: ChallanDocument
    created_at: datetime


class PagedChallansResponse(BaseModel):
    items: list[ChallanListItem]
    total: int
    page: int
    page_size: int
    # Across all challans, whatever the filters.
    open_count: int
    open_value: float


class ChallanDraftResponse(BaseModel):
    """An invoice turned into a challan entry, not saved yet."""

    bill_id: int
    bill_number: str
    draft: ChallanInput
    # Challans that already cover this invoice.
    existing_challans: list[str]
    # Services on the invoice; they are not goods, so the draft leaves them out.
    services_left_out: list[str]


class NextChallanNumberResponse(BaseModel):
    challan_number: str


class ChallanCancelRequest(BaseModel):
    reason: str = Field(default="Cancelled by user", max_length=300)
