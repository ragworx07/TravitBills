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


def test_challan_reduces_stock_once_even_when_invoiced(ctx):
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
    assert challan["stock_posted"] and stock() == start - 4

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

    # Cancelling the invoice makes the challan billable again. Its goods are still with the customer.
    cancelled = client.post(f"/api/v1/billing/bills/{bill['id']}/cancel", json={}, headers=hdrs)
    assert cancelled.status_code == 200 and cancelled.json()["linked_challans"] == [challan["challan_number"]]
    saved = client.get(f"{URL}/{challan['id']}", headers=hdrs).json()
    assert (saved["status"], saved["converted_bill_id"], stock()) == ("open", None, start - 4)
    assert client.post(f"{URL}/{challan['id']}/cancel", json={}, headers=hdrs).json()["stock_posted"] is False
    assert stock() == start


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


def test_challan_from_invoice(ctx):
    client, hdrs = ctx["client"], ctx["admin_hdrs"]
    goods = _product(ctx, "Pytest invoice shuttle", hsn_code="8448")
    service = _product(ctx, "Pytest invoice fitting", item_type="service", opening_stock=0)

    def stock():
        return client.get("/api/v1/products/", params={"search": goods["name"]}, headers=hdrs).json()[0]["current_stock"]

    bill = _invoice(
        ctx,
        [
            {"product_id": goods["id"], "description": goods["name"], "hsn_code": "8448", "quantity": 4, "rate": 100, "discount_percent": 10, "tax_rate": 18},
            {"product_id": service["id"], "description": service["name"], "quantity": 1, "rate": 50, "tax_rate": 18},
        ],
        supply_type="inter_state",
        place_of_supply="Karnataka",
        shipping_name="Pytest Godown",
        shipping_address="3 Mill Road",
        shipping_state="Kerala",
        transport_name="Road · Pytest Roadways",
        vehicle_number="KL07AB1234",
        reference_no="PYPO-9",
        po_date="2026-12-20",
    )
    after_sale = stock()

    res = client.get(f"{URL}/from-bill/{bill['id']}", headers=hdrs)
    assert res.status_code == 200, res.text
    res = res.json()
    draft = res["draft"]
    assert (draft["consignee_name"], draft["consignee_address"], draft["consignee_state"]) == ("Pytest Godown", "3 Mill Road", "Kerala")
    assert (draft["buyer_same"], draft["buyer_name"]) == (False, "Pytest Weaving Mills")
    assert (draft["transport_mode"], draft["transporter_name"], draft["vehicle_number"]) == ("Road", "Pytest Roadways", "KL07AB1234")
    assert (draft["order_ref_no"], draft["order_date"], draft["supply_type"]) == ("PYPO-9", "2026-12-20", "inter_state")
    # The discounted price is used, and the service is not goods.
    assert [(i["description"], i["quantity"], i["rate"]) for i in draft["items"]] == [(goods["name"], 4, 90)]
    assert res["services_left_out"] == [service["name"]] and res["existing_challans"] == []

    challan = client.post(URL, json={**draft, "source_bill_id": bill["id"]}, headers=hdrs)
    assert challan.status_code == 201, challan.text
    challan = challan.json()
    assert (challan["status"], challan["converted_bill_number"]) == ("with_invoice", bill["bill_number"])
    assert challan["document"]["taxable_amount"] == 360 and "source_bill_id" not in challan["document"]
    assert stock() == after_sale
    found = client.get(URL, params={"search": bill["bill_number"]}, headers=hdrs).json()["items"]
    assert [c["id"] for c in found] == [challan["id"]]
    again = client.get(f"{URL}/from-bill/{bill['id']}", headers=hdrs).json()
    assert again["existing_challans"] == [challan["challan_number"]]

    # Transport details can still be corrected, but the goods cannot be billed a second time.
    changed = client.put(f"{URL}/{challan['id']}", json={**draft, "vehicle_number": "kl07zz9"}, headers=hdrs).json()
    assert (changed["status"], changed["document"]["vehicle_number"]) == ("with_invoice", "KL07ZZ9")
    second_bill = client.post(
        "/api/v1/billing/bills",
        json={"bill_date": "2026-12-22", "client_name": "X", "source_challan_id": challan["id"], "items": [{"description": "Reed", "quantity": 1, "rate": 1}]},
        headers=hdrs,
    )
    assert second_bill.status_code == 400 and bill["bill_number"] in second_bill.json()["detail"]

    # Cancelling the invoice leaves the goods delivered but unbilled. A cancelled challan stays cancelled.
    dropped = client.post(URL, json={**draft, "source_bill_id": bill["id"]}, headers=hdrs).json()
    assert client.post(f"{URL}/{dropped['id']}/cancel", json={}, headers=hdrs).json()["status"] == "cancelled"
    assert stock() == after_sale
    assert client.post(f"/api/v1/billing/bills/{bill['id']}/cancel", json={}, headers=hdrs).status_code == 200
    saved = client.get(f"{URL}/{challan['id']}", headers=hdrs).json()
    assert (saved["status"], saved["converted_bill_id"], stock()) == ("open", None, after_sale)
    assert client.get(f"{URL}/{dropped['id']}", headers=hdrs).json()["status"] == "cancelled"
    assert client.get(f"{URL}/from-bill/{bill['id']}", headers=hdrs).status_code == 400
    assert client.post(URL, json={**draft, "source_bill_id": bill["id"]}, headers=hdrs).status_code == 400


def test_challan_from_invoice_uses_billing_address_and_refuses_credit_notes(ctx):
    client, hdrs = ctx["client"], ctx["admin_hdrs"]
    line = [{"description": "Reed", "quantity": 3, "rate": 10, "tax_rate": 5}]
    bill = _invoice(ctx, line, doc_type="non_gst_bill", is_gst=False, billing_address="9 Loom Street", billing_city="Erode")
    draft = client.get(f"{URL}/from-bill/{bill['id']}", headers=hdrs).json()["draft"]
    assert (draft["consignee_name"], draft["consignee_address"], draft["consignee_city"]) == ("Pytest Weaving Mills", "9 Loom Street", "Erode")
    assert draft["charge_gst"] is False and draft["items"][0]["rate"] == 10

    note = _invoice(ctx, line, doc_type="credit_note")
    assert client.get(f"{URL}/from-bill/{note['id']}", headers=hdrs).status_code == 400
    assert client.get(f"{URL}/from-bill/999999999", headers=hdrs).status_code == 404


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
    # All of the stock is on the challan, and it can still be invoiced.
    _invoice(ctx, [_line(product, 10)], source_challan_id=c["id"])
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
    """Challans saved by older versions never reduced stock, so only their invoice does."""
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
    _invoice(ctx, [_line(product, 4)], source_challan_id=c["id"])
    assert _stock(ctx, product) == 6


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
