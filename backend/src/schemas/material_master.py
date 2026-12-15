from datetime import date, datetime
from pydantic import BaseModel, Field

from src.schemas.common import ORMModel


class ProductBase(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    sku: str | None = None
    barcode: str | None = None
    category: str = "General"
    description: str | None = None
    supplier: str = ""
    unit: str = "pcs"
    item_type: str = "goods"
    purchase_price: float = Field(default=0, ge=0)
    selling_price: float = Field(default=0, ge=0)
    mrp: float | None = Field(default=None, ge=0)
    tax_rate: float = Field(default=18, ge=0, le=100)
    hsn_code: str | None = None
    opening_stock: float = Field(default=0, ge=0)
    current_stock: float | None = None
    reorder_level: float = Field(default=5, ge=0)
    active: bool = True
    default_unit_cost: float | None = Field(default=None, ge=0)
    has_bundle_conversion: bool = False
    default_bundle_weight: float | None = Field(default=None, ge=0)


class ProductResponse(ProductBase, ORMModel):
    id: int
    purchase_price: float = 0
    current_stock: float = 0
    default_unit_cost: float = 0


MaterialMasterBase = ProductBase
MaterialMasterResponse = ProductResponse


class StockAdjustmentRequest(BaseModel):
    movement_type: str = Field(default="adjustment_in")
    quantity: float = Field(gt=0)
    unit_cost: float = Field(default=0, ge=0)
    movement_date: date | None = None
    reference_no: str | None = None
    notes: str | None = None


class StockMovementResponse(ORMModel):
    id: int
    product_id: int
    product_name: str | None = None
    product_sku: str | None = None
    unit: str | None = None
    movement_type: str
    quantity_change: float
    quantity_before: float
    quantity_after: float
    unit_cost: float
    reference_type: str | None = None
    reference_id: int | None = None
    reference_no: str | None = None
    movement_date: date
    notes: str | None = None
    created_at: datetime


class InventoryDashboardResponse(BaseModel):
    total_active_products: int = 0
    total_inactive_products: int = 0
    goods_count: int = 0
    services_count: int = 0
    total_stock_quantity: float = 0
    inventory_valuation: float = 0
    low_stock_count: int = 0
    out_of_stock_count: int = 0
    low_stock_products: list[ProductResponse] = Field(default_factory=list)
    out_of_stock_products: list[ProductResponse] = Field(default_factory=list)
    recent_movements: list[StockMovementResponse] = Field(default_factory=list)
