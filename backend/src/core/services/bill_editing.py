"""Rules for changing an invoice that is already saved."""

from __future__ import annotations

import hashlib
import json
from decimal import Decimal

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from src.core.services.calculation_service import q2, q3, to_decimal
from src.core.services.inventory_service import allow_negative_stock, apply_stock_movement, lock_products
from src.data.models.postgres.bill import Bill, BillItem
from src.data.models.postgres.bill_payment import BillPayment
from src.data.models.postgres.stock_movement import StockMovement

# These change without anyone editing the invoice (a payment, stock posting), so they are not part of its revision.
# previous_numbers only ever changes together with bill_number, which is.
_NOT_EDITED = {
    "id",
    "previous_numbers",
    "paid_amount",
    "status",
    "stock_posted",
    "cancelled_at",
    "cancel_reason",
    "deleted_at",
    "created_at",
}

_PARTICULARS = {
    "bill_number": "Number",
    "bill_date": "Date",
    "client_name": "Customer",
    "company_name": "Company name",
    "party_gstin": "Customer GSTIN",
    "place_of_supply": "Place of supply",
    "supply_type": "Supply type",
    "billing_address": "Billing address",
    "billing_city": "Billing city",
    "billing_pincode": "Billing PIN",
    "billing_state": "Billing state",
    "shipping_name": "Ship to name",
    "shipping_address": "Ship to address",
    "shipping_city": "Ship to city",
    "shipping_pincode": "Ship to PIN",
    "shipping_state": "Ship to state",
    "shipping_gstin": "Ship to GSTIN",
    "reverse_charge": "Reverse charge",
    "invoice_discount_amount": "Bill discount",
    "total_amount": "Total",
}
_OTHER_DETAILS = {
    "due_date": "Due date",
    "payment_mode": "Payment mode",
    "reference_no": "Reference",
    "po_date": "PO date",
    "billing_phone": "Phone",
    "shipping_phone": "Ship to phone",
    "transport_name": "Transport",
    "vehicle_number": "Vehicle",
    "eway_bill_no": "E-way bill",
    "irn": "IRN",
    "ack_no": "Ack no.",
    "ack_date": "Ack date",
    "notes": "Notes",
    "terms_and_conditions": "Terms",
}
_MONEY = {"invoice_discount_amount", "total_amount"}


def bill_revision(bill: Bill) -> str:
    """Changes whenever the invoice is edited, so a save based on an older copy can be refused."""
    fields = {c.name: getattr(bill, c.name) for c in Bill.__table__.columns if c.name not in _NOT_EDITED}
    items = [
        {c.name: getattr(item, c.name) for c in BillItem.__table__.columns if c.name != "bill_id"}
        for item in sorted(bill.items, key=lambda i: i.id)
    ]
    return hashlib.sha256(json.dumps([fields, items], default=str, sort_keys=True).encode()).hexdigest()[:32]


def _item_key(item: BillItem) -> tuple:
    return (
        item.product_id,
        item.description,
        item.hsn_code or "",
        item.unit,
        q3(to_decimal(item.quantity)),
        q2(to_decimal(item.rate)),
        q2(to_decimal(item.discount_amount)),
        q2(to_decimal(item.tax_rate)),
    )


def bill_snapshot(bill: Bill) -> dict:
    """What the invoice says now, to compare with what it says after the edit."""
    values = {}
    for field in (*_PARTICULARS, *_OTHER_DETAILS):
        value = getattr(bill, field)
        if field in _MONEY:
            value = q2(to_decimal(value))
        values[field] = value or None
    return {"values": values, "items": [_item_key(i) for i in bill.items]}


def _item_changes(before: list[tuple], after: list[tuple]) -> list[str]:
    def by_line(items: list[tuple]) -> dict[tuple, tuple[Decimal, Decimal]]:
        lines: dict[tuple, tuple[Decimal, Decimal]] = {}
        for product_id, description, _hsn, _unit, qty, rate, _disc, _tax in items:
            key = (product_id, description)
            lines[key] = (lines[key][0] + qty if key in lines else qty, rate)
        return lines

    old, new = by_line(before), by_line(after)
    changes = [f"removed {key[1]}" for key in old if key not in new]
    for key, (qty, rate) in new.items():
        if key not in old:
            changes.append(f"added {key[1]} × {qty.normalize():f} at ₹{rate:,.2f}")
            continue
        old_qty, old_rate = old[key]
        if qty != old_qty:
            changes.append(f"{key[1]} qty {old_qty.normalize():f} → {qty.normalize():f}")
        if rate != old_rate:
            changes.append(f"{key[1]} rate ₹{old_rate:,.2f} → ₹{rate:,.2f}")
    return changes or ["item details changed"]


