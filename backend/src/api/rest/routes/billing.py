from datetime import date, datetime
from decimal import Decimal
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload
from sqlalchemy.orm.attributes import set_committed_value

from src.api.rest.dependencies import (
    get_current_user,
    get_role_permissions_map,
    require_any_permission,
    require_permission,
    user_has_permission,
)
from src.core.services.audit_service import log_action
from src.core.services.bill_editing import (
    adjust_stock_for_edit,
    bill_revision,
    bill_snapshot,
    check_einvoice_unchanged,
    describe_changes,
    move_payments_to_customer,
    renumber_bill,
)
from src.core.services.calculation_service import calculate_document_totals, q2, to_decimal
from src.core.services.inventory_service import (
    allow_negative_stock,
    apply_stock_movement,
    lock_products,
    reverse_stock_movements_for_reference,
)
from src.data.clients.session import get_db
from src.data.models.postgres.bill import Bill, BillItem
from src.data.models.postgres.bill_payment import BillPayment
from src.data.models.postgres.client import Client
from src.data.models.postgres.material_master import MaterialMaster
from src.data.models.postgres.quotation import Quotation
from src.data.models.postgres.system_setting import SystemSetting
from src.data.models.postgres.user import User
from src.schemas.billing import (
    BillCancelRequest,
    BillCreate,
    BillPaymentResponse,
    BillRecordPaymentRequest,
    BillResponse,
    BillUpdate,
    NextBillNumberResponse,
    PagedBillsResponse,
)
from src.utils.crud import get_or_404

router = APIRouter()

# Any fixed number, as long as nothing else in the app locks on the same one.
BILL_NUMBER_LOCK = 82_026_001
VALID_DOC_TYPES = {"gst_tax_invoice", "non_gst_bill", "credit_note"}


def _normalize_doc_type(value: str | None, is_gst: bool = True) -> tuple[str, bool]:
    raw = (value or "gst_tax_invoice").strip().lower()
    if raw in {"tax_invoice", "gst_invoice"}:
        raw = "gst_tax_invoice"
    if raw not in VALID_DOC_TYPES:
        raise HTTPException(status_code=400, detail=f"Invalid bill type '{raw}'")
    if raw == "non_gst_bill":
        return "non_gst_bill", False
    if raw == "gst_tax_invoice":
        return "gst_tax_invoice", True
    return raw, bool(is_gst)


def _get_prefix(db: Session, doc_type: str) -> str:
    setting = db.query(SystemSetting).filter(SystemSetting.key == "general_settings").first()
    cfg = setting.value if setting and isinstance(setting.value, dict) else {}
    if doc_type == "non_gst_bill":
        return str(cfg.get("non_gst_prefix") or "BILL").strip().upper()
    if doc_type == "credit_note":
        return str(cfg.get("credit_note_prefix") or "CN").strip().upper()
    return str(cfg.get("invoice_prefix") or "INV").strip().upper()


def _generate_bill_number(db: Session, doc_type: str = "gst_tax_invoice") -> str:
    year = datetime.now().year
    prefix = _get_prefix(db, doc_type)
    count = int(db.query(func.count(Bill.id)).filter(Bill.doc_type == doc_type).scalar() or 0) + 1
    # Read once, not once per number tried. Capital and small letters count as the same number.
    number = func.upper(Bill.bill_number)
    taken = set(db.scalars(select(number).where(number.startswith(f"{prefix}-{year}-", autoescape=True))))
    for earlier in db.scalars(select(Bill.previous_numbers).where(Bill.previous_numbers.isnot(None))):
        taken.update(old.upper() for old in earlier)
    while (candidate := f"{prefix}-{year}-{count:04d}") in taken:
        count += 1
    return candidate


