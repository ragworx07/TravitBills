"""Customer totals, transactions and sales audit, added up inside the database.

Every figure starts from `_bill_money`, so the customer list, one customer's transactions and the
customer report always agree with each other.
"""

from __future__ import annotations

from datetime import date

from sqlalchemy import Integer, String, and_, case, cast, func, literal, null, or_, select, union_all
from sqlalchemy.orm import Session

from src.data.models.postgres.audit_log import AuditLog
from src.data.models.postgres.bill import Bill, BillItem
from src.data.models.postgres.bill_payment import BillPayment
from src.data.models.postgres.client import Client
from src.data.models.postgres.user import User

# Stands for sales saved with only a typed name, which belong to no customer record.
UNLINKED = 0
MAX_FINDINGS = 200

_LIVE = and_(Bill.deleted_at.is_(None), Bill.cancelled_at.is_(None))
_IS_CREDIT = Bill.doc_type == "credit_note"


def _of_customer(client_id: int):
    return Bill.client_id.is_(None) if client_id == UNLINKED else Bill.client_id == client_id


def _bill_money(*where):
    """One row per live document: its total, and the money recorded against it."""
    payments = (
        select(BillPayment.bill_id, func.sum(BillPayment.amount).label("paid"))
        .where(BillPayment.deleted_at.is_(None), BillPayment.bill_id.in_(select(Bill.id).where(_LIVE, *where)))
        .group_by(BillPayment.bill_id)
        .subquery()
    )
    return select(
        Bill.id,
        Bill.client_id,
        Bill.bill_number,
        Bill.bill_date,
        Bill.due_date,
        Bill.client_name,
        Bill.total_amount.label("total"),
        Bill.paid_amount.label("paid_on_bill"),
        func.coalesce(payments.c.paid, 0).label("paid_rows"),
        _IS_CREDIT.label("is_credit"),
    ).outerjoin(payments, payments.c.bill_id == Bill.id).where(_LIVE, *where)


def _totals(money, today: date) -> dict:
    m = money.c
    received = func.greatest(m.paid_on_bill, m.paid_rows)
    due = func.greatest(m.total - received, 0)

    def add(amount, *conditions):
        return func.coalesce(func.sum(case((and_(*conditions), amount), else_=0)), 0)

    return {
        "invoice_count": func.count().filter(~m.is_credit),
        "total_invoiced": add(m.total, ~m.is_credit),
        "total_credited": add(m.total, m.is_credit),
        # Money given back on a credit note takes away from what was received.
        "total_received": add(received, ~m.is_credit) - add(received, m.is_credit),
        "overdue_amount": add(due, ~m.is_credit, m.due_date < today),
        "last_sale_date": func.max(m.bill_date).filter(~m.is_credit),
    }


def _customer_rows(today: date):
    money = _bill_money(Bill.client_id.isnot(None)).cte("money")
    totals = _totals(money, today)
    sales = (
        select(money.c.client_id, *(expr.label(name) for name, expr in totals.items()))
        .group_by(money.c.client_id)
        .cte("sales")
    )
    amounts = {name: func.coalesce(sales.c[name], 0) for name in totals if name != "last_sale_date"}
    outstanding = (
        Client.opening_balance + amounts["total_invoiced"] - amounts["total_credited"] - amounts["total_received"]
    )
    # Returns and advances count against the oldest bills, so no more can be overdue than is owed.
    amounts["overdue_amount"] = func.least(amounts["overdue_amount"], func.greatest(outstanding, 0))
    return (
        select(
            Client.id,
            Client.name,
            Client.company_name,
            Client.phone,
            Client.email,
            Client.city,
            Client.state,
            Client.state_code,
            Client.gst_number,
            Client.opening_balance,
            Client.credit_limit,
            Client.payment_terms_days,
            Client.active,
            Client.deleted_at.isnot(None).label("archived"),
            *(expr.label(name) for name, expr in amounts.items()),
            sales.c.last_sale_date,
            outstanding.label("outstanding_balance"),
        )
        .outerjoin(sales, sales.c.client_id == Client.id)
        # An archived customer stays listed while it has sales, so the totals never lose money.
        .where(or_(Client.deleted_at.is_(None), sales.c.client_id.isnot(None)))
    )


def ledger_summary(db: Session) -> list[dict]:
    query = (
        _customer_rows(date.today())
        .where(Client.deleted_at.is_(None), Client.active.is_(True))
        .order_by(Client.company_name.asc(), Client.name.asc())
    )
    return [dict(row) for row in db.execute(query).mappings()]


