from datetime import date, datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, status
from sqlalchemy.orm import Session

from src.api.rest.dependencies import get_current_user, require_any_permission, require_permission
from src.core.services import customer_ledger
from src.core.services.audit_service import log_action
from src.core.services.calculation_service import q2, to_decimal
from src.core.services.master_deletion import check_customer_unused
from src.data.clients.session import get_db
from src.data.models.postgres.bill import Bill
from src.data.models.postgres.bill_payment import BillPayment
from src.data.models.postgres.client import Client
from src.data.models.postgres.user import User
from src.schemas.client import (
    ClientBase,
    ClientLedgerSummaryItem,
    ClientResponse,
    ClientStatementEntry,
    ClientStatementResponse,
    CustomerAuditPage,
    CustomerOverviewPage,
    CustomerProductsPage,
    CustomerTransactionsPage,
)
from src.utils.crud import get_or_404

router = APIRouter()

can_see_customer_money = require_any_permission(
    "tab_billing", "tab_all_bills", "customer_manage", "finance_dashboard_view"
)


# Every bill, challan and letter screen loads this list, so empty details are left out to keep it small.
@router.get("/", response_model=list[ClientResponse], response_model_exclude_none=True)
def list_clients(
    include_inactive: bool = False,
    db: Session = Depends(get_db),
    _: User = Depends(
        require_any_permission("tab_billing", "tab_all_bills", "bill_create", "customer_manage", "finance_dashboard_view")
    ),
):
    query = db.query(Client).filter(Client.deleted_at == None)
    if not include_inactive:
        query = query.filter(Client.active == True)  # noqa: E712
    return query.order_by(Client.display_name.asc(), Client.name.asc(), Client.id.desc()).all()


@router.get("/ledger-summary", response_model=list[ClientLedgerSummaryItem])
def list_client_ledger_summary(
    db: Session = Depends(get_db),
    _: User = Depends(can_see_customer_money),
):
    return customer_ledger.ledger_summary(db)


@router.get("/overview", response_model=CustomerOverviewPage)
def get_customer_overview(
    search: str = Query("", max_length=100),
    balance: Literal["all", "due", "overdue", "clear"] = "all",
    sort_by: Literal["name", "last_sale_date", "total_invoiced", "total_received", "outstanding_balance"] = "outstanding_balance",
    sort_dir: Literal["asc", "desc"] = "desc",
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=500),
    db: Session = Depends(get_db),
    _: User = Depends(can_see_customer_money),
):
    return customer_ledger.customer_overview(
        db,
        search=search.strip(),
        balance=balance,
        sort_by=sort_by,
        sort_dir=sort_dir,
        page=page,
        page_size=page_size,
    )


def _customer_or_404(db: Session, client_id: int) -> dict:
    customer = customer_ledger.customer_summary(db, client_id)
    if customer is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Customer not found")
    return customer


@router.get("/{client_id}/transactions", response_model=CustomerTransactionsPage)
def get_customer_transactions(
    client_id: int = Path(ge=0, description="0 lists sales saved without a customer record"),
    kind: Literal["all", "sales", "payments", "voided"] = "all",
    search: str = Query("", max_length=100),
    date_from: date | None = None,
    date_to: date | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=500),
    db: Session = Depends(get_db),
    _: User = Depends(can_see_customer_money),
):
    customer = _customer_or_404(db, client_id)
    entries = customer_ledger.customer_transactions(
        db,
        client_id,
        opening_balance=customer.get("opening_balance", 0),
        kind=kind,
        search=search.strip(),
        date_from=date_from,
        date_to=date_to,
        page=page,
        page_size=page_size,
    )
    return {**entries, "customer": customer}


@router.get("/{client_id}/products", response_model=CustomerProductsPage)
def get_customer_products(
    client_id: int = Path(ge=0),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=500),
    db: Session = Depends(get_db),
    _: User = Depends(can_see_customer_money),
):
    _customer_or_404(db, client_id)
    return customer_ledger.customer_products(db, client_id, page=page, page_size=page_size)


@router.get("/{client_id}/audit", response_model=CustomerAuditPage)
def get_customer_audit(
    client_id: int = Path(ge=0),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=500),
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("audit_view")),
):
    _customer_or_404(db, client_id)
    return customer_ledger.customer_audit(db, client_id, page=page, page_size=page_size)


