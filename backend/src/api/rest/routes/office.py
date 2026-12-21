from datetime import date, datetime, timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import case, func, or_
from sqlalchemy.orm import Session

from src.api.rest.dependencies import get_db, require_any_permission, require_permission
from src.core.services.audit_service import log_action
from src.core.services.calculation_service import q2, to_decimal
from src.data.models.postgres.office_expense import OfficeExpense
from src.data.models.postgres.user import User
from src.schemas.office import (
    BusinessExpenseCreate,
    BusinessExpenseResponse,
    ExpenseSummaryResponse,
    ExpenseSummaryRow,
)

router = APIRouter()


def _week_start(value: date) -> date:
    return value - timedelta(days=value.weekday())


READ_PERMISSIONS = ("tab_finance", "finance_dashboard_view", "expense_manage", "pl_view")

# Offered in the category picker before any expense has been recorded under them.
DEFAULT_CATEGORIES = [
    "Rent",
    "Salaries & Wages",
    "Electricity",
    "Telephone & Internet",
    "Transport & Freight",
    "Fuel",
    "Repairs & Maintenance",
    "Office Supplies",
    "Printing & Stationery",
    "Professional Fees",
    "Bank Charges",
    "Advertising & Marketing",
    "Travel",
    "Food & Refreshments",
    "Packing Materials",
    "Software & Subscriptions",
    "Taxes & Licences",
    "Miscellaneous",
]


def _filtered(
    db: Session,
    *,
    category: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    search: str | None = None,
    payment_mode: str | None = None,
    gst_only: bool = False,
):
    query = db.query(OfficeExpense).filter(OfficeExpense.deleted_at == None)  # noqa: E711
    if category and category != "all":
        query = query.filter(OfficeExpense.category == category)
    if date_from:
        query = query.filter(OfficeExpense.date >= date_from)
    if date_to:
        query = query.filter(OfficeExpense.date <= date_to)
    if payment_mode and payment_mode != "all":
        query = query.filter(OfficeExpense.payment_mode == payment_mode)
    if gst_only:
        query = query.filter(OfficeExpense.is_gst_eligible == True, OfficeExpense.gst_amount > 0)  # noqa: E712
    if search and search.strip():
        term = f"%{search.strip()}%"
        query = query.filter(
            or_(
                OfficeExpense.item_name.ilike(term),
                OfficeExpense.vendor_name.ilike(term),
                OfficeExpense.reference_no.ilike(term),
                OfficeExpense.description.ilike(term),
                OfficeExpense.category.ilike(term),
            )
        )
    return query


@router.get("/", response_model=list[BusinessExpenseResponse])
async def list_business_expenses(
    category: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    search: str | None = None,
    payment_mode: str | None = None,
    gst_only: bool = False,
    limit: int = Query(default=2000, ge=1, le=5000),
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission(*READ_PERMISSIONS)),
):
    query = _filtered(
        db,
        category=category,
        date_from=date_from,
        date_to=date_to,
        search=search,
        payment_mode=payment_mode,
        gst_only=gst_only,
    )
    return query.order_by(OfficeExpense.date.desc(), OfficeExpense.id.desc()).limit(limit).all()


@router.get("/summary", response_model=ExpenseSummaryResponse)
async def expense_summary(
    category: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    search: str | None = None,
    payment_mode: str | None = None,
    gst_only: bool = False,
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission(*READ_PERMISSIONS)),
):
    """Totals for the same filters as the list, grouped in the database.

    Net expense is what Profit & Loss counts: the amount less GST claimed as input tax credit.
    """
    base = _filtered(
        db,
        category=category,
        date_from=date_from,
        date_to=date_to,
        search=search,
        payment_mode=payment_mode,
        gst_only=gst_only,
    )
    itc = case((OfficeExpense.is_gst_eligible == True, OfficeExpense.gst_amount), else_=0)  # noqa: E712
    sums = (func.count(OfficeExpense.id), func.coalesce(func.sum(OfficeExpense.amount), 0), func.coalesce(func.sum(itc), 0))

    def row(label: str, count, total, gst) -> ExpenseSummaryRow:
        total_d, gst_d = q2(to_decimal(total)), q2(to_decimal(gst))
        return ExpenseSummaryRow(
            label=label, count=int(count or 0), amount=float(total_d), gst_itc=float(gst_d), net=float(q2(total_d - gst_d))
        )

    count, total, gst = base.with_entities(*sums).one()
    by_category = [
        row(cat or "General", c, t, g)
        for cat, c, t, g in base.with_entities(OfficeExpense.category, *sums).group_by(OfficeExpense.category).all()
    ]
    by_mode = [
        row(mode or "Not set", c, t, g)
        for mode, c, t, g in base.with_entities(OfficeExpense.payment_mode, *sums).group_by(OfficeExpense.payment_mode).all()
    ]
    # Grouped by day in SQL, folded into months here so it works on every database.
    months: dict[str, list] = {}
    for day, c, t, g in base.with_entities(OfficeExpense.date, *sums).group_by(OfficeExpense.date).all():
        key = day.strftime("%Y-%m")
        acc = months.setdefault(key, [0, Decimal("0"), Decimal("0")])
        acc[0] += int(c or 0)
        acc[1] += to_decimal(t)
        acc[2] += to_decimal(g)

    return ExpenseSummaryResponse(
        total=row("Total", count, total, gst),
        by_category=sorted(by_category, key=lambda r: r.amount, reverse=True),
        by_payment_mode=sorted(by_mode, key=lambda r: r.amount, reverse=True),
        by_month=[row(m, *months[m]) for m in sorted(months)],
    )


