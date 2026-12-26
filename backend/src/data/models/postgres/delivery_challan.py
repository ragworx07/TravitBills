from datetime import date, datetime

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Index, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column

from src.data.clients.base_class import Base, TimestampMixin


class DeliveryChallan(TimestampMixin, Base):
    """Goods sent out under Rule 55 of the CGST Rules. Never counts as a sale, but an open one keeps its goods out of stock.

    The columns are what the challan list shows and filters on. `document` holds the whole challan
    (consignee, buyer, transport, staff, items and calculated tax), used for editing and printing.
    """

    __tablename__ = "delivery_challans"
    __table_args__ = (Index("ix_delivery_challans_date_id", "challan_date", "id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    challan_number: Mapped[str] = mapped_column(String(16), unique=True, index=True, nullable=False)
    challan_date: Mapped[date] = mapped_column(nullable=False)
    order_ref_no: Mapped[str | None] = mapped_column(String(50), nullable=True)
    client_id: Mapped[int | None] = mapped_column(ForeignKey("clients.id", ondelete="SET NULL"), nullable=True, index=True)
    consignee_name: Mapped[str] = mapped_column(String(150), nullable=False)
    reason: Mapped[str] = mapped_column(String(30), nullable=False)
    total_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    # open -> invoiced (an invoice was made from it) or cancelled.
    # with_invoice: made from an invoice, so its goods are already billed.
    status: Mapped[str] = mapped_column(String(20), default="open", nullable=False, index=True)
    # The invoice that bills these goods, whichever of the two was made first.
    converted_bill_id: Mapped[int | None] = mapped_column(
        ForeignKey("bills.id", ondelete="SET NULL"), nullable=True, index=True
    )
    # True while this challan holds its goods out of stock. See challan_stock.py.
    stock_posted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, server_default="false")
    document: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, default=None)