@router.get("/{client_id}/statement", response_model=ClientStatementResponse)
def get_client_statement(
    client_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(can_see_customer_money),
):
    client = get_or_404(db, Client, client_id)
    bills = (
        db.query(Bill)
        .filter(
            Bill.deleted_at == None,
            Bill.cancelled_at == None,
            Bill.client_id == client_id,
        )
        .order_by(Bill.bill_date.asc(), Bill.id.asc())
        .all()
    )
    payments = (
        db.query(BillPayment)
        .join(Bill, Bill.id == BillPayment.bill_id)
        .filter(
            BillPayment.deleted_at == None,
            BillPayment.client_id == client_id,
            Bill.deleted_at == None,
            Bill.cancelled_at == None,
        )
        .order_by(BillPayment.payment_date.asc(), BillPayment.id.asc())
        .all()
    )
    bill_number_by_id = {b.id: b.bill_number for b in bills}

    raw_entries: list[tuple[date, int, ClientStatementEntry]] = []
    total_invoiced = to_decimal("0")
    total_credited = to_decimal("0")
    total_received = to_decimal("0")

    for b in bills:
        amt = q2(to_decimal(b.total_amount))
        if b.doc_type == "credit_note":
            total_credited += amt
            raw_entries.append((
                b.bill_date,
                1,
                ClientStatementEntry(
                    entry_date=b.bill_date,
                    entry_type="Credit Note",
                    reference_no=b.bill_number,
                    description=b.notes or f"Credit Note {b.bill_number}",
                    debit=0,
                    credit=float(amt),
                ),
            ))
        else:
            total_invoiced += amt
            raw_entries.append((
                b.bill_date,
                0,
                ClientStatementEntry(
                    entry_date=b.bill_date,
                    entry_type="Invoice",
                    reference_no=b.bill_number,
                    description=f"{'GST Tax Invoice' if b.is_gst else 'Non-GST Bill'} {b.bill_number}",
                    debit=float(amt),
                    credit=0,
                ),
            ))

    for p in payments:
        amt = q2(to_decimal(p.amount))
        total_received += amt
        inv_ref = bill_number_by_id.get(p.bill_id, f"INV#{p.bill_id}")
        raw_entries.append((
            p.payment_date,
            2,
            ClientStatementEntry(
                entry_date=p.payment_date,
                entry_type="Payment",
                reference_no=p.reference_no or inv_ref,
                description=f"Payment received ({p.payment_mode}) against {inv_ref}",
                debit=0,
                credit=float(amt),
            ),
        ))

    raw_entries.sort(key=lambda item: (item[0], item[1]))
    opening = q2(to_decimal(client.opening_balance))
    running = opening
    final_entries: list[ClientStatementEntry] = []
    for _, _, entry in raw_entries:
        running = q2(running + to_decimal(entry.debit) - to_decimal(entry.credit))
        entry.running_balance = float(running)
        final_entries.append(entry)

    return ClientStatementResponse(
        client=ClientResponse.model_validate(client),
        opening_balance=float(opening),
        total_invoiced=float(q2(total_invoiced)),
        total_credited=float(q2(total_credited)),
        total_received=float(q2(total_received)),
        closing_balance=float(running),
        entries=final_entries,
    )


def _tidy_names(payload: ClientBase) -> dict:
    data = payload.model_dump()
    data["name"] = data["name"].strip()
    data["company_name"] = data["company_name"].strip()
    return data


def _name_from_business(business_name: str) -> str:
    """Without a person's name, the business name is kept in its place, as bills and reports expect a name."""
    return business_name[: Client.name.type.length].strip()


@router.post("/", response_model=ClientResponse, status_code=status.HTTP_201_CREATED)
def create_client(
    payload: ClientBase,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("customer_manage")),
):
    data = _tidy_names(payload)
    if not data["company_name"]:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Business / trade name is required")
    data["name"] = data["name"] or _name_from_business(data["company_name"])
    client = Client(**data)
    db.add(client)
    db.commit()
    db.refresh(client)
    log_action(db, user, "create", "clients", client.id, details=f"Added customer {client.display_name}")
    return client


@router.put("/{client_id}", response_model=ClientResponse)
def update_client(
    client_id: int,
    payload: ClientBase,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("customer_manage")),
):
    client = get_or_404(db, Client, client_id)
    data = _tidy_names(payload)
    if not data["company_name"]:
        # Customers saved before the business name was required carry the person's name in its place.
        # They can still be changed without one, and a real business name is never lost.
        has_business_name = client.company_name and client.company_name != client.name
        data["company_name"] = client.company_name if has_business_name else data["name"] or client.display_name
    if not data["name"]:
        # Left out keeps the person's name; sent empty clears it.
        has_person = client.name != _name_from_business(client.company_name)
        keep = has_person and "name" not in payload.model_fields_set
        data["name"] = client.name if keep else _name_from_business(data["company_name"])
    for key, value in data.items():
        setattr(client, key, value)
    db.add(client)
    db.commit()
    db.refresh(client)
    log_action(db, user, "update", "clients", client.id, details=f"Updated customer {client.display_name}")
    return client


@router.delete("/{client_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_client(
    client_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("customer_delete")),
):
    """Take a customer without any history off every list. The row stays in the database."""
    client = db.query(Client).filter(Client.id == client_id).with_for_update().first()
    if not client or client.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Customer not found")
    check_customer_unused(db, client)
    client.deleted_at = datetime.utcnow()
    client.active = False
    # log_action commits, so the customer is never deleted without its history entry.
    log_action(db, user, "delete", "clients", client_id, details=f"Deleted customer {client.display_name} · {client.phone}")


@router.patch("/{client_id}/toggle-active", response_model=ClientResponse)
def toggle_client_active(
    client_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("customer_delete")),
):
    """An inactive customer keeps its records and balance but is not offered on new documents."""
    client = get_or_404(db, Client, client_id)
    client.active = not client.active
    state_label = "Activated" if client.active else "Deactivated"
    log_action(db, user, "update", "clients", client.id, details=f"{state_label} customer {client.display_name}")
    db.refresh(client)
    return client
