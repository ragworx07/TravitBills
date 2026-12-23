"""Input limits, numbering, line order and header details of printed invoices."""

import json
from concurrent.futures import ThreadPoolExecutor

import pytest

from src.core.services.challan_billing import split_transport
from src.data.models.postgres.bill import Bill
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


def test_header_picture_is_checked_and_kept(erp_ctx):  # noqa: F811
    client, headers, url = erp_ctx["client"], erp_ctx["admin_hdrs"], f"{API}/settings/organization"
    before = client.get(url, headers=headers).json()
    picture = "data:image/png;base64,iVBORw0KGgo="
    try:
        assert client.put(url, json={**before, "header_image": "data:text/html;base64,PGI+"}, headers=headers).status_code == 400
        assert client.put(url, json={**before, "header_image": picture}, headers=headers).status_code == 200
        # An older copy of the app does not send the field.
        older = {k: v for k, v in before.items() if k != "header_image"}
        assert client.put(url, json=older, headers=headers).status_code == 200
        assert client.get(url, headers=headers).json()["header_image"] == picture
    finally:
        client.put(url, json={**before, "header_image": before.get("header_image") or ""}, headers=headers)