@router.get("/categories", response_model=list[str])
async def expense_categories(
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission(*READ_PERMISSIONS)),
):
    """Categories already used (most used first), followed by the common defaults."""
    used = [
        cat
        for cat, _count in db.query(OfficeExpense.category, func.count(OfficeExpense.id))
        .filter(OfficeExpense.deleted_at == None)  # noqa: E711
        .group_by(OfficeExpense.category)
        .order_by(func.count(OfficeExpense.id).desc())
        .all()
        if cat
    ]
    seen = {c.lower() for c in used}
    return used + [c for c in DEFAULT_CATEGORIES if c.lower() not in seen]


@router.post("/", response_model=BusinessExpenseResponse, status_code=status.HTTP_201_CREATED)
async def create_business_expense(
    payload: BusinessExpenseCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("expense_manage")),
):
    amt = q2(to_decimal(payload.amount))
    gst = q2(to_decimal(payload.gst_amount))
    if gst > amt:
        raise HTTPException(status_code=400, detail="GST amount cannot exceed total expense amount")

    expense = OfficeExpense(
        item_name=payload.item_name.strip(),
        category=payload.category.strip(),
        amount=float(amt),
        gst_amount=float(gst),
        is_gst_eligible=bool(payload.is_gst_eligible),
        rate=float(amt),
        quantity=1,
        vendor_name=(payload.vendor_name or "").strip() or None,
        payment_mode=payload.payment_mode,
        reference_no=(payload.reference_no or "").strip() or None,
        description=(payload.description or "").strip() or None,
        date=payload.date,
        week_start=_week_start(payload.date),
        created_by_id=user.id,
    )
    db.add(expense)
    db.commit()
    db.refresh(expense)
    log_action(
        db,
        user,
        "create",
        "office_expenses",
        expense.id,
        details=f"Recorded expense {expense.item_name} ({expense.category}) · ₹{float(expense.amount):,.2f}",
    )
    return expense


@router.put("/{expense_id}", response_model=BusinessExpenseResponse)
async def update_business_expense(
    expense_id: int,
    payload: BusinessExpenseCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("expense_manage")),
):
    expense = db.get(OfficeExpense, expense_id)
    if not expense or expense.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Expense not found")

    amt = q2(to_decimal(payload.amount))
    gst = q2(to_decimal(payload.gst_amount))
    if gst > amt:
        raise HTTPException(status_code=400, detail="GST amount cannot exceed total expense amount")

    expense.item_name = payload.item_name.strip()
    expense.category = payload.category.strip()
    expense.amount = float(amt)
    expense.gst_amount = float(gst)
    expense.is_gst_eligible = bool(payload.is_gst_eligible)
    expense.rate = float(amt)
    expense.quantity = 1
    expense.vendor_name = (payload.vendor_name or "").strip() or None
    expense.payment_mode = payload.payment_mode
    expense.reference_no = (payload.reference_no or "").strip() or None
    expense.description = (payload.description or "").strip() or None
    expense.date = payload.date
    expense.week_start = _week_start(payload.date)

    db.add(expense)
    db.commit()
    db.refresh(expense)
    log_action(db, user, "update", "office_expenses", expense.id, details=f"Updated expense {expense.item_name}")
    return expense


@router.delete("/{expense_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_business_expense(
    expense_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("expense_delete")),
):
    expense = db.get(OfficeExpense, expense_id)
    if not expense or expense.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Expense not found")
    expense.deleted_at = datetime.utcnow()
    db.add(expense)
    db.commit()
    log_action(db, user, "delete", "office_expenses", expense_id, details=f"Deleted expense {expense.item_name}")
