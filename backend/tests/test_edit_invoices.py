"""Editing a saved invoice: stock, payments, permissions, e-invoices and the change history."""

from datetime import date

import pytest

from src.data.models.postgres.audit_log import AuditLog
from src.data.models.postgres.bill import Bill
from src.data.models.postgres.bill_payment import BillPayment
from src.data.models.postgres.client import Client
from src.data.models.postgres.material_master import MaterialMaster
from src.data.models.postgres.stock_movement import StockMovement
from tests.test_general_erp import erp_ctx  # noqa: F401  (shared fixture)
from tests.test_phase1_safety import _bill, _line, _product, staff  # noqa: F401

BILLS = "/api/v1/billing/bills"
DAY = "2026-12-22"


@pytest.fixture()
def ctx(erp_ctx):  # noqa: F811
    db = erp_ctx["db"]

    def edit(bill_id, headers=None, **body):
        payload = {"bill_date": DAY, "client_name": "Phase One", "items": [_line()], **body}
        return erp_ctx["client"].put(f"{BILLS}/{bill_id}", json=payload, headers=headers or erp_ctx["admin_hdrs"])

    def stock(product_id):
        db.expire_all()
        return float(db.get(MaterialMaster, product_id).current_stock)

    def moves(bill_id):
        db.expire_all()
        rows = db.query(StockMovement).filter(StockMovement.reference_id == bill_id, StockMovement.reference_type == "bill")
        return [(m.product_id, m.movement_type, float(m.quantity_change)) for m in rows.order_by(StockMovement.id)]

    return {**erp_ctx, "edit": edit, "stock": stock, "moves": moves}


def _customer(ctx, name, **fields):
    customer = Client(name=name, company_name=name, phone="9", **{"address_line1": "1 Mill Road", "city": "Salem", "state": "Tamil Nadu", "pincode": "636001", **fields})
    ctx["db"].add(customer)
    ctx["db"].commit()
    ctx["created_clients"].append(customer.id)
    return customer


def _get(ctx, bill_id):
    return ctx["client"].get(f"{BILLS}/{bill_id}", headers=ctx["admin_hdrs"]).json()


def test_edit_recalculates_totals_and_posts_only_the_stock_difference(ctx):
    a, b = _product(ctx, opening_stock=10), _product(ctx, opening_stock=10)
    c = _product(ctx, opening_stock=3)
    bill = _bill(ctx, items=[_line(product_id=a, quantity=4, tax_rate=18), _line(product_id=b, quantity=2)]).json()

    same = ctx["edit"](bill["id"], notes="Only a note", items=[_line(product_id=a, quantity=4, tax_rate=18), _line(product_id=b, quantity=2)])
    assert same.status_code == 200, same.text
    assert same.json()["total_amount"] == bill["total_amount"] and len(ctx["moves"](bill["id"])) == 2

    res = ctx["edit"](bill["id"], items=[_line(product_id=a, quantity=9, tax_rate=18), _line(product_id=c, quantity=3)])
    assert res.status_code == 200, res.text
    saved = res.json()
    assert (saved["id"], saved["bill_number"]) == (bill["id"], bill["bill_number"])
    assert (saved["subtotal"], saved["cgst_amount"], saved["sgst_amount"], saved["total_amount"]) == (1200, 81, 81, 1362)
    assert (ctx["stock"](a), ctx["stock"](b), ctx["stock"](c)) == (1, 10, 0)
    assert ctx["moves"](bill["id"])[2:] == [(a, "sale_edit", -5), (b, "sale_edit", 2), (c, "sale_edit", -3)]

    # Cancelling afterwards puts back exactly what is out.
    assert ctx["client"].post(f"{BILLS}/{bill['id']}/cancel", json={"reason": "x"}, headers=ctx["admin_hdrs"]).status_code == 200
    assert (ctx["stock"](a), ctx["stock"](b), ctx["stock"](c)) == (10, 10, 3)
    assert ctx["edit"](bill["id"]).status_code == 400


def test_refused_edit_changes_nothing(ctx):
    a, b = _product(ctx, opening_stock=5), _product(ctx, opening_stock=1)
    bill = _bill(ctx, items=[_line(product_id=a, quantity=2)]).json()
    res = ctx["edit"](bill["id"], items=[_line(product_id=a, quantity=1), _line(product_id=b, quantity=2)])
    assert res.status_code == 400 and "Insufficient stock" in res.json()["detail"]
    after = _get(ctx, bill["id"])
    assert after["total_amount"] == bill["total_amount"] and [i["quantity"] for i in after["items"]] == [2]
    assert (ctx["stock"](a), ctx["stock"](b)) == (3, 1)


