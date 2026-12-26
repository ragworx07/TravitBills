from datetime import datetime

from sqlalchemy import Boolean, DateTime, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from src.data.clients.base_class import Base


class MaterialMaster(Base):
    __tablename__ = "material_master"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    supplier: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    unit: Mapped[str] = mapped_column(String(30), default="pcs", nullable=False)
    default_unit_cost: Mapped[float] = mapped_column(Numeric(10, 2), default=0, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    has_bundle_conversion: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    default_bundle_weight: Mapped[float | None] = mapped_column(Numeric(10, 2), nullable=True)

    sku: Mapped[str | None] = mapped_column(String(60), nullable=True, index=True)
    barcode: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    category: Mapped[str] = mapped_column(String(80), default="General", nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    item_type: Mapped[str] = mapped_column(String(20), default="goods", nullable=False)
    purchase_price: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    selling_price: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    mrp: Mapped[float | None] = mapped_column(Numeric(12, 2), nullable=True)
    tax_rate: Mapped[float] = mapped_column(Numeric(5, 2), default=18, nullable=False)
    hsn_code: Mapped[str | None] = mapped_column(String(20), nullable=True)
    opening_stock: Mapped[float] = mapped_column(Numeric(12, 3), default=0, nullable=False)
    current_stock: Mapped[float] = mapped_column(Numeric(12, 3), default=0, nullable=False)
    reorder_level: Mapped[float] = mapped_column(Numeric(12, 3), default=5, nullable=False)
    # A deleted product is always inactive too, so lists of active products leave it out by themselves.
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, default=None)


Product = MaterialMaster
