"""One Google Drive account for the organization, connected by the owner or an administrator."""

from __future__ import annotations

import base64
import hashlib
import json
import os
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import Flow
from googleapiclient.discovery import build
from jose import JWTError, jwt
from sqlalchemy.orm import Session

from src.config import config
from src.core.permissions import is_admin_role
from src.data.models.postgres.organization_google_drive import OrganizationGoogleDrive
from src.data.models.postgres.user import User

os.environ.setdefault("OAUTHLIB_RELAX_TOKEN_SCOPE", "1")

DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive.file"]
STATE_PURPOSE = "google_drive_connect"
BACKUP_FOLDER_NAME = "Business ERP Backups"


def can_manage_organization_drive(user: User) -> bool:
    return is_admin_role(getattr(user, "role", None))


def oauth_settings() -> tuple[str, str]:
    client_id = (getattr(config, "GOOGLE_OAUTH_CLIENT_ID", "") or "").strip()
    client_secret = (getattr(config, "GOOGLE_OAUTH_CLIENT_SECRET", "") or "").strip()
    if client_id and client_secret:
        return client_id, client_secret

    path = Path(getattr(config, "GDRIVE_CREDENTIALS_PATH", "") or "")
    if path.is_file():
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            payload = {}
        block = payload.get("web") or payload.get("installed") or {}
        file_id = str(block.get("client_id") or "").strip()
        file_secret = str(block.get("client_secret") or "").strip()
        if file_id and file_secret:
            return file_id, file_secret
    return "", ""


def oauth_configured() -> bool:
    client_id, client_secret = oauth_settings()
    return bool(client_id and client_secret)


def redirect_uri() -> str:
    configured = (getattr(config, "GOOGLE_OAUTH_REDIRECT_URI", "") or "").strip()
    if configured:
        return configured
    return "http://127.0.0.1:8000/api/v1/backups/google/callback"


