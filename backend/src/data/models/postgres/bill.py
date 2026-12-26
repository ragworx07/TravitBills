from datetime import date, datetime
from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Numeric, String, Text, func
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.data.clients.base_class import Base, TimestampMixin


class Bill(TimestampMixin, Base):
    __tablename__ = "bills"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    bill_number: Mapped[str] = mapped_column(String(50), unique=True, index=True, nullable=False)
    # Numbers this invoice had before it was renumbered. Automatic numbering never hands them out again.
    previous_numbers: Mapped[list[str] | None] = mapped_column(JSON(none_as_null=True), nullable=True)
    doc_type: Mapped[str] = mapped_column(String(30), default="gst_tax_invoice", nullable=False, index=True)
    is_gst: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    project_id: Mapped[int | None] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), nullable=True, index=True)
    custom_project_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    shareholder_id: Mapped[int | None] = mapped_column(
        ForeignKey("project_shareholders.id", ondelete="SET NULL"), nullable=True, index=True
    )
    client_id: Mapped[int | None] = mapped_column(
        ForeignKey("clients.id", ondelete="SET NULL"), nullable=True, index=True
    )
    bill_date: Mapped[date] = mapped_column(nullable=False, default=date.today, index=True)
    due_date: Mapped[date] = mapped_column(nullable=False, default=date.today, index=True)
    client_name: Mapped[str] = mapped_column(String(150), nullable=False)
    company_name: Mapped[str | None] = mapped_column(String(150))
    party_gstin: Mapped[str | None] = mapped_column(String(30), nullable=True)
    place_of_supply: Mapped[str | None] = mapped_column(String(80), nullable=True)
    supply_type: Mapped[str] = mapped_column(String(20), default="intra_state", nullable=False)
    billing_address: Mapped[str | None] = mapped_column(String(255))
    billing_city: Mapped[str | None] = mapped_column(String(120))
    billing_pincode: Mapped[str | None] = mapped_column(String(12))
    # Ship To (consignee). Empty means the goods go to the billing address.
    shipping_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    shipping_address: Mapped[str | None] = mapped_column(String(255), nullable=True)
    shipping_city: Mapped[str | None] = mapped_column(String(120), nullable=True)
    shipping_pincode: Mapped[str | None] = mapped_column(String(12), nullable=True)
    shipping_state: Mapped[str | None] = mapped_column(String(80), nullable=True)
    shipping_gstin: Mapped[str | None] = mapped_column(String(30), nullable=True)
    reverse_charge: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false", nullable=False)
    transport_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    vehicle_number: Mapped[str | None] = mapped_column(String(40), nullable=True)
    eway_bill_no: Mapped[str | None] = mapped_column(String(40), nullable=True)
    # Corporate invoice header: buyer contact, PO date and e-invoice (IRN) details.
    billing_state: Mapped[str | None] = mapped_column(String(80), nullable=True)
    billing_phone: Mapped[str | None] = mapped_column(String(30), nullable=True)
    shipping_phone: Mapped[str | None] = mapped_column(String(30), nullable=True)
    po_date: Mapped[date | None] = mapped_column(nullable=True)
    irn: Mapped[str | None] = mapped_column(String(80), nullable=True)
    ack_no: Mapped[str | None] = mapped_column(String(40), nullable=True)
    ack_date: Mapped[date | None] = mapped_column(nullable=True)
    einvoice_qr: Mapped[str | None] = mapped_column(Text, nullable=True)
    seal_type: Mapped[str] = mapped_column(String(50), default="primary", nullable=False)
    subtotal: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    item_discount_total: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    invoice_discount_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    discount_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    cgst_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    sgst_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    igst_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    tax_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    round_off: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    total_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    paid_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(50), default="unpaid", nullable=False, index=True)
    payment_mode: Mapped[str | None] = mapped_column(String(50), nullable=True)
    reference_no: Mapped[str | None] = mapped_column(String(80), nullable=True)
    terms_and_conditions: Mapped[str | None] = mapped_column(Text, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text)
    signature_image: Mapped[str | None] = mapped_column(Text, nullable=True)
    gst_only: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    stock_posted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, default=None)
    cancel_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, default=None)

    project = relationship("Project")
    shareholder = relationship("ProjectShareholder")
    client = relationship("Client")
    # In the order they were entered; without this the database may return them in any order.
    items = relationship("BillItem", back_populates="bill", cascade="all, delete-orphan", order_by="BillItem.id")

    @hybrid_property
    def party_name(self) -> str:
        """Who the bill is for, as printed on it: the business, or the person when there is no business name."""
        return self.company_name or self.client_name

    @party_name.inplace.expression
    @classmethod
    def _party_name_sql(cls):
        return func.coalesce(func.nullif(cls.company_name, ""), cls.client_name)


class BillItem(Base):
    __tablename__ = "bill_items"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    bill_id: Mapped[int] = mapped_column(ForeignKey("bills.id", ondelete="CASCADE"), nullable=False, index=True)
    product_id: Mapped[int | None] = mapped_column(ForeignKey("material_master.id", ondelete="SET NULL"), nullable=True, index=True)
    description: Mapped[str] = mapped_column(String(255), nullable=False)
    hsn_code: Mapped[str | None] = mapped_column(String(50), default="")
    unit: Mapped[str] = mapped_column(String(30), default="pcs", nullable=False)
    quantity: Mapped[float] = mapped_column(Numeric(12, 3), default=1, nullable=False)
    rate: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    discount_percent: Mapped[float] = mapped_column(Numeric(5, 2), default=0, nullable=False)
    discount_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    tax_rate: Mapped[float] = mapped_column(Numeric(5, 2), default=0, nullable=False)
    cgst_rate: Mapped[float] = mapped_column(Numeric(5, 2), default=0, nullable=False)
    sgst_rate: Mapped[float] = mapped_column(Numeric(5, 2), default=0, nullable=False)
    igst_rate: Mapped[float] = mapped_column(Numeric(5, 2), default=0, nullable=False)
    cgst_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    sgst_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    igst_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)

    bill = relationship("Bill", back_populates="items")
    product = relationship("MaterialMaster")