def _page(db: Session, query, order, page: int, page_size: int) -> list[dict]:
    rows = db.execute(query.order_by(*order).offset((page - 1) * page_size).limit(page_size))
    return [dict(row) for row in rows.mappings()]


def customer_overview(
    db: Session, *, search: str, balance: str, sort_by: str, sort_dir: str, page: int, page_size: int
) -> dict:
    today = date.today()
    rows = _customer_rows(today).subquery()
    c = rows.c
    query = select(rows)
    if search:
        fields = (c.name, c.company_name, c.phone, c.gst_number, c.city)
        query = query.where(or_(*(field.icontains(search, autoescape=True) for field in fields)))
    if balance == "due":
        query = query.where(c.outstanding_balance > 0)
    elif balance == "overdue":
        query = query.where(c.overdue_amount > 0)
    elif balance == "clear":
        query = query.where(c.outstanding_balance <= 0)

    summed = (
        "invoice_count",
        "opening_balance",
        "total_invoiced",
        "total_credited",
        "total_received",
        "outstanding_balance",
        "overdue_amount",
    )
    title = func.coalesce(func.nullif(c.company_name, ""), c.name)
    column = title if sort_by == "name" else c[sort_by]
    ordered = column.asc() if sort_dir == "asc" else column.desc()
    # The totals of the whole list come along with the page, so every customer is added up only once.
    with_totals = query.add_columns(
        func.count().over().label("all_customer_count"),
        *(func.sum(c[name]).over().label(f"all_{name}") for name in summed),
    )
    items = _page(db, with_totals, (ordered.nulls_last(), title.asc(), c.name.asc(), c.id.asc()), page, page_size)
    if items:
        totals = {name: items[0][f"all_{name}"] for name in ("customer_count", *summed)}
    else:
        # Nothing matched, or the page is past the end of the list.
        found = query.subquery().c
        totals = dict(
            db.execute(
                select(
                    func.count(found.id).label("customer_count"),
                    *(func.coalesce(func.sum(found[name]), 0).label(name) for name in summed),
                )
            ).mappings().one()
        )
    return {
        "items": items,
        "total": totals["customer_count"],
        "page": page,
        "page_size": page_size,
        "totals": totals,
        "unlinked": unlinked_summary(db),
    }


def _summary_from_bills(db: Session, client_id: int) -> dict:
    money = _bill_money(_of_customer(client_id)).cte("money")
    totals = _totals(money, date.today())
    return dict(db.execute(select(*(expr.label(name) for name, expr in totals.items()))).mappings().one())


def unlinked_summary(db: Session) -> dict:
    summary = _summary_from_bills(db, UNLINKED)
    summary["outstanding_balance"] = (
        summary["total_invoiced"] - summary["total_credited"] - summary["total_received"]
    )
    return summary


def customer_summary(db: Session, client_id: int) -> dict | None:
    if client_id == UNLINKED:
        return {"id": UNLINKED, "name": "Sales without a saved customer", **unlinked_summary(db)}
    row = db.execute(_customer_rows(date.today()).where(Client.id == client_id)).mappings().first()
    return dict(row) if row else None


def _entries(client_id: int):
    """Everything that happened on the account. Cancelled and reversed entries are listed but move no money."""
    zero = literal(0)
    voided_bill = Bill.cancelled_at.isnot(None)
    owned = (Bill.deleted_at.is_(None), _of_customer(client_id))
    documents = select(
        Bill.bill_date.label("entry_date"),
        literal(0).label("step"),
        Bill.id.label("source_id"),
        case((_IS_CREDIT, "credit_note"), else_="invoice").label("kind"),
        Bill.id.label("bill_id"),
        Bill.bill_number,
        Bill.client_name,
        # The mode chosen on an invoice is a plan, not a payment, so only payments show one.
        cast(null(), String).label("payment_mode"),
        Bill.reference_no,
        Bill.total_amount.label("amount"),
        case((or_(voided_bill, _IS_CREDIT), zero), else_=Bill.total_amount).label("debit"),
        case((and_(~voided_bill, _IS_CREDIT), Bill.total_amount), else_=zero).label("credit"),
        voided_bill.label("voided"),
        Bill.cancel_reason.label("note"),
    ).where(*owned)

    voided_payment = or_(BillPayment.deleted_at.isnot(None), voided_bill)
    payments = (
        select(
            BillPayment.payment_date,
            literal(1),
            BillPayment.id,
            case((_IS_CREDIT, "refund"), else_="payment"),
            Bill.id,
            Bill.bill_number,
            Bill.client_name,
            BillPayment.payment_mode,
            BillPayment.reference_no,
            BillPayment.amount,
            case((and_(~voided_payment, _IS_CREDIT), BillPayment.amount), else_=zero),
            case((or_(voided_payment, _IS_CREDIT), zero), else_=BillPayment.amount),
            voided_payment,
            BillPayment.notes,
        )
        .join(Bill, Bill.id == BillPayment.bill_id)
        .where(*owned)
    )

    # Marked as paid on the invoice, with no payment entry behind it. Shown so the balance still adds up.
    m = _bill_money(_of_customer(client_id)).subquery().c
    gap = m.paid_on_bill - m.paid_rows
    unrecorded = select(
        m.bill_date,
        literal(2),
        m.id,
        literal("unrecorded_payment"),
        m.id,
        m.bill_number,
        m.client_name,
        null(),
        null(),
        gap,
        case((m.is_credit, gap), else_=zero),
        case((m.is_credit, zero), else_=gap),
        literal(False),
        null(),
    ).where(gap > 0)
    return union_all(documents, payments, unrecorded).subquery("entries")


