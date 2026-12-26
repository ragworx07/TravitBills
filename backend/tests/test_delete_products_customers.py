"""Deleting products and customers: only unused ones go, and nothing already saved is touched."""

import uuid

import pytest

from src.data.models.postgres.audit_log import AuditLog
from src.data.models.postgres.client import Client
from src.data.models.postgres.delivery_challan import DeliveryChallan
from src.data.models.postgres.material_master import MaterialMaster
from src.data.models.postgres.quotation import Quotation
from tests.test_general_erp import erp_ctx  # noqa: F401  (shared fixture)
from tests.test_phase1_safety import API, _bill, _line, _product, staff  # noqa: F401


@pytest.fixture()
def ctx(erp_ctx):  # noqa: F811
    db, http, hdrs = erp_ctx["db"], erp_ctx["client"], erp_ctx["admin_hdrs"]
    extra = []

    def customer(**fields):
        tag = uuid.uuid4().hex[:8]
        body = {"company_name": f"Del {tag}", "phone": "9000000000", **fields}
        res = http.post(f"{API}/clients/", json=body, headers=hdrs)
        assert res.status_code == 201, res.text
        erp_ctx["created_clients"].append(res.json()["id"])
        return res.json()

    def keep(row):
        """Saves a document made directly, and removes it before the fixture removes its customer."""
        db.add(row)
        db.commit()
        extra.append(row)

    def delete(path, headers=None):
        return http.delete(f"{API}/{path}", headers=headers or hdrs)

    def product_ids(path="products/?include_inactive=true"):
        return {p["id"] for p in http.get(f"{API}/{path}", headers=hdrs).json()}

    yield {**erp_ctx, "customer": customer, "keep": keep, "delete": delete, "product_ids": product_ids}
    db.rollback()
    for row in extra:
        db.delete(row)
    db.commit()


def _quotation(**fields):
    return Quotation(
        quotation_number=f"DQ-{uuid.uuid4().hex[:8]}", client_name="x", **{"payload": {"items": []}, "document": {}, **fields}
    )


def _challan(**document):
    from datetime import date

    return DeliveryChallan(
        challan_number=f"D{uuid.uuid4().hex[:8]}",
        challan_date=date(2026, 12, 26),
        consignee_name="x",
        reason="sale",
        document={"items": [], **document},
    )


def test_unused_product_is_deleted_and_leaves_a_trace(ctx):
    http, hdrs = ctx["client"], ctx["admin_hdrs"]
    pid = _product(ctx, opening_stock=5)
    name = next(p["name"] for p in http.get(f"{API}/products/", headers=hdrs).json() if p["id"] == pid)
    before = http.get(f"{API}/products/dashboard", headers=hdrs).json()

    assert ctx["delete"](f"products/{pid}").status_code == 204
    assert ctx["delete"](f"products/{pid}").status_code == 404
    assert pid not in ctx["product_ids"]()
    assert http.patch(f"{API}/products/{pid}/toggle-active", headers=hdrs).status_code == 404
    after = http.get(f"{API}/products/dashboard", headers=hdrs).json()
    assert after["total_active_products"] == before["total_active_products"] - 1
    assert after["total_inactive_products"] == before["total_inactive_products"]
    assert after["total_stock_quantity"] == before["total_stock_quantity"] - 5
    assert http.get(f"{API}/products/movements", params={"product_id": pid}, headers=hdrs).json() == []

    ctx["db"].expire_all()
    assert ctx["db"].get(MaterialMaster, pid).deleted_at is not None
    log = ctx["db"].query(AuditLog).filter_by(table_name="material_master", record_id=pid, action="delete").one()
    assert name in log.details and "stock was 5" in log.details

    # An open screen may still have it: no new bill can use it. Its name is free again.
    refused = _bill(ctx, items=[_line(product_id=pid)])
    assert refused.status_code == 400 and "was deleted" in refused.json()["detail"]
    assert _product(ctx, name=name) != pid


