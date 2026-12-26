"""Regression tests for the stability and security problems fixed after the December 2026 audit."""

import inspect
import socket
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date

import httpx
import psycopg
import pytest
import uvicorn
from fastapi.routing import APIRoute
from pydantic import ValidationError
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from scripts.restore_backup import restore
import src.api.rest as mounted_routes
from src.api.rest.dependencies import get_current_user
from src.config import config
from src.core.services import google_signin
from src.core.services.backup_service import backup_service
from src.core.services.login_guard import MAX_FAILURES_PER_CLIENT, WINDOW_SECONDS, LoginGuard
from src.core.services.sql_guard import SQLValidationError, build_scoped_sql, execute_select, validate_select
from src.data.models.postgres.project import Project
from src.data.models.postgres.project_file_folder import ProjectFileFolder
from src.data.models.postgres.system_setting import SystemSetting
from src.data.models.postgres.user import User
from src.main import app
from src.schemas.user import PasswordResetRequest
from src.utils.auth_utils import create_access_token, create_user_token, get_password_hash
from tests.test_general_erp import erp_ctx  # noqa: F401  shared fixture

API = "/api/v1"
TODAY = "2026-12-22"


def _line(**overrides):
    return {"description": "Loose item", "quantity": 1, "rate": 100, "tax_rate": 0, **overrides}


def _bill(ctx, headers="admin_hdrs", items=None, **overrides):
    payload = {"bill_date": TODAY, "client_name": "Phase One", "items": items or [_line()], **overrides}
    res = ctx["client"].post(f"{API}/billing/bills", json=payload, headers=ctx[headers])
    if res.status_code == 201:
        ctx["created_bills"].append(res.json()["id"])
    return res


def _product(ctx, **overrides):
    payload = {"name": f"P1 {uuid.uuid4().hex[:8]}", "unit": "pcs", "item_type": "goods", "selling_price": 100, **overrides}
    res = ctx["client"].post(f"{API}/products/", json=payload, headers=ctx["admin_hdrs"])
    assert res.status_code == 201, res.text
    ctx["created_products"].append(res.json()["id"])
    return res.json()["id"]


@pytest.fixture()
def staff(erp_ctx):  # noqa: F811
    """Creates logins with a chosen role; roles map to exactly the permissions given."""
    db = erp_ctx["db"]
    made: list[int] = []
    keys = ("role_permissions", "custom_user_roles")
    before = {key: getattr(db.get(SystemSetting, key), "value", None) for key in keys}

    def store(key, value):
        row = db.get(SystemSetting, key)
        if value is None:
            if row:
                db.delete(row)
        elif row:
            row.value = value
        else:
            db.add(SystemSetting(key=key, value=value))
        db.commit()

    def make(role, permissions=None, password="TestPass123!"):
        if permissions is not None:
            db.expire_all()
            current = getattr(db.get(SystemSetting, "role_permissions"), "value", None) or {}
            store("role_permissions", {**current, role: permissions})
        user = User(
            name=f"P1 {role}",
            email=f"p1-{uuid.uuid4().hex[:10]}@example.com",
            password_hash=get_password_hash(password),
            role=role,
            is_active=True,
        )
        db.add(user)
        db.commit()
        made.append(user.id)
        return user, {"Authorization": f"Bearer {create_user_token(user.id, user.password_hash)}"}

    yield make

    db.rollback()
    db.execute(text("DELETE FROM audit_logs WHERE user_id = ANY(:ids)"), {"ids": made})
    db.execute(text("DELETE FROM users WHERE id = ANY(:ids)"), {"ids": made})
    db.commit()
    for key in keys:
        db.expire_all()
        store(key, before[key])


# --- Freeze -----------------------------------------------------------------------------------