def _resolve_bill_number(db: Session, requested: str | None, doc_type: str, exclude_id: int | None = None) -> str:
    # One at a time until this save is finished, so two people saving together cannot get the same number.
    db.execute(select(func.pg_advisory_xact_lock(BILL_NUMBER_LOCK)))
    custom = (requested or "").strip()
    if not custom:
        return _generate_bill_number(db, doc_type)
    same_number = db.query(Bill).filter(func.upper(Bill.bill_number) == custom.upper())
    if exclude_id is not None:
        same_number = same_number.filter(Bill.id != exclude_id)
    used_by = same_number.first()
    if used_by is None:
        return custom
    if exclude_id is not None:
        state = "cancelled invoice" if used_by.cancelled_at is not None else "invoice"
        if used_by.deleted_at is not None:
            state = "deleted invoice"
        detail = (
            f"Number {custom} is already used on the {state} for {used_by.client_name} dated "
            f"{used_by.bill_date:%d-%m-%Y}. Choose another number."
        )
    elif used_by.deleted_at is not None:
        detail = f"Invoice number {custom} was used on an invoice that is now deleted. Choose another number."
    else:
        detail = (
            f"Invoice number {custom} is already in use. If you just pressed Save, look for it under All Bills "
            "before saving again. Otherwise choose another number."
        )
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)


def _hydrate_customer_details(db: Session, payload: BillCreate | BillUpdate) -> dict:
    client_name = (payload.client_name or "").strip()
    company_name = payload.company_name
    party_gstin = payload.party_gstin
    place_of_supply = payload.place_of_supply
    billing_address = payload.billing_address
    billing_city = payload.billing_city
    billing_pincode = payload.billing_pincode

    if payload.client_id:
        client = get_or_404(db, Client, payload.client_id)
        if not client_name:
            client_name = client.display_name
        if not company_name:
            company_name = client.company_name
        if not party_gstin:
            party_gstin = client.gst_number
        if not place_of_supply:
            place_of_supply = client.state
        if not billing_address:
            billing_address = ", ".join(p for p in (client.address_line1, client.address_line2) if p)[:255]
        if not billing_city:
            billing_city = client.city
        if not billing_pincode:
            billing_pincode = client.pincode

    if not client_name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Customer name is required")

    raw_sup = (payload.supply_type or "intra_state").strip().lower().replace("-", "_")
    supply_type = "inter_state" if raw_sup in {"interstate", "inter_state"} else "intra_state"

    return {
        "client_name": client_name,
        "company_name": company_name,
        "party_gstin": party_gstin,
        "place_of_supply": place_of_supply,
        "supply_type": supply_type,
        "billing_address": billing_address,
        "billing_city": billing_city,
        "billing_pincode": billing_pincode,
    }


SAVED_CUSTOMER_FIELDS = (
    "client_name",
    "company_name",
    "party_gstin",
    "place_of_supply",
    "supply_type",
    "billing_address",
    "billing_city",
    "billing_pincode",
)

DISPATCH_TEXT_FIELDS = (
    "shipping_name",
    "shipping_address",
    "shipping_city",
    "shipping_pincode",
    "shipping_state",
    "shipping_gstin",
    "transport_name",
    "vehicle_number",
    "eway_bill_no",
    "billing_state",
    "billing_phone",
    "shipping_phone",
    "irn",
    "ack_no",
    "einvoice_qr",
)


def _dispatch_details(payload: BillCreate | BillUpdate) -> dict:
    """Ship To, transport, buyer contact and e-invoice fields, with blank text stored as NULL."""
    details: dict = {}
    for field in DISPATCH_TEXT_FIELDS:
        value = getattr(payload, field, None)
        details[field] = (value.strip() or None) if isinstance(value, str) else None
    if details["shipping_gstin"]:
        details["shipping_gstin"] = details["shipping_gstin"].upper()
    details["reverse_charge"] = bool(payload.reverse_charge)
    details["po_date"] = payload.po_date
    details["ack_date"] = payload.ack_date
    return details


def calculate_payload_totals(payload: BillCreate | BillUpdate, is_gst: bool, supply_type: str):
    """Runs the shared GST calculation for an invoice or quotation payload."""
    inv_disc = payload.invoice_discount_amount if payload.invoice_discount_amount else payload.discount_amount
    return calculate_document_totals(
        raw_items=[
            {
                "product_id": i.product_id,
                "description": i.description,
                "hsn_code": i.hsn_code,
                "unit": i.unit,
                "quantity": i.quantity,
                "unit_price": i.rate,
                "discount_percent": i.discount_percent,
                "discount_amount": i.discount_amount,
                "tax_rate": i.tax_rate,
                "cgst_rate": i.cgst_rate,
                "sgst_rate": i.sgst_rate,
                "igst_rate": i.igst_rate,
            }
            for i in payload.items
        ],
        is_gst=is_gst,
        supply_type=supply_type,
        invoice_discount_amount=inv_disc,
        round_off=payload.round_off,
        auto_round=payload.auto_round,
    )


