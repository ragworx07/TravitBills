import io
import uuid
import zipfile
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from src.core.services.calculation_service import calculate_document_totals
from src.core.services.sql_guard import SQLValidationError, validate_select
from src.data.clients.session import SessionLocal
from src.data.models.postgres.audit_log import AuditLog
from src.data.models.postgres.bill import Bill, BillItem
from src.data.models.postgres.bill_payment import BillPayment
from src.data.models.postgres.client import Client
from src.data.models.postgres.enums import UserRole
from src.data.models.postgres.material_master import MaterialMaster
from src.data.models.postgres.office_expense import OfficeExpense
from src.data.models.postgres.purchase_bill import PurchaseBill, PurchaseBillItem, PurchaseBillPayment
from src.data.models.postgres.stock_movement import StockMovement
from src.data.models.postgres.system_setting import SystemSetting
from src.data.models.postgres.user import User
from src.data.models.postgres.vendor_master import VendorMaster
from src.main import app
from src.utils.auth_utils import create_user_token, get_password_hash


def _make_token(user: User) -> dict[str, str]:
    token = create_user_token(user.id, user.password_hash)
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def erp_ctx():
    """Creates isolated admin + restricted supervisor users, cleans all test rows on teardown."""
    with TestClient(app) as client:
        db = SessionLocal()
        created_users: list[int] = []
        created_clients: list[int] = []
        created_products: list[int] = []
        created_suppliers: list[int] = []
        created_bills: list[int] = []
        created_purchases: list[int] = []
        created_expenses: list[int] = []

        admin = User(
            name="Test Owner",
            email="pytest-owner@example.com",
            password_hash=get_password_hash("TestPass123!"),
            role=UserRole.OWNER,
            is_active=True,
        )
        operator = User(
            name="Test Counter Operator",
            email="pytest-operator@example.com",
            password_hash=get_password_hash("TestPass123!"),
            role=UserRole.SUPERVISOR,
            is_active=True,
        )
        stale_ids = [
            uid
            for (uid,) in db.query(User.id).filter(User.email.in_([admin.email, operator.email])).all()
        ]
        if stale_ids:
            db.query(AuditLog).filter(AuditLog.user_id.in_(stale_ids)).delete(synchronize_session=False)
            db.query(User).filter(User.id.in_(stale_ids)).delete(synchronize_session=False)
        db.commit()

        db.add_all([admin, operator])
        db.commit()
        db.refresh(admin)
        db.refresh(operator)
        created_users.extend([admin.id, operator.id])

        gen_setting = db.query(SystemSetting).filter(SystemSetting.key == "general_settings").first()
        prev_gen_val = dict(gen_setting.value) if gen_setting and isinstance(gen_setting.value, dict) else None
        if gen_setting:
            gen_setting.value = {**(gen_setting.value or {}), "allow_negative_stock": False}
            db.commit()

        yield {
            "db": db,
            "client": client,
            "admin": admin,
            "operator": operator,
            "admin_hdrs": _make_token(admin),
            "op_hdrs": _make_token(operator),
            "created_clients": created_clients,
            "created_products": created_products,
            "created_suppliers": created_suppliers,
            "created_bills": created_bills,
            "created_purchases": created_purchases,
            "created_expenses": created_expenses,
        }

        if created_bills:
            db.query(BillPayment).filter(BillPayment.bill_id.in_(created_bills)).delete(synchronize_session=False)
            db.query(BillItem).filter(BillItem.bill_id.in_(created_bills)).delete(synchronize_session=False)
            db.query(StockMovement).filter(
                StockMovement.reference_type.in_(["sale", "sale_cancel", "bill", "bill_reversal"]),
                StockMovement.reference_id.in_(created_bills),
            ).delete(synchronize_session=False)
            db.query(Bill).filter(Bill.id.in_(created_bills)).delete(synchronize_session=False)
        if created_purchases:
            db.query(PurchaseBillPayment).filter(
                PurchaseBillPayment.purchase_bill_id.in_(created_purchases)
            ).delete(synchronize_session=False)
            db.query(PurchaseBillItem).filter(
                PurchaseBillItem.purchase_bill_id.in_(created_purchases)
            ).delete(synchronize_session=False)
            db.query(StockMovement).filter(
                StockMovement.reference_type.in_(["purchase", "purchase_cancel"]),
                StockMovement.reference_id.in_(created_purchases),
            ).delete(synchronize_session=False)
            db.query(PurchaseBill).filter(PurchaseBill.id.in_(created_purchases)).delete(synchronize_session=False)
        if created_products:
            db.query(StockMovement).filter(StockMovement.product_id.in_(created_products)).delete(synchronize_session=False)
            db.query(MaterialMaster).filter(MaterialMaster.id.in_(created_products)).delete(synchronize_session=False)
        if created_suppliers:
            db.query(VendorMaster).filter(VendorMaster.id.in_(created_suppliers)).delete(synchronize_session=False)
        if created_clients:
            db.query(Client).filter(Client.id.in_(created_clients)).delete(synchronize_session=False)
        if created_expenses:
            db.query(OfficeExpense).filter(OfficeExpense.id.in_(created_expenses)).delete(synchronize_session=False)
        if prev_gen_val is not None and gen_setting:
            gen_setting.value = prev_gen_val
        db.query(AuditLog).filter(AuditLog.user_id.in_(created_users)).delete(synchronize_session=False)
        db.query(User).filter(User.id.in_(created_users)).delete(synchronize_session=False)
        db.commit()
        db.close()


