from datetime import date, datetime
from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from src.api.rest.dependencies import get_current_user, require_any_permission, require_permission
from src.core.services.audit_service import log_action
from src.core.services.calculation_service import q2, to_decimal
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
)
from src.utils.crud import get_or_404

router = APIRouter()


@router.get("/", response_model=list[ClientResponse])
async def list_clients(
    include_inactive: bool = False,
    db: Session = Depends(get_db),
    _: User = Depends(
        require_any_permission("tab_billing", "tab_all_bills", "bill_create", "customer_manage", "finance_dashboard_view")
    ),
):
    query = db.query(Client).filter(Client.deleted_at == None)
    if not include_inactive:
        query = query.filter(Client.active == True)  # noqa: E712
    return query.order_by(Client.name.asc(), Client.id.desc()).all()


@router.get("/ledger-summary", response_model=list[ClientLedgerSummaryItem])
async def list_client_ledger_summary(
    db: Session = Depends(get_db),
    _: User = Depends(
        require_any_permission("tab_billing", "tab_all_bills", "customer_manage", "finance_dashboard_view")
    ),
):
    clients = (
        db.query(Client)
        .filter(Client.deleted_at == None, Client.active == True)  # noqa: E712
        .order_by(Client.company_name.asc(), Client.name.asc())
        .all()
    )
    bills = (
        db.query(Bill)
        .filter(
            Bill.deleted_at == None,
            Bill.cancelled_at == None,
            Bill.client_id != None,
        )
        .all()
    )
    payments = (
        db.query(BillPayment)
        .join(Bill, Bill.id == BillPayment.bill_id)
        .filter(
            BillPayment.deleted_at == None,
            BillPayment.client_id != None,
            Bill.deleted_at == None,
            Bill.cancelled_at == None,
        )
        .all()
    )
    today = date.today()
    summary: list[ClientLedgerSummaryItem] = []

    for c in clients:
        c_bills = [b for b in bills if b.client_id == c.id]
        invoices = [b for b in c_bills if (b.doc_type or "gst_tax_invoice") != "credit_note"]
        credits = [b for b in c_bills if b.doc_type == "credit_note"]
        c_payments = [p for p in payments if p.client_id == c.id]

        total_invoiced = q2(sum((to_decimal(b.total_amount) for b in invoices), start=to_decimal("0")))
        total_credited = q2(sum((to_decimal(b.total_amount) for b in credits), start=to_decimal("0")))
        payment_rows_total = q2(sum((to_decimal(p.amount) for p in c_payments), start=to_decimal("0")))
        bill_paid_total = q2(sum((to_decimal(b.paid_amount) for b in invoices), start=to_decimal("0")))
        total_received = max(payment_rows_total, bill_paid_total)
        opening = q2(to_decimal(c.opening_balance))
        outstanding = q2(opening + total_invoiced - total_credited - total_received)

        overdue = q2(
            sum(
                (
                    max(to_decimal(b.total_amount) - to_decimal(b.paid_amount), to_decimal("0"))
                    for b in invoices
                    if b.due_date and b.due_date < today and to_decimal(b.total_amount) > to_decimal(b.paid_amount)
                ),
                start=to_decimal("0"),
            )
        )
        summary.append(
            ClientLedgerSummaryItem(
                id=c.id,
                name=c.name,
                company_name=c.company_name,
                phone=c.phone,
                email=c.email,
                city=c.city,
                state=c.state,
                state_code=c.state_code,
                gst_number=c.gst_number,
                opening_balance=float(opening),
                credit_limit=float(q2(to_decimal(c.credit_limit))),
                payment_terms_days=int(c.payment_terms_days or 30),
                total_invoiced=float(total_invoiced),
                total_credited=float(total_credited),
                total_received=float(total_received),
                outstanding_balance=float(outstanding),
                overdue_amount=float(overdue),
                invoice_count=len(invoices),
            )
        )
    return summary


@router.get("/{client_id}/statement", response_model=ClientStatementResponse)
async def get_client_statement(
    client_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(
        require_any_permission("tab_billing", "tab_all_bills", "customer_manage", "finance_dashboard_view")
    ),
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


@router.post("/", response_model=ClientResponse, status_code=status.HTTP_201_CREATED)
async def create_client(
    payload: ClientBase,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("customer_manage")),
):
    data = payload.model_dump()
    if not data.get("company_name"):
        data["company_name"] = data["name"]
    client = Client(**data)
    db.add(client)
    db.commit()
    db.refresh(client)
    log_action(db, user, "create", "clients", client.id, details=f"Added customer {client.company_name or client.name}")
    return client


@router.put("/{client_id}", response_model=ClientResponse)
async def update_client(
    client_id: int,
    payload: ClientBase,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("customer_manage")),
):
    client = get_or_404(db, Client, client_id)
    data = payload.model_dump()
    if not data.get("company_name"):
        data["company_name"] = data["name"]
    for key, value in data.items():
        setattr(client, key, value)
    db.add(client)
    db.commit()
    db.refresh(client)
    log_action(db, user, "update", "clients", client.id, details=f"Updated customer {client.company_name or client.name}")
    return client


@router.delete("/{client_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_client(
    client_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("customer_delete")),
):
    client = get_or_404(db, Client, client_id)
    client.deleted_at = datetime.utcnow()
    client.active = False
    db.add(client)
    db.commit()
    log_action(db, user, "delete", "clients", client_id, details=f"Archived customer {client.company_name or client.name}")
