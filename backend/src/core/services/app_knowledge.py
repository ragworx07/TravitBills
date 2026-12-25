"""Authoritative UI, workflow, and settings knowledge base for Business ERP.

Used to ground the Groq assistant prompt and to emit deterministic navigation &
visual highlight guides so the frontend can open the exact page, switch to the
right tab, spotlight the control, and walk the user through it step by step.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class GuideStep:
    title: str
    detail: str


@dataclass(frozen=True)
class AppKnowledgeEntry:
    key: str
    label: str
    url: str
    menu_path: str
    summary: str
    keywords: tuple[str, ...]
    highlight_selector: str | None = None
    permission_hint: str | None = None
    details: tuple[str, ...] = ()
    steps: tuple[GuideStep, ...] = field(default_factory=tuple)


APP_KNOWLEDGE: dict[str, AppKnowledgeEntry] = {
    "appearance_theme": AppKnowledgeEntry(
        key="appearance_theme",
        label="Colour Theme Settings",
        url="/settings/preferences?tab=appearance",
        menu_path="Settings → Preferences → Appearance → Theme",
        summary="Switch between 6 light themes and 4 dark themes across the entire app.",
        keywords=(
            "theme", "colour", "color", "dark mode", "light mode", "night mode",
            "appearance", "background color", "background colour", "change theme",
            "sandstone", "paper", "nordic", "sage", "blush", "azure", "cobalt",
            "midnight", "carbon", "forest", "plum", "skin", "look",
        ),
        highlight_selector='[data-ai-guide="theme-section"]',
        permission_hint="tab_settings",
        details=(
            "Light themes: Sandstone, Paper, Nordic Mist, Sage Garden, Blush Quartz, Cobalt Enterprise (default).",
            "Dark themes: Midnight, Carbon, Deep Forest, Velvet Plum.",
            "Every change applies immediately and saves automatically in your browser.",
            "Use 'Reset to defaults' at the top-right to restore the original Cobalt Enterprise look.",
        ),
        steps=(
            GuideStep("Open Preferences", "Click the gear icon at the bottom of the left sidebar, then open the Preferences tab."),
            GuideStep("Select Appearance tab", "Make sure the Appearance tab is active (highlighted automatically)."),
            GuideStep("Pick a Light or Dark theme", "Click any theme preview card under Light or Dark — it applies instantly."),
            GuideStep("Optional: tweak Accent Colour", "Scroll just below Theme to change buttons, links, and active highlights."),
        ),
    ),
    "appearance_accent": AppKnowledgeEntry(
        key="appearance_accent",
        label="Accent Colour",
        url="/settings/preferences?tab=appearance",
        menu_path="Settings → Preferences → Appearance → Accent Colour",
        summary="Change the highlight colour used for buttons, links, active tabs, and selected rows.",
        keywords=(
            "accent", "accent color", "accent colour", "button color", "button colour",
            "primary color", "primary colour", "brand color", "highlight color",
            "clay", "indigo", "teal", "emerald", "amber", "rose", "violet", "graphite",
        ),
        highlight_selector='[data-ai-guide="accent-section"]',
        permission_hint="tab_settings",
        details=(
            "Available accents: Theme default, Clay, Indigo, Teal, Emerald, Amber, Rose, Violet, Graphite.",
            "Applies across every page immediately and persists automatically.",
        ),
        steps=(
            GuideStep("Open Appearance", "Click the gear icon at the bottom of the left sidebar, then open Preferences → Appearance."),
            GuideStep("Find Accent Colour", "Look at the Accent Colour pill buttons highlighted on the page."),
            GuideStep("Choose your accent", "Click any colour pill (Clay, Indigo, Teal, Emerald, Amber, Rose, Violet, Graphite, or Theme default)."),
        ),
    ),
    "appearance_corners": AppKnowledgeEntry(
        key="appearance_corners",
        label="Corner Style",
        url="/settings/preferences?tab=appearance",
        menu_path="Settings → Preferences → Appearance → Corner Style",
        summary="Switch card and input border radii between Sharp, Soft, and Rounded.",
        keywords=("corner", "corners", "border radius", "sharp", "soft", "rounded", "square edges"),
        highlight_selector='[data-ai-guide="corners-section"]',
        permission_hint="tab_settings",
        details=("Options: Sharp (square edges), Soft (lightly rounded), Rounded (fully rounded)."),
        steps=(
            GuideStep("Open Appearance", "Click the gear icon at the bottom of the left sidebar, then open Preferences → Appearance."),
            GuideStep("Pick a Corner Style", "Choose Sharp, Soft, or Rounded to update cards and inputs instantly."),
        ),
    ),
    "typography": AppKnowledgeEntry(
        key="typography",
        label="Typography (Font Style & Size)",
        url="/settings/preferences?tab=typography",
        menu_path="Settings → Preferences → Typography",
        summary="Change the app font family and base text size across every page.",
        keywords=(
            "font", "fonts", "font family", "font style", "font size", "text size",
            "typography", "manrope", "inter", "nunito", "serif", "mono", "monospace",
            "bigger text", "smaller text", "readable",
        ),
        highlight_selector='[data-ai-guide="typography-section"]',
        permission_hint="tab_settings",
        details=(
            "Font Styles: Manrope, Inter (default), Nunito, System, Serif, Monospace.",
            "Font Sizes: Small, Medium (default), Large, Very Large.",
            "Stacks cleanly with Page Zoom under Display.",
        ),
        steps=(
            GuideStep("Open Typography tab", "Click the gear icon at the bottom of the left sidebar, then open Preferences → Typography."),
            GuideStep("Pick a Font Style", "Click any font preview card to update text immediately."),
            GuideStep("Pick a Font Size", "Choose Small, Medium, Large, or Very Large below Font Style."),
        ),
    ),
    "display_zoom": AppKnowledgeEntry(
        key="display_zoom",
        label="Display, Zoom & Spacing",
        url="/settings/preferences?tab=display",
        menu_path="Settings → Preferences → Display",
        summary="Scale the whole interface (60%–160%), change spacing density, or collapse the sidebar.",
        keywords=(
            "zoom", "scale", "display", "density", "compact", "cozy", "comfortable",
            "spacing", "sidebar collapse", "collapse sidebar", "screen size", "dpi",
        ),
        highlight_selector='[data-ai-guide="display-section"]',
        permission_hint="tab_settings",
        details=(
            "Page Zoom presets: 75%, 90%, 100%, 110%, 125%, 150% (slider range 60%–160% in 5% steps).",
            "Spacing Density: Compact, Cozy (default), Comfortable.",
            "Navigation toggle: Start with the sidebar collapsed.",
        ),
        steps=(
            GuideStep("Open Display tab", "Click the gear icon at the bottom of the left sidebar, then open Preferences → Display."),
            GuideStep("Adjust Page Zoom", "Use − / +, click a preset (75%–150%), or drag the slider."),
            GuideStep("Set Spacing Density", "Choose Compact, Cozy, or Comfortable for tighter or roomier tables."),
        ),
    ),
    "accessibility": AppKnowledgeEntry(
        key="accessibility",
        label="Accessibility Settings",
        url="/settings/preferences?tab=accessibility",
        menu_path="Settings → Preferences → Accessibility",
        summary="Toggle Reduce motion and High contrast modes for better comfort and readability.",
        keywords=("accessibility", "contrast", "high contrast", "reduce motion", "animation", "animations", "a11y"),
        highlight_selector='[data-ai-guide="accessibility-section"]',
        permission_hint="tab_settings",
        details=(
            "Reduce motion: turns off page animations, loaders, and slide-in transitions.",
            "High contrast: darkens secondary text and thickens field borders.",
        ),
        steps=(
            GuideStep("Open Accessibility tab", "Click the gear icon at the bottom of the left sidebar, then open Preferences → Accessibility."),
            GuideStep("Toggle options", "Turn on Reduce motion and/or High contrast as needed."),
        ),
    ),
    "general_settings": AppKnowledgeEntry(
        key="general_settings",
        label="General Settings",
        url="/settings/general",
        menu_path="Settings → General Settings",
        summary="Configure invoice prefixes, default GST/Non-GST rules, currency symbol, round-off, and negative stock policy.",
        keywords=(
            "general settings", "invoice prefix", "bill prefix", "prefix", "numbering",
            "default tax", "default gst", "currency", "rupee", "round off", "round-off",
            "negative stock", "supply type", "financial year", "default bill type",
        ),
        highlight_selector='[data-ai-guide="general-settings-section"]',
        permission_hint="tab_settings",
        details=(
            "Prefixes: GST Invoice (INV), Non-GST Bill (BILL), Credit Note (CN), Purchase Bill (PUR).",
            "Defaults: Bill Type (GST Tax Invoice / Non-GST Bill), GST Rate (0/5/12/18/28%), Supply Type (Intrastate CGST+SGST / Interstate IGST), Currency Symbol (₹).",
            "Policies: Automatic round-off, Allow negative stock (off by default).",
        ),
        steps=(
            GuideStep("Open General Settings", "Click the gear icon at the bottom of the left sidebar, then open General Settings."),
            GuideStep("Edit prefixes or defaults", "Update invoice prefixes, GST %, supply type, or policy checkboxes."),
            GuideStep("Save changes", "Click 'Save General Settings' at the bottom right (requires settings_general_edit permission)."),
        ),
    ),
    "updates": AppKnowledgeEntry(
        key="updates",
        label="Application Updates",
        url="/settings/updates",
        menu_path="Settings → Updates",
        summary="Recommend a newer desktop version after GitHub main is updated.",
        keywords=("update", "updates", "version", "upgrade", "updater", "new version"),
        permission_hint="tab_settings",
        steps=(
            GuideStep("Open Updates", "Click the gear icon at the bottom of the left sidebar, then open Updates."),
            GuideStep("Review the recommendation", "The page checks the latest GitHub release and recommends a newer version when one exists."),
            GuideStep("Install the update", "Press Update to latest in the desktop app. The app restarts after the update finishes."),
        ),
    ),
    "backups": AppKnowledgeEntry(
        key="backups",
        label="Data Backup",
        url="/settings/backups",
        menu_path="Settings → Data Backup",
        summary="Configure local ZIP or Google Drive backups, run manual exports, and inspect backup history.",
        keywords=("backup", "backups", "export data", "zip", "google drive", "gdrive", "restore", "archive", "database backup"),
        permission_hint="backup_manage",
        details=(
            "Supports Local ZIP archive downloads and Google Drive uploads.",
            "Choose whether to include database, financials, and manifest.",
        ),
        steps=(
            GuideStep("Open Data Backup", "Click the gear icon at the bottom of the left sidebar, then open Data Backup."),
            GuideStep("Choose destination", "Use Local ZIP export or configure Google Drive backup."),
            GuideStep("Run backup", "Trigger a manual backup and review recent archive history."),
        ),
    ),
    "org_details": AppKnowledgeEntry(
        key="org_details",
        label="Organization Details",
        url="/settings/organization/details",
        menu_path="Settings → Organization Details",
        summary="Edit company name, trade name, GSTIN, PAN, address, bank details, UPI ID, invoice terms, logo, and e-signature.",
        keywords=(
            "organization", "organisation", "company", "company name", "company details",
            "gstin", "pan", "bank", "bank account", "ifsc", "upi", "signature", "e-signature",
            "address", "business details", "terms", "trade name", "logo",
        ),
        permission_hint="org_details_edit",
        details=("These details appear automatically on printed GST Tax Invoices and Non-GST Receipts."),
        steps=(
            GuideStep("Open Organization Details", "Click the gear icon at the bottom of the left sidebar, then open Organization Details."),
            GuideStep("Update business profile", "Enter company name, GSTIN, PAN, state, address, up to two bank accounts, UPI ID, and default terms."),
            GuideStep("Save profile", "Save changes so all new invoices reflect the updated header and payment details."),
        ),
    ),
    "users": AppKnowledgeEntry(
        key="users",
        label="Users Management",
        url="/settings/organization/users",
        menu_path="Settings → Users",
        summary="Manage user accounts, pending role assignments, activation status, and password resets.",
        keywords=("user", "users", "add user", "create user", "staff", "employee", "account", "password reset", "pending user", "revoke", "approve user"),
        permission_hint="user_manage",
        steps=(
            GuideStep("Open Users", "Click the gear icon at the bottom of the left sidebar, then open Users."),
            GuideStep("Approve or create users", "Assign roles to pending users or manage existing accounts from the Directory table."),
        ),
    ),
    "roles": AppKnowledgeEntry(
        key="roles",
        label="Roles & Permissions",
        url="/settings/organization/roles",
        menu_path="Settings → Roles & Permissions",
        summary="Configure granular RBAC permissions for built-in roles or create custom role templates.",
        keywords=("role", "roles", "permission", "permissions", "rbac", "access control", "custom role", "restrict", "manager role", "accountant role"),
        permission_hint="role_manage",
        details=(
            "Built-in roles: Owner/Administrator, Sales & Finance Manager, Accountant, Inventory & Operations Manager, Billing & Stock Executive, Billing Operator.",
            "Permissions cover Navigation Access, Billing & Customers, Inventory & Purchasing, Finance & Compliance, and Settings & Organization.",
        ),
        steps=(
            GuideStep("Open Roles & Permissions", "Click the gear icon at the bottom of the left sidebar, then open Roles & Permissions."),
            GuideStep("Select or create a role", "Pick a built-in role or create a custom role template."),
            GuideStep("Toggle permissions & save", "Check or uncheck tab/action permissions and save."),
        ),
    ),
    "audit": AppKnowledgeEntry(
        key="audit",
        label="Audit Logs",
        url="/settings/organization/audit",
        menu_path="Settings → Audit Logs",
        summary="Review the complete history of creates, edits, cancellations, and admin actions by user.",
        keywords=("audit", "audit log", "audit logs", "history", "activity log", "who changed", "who deleted", "who created", "track changes"),
        permission_hint="audit_view",
        steps=(
            GuideStep("Open Audit Logs", "Click the gear icon at the bottom of the left sidebar, then open Audit Logs."),
            GuideStep("Filter activity", "Inspect timestamps, user names, actions, tables, and record details."),
        ),
    ),
    "billing": AppKnowledgeEntry(
        key="billing",
        label="General Billing",
        url="/billing",
        menu_path="Billing → General Billing",
        summary="Create GST Tax Invoices, Non-GST Bills, and Credit Notes; add customers/products inline; apply discounts; record payments; and print PDFs.",
        keywords=(
            "billing", "create bill", "new bill", "create invoice", "new invoice",
            "gst invoice", "non-gst", "non gst", "credit note", "customer billing",
            "print invoice", "pdf", "receipt", "discount", "make bill", "general billing",
        ),
        permission_hint="tab_billing",
        details=(
            "Supports GST Tax Invoice, Non-GST Bill, and Credit Note.",
            "Auto-computes CGST+SGST for intrastate or IGST for interstate supply.",
            "Includes inline customer & product creation, line/bill discounts, round-off, and PDF invoice printing.",
        ),
        steps=(
            GuideStep("Open General Billing", "Go to Billing → General Billing."),
            GuideStep("Choose document type & customer", "Select GST Tax Invoice, Non-GST Bill, or Credit Note and pick or add a customer."),
            GuideStep("Add line items", "Type or scan the product directly in the item table (F3) and press Enter to move through quantity, rate, discount and GST to the next product. Press Enter twice on the empty row to go to the tax summary."),
            GuideStep("Save & print", "Save the invoice (updates stock automatically) and print or export PDF."),
        ),
    ),
    "all_bills": AppKnowledgeEntry(
        key="all_bills",
        label="All Bills Register",
        url="/billing/all-bills",
        menu_path="Billing → All Bills (also Finance → All Bills)",
        summary="Search, filter, sort, print, record customer payments, or cancel any sales invoice.",
        keywords=("all bills", "bill list", "invoice list", "find invoice", "search bill", "cancel bill", "cancel invoice", "record payment", "mark paid", "receivable payment"),
        permission_hint="tab_all_bills",
        details=("Cancelling an invoice automatically reverses stock movements so inventory stays accurate."),
        steps=(
            GuideStep("Open All Bills", "Go to Billing → All Bills (or Finance → All Bills)."),
            GuideStep("Find the invoice", "Search by bill number or customer and filter by status/type/date."),
            GuideStep("Take action", "Record a payment, print the PDF, edit, or cancel the bill from the row actions."),
        ),
    ),
    "inventory": AppKnowledgeEntry(
        key="inventory",
        label="Inventory Dashboard",
        url="/inventory",
        menu_path="Inventory Management → Inventory Overview",
        summary="View active product counts, total inventory valuation, low-stock and out-of-stock alerts, and recent stock movements.",
        keywords=("inventory overview", "inventory dashboard", "warehouse", "stock overview", "stock valuation"),
        permission_hint="tab_inventory",
        steps=(
            GuideStep("Open Inventory Overview", "Go to Inventory Management → Inventory Overview."),
            GuideStep("Review alerts", "Check low-stock and out-of-stock cards and jump to Stock Management to restock."),
        ),
    ),
    "products": AppKnowledgeEntry(
        key="products",
        label="Product Details",
        url="/inventory/products",
        menu_path="Inventory Management → Product Details",
        summary="Add, edit, activate/deactivate products and services with SKU, barcode, HSN/SAC, GST %, prices, and reorder level.",
        keywords=("product", "products", "add product", "sku", "barcode", "hsn", "sac", "selling price", "purchase price", "mrp", "item", "catalog", "reorder level", "service item"),
        permission_hint="tab_products",
        steps=(
            GuideStep("Open Product Details", "Go to Inventory Management → Product Details."),
            GuideStep("Add or edit item", "Set name, SKU/barcode, HSN/SAC, GST %, purchase/selling price, unit, and reorder level."),
            GuideStep("Save", "Products immediately become available in General Billing and Purchase Bills."),
        ),
    ),
    "suppliers": AppKnowledgeEntry(
        key="suppliers",
        label="Supplier Details",
        url="/inventory/suppliers",
        menu_path="Inventory Management → Supplier Details",
        summary="Manage suppliers, GSTINs, contact details, payment terms, credit days, and payable balances.",
        keywords=("supplier", "suppliers", "vendor", "vendors", "add supplier", "supplier balance", "credit days", "vendor master"),
        permission_hint="tab_suppliers",
        steps=(
            GuideStep("Open Supplier Details", "Go to Inventory Management → Supplier Details."),
            GuideStep("Add or edit supplier", "Store company name, GSTIN, state, payment terms, credit days, and opening balance."),
        ),
    ),
    "purchase_bills": AppKnowledgeEntry(
        key="purchase_bills",
        label="Purchase Bills",
        url="/inventory/purchase-bills",
        menu_path="Inventory Management → Purchase Bills",
        summary="Record supplier purchase invoices (auto-increments product stock), pay suppliers, or cancel purchase bills.",
        keywords=("purchase", "purchase bill", "purchase bills", "supplier invoice", "buy stock", "restock", "inward", "supplier payment"),
        permission_hint="tab_purchase_bills",
        details=("Saving a purchase bill automatically increases stock and tracks inward GST ITC; cancelling reverses it."),
        steps=(
            GuideStep("Open Purchase Bills", "Go to Inventory Management → Purchase Bills."),
            GuideStep("Create purchase bill", "Pick the supplier, enter supplier invoice #, add purchased items and rates, and save."),
            GuideStep("Record payments", "Log full or partial supplier payments directly against any open purchase bill."),
        ),
    ),
    "stock": AppKnowledgeEntry(
        key="stock",
        label="Stock Management",
        url="/inventory/stock",
        menu_path="Inventory Management → Stock Management",
        summary="Post manual stock adjustments (opening, addition, deduction), monitor low-stock watch, and audit the stock movement ledger.",
        keywords=("stock", "stock adjustment", "adjust stock", "opening stock", "stock movement", "stock ledger", "low stock watch", "quantity update"),
        permission_hint="tab_stock",
        steps=(
            GuideStep("Open Stock Management", "Go to Inventory Management → Stock Management."),
            GuideStep("Adjust stock", "Choose product, movement type (Opening / Adjustment In / Adjustment Out), quantity, and notes."),
            GuideStep("Audit movements", "Check the immutable stock movement ledger below for full history."),
        ),
    ),
    "finance": AppKnowledgeEntry(
        key="finance",
        label="Finance Dashboard",
        url="/finance",
        menu_path="Finance → Finance Dashboard",
        summary="Track sales, purchases, receivables, payables, and add/manage operating business expenses (rent, utilities, salaries, transport).",
        keywords=("finance", "finance dashboard", "expense", "expenses", "add expense", "office expense", "overhead", "rent", "salary", "utility"),
        permission_hint="tab_finance",
        steps=(
            GuideStep("Open Finance Dashboard", "Go to Finance → Finance Dashboard."),
            GuideStep("Review KPIs & trends", "Inspect live revenue, purchases, receivables, and trend charts."),
            GuideStep("Record expenses", "Add or manage operating expenses (and mark GST-eligible expenses for ITC)."),
        ),
    ),
    "profit_loss": AppKnowledgeEntry(
        key="profit_loss",
        label="Profit & Loss",
        url="/finance/profit-loss",
        menu_path="Finance → Profit & Loss",
        summary="View period-wise revenue, COGS, gross profit, operating expenses, and net profit.",
        keywords=("profit", "loss", "p&l", "pnl", "profit and loss", "margin", "cogs", "gross profit", "net profit"),
        permission_hint="tab_profit_loss",
        steps=(
            GuideStep("Open Profit & Loss", "Go to Finance → Profit & Loss."),
            GuideStep("Pick a date range", "Filter periods to inspect revenue, cost of goods sold, expenses, and net profit."),
        ),
    ),
    "gst": AppKnowledgeEntry(
        key="gst",
        label="GST Filing Details",
        url="/finance/gst",
        menu_path="Finance → GST Filing Details",
        summary="Review output CGST/SGST/IGST, inward ITC, expense ITC, net GST payable, HSN/SAC summary, and sales invoice register.",
        keywords=("gst", "gst filing", "cgst", "sgst", "igst", "itc", "input tax", "hsn summary", "tax return", "gstr"),
        permission_hint="tab_gst",
        steps=(
            GuideStep("Open GST Filing Details", "Go to Finance → GST Filing Details."),
            GuideStep("Verify summary & HSN table", "Inspect output tax vs inward/expense ITC and HSN/SAC totals before filing."),
        ),
    ),
    "analytics": AppKnowledgeEntry(
        key="analytics",
        label="Business Analytics",
        url="/finance/analytics",
        menu_path="Finance → Analytics",
        summary="Visual charts for monthly sales vs purchases vs expenses, collections, inventory value by category, top products, and customer performance.",
        keywords=("analytics", "charts", "graphs", "trends", "top products", "customer performance", "visual report"),
        permission_hint="tab_analytics",
        steps=(
            GuideStep("Open Analytics", "Go to Finance → Analytics."),
            GuideStep("Explore charts", "Compare monthly sales, purchases, expenses, collections, top products, and customers."),
        ),
    ),
    "reports": AppKnowledgeEntry(
        key="reports",
        label="Unified Business Reports",
        url="/finance/reports",
        menu_path="Finance → Reports",
        summary="Generate and export reports for Sales, Purchases, Products, Stock, Customers, Suppliers, Payments, Expenses, P&L, and GST.",
        keywords=("report", "reports", "export", "csv", "excel", "download report", "statement"),
        permission_hint="tab_reports",
        steps=(
            GuideStep("Open Reports", "Go to Finance → Reports."),
            GuideStep("Choose report tab", "Pick Sales, Purchases, Products, Stock, Customers, Suppliers, Payments, Expenses, P&L, or GST."),
            GuideStep("Export", "Apply filters and export/print your report."),
        ),
    ),
    "notes": AppKnowledgeEntry(
        key="notes",
        label="Notes & Reminders",
        url="/notes",
        menu_path="Notes icon at the bottom of the left sidebar",
        summary="Personal sticky notes board with priorities (urgent/high/medium/low), reminders, file attachments, and archive.",
        keywords=("note", "notes", "reminder", "reminders", "sticky note", "todo", "to-do", "memo"),
        steps=(
            GuideStep("Open Notes & Reminders", "Click the notes icon beside the gear at the bottom of the left sidebar (or let me open it for you)."),
            GuideStep("Create or pin notes", "Add sticky notes, set priorities/reminders, attach files, and archive completed notes."),
        ),
    ),
    "ai_search": AppKnowledgeEntry(
        key="ai_search",
        label="Full AI Query Workspace",
        url="/ai-search",
        menu_path="Bottom-right AI Button → Expand (or Profile Menu → AI Query Assistant)",
        summary="Full-screen AI analytics workspace with wide data tables, interactive charts, SQL inspection, and AI engine health diagnostics.",
        keywords=("ai query", "ai search", "full ai", "ai assistant", "ai health", "chatbot", "copilot", "sql view"),
        permission_hint="ai_query_use",
        steps=(
            GuideStep("Use quick chatbot anytime", "Click the small AI button in the bottom-right corner from any page."),
            GuideStep("Expand for big charts/tables", "Click the Expand icon in the chatbot header to open the full AI Query workspace."),
        ),
    ),
    "shortcuts": AppKnowledgeEntry(
        key="shortcuts",
        label="Global Search & Alerts",
        url="/billing",
        menu_path="Top Header Bar (Search: Ctrl+K, Bell Icon, Profile Menu)",
        summary="Jump to any page or ask AI with Ctrl+K / Cmd+K, view stock alerts in the Bell icon, or open Profile actions at top-right.",
        keywords=("shortcut", "shortcuts", "ctrl+k", "ctrl k", "cmd+k", "search bar", "global search", "notification", "bell", "alert", "logout", "sign out"),
        highlight_selector='[data-ai-guide="global-search"]',
        steps=(
            GuideStep("Quick search (Ctrl + K)", "Press Ctrl+K (Cmd+K on Mac) from anywhere to focus the top search bar."),
            GuideStep("Check alerts", "Click the Bell icon at top-right to see low-stock and out-of-stock notifications."),
            GuideStep("Profile menu", "Click your name at top-right for AI Query Assistant, Notes & Reminders, Settings, and Sign Out."),
        ),
    ),
}


def render_knowledge_prompt() -> str:
    """Compact structured knowledge pack injected into Groq's system prompt."""
    lines: list[str] = []
    for entry in APP_KNOWLEDGE.values():
        detail_text = f" [{'; '.join(entry.details)}]" if entry.details else ""
        lines.append(f"- {entry.key} | {entry.menu_path} ({entry.url}): {entry.summary}{detail_text}")
    return "\n".join(lines)


