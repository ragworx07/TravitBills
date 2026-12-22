import threading

import pytest

from src.data.clients.session import SessionLocal
from src.data.models.postgres.delivery_challan import DeliveryChallan
from tests.test_general_erp import erp_ctx  # noqa: F401  (shared fixture)

URL = "/api/v1/delivery-challans"


def _body(**changes):
    return {
        "challan_date": "2026-12-22",
        "consignee_name": "Pytest Weaving Mills",
        "consignee_state": "Tamil Nadu",
        "reason": "job_work",
        "items": [
            {"description": "Heald frame", "hsn_code": "8448", "quantity": 2, "rate": 1500.5, "tax_rate": 18, "remarks": "Used"},
            {"description": "Reed", "quantity": 1.5, "rate": 100, "tax_rate": 5},
        ],
        **changes,
    }


@pytest.fixture()
def ctx(erp_ctx):  # noqa: F811
    db = erp_ctx["db"]
    before = {i for (i,) in db.query(DeliveryChallan.id)}
    yield erp_ctx
    db.rollback()
    db.query(DeliveryChallan).filter(DeliveryChallan.id.notin_(before)).delete(synchronize_session=False)
    db.commit()


def _create(ctx, **changes):
    res = ctx["client"].post(URL, json=_body(**changes), headers=ctx["admin_hdrs"])
    assert res.status_code == 201, res.text
    return res.json()


def test_create_calculates_tax_and_numbers_in_order(ctx):
    first = _create(ctx, vehicle_number=" tn37ab1234 ", removal_at="2026-12-22T14:30")
    second = _create(ctx, supply_type="inter_state")
    third = _create(ctx, charge_gst=False)

    doc = first["document"]
    assert doc["challan_number"] == first["challan_number"]
    assert doc["vehicle_number"] == "TN37AB1234"
    assert doc["taxable_amount"] == 3151.0
    assert (doc["cgst_amount"], doc["sgst_amount"], doc["igst_amount"]) == (273.84, 273.84, 0)
    assert first["total_amount"] == doc["total_amount"] == 3698.68
    assert doc["items"][0]["amount"] == 3001.0 and doc["items"][0]["remarks"] == "Used"
    assert second["document"]["igst_amount"] == 547.68 and second["document"]["cgst_amount"] == 0
    assert third["total_amount"] == 3151.0 and third["document"]["items"][0]["tax_rate"] == 18

    numbers = [int(c["challan_number"].rsplit("-", 1)[1]) for c in (first, second, third)]
    assert numbers == [numbers[0], numbers[0] + 1, numbers[0] + 2]
    assert len(first["challan_number"]) <= 16


def test_number_rules(ctx):
    client, hdrs = ctx["client"], ctx["admin_hdrs"]
    a = _create(ctx, challan_number="PYT/1")
    b = _create(ctx)
    assert client.post(URL, json=_body(challan_number="PYT/1"), headers=hdrs).status_code == 400
    assert client.post(URL, json=_body(challan_number="X" * 17), headers=hdrs).status_code == 422
    clash = client.put(f"{URL}/{b['id']}", json=_body(challan_number=a["challan_number"]), headers=hdrs)
    assert clash.status_code == 400
    kept = client.put(f"{URL}/{b['id']}", json=_body(consignee_name="Changed"), headers=hdrs).json()
    assert kept["challan_number"] == b["challan_number"] and kept["consignee_name"] == "Changed"


def test_simultaneous_saves_get_different_numbers(ctx):
    results = []

    def save():
        results.append(ctx["client"].post(URL, json=_body(), headers=ctx["admin_hdrs"]))

    threads = [threading.Thread(target=save) for _ in range(4)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert [r.status_code for r in results] == [201] * 4, [r.text for r in results]
    assert len({r.json()["challan_number"] for r in results}) == 4


def test_list_is_paged_searchable_and_light(ctx):
    client, hdrs = ctx["client"], ctx["admin_hdrs"]
    ids = [_create(ctx, order_ref_no=f"PYPO-{i}")["id"] for i in range(3)]
    page = client.get(URL, params={"search": "pypo-", "page_size": 2}, headers=hdrs).json()
    assert page["total"] == 3 and [i["id"] for i in page["items"]] == [ids[2], ids[1]]
    assert "document" not in page["items"][0]
    assert page["open_count"] >= 3
    assert client.get(URL, params={"search": "pypo%"}, headers=hdrs).json()["total"] == 0


def test_cancelled_challan_is_locked(ctx):
    client, hdrs = ctx["client"], ctx["admin_hdrs"]
    c = _create(ctx)
    assert client.post(f"{URL}/{c['id']}/cancel", json={}, headers=hdrs).json()["status"] == "cancelled"
    assert client.put(f"{URL}/{c['id']}", json=_body(), headers=hdrs).status_code == 400
    assert client.post(f"{URL}/{c['id']}/cancel", json={}, headers=hdrs).status_code == 400


def test_challan_moves_stock_only_when_invoiced(ctx):
    client, hdrs = ctx["client"], ctx["admin_hdrs"]
    product = client.post(
        "/api/v1/products/",
        json={"name": "Pytest challan shuttle", "selling_price": 100, "tax_rate": 18, "opening_stock": 10},
        headers=hdrs,
    ).json()
    ctx["created_products"].append(product["id"])

    def stock():
        rows = client.get("/api/v1/products/", params={"search": "Pytest challan shuttle"}, headers=hdrs).json()
        return rows[0]["current_stock"]

    start = stock()
    item = {"product_id": product["id"], "description": product["name"], "quantity": 4, "rate": 100, "tax_rate": 18}
    challan = _create(ctx, reason="sale", items=[item])
    assert stock() == start

    bill_body = {
        "bill_date": "2026-12-22",
        "client_name": "Pytest Weaving Mills",
        "source_challan_id": challan["id"],
        "items": [item],
    }
    bill = client.post("/api/v1/billing/bills", json=bill_body, headers=hdrs)
    assert bill.status_code == 201, bill.text
    bill = bill.json()
    ctx["created_bills"].append(bill["id"])
    assert stock() == start - 4
    saved = client.get(f"{URL}/{challan['id']}", headers=hdrs).json()
    assert (saved["status"], saved["converted_bill_number"]) == ("invoiced", bill["bill_number"])

    # The same goods cannot be billed twice, and the refused invoice leaves stock alone.
    again = client.post("/api/v1/billing/bills", json=bill_body, headers=hdrs)
    assert again.status_code == 400 and stock() == start - 4

    # Cancelling the invoice makes the challan billable again.
    assert client.post(f"/api/v1/billing/bills/{bill['id']}/cancel", json={}, headers=hdrs).status_code == 200
    saved = client.get(f"{URL}/{challan['id']}", headers=hdrs).json()
    assert (saved["status"], saved["converted_bill_id"], stock()) == ("open", None, start)


def test_sales_return_cannot_be_invoiced(ctx):
    challan = _create(ctx, reason="sales_return")
    res = ctx["client"].post(
        "/api/v1/billing/bills",
        json={
            "bill_date": "2026-12-22",
            "client_name": "X",
            "source_challan_id": challan["id"],
            "items": [{"description": "Reed", "quantity": 1, "rate": 1}],
        },
        headers=ctx["admin_hdrs"],
    )
    assert res.status_code == 400


def test_requires_sign_in(ctx):
    assert ctx["client"].get(URL).status_code in (401, 403)
    with SessionLocal() as db:
        count = db.query(DeliveryChallan).count()
    assert ctx["client"].post(URL, json=_body()).status_code in (401, 403)
    with SessionLocal() as db:
        assert db.query(DeliveryChallan).count() == count
