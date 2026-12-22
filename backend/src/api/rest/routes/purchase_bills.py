from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session, selectinload

from src.api.rest.dependencies import get_db, require_any_permission, require_permission
from src.core.services.audit_service import log_action
from src.core.services.calculation_service import calculate_document_totals, q2, to_decimal
from src.core.services.inventory_service import (
    allow_negative_stock,
    apply_stock_movement,
    reverse_stock_movements_for_reference,
)
from src.data.models.postgres.purchase_bill import PurchaseBill, PurchaseBillItem, PurchaseBillPayment
from src.data.models.postgres.system_setting import SystemSetting
from src.data.models.postgres.user import User
from src.data.models.postgres.vendor_master import VendorMaster
from src.schemas.purchase_bill import (
    CancelDocumentRequest,
    PurchaseBillCreate,
    PurchaseBillResponse,
    PurchasePaymentCreate,
    PurchasePaymentResponse,
)
from src.utils.crud import get_or_404

router = APIRouter()


def _get_purchase_prefix(db: Session) -> str:
    setting = db.query(SystemSetting).filter(SystemSetting.key == "general_settings").first()
    if setting and isinstance(setting.value, dict):
        prefix = str(setting.value.get("purchase_prefix") or "").strip().upper()
        if prefix:
            return prefix
    return "PB"


def _generate_purchase_number(db: Session) -> str:
    year = datetime.now().year
    prefix = _get_purchase_prefix(db)
    count = int(db.query(func.count(PurchaseBill.id)).scalar() or 0) + 1
    while True:
        candidate = f"{prefix}-{year}-{count:04d}"
        if not db.query(PurchaseBill.id).filter(PurchaseBill.bill_number == candidate).first():
            return candidate
        count += 1


def _to_response(pb: PurchaseBill) -> PurchaseBillResponse:
    tot = q2(to_decimal(pb.total_amount))
    paid = q2(to_decimal(pb.paid_amount))
    bal = max(tot - paid, to_decimal("0"))
    res = PurchaseBillResponse.model_validate(pb)
    res.balance_amount = float(q2(bal))
    return res


@router.get("/", response_model=list[PurchaseBillResponse])
def list_purchase_bills(
    supplier_id: int | None = None,
    status_filter: str | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission("tab_purchase_bills", "purchase_create", "tab_inventory", "tab_finance", "finance_dashboard_view")),
):
    query = db.query(PurchaseBill).options(selectinload(PurchaseBill.items)).filter(PurchaseBill.deleted_at == None)
    if supplier_id is not None:
        query = query.filter(PurchaseBill.supplier_id == supplier_id)
    if status_filter and status_filter != "all":
        query = query.filter(PurchaseBill.status == status_filter)
    rows = query.order_by(PurchaseBill.purchase_date.desc(), PurchaseBill.id.desc()).all()
    return [_to_response(pb) for pb in rows]


@router.get("/payments", response_model=list[PurchasePaymentResponse])
def list_purchase_payments(
    supplier_id: int | None = None,
    bill_id: int | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission("tab_purchase_bills", "purchase_create", "purchase_payment_record", "tab_finance")),
):
    query = (
        db.query(PurchaseBillPayment, PurchaseBill)
        .join(PurchaseBill, PurchaseBill.id == PurchaseBillPayment.purchase_bill_id)
        .filter(PurchaseBillPayment.deleted_at == None, PurchaseBill.deleted_at == None, PurchaseBill.cancelled_at == None)
    )
    if supplier_id is not None:
        query = query.filter(PurchaseBillPayment.supplier_id == supplier_id)
    if bill_id is not None:
        query = query.filter(PurchaseBillPayment.purchase_bill_id == bill_id)
    rows = query.order_by(PurchaseBillPayment.payment_date.desc(), PurchaseBillPayment.id.desc()).all()
    return [
        PurchasePaymentResponse(
            id=p.id,
            purchase_bill_id=p.purchase_bill_id,
            bill_number=pb.bill_number,
            supplier_id=p.supplier_id,
            supplier_name=pb.supplier_name,
            payment_date=p.payment_date,
            amount=float(p.amount),
            payment_mode=p.payment_mode,
            reference_no=p.reference_no,
            notes=p.notes,
            created_at=p.created_at,
        )
        for p, pb in rows
    ]


