"""Restore a TravitBills backup ZIP into a new, empty database, then check every row count.

Usage (the target is given explicitly; .env is never used for it):

    python scripts/restore_backup.py Business_ERP_Backup_....zip \
        postgresql+psycopg://user:password@host:5432/new_empty_database

The script creates the tables, loads the data in one transaction and compares the result with
the counts stored in the backup. It refuses to run against a database that already has tables.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile

BACKEND_DIR = Path(__file__).resolve().parent.parent
SCHEMA_VERSION_TABLE = "alembic_version"


def _create_schema(target_url: str) -> None:
    env = {**os.environ, "DATABASE_URL": target_url}
    env.pop("DATABASE_HOST", None)
    subprocess.run(
        [sys.executable, "-m", "alembic", "-c", "alembic.ini", "upgrade", "head"], cwd=BACKEND_DIR, env=env, check=True
    )
    # The app adds a few more columns when it starts.
    subprocess.run(
        [sys.executable, "-c", "from src.data.clients.session import init_db; init_db()"],
        cwd=BACKEND_DIR,
        env=env,
        check=True,
    )


def restore(archive: Path, target_url: str) -> dict[str, int]:
    from sqlalchemy import create_engine, inspect, text

    with ZipFile(archive) as zip_file:
        dump = zip_file.read("database/database_dump.sql").decode("utf-8")
        expected = json.loads(zip_file.read("backup_metadata.json")).get("table_row_counts")
    if not expected:
        raise SystemExit("This backup was made by an older version and cannot be restored reliably.")

    engine = create_engine(target_url)
    try:
        if inspect(engine).get_table_names():
            raise SystemExit("The target database is not empty. Create a new database and restore into that.")

        _create_schema(target_url)

        tables = set(inspect(engine).get_table_names())
        missing = sorted(set(expected) - tables)
        if any(expected[table] for table in missing):
            raise SystemExit(f"Tables in the backup but not in this version of the app: {', '.join(missing)}")

        with engine.connect() as conn:
            driver = conn.connection.driver_connection
            driver.rollback()
            driver.autocommit = True  # The script carries its own BEGIN and COMMIT.
            driver.execute(dump.encode("utf-8"))

        with engine.connect() as conn:
            actual = {
                table: conn.execute(text(f'SELECT count(*) FROM "{table}"')).scalar()
                for table in expected
                if table in tables
            }
    finally:
        engine.dispose()

    wrong = {table: (count, actual.get(table, 0)) for table, count in expected.items() if actual.get(table, 0) != count}
    if wrong:
        raise SystemExit(f"Restore finished but row counts differ (expected, restored): {wrong}")
    return actual


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("archive", type=Path)
    parser.add_argument("target_url")
    args = parser.parse_args()
    counts = restore(args.archive, args.target_url)
    print(f"Restored {sum(counts.values())} rows in {len(counts)} tables. All counts match the backup.")


if __name__ == "__main__":
    main()