def line_item_fields(line) -> dict:
    """Column values for one calculated line (shared by bill items and quotation snapshots)."""
    return {
        "product_id": line.product_id,
        "description": line.description,
        "hsn_code": line.hsn_code,
        "unit": line.unit,
        "quantity": float(line.quantity),
        "rate": float(line.unit_price),
        "discount_percent": float(line.discount_percent),
        "discount_amount": float(line.discount_amount),
        "tax_rate": float(line.tax_rate),
        "cgst_rate": float(line.cgst_rate),
        "sgst_rate": float(line.sgst_rate),
        "igst_rate": float(line.igst_rate),
        "cgst_amount": float(line.cgst_amount),
        "sgst_amount": float(line.sgst_amount),
        "igst_amount": float(line.igst_amount),
        "amount": float(line.taxable_amount),
    }


def totals_fields(calc) -> dict:
    """Document-level total columns from a calculation result."""
    return {
        "subtotal": float(calc.subtotal),
        "item_discount_total": float(calc.item_discount_total),
        "invoice_discount_amount": float(calc.invoice_discount_amount),
        "discount_amount": float(calc.total_discount_amount),
        "cgst_amount": float(calc.cgst_amount),
        "sgst_amount": float(calc.sgst_amount),
        "igst_amount": float(calc.igst_amount),
        "tax_amount": float(calc.tax_amount),
        "round_off": float(calc.round_off),
        "total_amount": float(calc.total_amount),
    }


def _free_text_key(description: str, rate) -> tuple[str, Decimal]:
    return ((description or "").strip().casefold(), q2(to_decimal(rate)))


def free_text_lines(items) -> set[tuple[str, Decimal]]:
    """(name, price) of the lines on a saved document that have no product behind them."""
    return {_free_text_key(i.description, i.rate) for i in items if not i.product_id}


def quotation_free_text_lines(quotation: Quotation) -> set[tuple[str, Decimal]]:
    items = (quotation.document or {}).get("items") or []
    return {_free_text_key(i.get("description"), i.get("rate")) for i in items if not i.get("product_id")}


def _line_discount_key(item) -> tuple:
    """A line and its discount. The amount only matters when no percentage was given."""
    percent = q2(to_decimal(item.discount_percent))
    line = item.product_id or (item.description or "").strip().casefold()
    return (line, percent, Decimal("0") if percent > 0 else q2(to_decimal(item.discount_amount)))


def enforce_item_permissions(
    db: Session,
    user: User,
    payload: BillCreate | BillUpdate,
    approved_lines: set[tuple[str, Decimal]] | frozenset = frozenset(),
    saved_bill: Bill | None = None,
) -> None:
    """`approved_lines` are free-text lines already saved on the document being edited or converted.

    Prices and discounts already on `saved_bill` were allowed when it was made, so they may stay.
    """
    perms_map = get_role_permissions_map(db)
    saved_items = saved_bill.items if saved_bill else []
    saved_discounts = {_line_discount_key(i) for i in saved_items}
    saved_prices = {(i.product_id, q2(to_decimal(i.rate))) for i in saved_items if i.product_id}
    bill_discount = q2(to_decimal(payload.invoice_discount_amount or payload.discount_amount))
    saved_bill_discount = q2(to_decimal(saved_bill.invoice_discount_amount)) if saved_bill else Decimal("0")
    has_discount = bill_discount not in (Decimal("0"), saved_bill_discount) or any(
        (to_decimal(item.discount_percent) > Decimal("0") or to_decimal(item.discount_amount) > Decimal("0"))
        and _line_discount_key(item) not in saved_discounts
        for item in payload.items
    )
    if has_discount and not user_has_permission(db, user, "bill_discount_apply", role_permissions_map=perms_map):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Permission 'bill_discount_apply' is required to apply discounts",
        )

    product_ids = {item.product_id for item in payload.items if item.product_id}
    products_by_id = (
        {
            p.id: p
            for p in db.query(MaterialMaster).filter(MaterialMaster.id.in_(product_ids)).all()
        }
        if product_ids
        else {}
    )
    can_override = user_has_permission(db, user, "bill_price_override", role_permissions_map=perms_map)
    for item in payload.items:
        product = products_by_id.get(item.product_id) if item.product_id else None
        if product is None:
            if not can_override and _free_text_key(item.description, item.rate) not in approved_lines:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=(
                        f"'{item.description}' is not a saved product. Add it as a product first, or ask for the "
                        "'bill_price_override' permission to bill one-off items."
                    ),
                )
        elif product.deleted_at is not None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Product '{product.name}' was deleted. Remove it and choose another product.",
            )
        else:
            catalog_price = q2(to_decimal(product.selling_price))
            entered_price = q2(to_decimal(item.rate))
            unchanged = (product.id, entered_price) in saved_prices
            if abs(entered_price - catalog_price) > Decimal("0.01") and not unchanged and not can_override:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"Permission 'bill_price_override' is required to change unit price for '{product.name}'",
                )