def allowed_nav_targets() -> tuple[str, ...]:
    return tuple(APP_KNOWLEDGE.keys())


def resolve_knowledge_entry(target_key: str | None) -> AppKnowledgeEntry | None:
    if not target_key:
        return None
    normalized = target_key.strip().lower().replace("-", "_").replace(" ", "_")
    if normalized in APP_KNOWLEDGE:
        return APP_KNOWLEDGE[normalized]
    aliases = {
        "theme": "appearance_theme",
        "color": "appearance_theme",
        "colour": "appearance_theme",
        "color_theme": "appearance_theme",
        "colour_theme": "appearance_theme",
        "appearance": "appearance_theme",
        "dark_mode": "appearance_theme",
        "accent": "appearance_accent",
        "accent_color": "appearance_accent",
        "accent_colour": "appearance_accent",
        "corners": "appearance_corners",
        "font": "typography",
        "fonts": "typography",
        "zoom": "display_zoom",
        "display": "display_zoom",
        "settings": "general_settings",
        "general": "general_settings",
        "preferences": "appearance_theme",
        "organization": "org_details",
        "organisation": "org_details",
        "company": "org_details",
        "backup": "backups",
        "invoices": "all_bills",
        "bills": "all_bills",
        "ai": "ai_search",
        "ai_query": "ai_search",
        "help": "shortcuts",
        "search": "shortcuts",
        "notifications": "shortcuts",
    }
    mapped = aliases.get(normalized)
    return APP_KNOWLEDGE.get(mapped) if mapped else None


def match_knowledge_by_question(question: str) -> str | None:
    """Fast deterministic keyword scorer for fallback mode or target disambiguation."""
    lowered = question.lower()
    best_key: str | None = None
    best_score = 0
    for key, entry in APP_KNOWLEDGE.items():
        score = 0
        for kw in entry.keywords:
            if kw in lowered:
                score += max(len(kw), 2)
        if score > best_score:
            best_score = score
            best_key = key
    return best_key if best_score > 0 else None