def customer_transactions(
    db: Session,
    client_id: int,
    *,
    opening_balance,
    kind: str,
    search: str,
    date_from: date | None,
    date_to: date | None,
    page: int,
    page_size: int,
) -> dict:
    entries = _entries(client_id)
    e = entries.c
    # The balance runs over the whole account first, so filtering the list never changes it.
    running = func.sum(e.debit - e.credit).over(order_by=(e.entry_date, e.step, e.source_id))
    rows = select(entries, (running + opening_balance).label("running_balance")).subquery()
    r = rows.c
    query = select(rows)
    if kind == "sales":
        query = query.where(r.kind.in_(("invoice", "credit_note")))
    elif kind == "payments":
        query = query.where(r.kind.in_(("payment", "refund", "unrecorded_payment")))
    elif kind == "voided":
        query = query.where(r.voided)
    if search:
        fields = (r.bill_number, r.client_name, r.reference_no, r.payment_mode)
        query = query.where(or_(*(field.icontains(search, autoescape=True) for field in fields)))
    if date_from:
        query = query.where(r.entry_date >= date_from)
    if date_to:
        query = query.where(r.entry_date <= date_to)

    found = query.subquery().c
    total, debit, credit = db.execute(
        select(
            func.count(found.source_id),
            func.coalesce(func.sum(found.debit), 0),
            func.coalesce(func.sum(found.credit), 0),
        )
    ).one()
    newest_first = (r.entry_date.desc(), r.step.desc(), r.source_id.desc())
    return {
        "items": _page(db, query, newest_first, page, page_size),
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_debit": debit,
        "total_credit": credit,
    }


def customer_products(db: Session, client_id: int, *, page: int, page_size: int) -> dict:
    """What the customer bought, with returned goods taken off."""
    sign = case((_IS_CREDIT, -1), else_=1)
    tax = BillItem.cgst_amount + BillItem.sgst_amount + BillItem.igst_amount
    # A product keeps one line even if its name on the invoice changed over time.
    line = case((BillItem.product_id.is_(None), func.lower(func.trim(BillItem.description))), else_="")
    query = (
        select(
            BillItem.product_id,
            func.max(BillItem.description).label("description"),
            BillItem.unit,
            func.sum(sign * BillItem.quantity).label("quantity"),
            func.sum(sign * BillItem.amount).label("taxable_amount"),
            func.sum(sign * tax).label("tax_amount"),
            func.sum(sign * (BillItem.amount + tax)).label("total_amount"),
            func.count(Bill.id.distinct()).label("bill_count"),
            func.max(Bill.bill_date).label("last_sold"),
        )
        .join(Bill, Bill.id == BillItem.bill_id)
        .where(_LIVE, _of_customer(client_id))
        .group_by(BillItem.product_id, line, BillItem.unit)
    )
    rows = query.subquery()
    r = rows.c
    order = (r.total_amount.desc(), r.description.asc(), r.unit.asc())
    return {
        "items": _page(db, select(rows), order, page, page_size),
        "total": db.scalar(select(func.count()).select_from(rows)),
        "page": page,
        "page_size": page_size,
    }