def test_payments_stay_and_follow_the_customer(ctx):
    db = ctx["db"]
    first, second = (_customer(ctx, f"Pytest edit {n}") for n in "AB")
    bill = _bill(ctx, client_id=first.id, initial_paid_amount=60).json()

    low = ctx["edit"](bill["id"], client_id=first.id, items=[_line(rate=50)])
    assert low.status_code == 400 and "Reverse the payment first" in low.json()["detail"]
    exact = ctx["edit"](bill["id"], client_id=first.id, items=[_line(rate=60)]).json()
    assert (exact["status"], exact["balance_amount"]) == ("paid", 0)
    moved = ctx["edit"](bill["id"], client_id=second.id, client_name=second.name, items=[_line(rate=200)]).json()
    assert (moved["status"], moved["paid_amount"], moved["balance_amount"]) == ("partial", 60, 140)
    db.expire_all()
    assert [p.client_id for p in db.query(BillPayment).filter(BillPayment.bill_id == bill["id"])] == [second.id]


def test_edit_keeps_what_the_screen_does_not_show(ctx):
    db = ctx["db"]
    customer = _customer(ctx, "Pytest keep", gst_number="33AAAAA0000A1Z5")
    bill = _bill(ctx, client_id=customer.id, terms_and_conditions="Net 30", signature_image="data:x", seal_type="alt").json()
    customer.city, customer.gst_number = "Erode", "33BBBBB0000B1Z5"
    db.commit()

    saved = ctx["edit"](bill["id"], client_id=customer.id, client_name=customer.name).json()
    assert (saved["terms_and_conditions"], saved["signature_image"]) == ("Net 30", "data:x")
    assert (saved["billing_city"], saved["party_gstin"]) == ("Salem", "33AAAAA0000A1Z5")
    db.expire_all()
    assert db.get(Bill, bill["id"]).seal_type == "alt"


def test_stale_copy_is_refused_but_a_payment_does_not_block(ctx):
    bill = _bill(ctx).json()
    revision = _get(ctx, bill["id"])["revision"]
    pay = {"payment_date": DAY, "amount": 10, "payment_mode": "Cash"}
    assert ctx["client"].post(f"{BILLS}/{bill['id']}/record-payment", json=pay, headers=ctx["admin_hdrs"]).status_code == 200
    first = ctx["edit"](bill["id"], revision=revision, notes="First")
    assert first.status_code == 200, first.text
    assert ctx["edit"](bill["id"], revision=revision, notes="Second").status_code == 409
    assert first.json()["revision"] == _get(ctx, bill["id"])["revision"]
    assert ctx["edit"](bill["id"], revision=first.json()["revision"], notes="Second").status_code == 200


def test_einvoice_particulars_are_locked(ctx):
    bill = _bill(ctx, irn="a" * 64).json()
    keep = {"irn": "a" * 64}
    ok = ctx["edit"](bill["id"], **keep, vehicle_number="TN37AB1", notes="Sent", due_date="2027-01-05")
    assert ok.status_code == 200, ok.text
    res = ctx["edit"](bill["id"], **keep, items=[_line(quantity=2)])
    assert res.status_code == 400 and "Total, Items" in res.json()["detail"]
    # Dropping the IRN in the same save is not a way around it; removing a mistyped one on its own is.
    assert ctx["edit"](bill["id"], items=[_line(quantity=2)]).status_code == 400
    assert ctx["edit"](bill["id"]).status_code == 200
    assert ctx["edit"](bill["id"], items=[_line(quantity=2)]).json()["total_amount"] == 200


def test_type_is_fixed_and_credit_notes_can_be_edited(ctx):
    a = _product(ctx, opening_stock=5)
    note = _bill(ctx, doc_type="credit_note", items=[_line(product_id=a, quantity=2)]).json()
    assert ctx["stock"](a) == 7
    assert ctx["edit"](note["id"], doc_type="gst_tax_invoice").status_code == 400
    assert ctx["edit"](note["id"], doc_type="credit_note", items=[_line(product_id=a, quantity=1)]).status_code == 200
    assert ctx["stock"](a) == 6
    plain = _bill(ctx, doc_type="non_gst_bill").json()
    saved = ctx["edit"](plain["id"], items=[_line(tax_rate=18)]).json()
    assert (saved["doc_type"], saved["is_gst"], saved["tax_amount"]) == ("non_gst_bill", False, 0)


def test_saved_prices_and_discounts_may_stay_without_extra_permissions(ctx, staff):  # noqa: F811
    a = _product(ctx, opening_stock=50)
    line = _line(product_id=a, rate=80, discount_percent=5)
    bill = _bill(ctx, items=[line], invoice_discount_amount=6).json()
    _, editor = staff("p1_editor", ["bill_edit"])

    def status_of(**changes):
        discount = changes.pop("invoice_discount_amount", 6)
        return ctx["edit"](bill["id"], editor, items=[{**line, **changes}], invoice_discount_amount=discount).status_code

    assert status_of(quantity=3) == 200
    assert status_of(rate=70) == 403
    assert status_of(discount_percent=10) == 403
    assert status_of(invoice_discount_amount=20) == 403
    assert status_of(rate=100, discount_percent=0, invoice_discount_amount=0) == 200
    _, viewer = staff("p1_viewer", ["bill_create", "tab_all_bills"])
    assert ctx["edit"](bill["id"], viewer).status_code == 403