@router.post("/", response_model=PurchaseBillResponse, status_code=status.HTTP_201_CREATED)
def create_purchase_bill(
    payload: PurchaseBillCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("purchase_create")),
):
    supplier = get_or_404(db, VendorMaster, payload.supplier_id)
    supplier_inv = (payload.supplier_invoice_no or "").strip() or None
    if supplier_inv:
        dup = (
            db.query(PurchaseBill.id)
            .filter(
                PurchaseBill.supplier_id == supplier.id,
                PurchaseBill.supplier_invoice_no == supplier_inv,
                PurchaseBill.deleted_at == None,
                PurchaseBill.cancelled_at == None,
            )
            .first()
        )
        if dup:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Supplier invoice '{supplier_inv}' is already recorded for this supplier",
            )

    custom_num = (payload.bill_number or "").strip()
    if custom_num:
        if db.query(PurchaseBill.id).filter(PurchaseBill.bill_number == custom_num).first():
            raise HTTPException(status_code=400, detail="Purchase bill number is already in use")
        bill_num = custom_num
    else:
        bill_num = _generate_purchase_number(db)

    calc = calculate_document_totals(
        raw_items=[
            {
                "product_id": i.product_id,
                "description": i.description,
                "hsn_code": i.hsn_code,
                "unit": i.unit,
                "quantity": i.quantity,
                "unit_price": i.purchase_price,
                "discount_percent": i.discount_percent,
                "discount_amount": i.discount_amount,
                "tax_rate": i.tax_rate,
            }
            for i in payload.items
        ],
        is_gst=payload.is_gst,
        supply_type=payload.supply_type,
        invoice_discount_amount=payload.discount_amount,
        round_off=payload.round_off,
        auto_round=payload.auto_round,
    )

    pb = PurchaseBill(
        bill_number=bill_num,
        supplier_invoice_no=supplier_inv,
        supplier_id=supplier.id,
        supplier_name=supplier.company_name or supplier.name,
        supplier_gstin=supplier.gst_number,
        place_of_supply=supplier.state,
        supply_type=(
            "inter_state"
            if (payload.supply_type or "").strip().lower().replace("-", "_") in {"interstate", "inter_state"}
            else "intra_state"
        ),
        is_gst=bool(payload.is_gst),
        purchase_date=payload.purchase_date,
        due_date=payload.due_date or payload.purchase_date,
        subtotal=float(calc.subtotal),
        item_discount_total=float(calc.item_discount_total),
        discount_amount=float(calc.invoice_discount_amount),
        cgst_amount=float(calc.cgst_amount),
        sgst_amount=float(calc.sgst_amount),
        igst_amount=float(calc.igst_amount),
        tax_amount=float(calc.tax_amount),
        round_off=float(calc.round_off),
        total_amount=float(calc.total_amount),
        paid_amount=0.0,
        status="unpaid",
        stock_posted=True,
        notes=payload.notes,
        created_by_id=user.id,
    )
    db.add(pb)
    db.flush()

    allow_neg = allow_negative_stock(db)
    for line in calc.lines:
        db.add(
            PurchaseBillItem(
                purchase_bill_id=pb.id,
                product_id=line.product_id,
                description=line.description,
                hsn_code=line.hsn_code,
                unit=line.unit,
                quantity=float(line.quantity),
                purchase_price=float(line.unit_price),
                discount_percent=float(line.discount_percent),
                discount_amount=float(line.discount_amount),
                tax_rate=float(line.tax_rate),
                cgst_rate=float(line.cgst_rate),
                sgst_rate=float(line.sgst_rate),
                igst_rate=float(line.igst_rate),
                cgst_amount=float(line.cgst_amount),
                sgst_amount=float(line.sgst_amount),
                igst_amount=float(line.igst_amount),
                amount=float(line.taxable_amount),
            )
        )
        if line.product_id:
            apply_stock_movement(
                db,
                product_id=line.product_id,
                movement_type="purchase",
                quantity_change=line.quantity,
                unit_cost=line.unit_price,
                movement_date=pb.purchase_date,
                reference_type="purchase_bill",
                reference_id=pb.id,
                reference_no=pb.bill_number,
                notes=f"Purchase from {pb.supplier_name}" + (f" (Inv: {supplier_inv})" if supplier_inv else ""),
                created_by_id=user.id,
                allow_neg=allow_neg,
            )

    db.commit()
    db.refresh(pb)
    log_action(
        db,
        user,
        "create",
        "purchase_bills",
        pb.id,
        details=f"Recorded purchase bill {pb.bill_number} from {pb.supplier_name} · ₹{float(pb.total_amount):,.2f}",
    )
    return _to_response(pb)