def _build_bill_response(bill: Bill) -> BillResponse:
    tot = q2(to_decimal(bill.total_amount))
    paid = q2(to_decimal(bill.paid_amount))
    bal = max(tot - paid, Decimal("0"))
    if bill.cancelled_at is not None or bill.status == "cancelled":
        stat = "cancelled"
    elif paid >= tot and tot > Decimal("0"):
        stat = "paid"
    elif paid > Decimal("0"):
        stat = "partial"
    else:
        stat = "unpaid"

    res = BillResponse.model_validate(bill)
    res.balance_amount = float(q2(bal))
    res.status = stat
    return res


def _apply_bill_filters(
    query,
    *,
    search: str | None = None,
    doc_type: str | None = None,
    is_gst: bool | None = None,
    client_id: int | None = None,
    status_filter: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    min_amount: float | None = None,
    max_amount: float | None = None,
):
    query = query.filter(Bill.deleted_at == None)
    if doc_type and doc_type != "all":
        normalized, _ = _normalize_doc_type(doc_type)
        query = query.filter(Bill.doc_type == normalized)
    if is_gst is not None:
        query = query.filter(Bill.is_gst == is_gst)
    if client_id is not None:
        query = query.filter(Bill.client_id == client_id)
    if status_filter and status_filter != "all":
        query = query.filter(Bill.status == status_filter)
    if date_from:
        query = query.filter(Bill.bill_date >= date_from)
    if date_to:
        query = query.filter(Bill.bill_date <= date_to)
    if min_amount is not None:
        query = query.filter(Bill.total_amount >= min_amount)
    if max_amount is not None:
        query = query.filter(Bill.total_amount <= max_amount)
    if search and search.strip():
        term = f"%{search.strip()}%"
        query = query.filter(
            or_(
                Bill.bill_number.ilike(term),
                Bill.client_name.ilike(term),
                Bill.company_name.ilike(term),
                Bill.party_gstin.ilike(term),
                Bill.reference_no.ilike(term),
            )
        )
    return query


@router.get("/bills", response_model=list[BillResponse])
def list_bills(
    search: str | None = None,
    doc_type: str | None = None,
    is_gst: bool | None = None,
    client_id: int | None = None,
    status_filter: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    min_amount: float | None = None,
    max_amount: float | None = None,
    sort_by: str = "bill_date",
    sort_dir: str = "desc",
    include_items: bool = True,
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission("tab_all_bills", "tab_billing", "tab_finance", "bill_create", "reports_export")),
):
    query = _apply_bill_filters(
        db.query(Bill).options(selectinload(Bill.items)) if include_items else db.query(Bill),
        search=search,
        doc_type=doc_type,
        is_gst=is_gst,
        client_id=client_id,
        status_filter=status_filter,
        date_from=date_from,
        date_to=date_to,
        min_amount=min_amount,
        max_amount=max_amount,
    )
    sort_col = {
        "bill_number": Bill.bill_number,
        "client_name": Bill.party_name,
        "total_amount": Bill.total_amount,
        "status": Bill.status,
        "bill_date": Bill.bill_date,
    }.get(sort_by, Bill.bill_date)
    order = sort_col.asc() if sort_dir.lower() == "asc" else sort_col.desc()
    bills = query.order_by(order, Bill.id.desc()).all()
    if not include_items:
        # Reports only need the totals. Without this, each invoice would load its lines one by one.
        for bill in bills:
            set_committed_value(bill, "items", [])
    return [_build_bill_response(b) for b in bills]