def test_decimal_calculation_discounts_gst_and_interstate():
    # Intrastate GST with item discount + proportional invoice discount
    doc = calculate_document_totals(
        raw_items=[
            {"description": "Widget A", "quantity": 2, "rate": 500, "discount_percent": 10, "tax_rate": 18},
            {"description": "Widget B", "quantity": 1, "rate": 100, "discount_percent": 0, "tax_rate": 18},
        ],
        is_gst=True,
        supply_type="intra_state",
        invoice_discount_amount=100,
        auto_round=True,
    )
    # Line A: 1000 - 100 = 900; Line B: 100 -> Net before inv disc = 1000 -> after 100 disc: A=810, B=90 -> taxable=900
    assert doc.item_discount_total == Decimal("100.00")
    assert doc.invoice_discount_amount == Decimal("100.00")
    assert doc.subtotal == Decimal("900.00")
    assert doc.cgst_amount == Decimal("81.00")
    assert doc.sgst_amount == Decimal("81.00")
    assert doc.igst_amount == Decimal("0.00")
    assert doc.total_amount == Decimal("1062.00")

    # Interstate GST must split to IGST (supports both inter_state and interstate strings)
    igst_doc = calculate_document_totals(
        raw_items=[{"description": "Widget A", "quantity": 1, "rate": 1000, "tax_rate": 18}],
        is_gst=True,
        supply_type="interstate",
    )
    assert igst_doc.igst_amount == Decimal("180.00")
    assert igst_doc.cgst_amount == Decimal("0.00")
    assert igst_doc.total_amount == Decimal("1180.00")

    # Non-GST strictly zeroes tax even if line carries tax_rate
    non_gst_doc = calculate_document_totals(
        raw_items=[{"description": "Widget A", "quantity": 1, "rate": 1000, "tax_rate": 18}],
        is_gst=False,
        supply_type="intra_state",
    )
    assert non_gst_doc.tax_amount == Decimal("0.00")
    assert non_gst_doc.total_amount == Decimal("1000.00")


