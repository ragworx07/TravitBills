from collections import defaultdict
from datetime import date
from decimal import Decimal
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session, selectinload

from src.api.rest.dependencies import get_db, require_permission
from src.core.services.calculation_service import q2, to_decimal
from src.data.models.postgres.bill import Bill
from src.data.models.postgres.bill_payment import BillPayment
from src.data.models.postgres.material_master import MaterialMaster
from src.data.models.postgres.office_expense import OfficeExpense
from src.data.models.postgres.purchase_bill import PurchaseBill
from src.data.models.postgres.user import User
from src.schemas.finance import (
    CustomerPerformanceItem,
    ExpenseCategoryRow,
    FinanceAnalyticsResponse,
    FinanceDashboardResponse,
    GSTFilingResponse,
    GSTHSNRow,
    GSTInvoiceRow,
    MonthlyTrendPoint,
    ProductPerformanceItem,
    ProfitLossResponse,
)

router = APIRouter()


def _in_range(value: date | None, date_from: date | None, date_to: date | None) -> bool:
    if value is None:
        return False
    if date_from and value < date_from:
        return False
    if date_to and value > date_to:
        return False
    return True


def _compute_pl_and_trends(
    db: Session,
    *,
    date_from: date | None = None,
    date_to: date | None = None,
    bills: list[Bill] | None = None,
    products: dict[int, MaterialMaster] | None = None,
) -> dict:
    if bills is None:
        bills = (
            db.query(Bill)
            .options(selectinload(Bill.items))
            .filter(Bill.deleted_at == None, Bill.cancelled_at == None)
            .all()
        )
    purchases = db.query(PurchaseBill).filter(PurchaseBill.deleted_at == None, PurchaseBill.cancelled_at == None).all()
    expenses = db.query(OfficeExpense).filter(OfficeExpense.deleted_at == None).all()
    payments = (
        db.query(BillPayment)
        .join(Bill, Bill.id == BillPayment.bill_id)
        .filter(BillPayment.deleted_at == None, Bill.deleted_at == None, Bill.cancelled_at == None)
        .all()
    )
    if products is None:
        products = {p.id: p for p in db.query(MaterialMaster).all()}

    gross_sales_incl = Decimal("0")
    gross_sales_ex_gst = Decimal("0")
    sales_returns_ex_gst = Decimal("0")
    cogs = Decimal("0")
    uncosted_lines = 0
    total_received = Decimal("0")
    outstanding_receivables = Decimal("0")
    sales_count = 0

    monthly: dict[str, dict[str, Decimal]] = defaultdict(
        lambda: {
            "sales": Decimal("0"),
            "purchases": Decimal("0"),
            "expenses": Decimal("0"),
            "collections": Decimal("0"),
        }
    )

    for b in bills:
        if not _in_range(b.bill_date, date_from, date_to):
            continue
        m_key = b.bill_date.strftime("%Y-%m")
        ex_gst = to_decimal(b.subtotal)
        tot = to_decimal(b.total_amount)
        paid = to_decimal(b.paid_amount)

        if b.doc_type == "credit_note":
            sales_returns_ex_gst += ex_gst
            monthly[m_key]["sales"] -= ex_gst
            for item in b.items:
                if item.product_id and item.product_id in products:
                    prod = products[item.product_id]
                    if prod.item_type != "service":
                        cost = to_decimal(prod.purchase_price or prod.default_unit_cost)
                        cogs -= to_decimal(item.quantity) * cost
        else:
            sales_count += 1
            gross_sales_incl += tot
            gross_sales_ex_gst += ex_gst
            total_received += paid
            outstanding_receivables += max(tot - paid, Decimal("0"))
            monthly[m_key]["sales"] += ex_gst
            for item in b.items:
                if item.product_id and item.product_id in products:
                    prod = products[item.product_id]
                    if prod.item_type == "service":
                        continue
                    cost = to_decimal(prod.purchase_price or prod.default_unit_cost)
                    if cost == Decimal("0"):
                        uncosted_lines += 1
                    cogs += to_decimal(item.quantity) * cost
                else:
                    uncosted_lines += 1

    for p in payments:
        if _in_range(p.payment_date, date_from, date_to):
            monthly[p.payment_date.strftime("%Y-%m")]["collections"] += to_decimal(p.amount)

    total_purchases_incl = Decimal("0")
    outstanding_payables = Decimal("0")
    purchases_count = 0
    for pb in purchases:
        if not _in_range(pb.purchase_date, date_from, date_to):
            continue
        purchases_count += 1
        tot = to_decimal(pb.total_amount)
        paid = to_decimal(pb.paid_amount)
        total_purchases_incl += tot
        outstanding_payables += max(tot - paid, Decimal("0"))
        monthly[pb.purchase_date.strftime("%Y-%m")]["purchases"] += to_decimal(pb.subtotal)

    operating_expenses = Decimal("0")
    cat_map: dict[str, dict] = defaultdict(lambda: {"amount": Decimal("0"), "gst": Decimal("0"), "count": 0})
    for exp in expenses:
        if not _in_range(exp.date, date_from, date_to):
            continue
        gst_itc = to_decimal(exp.gst_amount) if exp.is_gst_eligible else Decimal("0")
        net_exp = max(to_decimal(exp.amount) - gst_itc, Decimal("0"))
        operating_expenses += net_exp
        cat = exp.category or "General"
        cat_map[cat]["amount"] += net_exp
        cat_map[cat]["gst"] += gst_itc
        cat_map[cat]["count"] += 1
        monthly[exp.date.strftime("%Y-%m")]["expenses"] += net_exp

    net_revenue = q2(gross_sales_ex_gst - sales_returns_ex_gst)
    cogs_q = q2(max(cogs, Decimal("0")))
    gross_profit = q2(net_revenue - cogs_q)
    op_exp_q = q2(operating_expenses)
    net_profit = q2(gross_profit - op_exp_q)

    trends = [
        MonthlyTrendPoint(
            month=m,
            sales=float(q2(vals["sales"])),
            purchases=float(q2(vals["purchases"])),
            expenses=float(q2(vals["expenses"])),
            collections=float(q2(vals["collections"])),
        )
        for m, vals in sorted(monthly.items())[-12:]
    ]

    expense_breakdown = [
        ExpenseCategoryRow(
            category=cat,
            amount=float(q2(v["amount"])),
            gst_itc=float(q2(v["gst"])),
            count=v["count"],
        )
        for cat, v in sorted(cat_map.items(), key=lambda kv: kv[1]["amount"], reverse=True)
    ]

    return {
        "total_sales": float(q2(gross_sales_incl)),
        "total_purchases": float(q2(total_purchases_incl)),
        "amount_received": float(q2(total_received)),
        "outstanding_receivables": float(q2(outstanding_receivables)),
        "outstanding_payables": float(q2(outstanding_payables)),
        "total_expenses": float(op_exp_q),
        "gross_sales_revenue": float(q2(gross_sales_ex_gst)),
        "sales_returns": float(q2(sales_returns_ex_gst)),
        "net_revenue": float(net_revenue),
        "cogs": float(cogs_q),
        "cogs_complete": uncosted_lines == 0,
        "uncosted_line_items_count": uncosted_lines,
        "gross_profit": float(gross_profit),
        "gross_margin_pct": float(q2((gross_profit / net_revenue) * Decimal("100"))) if net_revenue > 0 else 0.0,
        "net_profit": float(net_profit),
        "net_margin_pct": float(q2((net_profit / net_revenue) * Decimal("100"))) if net_revenue > 0 else 0.0,
        "sales_count": sales_count,
        "purchases_count": purchases_count,
        "monthly_trends": trends,
        "expense_breakdown": expense_breakdown,
    }