@router.get("/bills/paged", response_model=PagedBillsResponse)
def list_bills_paged(
    search: str | None = None,
    doc_type: str | None = None,
    is_gst: bool | None = None,
    client_id: int | None = None,
    status_filter: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    min_amount: float | None = None,
    max_amount: float | None = None,
    sort_by: str = "bill_date",
    sort_dir: str = "desc",
    page: int = 1,
    page_size: int = 20,
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission("tab_all_bills", "tab_billing", "tab_finance", "bill_create", "reports_export")),
):
    page = max(page, 1)
    page_size = min(max(page_size, 1), 100)
    filter_query = _apply_bill_filters(
        db.query(Bill),
        search=search,
        doc_type=doc_type,
        is_gst=is_gst,
        client_id=client_id,
        status_filter=status_filter,
        date_from=date_from,
        date_to=date_to,
        min_amount=min_amount,
        max_amount=max_amount,
    )
    total = int(filter_query.count())
    sort_col = {
        "bill_number": Bill.bill_number,
        "client_name": Bill.party_name,
        "total_amount": Bill.total_amount,
        "status": Bill.status,
        "bill_date": Bill.bill_date,
    }.get(sort_by, Bill.bill_date)
    order = sort_col.asc() if sort_dir.lower() == "asc" else sort_col.desc()
    rows = filter_query.options(selectinload(Bill.items)).order_by(order, Bill.id.desc()).offset((page - 1) * page_size).limit(page_size).all()
    return PagedBillsResponse(
        items=[_build_bill_response(b) for b in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/bills/next-number", response_model=NextBillNumberResponse)
def get_next_bill_number(
    doc_type: str = "gst_tax_invoice",
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    normalized, _ = _normalize_doc_type(doc_type)
    return NextBillNumberResponse(bill_number=_generate_bill_number(db, normalized))


@router.post("/bills", response_model=BillResponse, status_code=status.HTTP_201_CREATED)
def create_bill(
    payload: BillCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("bill_create")),
):
    doc_type, is_gst = _normalize_doc_type(payload.doc_type, payload.is_gst)

    source_quotation = None
    if payload.source_quotation_id:
        source_quotation = (
            db.query(Quotation).filter(Quotation.id == payload.source_quotation_id).with_for_update().first()
        )
        if not source_quotation or source_quotation.deleted_at is not None:
            raise HTTPException(status_code=404, detail="Quotation not found")
        if source_quotation.status != "open":
            raise HTTPException(status_code=400, detail=f"Quotation {source_quotation.quotation_number} is already {source_quotation.status}")

    enforce_item_permissions(
        db, user, payload, quotation_free_text_lines(source_quotation) if source_quotation else frozenset()
    )
    hydrated = _hydrate_customer_details(db, payload)
    bill_num = _resolve_bill_number(db, payload.bill_number, doc_type)
    calc = calculate_payload_totals(payload, is_gst, hydrated["supply_type"])

    initial_paid = q2(to_decimal(payload.initial_paid_amount))
    if initial_paid > calc.total_amount:
        raise HTTPException(status_code=400, detail="Paid amount cannot exceed invoice total")

    init_status = (
        "paid"
        if initial_paid >= calc.total_amount and calc.total_amount > Decimal("0")
        else ("partial" if initial_paid > Decimal("0") else "unpaid")
    )

    bill = Bill(
        bill_number=bill_num,
        doc_type=doc_type,
        is_gst=is_gst,
        client_id=payload.client_id,
        bill_date=payload.bill_date,
        due_date=payload.due_date or payload.bill_date,
        client_name=hydrated["client_name"],
        company_name=hydrated["company_name"],
        party_gstin=hydrated["party_gstin"],
        place_of_supply=hydrated["place_of_supply"],
        supply_type=hydrated["supply_type"],
        billing_address=hydrated["billing_address"],
        billing_city=hydrated["billing_city"],
        billing_pincode=hydrated["billing_pincode"],
        seal_type=payload.seal_type,
        **totals_fields(calc),
        paid_amount=float(initial_paid),
        status=init_status,
        payment_mode=payload.payment_mode,
        reference_no=payload.reference_no,
        terms_and_conditions=payload.terms_and_conditions,
        notes=payload.notes,
        signature_image=payload.signature_image,
        stock_posted=True,
        **_dispatch_details(payload),
    )
    db.add(bill)
    db.flush()

    allow_neg = allow_negative_stock(db)
    locked = lock_products(db, (line.product_id for line in calc.lines if line.product_id))
    for line in calc.lines:
        db.add(BillItem(bill_id=bill.id, **line_item_fields(line)))
        if line.product_id:
            if doc_type == "credit_note":
                mov_type, delta = "sale_return", line.quantity
            else:
                mov_type, delta = "sale", -line.quantity
            apply_stock_movement(
                db,
                product_id=line.product_id,
                movement_type=mov_type,
                quantity_change=delta,
                unit_cost=line.unit_price,
                movement_date=bill.bill_date,
                reference_type="bill",
                reference_id=bill.id,
                reference_no=bill.bill_number,
                notes=f"{doc_type} · {bill.client_name}",
                created_by_id=user.id,
                allow_neg=allow_neg,
                locked=locked,
            )

    if initial_paid > Decimal("0"):
        db.add(
            BillPayment(
                bill_id=bill.id,
                client_id=bill.client_id,
                payment_date=bill.bill_date,
                amount=float(initial_paid),
                payment_mode=payload.payment_mode or "Cash",
                reference_no=payload.reference_no,
                notes=f"Initial payment on {bill.bill_number}",
                created_by_id=user.id,
            )
        )

    if source_quotation is not None:
        source_quotation.status = "converted"
        source_quotation.converted_bill_id = bill.id
        db.add(source_quotation)

    db.commit()
    db.refresh(bill)
    log_action(
        db,
        user,
        "create",
        "bills",
        bill.id,
        details=f"Created {doc_type} {bill.bill_number} for {bill.client_name} · ₹{float(bill.total_amount):,.2f}",
    )
    return _build_bill_response(bill)


@router.get("/bills/{bill_id}", response_model=BillResponse)
def get_bill(
    bill_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission("tab_all_bills", "tab_billing", "tab_finance", "bill_create", "bill_print")),
):
    bill = db.query(Bill).options(selectinload(Bill.items)).filter(Bill.id == bill_id).first()
    if not bill or bill.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Invoice not found")
    res = _build_bill_response(bill)
    res.revision = bill_revision(bill)
    return res


@router.put("/bills/{bill_id}", response_model=BillResponse)
def update_bill(
    bill_id: int,
    payload: BillUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("bill_edit")),
):
    bill = db.query(Bill).filter(Bill.id == bill_id).with_for_update().first()
    if not bill or bill.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Invoice not found")
    if bill.cancelled_at is not None:
        raise HTTPException(status_code=400, detail="Cancelled invoices cannot be edited")
    sent = payload.model_fields_set
    if payload.revision and payload.revision != bill_revision(bill):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"{bill.bill_number} was changed by someone else after you opened it. Close this copy and open it again to edit the latest one.",
        )
    if "doc_type" in sent and _normalize_doc_type(payload.doc_type, payload.is_gst)[0] != bill.doc_type:
        raise HTTPException(
            status_code=400,
            detail=(
                "GST invoices, non-GST bills and credit notes are numbered separately, so the type cannot be changed. "
                "Cancel this one and make a new one instead."
            ),
        )

    old_items = list(bill.items)
    enforce_item_permissions(db, user, payload, free_text_lines(old_items), saved_bill=bill)
    if payload.client_id == bill.client_id:
        # Same customer: keep what the invoice says, not whatever the customer record says today.
        kept = {field: getattr(bill, field) for field in SAVED_CUSTOMER_FIELDS if field not in sent}
        hydrated = _hydrate_customer_details(db, payload.model_copy(update={"client_id": None, **kept}))
    else:
        hydrated = _hydrate_customer_details(db, payload)
    calc = calculate_payload_totals(payload, bill.is_gst, hydrated["supply_type"])

    paid = q2(to_decimal(bill.paid_amount))
    if paid > calc.total_amount:
        raise HTTPException(
            status_code=400,
            detail=(
                f"₹{paid:,.2f} is already recorded as paid, so the total cannot be less than that "
                f"(it would be ₹{calc.total_amount:,.2f}). Reverse the payment first."
            ),
        )

    before = bill_snapshot(bill)
    saved_irn = bill.irn
    customer_changed = payload.client_id != bill.client_id
    new_number = (payload.bill_number or "").strip()
    if new_number and new_number != bill.bill_number:
        renumber_bill(db, bill, _resolve_bill_number(db, new_number, bill.doc_type, exclude_id=bill.id))
    bill.client_id = payload.client_id
    bill.bill_date = payload.bill_date
    bill.due_date = payload.due_date or payload.bill_date
    for field, value in {**hydrated, **totals_fields(calc), **_dispatch_details(payload)}.items():
        setattr(bill, field, value)
    bill.status = "paid" if paid >= calc.total_amount and calc.total_amount > 0 else ("partial" if paid > 0 else "unpaid")
    bill.payment_mode = payload.payment_mode
    bill.reference_no = payload.reference_no
    bill.notes = payload.notes
    for field in ("terms_and_conditions", "signature_image", "seal_type"):
        # The billing screen does not show these, so leaving them out must not wipe them.
        if field in sent:
            setattr(bill, field, getattr(payload, field))
    bill.items = [BillItem(**line_item_fields(line)) for line in calc.lines]
    bill.stock_posted = True

    after = bill_snapshot(bill)
    check_einvoice_unchanged(saved_irn, before, after)
    adjust_stock_for_edit(db, bill, old_items, user.id)
    if customer_changed:
        move_payments_to_customer(db, bill)

    db.commit()
    db.refresh(bill)
    changes = describe_changes(before, after)
    if changes:
        log_action(db, user, "update", "bills", bill.id, details=f"Edited {bill.bill_number} · {'; '.join(changes)}")
    res = _build_bill_response(bill)
    res.revision = bill_revision(bill)
    return res