def test_no_route_blocks_the_event_loop():
    """`async def` plus synchronous database calls stops the whole server while one query waits."""
    assert not inspect.iscoroutinefunction(get_current_user)
    routers = [module.router for module in vars(mounted_routes).values() if hasattr(module, "router")]
    routes = [route for router in routers for route in router.routes if isinstance(route, APIRoute)]
    assert len(routes) > 60, "route discovery is broken"
    assert [route.path for route in routes if inspect.iscoroutinefunction(route.endpoint)] == ["/health"]


@pytest.fixture()
def live_server():
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_level="critical", lifespan="off"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        time.sleep(0.02)
    port = server.servers[0].sockets[0].getsockname()[1]
    yield f"http://127.0.0.1:{port}"
    server.should_exit = True
    thread.join(10)


def test_parallel_rejected_sales_and_payments_do_not_freeze_the_server(erp_ctx, live_server):  # noqa: F811
    product_id = _product(erp_ctx, opening_stock=1)
    paid = _bill(erp_ctx, initial_paid_amount=100).json()
    sale = {"bill_date": TODAY, "client_name": "x", "items": [_line(product_id=product_id, quantity=5)]}
    payment = {"payment_date": TODAY, "amount": 100}

    with httpx.Client(base_url=live_server + API, headers=erp_ctx["admin_hdrs"], timeout=20, trust_env=False) as http:

        def call(index):
            if index % 2:
                return http.post("/billing/bills", json=sale).status_code
            return http.post(f"/billing/bills/{paid['id']}/record-payment", json=payment).status_code

        with ThreadPoolExecutor(30) as pool:
            work = pool.map(call, range(60))
            assert http.get("/health", timeout=5).status_code == 200
            assert set(work) == {400}


# --- Google sign-in ---------------------------------------------------------------------------


def test_google_signin_accepts_only_configured_addresses(monkeypatch):
    monkeypatch.setattr(config, "CORS_ORIGINS_LIST", ["https://bills.example.com"])
    monkeypatch.setenv("GOOGLE_SIGNIN_REDIRECT_URI", "https://api.example.com/api/v1/auth/google/callback")
    allowed = google_signin.frontend_origin_allowed
    assert allowed("https://bills.example.com") and allowed("https://bills.example.com/")
    for origin in (
        "https://travitbills-attacker.vercel.app",
        "https://billing-ai-login.vercel.app",
        "http://localhost:9999",
        "https://bills.example.com.evil.com",
        "https://bills.example.com@evil.com",
        "",
    ):
        assert not allowed(origin), origin

    monkeypatch.setenv("GOOGLE_SIGNIN_REDIRECT_URI", "http://127.0.0.1:8000/api/v1/auth/google/callback")
    assert allowed("http://localhost:5173")


def test_google_signin_must_finish_in_the_browser_that_started_it(erp_ctx, monkeypatch):  # noqa: F811
    monkeypatch.setattr(config, "CORS_ORIGINS_LIST", ["https://bills.example.com"])
    monkeypatch.setattr(config, "GOOGLE_OAUTH_CLIENT_ID", "id")
    monkeypatch.setattr(config, "GOOGLE_OAUTH_CLIENT_SECRET", "secret")
    start = erp_ctx["client"].get(
        f"{API}/auth/google/start", params={"origin": "https://bills.example.com"}, follow_redirects=False
    )
    assert start.status_code == 307
    cookie = start.headers["set-cookie"]
    assert "HttpOnly" in cookie and "samesite=lax" in cookie.lower()
    nonce = start.cookies[google_signin.NONCE_COOKIE]
    state = httpx.URL(start.headers["location"]).params["state"]
    assert google_signin._started_in_this_browser(state, nonce)
    assert not google_signin._started_in_this_browser(state, "")
    assert not google_signin._started_in_this_browser(state, "someone-elses")


# --- Roles ------------------------------------------------------------------------------------


@pytest.mark.parametrize("role", ["Owner", "OWNER", " owner ", "owner"])
def test_owner_role_cannot_be_assigned_under_any_spelling(erp_ctx, staff, role):  # noqa: F811
    _, admin = staff("administrator")
    target, _ = staff("supervisor")
    res = erp_ctx["client"].put(f"{API}/auth/users/{target.id}/role", json={"role": role}, headers=admin)
    assert res.status_code == 403