@router.get("/dashboard", response_model=FinanceDashboardResponse)
async def get_finance_dashboard(
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("finance_dashboard_view")),
):
    data = _compute_pl_and_trends(db)
    return FinanceDashboardResponse(**{k: v for k, v in data.items() if k in FinanceDashboardResponse.model_fields})


@router.get("/profit-loss", response_model=ProfitLossResponse)
async def get_profit_loss(
    date_from: date | None = None,
    date_to: date | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("pl_view")),
):
    data = _compute_pl_and_trends(db, date_from=date_from, date_to=date_to)
    return ProfitLossResponse(
        date_from=date_from,
        date_to=date_to,
        gross_sales_revenue=data["gross_sales_revenue"],
        sales_returns=data["sales_returns"],
        net_revenue=data["net_revenue"],
        cogs=data["cogs"],
        cogs_complete=data["cogs_complete"],
        uncosted_line_items_count=data["uncosted_line_items_count"],
        gross_profit=data["gross_profit"],
        gross_margin_pct=data["gross_margin_pct"],
        operating_expenses=data["total_expenses"],
        net_profit=data["net_profit"],
        net_margin_pct=data["net_margin_pct"],
        expense_breakdown=data["expense_breakdown"],
        monthly_trends=data["monthly_trends"],
    )