@router.post("/bills/{bill_id}/cancel", response_model=BillResponse)
def cancel_bill(
    bill_id: int,
    payload: BillCancelRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("bill_cancel")),
):
    bill = db.query(Bill).filter(Bill.id == bill_id).with_for_update().first()
    if not bill or bill.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Invoice not found")
    if bill.cancelled_at is not None:
        raise HTTPException(status_code=400, detail="Invoice is already cancelled")
    paid = q2(
        to_decimal(
            db.query(func.sum(BillPayment.amount))
            .filter(BillPayment.bill_id == bill.id, BillPayment.deleted_at == None)  # noqa: E711
            .scalar()
        )
    )
    if paid > 0:
        raise HTTPException(
            status_code=400,
            detail=(
                f"₹{paid:,.2f} is recorded as paid on this invoice. Reverse the payment first, "
                "so the money is not lost from your records."
            ),
        )

    if bill.stock_posted:
        reverse_stock_movements_for_reference(
            db,
            reference_type="bill",
            reference_id=bill.id,
            reversal_movement_type="sale_cancel",
            reference_no=bill.bill_number,
            notes=f"Cancelled invoice {bill.bill_number}: {payload.reason}",
            created_by_id=user.id,
        )

    bill.cancelled_at = datetime.utcnow()
    bill.cancel_reason = payload.reason
    bill.status = "cancelled"
    db.add(bill)
    db.commit()
    db.refresh(bill)
    log_action(
        db,
        user,
        "update",
        "bills",
        bill.id,
        details=f"Cancelled invoice {bill.bill_number} ({payload.reason})",
    )
    return _build_bill_response(bill)


