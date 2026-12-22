"""Keeps a delivery challan's status in step with the invoice made from it."""

from fastapi import HTTPException
from sqlalchemy.orm import Session

from src.data.models.postgres.bill import Bill
from src.data.models.postgres.delivery_challan import DeliveryChallan


def mark_challan_invoiced(db: Session, challan_id: int, bill: Bill) -> None:
    challan = db.query(DeliveryChallan).filter(DeliveryChallan.id == challan_id).with_for_update().first()
    if not challan or challan.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Delivery challan not found")
    if challan.status != "open":
        raise HTTPException(
            status_code=400, detail=f"Delivery challan {challan.challan_number} is already {challan.status}"
        )
    if challan.reason == "sales_return":
        raise HTTPException(status_code=400, detail="A sales return challan cannot be turned into an invoice")
    challan.status = "invoiced"
    challan.converted_bill_id = bill.id


def reopen_challans_for_bill(db: Session, bill_id: int) -> None:
    """The goods were still delivered when an invoice is cancelled, so its challan can be billed again."""
    db.query(DeliveryChallan).filter(DeliveryChallan.converted_bill_id == bill_id).update(
        {"status": "open", "converted_bill_id": None}, synchronize_session=False
    )