def test_role_manager_cannot_gain_or_grant_extra_access(erp_ctx, staff):  # noqa: F811
    c = erp_ctx["client"]
    actor, hdrs = staff("p1_hr", ["role_manage", "user_manage", "bill_print"])
    target, _ = staff("p1_print", ["bill_print"])
    accountant, _ = staff("accountant")

    def assign(user, role):
        return c.put(f"{API}/auth/users/{user.id}/role", json={"role": role}, headers=hdrs).status_code

    assert assign(target, "Administrator") == 403
    assert assign(target, "administrator") == 403
    assert assign(target, "accountant") == 403
    assert assign(actor, "supervisor") == 403
    reset = c.post(f"{API}/auth/users/{accountant.id}/reset-password", json={"password": "NewPass123!"}, headers=hdrs)
    assert reset.status_code == 403

    current = c.get(f"{API}/settings/permissions", headers=hdrs).json()["role_permissions"]

    def save(**roles):
        return c.put(f"{API}/settings/permissions", json={"role_permissions": {**current, **roles}}, headers=hdrs)

    assert save(p1_hr=["role_manage", "user_manage", "bill_print", "backup_manage"]).status_code == 403
    assert save(p1_print=["bill_print", "pl_view"]).status_code == 403
    assert save(p1_print=["bill_print", "user_manage"]).status_code == 200
    assert save(p1_print=[]).status_code == 200


def test_look_alike_admin_roles_cannot_be_created(erp_ctx, staff):  # noqa: F811
    c, admin = erp_ctx["client"], erp_ctx["admin_hdrs"]
    for body in ({"custom_user_roles": [{"role": "Owner"}]}, {"role_permissions": {"Administrator": []}}):
        assert c.put(f"{API}/settings/permissions", json=body, headers=admin).status_code == 400


# --- AI Search --------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT query_to_xml('select password_hash from users', true, true, '')",
        'SELECT "query_to_xml"(\'select 1\', true, true, \'\')',
        "SELECT pg_catalog.query_to_xml('select 1', true, true, '') FROM bills",
        "SELECT table_to_xml('users', true, true, '')",
        "SELECT * FROM (TABLE system_settings) x",
        "SELECT 1 FROM (system_settings CROSS JOIN bills)",
        "SELECT 1 FROM (SELECT 1) x, system_settings",
        "SELECT 1 FROM bills b JOIN clients c ON true, audit_logs",
        "WITH a AS (SELECT * FROM system_settings), system_settings AS (SELECT 1) SELECT * FROM a",
        "SELECT E'\\'', password_hash FROM users --'",
        "SELECT 1 FROM bills FOR UPDATE",
        "SELECT id INTO copy FROM bills",
        "SELECT 1; SELECT 2",
    ],
)
def test_ai_sql_guard_blocks_bypasses(sql):
    with pytest.raises(SQLValidationError):
        validate_select(sql, restricted=True)


def test_ai_search_cannot_reveal_password_hashes(erp_ctx):  # noqa: F811
    for sql in ("SELECT u::text FROM users u", "SELECT array_agg(u) FROM public.users u"):
        _, rows = execute_select(erp_ctx["db"], build_scoped_sql(validate_select(sql)))
        assert rows and "$2b$" not in str(rows)


def test_ai_search_still_runs_normal_reports(erp_ctx):  # noqa: F811
    _bill(erp_ctx)
    sql = """
        WITH m AS (
            SELECT date_trunc('month', bill_date)::date AS mo, sum(total_amount) AS total
            FROM bills WHERE deleted_at IS NULL AND status <> 'cancelled' GROUP BY 1
        )
        SELECT to_char(mo, 'Mon YYYY') AS month, total, lag(total) OVER (ORDER BY mo) AS before
        FROM m WHERE mo <= current_date + interval '1 month' ORDER BY mo
    """
    columns, rows = execute_select(erp_ctx["db"], build_scoped_sql(validate_select(sql)))
    assert columns == ["month", "total", "before"] and rows[-1][0] == "Dec 2026"