@router.delete("/bills/{bill_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_cancelled_bill(
    bill_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("bill_delete")),
):
    """Take a cancelled invoice off every list. The row stays in the database, so its number is never reused."""
    bill = db.query(Bill).filter(Bill.id == bill_id).with_for_update().first()
    if not bill or bill.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Invoice not found")
    if bill.cancelled_at is None:
        raise HTTPException(status_code=400, detail="Only a cancelled invoice can be deleted. Cancel it first.")
    has_payment = (
        db.query(BillPayment.id).filter(BillPayment.bill_id == bill.id, BillPayment.deleted_at.is_(None)).first()
    )
    if has_payment:
        raise HTTPException(status_code=400, detail="A payment is still recorded on this invoice, so it cannot be deleted.")

    bill.deleted_at = datetime.utcnow()
    # log_action commits, so the invoice is never deleted without its history entry.
    log_action(
        db,
        user,
        "delete",
        "bills",
        bill.id,
        details=(
            f"Deleted cancelled invoice {bill.bill_number} · {bill.party_name} · {bill.bill_date:%d-%m-%Y} · "
            f"₹{to_decimal(bill.total_amount):,.2f} · cancelled because: {bill.cancel_reason or 'no reason given'}"
        ),
    )


@router.post("/bills/{bill_id}/record-payment", response_model=BillPaymentResponse)
def record_bill_payment(
    bill_id: int,
    payload: BillRecordPaymentRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("bill_payment_record")),
):
    bill = db.query(Bill).filter(Bill.id == bill_id).with_for_update().first()
    if not bill:
        raise HTTPException(status_code=404, detail="Invoice not found")
    if bill.deleted_at is not None or bill.cancelled_at is not None:
        raise HTTPException(status_code=400, detail="Cannot record payment on a cancelled or deleted invoice")
    if bill.doc_type == "credit_note":
        raise HTTPException(status_code=400, detail="Cannot record customer collection against a credit note")

    tot = q2(to_decimal(bill.total_amount))
    paid = q2(to_decimal(bill.paid_amount))
    new_amt = q2(to_decimal(payload.amount))
    if paid + new_amt > tot:
        raise HTTPException(
            status_code=400,
            detail=f"Payment exceeds remaining balance (₹{float(max(tot - paid, Decimal('0'))):,.2f})",
        )

    bill.paid_amount = float(paid + new_amt)
    bill.status = "paid" if paid + new_amt >= tot and tot > 0 else "partial"
    db.add(bill)

    bp = BillPayment(
        bill_id=bill.id,
        client_id=bill.client_id,
        payment_date=payload.payment_date,
        amount=float(new_amt),
        payment_mode=payload.payment_mode,
        reference_no=payload.reference_no,
        notes=payload.notes or f"Payment for {bill.bill_number}",
        created_by_id=user.id,
    )
    db.add(bp)
    db.commit()
    db.refresh(bp)
    log_action(
        db,
        user,
        "update",
        "bills",
        bill.id,
        details=f"Recorded payment ₹{float(new_amt):,.2f} on {bill.bill_number}",
    )
    return BillPaymentResponse(
        id=bp.id,
        bill_id=bp.bill_id,
        bill_number=bill.bill_number,
        client_id=bp.client_id,
        party_name=bill.party_name,
        payment_date=bp.payment_date,
        amount=float(bp.amount),
        payment_mode=bp.payment_mode,
        reference_no=bp.reference_no,
        notes=bp.notes,
        created_at=bp.created_at,
    )


