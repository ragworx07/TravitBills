from datetime import date, datetime

from pydantic import BaseModel, Field

from src.schemas.common import ORMModel


class LetterInput(BaseModel):
    letter_number: str | None = Field(default=None, max_length=50)
    letter_date: date
    client_id: int | None = None
    recipient_name: str | None = Field(default=None, max_length=150)
    recipient_designation: str | None = Field(default=None, max_length=100)
    recipient_company: str | None = Field(default=None, max_length=150)
    recipient_address: str | None = Field(default=None, max_length=1000)
    subject: str | None = Field(default=None, max_length=250)
    salutation: str | None = Field(default=None, max_length=100)
    body: str = Field(default="", max_length=50000)
    closing: str | None = Field(default=None, max_length=100)
    signatory_name: str | None = Field(default=None, max_length=100)
    signatory_designation: str | None = Field(default=None, max_length=100)
    enclosures: str | None = Field(default=None, max_length=1000)
    cc: str | None = Field(default=None, max_length=1000)


class LetterResponse(ORMModel):
    id: int
    letter_number: str
    letter_date: date
    client_id: int | None = None
    recipient_name: str | None = None
    recipient_designation: str | None = None
    recipient_company: str | None = None
    recipient_address: str | None = None
    subject: str | None = None
    salutation: str | None = None
    body: str = ""
    closing: str | None = None
    signatory_name: str | None = None
    signatory_designation: str | None = None
    enclosures: str | None = None
    cc: str | None = None
    created_at: datetime
    updated_at: datetime | None = None


class NextLetterNumberResponse(BaseModel):
    letter_number: str