def test_product_with_history_is_refused_and_can_be_made_inactive(ctx):
    http, hdrs, db = ctx["client"], ctx["admin_hdrs"], ctx["db"]
    sold, quoted, sent, adjusted, taken_off = (_product(ctx, opening_stock=9) for _ in range(5))
    bill = _bill(ctx, items=[_line(product_id=sold, quantity=2)]).json()
    ctx["keep"](_quotation(payload={"items": [{"description": "a", "product_id": quoted}]}))
    ctx["keep"](_challan(items=[{"product_id": sent, "quantity": 1}]))
    moved = http.post(
        f"{API}/products/{adjusted}/adjust-stock", json={"movement_type": "adjustment_out", "quantity": 1}, headers=hdrs
    )
    assert moved.status_code == 201, moved.text
    edited = _bill(ctx, items=[_line(product_id=taken_off), _line()]).json()
    body = {"bill_date": "2026-12-22", "client_name": "Phase One", "items": [_line()]}
    assert http.put(f"{API}/billing/bills/{edited['id']}", json=body, headers=hdrs).status_code == 200

    for pid, reason in (
        (sold, "1 invoice"),
        (quoted, "1 quotation"),
        (sent, "1 delivery challan"),
        (adjusted, "1 stock change"),
        (taken_off, "2 stock changes"),
    ):
        res = ctx["delete"](f"products/{pid}")
        assert res.status_code == 409 and reason in res.json()["detail"], res.text
        db.expire_all()
        assert db.get(MaterialMaster, pid).deleted_at is None and db.get(MaterialMaster, pid).active

    assert http.patch(f"{API}/products/{sold}/toggle-active", headers=hdrs).json()["active"] is False
    saved = http.get(f"{API}/billing/bills/{bill['id']}", headers=hdrs).json()
    assert saved["items"][0]["product_id"] == sold and saved["total_amount"] == bill["total_amount"]


def test_unused_customer_is_deleted_and_leaves_a_trace(ctx):
    http, hdrs = ctx["client"], ctx["admin_hdrs"]
    c = ctx["customer"]()
    assert ctx["delete"](f"clients/{c['id']}").status_code == 204
    assert ctx["delete"](f"clients/{c['id']}").status_code == 404
    found = http.get(f"{API}/clients/overview", params={"search": c["company_name"]}, headers=hdrs).json()
    assert found["total"] == 0
    assert c["id"] not in {x["id"] for x in http.get(f"{API}/clients/?include_inactive=true", headers=hdrs).json()}
    ctx["db"].expire_all()
    assert ctx["db"].get(Client, c["id"]).deleted_at is not None
    log = ctx["db"].query(AuditLog).filter_by(table_name="clients", record_id=c["id"], action="delete").one()
    assert c["company_name"] in log.details
    assert _bill(ctx, client_id=c["id"]).status_code == 404


def test_customer_with_history_is_refused_and_can_be_made_inactive(ctx):
    http, hdrs = ctx["client"], ctx["admin_hdrs"]
    billed, quoted, sent, buyer = (ctx["customer"]() for _ in range(4))
    owing = ctx["customer"](opening_balance=250)
    bill = _bill(ctx, client_id=billed["id"]).json()
    ctx["keep"](_quotation(client_id=quoted["id"]))
    row = _challan()
    row.client_id = sent["id"]
    ctx["keep"](row)
    ctx["keep"](_challan(buyer_client_id=buyer["id"]))
    for c, reason in (
        (billed, "1 invoice"),
        (quoted, "1 quotation"),
        (sent, "1 delivery challan"),
        (buyer, "1 delivery challan"),
        (owing, "opening balance of ₹250.00"),
    ):
        res = ctx["delete"](f"clients/{c['id']}")
        assert res.status_code == 409 and reason in res.json()["detail"], res.text

    toggle = f"{API}/clients/{billed['id']}/toggle-active"
    assert http.patch(toggle, headers=hdrs).json()["active"] is False
    offered = {x["id"] for x in http.get(f"{API}/clients/", headers=hdrs).json()}
    assert billed["id"] not in offered and quoted["id"] in offered
    assert http.get(f"{API}/billing/bills/{bill['id']}", headers=hdrs).json()["client_id"] == billed["id"]
    listed = http.get(f"{API}/clients/overview", params={"search": billed["company_name"]}, headers=hdrs).json()
    assert listed["total"] == 1 and listed["items"][0]["active"] is False
    assert http.patch(toggle, headers=hdrs).json()["active"] is True


def test_deleting_needs_permission(ctx, staff):  # noqa: F811
    pid, c = _product(ctx), ctx["customer"]()
    _, without = staff("client_manager", ["product_manage", "product_toggle_active", "customer_manage"])
    assert ctx["delete"](f"products/{pid}", without).status_code == 403
    assert ctx["delete"](f"clients/{c['id']}", without).status_code == 403
    assert ctx["client"].patch(f"{API}/clients/{c['id']}/toggle-active", headers=without).status_code == 403
    _, granted = staff("accountant", ["product_delete", "customer_delete"])
    assert ctx["delete"](f"products/{pid}", granted).status_code == 204
    assert ctx["delete"](f"clients/{c['id']}", granted).status_code == 204