@router.post("/{bill_id}/record-payment", response_model=PurchasePaymentResponse)
def record_purchase_payment(
    bill_id: int,
    payload: PurchasePaymentCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("purchase_payment_record")),
):
    pb = db.query(PurchaseBill).filter(PurchaseBill.id == bill_id).with_for_update().first()
    if not pb:
        raise HTTPException(status_code=404, detail="Purchase bill not found")
    if pb.deleted_at is not None or pb.cancelled_at is not None:
        raise HTTPException(status_code=400, detail="Cannot pay a cancelled or deleted purchase bill")

    tot = q2(to_decimal(pb.total_amount))
    paid = q2(to_decimal(pb.paid_amount))
    new_amt = q2(to_decimal(payload.amount))
    if paid + new_amt > tot:
        raise HTTPException(
            status_code=400,
            detail=f"Payment exceeds remaining balance (₹{float(max(tot - paid, 0)):,.2f})",
        )

    pb.paid_amount = float(paid + new_amt)
    pb.status = "paid" if paid + new_amt >= tot and tot > 0 else "partial"
    db.add(pb)

    payment = PurchaseBillPayment(
        purchase_bill_id=pb.id,
        supplier_id=pb.supplier_id,
        payment_date=payload.payment_date,
        amount=float(new_amt),
        payment_mode=payload.payment_mode,
        reference_no=payload.reference_no,
        notes=payload.notes,
        created_by_id=user.id,
    )
    db.add(payment)
    db.commit()
    db.refresh(payment)
    log_action(
        db,
        user,
        "update",
        "purchase_bills",
        pb.id,
        details=f"Paid ₹{float(new_amt):,.2f} on purchase bill {pb.bill_number}",
    )
    return PurchasePaymentResponse(
        id=payment.id,
        purchase_bill_id=payment.purchase_bill_id,
        bill_number=pb.bill_number,
        supplier_id=payment.supplier_id,
        supplier_name=pb.supplier_name,
        payment_date=payment.payment_date,
        amount=float(payment.amount),
        payment_mode=payment.payment_mode,
        reference_no=payment.reference_no,
        notes=payment.notes,
        created_at=payment.created_at,
    )


@router.delete("/payments/{payment_id}", status_code=status.HTTP_204_NO_CONTENT)
def reverse_purchase_payment(
    payment_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("purchase_payment_record")),
):
    bill_id = db.query(PurchaseBillPayment.purchase_bill_id).filter(PurchaseBillPayment.id == payment_id).scalar()
    if bill_id is None:
        raise HTTPException(status_code=404, detail="Payment not found")
    # Lock the bill before the payment, the same order used when recording a payment.
    pb = db.query(PurchaseBill).filter(PurchaseBill.id == bill_id).with_for_update().one()
    payment = db.query(PurchaseBillPayment).filter(PurchaseBillPayment.id == payment_id).with_for_update().one()
    if payment.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Payment not found")

    paid = max(q2(to_decimal(pb.paid_amount)) - q2(to_decimal(payment.amount)), q2(to_decimal(0)))
    pb.paid_amount = float(paid)
    if pb.cancelled_at is None:
        tot = q2(to_decimal(pb.total_amount))
        pb.status = "paid" if paid >= tot and tot > 0 else ("partial" if paid > 0 else "unpaid")
    payment.deleted_at = datetime.utcnow()
    db.commit()
    log_action(
        db,
        user,
        "delete",
        "purchase_bill_payments",
        payment_id,
        details=f"Reversed payment ₹{float(payment.amount):,.2f} on purchase bill {pb.bill_number}",
    )


@router.post("/{bill_id}/cancel", response_model=PurchaseBillResponse)
def cancel_purchase_bill(
    bill_id: int,
    payload: CancelDocumentRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("purchase_cancel")),
):
    pb = db.query(PurchaseBill).filter(PurchaseBill.id == bill_id).with_for_update().first()
    if not pb or pb.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Purchase bill not found")
    if pb.cancelled_at is not None:
        raise HTTPException(status_code=400, detail="Purchase bill is already cancelled")
    paid = q2(
        to_decimal(
            db.query(func.sum(PurchaseBillPayment.amount))
            .filter(PurchaseBillPayment.purchase_bill_id == pb.id, PurchaseBillPayment.deleted_at == None)  # noqa: E711
            .scalar()
        )
    )
    if paid > 0:
        raise HTTPException(
            status_code=400,
            detail=(
                f"₹{paid:,.2f} has been paid on this purchase bill. Reverse the payment first, "
                "so the money is not lost from your records."
            ),
        )

    if pb.stock_posted:
        reverse_stock_movements_for_reference(
            db,
            reference_type="purchase_bill",
            reference_id=pb.id,
            reversal_movement_type="purchase_cancel",
            reference_no=pb.bill_number,
            notes=f"Cancelled purchase bill {pb.bill_number}: {payload.reason}",
            created_by_id=user.id,
        )

    pb.cancelled_at = datetime.utcnow()
    pb.cancel_reason = payload.reason
    pb.status = "cancelled"
    db.add(pb)
    db.commit()
    db.refresh(pb)
    log_action(
        db,
        user,
        "update",
        "purchase_bills",
        pb.id,
        details=f"Cancelled purchase bill {pb.bill_number} ({payload.reason})",
    )
    return _to_response(pb)
