"""Customers in Inventory: totals, transactions, products bought and the sales audit."""

import uuid

import pytest
from sqlalchemy import text

from src.data.models.postgres.bill import Bill
from src.data.models.postgres.client import Client
from tests.test_general_erp import erp_ctx  # noqa: F401  (shared fixture)
from tests.test_phase1_safety import _bill, _line, _product, staff  # noqa: F401

API = "/api/v1"


@pytest.fixture()
def shop(erp_ctx):  # noqa: F811
    db, http, hdrs = erp_ctx["db"], erp_ctx["client"], erp_ctx["admin_hdrs"]

    class Shop:
        ctx = erp_ctx

        def customer(self, **fields):
            row = Client(
                **{
                    "name": f"Ledger {uuid.uuid4().hex[:8]}",
                    "company_name": "Ledger Co",
                    "phone": "9000000000",
                    "address_line1": "1 Mill Road",
                    "city": "Salem",
                    "state": "Tamil Nadu",
                    "pincode": "636001",
                    **fields,
                }
            )
            db.add(row)
            db.commit()
            erp_ctx["created_clients"].append(row.id)
            return row

        def bill(self, customer, total, **fields):
            res = _bill(erp_ctx, client_id=customer.id, items=[_line(rate=total)], **fields)
            assert res.status_code == 201, res.text
            return res.json()

        def pay(self, bill, amount, day="2026-12-23"):
            body = {"payment_date": day, "amount": amount, "payment_mode": "UPI", "reference_no": "UTR9"}
            res = http.post(f"{API}/billing/bills/{bill['id']}/record-payment", json=body, headers=hdrs)
            assert res.status_code == 200, res.text
            return res.json()

        def get(self, path, headers=None, **params):
            return http.get(f"{API}/clients/{path}", params=params, headers=headers or hdrs)

        def row(self, customer):
            page = self.get("overview", search=customer.name).json()
            assert page["total"] == 1
            return page["items"][0]

    return Shop()


def test_list_transactions_and_report_agree_on_every_total(shop):
    c = shop.customer(opening_balance=50)
    first = shop.bill(c, 1000, due_date="2026-12-01", initial_paid_amount=200)
    shop.bill(c, 300, due_date="2099-01-01")
    shop.bill(c, 100, doc_type="credit_note")
    shop.pay(first, 300)

    row = shop.row(c)
    assert row["invoice_count"] == 2
    assert (row["total_invoiced"], row["total_credited"], row["total_received"]) == (1300, 100, 500)
    assert row["outstanding_balance"] == 750
    assert row["overdue_amount"] == 500

    page = shop.get(f"{c.id}/transactions").json()
    assert page["total"] == 5
    assert page["items"][0]["running_balance"] == 750
    assert page["customer"]["outstanding_balance"] == 750
    assert page["total_debit"] - page["total_credit"] + 50 == 750

    report = next(r for r in shop.get("ledger-summary").json() if r["id"] == c.id)
    assert {k: report[k] for k in ("total_invoiced", "total_received", "outstanding_balance", "overdue_amount")} == {
        k: row[k] for k in ("total_invoiced", "total_received", "outstanding_balance", "overdue_amount")
    }
    assert shop.get(f"{c.id}/statement").json()["closing_balance"] == 750


def test_overdue_is_never_more_than_the_balance(shop):
    c = shop.customer(opening_balance=-30)
    shop.bill(c, 100, bill_date="2026-11-01", due_date="2026-11-02")
    shop.bill(c, 20, doc_type="credit_note")
    row = shop.row(c)
    assert (row["outstanding_balance"], row["overdue_amount"]) == (50, 50)


