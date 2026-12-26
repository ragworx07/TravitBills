"""Delivery challans: goods sent out under Rule 55. They reduce stock but never count as sales.

Revenue changes only with an invoice: one made from the challan, which also takes over its stock, or the one the
challan was made from, which had already reduced it.
"""

import re
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import Integer, and_, cast, func, or_, select, true
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, defer

from src.api.rest.dependencies import get_current_user, require_any_permission, require_permission
from src.core.services.audit_service import log_action
from src.core.services.calculation_service import calculate_document_totals
from src.core.services.challan_billing import challan_draft_from_bill, check_bill_can_have_challan
from src.core.services.challan_stock import release_challan_stock, take_challan_stock
from src.data.clients.session import get_db
from src.data.models.postgres.bill import Bill
from src.data.models.postgres.client import Client
from src.data.models.postgres.delivery_challan import DeliveryChallan
from src.data.models.postgres.system_setting import SystemSetting
from src.data.models.postgres.user import User
from src.schemas.delivery_challan import (
    ChallanCancelRequest,
    ChallanCreate,
    ChallanDraftResponse,
    ChallanInput,
    ChallanListItem,
    ChallanResponse,
    NextChallanNumberResponse,
    PagedChallansResponse,
)
from src.utils.crud import get_or_404

router = APIRouter()

READ_PERMISSIONS = ("tab_billing", "tab_all_bills", "bill_create", "bill_print")
MAX_TOTAL = 9_999_999_999.99
NUMBER_ATTEMPTS = 5


def _next_number(db: Session) -> str:
    setting = db.query(SystemSetting).filter(SystemSetting.key == "general_settings").first()
    cfg = setting.value if setting and isinstance(setting.value, dict) else {}
    prefix = str(cfg.get("challan_prefix") or "DC").strip().upper()
    stem = f"{prefix}-{datetime.now().year}-"
    # Highest number in this year's series, so a gap or a number typed by hand is never reused.
    last = (
        db.query(func.max(cast(func.substr(DeliveryChallan.challan_number, len(stem) + 1), Integer)))
        .filter(DeliveryChallan.challan_number.regexp_match(f"^{re.escape(stem)}[0-9]{{1,8}}$"))
        .scalar()
    )
    return f"{stem}{(last or 0) + 1:04d}"


def _document(db: Session, payload: ChallanInput, number: str) -> dict:
    """The challan as stored: the entry plus server-calculated amounts."""
    for client_id in {payload.client_id, payload.buyer_client_id} - {None}:
        get_or_404(db, Client, client_id)
    calc = calculate_document_totals(
        raw_items=[item.model_dump() for item in payload.items],
        is_gst=payload.charge_gst,
        supply_type=payload.supply_type,
    )
    if calc.total_amount > MAX_TOTAL:
        raise HTTPException(status_code=400, detail="The challan total is too large")
    document = payload.model_dump(mode="json", include=set(ChallanInput.model_fields))
    document["challan_number"] = number
    for item, line in zip(document["items"], calc.lines, strict=True):
        item["amount"] = float(line.taxable_amount)
    document.update(
        taxable_amount=float(calc.subtotal),
        cgst_amount=float(calc.cgst_amount),
        sgst_amount=float(calc.sgst_amount),
        igst_amount=float(calc.igst_amount),
        total_amount=float(calc.total_amount),
    )
    return document


def _apply(challan: DeliveryChallan, payload: ChallanInput, document: dict) -> None:
    challan.challan_number = document["challan_number"]
    challan.challan_date = payload.challan_date
    challan.order_ref_no = payload.order_ref_no
    challan.client_id = payload.client_id
    challan.consignee_name = payload.consignee_name
    challan.reason = payload.reason
    challan.total_amount = document["total_amount"]
    challan.document = document


def _flush_number(db: Session, challan: DeliveryChallan) -> bool:
    """Writes the challan; False when its number was taken in the meantime."""
    try:
        with db.begin_nested():
            db.add(challan)
            db.flush()
    except IntegrityError as exc:
        if "challan_number" not in str(exc.orig):
            raise
        return False
    return True


def _number_taken() -> HTTPException:
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This challan number is already in use")


def _response(db: Session, challan: DeliveryChallan) -> ChallanResponse:
    res = ChallanResponse.model_validate(challan)
    if challan.converted_bill_id:
        res.converted_bill_number = db.query(Bill.bill_number).filter(Bill.id == challan.converted_bill_id).scalar()
    return res


def _get_editable(db: Session, challan_id: int) -> DeliveryChallan:
    challan = db.query(DeliveryChallan).filter(DeliveryChallan.id == challan_id).with_for_update().first()
    if not challan or challan.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Delivery challan not found")
    if challan.status not in ("open", "with_invoice"):
        raise HTTPException(status_code=400, detail=f"Delivery challan {challan.challan_number} is already {challan.status}")
    return challan


