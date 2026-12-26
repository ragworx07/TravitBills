from __future__ import annotations

from collections.abc import Iterable
from datetime import date
from decimal import Decimal
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from src.core.services.calculation_service import q2, q3, to_decimal
from src.data.models.postgres.material_master import MaterialMaster
from src.data.models.postgres.stock_movement import StockMovement
from src.data.models.postgres.system_setting import SystemSetting


def allow_negative_stock(db: Session) -> bool:
    setting = db.query(SystemSetting).filter(SystemSetting.key == "general_settings").first()
    if setting and isinstance(setting.value, dict):
        return bool(setting.value.get("allow_negative_stock", False))
    return False


def lock_products(db: Session, product_ids: Iterable[int]) -> dict[int, MaterialMaster]:
    """Locks all products of a document in one query, with their latest stock.

    Always in the same order, so two documents saved at once cannot wait on each other's products.
    """
    ids = sorted(set(product_ids))
    if not ids:
        return {}
    rows = (
        db.query(MaterialMaster)
        .filter(MaterialMaster.id.in_(ids))
        .order_by(MaterialMaster.id)
        .with_for_update()
        .populate_existing()
        .all()
    )
    if deleted := next((product for product in rows if product.deleted_at is not None), None):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Product '{deleted.name}' was deleted. Remove it and choose another product.",
        )
    return {product.id: product for product in rows}


def apply_stock_movement(
    db: Session,
    *,
    product_id: int,
    movement_type: str,
    quantity_change: float | Decimal,
    unit_cost: float | Decimal = 0,
    movement_date: date | None = None,
    reference_type: str | None = None,
    reference_id: int | None = None,
    reference_no: str | None = None,
    notes: str | None = None,
    created_by_id: int | None = None,
    allow_neg: bool | None = None,
    locked: dict[int, MaterialMaster] | None = None,
) -> StockMovement | None:
    """Lock the product row, validate negative-stock policy, mutate stock, and record StockMovement.

    A document with many lines passes `locked`, from `lock_products`. Its changes are then written
    together at the next flush or commit instead of one line at a time.
    """
    delta = q3(to_decimal(quantity_change))
    if delta == Decimal("0"):
        return None

    product = (lock_products(db, [product_id]) if locked is None else locked).get(product_id)
    if not product:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Product #{product_id} not found")

    if getattr(product, "item_type", "goods") == "service":
        return None

    qty_before = q3(to_decimal(product.current_stock))
    qty_after = q3(qty_before + delta)

    is_neg_allowed = allow_neg if allow_neg is not None else allow_negative_stock(db)
    if qty_after < Decimal("0") and not is_neg_allowed:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Insufficient stock for '{product.name}' (Available: {float(qty_before):g} {product.unit}, "
                f"Requested deduction: {abs(float(delta)):g} {product.unit})."
            ),
        )

    product.current_stock = float(qty_after)
    db.add(product)

    movement = StockMovement(
        product_id=product.id,
        movement_type=movement_type,
        quantity_change=float(delta),
        quantity_before=float(qty_before),
        quantity_after=float(qty_after),
        unit_cost=float(q2(to_decimal(unit_cost))),
        reference_type=reference_type,
        reference_id=reference_id,
        reference_no=reference_no,
        movement_date=movement_date or date.today(),
        notes=notes,
        created_by_id=created_by_id,
    )
    db.add(movement)
    if locked is None:
        db.flush()
    return movement


def reverse_stock_movements_for_reference(
    db: Session,
    *,
    reference_type: str,
    reference_id: int,
    reversal_movement_type: str,
    reference_no: str,
    movement_date: date | None = None,
    notes: str | None = None,
    created_by_id: int | None = None,
) -> None:
    """Append reversal stock movements for a cancelled or edited bill/purchase without deleting history."""
    prior_movements = (
        db.query(StockMovement)
        .filter(
            StockMovement.reference_type.in_([reference_type, f"{reference_type}_reversal"]),
            StockMovement.reference_id == reference_id,
        )
        .order_by(StockMovement.id.asc())
        .all()
    )
    if not prior_movements:
        return

    # Aggregate net posted delta per product for this reference
    net_by_product: dict[int, tuple[Decimal, Decimal]] = {}
    for mov in prior_movements:
        delta = to_decimal(mov.quantity_change)
        cost = to_decimal(mov.unit_cost)
        prev_delta, _ = net_by_product.get(mov.product_id, (Decimal("0"), cost))
        net_by_product[mov.product_id] = (prev_delta + delta, cost)

    locked = lock_products(db, (product_id for product_id, (net_delta, _) in net_by_product.items() if net_delta))
    allow_neg = allow_negative_stock(db)
    for product_id, (net_delta, cost) in net_by_product.items():
        if net_delta == Decimal("0"):
            continue
        apply_stock_movement(
            db,
            product_id=product_id,
            movement_type=reversal_movement_type,
            quantity_change=-net_delta,
            unit_cost=cost,
            movement_date=movement_date or date.today(),
            reference_type=f"{reference_type}_reversal",
            reference_id=reference_id,
            reference_no=reference_no,
            notes=notes or f"Stock reversal for {reference_no}",
            created_by_id=created_by_id,
            allow_neg=allow_neg,
            locked=locked,
        )
