from src.data.models.postgres.enums import UserRole

ADMIN_ROLES = (UserRole.OWNER, UserRole.ADMINISTRATOR)

ASSIGNED_ROLES = (
    *ADMIN_ROLES,
    UserRole.CLIENT_MANAGER,
    UserRole.PROJECT_MANAGER,
    UserRole.PROJECT_COORDINATOR,
    UserRole.SUPERVISOR,
    UserRole.ACCOUNTANT,
)

CLIENT_ROLES = ASSIGNED_ROLES
MASTER_WRITE_ROLES = ASSIGNED_ROLES
FINANCE_ROLES = ASSIGNED_ROLES

ALL_PERMISSION_KEYS: tuple[str, ...] = (
    # Navigation Tabs
    "tab_billing",
    "tab_all_bills",
    "tab_inventory",
    "tab_products",
    "tab_suppliers",
    "tab_purchase_bills",
    "tab_stock",
    "tab_finance",
    "tab_profit_loss",
    "tab_gst",
    "tab_analytics",
    "tab_reports",
    "tab_settings",
    "tab_org_settings",
    # Billing & Customer Operations
    "bill_create",
    "bill_edit",
    "bill_cancel",
    "bill_delete",
    "bill_price_override",
    "bill_discount_apply",
    "bill_print",
    "bill_payment_record",
    "customer_manage",
    "customer_delete",
    # Inventory & Supplier Operations
    "product_manage",
    "product_toggle_active",
    "product_delete",
    "supplier_manage",
    "purchase_create",
    "purchase_cancel",
    "purchase_payment_record",
    "stock_adjust",
    # Finance & Expense Operations
    "finance_dashboard_view",
    "expense_manage",
    "expense_delete",
    "pl_view",
    "gst_reports_view",
    "reports_export",
    # Settings, Organization & AI
    "settings_general_edit",
    "org_details_edit",
    "user_manage",
    "role_manage",
    "audit_view",
    "backup_manage",
    "ai_query_use",
)

DEFAULT_ROLE_PERMISSIONS: dict[str, list[str]] = {
    "administrator": list(ALL_PERMISSION_KEYS),
    "owner": list(ALL_PERMISSION_KEYS),
    "client_manager": [
        "tab_billing",
        "tab_all_bills",
        "tab_inventory",
        "tab_products",
        "tab_suppliers",
        "tab_purchase_bills",
        "tab_stock",
        "tab_finance",
        "tab_profit_loss",
        "tab_gst",
        "tab_analytics",
        "tab_reports",
        "bill_create",
        "bill_edit",
        "bill_cancel",
        "bill_price_override",
        "bill_discount_apply",
        "bill_print",
        "bill_payment_record",
        "customer_manage",
        "product_manage",
        "supplier_manage",
        "purchase_create",
        "purchase_payment_record",
        "finance_dashboard_view",
        "expense_manage",
        "pl_view",
        "gst_reports_view",
        "reports_export",
        "ai_query_use",
    ],
    "accountant": [
        "tab_billing",
        "tab_all_bills",
        "tab_inventory",
        "tab_products",
        "tab_suppliers",
        "tab_purchase_bills",
        "tab_stock",
        "tab_finance",
        "tab_profit_loss",
        "tab_gst",
        "tab_analytics",
        "tab_reports",
        "bill_create",
        "bill_edit",
        "bill_print",
        "bill_payment_record",
        "customer_manage",
        "supplier_manage",
        "purchase_create",
        "purchase_payment_record",
        "finance_dashboard_view",
        "expense_manage",
        "pl_view",
        "gst_reports_view",
        "reports_export",
        "ai_query_use",
    ],
    "project_manager": [
        "tab_billing",
        "tab_all_bills",
        "tab_inventory",
        "tab_products",
        "tab_suppliers",
        "tab_purchase_bills",
        "tab_stock",
        "bill_create",
        "bill_edit",
        "bill_print",
        "bill_payment_record",
        "customer_manage",
        "product_manage",
        "product_toggle_active",
        "supplier_manage",
        "purchase_create",
        "purchase_payment_record",
        "stock_adjust",
        "ai_query_use",
    ],
    "project_coordinator": [
        "tab_billing",
        "tab_all_bills",
        "tab_inventory",
        "tab_products",
        "tab_stock",
        "bill_create",
        "bill_print",
        "bill_payment_record",
        "customer_manage",
        "product_manage",
        "stock_adjust",
    ],
    "supervisor": [
        "tab_billing",
        "tab_all_bills",
        "tab_inventory",
        "tab_products",
        "tab_stock",
        "bill_create",
        "bill_print",
        "customer_manage",
        "stock_adjust",
    ],
}


def is_admin_role(role: object) -> bool:
    val = getattr(role, "value", role)
    return str(val or "").strip().lower() in {"owner", "administrator"}


RESERVED_ROLE_NAMES = frozenset({UserRole.OWNER.value, UserRole.ADMINISTRATOR.value})


def is_disguised_admin_role(role: str) -> bool:
    """A name such as "Owner" that `is_admin_role` would accept but the role checks would not spot."""
    return role not in RESERVED_ROLE_NAMES and role.strip().casefold() in RESERVED_ROLE_NAMES


def role_permission_keys(role: object, stored: dict[str, list[str]]) -> set[str]:
    """Permissions a role has once stored overrides are applied over the defaults."""
    if is_admin_role(role):
        return set(ALL_PERMISSION_KEYS)
    name = str(getattr(role, "value", role) or "").strip()
    return set(stored[name] if name in stored else DEFAULT_ROLE_PERMISSIONS.get(name, []))