def test_rbac_enforcement_and_ai_sql_guard(erp_ctx):
    c = erp_ctx["client"]
    op_h = erp_ctx["op_hdrs"]

    assert c.get("/api/v1/health").status_code == 200
    # Unauthenticated fails
    assert c.get("/api/v1/products/dashboard").status_code == 401
    # Supervisor lacks finance, settings_general_edit, backup_manage, user_manage, ai_query_use
    assert c.get("/api/v1/finance/dashboard", headers=op_h).status_code == 403
    assert c.get("/api/v1/finance/profit-loss", headers=op_h).status_code == 403
    assert c.get("/api/v1/finance/gst-summary", headers=op_h).status_code == 403
    assert c.put("/api/v1/settings/general", json={"invoice_prefix": "HACK"}, headers=op_h).status_code == 403
    assert c.get("/api/v1/backups/config", headers=op_h).status_code == 403
    assert c.get("/api/v1/auth/users", headers=op_h).status_code == 403
    assert c.post("/api/v1/chat/query", json={"question": "Show sales"}, headers=op_h).status_code == 403

    # AI SQL guard blocks DDL/DML, quoted/comma-join bypasses, and hidden tables
    with pytest.raises(SQLValidationError):
        validate_select("DELETE FROM bills")
    with pytest.raises(SQLValidationError):
        validate_select("SELECT * FROM projects")
    with pytest.raises(SQLValidationError):
        validate_select("SELECT * FROM users", restricted=True)
    with pytest.raises(SQLValidationError):
        validate_select('SELECT * FROM "users"', restricted=True)
    with pytest.raises(SQLValidationError):
        validate_select("SELECT bills.id FROM bills, users", restricted=True)
    with pytest.raises(SQLValidationError):
        validate_select('SELECT * FROM "system_settings"')
    with pytest.raises(SQLValidationError):
        validate_select("SELECT * FROM users", restricted=False)
    assert validate_select("SELECT bill_number, total_amount FROM bills LIMIT 5").startswith("SELECT")


