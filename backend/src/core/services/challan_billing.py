"""Links delivery challans and invoices, whichever of the two is made first."""

from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy.orm import Session, selectinload

from src.core.services.calculation_service import q2
from src.core.services.challan_stock import release_challan_stock, take_challan_stock
from src.data.models.postgres.bill import Bill, BillItem
from src.data.models.postgres.delivery_challan import DeliveryChallan
from src.data.models.postgres.material_master import MaterialMaster
from src.schemas.delivery_challan import ChallanDraftResponse, ChallanInput, ChallanItemInput


TRANSPORT_MODES = {"road", "rail", "air", "ship", "courier", "hand delivery"}


def split_transport(value: str | None) -> tuple[str, str]:
    """An invoice keeps mode and transporter in one field, "Road · Transporter". See transport.ts in the app."""
    text = (value or "").strip()
    mode, separator, transporter = text.partition(" ·")
    if separator:
        return mode.strip(), transporter.strip()
    return (text, "") if text.lower() in TRANSPORT_MODES else ("", text)


def mark_challan_invoiced(db: Session, challan_id: int, bill: Bill, user_id: int) -> None:
    """Call before the invoice reduces stock: the challan's goods are put back for the invoice to take."""
    challan = db.query(DeliveryChallan).filter(DeliveryChallan.id == challan_id).with_for_update().first()
    if not challan or challan.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Delivery challan not found")
    if challan.status == "with_invoice":
        number = db.query(Bill.bill_number).filter(Bill.id == challan.converted_bill_id).scalar()
        raise HTTPException(
            status_code=400, detail=f"Delivery challan {challan.challan_number} is already billed on invoice {number}"
        )
    if challan.status != "open":
        raise HTTPException(
            status_code=400, detail=f"Delivery challan {challan.challan_number} is already {challan.status}"
        )
    if challan.reason == "sales_return":
        raise HTTPException(status_code=400, detail="A sales return challan cannot be turned into an invoice")
    release_challan_stock(
        db,
        challan,
        user_id,
        movement_type="challan_billed",
        notes=f"Now on invoice {bill.bill_number}",
        movement_date=bill.bill_date,
    )
    challan.status = "invoiced"
    challan.converted_bill_id = bill.id


def lock_challans_of_bill(db: Session, bill_id: int) -> list[DeliveryChallan]:
    return (
        db.query(DeliveryChallan)
        .filter(DeliveryChallan.converted_bill_id == bill_id, DeliveryChallan.status != "cancelled")
        .order_by(DeliveryChallan.id)
        .with_for_update()
        .all()
    )


def reopen_challans(db: Session, challans: list[DeliveryChallan], user_id: int) -> None:
    """The goods were still delivered when an invoice is cancelled, so its challans can be billed again.

    Call after the invoice has put its stock back: the open challans take their goods out again.
    """
    for challan in challans:
        challan.status = "open"
        challan.converted_bill_id = None
        if challan.deleted_at is None:
            take_challan_stock(db, challan, user_id, goods_already_left=True)


def check_bill_can_have_challan(bill: Bill | None) -> Bill:
    if not bill or bill.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Invoice not found")
    if bill.cancelled_at is not None:
        raise HTTPException(status_code=400, detail=f"Invoice {bill.bill_number} is cancelled")
    if bill.doc_type == "credit_note":
        raise HTTPException(status_code=400, detail="A credit note cannot be turned into a delivery challan")
    return bill


def _net_rate(item: BillItem) -> float:
    """The price after discounts, so the challan shows the value that was billed."""
    if not item.quantity or q2(Decimal(item.quantity) * Decimal(item.rate)) == item.amount:
        return float(item.rate)
    return float(q2(Decimal(item.amount) / Decimal(item.quantity)))


def challan_draft_from_bill(db: Session, bill_id: int) -> ChallanDraftResponse:
    bill = check_bill_can_have_challan(
        db.query(Bill).options(selectinload(Bill.items)).filter(Bill.id == bill_id).first()
    )
    product_ids = {item.product_id for item in bill.items if item.product_id}
    services = {
        product_id
        for (product_id,) in db.query(MaterialMaster.id).filter(
            MaterialMaster.id.in_(product_ids), MaterialMaster.item_type == "service"
        )
    }
    goods = [item for item in sorted(bill.items, key=lambda i: i.id) if item.product_id not in services]
    if not goods:
        raise HTTPException(status_code=400, detail=f"Invoice {bill.bill_number} has only services, so there are no goods to send")

    buyer = {}
    if bill.shipping_name or bill.shipping_address:
        buyer = {
            "buyer_same": False,
            "buyer_client_id": bill.client_id,
            "buyer_name": bill.company_name or bill.client_name,
            "buyer_address": bill.billing_address,
            "buyer_city": bill.billing_city,
            "buyer_pincode": bill.billing_pincode,
            "buyer_state": bill.billing_state or bill.place_of_supply,
            "buyer_gstin": bill.party_gstin,
            "buyer_phone": bill.billing_phone,
        }
        name = bill.shipping_name or bill.company_name or bill.client_name
        address, city, pincode = bill.shipping_address, bill.shipping_city, bill.shipping_pincode
        state, gstin, phone = bill.shipping_state, bill.shipping_gstin, bill.shipping_phone
    else:
        name = bill.company_name or bill.client_name
        address, city, pincode = bill.billing_address, bill.billing_city, bill.billing_pincode
        state, gstin, phone = bill.billing_state or bill.place_of_supply, bill.party_gstin, bill.billing_phone
    mode, transporter = split_transport(bill.transport_name)

    draft = ChallanInput(
        challan_date=bill.bill_date,
        order_ref_no=(bill.reference_no or "")[:50],
        order_date=bill.po_date,
        client_id=bill.client_id,
        consignee_name=name,
        consignee_address=address,
        consignee_city=city,
        consignee_pincode=pincode,
        consignee_state=state,
        consignee_gstin=gstin,
        consignee_phone=phone,
        **buyer,
        reason="sale",
        transport_mode=mode[:40] or None,
        transporter_name=transporter or None,
        vehicle_number=bill.vehicle_number,
        eway_bill_no=bill.eway_bill_no,
        charge_gst=bill.is_gst,
        supply_type="inter_state" if bill.supply_type == "inter_state" else "intra_state",
        remarks=f"Against invoice {bill.bill_number}",
        items=[
            ChallanItemInput(
                product_id=item.product_id,
                description=item.description,
                hsn_code=item.hsn_code or "",
                unit=item.unit,
                quantity=float(item.quantity),
                rate=_net_rate(item),
                tax_rate=float(item.tax_rate),
            )
            for item in goods
        ],
    )
    existing = (
        db.query(DeliveryChallan.challan_number)
        .filter(DeliveryChallan.converted_bill_id == bill.id, DeliveryChallan.status != "cancelled")
        .order_by(DeliveryChallan.id)
    )
    return ChallanDraftResponse(
        bill_id=bill.id,
        bill_number=bill.bill_number,
        draft=draft,
        existing_challans=[number for (number,) in existing],
        services_left_out=[item.description for item in bill.items if item.product_id in services],
    )
