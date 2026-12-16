from datetime import date, datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from src.api.rest.dependencies import get_db, require_any_permission, require_permission
from src.core.services.audit_service import log_action
from src.core.services.calculation_service import q2, to_decimal
from src.data.models.postgres.office_expense import OfficeExpense
from src.data.models.postgres.user import User
from src.schemas.office import BusinessExpenseCreate, BusinessExpenseResponse

router = APIRouter()


def _week_start(value: date) -> date:
    return value - timedelta(days=value.weekday())


@router.get("/", response_model=list[BusinessExpenseResponse])
async def list_business_expenses(
    category: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission("tab_finance", "finance_dashboard_view", "expense_manage", "pl_view")),
):
    query = db.query(OfficeExpense).filter(OfficeExpense.deleted_at == None)
    if category and category != "all":
        query = query.filter(OfficeExpense.category == category)
    if date_from:
        query = query.filter(OfficeExpense.date >= date_from)
    if date_to:
        query = query.filter(OfficeExpense.date <= date_to)
    return query.order_by(OfficeExpense.date.desc(), OfficeExpense.id.desc()).all()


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