# --- Money controls ---------------------------------------------------------------------------


def test_round_off_is_limited_to_one_rupee(erp_ctx):  # noqa: F811
    assert _bill(erp_ctx, auto_round=False, round_off=-1000, items=[_line(rate=1180)]).status_code == 400
    assert _bill(erp_ctx, auto_round=False, round_off=1.01).status_code == 400
    ok = _bill(erp_ctx, auto_round=False, round_off=-0.4, items=[_line(rate=100.4)])
    assert ok.status_code == 201 and ok.json()["total_amount"] == 100


def test_free_text_lines_need_the_price_permission(erp_ctx, staff):  # noqa: F811
    c = erp_ctx["client"]
    assert _bill(erp_ctx, headers="op_hdrs", items=[_line(rate=1)]).status_code == 403
    assert _bill(erp_ctx, headers="op_hdrs", items=[_line(product_id=2_000_000_000, rate=1)]).status_code == 403
    assert _bill(erp_ctx, headers="op_hdrs", items=[_line(product_id=_product(erp_ctx, opening_stock=5))]).status_code == 201

    # Lines a manager already approved can still be saved, at the same price only.
    bill = _bill(erp_ctx, items=[_line(description="Site visit", rate=750)]).json()
    _, editor = staff("p1_editor", ["bill_edit", "bill_create"])

    def edit(rate):
        body = {"bill_date": TODAY, "client_name": "Edited", "items": [_line(description="Site visit", rate=rate)]}
        return c.put(f"{API}/billing/bills/{bill['id']}", json=body, headers=editor).status_code

    assert edit(750) == 200
    assert edit(1) == 403


def test_converting_an_approved_quotation_keeps_its_free_text_lines(erp_ctx):  # noqa: F811
    c, db = erp_ctx["client"], erp_ctx["db"]
    body = {"bill_date": TODAY, "client_name": "Quote", "is_gst": False, "items": [_line(description="Fitting", rate=300)]}
    quote = c.post(f"{API}/quotations", json=body, headers=erp_ctx["admin_hdrs"])
    assert quote.status_code == 201, quote.text
    quote_id = quote.json()["id"]
    try:
        cheaper = [_line(description="Fitting", rate=3)]
        assert _bill(erp_ctx, headers="op_hdrs", items=cheaper, source_quotation_id=quote_id).status_code == 403
        assert _bill(erp_ctx, headers="op_hdrs", items=body["items"], source_quotation_id=quote_id).status_code == 201
    finally:
        db.execute(text("DELETE FROM quotations WHERE id = :id"), {"id": quote_id})
        db.commit()


def test_paid_invoice_can_be_cancelled_only_after_reversing_the_payment(erp_ctx):  # noqa: F811
    c, admin = erp_ctx["client"], erp_ctx["admin_hdrs"]
    bill = _bill(erp_ctx, initial_paid_amount=40).json()
    other = _bill(erp_ctx, initial_paid_amount=10).json()
    cancel = f"{API}/billing/bills/{bill['id']}/cancel"
    refused = c.post(cancel, json={"reason": "wrong"}, headers=admin)
    assert refused.status_code == 400 and "Reverse the payment first" in refused.json()["detail"]

    payments = c.get(f"{API}/billing/payments", params={"bill_id": bill["id"]}, headers=admin).json()
    assert [p["amount"] for p in payments] == [40] and other["id"] != bill["id"]
    assert c.delete(f"{API}/billing/payments/{payments[0]['id']}", headers=admin).status_code == 204
    assert c.post(cancel, json={"reason": "wrong"}, headers=admin).json()["status"] == "cancelled"


