"""Read-only catalog of the live database, handed to the SQL-writing LLM.

The catalog is derived from SQLAlchemy metadata instead of a hand-written copy so
it can never drift from the real tables. Sensitive and legacy historical tables
and binary/storage columns are withheld.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

import src.data.models.postgres  # noqa: F401  registers every table on the metadata
from src.data.clients.base_class import metadata

HIDDEN_TABLES = frozenset(
    {
        "alembic_version",
        "notes",
        "organization_google_drive",
        "system_settings",
        # Legacy historical construction/project tables retained for DB safety only:
        "attendance_logs",
        "expense_logs",
        "expense_master",
        "labor_logs",
        "labour_incharge_limits",
        "material_logs",
        "office_settlements",
        "payment_logs",
        "project_file_folders",
        "project_files",
        "project_milestones",
        "project_shareholders",
        "project_supervisors",
        "projects",
        "shareholder_payment_schedules",
        "shareholder_payments",
        "site_expenses",
        "site_settlements",
        "vendor_transactions",
        "work_reports",
        "workers",
    }
)

HIDDEN_COLUMNS = frozenset(
    {
        ("users", "password_hash"),
        ("bills", "seal_type"),
        ("bills", "signature_image"),
        ("bills", "project_id"),
        ("bills", "shareholder_id"),
        ("bills", "custom_project_name"),
        ("bills", "gst_only"),
        ("bills", "previous_numbers"),
        ("delivery_challans", "document"),
        ("material_master", "default_unit_cost"),
        ("material_master", "has_bundle_conversion"),
        ("material_master", "default_bundle_weight"),
        ("vendor_master", "party_type"),
        ("vendor_master", "work_field"),
        ("office_expenses", "week_start"),
        ("office_expenses", "closed_at"),
    }
)

TABLE_NOTES: dict[str, str] = {
    "clients": "Customer master directory. Exclude rows where deleted_at IS NOT NULL. Use name, company_name, phone, gst_number, state, opening_balance, active.",
    "material_master": "Product & service inventory catalog. Exclude rows where deleted_at IS NOT NULL. selling_price is sale rate, purchase_price is cost rate, tax_rate is GST %, hsn_code is HSN/SAC, current_stock is live available quantity, reorder_level is low-stock alert threshold.",
    "vendor_master": "Supplier master directory. company_name/name, gst_number, state, payment_terms, credit_days, active.",
    "bills": "Sales invoices & non-GST bills. doc_type is 'gst_tax_invoice', 'non_gst_bill', or 'credit_note'. is_gst boolean indicates taxable GST supply. status is 'unpaid', 'partial', 'paid', or 'cancelled'. Exclude status='cancelled' and cancelled_at IS NOT NULL when summing active sales.",
    "bill_items": "Line items of a sales invoice (linked to bills.id and optionally material_master.id via product_id).",
    "bill_payments": "Customer payments recorded against sales invoices (linked to bills.id and clients.id).",
    "delivery_challans": "Delivery challans: receipts for goods given out, separate from invoices. Not sales: never add them to revenue. status is 'open' or 'cancelled' (older ones that went with an invoice: 'invoiced', 'with_invoice'). stock_posted is true while the challan holds its goods out of stock.",
    "purchase_bills": "Supplier purchase bills. supplier_invoice_no is the supplier's bill reference. status is 'unpaid', 'partial', 'paid', or 'cancelled'. Exclude status='cancelled' when summing active purchases.",
    "purchase_bill_items": "Line items of a purchase bill (linked to purchase_bills.id and material_master.id via product_id).",
    "purchase_bill_payments": "Payments made to suppliers against purchase bills.",
    "stock_movements": "Immutable inventory audit trail. movement_type: opening, purchase, sale, sale_edit, adjustment_in, adjustment_out, purchase_cancel, sale_cancel, challan (goods sent on a delivery challan), challan_edit, challan_cancel.",
    "office_expenses": "General business operating expenses (rent, utilities, salaries, transport, etc.). gst_amount and is_gst_eligible track input GST when applicable.",
    "users": "Application users. role drives permissions.",
    "audit_logs": "Audit history of creates, updates, cancellations, and administrative actions.",
}

METRIC_GUIDE = """
Derived metrics — always compute them cleanly and accurately:

- Active Sales Revenue:
  SUM(total_amount) (or SUM(subtotal) for pre-tax taxable sales) FROM bills WHERE deleted_at IS NULL AND status != 'cancelled' AND cancelled_at IS NULL.
