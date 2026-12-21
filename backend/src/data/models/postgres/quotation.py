from datetime import date, datetime

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column

from src.data.clients.base_class import Base, TimestampMixin


class Quotation(TimestampMixin, Base):
    """A price quotation. Kept apart from bills so it never counts as a sale or moves stock.

    `payload` holds the entry exactly as submitted (to reload it into the billing screen),
    `document` holds the calculated invoice-shaped snapshot used for printing.
    """

    __tablename__ = "quotations"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    quotation_number: Mapped[str] = mapped_column(String(50), unique=True, index=True, nullable=False)
    quotation_date: Mapped[date] = mapped_column(nullable=False, default=date.today, index=True)
    valid_until: Mapped[date | None] = mapped_column(nullable=True)
    client_id: Mapped[int | None] = mapped_column(ForeignKey("clients.id", ondelete="SET NULL"), nullable=True, index=True)
    client_name: Mapped[str] = mapped_column(String(150), nullable=False)
    company_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    is_gst: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    total_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    # open -> converted (an invoice was made from it) or cancelled
    status: Mapped[str] = mapped_column(String(20), default="open", nullable=False, index=True)
    converted_bill_id: Mapped[int | None] = mapped_column(ForeignKey("bills.id", ondelete="SET NULL"), nullable=True)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    document: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, default=None)
