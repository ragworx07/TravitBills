from dataclasses import dataclass

from sqlalchemy.orm import Session

from src.data.models.postgres.audit_log import AuditLog
from src.data.models.postgres.bill import Bill
from src.data.models.postgres.bill_payment import BillPayment
from src.data.models.postgres.client import Client
from src.data.models.postgres.material_master import MaterialMaster
from src.data.models.postgres.office_expense import OfficeExpense
from src.data.models.postgres.purchase_bill import PurchaseBill, PurchaseBillPayment
from src.data.models.postgres.stock_movement import StockMovement
from src.data.models.postgres.user import User
from src.data.models.postgres.vendor_master import VendorMaster

MAX_DETAILS_LENGTH = 500

PERMISSION_LABELS = {
    "tab_billing": "Billing Section",
    "tab_all_bills": "All Bills Register",
    "tab_inventory": "Inventory Dashboard",
    "tab_products": "Products Master",
    "tab_suppliers": "Suppliers Master",
    "tab_purchase_bills": "Purchase Bills",
    "tab_stock": "Stock Management",
    "tab_finance": "Finance Dashboard",
    "tab_profit_loss": "Profit & Loss",
    "tab_gst": "GST Filing Details",
    "tab_analytics": "Finance Analytics",
    "tab_reports": "Reports Hub",
    "tab_settings": "Settings",
    "tab_org_settings": "Organization Settings",
    "bill_create": "Create Sales Invoices",
    "bill_edit": "Edit Sales Invoices",
    "bill_cancel": "Cancel Sales Invoices",
    "bill_delete": "Delete Cancelled Invoices",
    "bill_price_override": "Override Selling Price on Bill",
    "bill_discount_apply": "Apply Bill Discounts",
    "bill_print": "Print Invoices",
    "bill_payment_record": "Record Customer Payments",
    "customer_manage": "Add / Edit Customers",
    "customer_delete": "Delete / Deactivate Customers",
    "product_manage": "Add / Edit Products",
    "product_toggle_active": "Activate / Deactivate Products",
    "product_delete": "Delete Products",
    "supplier_manage": "Manage Suppliers",
    "purchase_create": "Create Purchase Bills",
    "purchase_cancel": "Cancel Purchase Bills",
    "purchase_payment_record": "Record Supplier Payments",
    "stock_adjust": "Adjust Inventory Stock",
    "finance_dashboard_view": "View Finance Dashboard",
    "expense_manage": "Manage Business Expenses",
    "expense_delete": "Delete Business Expenses",
    "pl_view": "View Profit & Loss",
    "gst_reports_view": "View GST Reports",
    "reports_export": "Export Reports",
    "settings_general_edit": "Edit General Settings",
    "org_details_edit": "Edit Organization Details",
    "user_manage": "Manage Users",
    "role_manage": "Manage Roles & Permissions",
    "audit_view": "View Audit Logs",
    "backup_manage": "Manage Backups",
    "ai_query_use": "Use AI Assistant",
}

ROLE_PERMISSIONS_RECORD_ID = 1
CUSTOM_ROLES_RECORD_ID = 2


def _clip_details(details: str | None) -> str | None:
    text = details.strip() if isinstance(details, str) else ""
    if not text:
        return None
    return text[:MAX_DETAILS_LENGTH]


def log_action(db: Session, user: User, action: str, table_name: str, record_id: int, details: str | None = None) -> None:
    text = _clip_details(details)
    if not text and record_id:
        context = resolve_audit_context(db, [(table_name, int(record_id))]).get((table_name, int(record_id)))
        if context:
            text = _clip_details(_join(context.context_label, context.subject))
    db.add(
        AuditLog(
            user_id=user.id,
            actor_name=user.name,
            actor_email=user.email,
            action=action,
            table_name=table_name,
            record_id=record_id,
            details=text,
        )
    )
    db.commit()


def permission_label(key: str) -> str:
    if key in PERMISSION_LABELS:
        return PERMISSION_LABELS[key]
    return key.replace("_", " ").strip().title()


def role_label(role: str) -> str:
    return str(role or "role").replace("_", " ").strip().title()


def summarize_permission_changes(old: dict, new: dict) -> str | None:
    old_map = old if isinstance(old, dict) else {}
    new_map = new if isinstance(new, dict) else {}
    lines: list[str] = []
    for role in sorted({str(key) for key in list(old_map.keys()) + list(new_map.keys())}):
        old_keys = {str(item) for item in (old_map.get(role) or [])}
        new_keys = {str(item) for item in (new_map.get(role) or [])}
        enabled = sorted(new_keys - old_keys)
        disabled = sorted(old_keys - new_keys)
        if not enabled and not disabled:
            continue
        parts: list[str] = []
        if enabled:
            parts.append("on " + ", ".join(permission_label(key) for key in enabled))
        if disabled:
            parts.append("off " + ", ".join(permission_label(key) for key in disabled))
        lines.append(f"{role_label(role)}: {'; '.join(parts)}")
    return _clip_details("; ".join(lines)) if lines else None


