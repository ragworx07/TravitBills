from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class SupplierCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    company_name: Optional[str] = None
    party_type: str = "supplier"
    work_field: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = "Tamil Nadu"
    state_code: Optional[str] = None
    pincode: Optional[str] = None
    gst_number: Optional[str] = None
    pan_number: Optional[str] = None
    payment_terms: Optional[str] = None
    credit_days: int = Field(default=30, ge=0)
    opening_balance: float = 0
    notes: Optional[str] = None
    active: bool = True


class SupplierUpdate(BaseModel):
    name: Optional[str] = None
    company_name: Optional[str] = None
    party_type: Optional[str] = None
    work_field: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    state_code: Optional[str] = None
    pincode: Optional[str] = None
    gst_number: Optional[str] = None
    pan_number: Optional[str] = None
    payment_terms: Optional[str] = None
    credit_days: Optional[int] = None
    opening_balance: Optional[float] = None
    notes: Optional[str] = None
    active: Optional[bool] = None


class SupplierResponse(BaseModel):
    id: int
    name: str
    company_name: Optional[str] = None
    party_type: str = "supplier"
    work_field: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    state_code: Optional[str] = None
    pincode: Optional[str] = None
    gst_number: Optional[str] = None
    pan_number: Optional[str] = None
    payment_terms: Optional[str] = None
    credit_days: int = 30
    opening_balance: float = 0
    notes: Optional[str] = None
    active: bool

    model_config = ConfigDict(from_attributes=True)


class SupplierLedgerSummaryItem(BaseModel):
    id: int
    name: str
    company_name: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    gst_number: Optional[str] = None
    payment_terms: Optional[str] = None
    credit_days: int = 30
    opening_balance: float = 0
    total_purchased: float = 0
    total_paid: float = 0
    outstanding_payable: float = 0
    bill_count: int = 0
    active: bool = True


VendorMasterCreate = SupplierCreate
VendorMasterUpdate = SupplierUpdate
VendorMasterResponse = SupplierResponse
