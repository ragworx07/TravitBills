import threading

import pytest

from src.data.clients.session import SessionLocal
from src.data.models.postgres.delivery_challan import DeliveryChallan
from src.data.models.postgres.material_master import MaterialMaster
from src.data.models.postgres.stock_movement import StockMovement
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


def _invoice(ctx, items, **changes):
    body = {"bill_date": "2026-12-22", "client_name": "Pytest Weaving Mills", "items": items, **changes}
    res = ctx["client"].post("/api/v1/billing/bills", json=body, headers=ctx["admin_hdrs"])
    assert res.status_code == 201, res.text
    ctx["created_bills"].append(res.json()["id"])
    return res.json()


def _product(ctx, name, **changes):
    body = {"name": name, "selling_price": 100, "tax_rate": 18, "opening_stock": 10, **changes}
    product = ctx["client"].post("/api/v1/products/", json=body, headers=ctx["admin_hdrs"]).json()
    ctx["created_products"].append(product["id"])
    return product


def test_challans_and_invoices_do_not_touch_each_other(ctx):
    client, hdrs = ctx["client"], ctx["admin_hdrs"]
    product = _product(ctx, "Pytest challan shuttle")
    challan = _create(ctx, reason="sale", items=[_line(product, 4)])
    assert challan["stock_posted"] and _stock(ctx, product) == 6

    # An invoice is its own sale with its own stock, and the challan stays as it was.
    bill = _invoice(ctx, [_line(product, 1)])
    assert _stock(ctx, product) == 5 and "linked_challans" not in bill
    assert client.post(f"/api/v1/billing/bills/{bill['id']}/cancel", json={}, headers=hdrs).status_code == 200
    assert _stock(ctx, product) == 6
    saved = client.get(f"{URL}/{challan['id']}", headers=hdrs).json()
    assert saved["status"] == "open" and not any("bill" in key for key in saved)

    # A screen left open from the older version cannot link the two.
    line = [{"description": "Reed", "quantity": 1, "rate": 1}]
    body = {"bill_date": "2026-12-22", "client_name": "X", "source_challan_id": challan["id"], "items": line}
    assert client.post("/api/v1/billing/bills", json=body, headers=hdrs).status_code == 422
    assert client.post(URL, json=_body(source_bill_id=bill["id"]), headers=hdrs).status_code == 422
    assert client.get(f"{URL}/from-bill/{bill['id']}", headers=hdrs).status_code in (404, 422)


def test_challan_without_prices(ctx):
    challan = _create(ctx, items=[{"description": "Reed", "quantity": 2, "unit": "nos"}])
    assert challan["total_amount"] == 0 and challan["document"]["items"][0]["quantity"] == 2


def test_older_challans_with_an_invoice_are_kept(ctx):
    client, hdrs, db = ctx["client"], ctx["admin_hdrs"], ctx["db"]
    product = _product(ctx, "Pytest older shuttle")
    bill = _invoice(ctx, [_line(product, 4)])
    ids = {}
    for old_status in ("invoiced", "with_invoice"):
        ids[old_status] = _create(ctx, items=[{"description": "Reed", "quantity": 1, "rate": 50}])["id"]
        db.query(DeliveryChallan).filter_by(id=ids[old_status]).update(
            {"status": old_status, "converted_bill_id": bill["id"], "stock_posted": False}
        )
    db.commit()
    shown = client.get(f"{URL}/{ids['invoiced']}", headers=hdrs).json()
    assert (shown["status"], shown["document"]["items"][0]["rate"]) == ("invoiced", 50)
    assert client.put(f"{URL}/{ids['invoiced']}", json=_body(), headers=hdrs).status_code == 400
    # One made from an invoice can be corrected. Its stock left with the invoice, so none moves.
    changed = client.put(f"{URL}/{ids['with_invoice']}", json=_body(items=[_line(product, 4)]), headers=hdrs)
    assert changed.status_code == 200 and _stock(ctx, product) == 6
    assert client.post(f"/api/v1/billing/bills/{bill['id']}/cancel", json={}, headers=hdrs).status_code == 200
    db.expire_all()
    assert {db.get(DeliveryChallan, i).status for i in ids.values()} == set(ids)
    assert {db.get(DeliveryChallan, i).converted_bill_id for i in ids.values()} == {bill["id"]}


def _stock(ctx, product):
    ctx["db"].rollback()
    rows = ctx["client"].get("/api/v1/products/", params={"search": product["name"]}, headers=ctx["admin_hdrs"]).json()
    return rows[0]["current_stock"]


def _line(product, quantity, **changes):
    return {"product_id": product["id"], "description": product["name"], "quantity": quantity, "rate": 100, "tax_rate": 18, **changes}


