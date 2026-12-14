"""Seed realistic demo data across all ERP modules when the database has no projects/clients.

Usage:
    uv run python scripts/seed_demo_data.py
"""

from __future__ import annotations

import sys
from pathlib import Path

backend_dir = Path(__file__).resolve().parents[1]
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from src.core.services.demo_seed_service import seed_demo_data_if_empty
from src.data.clients.session import SessionLocal, init_db


def main() -> None:
    force = "--force" in sys.argv
    init_db()
    with SessionLocal() as db:
        seeded = seed_demo_data_if_empty(db, force=force)
    if seeded:
        print("Demo sample data seeded successfully across all modules.")
    else:
        print("Database already contains data or demo seed marker; skipped.")


if __name__ == "__main__":
    main()