@router.get("", response_model=PagedChallansResponse)
def list_challans(
    search: str | None = Query(default=None, max_length=100),
    status_filter: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission(*READ_PERMISSIONS)),
):
    filters = []
    if status_filter and status_filter != "all":
        filters.append(DeliveryChallan.status == status_filter)
    if search and search.strip():
        term = search.strip()
        filters.append(
            or_(
                DeliveryChallan.challan_number.icontains(term, autoescape=True),
                DeliveryChallan.consignee_name.icontains(term, autoescape=True),
                DeliveryChallan.order_ref_no.icontains(term, autoescape=True),
                DeliveryChallan.converted_bill_id.in_(
                    select(Bill.id).where(Bill.bill_number.icontains(term, autoescape=True))
                ),
            )
        )
    not_deleted = DeliveryChallan.deleted_at.is_(None)
    is_open = DeliveryChallan.status == "open"
    # All three figures in one trip to the database.
    open_count, open_value, total = (
        db.query(
            func.count(DeliveryChallan.id).filter(is_open),
            func.coalesce(func.sum(DeliveryChallan.total_amount).filter(is_open), 0),
            func.count(DeliveryChallan.id).filter(and_(true(), *filters)),
        )
        .filter(not_deleted)
        .one()
    )
    # The full document stays in the database: the list only needs the columns.
    rows = (
        db.query(DeliveryChallan, Bill.bill_number)
        .options(defer(DeliveryChallan.document))
        .outerjoin(Bill, Bill.id == DeliveryChallan.converted_bill_id)
        .filter(not_deleted, *filters)
        .order_by(DeliveryChallan.challan_date.desc(), DeliveryChallan.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    items = []
    for challan, bill_number in rows:
        item = ChallanListItem.model_validate(challan)
        item.converted_bill_number = bill_number
        items.append(item)
    return PagedChallansResponse(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        open_count=open_count,
        open_value=float(open_value),
    )


@router.get("/next-number", response_model=NextChallanNumberResponse)
def next_challan_number(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    return NextChallanNumberResponse(challan_number=_next_number(db))


@router.get("/from-bill/{bill_id}", response_model=ChallanDraftResponse)
def draft_from_bill(
    bill_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("bill_create")),
):
    """Everything the challan form needs from an invoice, in one request. Saves nothing."""
    return challan_draft_from_bill(db, bill_id)


@router.get("/{challan_id}", response_model=ChallanResponse)
def get_challan(
    challan_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission(*READ_PERMISSIONS)),
):
    challan = (
        db.query(DeliveryChallan)
        .filter(DeliveryChallan.id == challan_id, DeliveryChallan.deleted_at.is_(None))
        .first()
    )
    if not challan:
        raise HTTPException(status_code=404, detail="Delivery challan not found")
    return _response(db, challan)


@router.post("", response_model=ChallanResponse, status_code=status.HTTP_201_CREATED)
def create_challan(
    payload: ChallanCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("bill_create")),
):
    if not payload.staff_name:
        payload.staff_name = user.name
        payload.staff_phone = payload.staff_phone or user.phone
    bill = None
    if payload.source_bill_id:
        # Locked, so the invoice cannot be cancelled while its challan is being saved.
        bill = check_bill_can_have_challan(
            db.query(Bill).filter(Bill.id == payload.source_bill_id).with_for_update().first()
        )
    # Two people saving at once can be offered the same number, so the loser takes the next one.
    for _ in range(NUMBER_ATTEMPTS):
        number = payload.challan_number or _next_number(db)
        challan = DeliveryChallan(
            status="with_invoice" if bill else "open",
            converted_bill_id=bill.id if bill else None,
            created_by_id=user.id,
        )
        _apply(challan, payload, _document(db, payload, number))
        if _flush_number(db, challan):
            break
        if payload.challan_number:
            raise _number_taken()
    else:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Could not get a challan number. Save again.")
    if not bill:
        take_challan_stock(db, challan, user.id)
    db.commit()
    log_action(
        db,
        user,
        "create",
        "delivery_challans",
        challan.id,
        details=f"Created delivery challan {challan.challan_number} for {challan.consignee_name} · ₹{float(challan.total_amount):,.2f}"
        + (f" from invoice {bill.bill_number}" if bill else ""),
    )
    return _response(db, challan)


@router.put("/{challan_id}", response_model=ChallanResponse)
def update_challan(
    challan_id: int,
    payload: ChallanInput,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("bill_create")),
):
    challan = _get_editable(db, challan_id)
    document = _document(db, payload, payload.challan_number or challan.challan_number)
    with db.no_autoflush:
        _apply(challan, payload, document)
    if not _flush_number(db, challan):
        raise _number_taken()
    if challan.stock_posted:
        take_challan_stock(db, challan, user.id, movement_type="challan_edit")
    db.commit()
    log_action(
        db, user, "update", "delivery_challans", challan.id, details=f"Updated delivery challan {challan.challan_number}"
    )
    return _response(db, challan)


@router.post("/{challan_id}/cancel", response_model=ChallanResponse)
def cancel_challan(
    challan_id: int,
    payload: ChallanCancelRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("bill_create")),
):
    challan = _get_editable(db, challan_id)
    release_challan_stock(
        db,
        challan,
        user.id,
        movement_type="challan_cancel",
        notes=f"Cancelled delivery challan {challan.challan_number}: {payload.reason}",
    )
    challan.status = "cancelled"
    db.commit()
    log_action(
        db,
        user,
        "update",
        "delivery_challans",
        challan.id,
        details=f"Cancelled delivery challan {challan.challan_number} ({payload.reason})",
    )
    return _response(db, challan)
