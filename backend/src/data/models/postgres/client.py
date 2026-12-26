from datetime import datetime
from sqlalchemy import Boolean, DateTime, Integer, Numeric, String, Text, func
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.data.clients.base_class import Base, TimestampMixin


class Client(TimestampMixin, Base):
    __tablename__ = "clients"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    company_name: Mapped[str] = mapped_column(String(150), nullable=False)
    phone: Mapped[str] = mapped_column(String(20), nullable=False)
    alternate_phone: Mapped[str | None] = mapped_column(String(20))
    email: Mapped[str | None] = mapped_column(String(255))
    address_line1: Mapped[str] = mapped_column(String(255), nullable=False)
    address_line2: Mapped[str | None] = mapped_column(String(255))
    city: Mapped[str] = mapped_column(String(120), nullable=False)
    state: Mapped[str] = mapped_column(String(120), nullable=False)
    state_code: Mapped[str | None] = mapped_column(String(5), nullable=True)
    pincode: Mapped[str] = mapped_column(String(12), nullable=False)
    gst_number: Mapped[str | None] = mapped_column(String(30))
    pan_number: Mapped[str | None] = mapped_column(String(20), nullable=True)
    opening_balance: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    credit_limit: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    payment_terms_days: Mapped[int] = mapped_column(Integer, default=30, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, default=None)

    projects = relationship("Project", back_populates="client")

    @hybrid_property
    def display_name(self) -> str:
        """The business name, or the person's name for an old customer without one."""
        return self.company_name or self.name

    @display_name.inplace.expression
    @classmethod
    def _display_name_sql(cls):
        return func.coalesce(func.nullif(cls.company_name, ""), cls.name)

    @property
    def address(self) -> str:
        return self.address_line1

    @address.setter
    def address(self, value: str) -> None:
        self.address_line1 = value

    @property
    def pan_no(self) -> str | None:
        return self.pan_number

    @pan_no.setter
    def pan_no(self, value: str | None) -> None:
        self.pan_number = value