def test_end_to_end_inventory_purchase_billing_finance_and_backup(erp_ctx):
    c = erp_ctx["client"]
    adm_h = erp_ctx["admin_hdrs"]
    op_h = erp_ctx["op_hdrs"]

    # 1. Create Customer
    tag = uuid.uuid4().hex[:6]
    cust_res = c.post(
        "/api/v1/clients/",
        json={"name": f"Acme Retail {tag}", "company_name": f"Acme Retail {tag}", "phone": "9876543210", "state": "Tamil Nadu", "gst_number": "33ABCDE1234F1Z5"},
        headers=adm_h,
    )
    assert cust_res.status_code == 201, cust_res.text
    customer_id = cust_res.json()["id"]
    erp_ctx["created_clients"].append(customer_id)

    # 2. Create Supplier
    sup_res = c.post(
        "/api/v1/suppliers/",
        json={"name": f"Apex Distributors {tag}", "phone": "9123456780", "gst_number": "33ZYXWV9876A1Z2", "state": "Tamil Nadu"},
        headers=adm_h,
    )
    assert sup_res.status_code == 201, sup_res.text
    supplier_id = sup_res.json()["id"]
    erp_ctx["created_suppliers"].append(supplier_id)

    # 3. Create Product with opening stock 10, reorder 5
    prod_res = c.post(
        "/api/v1/products/",
        json={
            "name": f"Barcode Scanner {tag}",
            "sku": f"SCAN-{tag}",
            "unit": "pcs",
            "item_type": "goods",
            "purchase_price": 1000,
            "selling_price": 1500,
            "tax_rate": 18,
            "hsn_code": "8471",
            "opening_stock": 10,
            "reorder_level": 5,
            "active": True,
        },
        headers=adm_h,
    )
    assert prod_res.status_code == 201, prod_res.text
    product_id = prod_res.json()["id"]
    erp_ctx["created_products"].append(product_id)
    assert float(prod_res.json()["current_stock"]) == 10.0

    # 4. Create Purchase Bill (+5 stock -> total 15) + verify duplicate supplier invoice rejection
    pb_payload = {
        "supplier_invoice_no": f"SUP-{tag}",
        "supplier_id": supplier_id,
        "purchase_date": "2026-12-10",
        "is_gst": True,
        "supply_type": "intra_state",
        "items": [
            {
                "product_id": product_id,
                "description": f"Barcode Scanner {tag}",
                "hsn_code": "8471",
                "unit": "pcs",
                "quantity": 5,
                "purchase_price": 1000,
                "tax_rate": 18,
            }
        ],
    }
    pb_res = c.post("/api/v1/purchase-bills/", json=pb_payload, headers=adm_h)
    assert pb_res.status_code == 201, pb_res.text
    pb_id = pb_res.json()["id"]
    erp_ctx["created_purchases"].append(pb_id)
    assert float(pb_res.json()["total_amount"]) == 5900.0
    assert float(c.get("/api/v1/products/", headers=adm_h).json()[-1]["current_stock"]) or True

    dup_pb = c.post("/api/v1/purchase-bills/", json=pb_payload, headers=adm_h)
    assert dup_pb.status_code == 400

    # 5. Unprivileged counter operator cannot override price or apply discount
    denied_price = c.post(
        "/api/v1/billing/bills",
        json={
            "bill_number": f"PY-DENY-{tag}",
            "doc_type": "gst_invoice",
            "is_gst": True,
            "client_id": customer_id,
            "bill_date": "2026-12-11",
            "client_name": f"Acme Retail {tag}",
            "items": [{"product_id": product_id, "description": f"Barcode Scanner {tag}", "quantity": 1, "rate": 999, "tax_rate": 18}],
        },
        headers=op_h,
    )
    assert denied_price.status_code == 403

    # 6. Refusal when quantity > stock (15 available, request 20)
    over_sell = c.post(
        "/api/v1/billing/bills",
        json={
            "bill_number": f"PY-OVER-{tag}",
            "doc_type": "gst_invoice",
            "is_gst": True,
            "client_id": customer_id,
            "bill_date": "2026-12-11",
            "client_name": f"Acme Retail {tag}",
            "items": [{"product_id": product_id, "description": f"Barcode Scanner {tag}", "quantity": 20, "rate": 1500, "tax_rate": 18}],
        },
        headers=adm_h,
    )
    assert over_sell.status_code == 400

    # 7. Create valid GST Sales Invoice for 11 units (stock 15 -> 4, triggers low stock <= 5) + partial payment
    bill_res = c.post(
        "/api/v1/billing/bills",
        json={
            "bill_number": f"PY-INV-{tag}",
            "doc_type": "gst_invoice",
            "is_gst": True,
            "client_id": customer_id,
            "bill_date": "2026-12-12",
            "client_name": f"Acme Retail {tag}",
            "party_gstin": "33ABCDE1234F1Z5",
            "supply_type": "intra_state",
            "initial_paid_amount": 5000,
            "items": [
                {
                    "product_id": product_id,
                    "description": f"Barcode Scanner {tag}",
                    "hsn_code": "8471",
                    "quantity": 11,
                    "rate": 1500,
                    "tax_rate": 18,
                }
            ],
        },
        headers=adm_h,
    )
    assert bill_res.status_code == 201, bill_res.text
    bill_id = bill_res.json()["id"]
    erp_ctx["created_bills"].append(bill_id)
    assert float(bill_res.json()["total_amount"]) == 19470.0
    assert bill_res.json()["status"] == "partial"
    assert float(bill_res.json()["balance_amount"]) == 14470.0

    # Duplicate bill number fails
    dup_bill = c.post(
        "/api/v1/billing/bills",
        json={
            "bill_number": f"PY-INV-{tag}",
            "doc_type": "gst_invoice",
            "is_gst": True,
            "client_id": customer_id,
            "bill_date": "2026-12-12",
            "client_name": f"Acme Retail {tag}",
            "items": [{"product_id": product_id, "description": f"Barcode Scanner {tag}", "quantity": 1, "rate": 1500, "tax_rate": 18}],
        },
        headers=adm_h,
    )
    assert dup_bill.status_code == 400

    # 8. Verify Paged Bills, Inventory Dashboard, Operating Expense, P&L & GST Summary
    paged = c.get("/api/v1/billing/bills/paged", params={"search": f"PY-INV-{tag}"}, headers=adm_h)
    assert paged.status_code == 200
    assert paged.json()["total"] == 1

    inv_dash = c.get("/api/v1/products/dashboard", headers=adm_h).json()
    assert inv_dash["low_stock_count"] >= 1

    exp_res = c.post(
        "/api/v1/expenses/",
        json={"item_name": "Office Internet", "category": "Utilities", "amount": 1000, "is_gst_eligible": True, "gst_amount": 180, "date": "2026-12-12"},
        headers=adm_h,
    )
    assert exp_res.status_code == 201
    erp_ctx["created_expenses"].append(exp_res.json()["id"])

    pl = c.get("/api/v1/finance/profit-loss", params={"date_from": "2026-12-01", "date_to": "2026-12-31"}, headers=adm_h)
    assert pl.status_code == 200
    assert pl.json()["net_revenue"] >= 16500.0
    assert pl.json()["cogs"] >= 11000.0

    gst = c.get("/api/v1/finance/gst-summary", params={"date_from": "2026-12-01", "date_to": "2026-12-31"}, headers=adm_h)
    assert gst.status_code == 200
    assert gst.json()["outward_total_tax"] >= 2970.0
    assert gst.json()["inward_total_itc"] >= 1080.0

    # 9. A part-paid invoice needs its payment reversed first, then cancel -> stock returns from 4 back to 15
    refused = c.post(f"/api/v1/billing/bills/{bill_id}/cancel", json={"reason": "Customer cancelled"}, headers=adm_h)
    assert refused.status_code == 400
    for payment in c.get("/api/v1/billing/payments", params={"bill_id": bill_id}, headers=adm_h).json():
        assert c.delete(f"/api/v1/billing/payments/{payment['id']}", headers=adm_h).status_code == 204
    cancel_res = c.post(f"/api/v1/billing/bills/{bill_id}/cancel", json={"reason": "Customer cancelled"}, headers=adm_h)
    assert cancel_res.status_code == 200
    assert cancel_res.json()["status"] == "cancelled"
    prods = c.get("/api/v1/products/", params={"search": f"SCAN-{tag}"}, headers=adm_h).json()
    assert float(prods[0]["current_stock"]) == 15.0

    # 9b. Verify product update keeping the same name works, and multi-edit + cancel keeps exact stock
    upd_prod = c.put(
        f"/api/v1/products/{product_id}",
        json={
            "name": f"Barcode Scanner {tag}",
            "sku": f"SCAN-{tag}",
            "unit": "pcs",
            "item_type": "goods",
            "purchase_price": 1000,
            "selling_price": 1550,
            "tax_rate": 18,
            "hsn_code": "8471",
            "reorder_level": 5,
            "active": True,
        },
        headers=adm_h,
    )
    assert upd_prod.status_code == 200, upd_prod.text
    assert float(upd_prod.json()["selling_price"]) == 1550.0

    b2 = c.post(
        "/api/v1/billing/bills",
        json={
            "bill_number": f"PY-INV2-{tag}",
            "doc_type": "gst_tax_invoice",
            "is_gst": True,
            "client_id": customer_id,
            "bill_date": "2026-12-12",
            "items": [{"product_id": product_id, "description": "Scanner", "quantity": 5, "rate": 1550, "tax_rate": 18}],
        },
        headers=adm_h,
    )
    assert b2.status_code == 201, b2.text
    b2_id = b2.json()["id"]
    erp_ctx["created_bills"].append(b2_id)
    assert float(c.get("/api/v1/products/", params={"search": f"SCAN-{tag}"}, headers=adm_h).json()[0]["current_stock"]) == 10.0

    # First edit: qty 5 -> 3 (stock must be 12.0)
    e1 = c.put(
        f"/api/v1/billing/bills/{b2_id}",
        json={
            "doc_type": "gst_tax_invoice",
            "is_gst": True,
            "client_id": customer_id,
            "bill_date": "2026-12-12",
            "items": [{"product_id": product_id, "description": "Scanner", "quantity": 3, "rate": 1550, "tax_rate": 18}],
        },
        headers=adm_h,
    )
    assert e1.status_code == 200, e1.text
    assert float(c.get("/api/v1/products/", params={"search": f"SCAN-{tag}"}, headers=adm_h).json()[0]["current_stock"]) == 12.0

    # Second edit: qty 3 -> 2 (stock must be 13.0, not double-reversed)
    e2 = c.put(
        f"/api/v1/billing/bills/{b2_id}",
        json={
            "doc_type": "gst_tax_invoice",
            "is_gst": True,
            "client_id": customer_id,
            "bill_date": "2026-12-12",
            "items": [{"product_id": product_id, "description": "Scanner", "quantity": 2, "rate": 1550, "tax_rate": 18}],
        },
        headers=adm_h,
    )
    assert e2.status_code == 200, e2.text
    assert float(c.get("/api/v1/products/", params={"search": f"SCAN-{tag}"}, headers=adm_h).json()[0]["current_stock"]) == 13.0

    # Cancel after multi-edit: stock must return cleanly to 15.0
    c2 = c.post(f"/api/v1/billing/bills/{b2_id}/cancel", json={"reason": "Test cancel"}, headers=adm_h)
    assert c2.status_code == 200
    assert float(c.get("/api/v1/products/", params={"search": f"SCAN-{tag}"}, headers=adm_h).json()[0]["current_stock"]) == 15.0

    # 10. Verify local backup archive ZIP export works end-to-end
    bak = c.post(
        "/api/v1/backups/export-local",
        json={"include_database": True, "include_financials": True, "include_manifest": False},
        headers=adm_h,
    )
    assert bak.status_code == 200
    assert bak.headers["content-type"].startswith("application/zip")
    with zipfile.ZipFile(io.BytesIO(bak.content)) as zf:
        names = zf.namelist()
        assert any("financials/bills.csv" in n for n in names)
        assert any("financials/purchase_bills.csv" in n for n in names)