def test_paid_purchase_can_be_cancelled_only_after_reversing_the_payment(erp_ctx):  # noqa: F811
    c, admin = erp_ctx["client"], erp_ctx["admin_hdrs"]
    supplier = c.post(f"{API}/suppliers/", json={"name": f"S {uuid.uuid4().hex[:8]}"}, headers=admin).json()
    erp_ctx["created_suppliers"].append(supplier["id"])
    body = {
        "supplier_id": supplier["id"],
        "purchase_date": TODAY,
        "items": [{"description": "Raw", "quantity": 1, "purchase_price": 100, "tax_rate": 0}],
    }
    purchase = c.post(f"{API}/purchase-bills/", json=body, headers=admin).json()
    erp_ctx["created_purchases"].append(purchase["id"])
    base = f"{API}/purchase-bills"
    for amount in (30, 70):
        paid = c.post(
            f"{base}/{purchase['id']}/record-payment", json={"payment_date": TODAY, "amount": amount}, headers=admin
        )
        assert paid.status_code == 200, paid.text

    cancel = f"{base}/{purchase['id']}/cancel"
    assert c.post(cancel, json={"reason": "wrong"}, headers=admin).status_code == 400
    payments = c.get(f"{base}/payments", params={"bill_id": purchase["id"]}, headers=admin).json()
    assert len(payments) == 2
    assert c.delete(f"{base}/payments/{payments[0]['id']}", headers=erp_ctx["op_hdrs"]).status_code == 403
    assert c.delete(f"{base}/payments/{payments[0]['id']}", headers=admin).status_code == 204
    assert c.delete(f"{base}/payments/{payments[0]['id']}", headers=admin).status_code == 404
    listed = next(p for p in c.get(f"{base}/", headers=admin).json() if p["id"] == purchase["id"])
    assert listed["status"] == "partial" and listed["paid_amount"] == 100 - payments[0]["amount"]
    assert c.post(cancel, json={"reason": "wrong"}, headers=admin).status_code == 400
    assert c.delete(f"{base}/payments/{payments[1]['id']}", headers=admin).status_code == 204
    assert c.post(cancel, json={"reason": "wrong"}, headers=admin).json()["status"] == "cancelled"


# --- Backup -----------------------------------------------------------------------------------


@pytest.fixture()
def empty_database():
    url = make_url(config.DATABASE_URL)
    name = f"restore_test_{uuid.uuid4().hex[:8]}"
    admin = {"host": url.host, "port": url.port, "user": url.username, "password": url.password, "dbname": url.database}
    with psycopg.connect(**admin, autocommit=True) as conn:
        conn.execute(f'CREATE DATABASE "{name}"')
    yield url.set(database=name).render_as_string(hide_password=False)
    with psycopg.connect(**admin, autocommit=True) as conn:
        conn.execute(f'DROP DATABASE "{name}" WITH (FORCE)')


def _snapshot(engine):
    with engine.connect() as conn:
        names = conn.execute(
            text("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'alembic_version'")
        ).scalars()
        return {
            name: sorted(conn.execute(text(f'SELECT to_jsonb(t)::text FROM "{name}" t')).scalars()) for name in names
        }