def test_filters_and_pages_keep_the_true_running_balance(shop):
    c = shop.customer()
    bills = [shop.bill(c, 100, bill_date=f"2026-12-{day:02d}") for day in (1, 2, 3)]
    shop.pay(bills[0], 40, day="2026-12-02")

    everything = shop.get(f"{c.id}/transactions").json()["items"]
    assert [e["running_balance"] for e in everything] == [260, 160, 200, 100]
    paged = [shop.get(f"{c.id}/transactions", page=n, page_size=2).json()["items"] for n in (1, 2)]
    assert paged[0] + paged[1] == everything

    only = shop.get(f"{c.id}/transactions", kind="payments").json()
    assert [(e["credit"], e["running_balance"]) for e in only["items"]] == [(40, 160)]
    dated = shop.get(f"{c.id}/transactions", date_from="2026-12-03", date_to="2026-12-03").json()
    assert [(e["debit"], e["running_balance"]) for e in dated["items"]] == [(100, 260)]
    assert shop.get(f"{c.id}/transactions", search=bills[1]["bill_number"]).json()["total"] == 1
    assert shop.get(f"{c.id}/transactions", search="%").json()["total"] == 0


def test_cancelled_and_reversed_entries_are_listed_but_move_no_money(shop):
    c = shop.customer()
    bill = shop.bill(c, 500)
    payment = shop.pay(bill, 500)
    http, hdrs = shop.ctx["client"], shop.ctx["admin_hdrs"]
    assert http.delete(f"{API}/billing/payments/{payment['id']}", headers=hdrs).status_code == 204
    res = http.post(f"{API}/billing/bills/{bill['id']}/cancel", json={"reason": "Wrong party"}, headers=hdrs)
    assert res.status_code == 200, res.text

    row = shop.row(c)
    assert (row["invoice_count"], row["total_invoiced"], row["outstanding_balance"]) == (0, 0, 0)
    items = shop.get(f"{c.id}/transactions", kind="voided").json()["items"]
    assert [(e["kind"], e["amount"], e["debit"], e["credit"]) for e in items] == [
        ("payment", 500, 0, 0),
        ("invoice", 500, 0, 0),
    ]
    assert items[1]["note"] == "Wrong party"

    events = shop.get(f"{c.id}/audit").json()["items"]
    assert [e["action"] for e in events] == ["update", "delete", "update", "create"]
    assert {e["bill_number"] for e in events} == {bill["bill_number"]}
    assert {e["user_name"] for e in events} == {"Test Owner"}


def test_audit_finds_invoices_that_do_not_add_up(shop):
    c = shop.customer()
    good, unpaid, wrong = (shop.bill(c, 100) for _ in range(3))
    clean = shop.get(f"{c.id}/audit").json()
    assert (clean["checked_count"], clean["findings"]) == (3, [])

    db = shop.ctx["db"]
    db.query(Bill).filter(Bill.id == unpaid["id"]).update({"paid_amount": 60})
    db.query(Bill).filter(Bill.id == wrong["id"]).update({"total_amount": 90})
    db.execute(text("DELETE FROM audit_logs WHERE table_name = 'bills' AND record_id = :id"), {"id": good["id"]})
    db.commit()

    found = {(f["bill_id"], f["check"]) for f in shop.get(f"{c.id}/audit").json()["findings"]}
    assert found == {(unpaid["id"], "payments"), (wrong["id"], "total"), (good["id"], "history")}
    # The 60 has no payment entry, but the transactions must still end at the balance in the list.
    page = shop.get(f"{c.id}/transactions").json()
    assert page["items"][0]["running_balance"] == shop.row(c)["outstanding_balance"] == 230
    assert "unrecorded_payment" in {e["kind"] for e in page["items"]}


def test_products_bought_take_off_returns(shop):
    c = shop.customer()
    rice = _product(shop.ctx, opening_stock=50)
    for doc, qty in (("gst_tax_invoice", 5), ("gst_tax_invoice", 3), ("credit_note", 2)):
        line = _line(product_id=rice, description="Rice", quantity=qty, tax_rate=18)
        assert _bill(shop.ctx, client_id=c.id, items=[line], doc_type=doc).status_code == 201
    shop.bill(c, 10)

    items = shop.get(f"{c.id}/products").json()["items"]
    assert [(i["description"], i["quantity"], i["total_amount"], i["bill_count"]) for i in items] == [
        ("Rice", 6, 708, 3),
        ("Loose item", 1, 10, 1),
    ]


