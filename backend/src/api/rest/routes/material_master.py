from datetime import date
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from src.api.rest.dependencies import get_current_user, require_any_permission, require_permission
from src.core.services.audit_service import log_action
from src.core.services.calculation_service import q2, q3, to_decimal
from src.core.services.inventory_service import apply_stock_movement
from src.data.clients.session import get_db
from src.data.models.postgres.material_master import MaterialMaster
from src.data.models.postgres.stock_movement import StockMovement
from src.data.models.postgres.user import User
from src.schemas.material_master import (
    InventoryDashboardResponse,
    ProductBase,
    ProductResponse,
    StockAdjustmentRequest,
    StockMovementResponse,
)
from src.utils.crud import get_or_404

router = APIRouter()

VALID_ADJUSTMENT_TYPES = {"adjustment_in", "adjustment_out", "purchase", "sale", "sale_return", "purchase_return"}


def _next_sku(db: Session) -> str:
    count = int(db.query(func.count(MaterialMaster.id)).scalar() or 0) + 1
    while True:
        candidate = f"SKU-{count:04d}"
        if not db.query(MaterialMaster.id).filter(MaterialMaster.sku == candidate).first():
            return candidate
        count += 1


def _movement_to_response(mov: StockMovement, prod: MaterialMaster) -> StockMovementResponse:
    return StockMovementResponse(
        id=mov.id,
        product_id=mov.product_id,
        product_name=prod.name,
        product_sku=prod.sku,
        unit=prod.unit,
        movement_type=mov.movement_type,
        quantity_change=float(mov.quantity_change),
        quantity_before=float(mov.quantity_before),
        quantity_after=float(mov.quantity_after),
        unit_cost=float(mov.unit_cost or 0),
        reference_type=mov.reference_type,
        reference_id=mov.reference_id,
        reference_no=mov.reference_no,
        movement_date=mov.movement_date,
        notes=mov.notes,
        created_at=mov.created_at,
    )


@router.get("/dashboard", response_model=InventoryDashboardResponse)
async def get_inventory_dashboard(
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission("tab_inventory", "tab_products", "tab_stock", "tab_billing")),
):
    all_products = db.query(MaterialMaster).order_by(MaterialMaster.name.asc()).all()
    active_products = [p for p in all_products if p.active]
    inactive_products = [p for p in all_products if not p.active]
    goods = [p for p in active_products if (p.item_type or "goods") == "goods"]
    services = [p for p in active_products if p.item_type == "service"]

    total_qty = to_decimal("0")
    valuation = to_decimal("0")
    low_stock: list[ProductResponse] = []
    out_of_stock: list[ProductResponse] = []

    for p in goods:
        qty = to_decimal(p.current_stock)
        reorder = to_decimal(p.reorder_level)
        cost = to_decimal(p.purchase_price if to_decimal(p.purchase_price) > 0 else p.default_unit_cost)
        if qty > 0:
            total_qty += qty
            valuation += qty * cost
        if qty <= 0:
            out_of_stock.append(ProductResponse.model_validate(p))
        elif qty <= reorder:
            low_stock.append(ProductResponse.model_validate(p))

    mov_rows = (
        db.query(StockMovement, MaterialMaster)
        .join(MaterialMaster, MaterialMaster.id == StockMovement.product_id)
        .order_by(StockMovement.movement_date.desc(), StockMovement.id.desc())
        .limit(20)
        .all()
    )

    return InventoryDashboardResponse(
        total_active_products=len(active_products),
        total_inactive_products=len(inactive_products),
        goods_count=len(goods),
        services_count=len(services),
        total_stock_quantity=float(q3(total_qty)),
        inventory_valuation=float(q2(valuation)),
        low_stock_count=len(low_stock),
        out_of_stock_count=len(out_of_stock),
        low_stock_products=low_stock[:20],
        out_of_stock_products=out_of_stock[:20],
        recent_movements=[_movement_to_response(m, p) for m, p in mov_rows],
    )


@router.get("/", response_model=list[ProductResponse])
async def list_products(
    include_inactive: bool = False,
    search: str | None = None,
    category: str | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(
        require_any_permission(
            "tab_inventory",
            "tab_products",
            "tab_stock",
            "tab_billing",
            "bill_create",
            "purchase_create",
            "product_manage",
        )
    ),
):
    query = db.query(MaterialMaster)
    if not include_inactive:
        query = query.filter(MaterialMaster.active == True)  # noqa: E712
    if category:
        query = query.filter(MaterialMaster.category == category)
    if search and search.strip():
        term = f"%{search.strip()}%"
        query = query.filter(
            MaterialMaster.name.ilike(term)
            | MaterialMaster.sku.ilike(term)
            | MaterialMaster.barcode.ilike(term)
            | MaterialMaster.hsn_code.ilike(term)
        )
    return query.order_by(MaterialMaster.name.asc(), MaterialMaster.id.asc()).all()


@router.get("/movements", response_model=list[StockMovementResponse])
async def list_stock_movements(
    product_id: int | None = None,
    movement_type: str | None = None,
    limit: int = 200,
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission("tab_inventory", "tab_stock", "stock_adjust")),
):
    query = db.query(StockMovement, MaterialMaster).join(MaterialMaster, MaterialMaster.id == StockMovement.product_id)
    if product_id is not None:
        query = query.filter(StockMovement.product_id == product_id)
    if movement_type and movement_type != "all":
        query = query.filter(StockMovement.movement_type == movement_type)
    rows = query.order_by(StockMovement.movement_date.desc(), StockMovement.id.desc()).limit(min(max(limit, 1), 500)).all()
    return [_movement_to_response(mov, prod) for mov, prod in rows]


