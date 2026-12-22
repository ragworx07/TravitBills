"""One-time reset: copy all data aside, clear it, keep one login and load a sample fruit shop.

Temporary. Remove this file, sample_shop.sql, its routes and its settings panel once it has been used.
"""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any

from sqlalchemy import inspect, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

import src.data.models.postgres  # noqa: F401  (registers every table)
from src.core.exceptions.exceptions import AppException
from src.data.clients.base_class import Base
from src.data.models.postgres.user import User

BACKUP_SCHEMA = "reset_backup_20261222"
ORGANIZATION_KEY = "organization_details"
CONFIRMATION = "RESET"
# The one login that may run the reset and that stays. Hashed because the repository is public.
KEPT_LOGIN_SHA256 = "617edb81aac9ea7046b85e0ef35764c46b9778dcc9013cc26ffa8aefc035aa8e"
SAMPLE_SQL = Path(__file__).with_name("sample_shop.sql")
KEPT_TABLES = {"users", "alembic_version"}


def is_kept_login(user: User) -> bool:
    email = (user.email or "").strip().lower()
    return hashlib.sha256(email.encode()).hexdigest() == KEPT_LOGIN_SHA256


def already_done(db: Session) -> bool:
    return bool(
        db.execute(text("SELECT 1 FROM pg_namespace WHERE nspname = :name"), {"name": BACKUP_SCHEMA}).scalar()
    )


def _count(db: Session, schema: str, table: str) -> int:
    return db.execute(text(f'SELECT count(*) FROM {schema}."{table}"')).scalar()


def preview(db: Session, user: User) -> dict[str, Any]:
    """What the reset would remove. Changes nothing."""
    company = db.execute(
        text("SELECT value->>'company_name' FROM system_settings WHERE key = :key"), {"key": ORGANIZATION_KEY}
    ).scalar()
    return {
        "already_done": already_done(db),
        "kept_login": user.email,
        "removed_logins": list(
            db.execute(text("SELECT email FROM users WHERE id <> :id ORDER BY email"), {"id": user.id}).scalars()
        ),
        "company_name": company or "",
        "bills": _count(db, "public", "bills"),
        "customers": _count(db, "public", "clients"),
        "products": _count(db, "public", "material_master"),
    }


def run(db: Session, user_id: int) -> dict[str, int]:
    """Everything happens in one transaction: any failure leaves the data as it was."""
    db.rollback()  # Let go of the locks taken while checking the sign-in.
    try:
        db.execute(text("SET LOCAL lock_timeout = '10s'"))
        db.execute(text("SET LOCAL statement_timeout = '90s'"))
        if already_done(db):
            raise AppException("The reset has already been done. It can only run once.", status_code=409)

        tables = sorted(inspect(db.connection()).get_table_names(schema="public"))
        unknown = sorted(set(tables) - set(Base.metadata.tables) - KEPT_TABLES)
        if unknown:
            raise AppException(f"Nothing was changed: unknown tables {', '.join(unknown)}.", status_code=409)

        # 1. A full copy, in a schema the app does not use.
        db.execute(text(f"CREATE SCHEMA {BACKUP_SCHEMA}"))
        db.execute(text(f"REVOKE ALL ON SCHEMA {BACKUP_SCHEMA} FROM PUBLIC"))
        names = ", ".join(f'public."{table}"' for table in tables)
        db.execute(text(f"LOCK TABLE {names} IN ACCESS EXCLUSIVE MODE"))
        copied = 0
        for table in tables:
            db.execute(text(f'CREATE TABLE {BACKUP_SCHEMA}."{table}" AS TABLE public."{table}"'))
            rows = _count(db, "public", table)
            if _count(db, BACKUP_SCHEMA, table) != rows:
                raise AppException(f"Nothing was changed: the copy of {table} is incomplete.", status_code=500)
            copied += rows

        # 2. Clear. Without CASCADE, the kept tables cannot be emptied by accident.
        cleared = ", ".join(f'public."{table}"' for table in tables if table not in KEPT_TABLES)
        db.execute(text(f"TRUNCATE {cleared} RESTART IDENTITY"))
        db.execute(text("DELETE FROM users WHERE id <> :id"), {"id": user_id})
        db.execute(text("UPDATE users SET role = 'owner', is_active = true WHERE id = :id"), {"id": user_id})
        if db.execute(text("SELECT count(*) FROM users WHERE role = 'owner'")).scalar() != 1:
            raise AppException("Nothing was changed: the owner login was not found.", status_code=409)
        db.execute(
            text(
                f"INSERT INTO public.system_settings SELECT * FROM {BACKUP_SCHEMA}.system_settings WHERE key = :key"
            ),
            {"key": ORGANIZATION_KEY},
        )

        # 3. The sample shop. Sent as it is: the text holds colons that SQLAlchemy would read as parameters.
        sample = SAMPLE_SQL.read_text(encoding="utf-8").replace("{{OWNER_ID}}", str(int(user_id)))
        db.connection().connection.driver_connection.execute(sample.encode("utf-8"))
        result = {
            "copied_rows": copied,
            "bills": _count(db, "public", "bills"),
            "customers": _count(db, "public", "clients"),
            "products": _count(db, "public", "material_master"),
        }
        db.commit()
        return result
    except OperationalError as exc:
        db.rollback()
        raise AppException("Nothing was changed: the database is busy. Try again in a minute.", status_code=409) from exc
    except BaseException:
        db.rollback()
        raise
