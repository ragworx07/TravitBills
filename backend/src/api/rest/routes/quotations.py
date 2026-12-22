"""Quotations: priced offers that use the invoice maths but never count as sales or move stock."""

from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from src.api.rest.dependencies import get_current_user, require_any_permission, require_permission
from src.api.rest.routes.billing import (
    _dispatch_details,
    _hydrate_customer_details,
    calculate_payload_totals,
    enforce_item_permissions,
    quotation_free_text_lines,
    line_item_fields,
    totals_fields,
)
from src.core.services.audit_service import log_action
from src.data.clients.session import get_db
from src.data.models.postgres.quotation import Quotation
from src.data.models.postgres.system_setting import SystemSetting
from src.data.models.postgres.user import User
from src.schemas.billing import BillUpdate
from src.schemas.quotation import NextQuotationNumberResponse, QuotationCancelRequest, QuotationResponse

router = APIRouter()

READ_PERMISSIONS = ("tab_billing", "tab_all_bills", "bill_create", "bill_print")


def _prefix(db: Session) -> str:
    setting = db.query(SystemSetting).filter(SystemSetting.key == "general_settings").first()
    cfg = setting.value if setting and isinstance(setting.value, dict) else {}
    return str(cfg.get("quotation_prefix") or "QTN").strip().upper()


def _number_exists(db: Session, number: str, exclude_id: int | None = None) -> bool:
    query = db.query(Quotation.id).filter(Quotation.quotation_number == number)
    if exclude_id is not None:
        query = query.filter(Quotation.id != exclude_id)
    return query.first() is not None


def _next_number(db: Session) -> str:
    prefix = _prefix(db)
    year = datetime.now().year
    count = int(db.query(func.count(Quotation.id)).scalar() or 0) + 1
    while True:
        candidate = f"{prefix}-{year}-{count:04d}"
        if not _number_exists(db, candidate):
            return candidate
        count += 1


def _resolve_number(db: Session, requested: str | None, exclude_id: int | None = None) -> str:
    custom = (requested or "").strip()
    if not custom:
        return _next_number(db)
    if _number_exists(db, custom, exclude_id=exclude_id):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This quotation number is already in use")
    return custom


def _iso(value):
    return value.isoformat() if isinstance(value, (date, datetime)) else value


def _build(db: Session, user: User, payload: BillUpdate, number: str, approved_lines=frozenset()) -> dict:
    """Validates the entry and returns the column values, including the printable snapshot."""
    enforce_item_permissions(db, user, payload, approved_lines)
    is_gst = bool(payload.is_gst)
    hydrated = _hydrate_customer_details(db, payload)
    calc = calculate_payload_totals(payload, is_gst, hydrated["supply_type"])
    totals = totals_fields(calc)
    valid_until = payload.due_date

    document = {
        "id": 0,
        "bill_number": number,
        "doc_type": "quotation",
        "is_gst": is_gst,
        "client_id": payload.client_id,
        "bill_date": payload.bill_date.isoformat(),
        "due_date": _iso(valid_until),
        **hydrated,
        **{k: _iso(v) for k, v in _dispatch_details(payload).items()},
        **totals,
        "paid_amount": 0,
        "balance_amount": totals["total_amount"],
        "status": "open",
        "payment_mode": None,
        "reference_no": payload.reference_no,
        "terms_and_conditions": payload.terms_and_conditions,
        "notes": payload.notes,
        "signature_image": payload.signature_image,
        "stock_posted": False,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "items": [{"id": idx + 1, "bill_id": 0, **line_item_fields(line)} for idx, line in enumerate(calc.lines)],
    }
    stored_payload = payload.model_dump(mode="json")
    stored_payload["bill_number"] = number

    return {
        "quotation_number": number,
        "quotation_date": payload.bill_date,
        "valid_until": valid_until,
        "client_id": payload.client_id,
        "client_name": hydrated["client_name"],
        "company_name": hydrated["company_name"],
        "is_gst": is_gst,
        "total_amount": totals["total_amount"],
        "payload": stored_payload,
        "document": document,
    }