- Outstanding Receivables:
  SUM(GREATEST(total_amount - paid_amount, 0)) FROM bills WHERE deleted_at IS NULL AND status != 'cancelled' AND cancelled_at IS NULL.
- Active Purchases:
  SUM(total_amount) FROM purchase_bills WHERE deleted_at IS NULL AND status != 'cancelled' AND cancelled_at IS NULL.
- Outstanding Payables:
  SUM(GREATEST(total_amount - paid_amount, 0)) FROM purchase_bills WHERE deleted_at IS NULL AND status != 'cancelled' AND cancelled_at IS NULL.
- Output GST (Sales Tax Collected):
  SUM(cgst_amount), SUM(sgst_amount), SUM(igst_amount), SUM(tax_amount) FROM bills WHERE is_gst = true AND deleted_at IS NULL AND status != 'cancelled' AND cancelled_at IS NULL.
- Inventory Valuation (at cost):
  SUM(GREATEST(current_stock, 0) * purchase_price) FROM material_master WHERE active = true AND item_type != 'service'.
- Low Stock Items:
  material_master WHERE active = true AND item_type != 'service' AND reorder_level > 0 AND current_stock <= reorder_level.
- Out-of-Stock Items:
  material_master WHERE active = true AND item_type != 'service' AND current_stock <= 0.
- Operating Expenses:
  SUM(amount) FROM office_expenses WHERE deleted_at IS NULL.
""".strip()


@dataclass(frozen=True)
class ColumnInfo:
    name: str
    type_label: str
    enum_values: tuple[str, ...]
    references: str | None
    primary_key: bool

    def render(self) -> str:
        parts = [self.name]
        if not (self.name == "id" or self.name.endswith("_id")):
            parts.append(self.type_label)
        if self.enum_values:
            parts.append("=" + "|".join(self.enum_values))
        if self.references:
            parts.append("->" + self.references)
        return " ".join(parts)


@dataclass(frozen=True)
class TableInfo:
    name: str
    columns: tuple[ColumnInfo, ...]
    note: str
    soft_delete_column: str | None
    project_column: str | None = None

    @property
    def column_names(self) -> tuple[str, ...]:
        return tuple(column.name for column in self.columns)

    def render(self) -> str:
        body = ", ".join(column.render() for column in self.columns)
        line = f"{self.name}({body})"
        return f"{line}\n  -- {self.note}" if self.note else line


def _foreign_key_label(column_name: str, target_fullname: str) -> str | None:
    """Keep the arrow only when the target is not obvious from the column name."""
    target_table = target_fullname.split(".")[0]
    if column_name.endswith("_id"):
        stem = column_name[:-3]
        if target_table in (stem, f"{stem}s", f"{stem}es"):
            return None
    return target_fullname


def _type_label(column) -> str:
    name = type(column.type).__name__.lower()
    if name in ("integer", "smallinteger", "biginteger"):
        return "int"
    if name in ("string", "text", "unicode", "unicodetext", "varchar"):
        return "text"
    if name == "datetime":
        return "timestamptz"
    if name in ("json", "jsonb"):
        return "json"
    if name == "boolean":
        return "bool"
    return name


@lru_cache(maxsize=1)
def schema_tables() -> dict[str, TableInfo]:
    tables: dict[str, TableInfo] = {}
    for table in sorted(metadata.tables.values(), key=lambda item: item.name):
        if table.name in HIDDEN_TABLES:
            continue
        raw_names = {column.name for column in table.columns}
        columns: list[ColumnInfo] = []
        for column in table.columns:
            if (table.name, column.name) in HIDDEN_COLUMNS:
                continue
            if column.name == "deleted_at":
                continue
            references = None
            if column.foreign_keys:
                target = sorted(key.target_fullname for key in column.foreign_keys)[0]
                references = _foreign_key_label(column.name, target)
            columns.append(
                ColumnInfo(
                    name=column.name,
                    type_label=_type_label(column),
                    enum_values=tuple(getattr(column.type, "enums", None) or ()),
                    references=references,
                    primary_key=column.primary_key,
                )
            )
        tables[table.name] = TableInfo(
            name=table.name,
            columns=tuple(columns),
            note=TABLE_NOTES.get(table.name, ""),
            soft_delete_column="deleted_at" if "deleted_at" in raw_names else None,
            project_column=None,
        )
    return tables


@lru_cache(maxsize=1)
def allowed_table_names() -> frozenset[str]:
    return frozenset(schema_tables().keys())


@lru_cache(maxsize=1)
def schema_prompt() -> str:
    lines = [table.render() for table in schema_tables().values()]
    return "\n".join(lines)
