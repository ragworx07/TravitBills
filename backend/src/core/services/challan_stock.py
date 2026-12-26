"""Stock taken out by delivery challans.

An open challan holds its goods out of stock. An invoice made from it takes the stock over, so the
goods are never deducted twice. A challan made from an invoice holds nothing: the invoice already did.
"""

from datetime import date
from decimal import Decimal

from sqlalchemy import func
from sqlalchemy.orm import Session

from src.core.services.calculation_service import q3, to_decimal
from src.core.services.inventory_service import allow_negative_stock, apply_stock_movement, lock_products
from src.data.models.postgres.delivery_challan import DeliveryChallan
from src.data.models.postgres.stock_movement import StockMovement

REFERENCE = "delivery_challan"


def _set_stock(
    db: Session,
    challan: DeliveryChallan,
    wanted: dict[int, Decimal],
    *,
    movement_type: str,
    notes: str,
    user_id: int,
    movement_date: date | None = None,
    goods_already_left: bool = False,
) -> None:
    """Posts only the difference per product, so saving a challan again without new quantities moves nothing."""
    # This session does not flush by itself, and locking a product reads it again from the database. So stock
    # changed earlier in the same save is written first here, and what changes here is written before returning.
    db.flush()
    posted = {
        product_id: to_decimal(total)
        for product_id, total in db.query(StockMovement.product_id, func.sum(StockMovement.quantity_change))
        .filter(StockMovement.reference_type == REFERENCE, StockMovement.reference_id == challan.id)
        .group_by(StockMovement.product_id)
    }
    deltas = {
        product_id: wanted.get(product_id, Decimal("0")) - posted.get(product_id, Decimal("0"))
        for product_id in sorted(wanted.keys() | posted.keys())
    }
    deltas = {product_id: delta for product_id, delta in deltas.items() if delta}
    if not deltas:
        return
    rates = {item["product_id"]: item["rate"] for item in challan.document["items"] if item.get("product_id")}
    locked = lock_products(db, deltas)
    allow_neg = goods_already_left or allow_negative_stock(db)
    for product_id, delta in deltas.items():
        if goods_already_left and product_id not in locked:
            continue  # The product was deleted since, so there is no stock left to keep.
        apply_stock_movement(
            db,
            product_id=product_id,
            movement_type=movement_type,
            quantity_change=delta,
            unit_cost=rates.get(product_id, 0),
            movement_date=movement_date or challan.challan_date,
            reference_type=REFERENCE,
            reference_id=challan.id,
            reference_no=challan.challan_number,
            notes=notes,
            created_by_id=user_id,
            # Putting goods back is always allowed, even when stock is already below zero.
            allow_neg=allow_neg or delta > 0,
            locked=locked,
        )
    db.flush()


def take_challan_stock(
    db: Session,
    challan: DeliveryChallan,
    user_id: int,
    *,
    movement_type: str = "challan",
    goods_already_left: bool = False,
) -> None:
    """Takes the goods on the challan out of stock, or corrects what it took before."""
    wanted: dict[int, Decimal] = {}
    for item in challan.document["items"]:
        if product_id := item.get("product_id"):
            wanted[product_id] = wanted.get(product_id, Decimal("0")) - q3(to_decimal(item["quantity"]))
    _set_stock(
        db,
        challan,
        wanted,
        movement_type=movement_type,
        notes=f"Delivery challan · {challan.consignee_name}",
        user_id=user_id,
        goods_already_left=goods_already_left,
    )
    challan.stock_posted = True


def release_challan_stock(
    db: Session, challan: DeliveryChallan, user_id: int, *, movement_type: str, notes: str, movement_date: date | None = None
) -> None:
    """Puts back whatever the challan took. Does nothing for one that never took any."""
    if not challan.stock_posted:
        return
    _set_stock(
        db,
        challan,
        {},
        movement_type=movement_type,
        notes=notes,
        user_id=user_id,
        movement_date=movement_date or date.today(),
    )
    challan.stock_posted = False