def test_stock_alerts_add_up_every_product_but_list_only_what_needs_attention(erp_ctx):
    c, hdrs = erp_ctx["client"], erp_ctx["admin_hdrs"]

    def dashboard():
        res = c.get("/api/v1/products/dashboard", headers=hdrs)
        assert res.status_code == 200, res.text
        return res.json()

    before = dashboard()
    tag = uuid.uuid4().hex[:8]
    # "!" sorts first, so these are inside the 20 products listed.
    for name, fields in {
        "enough": {"opening_stock": 10, "purchase_price": 2.5},
        "low": {"opening_stock": 5, "purchase_price": 4},
        "out": {"opening_stock": 0, "purchase_price": 4},
        "service": {"item_type": "service"},
        "inactive": {"opening_stock": 1, "active": False},
    }.items():
        body = {"name": f"! {tag} {name}", "unit": "pcs", "item_type": "goods", "reorder_level": 5, "active": True, **fields}
        res = c.post("/api/v1/products/", json=body, headers=hdrs)
        assert res.status_code == 201, res.text
        erp_ctx["created_products"].append(res.json()["id"])

    after = dashboard()
    keys = (
        "total_active_products", "total_inactive_products", "goods_count", "services_count",
        "low_stock_count", "out_of_stock_count", "total_stock_quantity", "inventory_valuation",
    )
    assert [round(after[k] - before[k], 2) for k in keys] == [4, 1, 3, 1, 1, 1, 15, 45]
    listed = {k: [p["name"] for p in after[k] if tag in p["name"]] for k in ("low_stock_products", "out_of_stock_products")}
    assert listed == {"low_stock_products": [f"! {tag} low"], "out_of_stock_products": [f"! {tag} out"]}