def test_old_bill_without_stock_is_not_deducted_now(ctx):
    a = _product(ctx, opening_stock=5)
    bill = _bill(ctx, items=[_line(product_id=a, quantity=2)]).json()
    db = ctx["db"]
    # As imported from before stock was tracked: the product is listed, but no stock was ever taken.
    db.query(StockMovement).filter(StockMovement.reference_id == bill["id"], StockMovement.reference_type == "bill").delete()
    db.get(MaterialMaster, a).current_stock = 5
    db.get(Bill, bill["id"]).stock_posted = False
    db.commit()
    assert ctx["edit"](bill["id"], notes="Fixed", items=[_line(product_id=a, quantity=2)]).status_code == 200
    assert ctx["stock"](a) == 5
    assert ctx["edit"](bill["id"], items=[_line(product_id=a, quantity=3)]).status_code == 200
    assert ctx["stock"](a) == 4


def test_number_can_be_changed_and_everything_follows(ctx):
    a = _product(ctx, opening_stock=5)
    line = _line(product_id=a, quantity=2)
    bill = _bill(ctx, items=[line], initial_paid_amount=10).json()
    old, new = bill["bill_number"], f"PYT-{bill['id']}/A"
    pay = {"payment_date": DAY, "amount": 5, "payment_mode": "Cash", "notes": f"Cheque for {old}"}
    assert ctx["client"].post(f"{BILLS}/{bill['id']}/record-payment", json=pay, headers=ctx["admin_hdrs"]).status_code == 200

    res = ctx["edit"](bill["id"], items=[line], bill_number=f"  {new} ")
    assert res.status_code == 200, res.text
    assert (res.json()["id"], res.json()["bill_number"], res.json()["paid_amount"]) == (bill["id"], new, 15)
    assert ctx["stock"](a) == 3 and len(ctx["moves"](bill["id"])) == 1

    db = ctx["db"]
    db.expire_all()
    assert db.get(Bill, bill["id"]).previous_numbers == [old]
    assert [m.reference_no for m in db.query(StockMovement).filter(StockMovement.reference_id == bill["id"], StockMovement.reference_type == "bill")] == [new]
    # A note someone typed is theirs and stays; the one the app wrote follows the number.
    assert {p.notes for p in db.query(BillPayment).filter(BillPayment.bill_id == bill["id"])} == {f"Initial payment on {new}", f"Cheque for {old}"}
    log = db.query(AuditLog).filter(AuditLog.table_name == "bills", AuditLog.record_id == bill["id"], AuditLog.action == "update")
    assert any(f"Number: {old} → {new}" in row.details for row in log)

    # Left out or blank keeps the number, and saving the same one again is not a change.
    for same in ({}, {"bill_number": " "}, {"bill_number": new}):
        assert ctx["edit"](bill["id"], items=[line], **same).json()["bill_number"] == new
    db.expire_all()
    assert db.get(Bill, bill["id"]).previous_numbers == [old]


def test_number_must_be_free_whatever_the_capitals(ctx):
    first, second = _bill(ctx).json(), _bill(ctx).json()
    number = f"PYT-{first['id']}-X"
    assert ctx["edit"](first["id"], bill_number=number).status_code == 200
    for taken in (number, number.lower()):
        res = ctx["edit"](second["id"], bill_number=taken, notes="Not saved")
        assert res.status_code == 400 and "Phase One" in res.json()["detail"], res.text
        assert _bill(ctx, bill_number=taken).status_code == 400
    after = _get(ctx, second["id"])
    assert (after["bill_number"], after["notes"]) == (second["bill_number"], second["notes"])
    # Only the capitals of its own number may change.
    assert ctx["edit"](first["id"], bill_number=number.lower()).json()["bill_number"] == number.lower()


def test_automatic_number_skips_given_up_numbers(ctx):
    def upcoming():
        return ctx["client"].get(f"{BILLS}/next-number", headers=ctx["admin_hdrs"]).json()["bill_number"]

    # Taking the upcoming number by hand makes the next automatic one run ahead of the invoice count.
    ahead = upcoming()
    stem, count = ahead.rsplit("-", 1)
    skipped = f"{stem}-{int(count) + 1:04d}"
    _bill(ctx, bill_number=skipped)
    last = _bill(ctx).json()
    assert last["bill_number"] not in (ahead, skipped)
    assert ctx["edit"](last["id"], bill_number=f"PYT-{last['id']}-Z").status_code == 200
    assert upcoming() != last["bill_number"]
    assert _bill(ctx).json()["bill_number"] != last["bill_number"]
    # Someone may still choose it on purpose, for example to swap two numbers.
    assert _bill(ctx, bill_number=last["bill_number"]).status_code == 201


