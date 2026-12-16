from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from typing import Any, Callable

from fastapi import HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from src.api.rest.dependencies import user_has_permission
from src.data.models.postgres.bill import Bill
from src.data.models.postgres.client import Client
from src.data.models.postgres.material_master import MaterialMaster
from src.data.models.postgres.office_expense import OfficeExpense
from src.data.models.postgres.purchase_bill import PurchaseBill
from src.data.models.postgres.user import User
from src.data.models.postgres.vendor_master import VendorMaster
from src.schemas.chat import AIChatAction, AIChatResponse, ChatIntentExtraction


def _to_float(value: Any) -> float:
    if value is None:
        return 0.0
    if isinstance(value, Decimal):
        return float(value)
    return float(value)


class DBQueryService:
    """Deterministic business query handlers used when the SQL LLM is unavailable."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.intent_registry: dict[str, Callable[[ChatIntentExtraction, User], AIChatResponse]] = {
            "sales_summary": self.sales_summary,
            "pending_payments": self.pending_payments,
            "inventory_stock": self.inventory_stock,
            "low_stock_alerts": self.low_stock_alerts,
            "purchase_report": self.purchase_report,
            "supplier_summary": self.supplier_summary,
            "customer_details": self.customer_details,
            "invoice_reports": self.invoice_reports,
            "gst_summary": self.gst_summary,
            "profit_loss": self.profit_loss,
            "business_expenses": self.business_expenses,
            "navigation_guidance": self.navigation_guidance,
            "workflow_help": self.workflow_help,
            "general_inquiry": self.general_inquiry,
            "help": self.help_response,
        }

    def run(self, extraction: ChatIntentExtraction, user: User) -> AIChatResponse:
        if not user_has_permission(self.db, user, "ai_query_use"):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Missing permission: ai_query_use")
        handler = self.intent_registry.get(extraction.intent, self.help_response)
        return handler(extraction, user)

    def _date_bounds(self, extraction: ChatIntentExtraction) -> tuple[date | None, date | None]:
        today = date.today()
        dr = extraction.date_range
        if dr == "today":
            return today, today
        if dr == "this_week":
            return today - timedelta(days=today.weekday()), today
        if dr == "this_month":
            return today.replace(day=1), today
        if dr == "last_month":
            first_this = today.replace(day=1)
            last_prev = first_this - timedelta(days=1)
            return last_prev.replace(day=1), last_prev
        if dr == "this_year":
            return date(today.year, 1, 1), today
        if dr == "custom" and extraction.start_date and extraction.end_date:
            return date.fromisoformat(extraction.start_date), date.fromisoformat(extraction.end_date)
        return None, None

    def _check_perm(self, user: User, perm: str, label: str) -> AIChatResponse | None:
        if user_has_permission(self.db, user, perm):
            return None
        return AIChatResponse(
            type="text",
            title="Access Restricted",
            text=f"Your role does not include permission to view {label}.",
            intent="help",
        )

    def sales_summary(self, extraction: ChatIntentExtraction, user: User) -> AIChatResponse:
        if denied := self._check_perm(user, "finance_dashboard_view", "sales & finance summaries"):
            return denied
        start_d, end_d = self._date_bounds(extraction)
        q = self.db.query(Bill).filter(Bill.deleted_at == None, Bill.status != "cancelled", Bill.cancelled_at == None)
        if start_d:
            q = q.filter(Bill.bill_date >= start_d)
        if end_d:
            q = q.filter(Bill.bill_date <= end_d)
        bills = q.all()
        total_sales = sum(
            -_to_float(b.total_amount) if b.doc_type == "credit_note" else _to_float(b.total_amount)
            for b in bills
        )
        collected = sum(_to_float(b.paid_amount) for b in bills if b.doc_type != "credit_note")
        outstanding = max(total_sales - collected, 0.0)
        return AIChatResponse(
            type="card",
            title="Sales Summary",
            summary=f"Across {len(bills)} active document(s) (net of credit notes).",
            cards=[
                {"label": "Invoices Count", "value": len(bills)},
                {"label": "Total Sales", "value": round(total_sales, 2)},
                {"label": "Amount Collected", "value": round(collected, 2)},
                {"label": "Outstanding Receivables", "value": round(outstanding, 2)},
            ],
            intent="sales_summary",
            actions=[AIChatAction(label="Open All Bills", url="/billing/all-bills")],
        )

    def pending_payments(self, extraction: ChatIntentExtraction, user: User) -> AIChatResponse:
        if denied := self._check_perm(user, "tab_all_bills", "invoice receivables"):
            return denied
        rows_q = (
            self.db.query(Bill)
            .filter(
                Bill.deleted_at == None,
                Bill.status.in_(["unpaid", "partial"]),
                Bill.cancelled_at == None,
            )
            .order_by(Bill.bill_date.desc(), Bill.id.desc())
            .limit(extraction.limit)
            .all()
        )
        rows = [
            [
                b.bill_number,
                str(b.bill_date),
                b.client_name,
                round(_to_float(b.total_amount), 2),
                round(_to_float(b.paid_amount), 2),
                round(max(_to_float(b.total_amount) - _to_float(b.paid_amount), 0.0), 2),
                b.status,
            ]
            for b in rows_q
        ]
        return AIChatResponse(
            type="table",
            title="Pending Customer Receivables",
            summary=f"{len(rows)} invoice(s) with pending balance.",
            columns=["Invoice #", "Date", "Customer", "Total", "Paid", "Balance", "Status"],
            rows=rows,
            intent="pending_payments",
            actions=[AIChatAction(label="Manage Bills", url="/billing/all-bills")],
        )

    def inventory_stock(self, extraction: ChatIntentExtraction, user: User) -> AIChatResponse:
        if denied := self._check_perm(user, "tab_inventory", "inventory stock"):
            return denied
        q = self.db.query(MaterialMaster).filter(MaterialMaster.active == True)
        if extraction.product_name:
            term = f"%{extraction.product_name}%"
            q = q.filter(MaterialMaster.name.ilike(term))
        products = q.order_by(MaterialMaster.name.asc()).limit(extraction.limit).all()
        rows = [
            [
                p.name,
                p.sku or "-",
                p.category or "-",
                p.unit,
                round(_to_float(p.current_stock), 3),
                round(_to_float(p.reorder_level), 3),
                round(_to_float(p.selling_price), 2),
                round(_to_float(p.tax_rate), 2),
            ]
            for p in products
        ]
        return AIChatResponse(
            type="table",
            title="Active Products & Stock",
            summary=f"Showing {len(rows)} active product(s).",
            columns=["Product", "SKU", "Category", "Unit", "Stock", "Reorder Level", "Selling Price", "GST %"],
            rows=rows,
            intent="inventory_stock",
            actions=[AIChatAction(label="Open Products", url="/inventory/products")],
        )

    def low_stock_alerts(self, extraction: ChatIntentExtraction, user: User) -> AIChatResponse:
        if denied := self._check_perm(user, "tab_stock", "low stock alerts"):
            return denied
        products = (
            self.db.query(MaterialMaster)
            .filter(
                MaterialMaster.active == True,
                MaterialMaster.item_type != "service",
                (MaterialMaster.current_stock <= 0)
                | ((MaterialMaster.reorder_level > 0) & (MaterialMaster.current_stock <= MaterialMaster.reorder_level)),
            )
            .order_by(MaterialMaster.current_stock.asc(), MaterialMaster.name.asc())
            .limit(extraction.limit)
            .all()
        )
        rows = [
            [
                p.name,
                p.sku or "-",
                p.unit,
                round(_to_float(p.current_stock), 3),
                round(_to_float(p.reorder_level), 3),
                "Out of Stock" if _to_float(p.current_stock) <= 0 else "Low Stock",
            ]
            for p in products
        ]
        return AIChatResponse(
            type="table",
            title="Low Stock & Out-of-Stock Alerts",
            summary=f"{len(rows)} item(s) at or below reorder level.",
            columns=["Product", "SKU", "Unit", "Available Stock", "Reorder Level", "Alert"],
            rows=rows,
            intent="low_stock_alerts",
            actions=[AIChatAction(label="Open Stock Management", url="/inventory/stock")],
        )

    def purchase_report(self, extraction: ChatIntentExtraction, user: User) -> AIChatResponse:
        if denied := self._check_perm(user, "tab_purchase_bills", "purchase bills"):
            return denied
        start_d, end_d = self._date_bounds(extraction)
        q = self.db.query(PurchaseBill).filter(PurchaseBill.deleted_at == None, PurchaseBill.status != "cancelled")
        if start_d:
            q = q.filter(PurchaseBill.purchase_date >= start_d)
        if end_d:
            q = q.filter(PurchaseBill.purchase_date <= end_d)
        if extraction.supplier_name:
            q = q.filter(PurchaseBill.supplier_name.ilike(f"%{extraction.supplier_name}%"))
        bills = q.order_by(PurchaseBill.purchase_date.desc(), PurchaseBill.id.desc()).limit(extraction.limit).all()
        rows = [
            [
                b.bill_number,
                b.supplier_invoice_no,
                str(b.purchase_date),
                b.supplier_name,
                round(_to_float(b.total_amount), 2),
                round(_to_float(b.paid_amount), 2),
                b.status,
            ]
            for b in bills
        ]
        return AIChatResponse(
            type="table",
            title="Purchase Bills",
            summary=f"{len(rows)} purchase bill(s) found.",
            columns=["Ref #", "Supplier Inv #", "Date", "Supplier", "Total", "Paid", "Status"],
            rows=rows,
            intent="purchase_report",
            actions=[AIChatAction(label="Open Purchase Bills", url="/inventory/purchase-bills")],
        )

    def supplier_summary(self, extraction: ChatIntentExtraction, user: User) -> AIChatResponse:
        if denied := self._check_perm(user, "tab_suppliers", "suppliers"):
            return denied
        suppliers = self.db.query(VendorMaster).filter(VendorMaster.active == True).order_by(VendorMaster.name.asc()).limit(extraction.limit).all()
        rows = [
            [s.name, s.company_name or "-", s.phone or "-", s.gst_number or "-", s.state or "-", s.payment_terms or "-"]
            for s in suppliers
        ]
        return AIChatResponse(
            type="table",
            title="Active Suppliers",
            summary=f"{len(rows)} active supplier(s).",
            columns=["Supplier", "Business Name", "Phone", "GSTIN", "State", "Terms"],
            rows=rows,
            intent="supplier_summary",
            actions=[AIChatAction(label="Open Suppliers", url="/inventory/suppliers")],
        )

    def customer_details(self, extraction: ChatIntentExtraction, user: User) -> AIChatResponse:
        if denied := self._check_perm(user, "tab_billing", "customers"):
            return denied
        q = self.db.query(Client).filter(Client.deleted_at == None)
        if extraction.customer_name:
            q = q.filter(Client.name.ilike(f"%{extraction.customer_name}%"))
        customers = q.order_by(Client.name.asc()).limit(extraction.limit).all()
        rows = [
            [c.name, c.company_name or "-", c.phone or "-", c.gst_number or "-", c.city or "-", c.state or "-"]
            for c in customers
        ]
        return AIChatResponse(
            type="table",
            title="Customers",
            summary=f"{len(rows)} customer(s) matched.",
            columns=["Name", "Company", "Phone", "GSTIN", "City", "State"],
            rows=rows,
            intent="customer_details",
            actions=[AIChatAction(label="Open Billing", url="/billing")],
        )

    def invoice_reports(self, extraction: ChatIntentExtraction, user: User) -> AIChatResponse:
        if denied := self._check_perm(user, "tab_all_bills", "sales invoices"):
            return denied
        start_d, end_d = self._date_bounds(extraction)
        q = self.db.query(Bill).filter(Bill.deleted_at == None)
        if start_d:
            q = q.filter(Bill.bill_date >= start_d)
        if end_d:
            q = q.filter(Bill.bill_date <= end_d)
        if extraction.customer_name:
            q = q.filter(Bill.client_name.ilike(f"%{extraction.customer_name}%"))
        bills = q.order_by(Bill.bill_date.desc(), Bill.id.desc()).limit(extraction.limit).all()
        rows = [
            [
                b.bill_number,
                str(b.bill_date),
                b.client_name,
                "GST" if b.is_gst else "Non-GST",
                round(_to_float(b.total_amount), 2),
                round(_to_float(b.paid_amount), 2),
                b.status,
            ]
            for b in bills
        ]
        return AIChatResponse(
            type="table",
            title="Sales Invoices",
            summary=f"{len(rows)} invoice(s) found.",
            columns=["Invoice #", "Date", "Customer", "Type", "Total", "Paid", "Status"],
            rows=rows,
            intent="invoice_reports",
            actions=[AIChatAction(label="Open All Bills", url="/billing/all-bills")],
        )

    def gst_summary(self, extraction: ChatIntentExtraction, user: User) -> AIChatResponse:
        if denied := self._check_perm(user, "gst_reports_view", "GST reports"):
            return denied
        start_d, end_d = self._date_bounds(extraction)
        q = self.db.query(Bill).filter(Bill.deleted_at == None, Bill.status != "cancelled", Bill.cancelled_at == None)
        if start_d:
            q = q.filter(Bill.bill_date >= start_d)
        if end_d:
            q = q.filter(Bill.bill_date <= end_d)
        bills = q.all()
        sign = lambda b: -1.0 if b.doc_type == "credit_note" else 1.0
        taxable = sum(sign(b) * _to_float(b.subtotal) for b in bills if b.is_gst)
        cgst = sum(sign(b) * _to_float(b.cgst_amount) for b in bills if b.is_gst)
        sgst = sum(sign(b) * _to_float(b.sgst_amount) for b in bills if b.is_gst)
        igst = sum(sign(b) * _to_float(b.igst_amount) for b in bills if b.is_gst)
        return AIChatResponse(
            type="card",
            title="GST Output Summary",
            summary="Internal GST summary from sales invoices (verify on GST portal before filing).",
            cards=[
                {"label": "Taxable Turnover", "value": round(taxable, 2)},
                {"label": "CGST", "value": round(cgst, 2)},
                {"label": "SGST", "value": round(sgst, 2)},
                {"label": "IGST", "value": round(igst, 2)},
            ],
            intent="gst_summary",
            actions=[AIChatAction(label="Open GST Filing Details", url="/finance/gst")],
        )

    def profit_loss(self, extraction: ChatIntentExtraction, user: User) -> AIChatResponse:
        if denied := self._check_perm(user, "pl_view", "Profit & Loss"):
            return denied
        start_d, end_d = self._date_bounds(extraction)
        sales_q = self.db.query(Bill).filter(Bill.deleted_at == None, Bill.status != "cancelled", Bill.cancelled_at == None)
        exp_q = self.db.query(OfficeExpense).filter(OfficeExpense.deleted_at == None)
        if start_d:
            sales_q = sales_q.filter(Bill.bill_date >= start_d)
            exp_q = exp_q.filter(OfficeExpense.date >= start_d)
        if end_d:
            sales_q = sales_q.filter(Bill.bill_date <= end_d)
            exp_q = exp_q.filter(OfficeExpense.date <= end_d)
        revenue = sum(
            -_to_float(b.subtotal) if b.doc_type == "credit_note" else _to_float(b.subtotal)
            for b in sales_q.all()
        )
        expenses = sum(_to_float(e.amount) for e in exp_q.all())
        return AIChatResponse(
            type="card",
            title="Revenue & Operating Expenses Snapshot",
            summary="Open the full Profit & Loss page for item-level COGS calculation.",
            cards=[
                {"label": "Net Revenue (Excl. Tax)", "value": round(revenue, 2)},
                {"label": "Operating Expenses", "value": round(expenses, 2)},
            ],
            intent="profit_loss",
            actions=[AIChatAction(label="Open Profit & Loss", url="/finance/profit-loss")],
        )

    def business_expenses(self, extraction: ChatIntentExtraction, user: User) -> AIChatResponse:
        if denied := self._check_perm(user, "finance_dashboard_view", "business expenses"):
            return denied
        start_d, end_d = self._date_bounds(extraction)
        q = self.db.query(OfficeExpense).filter(OfficeExpense.deleted_at == None)
        if start_d:
            q = q.filter(OfficeExpense.date >= start_d)
        if end_d:
            q = q.filter(OfficeExpense.date <= end_d)
        if extraction.expense_category:
            q = q.filter(OfficeExpense.category.ilike(f"%{extraction.expense_category}%"))
        items = q.order_by(OfficeExpense.date.desc(), OfficeExpense.id.desc()).limit(extraction.limit).all()
        rows = [[str(e.date), e.item_name, e.category, e.vendor_name or "-", round(_to_float(e.amount), 2)] for e in items]
        return AIChatResponse(
            type="table",
            title="Business Expenses",
            summary=f"{len(rows)} expense entry(ies).",
            columns=["Date", "Expense", "Category", "Vendor", "Amount"],
            rows=rows,
            intent="business_expenses",
            actions=[AIChatAction(label="Open Finance Dashboard", url="/finance")],
        )

    def navigation_guidance(self, extraction: ChatIntentExtraction, user: User) -> AIChatResponse:
        target = (extraction.target_action or "billing").lower()
        routes = {
            "billing": ("General Billing", "/billing", "Create GST & non-GST invoices, add customers/products inline, apply discounts, and print."),
            "all_bills": ("All Bills", "/billing/all-bills", "Search, filter, sort, record payments, cancel, or print any sales invoice."),
            "inventory": ("Inventory Dashboard", "/inventory", "View active products, stock valuation, low-stock alerts, and recent stock movements."),
            "products": ("Product Details", "/inventory/products", "Manage products, SKUs, HSN codes, GST rates, purchase/selling prices, and reorder levels."),
            "suppliers": ("Supplier Details", "/inventory/suppliers", "Manage suppliers, GSTINs, payment terms, and supplier payable balances."),
            "purchase_bills": ("Purchase Bills", "/inventory/purchase-bills", "Record supplier purchase invoices and automatically update product stock."),
            "stock": ("Stock Management", "/inventory/stock", "Post stock adjustments and audit complete product-wise stock movement history."),
            "finance": ("Finance Dashboard", "/finance", "Review live sales, purchases, receivables, expenses, and record operating expenses."),
            "profit_loss": ("Profit & Loss", "/finance/profit-loss", "Analyze period-wise revenue, COGS, gross profit, operating expenses, and net profit."),
            "gst": ("GST Filing Details", "/finance/gst", "Inspect CGST, SGST, IGST, taxable turnover, ITC, and download GST registers."),
            "analytics": ("Financial Analytics", "/finance/analytics", "Explore sales, purchase, product, customer, and collection charts."),
            "reports": ("Unified Reports", "/finance/reports", "Export sales, purchase, stock, customer, supplier, expense, and GST reports."),
            "settings": ("Settings & Organization", "/settings/general", "Configure billing rules, preferences, updates, backups, users, roles, and audit logs."),
        }
        title, url, desc = routes.get(target, routes["billing"])
        return AIChatResponse(
            type="text",
            title=title,
            text=desc,
            actions=[AIChatAction(label=f"Open {title}", url=url)],
            intent="navigation_guidance",
        )

    def workflow_help(self, extraction: ChatIntentExtraction, user: User) -> AIChatResponse:
        return self.help_response(extraction, user)

    def general_inquiry(self, extraction: ChatIntentExtraction, user: User) -> AIChatResponse:
        return self.help_response(extraction, user)

    def help_response(self, extraction: ChatIntentExtraction, user: User) -> AIChatResponse:
        return AIChatResponse(
            type="text",
            title="Business ERP AI Assistant",
            text=(
                "Ask about your live sales invoices, customer receivables, product stock levels, "
                "low-stock alerts, supplier purchase bills, business expenses, Profit & Loss, or GST totals."
            ),
            actions=[
                AIChatAction(label="General Billing", url="/billing"),
                AIChatAction(label="Inventory", url="/inventory"),
                AIChatAction(label="Finance", url="/finance"),
            ],
            intent="help",
        )
