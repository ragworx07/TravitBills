from typing import List

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from src.api.rest.dependencies import get_db, require_any_permission, require_permission
from src.core.services.audit_service import log_action
from src.core.services.calculation_service import q2, to_decimal
from src.data.models.postgres.purchase_bill import PurchaseBill, PurchaseBillPayment
from src.data.models.postgres.user import User
from src.data.models.postgres.vendor_master import VendorMaster
from src.schemas.vendor import (
    SupplierCreate,
    SupplierLedgerSummaryItem,
    SupplierResponse,
    SupplierUpdate,
)
from src.utils.crud import get_or_404

router = APIRouter()


@router.get("/", response_model=List[SupplierResponse])
def list_suppliers(
    include_inactive: bool = False,
    db: Session = Depends(get_db),
    _: User = Depends(
        require_any_permission("tab_suppliers", "supplier_manage", "tab_purchase_bills", "purchase_create", "tab_inventory")
    ),
):
    query = db.query(VendorMaster)
    if not include_inactive:
        query = query.filter(VendorMaster.active == True)  # noqa: E712
    return query.order_by(VendorMaster.company_name.asc().nulls_last(), VendorMaster.name.asc()).all()


@router.get("/ledger-summary", response_model=List[SupplierLedgerSummaryItem])
def list_supplier_ledger_summary(
    include_inactive: bool = False,
    db: Session = Depends(get_db),
    _: User = Depends(
        require_any_permission("tab_suppliers", "supplier_manage", "tab_purchase_bills", "purchase_create", "finance_dashboard_view")
    ),
):
    query = db.query(VendorMaster)
    if not include_inactive:
        query = query.filter(VendorMaster.active == True)  # noqa: E712
    suppliers = query.order_by(VendorMaster.company_name.asc().nulls_last(), VendorMaster.name.asc()).all()

    bills = (
        db.query(PurchaseBill)
        .filter(PurchaseBill.deleted_at == None, PurchaseBill.cancelled_at == None)
        .all()
    )
    payments = (
        db.query(PurchaseBillPayment)
        .join(PurchaseBill, PurchaseBill.id == PurchaseBillPayment.purchase_bill_id)
        .filter(
            PurchaseBillPayment.deleted_at == None,
            PurchaseBill.deleted_at == None,
            PurchaseBill.cancelled_at == None,
        )
        .all()
    )

    items: list[SupplierLedgerSummaryItem] = []
    for s in suppliers:
        s_bills = [b for b in bills if b.supplier_id == s.id]
        s_pays = [p for p in payments if p.supplier_id == s.id]
        purchased = q2(sum((to_decimal(b.total_amount) for b in s_bills), start=to_decimal("0")))
        paid_rows = q2(sum((to_decimal(p.amount) for p in s_pays), start=to_decimal("0")))
        paid_bills = q2(sum((to_decimal(b.paid_amount) for b in s_bills), start=to_decimal("0")))
        paid = max(paid_rows, paid_bills)
        opening = q2(to_decimal(s.opening_balance))
        payable = q2(opening + purchased - paid)
        items.append(
            SupplierLedgerSummaryItem(
                id=s.id,
                name=s.name,
                company_name=s.company_name,
                phone=s.phone,
                email=s.email,
                city=s.city,
                state=s.state,
                gst_number=s.gst_number,
                payment_terms=s.payment_terms,
                credit_days=int(s.credit_days or 30),
                opening_balance=float(opening),
                total_purchased=float(purchased),
                total_paid=float(paid),
                outstanding_payable=float(payable),
                bill_count=len(s_bills),
                active=bool(s.active),
            )
        )
    return items


@router.post("/", response_model=SupplierResponse, status_code=status.HTTP_201_CREATED)
def create_supplier(
    payload: SupplierCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("supplier_manage")),
):
    data = payload.model_dump()
    if not data.get("company_name"):
        data["company_name"] = data["name"]
    data["party_type"] = "supplier"
    supplier = VendorMaster(**data)
    db.add(supplier)
    db.commit()
    db.refresh(supplier)
    log_action(
        db,
        user,
        "create",
        "vendor_master",
        supplier.id,
        details=f"Added supplier {supplier.company_name or supplier.name}",
    )
    return supplier


@router.put("/{supplier_id}", response_model=SupplierResponse)
def update_supplier(
    supplier_id: int,
    payload: SupplierUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("supplier_manage")),
):
    supplier = get_or_404(db, VendorMaster, supplier_id)
    update_data = payload.model_dump(exclude_unset=True)
    for key, value in update_data.items():
        setattr(supplier, key, value)
    db.add(supplier)
    db.commit()
    db.refresh(supplier)
    log_action(
        db,
        user,
        "update",
        "vendor_master",
        supplier.id,
        details=f"Updated supplier {supplier.company_name or supplier.name}",
    )
    return supplier


@router.patch("/{supplier_id}/toggle-active", response_model=SupplierResponse)
def toggle_supplier_active(
    supplier_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("supplier_manage")),
):
    supplier = get_or_404(db, VendorMaster, supplier_id)
    supplier.active = not bool(supplier.active)
    db.add(supplier)
    db.commit()
    db.refresh(supplier)
    log_action(
        db,
        user,
        "update",
        "vendor_master",
        supplier.id,
        details=f"{'Activated' if supplier.active else 'Deactivated'} supplier {supplier.company_name or supplier.name}",
    )
    return supplier


@router.delete("/{supplier_id}", status_code=status.HTTP_204_NO_CONTENT)
def deactivate_supplier(
    supplier_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("supplier_manage")),
):
    supplier = get_or_404(db, VendorMaster, supplier_id)
    supplier.active = False
    db.add(supplier)
    db.commit()
    log_action(
        db,
        user,
        "delete",
        "vendor_master",
        supplier.id,
        details=f"Deactivated supplier {supplier.company_name or supplier.name}",
    )