@dataclass
class AuditContext:
    context_label: str | None = None
    subject: str | None = None


def _money(value: object) -> str:
    try:
        amount = float(value or 0)
    except (TypeError, ValueError):
        return ""
    return f"₹{amount:,.2f}"


def _join(*parts: object) -> str:
    return " · ".join(str(part).strip() for part in parts if str(part or "").strip())


def _load_map(db: Session, model, ids: set[int]) -> dict[int, object]:
    if not ids:
        return {}
    return {row.id: row for row in db.query(model).filter(model.id.in_(ids)).all()}


def resolve_audit_context(db: Session, records: list[tuple[str, int]]) -> dict[tuple[str, int], AuditContext]:
    grouped: dict[str, set[int]] = {}
    for table_name, record_id in records:
        if table_name and record_id:
            grouped.setdefault(table_name, set()).add(int(record_id))

    bills = _load_map(db, Bill, grouped.get("bills", set()))
    bill_payments = _load_map(db, BillPayment, grouped.get("bill_payments", set()))
    purchase_bills = _load_map(db, PurchaseBill, grouped.get("purchase_bills", set()))
    purchase_payments = _load_map(db, PurchaseBillPayment, grouped.get("purchase_bill_payments", set()))
    clients = _load_map(db, Client, grouped.get("clients", set()))
    suppliers = _load_map(db, VendorMaster, grouped.get("vendor_master", set()))
    products = _load_map(db, MaterialMaster, grouped.get("material_master", set()))
    movements = _load_map(db, StockMovement, grouped.get("stock_movements", set()))
    expenses = _load_map(db, OfficeExpense, grouped.get("office_expenses", set()))
    users = _load_map(db, User, grouped.get("users", set()))

    resolved: dict[tuple[str, int], AuditContext] = {}

    def put(table_name: str, record_id: int, label: str | None, subject: str | None) -> None:
        resolved[(table_name, record_id)] = AuditContext(context_label=label, subject=subject)

    for rid, row in bills.items():
        put("bills", rid, "Billing", _join(row.bill_number, row.client_name, _money(row.total_amount)))
    for rid, row in bill_payments.items():
        put("bill_payments", rid, "Billing", _join(f"Bill #{row.bill_id}", _money(row.amount), row.payment_mode))
    for rid, row in purchase_bills.items():
        put("purchase_bills", rid, "Inventory", _join(row.bill_number, row.supplier_name, _money(row.total_amount)))
    for rid, row in purchase_payments.items():
        put("purchase_bill_payments", rid, "Inventory", _join(f"PB #{row.purchase_bill_id}", _money(row.amount)))
    for rid, row in clients.items():
        put("clients", rid, "Customers", _join(row.company_name or row.name, row.phone))
    for rid, row in suppliers.items():
        put("vendor_master", rid, "Suppliers", _join(row.company_name or row.name, row.phone))
    for rid, row in products.items():
        put("material_master", rid, "Products", _join(row.name, row.sku, row.unit))
    for rid, row in movements.items():
        put("stock_movements", rid, "Stock", _join(row.movement_type, f"{row.quantity_change:+g}", row.reference_no))
    for rid, row in expenses.items():
        put("office_expenses", rid, "Expenses", _join(row.item_name or row.category, _money(row.amount)))
    for rid, row in users.items():
        put("users", rid, "Organization", _join(row.name, row.email))

    return resolved


def summarize_custom_role_changes(old: list, new: list) -> str | None:
    def role_id(item: object) -> str:
        if isinstance(item, dict):
            return str(item.get("role") or item.get("customId") or item.get("id") or item.get("value") or "")
        return ""

    def role_name(item: object) -> str:
        if isinstance(item, dict):
            return str(item.get("title") or item.get("label") or item.get("name") or item.get("role") or item.get("id") or "custom role")
        return "custom role"

    old_list = old if isinstance(old, list) else []
    new_list = new if isinstance(new, list) else []
    old_by_id = {role_id(item): item for item in old_list if role_id(item)}
    new_by_id = {role_id(item): item for item in new_list if role_id(item)}
    added = [role_name(new_by_id[key]) for key in new_by_id.keys() - old_by_id.keys()]
    removed = [role_name(old_by_id[key]) for key in old_by_id.keys() - new_by_id.keys()]
    parts: list[str] = []
    if added:
        parts.append("added " + ", ".join(added))
    if removed:
        parts.append("removed " + ", ".join(removed))
    if not parts and old_list != new_list:
        parts.append("updated custom role definitions")
    return _clip_details("; ".join(parts)) if parts else None
