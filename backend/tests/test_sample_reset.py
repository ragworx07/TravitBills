"""The one-time reset, run in a database of its own because it clears everything."""

import hashlib
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

import src.data.models.postgres  # noqa: F401
from src.config import config
from src.core.services import sample_reset
from src.data.clients.base_class import Base
from src.data.clients.session import get_db
from src.data.models.postgres.client import Client
from src.data.models.postgres.system_setting import SystemSetting
from src.data.models.postgres.user import User
from src.main import app
from src.utils.auth_utils import create_user_token

KEPT = "Kept@example.com"
URL = f"{config.API_V1_STR}/backups/sample-reset"


def _customer(name: str) -> Client:
    blank = {c.name: "" for c in Client.__table__.columns if not c.nullable and str(c.type).startswith("VARCHAR")}
    return Client(**{**blank, "name": name})


@pytest.fixture
def reset_db(monkeypatch):
    monkeypatch.setattr(sample_reset, "KEPT_LOGIN_SHA256", hashlib.sha256(KEPT.lower().encode()).hexdigest())
    name = f"reset_test_{uuid4().hex[:8]}"
    admin = create_engine(config.DATABASE_URL, isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(text(f"CREATE DATABASE {name}"))
    engine = create_engine(make_url(config.DATABASE_URL).set(database=name), connect_args={"prepare_threshold": None})
    try:
        Base.metadata.create_all(engine)
        with engine.begin() as conn:
            conn.execute(text("CREATE TABLE alembic_version (version_num varchar(32) PRIMARY KEY)"))
            conn.execute(text("INSERT INTO alembic_version VALUES ('kept')"))
        make = sessionmaker(bind=engine, autoflush=False)
        with make() as db:
            db.add_all(
                [
                    User(name="Other", email="other@example.com", role="owner", password_hash="a"),
                    User(name="Kept", email=KEPT, role="administrator", password_hash="b"),
                    _customer("Old customer"),
                    SystemSetting(key="organization_details", value={"company_name": "Kept Company"}),
                    SystemSetting(key="role_permissions", value={}),
                ]
            )
            db.commit()

        def own_db():
            with make() as db:
                yield db

        app.dependency_overrides[get_db] = own_db
        yield make
    finally:
        app.dependency_overrides.pop(get_db, None)
        engine.dispose()
        with admin.connect() as conn:
            conn.execute(text(f"DROP DATABASE {name} WITH (FORCE)"))
        admin.dispose()


def _http(make, email: str) -> TestClient:
    with make() as db:
        user = db.query(User).filter(User.email == email).one()
        return TestClient(app, headers={"Authorization": f"Bearer {create_user_token(user.id, user.password_hash)}"})


def _names(make) -> list[str]:
    with make() as db:
        return [client.name for client in db.query(Client)]


def test_reset_keeps_one_owner_and_the_company_and_copies_the_rest(reset_db):
    http = _http(reset_db, KEPT)
    preview = http.get(URL).json()
    assert (preview["removed_logins"], preview["customers"]) == (["other@example.com"], 1)
    assert http.post(URL, json={"confirm": "reset"}).status_code == 400
    assert _names(reset_db) == ["Old customer"]

    done = http.post(URL, json={"confirm": "RESET"})
    assert done.status_code == 200, done.text
    assert (done.json()["bills"], done.json()["products"]) == (70, 20)
    with reset_db() as db:
        assert [(user.email, user.role) for user in db.query(User)] == [(KEPT, "owner")]
        assert [s.key for s in db.query(SystemSetting)] == ["organization_details"]
        copy = sample_reset.BACKUP_SCHEMA
        assert db.execute(text(f"SELECT name FROM {copy}.clients")).scalars().all() == ["Old customer"]
        assert db.execute(text(f"SELECT count(*) FROM {copy}.users")).scalar() == 2
        assert db.execute(text("SELECT version_num FROM alembic_version")).scalar() == "kept"

    # The same sign-in still works, new records get a free number, and it cannot run again.
    assert http.get(f"{config.API_V1_STR}/auth/me").json()["role"] == "owner"
    with reset_db() as db:
        db.add(_customer("After"))
        db.commit()
    assert http.get(URL).json()["already_done"] is True
    assert http.post(URL, json={"confirm": "RESET"}).status_code == 409
    assert "After" in _names(reset_db)


def test_other_logins_are_refused_even_as_owner(reset_db):
    http = _http(reset_db, "other@example.com")
    assert http.get(URL).status_code == 403
    assert http.post(URL, json={"confirm": "RESET"}).status_code == 403
    assert _names(reset_db) == ["Old customer"]


def test_a_failure_part_way_changes_nothing(reset_db, monkeypatch, tmp_path):
    broken = tmp_path / "broken.sql"
    broken.write_text("INSERT INTO no_such_table VALUES (1);")
    monkeypatch.setattr(sample_reset, "SAMPLE_SQL", broken)
    with reset_db() as db, pytest.raises(Exception, match="no_such_table"):
        sample_reset.run(db, db.query(User).filter(User.email == KEPT).one().id)
    with reset_db() as db:
        assert db.query(User).count() == 2
        assert not sample_reset.already_done(db)
    assert _names(reset_db) == ["Old customer"]


def test_an_unknown_table_stops_it(reset_db):
    with reset_db() as db:
        db.execute(text("CREATE TABLE someone_elses (id int)"))
        db.commit()
    res = _http(reset_db, KEPT).post(URL, json={"confirm": "RESET"})
    assert res.status_code == 409 and "someone_elses" in res.text
    assert _names(reset_db) == ["Old customer"]


def test_a_busy_database_is_reported_and_changes_nothing(reset_db):
    with reset_db() as other:
        other.query(User).all()  # Holds a lock until the session closes.
        http = _http(reset_db, KEPT)
        res = http.post(URL, json={"confirm": "RESET"})
    assert res.status_code == 409 and "busy" in res.json()["detail"]
    assert _names(reset_db) == ["Old customer"]