@router.get("/payments", response_model=list[BillPaymentResponse])
def list_bill_payments(
    client_id: int | None = None,
    bill_id: int | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission("tab_all_bills", "tab_billing", "tab_finance", "bill_payment_record")),
):
    query = (
        db.query(BillPayment, Bill)
        .join(Bill, Bill.id == BillPayment.bill_id)
        .filter(BillPayment.deleted_at == None, Bill.deleted_at == None, Bill.cancelled_at == None)
    )
    if client_id is not None:
        query = query.filter(BillPayment.client_id == client_id)
    if bill_id is not None:
        query = query.filter(BillPayment.bill_id == bill_id)
    rows = query.order_by(BillPayment.payment_date.desc(), BillPayment.id.desc()).all()
    return [
        BillPaymentResponse(
            id=p.id,
            bill_id=p.bill_id,
            bill_number=b.bill_number,
            client_id=p.client_id,
            party_name=b.party_name,
            payment_date=p.payment_date,
            amount=float(p.amount),
            payment_mode=p.payment_mode,
            reference_no=p.reference_no,
            notes=p.notes,
            created_at=p.created_at,
        )
        for p, b in rows
    ]


@router.delete("/payments/{payment_id}", status_code=status.HTTP_204_NO_CONTENT)
def reverse_bill_payment(
    payment_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("bill_payment_record")),
):
    bp = db.query(BillPayment).filter(BillPayment.id == payment_id).with_for_update().first()
    if not bp or bp.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Payment not found")
    bill = db.query(Bill).filter(Bill.id == bp.bill_id).with_for_update().first()
    if bill:
        new_paid = max(q2(to_decimal(bill.paid_amount)) - q2(to_decimal(bp.amount)), Decimal("0"))
        tot = q2(to_decimal(bill.total_amount))
        bill.paid_amount = float(new_paid)
        if bill.cancelled_at is None:
            bill.status = "paid" if new_paid >= tot and tot > 0 else ("partial" if new_paid > 0 else "unpaid")
        db.add(bill)
    bp.deleted_at = datetime.utcnow()
    db.add(bp)
    db.commit()
    log_action(db, user, "delete", "bill_payments", payment_id, details=f"Reversed payment ₹{float(bp.amount):,.2f}")
