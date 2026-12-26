"""What still refers to a product or a customer. One with any history is never deleted, only made inactive."""

from fastapi import HTTPException, status
from sqlalchemy import cast, func, or_, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Session

from src.core.services.calculation_service import q2, to_decimal
from src.data.models.postgres.bill import Bill, BillItem
from src.data.models.postgres.client import Client
from src.data.models.postgres.delivery_challan import DeliveryChallan
from src.data.models.postgres.letter import Letter
from src.data.models.postgres.material_master import MaterialMaster
from src.data.models.postgres.project import Project
from src.data.models.postgres.purchase_bill import PurchaseBillItem
from src.data.models.postgres.quotation import Quotation
from src.data.models.postgres.stock_movement import StockMovement


def _json_has(column, part: dict):
    return cast(column, JSONB).contains(part)


def _count(what, *where):
    return select(func.count(what.distinct())).where(*where).scalar_subquery()


def _in_words(db: Session, counts: dict[str, object]) -> list[str]:
    """All counts in one query. Cancelled and deleted documents count too, as they are still on record."""
    found = db.execute(select(*counts.values())).one()
    return [f"{n} {name if n == 1 else name + 's'}" for name, n in zip(counts, found, strict=True) if n]


def _refuse(name: str, parts: list[str]) -> None:
    used = parts[0] if len(parts) == 1 else f"{', '.join(parts[:-1])} and {parts[-1]}"
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail=f"{name} has {used} on record (cancelled and deleted ones count too), so it cannot be deleted. Make it inactive instead: it stays on those records but is no longer offered on new ones.",
    )


def check_product_unused(db: Session, product: MaterialMaster) -> None:
    item = {"items": [{"product_id": product.id}]}
    parts = _in_words(
        db,
        {
            "invoice": _count(BillItem.bill_id, BillItem.product_id == product.id),
            "purchase bill": _count(PurchaseBillItem.purchase_bill_id, PurchaseBillItem.product_id == product.id),
            "quotation": _count(Quotation.id, _json_has(Quotation.payload, item)),
            "delivery challan": _count(DeliveryChallan.id, _json_has(DeliveryChallan.document, item)),
            "stock change": _count(
                StockMovement.id,
                StockMovement.product_id == product.id,
                # The stock typed in when the product was added is not history. Everything else is, also when
                # the product was later taken off the bill it moved for.
                StockMovement.movement_type != "opening",
            ),
        },
    )
    if parts:
        _refuse(product.name, parts)


def check_customer_unused(db: Session, client: Client) -> None:
    parts = _in_words(
        db,
        {
            "invoice": _count(Bill.id, Bill.client_id == client.id),
            "quotation": _count(Quotation.id, Quotation.client_id == client.id),
            "delivery challan": _count(
                DeliveryChallan.id,
                or_(
                    DeliveryChallan.client_id == client.id,
                    _json_has(DeliveryChallan.document, {"buyer_client_id": client.id}),
                ),
            ),
            "letter": _count(Letter.id, Letter.client_id == client.id),
            "project": _count(Project.id, Project.client_id == client.id),
        },
    )
    if opening := q2(to_decimal(client.opening_balance)):
        parts.append(f"an opening balance of ₹{opening:,.2f}")
    if parts:
        _refuse(client.display_name, parts)
