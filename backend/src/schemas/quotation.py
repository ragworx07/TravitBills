from datetime import date, datetime
from typing import Any

from pydantic import BaseModel, Field

from src.schemas.common import ORMModel


class QuotationResponse(ORMModel):
    id: int
    quotation_number: str
    quotation_date: date
    valid_until: date | None = None
    client_id: int | None = None
    client_name: str
    company_name: str | None = None
    is_gst: bool = True
    total_amount: float = 0
    status: str = "open"
    converted_bill_id: int | None = None
    # The entry as submitted (reloads into the billing screen) and the calculated
    # invoice-shaped snapshot the printed quotation is drawn from.
    payload: dict[str, Any] = Field(default_factory=dict)
    document: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class QuotationCancelRequest(BaseModel):
    reason: str = Field(default="Cancelled by user", max_length=300)


class NextQuotationNumberResponse(BaseModel):
    quotation_number: str