def test_backup_restores_every_row_exactly(erp_ctx, empty_database, tmp_path):  # noqa: F811
    db = erp_ctx["db"]
    tricky = "O'Brien \\ 100% \"₹\" \n new line; -- not a comment"
    product_id = _product(erp_ctx, opening_stock=10)
    bill = _bill(erp_ctx, items=[_line(product_id=product_id), _line(description=tricky)], initial_paid_amount=50)
    assert bill.status_code == 201, bill.text
    db.merge(SystemSetting(key="p1_backup_test", value={"on": True, "none": None, "text": tricky, "list": [1, "a"]}))
    # A folder moved into a newer folder: its parent row comes later in the table.
    body = {"name": f"P1 backup {uuid.uuid4().hex[:6]}", "company_name": "P1", "phone": "9000000000"}
    client_id = erp_ctx["client"].post(f"{API}/clients/", json=body, headers=erp_ctx["admin_hdrs"]).json()["id"]
    project = Project(client_id=client_id, project_name="P1", location="x", start_date=date(2026, 1, 1))
    db.add(project)
    db.flush()
    child, parent = (ProjectFileFolder(project_id=project.id, name=name) for name in ("child", "parent"))
    db.add(child)
    db.flush()
    db.add(parent)
    db.flush()
    child.parent_id = parent.id
    db.commit()
    project_id = project.id
    assert child.id < parent.id

    archive = tmp_path / "backup.zip"
    try:
        archive.write_bytes(backup_service.create_backup_archive(db)[1])
        db.rollback()
        source = create_engine(config.DATABASE_URL)
        target = create_engine(empty_database)
        try:
            before = _snapshot(source)
            counts = restore(archive, empty_database)
            assert _snapshot(target) == before
            assert counts["bill_items"] >= 2 and counts["bill_payments"] >= 1
            with target.begin() as conn:  # Numbering continues after the restored rows.
                highest = conn.execute(text("SELECT max(id) FROM bills")).scalar()
                sequence = "SELECT nextval(pg_get_serial_sequence('bills', 'id'))"
                assert conn.execute(text(sequence)).scalar() == highest + 1
        finally:
            source.dispose()
            target.dispose()
        with pytest.raises(SystemExit, match="not empty"):
            restore(archive, empty_database)
    finally:
        db.execute(text("DELETE FROM system_settings WHERE key = 'p1_backup_test'"))
        db.execute(text("DELETE FROM project_file_folders WHERE project_id = :id"), {"id": project_id})
        db.execute(text("DELETE FROM projects WHERE id = :id"), {"id": project_id})
        db.execute(text("DELETE FROM clients WHERE id = :id"), {"id": client_id})
        db.commit()


def test_local_backup_appears_in_archive_history(erp_ctx):  # noqa: F811
    client = erp_ctx["client"]
    headers = erp_ctx["admin_hdrs"]
    created = client.post(
        f"{API}/backups/export-local",
        json={"include_database": True, "include_financials": False, "include_manifest": False},
        headers=headers,
    )
    assert created.status_code == 200
    filename = created.headers["x-backup-filename"]
    history = client.get(f"{API}/backups/history", headers=headers)
    assert history.status_code == 200
    match = next((item for item in history.json()["backups"] if item["name"] == filename), None)
    assert match is not None
    assert match["destination"] == "Downloaded to PC"
    assert match["id"].startswith("local-")
    removed = client.delete(f"{API}/backups/history/{match['id']}", headers=headers)
    assert removed.status_code == 200
    after = client.get(f"{API}/backups/history", headers=headers)
    assert all(item["id"] != match["id"] for item in after.json()["backups"])


def test_archive_history_includes_pc_and_cloud_backups(erp_ctx, monkeypatch):  # noqa: F811
    client = erp_ctx["client"]
    headers = erp_ctx["admin_hdrs"]
    created = client.post(
        f"{API}/backups/export-local",
        json={"include_database": False, "include_financials": False, "include_manifest": True},
        headers=headers,
    )
    assert created.status_code == 200
    filename = created.headers["x-backup-filename"]
    monkeypatch.setattr(
        "src.core.services.organization_drive.backup_drive_available",
        lambda _db: True,
    )
    monkeypatch.setattr(
        backup_service,
        "list_gdrive_backups",
        lambda _db, custom_folder_id=None: [{
            "id": "drive-1",
            "name": "Business_ERP_Backup_20261225_191729.zip",
            "size_bytes": 30000,
            "size_formatted": "0.03 MB",
            "created_at": "2026-12-25T19:17:29+00:00",
            "view_url": "https://drive.google.com/file/d/drive-1/view",
            "destination": "Google Drive",
        }],
    )
    history = client.get(f"{API}/backups/history", headers=headers)
    assert history.status_code == 200
    destinations = {item["destination"] for item in history.json()["backups"]}
    names = {item["name"] for item in history.json()["backups"]}
    assert "Downloaded to PC" in destinations
    assert "Google Drive" in destinations
    assert filename in names
    local = next(item for item in history.json()["backups"] if item["name"] == filename)
    client.delete(f"{API}/backups/history/{local['id']}", headers=headers)