def test_edit_and_cancel_move_only_the_difference(ctx):
    client, hdrs = ctx["client"], ctx["admin_hdrs"]
    a, b = _product(ctx, "Pytest stock bobbin"), _product(ctx, "Pytest stock reed")
    service = _product(ctx, "Pytest stock fitting", item_type="service", opening_stock=0)
    typed = {"description": "Loose rope", "quantity": 3, "rate": 5}
    # The same product on two lines is added up.
    c = _create(ctx, items=[_line(a, 2), _line(a, 1), _line(service, 1), typed])
    assert (_stock(ctx, a), _stock(ctx, b)) == (7, 10)

    def moves():
        ctx["db"].rollback()
        return ctx["db"].query(StockMovement).filter_by(reference_type="delivery_challan", reference_id=c["id"]).count()

    url = f"{URL}/{c['id']}"
    assert client.put(url, json=_body(items=[_line(a, 3), typed], vehicle_number="x1"), headers=hdrs).status_code == 200
    assert (moves(), _stock(ctx, a)) == (1, 7)
    assert client.put(url, json=_body(items=[_line(a, 1), _line(b, 4)]), headers=hdrs).status_code == 200
    assert (_stock(ctx, a), _stock(ctx, b)) == (9, 6)
    assert client.post(f"{url}/cancel", json={}, headers=hdrs).status_code == 200
    assert (_stock(ctx, a), _stock(ctx, b)) == (10, 10)


def test_challan_cannot_take_more_than_there_is(ctx):
    client, hdrs = ctx["client"], ctx["admin_hdrs"]
    product = _product(ctx, "Pytest stock spindle")
    ctx["db"].rollback()
    before = ctx["db"].query(DeliveryChallan).count()
    res = client.post(URL, json=_body(items=[_line(product, 11)]), headers=hdrs)
    assert res.status_code == 400 and "Insufficient stock" in res.json()["detail"]
    ctx["db"].rollback()
    assert ctx["db"].query(DeliveryChallan).count() == before and _stock(ctx, product) == 10

    c = _create(ctx, items=[_line(product, 10)])
    assert client.put(f"{URL}/{c['id']}", json=_body(items=[_line(product, 11)]), headers=hdrs).status_code == 400
    assert _stock(ctx, product) == 0


def test_simultaneous_challans_cannot_oversell(ctx):
    product = _product(ctx, "Pytest stock shaft")
    codes = []

    def save():
        codes.append(ctx["client"].post(URL, json=_body(items=[_line(product, 4)]), headers=ctx["admin_hdrs"]).status_code)

    threads = [threading.Thread(target=save) for _ in range(4)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert sorted(codes) == [201, 201, 400, 400] and _stock(ctx, product) == 2


def test_challan_from_before_stock_was_tracked(ctx):
    """Challans saved by older versions never reduced stock, and changing them does not start to."""
    client, hdrs = ctx["client"], ctx["admin_hdrs"]
    product = _product(ctx, "Pytest stock picker")
    c = _create(ctx, items=[_line(product, 4)])
    db = ctx["db"]
    db.query(StockMovement).filter_by(reference_type="delivery_challan", reference_id=c["id"]).delete()
    db.query(DeliveryChallan).filter_by(id=c["id"]).update({"stock_posted": False})
    db.execute(MaterialMaster.__table__.update().where(MaterialMaster.id == product["id"]).values(current_stock=10))
    db.commit()
    assert client.put(f"{URL}/{c['id']}", json=_body(items=[_line(product, 4)]), headers=hdrs).status_code == 200
    assert _stock(ctx, product) == 10
    assert client.post(f"{URL}/{c['id']}/cancel", json={}, headers=hdrs).status_code == 200
    assert _stock(ctx, product) == 10


def test_buyer_and_staff_details(ctx):
    client, hdrs = ctx["client"], ctx["admin_hdrs"]
    doc = _create(ctx, buyer_name="Ignored while the same")["document"]
    assert (doc["buyer_same"], doc["buyer_name"], doc["staff_name"]) == (True, None, "Test Owner")

    doc = _create(ctx, buyer_same=False, buyer_name=" Pytest Traders ", buyer_gstin="33abcde1234f1z5", staff_name="Kumar", staff_phone="98")["document"]
    assert (doc["buyer_name"], doc["buyer_gstin"]) == ("Pytest Traders", "33ABCDE1234F1Z5")
    assert (doc["staff_name"], doc["staff_phone"]) == ("Kumar", "98")
    assert client.post(URL, json=_body(buyer_same=False), headers=hdrs).status_code == 422
    assert client.post(URL, json=_body(buyer_same=False, buyer_name="X", buyer_client_id=999999999), headers=hdrs).status_code == 404


def test_requires_sign_in(ctx):
    assert ctx["client"].get(URL).status_code in (401, 403)
    with SessionLocal() as db:
        count = db.query(DeliveryChallan).count()
    assert ctx["client"].post(URL, json=_body()).status_code in (401, 403)
    with SessionLocal() as db:
        assert db.query(DeliveryChallan).count() == count