def test_sales_without_a_saved_customer_are_counted_apart(shop):
    before = shop.get("overview").json()
    bill = _bill(shop.ctx, client_name="Counter sale").json()
    after = shop.get("overview").json()
    assert after["unlinked"]["total_invoiced"] - before["unlinked"]["total_invoiced"] == 100
    assert after["totals"]["total_invoiced"] == before["totals"]["total_invoiced"]
    found = shop.get("0/transactions", search=bill["bill_number"]).json()["items"]
    assert [e["client_name"] for e in found] == ["Counter sale"]
    assert shop.get("0/audit").status_code == 200


def test_archived_customer_stays_only_while_it_has_sales(shop):
    sold, empty = shop.customer(), shop.customer()
    shop.bill(sold, 70)
    http, hdrs = shop.ctx["client"], shop.ctx["admin_hdrs"]
    assert http.delete(f"{API}/clients/{empty.id}", headers=hdrs).status_code == 204
    # Customers with sales cannot be archived any more, but some were before.
    sold.deleted_at, sold.active = sold.created_at, False
    shop.ctx["db"].commit()
    assert shop.row(sold)["archived"] is True
    assert shop.get("overview", search=empty.name).json()["total"] == 0
    assert shop.get(f"{sold.id}/transactions").status_code == 200
    assert shop.get(f"{empty.id}/transactions").status_code == 404


def test_overview_filters_and_sorts(shop):
    tag = uuid.uuid4().hex[:8]
    owes, clear = shop.customer(name=f"{tag} B"), shop.customer(name=f"{tag} A")
    shop.bill(owes, 100, due_date="2099-01-01")
    shop.bill(clear, 200, initial_paid_amount=200)

    def names(**params):
        return [i["id"] for i in shop.get("overview", search=tag, **params).json()["items"]]

    assert names() == [owes.id, clear.id]
    assert names(sort_by="name", sort_dir="asc") == [clear.id, owes.id]
    assert names(balance="due") == [owes.id]
    assert names(balance="overdue") == []
    assert names(balance="clear") == [clear.id]


def test_access_follows_the_existing_permissions(shop, staff):  # noqa: F811
    c = shop.customer()
    _, stock_only = staff("ledger_stock", ["tab_inventory", "tab_stock"])
    _, biller = staff("ledger_biller", ["tab_billing"])
    _, auditor = staff("ledger_auditor", ["tab_billing", "audit_view"])
    for path in ("overview", f"{c.id}/transactions", f"{c.id}/products"):
        assert shop.get(path, headers=stock_only).status_code == 403
        assert shop.get(path, headers=biller).status_code == 200
    assert shop.get(f"{c.id}/audit", headers=biller).status_code == 403
    assert shop.get(f"{c.id}/audit", headers=auditor).status_code == 200


def test_new_customer_needs_a_business_name(shop):
    http, hdrs = shop.ctx["client"], shop.ctx["admin_hdrs"]
    body = {"name": "Ravi", "phone": "9000000001"}
    for blank in ({}, {"company_name": ""}, {"company_name": "   "}):
        res = http.post(f"{API}/clients/", json={**body, **blank}, headers=hdrs)
        assert res.status_code == 400, res.text
        assert res.json()["detail"] == "Business / trade name is required"
    res = http.post(f"{API}/clients/", json={**body, "company_name": " Ravi Stores "}, headers=hdrs)
    assert res.status_code == 201, res.text
    shop.ctx["created_clients"].append(res.json()["id"])
    assert (res.json()["company_name"], res.json()["name"]) == ("Ravi Stores", "Ravi")