def test_backup_fails_instead_of_skipping_a_table(erp_ctx, monkeypatch):  # noqa: F811
    monkeypatch.setattr(backup_service, "_tables_parents_first", lambda _: ["users", "no_such_table"])
    res = erp_ctx["client"].post(f"{API}/backups/export-local", json={}, headers=erp_ctx["admin_hdrs"])
    assert res.status_code == 500


# --- Sign-in ----------------------------------------------------------------------------------


def test_password_guessing_is_slowed_down(erp_ctx, staff):  # noqa: F811
    c = erp_ctx["client"]
    user, _ = staff("supervisor")

    def login(password, address="203.0.113.5"):
        body = {"email": user.email, "password": password}
        return c.post(f"{API}/auth/login", json=body, headers={"X-Forwarded-For": address})

    for _ in range(MAX_FAILURES_PER_CLIENT):
        assert login("wrong").status_code == 401
    blocked = login("TestPass123!")
    assert blocked.status_code == 429 and int(blocked.headers["retry-after"]) > 0
    assert login("TestPass123!", "198.51.100.7").status_code == 200


def test_login_guard_opens_again_after_the_window():
    now = [0.0]
    guard = LoginGuard(clock=lambda: now[0])
    for _ in range(MAX_FAILURES_PER_CLIENT):
        guard.check("A@x.com", "ip")
        guard.record_failure("a@x.com", "ip")
    with pytest.raises(Exception, match="429"):
        guard.check("a@X.com ", "ip")
    now[0] = WINDOW_SECONDS + 1
    guard.check("a@x.com", "ip")


def test_password_reset_ends_existing_sessions(erp_ctx, staff):  # noqa: F811
    c = erp_ctx["client"]
    user, old = staff("supervisor")
    assert c.get(f"{API}/auth/me", headers=old).status_code == 200
    reset = c.post(
        f"{API}/auth/users/{user.id}/reset-password", json={"password": "Changed123!"}, headers=erp_ctx["admin_hdrs"]
    )
    assert reset.status_code == 200
    assert c.get(f"{API}/auth/me", headers=old).status_code == 401
    token = c.post(f"{API}/auth/login", json={"email": user.email, "password": "Changed123!"}).json()["access_token"]
    assert c.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 200
    plain = {"Authorization": f"Bearer {create_access_token(user.id)}"}
    assert c.get(f"{API}/auth/me", headers=plain).status_code == 401


def test_overlong_passwords_are_refused_cleanly(erp_ctx):  # noqa: F811
    body = {"name": "Long", "email": f"long-{uuid.uuid4().hex[:6]}@example.com", "password": "x" * 100}
    assert erp_ctx["client"].post(f"{API}/auth/signup", json=body).status_code == 422
    login = {"email": "pytest-owner@example.com", "password": "x" * 100}
    assert erp_ctx["client"].post(f"{API}/auth/login", json=login).status_code == 401
    with pytest.raises(ValidationError):
        PasswordResetRequest(password="₹" * 25)  # 25 characters, 75 bytes


def test_host_header_cannot_skip_sign_in(live_server):
    host, port = live_server.removeprefix("http://").split(":")
    with socket.create_connection((host, int(port)), timeout=5) as conn:
        conn.sendall(b"GET /uploads/anything.txt HTTP/1.1\r\nHost: x/docs?\r\nConnection: close\r\n\r\n")
        status_line = conn.makefile("rb").readline()
    assert b" 401 " in status_line or b" 400 " in status_line