def _with_status(q: Quotation) -> QuotationResponse:
    res = QuotationResponse.model_validate(q)
    # Keep the printable snapshot's number and status in step with the record.
    res.document = {**(q.document or {}), "bill_number": q.quotation_number, "status": q.status}
    return res


def _get_open(db: Session, quotation_id: int) -> Quotation:
    q = db.query(Quotation).filter(Quotation.id == quotation_id).with_for_update().first()
    if not q or q.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Quotation not found")
    if q.status != "open":
        raise HTTPException(status_code=400, detail=f"Quotation {q.quotation_number} is already {q.status}")
    return q


@router.get("", response_model=list[QuotationResponse])
def list_quotations(
    search: str | None = None,
    status_filter: str | None = None,
    client_id: int | None = None,
    limit: int = 200,
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission(*READ_PERMISSIONS)),
):
    query = db.query(Quotation).filter(Quotation.deleted_at == None)  # noqa: E711
    if status_filter and status_filter != "all":
        query = query.filter(Quotation.status == status_filter)
    if client_id is not None:
        query = query.filter(Quotation.client_id == client_id)
    if search and search.strip():
        term = f"%{search.strip()}%"
        query = query.filter(
            or_(
                Quotation.quotation_number.ilike(term),
                Quotation.client_name.ilike(term),
                Quotation.company_name.ilike(term),
            )
        )
    rows = query.order_by(Quotation.quotation_date.desc(), Quotation.id.desc()).limit(min(max(limit, 1), 500)).all()
    return [_with_status(q) for q in rows]


@router.get("/next-number", response_model=NextQuotationNumberResponse)
def next_quotation_number(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    return NextQuotationNumberResponse(quotation_number=_next_number(db))


@router.get("/{quotation_id}", response_model=QuotationResponse)
def get_quotation(
    quotation_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission(*READ_PERMISSIONS)),
):
    q = db.query(Quotation).filter(Quotation.id == quotation_id, Quotation.deleted_at == None).first()  # noqa: E711
    if not q:
        raise HTTPException(status_code=404, detail="Quotation not found")
    return _with_status(q)


@router.post("", response_model=QuotationResponse, status_code=status.HTTP_201_CREATED)
def create_quotation(
    payload: BillUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("bill_create")),
):
    number = _resolve_number(db, payload.bill_number)
    q = Quotation(**_build(db, user, payload, number), status="open", created_by_id=user.id)
    db.add(q)
    db.commit()
    db.refresh(q)
    log_action(
        db,
        user,
        "create",
        "quotations",
        q.id,
        details=f"Created quotation {q.quotation_number} for {q.client_name} · ₹{float(q.total_amount):,.2f}",
    )
    return _with_status(q)


@router.put("/{quotation_id}", response_model=QuotationResponse)
def update_quotation(
    quotation_id: int,
    payload: BillUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("bill_create")),
):
    q = _get_open(db, quotation_id)
    number = _resolve_number(db, payload.bill_number, exclude_id=q.id) if (payload.bill_number or "").strip() else q.quotation_number
    for field, value in _build(db, user, payload, number, quotation_free_text_lines(q)).items():
        setattr(q, field, value)
    db.add(q)
    db.commit()
    db.refresh(q)
    log_action(db, user, "update", "quotations", q.id, details=f"Updated quotation {q.quotation_number}")
    return _with_status(q)


@router.post("/{quotation_id}/cancel", response_model=QuotationResponse)
def cancel_quotation(
    quotation_id: int,
    payload: QuotationCancelRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("bill_create")),
):
    q = _get_open(db, quotation_id)
    q.status = "cancelled"
    db.add(q)
    db.commit()
    db.refresh(q)
    log_action(db, user, "update", "quotations", q.id, details=f"Cancelled quotation {q.quotation_number} ({payload.reason})")
    return _with_status(q)
