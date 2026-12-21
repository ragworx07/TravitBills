from datetime import date, datetime

from sqlalchemy import DateTime, ForeignKey, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from src.data.clients.base_class import Base, TimestampMixin


class Letter(TimestampMixin, Base):
    """A letter written on the company letter pad (letterhead). Has no effect on accounts or stock."""

    __tablename__ = "letters"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    letter_number: Mapped[str] = mapped_column(String(50), unique=True, index=True, nullable=False)
    letter_date: Mapped[date] = mapped_column(nullable=False, default=date.today, index=True)
    client_id: Mapped[int | None] = mapped_column(ForeignKey("clients.id", ondelete="SET NULL"), nullable=True, index=True)
    recipient_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    recipient_designation: Mapped[str | None] = mapped_column(String(100), nullable=True)
    recipient_company: Mapped[str | None] = mapped_column(String(150), nullable=True)
    recipient_address: Mapped[str | None] = mapped_column(Text, nullable=True)
    subject: Mapped[str | None] = mapped_column(String(250), nullable=True)
    salutation: Mapped[str | None] = mapped_column(String(100), nullable=True)
    body: Mapped[str] = mapped_column(Text, nullable=False, default="")
    closing: Mapped[str | None] = mapped_column(String(100), nullable=True)
    signatory_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    signatory_designation: Mapped[str | None] = mapped_column(String(100), nullable=True)
    enclosures: Mapped[str | None] = mapped_column(Text, nullable=True)
    cc: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, onupdate=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, default=None)