def describe_changes(before: dict, after: dict) -> list[str]:
    changes = []
    for field, label in {**_PARTICULARS, **_OTHER_DETAILS}.items():
        old, new = before["values"][field], after["values"][field]
        if old == new:
            continue
        if field in _MONEY:
            old, new = f"₹{old or 0:,.2f}", f"₹{new or 0:,.2f}"
        changes.append(f"{label}: {old or 'blank'} → {new or 'blank'}")
    if before["items"] != after["items"]:
        changes.extend(_item_changes(before["items"], after["items"]))
    return changes


def check_einvoice_unchanged(irn: str | None, before: dict, after: dict) -> None:
    """The government portal holds a copy of an e-invoice that cannot be amended there."""
    if not irn:
        return
    changed = [
        label for field, label in _PARTICULARS.items() if before["values"][field] != after["values"][field]
    ]
    if before["items"] != after["items"]:
        changed.append("Items")
    if changed:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"This invoice has an e-invoice number (IRN), so these cannot be changed: {', '.join(changed)}. "
                "Cancel it and make a new invoice, or issue a credit note. If the IRN was typed by mistake, "
                "remove it and save first."
            ),
        )


def _stock_effect(items: list[BillItem], doc_type: str) -> dict[int, Decimal]:
    sign = 1 if doc_type == "credit_note" else -1
    effect: dict[int, Decimal] = {}
    for item in items:
        if item.product_id:
            effect[item.product_id] = effect.get(item.product_id, Decimal("0")) + sign * q3(to_decimal(item.quantity))
    return effect


def adjust_stock_for_edit(db: Session, bill: Bill, old_items: list[BillItem], user_id: int) -> None:
    """Posts only the difference per product, so an edit that leaves quantities alone never touches stock."""
    old, new = _stock_effect(old_items, bill.doc_type), _stock_effect(bill.items, bill.doc_type)
    costs = {i.product_id: i.rate for i in (*old_items, *bill.items) if i.product_id}
    allow_neg = allow_negative_stock(db)
    deltas = {
        product_id: new.get(product_id, Decimal("0")) - old.get(product_id, Decimal("0"))
        for product_id in sorted(old.keys() | new.keys())
    }
    deltas = {product_id: delta for product_id, delta in deltas.items() if delta}
    locked = lock_products(db, deltas)
    for product_id, delta in deltas.items():
        apply_stock_movement(
            db,
            product_id=product_id,
            movement_type="sale_edit",
            quantity_change=delta,
            unit_cost=costs[product_id],
            movement_date=bill.bill_date,
            reference_type="bill",
            reference_id=bill.id,
            reference_no=bill.bill_number,
            notes=f"Edited {bill.bill_number} · {bill.client_name}",
            created_by_id=user_id,
            # Putting goods back is always allowed, even when stock is already below zero.
            allow_neg=allow_neg or delta > 0,
            locked=locked,
        )


def renumber_bill(db: Session, bill: Bill, new_number: str) -> None:
    """Gives the invoice another number. The old one stays on record, so it is never handed out again."""
    old_number = bill.bill_number
    bill.previous_numbers = [*(bill.previous_numbers or []), old_number]
    bill.bill_number = new_number
    # Stock history and the notes the app wrote itself name the invoice, so they follow it.
    db.query(StockMovement).filter(
        StockMovement.reference_type == "bill", StockMovement.reference_id == bill.id
    ).update({"reference_no": new_number}, synchronize_session=False)
    for text in ("Initial payment on {}", "Payment for {}"):
        db.query(BillPayment).filter(
            BillPayment.bill_id == bill.id, BillPayment.notes == text.format(old_number)
        ).update({"notes": text.format(new_number)}, synchronize_session=False)


def move_payments_to_customer(db: Session, bill: Bill) -> None:
    """Customer balances add up payments by customer, so they follow the invoice."""
    db.query(BillPayment).filter(
        BillPayment.bill_id == bill.id, BillPayment.deleted_at.is_(None)
    ).update({"client_id": bill.client_id}, synchronize_session=False)