def test_einvoice_keeps_its_number(ctx):
    bill = _bill(ctx, irn="b" * 64).json()
    res = ctx["edit"](bill["id"], irn="b" * 64, bill_number=f"PYT-{bill['id']}-E")
    assert res.status_code == 400 and "Number" in res.json()["detail"]
    ctx["db"].expire_all()
    assert ctx["db"].get(Bill, bill["id"]).previous_numbers is None


def test_history_says_what_changed(ctx):
    bill = _bill(ctx).json()
    ctx["edit"](bill["id"], client_name="New Name", due_date=str(date(2027, 1, 1)), items=[_line(quantity=2, rate=90), _line(description="Extra", rate=5)])
    ctx["edit"](bill["id"], client_name="New Name", due_date=str(date(2027, 1, 1)), items=[_line(quantity=2, rate=90), _line(description="Extra", rate=5)])
    ctx["db"].expire_all()
    rows = ctx["db"].query(AuditLog).filter(AuditLog.table_name == "bills", AuditLog.record_id == bill["id"], AuditLog.action == "update").all()
    assert len(rows) == 1, "an edit that changes nothing is not logged"
    for part in ("Phase One → New Name", "₹100.00 → ₹185.00", "Loose item qty 1 → 2", "rate ₹100.00 → ₹90.00", "added Extra × 1", "Due date"):
        assert part in rows[0].details


def test_only_a_cancelled_invoice_can_be_deleted_and_it_leaves_a_trace(ctx):
    http, hdrs = ctx["client"], ctx["admin_hdrs"]
    product = _product(ctx, opening_stock=10)
    before = ctx["stock"](product)
    customer = _customer(ctx, "Delete Check")
    bill = _bill(ctx, client_id=customer.id, items=[_line(product_id=product, quantity=2)]).json()
    url = f"{BILLS}/{bill['id']}"

    refused = http.delete(url, headers=hdrs)
    assert refused.status_code == 400 and "Cancel it first" in refused.json()["detail"]
    assert http.post(f"{url}/cancel", json={"reason": "Wrong party"}, headers=hdrs).status_code == 200
    assert http.delete(url, headers=hdrs).status_code == 204
    assert ctx["stock"](product) == before, "stock came back once, on cancelling"

    # Gone from every list.
    assert http.get(url, headers=hdrs).status_code == 404
    assert http.delete(url, headers=hdrs).status_code == 404
    search = {"search": bill["bill_number"]}
    assert http.get(f"{BILLS}/paged", params=search, headers=hdrs).json()["total"] == 0
    assert http.get(BILLS, params=search, headers=hdrs).json() == []
    entries = http.get(f"/api/v1/clients/{customer.id}/transactions", headers=hdrs)
    assert entries.status_code == 200 and entries.json()["total"] == 0

    # Still on record: the row, who deleted it, and its number.
    ctx["db"].expire_all()
    assert ctx["db"].get(Bill, bill["id"]).deleted_at is not None
    log = ctx["db"].query(AuditLog).filter_by(table_name="bills", record_id=bill["id"], action="delete").one()
    for part in (bill["bill_number"], "Delete Check", "Wrong party"):
        assert part in log.details
    reused = _bill(ctx, bill_number=bill["bill_number"])
    assert reused.status_code == 400 and "deleted" in reused.json()["detail"]
    assert _bill(ctx).json()["bill_number"] != bill["bill_number"]


def test_deleting_needs_its_own_permission(ctx, staff):  # noqa: F811
    bill = _bill(ctx).json()
    url = f"{BILLS}/{bill['id']}"
    assert ctx["client"].post(f"{url}/cancel", json={"reason": "x"}, headers=ctx["admin_hdrs"]).status_code == 200
    assert ctx["client"].delete(url, headers=staff("client_manager", ["tab_all_bills", "bill_cancel"])[1]).status_code == 403
    assert ctx["client"].delete(url, headers=staff("client_manager", ["tab_all_bills", "bill_delete"])[1]).status_code == 204


def test_invoice_with_a_payment_left_on_it_cannot_be_deleted(ctx):
    bill = _bill(ctx, initial_paid_amount=40).json()
    row = ctx["db"].get(Bill, bill["id"])
    row.cancelled_at, row.status = row.created_at, "cancelled"
    ctx["db"].commit()
    refused = ctx["client"].delete(f"{BILLS}/{bill['id']}", headers=ctx["admin_hdrs"])
    assert refused.status_code == 400 and "payment" in refused.json()["detail"].lower()