def _fernet():
    from cryptography.fernet import Fernet

    digest = hashlib.sha256(config.SECRET_KEY.encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def _encrypt(value: str) -> str:
    return _fernet().encrypt(value.encode("utf-8")).decode("utf-8")


def _decrypt(value: str) -> str:
    return _fernet().decrypt(value.encode("utf-8")).decode("utf-8")


def connection_row(db: Session) -> OrganizationGoogleDrive | None:
    return db.query(OrganizationGoogleDrive).order_by(OrganizationGoogleDrive.id.asc()).first()


def public_status(db: Session) -> dict[str, Any]:
    row = connection_row(db)
    return {
        "connected": row is not None,
        "google_email": row.google_email if row else "",
    }


def authorization_url(user: User) -> str:
    client_id, client_secret = oauth_settings()
    if not client_id or not client_secret:
        raise RuntimeError(
            "Google sign-in is not configured. Add GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET to the server .env."
        )
    expire = datetime.now(timezone.utc) + timedelta(minutes=10)
    state = jwt.encode(
        {"sub": str(user.id), "purpose": STATE_PURPOSE, "exp": expire},
        config.SECRET_KEY,
        algorithm=config.ALGORITHM,
    )
    flow = _flow(client_id, client_secret)
    url, _ = flow.authorization_url(
        access_type="offline",
        prompt="consent",
        state=state,
    )
    return url


def _flow(client_id: str, client_secret: str) -> Flow:
    redirect = redirect_uri()
    return Flow.from_client_config(
        {
            "web": {
                "client_id": client_id,
                "client_secret": client_secret,
                "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                "token_uri": "https://oauth2.googleapis.com/token",
                "redirect_uris": [redirect],
            }
        },
        scopes=DRIVE_SCOPES,
        redirect_uri=redirect,
        autogenerate_code_verifier=False,
    )


def save_callback(db: Session, code: str, state: str) -> str:
    try:
        payload = jwt.decode(state, config.SECRET_KEY, algorithms=[config.ALGORITHM])
    except JWTError as exc:
        raise RuntimeError("This Google connection link has expired. Go back and try again.") from exc
    if payload.get("purpose") != STATE_PURPOSE:
        raise RuntimeError("This Google connection link is not valid.")
    try:
        user_id = int(payload.get("sub"))
    except (TypeError, ValueError) as exc:
        raise RuntimeError("This Google connection link is not valid.") from exc

    user = db.query(User).filter(User.id == user_id).first()
    if user is None or not can_manage_organization_drive(user):
        raise RuntimeError("Only the owner or an administrator can connect Google Drive for the organization.")

    client_id, client_secret = oauth_settings()
    flow = _flow(client_id, client_secret)
    flow.fetch_token(code=code)
    credentials = flow.credentials
    if not credentials.refresh_token:
        raise RuntimeError("Google did not return a refresh token. Disconnect the app in your Google account and connect again.")

    email = _google_email(credentials)
    row = connection_row(db)
    if row is None:
        row = OrganizationGoogleDrive(
            google_email=email,
            refresh_token_encrypted=_encrypt(credentials.refresh_token),
            connected_by_user_id=user.id,
            connected_at=datetime.now(timezone.utc),
        )
        db.add(row)
    else:
        row.google_email = email
        row.refresh_token_encrypted = _encrypt(credentials.refresh_token)
        row.backup_folder_id = None
        row.connected_by_user_id = user.id
        row.connected_at = datetime.now(timezone.utc)
    db.commit()
    return email


def disconnect(db: Session) -> None:
    row = connection_row(db)
    if row is not None:
        db.delete(row)
        db.commit()


def _google_email(credentials: Credentials) -> str:
    try:
        about = build("drive", "v3", credentials=credentials, cache_discovery=False).about().get(fields="user").execute()
        return str((about.get("user") or {}).get("emailAddress") or "")
    except Exception:
        return ""


@dataclass
class DriveSession:
    service: Any
    mode: str


def open_backup_drive(db: Session) -> DriveSession | None:
    row = connection_row(db)
    if row is not None:
        client_id, client_secret = oauth_settings()
        if not client_id or not client_secret:
            return None
        credentials = Credentials(
            token=None,
            refresh_token=_decrypt(row.refresh_token_encrypted),
            token_uri="https://oauth2.googleapis.com/token",
            client_id=client_id,
            client_secret=client_secret,
            scopes=DRIVE_SCOPES,
        )
        service = build("drive", "v3", credentials=credentials, cache_discovery=False)
        return DriveSession(service=service, mode="organization")

    from src.core.services.storage_service import storage_service

    if storage_service.has_gdrive_storage:
        return DriveSession(service=storage_service.gdrive_service, mode="legacy")
    return None


def backup_drive_available(db: Session) -> bool:
    if connection_row(db) is not None and oauth_configured():
        return True
    from src.core.services.storage_service import storage_service

    return storage_service.has_gdrive_storage


def ensure_backup_folder(db: Session, session: DriveSession, custom_folder_id: str | None = None) -> str:
    if custom_folder_id and custom_folder_id.strip():
        return custom_folder_id.strip()

    if session.mode == "organization":
        row = connection_row(db)
        if row and row.backup_folder_id:
            return row.backup_folder_id
        folder_id = _get_or_create_folder(session.service, BACKUP_FOLDER_NAME, "root")
        if row is not None:
            row.backup_folder_id = folder_id
            db.commit()
        return folder_id

    from src.config import config as app_config
    from src.core.services.storage_service import storage_service

    return storage_service._get_or_create_gdrive_folder("Backups", app_config.GDRIVE_ROOT_FOLDER_ID)


def _get_or_create_folder(service: Any, folder_name: str, parent_id: str) -> str:
    escaped = folder_name.replace("'", "\\'")
    query = (
        f"'{parent_id}' in parents and name = '{escaped}' "
        "and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
    )
    found = service.files().list(q=query, spaces="drive", fields="files(id, name)").execute()
    files = found.get("files") or []
    if files:
        return files[0]["id"]
    created = service.files().create(
        body={
            "name": folder_name,
            "mimeType": "application/vnd.google-apps.folder",
            "parents": [parent_id],
        },
        fields="id",
    ).execute()
    return created["id"]


def file_is_in_folder(service: Any, file_id: str, folder_id: str) -> bool:
    meta = service.files().get(fileId=file_id, fields="id, parents").execute()
    parents = meta.get("parents") or []
    return folder_id in parents