def test_customer_name_is_optional(shop):
    http, hdrs = shop.ctx["client"], shop.ctx["admin_hdrs"]
    business = f"Only Business {uuid.uuid4().hex[:8]}"
    ids = []
    for extra in ({}, {"name": ""}, {"name": "  "}):
        res = http.post(f"{API}/clients/", json={"company_name": business, "phone": "9", **extra}, headers=hdrs)
        assert res.status_code == 201, res.text
        ids.append(res.json()["id"])
        shop.ctx["created_clients"].append(ids[-1])
        assert (res.json()["company_name"], res.json()["name"]) == (business, business)

    bill = _bill(shop.ctx, client_id=ids[0], client_name="")
    assert bill.status_code == 201, bill.text
    assert (bill.json()["company_name"], bill.json()["client_name"]) == (business, business)

    def change(**fields):
        res = http.put(f"{API}/clients/{ids[0]}", json={"phone": "9", **fields}, headers=hdrs)
        assert res.status_code == 200, res.text
        return res.json()["company_name"], res.json()["name"]

    assert change(company_name="Renamed") == ("Renamed", "Renamed")
    assert change() == ("Renamed", "Renamed")
    assert change(company_name="Renamed", name="Ravi") == ("Renamed", "Ravi")
    assert change(company_name="Again") == ("Again", "Ravi")
    assert change(company_name="Again", name="") == ("Again", "Again")

    res = http.post(f"{API}/clients/", json={"company_name": "L" * 150, "phone": "9"}, headers=hdrs)
    assert res.status_code == 201, res.text
    shop.ctx["created_clients"].append(res.json()["id"])


@pytest.mark.parametrize("stored", ["", "same as the name"])
def test_old_customer_without_a_business_name_still_works(shop, stored):
    http, hdrs = shop.ctx["client"], shop.ctx["admin_hdrs"]
    name = f"Old {uuid.uuid4().hex[:8]}"
    c = shop.customer(name=name, company_name=stored and name)
    listed = {row["id"]: row for row in http.get(f"{API}/clients/", headers=hdrs).json()}
    assert listed[c.id]["name"] == name
    bill = shop.bill(c, 100, client_name=name)
    assert (bill["client_name"], shop.row(c)["total_invoiced"]) == (name, 100)

    res = http.put(f"{API}/clients/{c.id}", json={"name": f"{name} 2", "phone": "9"}, headers=hdrs)
    assert res.status_code == 200, res.text
    assert res.json()["company_name"] == f"{name} 2"


def test_changing_a_customer_never_loses_the_business_name(shop):
    http, hdrs = shop.ctx["client"], shop.ctx["admin_hdrs"]
    c = shop.customer(company_name="Kept Traders")
    res = http.put(f"{API}/clients/{c.id}", json={"name": "New person", "phone": "9"}, headers=hdrs)
    assert (res.status_code, res.json()["company_name"], res.json()["name"]) == (200, "Kept Traders", "New person")


def test_lists_are_in_order_of_the_business_name(shop):
    tag = uuid.uuid4().hex[:8]
    b = shop.customer(name=f"{tag} 1", company_name=f"{tag} B")
    a = shop.customer(name=f"{tag} 2", company_name=f"{tag} A")
    old = shop.customer(name=f"{tag} C", company_name="")
    want = [a.id, b.id, old.id]
    page = shop.get("overview", search=tag, sort_by="name", sort_dir="asc").json()
    assert [row["id"] for row in page["items"]] == want
    rows = shop.ctx["client"].get(f"{API}/clients/", headers=shop.ctx["admin_hdrs"]).json()
    assert [row["id"] for row in rows if row["id"] in want] == want

    # The totals cover the whole list on every page, also on one past the end.
    for number, size in ((1, 3), (1, 1), (2, 2), (9, 2)):
        part = shop.get("overview", search=tag, page=number, page_size=size).json()
        assert (part["total"], part["totals"]) == (3, page["totals"])


def test_bills_and_payments_show_the_business_name(shop):
    http, hdrs = shop.ctx["client"], shop.ctx["admin_hdrs"]
    c = shop.customer(name="Person", company_name="Shown Traders")
    bill = shop.bill(c, 100, client_name="Person", company_name="Shown Traders")
    assert (bill["company_name"], bill["client_name"]) == ("Shown Traders", "Person")
    shop.pay(bill, 40)
    payments = http.get(f"{API}/billing/payments", params={"bill_id": bill["id"]}, headers=hdrs).json()
    assert [p["party_name"] for p in payments] == ["Shown Traders"]