@router.get("/gst-summary", response_model=GSTFilingResponse)
async def get_gst_summary(
    date_from: date | None = None,
    date_to: date | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("gst_reports_view")),
):
    bills_q = (
        db.query(Bill)
        .options(selectinload(Bill.items))
        .filter(Bill.deleted_at == None, Bill.cancelled_at == None)
    )
    purchases_q = db.query(PurchaseBill).filter(PurchaseBill.deleted_at == None, PurchaseBill.cancelled_at == None)
    expenses_q = db.query(OfficeExpense).filter(OfficeExpense.deleted_at == None)
    if date_from:
        bills_q = bills_q.filter(Bill.bill_date >= date_from)
        purchases_q = purchases_q.filter(PurchaseBill.purchase_date >= date_from)
        expenses_q = expenses_q.filter(OfficeExpense.date >= date_from)
    if date_to:
        bills_q = bills_q.filter(Bill.bill_date <= date_to)
        purchases_q = purchases_q.filter(PurchaseBill.purchase_date <= date_to)
        expenses_q = expenses_q.filter(OfficeExpense.date <= date_to)
    bills = bills_q.order_by(Bill.bill_date.desc(), Bill.id.desc()).all()
    purchases = purchases_q.all()
    expenses = expenses_q.all()

    gst_sales_taxable = Decimal("0")
    non_gst_sales_total = Decimal("0")
    cn_taxable = Decimal("0")
    cn_tax = Decimal("0")
    out_cgst = Decimal("0")
    out_sgst = Decimal("0")
    out_igst = Decimal("0")

    hsn_map: dict[str, dict] = {}
    inv_rows: list[GSTInvoiceRow] = []

    for b in bills:
        if not _in_range(b.bill_date, date_from, date_to):
            continue
        sub = to_decimal(b.subtotal)
        cgst = to_decimal(b.cgst_amount)
        sgst = to_decimal(b.sgst_amount)
        igst = to_decimal(b.igst_amount)
        tax = to_decimal(b.tax_amount)

        if b.doc_type == "credit_note":
            cn_taxable += sub
            cn_tax += tax
            out_cgst -= cgst
            out_sgst -= sgst
            out_igst -= igst
            continue

        if b.is_gst:
            gst_sales_taxable += sub
            out_cgst += cgst
            out_sgst += sgst
            out_igst += igst
            for item in b.items:
                code = (item.hsn_code or "UNSPECIFIED").strip() or "UNSPECIFIED"
                entry = hsn_map.setdefault(
                    code,
                    {
                        "description": item.description,
                        "qty": Decimal("0"),
                        "taxable": Decimal("0"),
                        "cgst": Decimal("0"),
                        "sgst": Decimal("0"),
                        "igst": Decimal("0"),
                    },
                )
                entry["qty"] += to_decimal(item.quantity)
                entry["taxable"] += to_decimal(item.amount)
                entry["cgst"] += to_decimal(item.cgst_amount)
                entry["sgst"] += to_decimal(item.sgst_amount)
                entry["igst"] += to_decimal(item.igst_amount)
        else:
            non_gst_sales_total += to_decimal(b.total_amount)

        inv_rows.append(
            GSTInvoiceRow(
                id=b.id,
                bill_number=b.bill_number,
                bill_date=b.bill_date,
                customer_name=b.client_name,
                party_gstin=b.party_gstin,
                supply_type=b.supply_type,
                is_gst=bool(b.is_gst),
                taxable_value=float(q2(sub)),
                cgst_amount=float(q2(cgst)),
                sgst_amount=float(q2(sgst)),
                igst_amount=float(q2(igst)),
                total_amount=float(q2(to_decimal(b.total_amount))),
            )
        )

    in_taxable = Decimal("0")
    in_cgst = Decimal("0")
    in_sgst = Decimal("0")
    in_igst = Decimal("0")
    for pb in purchases:
        if not _in_range(pb.purchase_date, date_from, date_to):
            continue
        if pb.is_gst:
            in_taxable += to_decimal(pb.subtotal)
            in_cgst += to_decimal(pb.cgst_amount)
            in_sgst += to_decimal(pb.sgst_amount)
            in_igst += to_decimal(pb.igst_amount)

    exp_itc = sum(
        (to_decimal(exp.gst_amount) for exp in expenses if exp.is_gst_eligible and _in_range(exp.date, date_from, date_to)),
        start=Decimal("0"),
    )

    out_cgst_q = q2(max(out_cgst, Decimal("0")))
    out_sgst_q = q2(max(out_sgst, Decimal("0")))
    out_igst_q = q2(max(out_igst, Decimal("0")))
    out_total_q = q2(out_cgst_q + out_sgst_q + out_igst_q)

    in_total_itc = q2(in_cgst + in_sgst + in_igst + exp_itc)
    net_payable = q2(out_total_q - in_total_itc)

    hsn_summary = [
        GSTHSNRow(
            hsn_code=code,
            description=v["description"],
            quantity=float(v["qty"]),
            taxable_value=float(q2(v["taxable"])),
            cgst_amount=float(q2(v["cgst"])),
            sgst_amount=float(q2(v["sgst"])),
            igst_amount=float(q2(v["igst"])),
            total_tax=float(q2(v["cgst"] + v["sgst"] + v["igst"])),
        )
        for code, v in sorted(hsn_map.items(), key=lambda kv: kv[1]["taxable"], reverse=True)
    ]

    return GSTFilingResponse(
        date_from=date_from,
        date_to=date_to,
        gst_sales_taxable=float(q2(max(gst_sales_taxable - cn_taxable, Decimal("0")))),
        non_gst_sales_total=float(q2(non_gst_sales_total)),
        credit_note_taxable=float(q2(cn_taxable)),
        credit_note_tax=float(q2(cn_tax)),
        outward_cgst=float(out_cgst_q),
        outward_sgst=float(out_sgst_q),
        outward_igst=float(out_igst_q),
        outward_total_tax=float(out_total_q),
        inward_taxable=float(q2(in_taxable)),
        inward_cgst=float(q2(in_cgst)),
        inward_sgst=float(q2(in_sgst)),
        inward_igst=float(q2(in_igst)),
        expense_itc=float(q2(exp_itc)),
        inward_total_itc=float(in_total_itc),
        net_gst_payable=float(net_payable),
        hsn_summary=hsn_summary,
        invoices=inv_rows,
    )


