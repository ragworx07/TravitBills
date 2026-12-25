"""Input limits, numbering, line order and header details of printed invoices."""

import json
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest

from src.core.services.challan_billing import split_transport
from src.data.models.postgres.bill import Bill
from src.data.models.postgres.material_master import MaterialMaster
from src.data.models.postgres.stock_movement import StockMovement
from tests.test_edit_invoices import _customer
from tests.test_general_erp import erp_ctx  # noqa: F401  (shared fixture)
from tests.test_phase1_safety import API, TODAY, _bill, _line, staff  # noqa: F401

BILLS = f"{API}/billing/bills"


@pytest.mark.parametrize(
    "bad",
    [
        {"items": [_line(quantity=1e12)]},
        {"items": [_line(rate=1e13)]},
        {"items": [_line(quantity=999_999, rate=9_999_999)]},
        {"items": [_line(unit="x" * 31)]},
        {"items": [_line(hsn_code="1" * 51)]},
        {"billing_address": "x" * 256},
        {"client_name": "x" * 151},
        {"party_gstin": "x" * 31},
    ],
)
def test_values_that_do_not_fit_are_refused_with_a_reason(erp_ctx, bad):  # noqa: F811
    res = _bill(erp_ctx, **bad)
    assert res.status_code in (400, 422), res.text
    assert res.json()["detail"]


@pytest.mark.parametrize("number", ["NaN", "Infinity"])
def test_values_that_are_not_numbers_are_refused(erp_ctx, number):  # noqa: F811
    body = json.dumps({"bill_date": TODAY, "client_name": "X", "items": [_line()]}).replace('"rate": 100', f'"rate": {number}')
    assert number in body
    res = erp_ctx["client"].post(BILLS, content=body, headers={**erp_ctx["admin_hdrs"], "Content-Type": "application/json"})
    assert res.status_code == 422, res.text


def test_people_saving_together_get_different_numbers(erp_ctx):  # noqa: F811
    with ThreadPoolExecutor(6) as pool:
        saved = list(pool.map(lambda _: _bill(erp_ctx), range(6)))
    assert [r.status_code for r in saved] == [201] * 6
    assert len({r.json()["bill_number"] for r in saved}) == 6

    # The same number sent twice, as when Save is pressed again after a lost answer: one invoice, not two.
    with ThreadPoolExecutor(4) as pool:
        again = list(pool.map(lambda _: _bill(erp_ctx, bill_number="PYTEST-TWICE"), range(4)))
    assert sorted(r.status_code for r in again) == [201, 400, 400, 400]
    assert "already in use" in next(r for r in again if r.status_code == 400).json()["detail"]
    assert erp_ctx["db"].query(Bill).filter(Bill.bill_number == "PYTEST-TWICE").count() == 1


def test_lines_keep_the_order_they_were_entered(erp_ctx):  # noqa: F811
    names = [f"Line {n:02d}" for n in range(30)]
    bill = _bill(erp_ctx, items=[_line(description=n) for n in names]).json()
    # Rewriting a row moves it in storage, which used to be enough to change the printed order.
    db = erp_ctx["db"]
    first = db.get(Bill, bill["id"]).items[0]
    first.hsn_code = "8446"
    db.commit()
    shown = erp_ctx["client"].get(f"{BILLS}/{bill['id']}", headers=erp_ctx["admin_hdrs"]).json()
    assert [i["description"] for i in shown["items"]] == names


def test_customer_address_uses_both_lines(erp_ctx):  # noqa: F811
    customer = _customer(erp_ctx, "Two Line Traders", address_line2="Behind the Mill")
    bill = _bill(erp_ctx, client_id=customer.id, client_name="Two Line Traders").json()
    assert bill["billing_address"] == "1 Mill Road, Behind the Mill"


@pytest.mark.parametrize(
    ("saved", "parts"),
    [
        ("Road · KPN Roadways", ("Road", "KPN Roadways")),
        ("KPN Roadways", ("", "KPN Roadways")),
        ("road", ("road", "")),
        ("By bullock cart ·", ("By bullock cart", "")),
        (None, ("", "")),
    ],
)
def test_transport_is_read_as_mode_and_transporter(saved, parts):
    assert split_transport(saved) == parts


def test_invoice_header_has_no_picture(erp_ctx):  # noqa: F811
    client, headers, url = erp_ctx["client"], erp_ctx["admin_hdrs"], f"{API}/settings/organization"
    before = client.get(url, headers=headers).json()
    assert "header_image" not in before
    # A copy of the app opened before the picture was removed still sends it. It is not stored again.
    saved = client.put(url, json={**before, "header_image": "data:image/png;base64,iVBORw0KGgo="}, headers=headers)
    assert saved.status_code == 200
    assert client.get(url, headers=headers).json() == before


def test_stock_follows_every_line_when_saved_together(erp_ctx):  # noqa: F811
    client, headers, db = erp_ctx["client"], erp_ctx["admin_hdrs"], erp_ctx["db"]
    products = []
    for name in ("Stock line A", "Stock line B"):
        product = MaterialMaster(name=f"{name} {uuid.uuid4().hex[:8]}", unit="pcs", selling_price=10, current_stock=10)
        db.add(product)
        db.commit()
        products.append(product.id)
        erp_ctx["created_products"].append(product.id)
    first, second = products

    def stock():
        db.expire_all()
        return [float(db.get(MaterialMaster, i).current_stock) for i in products]

    def body(*lines):
        items = [{"product_id": p, "description": "x", "unit": "pcs", "quantity": q, "rate": 10} for p, q in lines]
        return {"bill_date": "2026-12-24", "client_name": "Stock test", "items": items}

    # The same product on two lines, and the products not in the order of their ids.
    made = client.post(BILLS, json=body((second, 1), (first, 2), (second, 3)), headers=headers)
    assert made.status_code == 201
    bill = made.json()
    erp_ctx["created_bills"].append(bill["id"])
    assert stock() == [8, 6]
    moves = db.query(StockMovement).filter_by(reference_type="bill", reference_id=bill["id"]).order_by(StockMovement.id)
    assert [(m.product_id, float(m.quantity_before), float(m.quantity_after)) for m in moves] == [
        (second, 10, 9),
        (first, 10, 8),
        (second, 9, 6),
    ]

    # Two lines that are only too much together. Nothing of a refused invoice may stay behind.
    refused = client.post(BILLS, json=body((first, 1), (second, 4), (second, 4)), headers=headers)
    assert refused.status_code == 400 and "Insufficient stock" in refused.json()["detail"]
    assert stock() == [8, 6]

    edited = client.put(f"{BILLS}/{bill['id']}", json=body((first, 5), (second, 1)), headers=headers)
    assert edited.status_code == 200
    assert stock() == [5, 9]
    assert client.post(f"{BILLS}/{bill['id']}/cancel", json={"reason": "test"}, headers=headers).status_code == 200
    assert stock() == [10, 10]


def test_long_lists_can_leave_out_the_lines(erp_ctx):  # noqa: F811
    client, headers = erp_ctx["client"], erp_ctx["admin_hdrs"]
    made = client.post(
        BILLS,
        json={"bill_date": "2026-12-24", "client_name": "List test", "items": [{"description": "x", "quantity": 1, "rate": 10}]},
        headers=headers,
    ).json()
    erp_ctx["created_bills"].append(made["id"])
    full, short = (
        next(b for b in client.get(BILLS, params=p, headers=headers).json() if b["id"] == made["id"])
        for p in ({}, {"include_items": False})
    )
    assert len(full["items"]) == 1
    assert short == {**full, "items": []}
