from __future__ import annotations

import csv
import hashlib
import json
import logging
import uuid
from datetime import date, datetime, time, timezone
from decimal import Decimal
from io import BytesIO, StringIO
from typing import Any
from uuid import UUID
from zipfile import ZIP_DEFLATED, ZipFile

from googleapiclient.http import MediaIoBaseUpload
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import Session

from src.config import config
from src.core.services import organization_drive
from src.data.models.postgres.system_setting import SystemSetting

logger = logging.getLogger(__name__)

BACKUP_CONFIG_KEY = "backup_config"
BACKUP_LAST_STATUS_KEY = "backup_last_status"
BACKUP_LOCAL_HISTORY_KEY = "backup_local_history"
LOCAL_HISTORY_LIMIT = 50
SCHEMA_VERSION_TABLE = "alembic_version"
DRIVE_UPLOAD_CHUNK_BYTES = 5 * 1024 * 1024


def _quote_identifier(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _json_serial(obj: Any) -> Any:
    if isinstance(obj, (datetime, date, time)):
        return obj.isoformat()
    if isinstance(obj, Decimal):
        return float(obj)
    if isinstance(obj, UUID):
        return str(obj)
    if isinstance(obj, bytes):
        return obj.hex()
    if hasattr(obj, "value"):
        return obj.value
    return str(obj)


class BackupService:
    @property
    def DEFAULT_CONFIG(self) -> dict[str, Any]:
        return {
            "enabled": config.BACKUP_AUTO_ENABLED,
            "frequency": config.BACKUP_FREQUENCY,  # daily | weekly | monthly
            "time": config.BACKUP_TIME,
            "retention": config.BACKUP_RETENTION_COUNT,
            "destination": config.BACKUP_DESTINATION,  # gdrive | local
            "gdrive_folder_id": config.GDRIVE_BACKUP_FOLDER_ID,  # custom folder if set, else uses root/Backups
            "include_database": config.BACKUP_INCLUDE_DATABASE,
            "include_financials": config.BACKUP_INCLUDE_FINANCIALS,
            "include_manifest": config.BACKUP_INCLUDE_MANIFEST,
        }

    def get_config(self, db: Session) -> dict[str, Any]:
        setting = db.query(SystemSetting).filter(SystemSetting.key == BACKUP_CONFIG_KEY).first()
        res = dict(self.DEFAULT_CONFIG)
        if setting and isinstance(setting.value, dict):
            res.update(setting.value)
        return res

    def update_config(self, db: Session, payload: dict[str, Any]) -> dict[str, Any]:
        current = self.get_config(db)
        current.update({k: v for k, v in payload.items() if v is not None})
        setting = db.query(SystemSetting).filter(SystemSetting.key == BACKUP_CONFIG_KEY).first()
        if not setting:
            setting = SystemSetting(key=BACKUP_CONFIG_KEY, value=current)
            db.add(setting)
        else:
            setting.value = current
        db.commit()
        return current

    def get_last_status(self, db: Session) -> dict[str, Any] | None:
        setting = db.query(SystemSetting).filter(SystemSetting.key == BACKUP_LAST_STATUS_KEY).first()
        if setting and isinstance(setting.value, dict):
            return setting.value
        return None

    def _set_last_status(self, db: Session, status_data: dict[str, Any]) -> None:
        setting = db.query(SystemSetting).filter(SystemSetting.key == BACKUP_LAST_STATUS_KEY).first()
        if not setting:
            setting = SystemSetting(key=BACKUP_LAST_STATUS_KEY, value=status_data)
            db.add(setting)
        else:
            setting.value = status_data
        db.commit()

    @staticmethod
    def _tables_parents_first(inspector) -> list[str]:
        """Table names ordered so that a row's parents are always restored before it."""
        ordered: list[str] = []
        for table, foreign_keys in inspector.get_sorted_table_and_fkc_names():
            if table is not None:
                ordered.append(table)
            elif foreign_keys:
                # Tables that refer to each other in a circle have no safe insert order.
                names = ", ".join(sorted({name for name, _ in foreign_keys}))
                raise RuntimeError(f"Cannot order tables for a restorable backup; circular references in: {names}")
        return ordered

    def _require_tables(self, conn, tables: list[str]) -> None:
        if not tables:
            return
        rows = conn.execute(
            text(
                """
                SELECT table_name
                FROM information_schema.tables
                WHERE table_schema = current_schema()
                  AND table_type = 'BASE TABLE'
                  AND table_name = ANY(:tables)
                """
            ),
            {"tables": tables},
        ).all()
        present = {row[0] for row in rows}
        missing = [name for name in tables if name not in present]
        if missing:
            raise RuntimeError("Backup cannot read table: " + ", ".join(missing))

    def _writable_columns(self, conn, tables: list[str]) -> dict[str, list[str]]:
        if not tables:
            return {}
        rows = conn.execute(
            text(
                """
                SELECT table_name, column_name
                FROM information_schema.columns
                WHERE table_schema = current_schema()
                  AND table_name = ANY(:tables)
                  AND is_generated = 'NEVER'
                ORDER BY table_name, ordinal_position
                """
            ),
            {"tables": tables},
        ).all()
        columns: dict[str, list[str]] = {table: [] for table in tables}
        for table_name, column_name in rows:
            columns.setdefault(table_name, []).append(column_name)
        return columns

    def _serial_sequences(self, conn, tables: list[str]) -> dict[str, list[tuple[str, str]]]:
        if not tables:
            return {}
        rows = conn.execute(
            text(
                """
                SELECT cls.relname, attr.attname,
                       pg_get_serial_sequence(
                           quote_ident(ns.nspname) || '.' || quote_ident(cls.relname),
                           attr.attname
                       )
                FROM pg_class cls
                JOIN pg_namespace ns ON ns.oid = cls.relnamespace
                JOIN pg_attribute attr ON attr.attrelid = cls.oid
                WHERE ns.nspname = current_schema()
                  AND cls.relname = ANY(:tables)
                  AND cls.relkind = 'r'
                  AND attr.attnum > 0
                  AND NOT attr.attisdropped
                """
            ),
            {"tables": tables},
        ).all()
        sequences: dict[str, list[tuple[str, str]]] = {}
        for table_name, column_name, sequence in rows:
            if sequence:
                sequences.setdefault(table_name, []).append((column_name, sequence))
        return sequences

    def _self_referencing_tables(self, conn) -> set[str]:
        rows = conn.execute(
            text(
                """
                SELECT DISTINCT src.relname
                FROM pg_constraint con
                JOIN pg_class src ON src.oid = con.conrelid
                JOIN pg_namespace ns ON ns.oid = src.relnamespace
                WHERE con.contype = 'f'
                  AND ns.nspname = current_schema()
                  AND con.conrelid = con.confrelid
                """
            )
        ).all()
        return {row[0] for row in rows}

    def _read_table_rows(
        self, conn, table: str, writable: list[str]
    ) -> tuple[list[dict[str, Any]], list[str]]:
        if not writable:
            return [], []
        quoted = [_quote_identifier(name) for name in writable]
        # PostgreSQL writes each value as a literal itself, so JSON, booleans, exact amounts
        # and dates come back exactly as they were. One scan returns both the row and those literals.
        literals = ", ".join(f"quote_nullable({name}::text)" for name in quoted)
        statement = (
            f"SELECT {', '.join(quoted)}, concat_ws(', ', {literals}) "
            f"FROM {_quote_identifier(table)}"
        )
        exported: list[dict[str, Any]] = []
        sql_values: list[str] = []
        for raw in conn.exec_driver_sql(statement):
            values = list(raw)
            sql_values.append(values[-1])
            exported.append(
                {
                    name: _json_serial(value) if value is not None else None
                    for name, value in zip(writable, values[:-1])
                }
            )
        return exported, sql_values

    def _export_table_rows(self, db: Session, table_names: list[str]) -> dict[str, list[dict[str, Any]]]:
        engine = db.get_bind()
        exported: dict[str, list[dict[str, Any]]] = {}
        with engine.connect().execution_options(isolation_level="REPEATABLE READ") as conn:
            inspector = inspect(conn)
            existing = [name for name in table_names if inspector.has_table(name)]
            columns = self._writable_columns(conn, existing)
            for table in existing:
                rows, _sql_values = self._read_table_rows(conn, table, columns.get(table, []))
                exported[table] = rows
        return exported

    def _export_database(self, db: Session) -> tuple[dict[str, list[dict[str, Any]]], str]:
        """All rows as plain data, plus a SQL script that puts them back into an empty database.

        Any failure is raised. A backup that silently skips a table is worse than none.
        """
        engine = db.get_bind()
        db_export: dict[str, list[dict[str, Any]]] = {}
        sql_buffer = StringIO()

        # One snapshot for every table, so a bill saved mid-backup cannot appear without its items.
        with engine.connect().execution_options(isolation_level="REPEATABLE READ") as conn:
            inspector = inspect(conn)
            tables = [name for name in self._tables_parents_first(inspector) if name != SCHEMA_VERSION_TABLE]
            self._require_tables(conn, tables)
            schema_version = None
            if inspector.has_table(SCHEMA_VERSION_TABLE):
                schema_version = conn.execute(text(f"SELECT version_num FROM {SCHEMA_VERSION_TABLE}")).scalar()
            columns_by_table = self._writable_columns(conn, tables)
            sequences = self._serial_sequences(conn, tables)
            self_referencing = self._self_referencing_tables(conn)

            sql_buffer.write("-- ========================================================\n")
            sql_buffer.write("-- BUSINESS ERP DATABASE DUMP (data only)\n")
            sql_buffer.write(f"-- Generated: {datetime.now(timezone.utc).isoformat()}\n")
            sql_buffer.write(f"-- Schema version: {schema_version or 'unknown'}\n")
            sql_buffer.write("-- Restore into an EMPTY database with scripts/restore_backup.py\n")
            sql_buffer.write("-- ========================================================\n\n")
            sql_buffer.write("BEGIN;\nSET LOCAL standard_conforming_strings = on;\n\n")

            for table in tables:
                writable = columns_by_table.get(table, [])
                quoted = [_quote_identifier(name) for name in writable]
                rows, values = self._read_table_rows(conn, table, writable)
                db_export[table] = rows
                if not rows:
                    continue

                sql_buffer.write(f"-- Table: {table} ({len(rows)} rows)\n")
                insert = f"INSERT INTO {_quote_identifier(table)} ({', '.join(quoted)}) OVERRIDING SYSTEM VALUE VALUES"
                if table in self_referencing:
                    # Rows that point at each other (folders in folders) are only valid together.
                    sql_buffer.write(insert + "\n(" + "),\n(".join(values) + ");\n")
                else:
                    sql_buffer.writelines(f"{insert} ({row});\n" for row in values)
                for column, sequence in sequences.get(table, []):
                    # Continue numbering after the restored rows.
                    name = _quote_identifier(column)
                    sql_buffer.write(
                        f"SELECT setval('{sequence.replace("'", "''")}', "
                        f"(SELECT max({name}) FROM {_quote_identifier(table)}));\n"
                    )
                sql_buffer.write("\n")

        sql_buffer.write("COMMIT;\n")
        return db_export, sql_buffer.getvalue()

    def _export_financials_csv(self, db_export: dict[str, list[dict[str, Any]]]) -> dict[str, str]:
        financial_tables = [
            "bills",
            "bill_items",
            "bill_payments",
            "quotations",
            "delivery_challans",
            "letters",
            "purchase_bills",
            "purchase_bill_items",
            "purchase_bill_payments",
            "stock_movements",
            "office_expenses",
            "clients",
            "vendor_master",
            "material_master",
        ]
        csv_files: dict[str, str] = {}
        for tbl in financial_tables:
            rows = db_export.get(tbl, [])
            if not rows:
                continue
            out = StringIO()
            writer = csv.DictWriter(out, fieldnames=list(rows[0].keys()))
            writer.writeheader()
            for r in rows:
                writer.writerow(r)
            csv_files[f"financials/{tbl}.csv"] = out.getvalue()
        return csv_files

    def _export_storage_manifest(self, db: Session) -> dict[str, Any]:
        manifest: dict[str, Any] = {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "projects_count": 0,
            "files_count": 0,
            "total_original_bytes": 0,
            "total_compressed_bytes": 0,
            "files": [],
        }

        try:
            files_rows = db.execute(text("""
                SELECT 
                    pf.id,
                    p.id as project_id,
                    p.project_name,
                    COALESCE(pff.name, 'Root') as folder_name,
                    pf.original_filename,
                    pf.stored_filename,
                    pf.storage_bucket,
                    pf.storage_path,
                    pf.original_size,
                    pf.compressed_size,
                    pf.created_at
                FROM project_files pf
                JOIN projects p ON pf.project_id = p.id
                LEFT JOIN project_file_folders pff ON pf.folder_id = pff.id
                ORDER BY p.id, pf.id
            """)).mappings().all()

            seen_projects = set()
            for r in files_rows:
                seen_projects.add(r["project_id"])
                orig_size = r["original_size"] or 0
                comp_size = r["compressed_size"] or 0
                manifest["total_original_bytes"] += orig_size
                manifest["total_compressed_bytes"] += comp_size
                
                gdrive_link = ""
                if r["storage_bucket"] == "gdrive" and r["storage_path"]:
                    gdrive_link = f"https://drive.google.com/file/d/{r['storage_path']}/view"

                manifest["files"].append({
                    "file_id": r["id"],
                    "project_id": r["project_id"],
                    "project_name": r["project_name"],
                    "folder": r["folder_name"],
                    "original_filename": r["original_filename"],
                    "storage_provider": r["storage_bucket"],
                    "storage_identifier": r["storage_path"],
                    "gdrive_url": gdrive_link,
                    "original_size_bytes": orig_size,
                    "compressed_size_bytes": comp_size,
                    "created_at": _json_serial(r["created_at"]),
                })

            manifest["projects_count"] = len(seen_projects)
            manifest["files_count"] = len(files_rows)
        except Exception as e:
            logger.error(f"Error creating storage manifest: {e}")

        return manifest

    def create_backup_archive(
        self,
        db: Session,
        include_database: bool = True,
        include_financials: bool = True,
        include_manifest: bool = True,
        creator_name: str = "Administrator",
    ) -> tuple[str, bytes]:
        timestamp_str = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
        archive_name = f"Business_ERP_Backup_{timestamp_str}.zip"
        
        buffer = BytesIO()
        db_export: dict[str, list[dict[str, Any]]] = {}

        with ZipFile(buffer, "w", compression=ZIP_DEFLATED, compresslevel=6) as zip_out:
            if include_database:
                db_export, sql_dump = self._export_database(db)
                # 1. JSON Database dump
                zip_out.writestr("database/data_export.json", json.dumps(db_export, indent=2, default=_json_serial))
                # 2. SQL Schema + Insert dump
                zip_out.writestr("database/database_dump.sql", sql_dump)

            if include_financials:
                if not db_export:
                    db_export = self._export_table_rows(
                        db,
                        [
                            "bills",
                            "bill_items",
                            "bill_payments",
                            "quotations",
                            "delivery_challans",
                            "letters",
                            "purchase_bills",
                            "purchase_bill_items",
                            "purchase_bill_payments",
                            "stock_movements",
                            "office_expenses",
                            "clients",
                            "vendor_master",
                            "material_master",
                        ],
                    )
                csvs = self._export_financials_csv(db_export)
                for file_path, content in csvs.items():
                    zip_out.writestr(file_path, content)

            if include_manifest:
                manifest = self._export_storage_manifest(db)
                zip_out.writestr("storage_manifest/files_catalog.json", json.dumps(manifest, indent=2, default=_json_serial))

            # Backup Metadata
            total_records = sum(len(rows) for rows in db_export.values()) if db_export else 0
            metadata = {
                "system": "Business ERP",
                "archive_filename": archive_name,
                "created_at": datetime.now(timezone.utc).isoformat(),
                "creator": creator_name,
                "included_modules": {
                    "database": include_database,
                    "financials": include_financials,
                    "storage_manifest": include_manifest,
                },
                "total_tables_exported": len(db_export),
                "total_records_exported": total_records,
                "table_row_counts": {table: len(rows) for table, rows in db_export.items()},
                "database_engine": "PostgreSQL",
            }
            zip_out.writestr("backup_metadata.json", json.dumps(metadata, indent=2))

        zip_bytes = buffer.getvalue()
        return archive_name, zip_bytes

    def _drive_session(self, db: Session):
        session = organization_drive.open_backup_drive(db)
        if session is None:
            raise RuntimeError("Google Drive is not connected")
        return session

    def backup_to_gdrive(
        self,
        db: Session,
        custom_folder_id: str | None = None,
        options: dict[str, Any] | None = None,
        creator_name: str = "System Automated",
    ) -> dict[str, Any]:
        cfg = self.get_config(db)
        if options:
            cfg.update(options)

        drive = self._drive_session(db)
        folder_id = organization_drive.ensure_backup_folder(
            db, drive, custom_folder_id or cfg.get("gdrive_folder_id")
        )
        filename, zip_bytes = self.create_backup_archive(
            db,
            include_database=cfg.get("include_database", True),
            include_financials=cfg.get("include_financials", True),
            include_manifest=cfg.get("include_manifest", True),
            creator_name=creator_name,
        )

        gdrive_file = upload_backup_file(drive.service, folder_id, filename, zip_bytes)

        # Enforce retention policy
        retention_count = int(cfg.get("retention", 7))
        self._enforce_gdrive_retention(drive.service, folder_id, retention_count)

        status_result = {
            "status": "success",
            "last_backup_time": datetime.now(timezone.utc).isoformat(),
            "file_id": gdrive_file.get("id"),
            "filename": filename,
            "size_bytes": len(zip_bytes),
            "size_mb": round(len(zip_bytes) / (1024 * 1024), 2),
            "destination": "gdrive",
            "folder_id": folder_id,
            "view_url": gdrive_file.get("webViewLink"),
            "creator": creator_name,
        }
        self._set_last_status(db, status_result)
        return status_result

    def _enforce_gdrive_retention(self, service, folder_id: str, max_backups: int) -> None:
        try:
            if max_backups <= 0:
                return
            query = f"'{folder_id}' in parents and (name contains 'Business_ERP_Backup_' or name contains 'KKR_ERP_Backup_') and trashed = false"
            results = service.files().list(
                q=query,
                orderBy="createdTime desc",
                spaces="drive",
                fields="files(id, name, createdTime)",
                supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            ).execute()
            files = results.get("files", [])
            if len(files) > max_backups:
                to_delete = files[max_backups:]
                for f in to_delete:
                    try:
                        service.files().delete(fileId=f["id"], supportsAllDrives=True).execute()
                        logger.info(f"Deleted expired backup from Google Drive: {f.get('name')} ({f.get('id')})")
                    except Exception as e:
                        logger.warning(f"Failed to delete expired backup {f.get('id')}: {e}")
        except Exception as e:
            logger.error(f"Error enforcing retention on Google Drive backups: {e}")

    @staticmethod
    def _format_size(size_bytes: int) -> str:
        return f"{size_bytes / (1024 * 1024):.2f} MB" if size_bytes else "N/A"

    def record_local_backup(self, db: Session, filename: str, size_bytes: int) -> dict[str, Any]:
        entry = {
            "id": f"local-{uuid.uuid4().hex}",
            "name": filename,
            "size_bytes": size_bytes,
            "size_formatted": self._format_size(size_bytes),
            "created_at": datetime.now(timezone.utc).isoformat(),
            "view_url": "",
            "destination": "Downloaded to PC",
        }
        setting = db.query(SystemSetting).filter(SystemSetting.key == BACKUP_LOCAL_HISTORY_KEY).first()
        current = list(setting.value) if setting and isinstance(setting.value, list) else []
        current.insert(0, entry)
        current = current[:LOCAL_HISTORY_LIMIT]
        if not setting:
            db.add(SystemSetting(key=BACKUP_LOCAL_HISTORY_KEY, value=current))
        else:
            setting.value = current
        db.commit()
        return entry

    def list_local_backups(self, db: Session) -> list[dict[str, Any]]:
        setting = db.query(SystemSetting).filter(SystemSetting.key == BACKUP_LOCAL_HISTORY_KEY).first()
        if not setting or not isinstance(setting.value, list):
            return []
        backups = []
        for item in setting.value:
            if not isinstance(item, dict) or not item.get("id") or not item.get("name"):
                continue
            size_bytes = int(item.get("size_bytes") or 0)
            backups.append({
                "id": item["id"],
                "name": item["name"],
                "size_bytes": size_bytes,
                "size_formatted": item.get("size_formatted") or self._format_size(size_bytes),
                "created_at": item.get("created_at"),
                "view_url": "",
                "destination": "Downloaded to PC",
            })
        return backups

    def delete_local_backup(self, db: Session, backup_id: str) -> bool:
        setting = db.query(SystemSetting).filter(SystemSetting.key == BACKUP_LOCAL_HISTORY_KEY).first()
        if not setting or not isinstance(setting.value, list):
            return False
        remaining = [item for item in setting.value if not (isinstance(item, dict) and item.get("id") == backup_id)]
        if len(remaining) == len(setting.value):
            return False
        setting.value = remaining
        db.commit()
        return True

    def list_backup_history(self, db: Session, custom_folder_id: str | None = None) -> list[dict[str, Any]]:
        backups = self.list_local_backups(db)
        if organization_drive.backup_drive_available(db):
            backups.extend(self.list_gdrive_backups(db, custom_folder_id=custom_folder_id))
        backups.sort(key=lambda item: item.get("created_at") or "", reverse=True)
        return backups

    def list_gdrive_backups(self, db: Session, custom_folder_id: str | None = None) -> list[dict[str, Any]]:
        try:
            drive = self._drive_session(db)
            folder_id = organization_drive.ensure_backup_folder(db, drive, custom_folder_id)
            query = f"'{folder_id}' in parents and (name contains 'Business_ERP_Backup_' or name contains 'KKR_ERP_Backup_') and trashed = false"
            results = drive.service.files().list(
                q=query,
                orderBy="createdTime desc",
                spaces="drive",
                fields="files(id, name, size, createdTime, webViewLink)",
                supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            ).execute()
            
            backups = []
            for f in results.get("files", []):
                size_int = int(f.get("size", 0)) if f.get("size") else 0
                backups.append({
                    "id": f["id"],
                    "name": f["name"],
                    "size_bytes": size_int,
                    "size_formatted": f"{size_int / (1024 * 1024):.2f} MB" if size_int else "N/A",
                    "created_at": f.get("createdTime"),
                    "view_url": f.get("webViewLink"),
                    "destination": "Google Drive",
                })
            return backups
        except Exception as e:
            logger.error(f"Failed to list Google Drive backups: {e}")
            return []

    def download_gdrive_backup(self, db: Session, file_id: str) -> tuple[str, bytes]:
        drive = self._drive_session(db)
        cfg = self.get_config(db)
        folder_id = organization_drive.ensure_backup_folder(db, drive, cfg.get("gdrive_folder_id"))
        if not organization_drive.file_is_in_folder(drive.service, file_id, folder_id):
            raise RuntimeError("That backup is not in the organization Drive folder")
        file_meta = drive.service.files().get(fileId=file_id, fields="name", supportsAllDrives=True).execute()
        filename = file_meta.get("name", f"backup_{file_id}.zip")
        content = drive.service.files().get_media(fileId=file_id, supportsAllDrives=True).execute()
        return filename, content

    def delete_gdrive_backup(self, db: Session, file_id: str) -> bool:
        try:
            drive = self._drive_session(db)
            cfg = self.get_config(db)
            folder_id = organization_drive.ensure_backup_folder(db, drive, cfg.get("gdrive_folder_id"))
            if not organization_drive.file_is_in_folder(drive.service, file_id, folder_id):
                return False
            drive.service.files().delete(fileId=file_id, supportsAllDrives=True).execute()
            return True
        except Exception as e:
            logger.error(f"Failed to delete backup file {file_id}: {e}")
            return False

    async def run_scheduler_tick(self, db_session_factory) -> None:
        try:
            with db_session_factory() as db:
                cfg = self.get_config(db)
                if not cfg.get("enabled", False):
                    return
                
                if not organization_drive.backup_drive_available(db) and cfg.get("destination") == "gdrive":
                    return

                last_status = self.get_last_status(db)
                now = datetime.now(timezone.utc)
                target_time_str = cfg.get("time", "02:00")
                try:
                    target_h, target_m = map(int, target_time_str.split(":"))
                except Exception:
                    target_h, target_m = 2, 0

                last_failed_at = (last_status or {}).get("last_failed_at")
                if last_failed_at and (now - datetime.fromisoformat(last_failed_at)).total_seconds() < 3600:
                    return  # Retry a failed backup hourly, not every minute.

                # Check if last run was done in current cycle
                frequency = cfg.get("frequency", "daily")
                should_run = False
                
                if not last_status or not last_status.get("last_backup_time"):
                    should_run = True
                else:
                    try:
                        last_run_dt = datetime.fromisoformat(last_status["last_backup_time"])
                        elapsed_seconds = (now - last_run_dt).total_seconds()

                        if frequency == "daily" and elapsed_seconds > 82800:  # ~23 hours
                            # Run if current hour >= target hour
                            if now.hour >= target_h:
                                should_run = True
                        elif frequency == "weekly" and elapsed_seconds > (6 * 86400):  # 6 days
                            should_run = True
                        elif frequency == "monthly" and elapsed_seconds > (27 * 86400):  # 27 days
                            should_run = True
                    except Exception:
                        should_run = True

                if should_run:
                    import asyncio
                    logger.info("Executing automated scheduled backup...")
                    await asyncio.to_thread(self._run_scheduled_backup_sync, db_session_factory)
        except Exception as e:
            logger.error(f"Error in backup scheduler tick: {e}")

    def _run_scheduled_backup_sync(self, db_session_factory) -> None:
        with db_session_factory() as db:
            try:
                self.backup_to_gdrive(db, creator_name="Automated Scheduler")
            except Exception:
                logger.exception("Scheduled backup failed")
                db.rollback()
                # Keep the details of the last good backup, and show that the newest attempt failed.
                self._set_last_status(
                    db,
                    {
                        **(self.get_last_status(db) or {}),
                        "status": "failed",
                        "last_failed_at": datetime.now(timezone.utc).isoformat(),
                    },
                )


def upload_backup_file(service: Any, folder_id: str, filename: str, zip_bytes: bytes) -> dict[str, Any]:
    """Upload a backup archive. Resumable transfer is required once the ZIP is larger than 5 MB."""
    file_metadata = {
        "name": filename,
        "parents": [folder_id],
        "description": f"Business ERP Full System Backup ({len(zip_bytes)/(1024*1024):.2f} MB)",
    }
    media = MediaIoBaseUpload(
        BytesIO(zip_bytes),
        mimetype="application/zip",
        chunksize=DRIVE_UPLOAD_CHUNK_BYTES,
        resumable=True,
    )
    return service.files().create(
        body=file_metadata,
        media_body=media,
        fields="id, name, size, createdTime, webViewLink",
        supportsAllDrives=True,
    ).execute()


backup_service = BackupService()


async def backup_scheduler_worker(db_session_factory):
    import asyncio
    logger.info("Backup scheduler background worker started.")
    while True:
        try:
            await asyncio.sleep(60)
            await backup_service.run_scheduler_tick(db_session_factory)
        except asyncio.CancelledError:
            break
        except Exception as e:
            logger.error(f"Backup scheduler worker encountered an error: {e}")
            await asyncio.sleep(60)