@router.get("/analytics", response_model=FinanceAnalyticsResponse)
async def get_finance_analytics(
    date_from: date | None = None,
    date_to: date | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("finance_dashboard_view")),
):
    bills = (
        db.query(Bill)
        .options(selectinload(Bill.items))
        .filter(Bill.deleted_at == None, Bill.cancelled_at == None)
        .all()
    )
    all_products = {p.id: p for p in db.query(MaterialMaster).all()}
    pl_data = _compute_pl_and_trends(db, date_from=date_from, date_to=date_to, bills=bills, products=all_products)
    products = {pid: p for pid, p in all_products.items() if p.active}

    prod_map: dict[tuple[int | None, str], dict] = {}
    cust_map: dict[tuple[int | None, str], dict] = {}

    for b in bills:
        if not _in_range(b.bill_date, date_from, date_to) or b.doc_type == "credit_note":
            continue
        c_key = (b.client_id, b.client_name)
        c_entry = cust_map.setdefault(
            c_key,
            {"count": 0, "sales": Decimal("0"), "paid": Decimal("0")},
        )
        c_entry["count"] += 1
        c_entry["sales"] += to_decimal(b.total_amount)
        c_entry["paid"] += to_decimal(b.paid_amount)

        for item in b.items:
            p_key = (item.product_id, item.description)
            p_entry = prod_map.setdefault(
                p_key,
                {"qty": Decimal("0"), "rev": Decimal("0"), "cost": Decimal("0")},
            )
            qty = to_decimal(item.quantity)
            p_entry["qty"] += qty
            p_entry["rev"] += to_decimal(item.amount)
            if item.product_id and item.product_id in products:
                prod = products[item.product_id]
                p_entry["cost"] += qty * to_decimal(prod.purchase_price or prod.default_unit_cost)

    top_products = [
        ProductPerformanceItem(
            product_id=pid,
            name=name,
            quantity_sold=float(vals["qty"]),
            revenue=float(q2(vals["rev"])),
            estimated_cost=float(q2(vals["cost"])),
        )
        for (pid, name), vals in sorted(prod_map.items(), key=lambda kv: kv[1]["rev"], reverse=True)[:15]
    ]

    top_customers = [
        CustomerPerformanceItem(
            client_id=cid,
            customer_name=cname,
            invoice_count=vals["count"],
            total_sales=float(q2(vals["sales"])),
            total_paid=float(q2(vals["paid"])),
            outstanding=float(q2(max(vals["sales"] - vals["paid"], Decimal("0")))),
        )
        for (cid, cname), vals in sorted(cust_map.items(), key=lambda kv: kv[1]["sales"], reverse=True)[:15]
    ]

    cat_val: dict[str, Decimal] = defaultdict(lambda: Decimal("0"))
    for p in products.values():
        if (p.item_type or "goods") == "goods" and to_decimal(p.current_stock) > 0:
            cost = to_decimal(p.purchase_price or p.default_unit_cost)
            cat_val[p.category or "General"] += to_decimal(p.current_stock) * cost

    inventory_value_by_category = [
        {"category": cat, "value": float(q2(val))}
        for cat, val in sorted(cat_val.items(), key=lambda kv: kv[1], reverse=True)
    ]

    return FinanceAnalyticsResponse(
        monthly_trends=pl_data["monthly_trends"],
        top_products=top_products,
        top_customers=top_customers,
        inventory_value_by_category=inventory_value_by_category,
    )