def _findings(db: Session, client_id: int) -> tuple[int, list[dict]]:
    """Checks every live document of the customer against its own lines, payments and history."""
    money = _bill_money(_of_customer(client_id)).cte("money")
    m = money.c
    lines = (
        select(
            BillItem.bill_id,
            func.sum(
                BillItem.amount + BillItem.cgst_amount + BillItem.sgst_amount + BillItem.igst_amount
            ).label("total"),
        )
        .where(BillItem.bill_id.in_(select(m.id)))
        .group_by(BillItem.bill_id)
        .cte("lines")
    )
    line_total = func.coalesce(lines.c.total, 0) + Bill.round_off
    created = (
        select(AuditLog.record_id)
        .where(AuditLog.table_name == "bills", AuditLog.action == "create", AuditLog.record_id.in_(select(m.id)))
        .distinct()
        .cte("created")
    )
    checked = (
        select(
            m.id.label("bill_id"),
            m.bill_number,
            m.bill_date,
            m.total,
            m.paid_on_bill,
            m.paid_rows,
            line_total.label("line_total"),
            (m.paid_on_bill != m.paid_rows).label("payment_gap"),
            (m.total != line_total).label("total_gap"),
            created.c.record_id.is_(None).label("no_creator"),
        )
        .join(Bill, Bill.id == m.id)
        .outerjoin(lines, lines.c.bill_id == m.id)
        .outerjoin(created, created.c.record_id == m.id)
        .subquery()
    )
    c = checked.c
    problem = or_(c.payment_gap, c.total_gap, c.no_creator)
    count = db.scalar(select(func.count()).select_from(money))
    rows = db.execute(
        select(checked).where(problem).order_by(c.bill_date.desc(), c.bill_id.desc()).limit(MAX_FINDINGS)
    ).mappings()

    findings: list[dict] = []
    for row in rows:
        ref = {"bill_id": row["bill_id"], "bill_number": row["bill_number"], "bill_date": row["bill_date"]}
        if row["payment_gap"]:
            findings.append(
                {
                    **ref,
                    "check": "payments",
                    "message": (
                        f"Marked as paid ₹{row['paid_on_bill']:,.2f}, "
                        f"but the payment entries add up to ₹{row['paid_rows']:,.2f}"
                    ),
                }
            )
        if row["total_gap"]:
            findings.append(
                {
                    **ref,
                    "check": "total",
                    "message": (
                        f"The total is ₹{row['total']:,.2f}, "
                        f"but the items, GST and round off add up to ₹{row['line_total']:,.2f}"
                    ),
                }
            )
        if row["no_creator"]:
            findings.append({**ref, "check": "history", "message": "There is no record of who made this"})
    return count, findings


def customer_audit(db: Session, client_id: int, *, page: int, page_size: int) -> dict:
    """Who created, changed, cancelled or took payment on this customer's sales, and when."""
    bill_ids = select(Bill.id).where(_of_customer(client_id))
    payment_ids = select(BillPayment.id).join(Bill, Bill.id == BillPayment.bill_id).where(_of_customer(client_id))
    about = or_(
        and_(AuditLog.table_name == "bills", AuditLog.record_id.in_(bill_ids)),
        and_(AuditLog.table_name == "bill_payments", AuditLog.record_id.in_(payment_ids)),
        and_(AuditLog.table_name == "clients", AuditLog.record_id == client_id),
    )
    # An export covers many invoices, so it says nothing about this customer.
    where = (about, AuditLog.action != "export")
    payment_bill = (
        select(BillPayment.bill_id).where(BillPayment.id == AuditLog.record_id).correlate(AuditLog).scalar_subquery()
    )
    bill_id = case(
        (AuditLog.table_name == "bills", AuditLog.record_id),
        (AuditLog.table_name == "bill_payments", payment_bill),
        else_=cast(null(), Integer),
    )
    query = (
        select(
            AuditLog.id,
            AuditLog.timestamp,
            AuditLog.action,
            AuditLog.table_name,
            AuditLog.details,
            func.coalesce(User.name, AuditLog.actor_name, "Former user").label("user_name"),
            Bill.id.label("bill_id"),
            Bill.bill_number,
        )
        .outerjoin(User, User.id == AuditLog.user_id)
        .outerjoin(Bill, Bill.id == bill_id)
        .where(*where)
    )
    checked, findings = _findings(db, client_id)
    return {
        "items": _page(db, query, (AuditLog.timestamp.desc(), AuditLog.id.desc()), page, page_size),
        "total": db.scalar(select(func.count(AuditLog.id)).where(*where)),
        "page": page,
        "page_size": page_size,
        "checked_count": checked,
        "findings": findings,
    }