@router.post("/", response_model=ProductResponse, status_code=status.HTTP_201_CREATED)
async def create_product(
    payload: ProductBase,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("product_manage")),
):
    data = payload.model_dump()
    data["name"] = data["name"].strip()
    existing_name = db.query(MaterialMaster).filter(MaterialMaster.name == data["name"]).first()
    if existing_name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Product '{data['name']}' already exists")
    purchase_price = float(q2(to_decimal(data.get("purchase_price") if data.get("purchase_price") is not None else data.get("default_unit_cost"))))
    data["purchase_price"] = purchase_price
    data["default_unit_cost"] = purchase_price

    if not data.get("sku") or not str(data["sku"]).strip():
        data["sku"] = _next_sku(db)
    else:
        data["sku"] = str(data["sku"]).strip()

    item_type = (data.get("item_type") or "goods").strip().lower()
    if item_type not in {"goods", "service"}:
        item_type = "goods"
    data["item_type"] = item_type

    opening_stock = float(q3(to_decimal(data.get("opening_stock"))))
    data["current_stock"] = opening_stock if item_type == "goods" else 0.0
    if item_type == "service":
        data["opening_stock"] = 0.0

    product = MaterialMaster(**data)
    db.add(product)
    db.flush()

    if item_type == "goods" and opening_stock > 0:
        db.add(
            StockMovement(
                product_id=product.id,
                movement_type="opening",
                quantity_change=opening_stock,
                quantity_before=0.0,
                quantity_after=opening_stock,
                unit_cost=purchase_price,
                reference_type="opening",
                reference_id=product.id,
                reference_no=product.sku,
                movement_date=date.today(),
                notes="Opening stock balance",
                created_by_id=user.id,
            )
        )

    db.commit()
    db.refresh(product)
    log_action(db, user, "create", "material_master", product.id, details=f"Added product {product.name} ({product.sku})")
    return product


@router.put("/{product_id}", response_model=ProductResponse)
async def update_product(
    product_id: int,
    payload: ProductBase,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("product_manage")),
):
    product = get_or_404(db, MaterialMaster, product_id)
    data = payload.model_dump()
    data["name"] = data["name"].strip()
    existing_name = (
        db.query(MaterialMaster)
        .filter(MaterialMaster.name == data["name"], MaterialMaster.id != product_id)
        .first()
    )
    if existing_name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Product '{data['name']}' already exists")
    purchase_price = float(q2(to_decimal(data.get("purchase_price") if data.get("purchase_price") is not None else data.get("default_unit_cost"))))
    data["purchase_price"] = purchase_price
    data["default_unit_cost"] = purchase_price
    if not data.get("sku") or not str(data["sku"]).strip():
        data["sku"] = product.sku or _next_sku(db)
    # Never let a master edit silently overwrite live stock; stock changes via stock movements
    data["current_stock"] = float(product.current_stock or 0)
    data["opening_stock"] = float(product.opening_stock or 0)

    for key, value in data.items():
        setattr(product, key, value)
    db.add(product)
    db.commit()
    db.refresh(product)
    log_action(db, user, "update", "material_master", product.id, details=f"Updated product {product.name}")
    return product


@router.patch("/{product_id}/toggle-active", response_model=ProductResponse)
async def toggle_product_active(
    product_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("product_toggle_active")),
):
    product = get_or_404(db, MaterialMaster, product_id)
    product.active = not bool(product.active)
    db.add(product)
    db.commit()
    db.refresh(product)
    state_label = "Activated" if product.active else "Deactivated"
    log_action(db, user, "update", "material_master", product.id, details=f"{state_label} product {product.name}")
    return product


@router.post("/{product_id}/adjust-stock", response_model=StockMovementResponse, status_code=status.HTTP_201_CREATED)
async def adjust_product_stock(
    product_id: int,
    payload: StockAdjustmentRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("stock_adjust")),
):
    product = get_or_404(db, MaterialMaster, product_id)
    if product.item_type == "service":
        raise HTTPException(status_code=400, detail="Service items do not track physical stock")
    mov_type = (payload.movement_type or "adjustment_in").strip().lower()
    if mov_type not in VALID_ADJUSTMENT_TYPES:
        raise HTTPException(status_code=400, detail="Invalid stock movement type")

    is_in = mov_type in {"adjustment_in", "purchase", "sale_return"}
    delta = to_decimal(payload.quantity) if is_in else -to_decimal(payload.quantity)

    mov = apply_stock_movement(
        db,
        product_id=product.id,
        movement_type=mov_type,
        quantity_change=delta,
        unit_cost=payload.unit_cost or product.purchase_price or 0,
        movement_date=payload.movement_date or date.today(),
        reference_type="manual_adjustment",
        reference_no=payload.reference_no,
        notes=payload.notes,
        created_by_id=user.id,
    )
    db.commit()
    db.refresh(mov)
    db.refresh(product)
    log_action(
        db,
        user,
        "update",
        "stock_movements",
        mov.id,
        details=f"Stock {mov_type} for {product.name}: {float(delta):+g} {product.unit}",
    )
    return _movement_to_response(mov, product)


@router.delete("/{product_id}", status_code=status.HTTP_204_NO_CONTENT)
async def deactivate_product(
    product_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("product_toggle_active")),
):
    product = get_or_404(db, MaterialMaster, product_id)
    product.active = False
    db.add(product)
    db.commit()
    log_action(db, user, "delete", "material_master", product.id, details=f"Deactivated product {product.name}")
