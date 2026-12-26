from __future__ import annotations

import json
import logging
from urllib.parse import quote
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import HTMLResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from src.api.rest.dependencies import get_current_user, get_db, require_permission
from src.config import config
from src.core.services.audit_service import log_action
from src.core.permissions import is_admin_role
from src.core.services.backup_service import backup_service
from src.core.services import organization_drive, sample_reset
from src.data.models.postgres.user import User

logger = logging.getLogger(__name__)

router = APIRouter()


class BackupOptionsPayload(BaseModel):
    include_database: bool = True
    include_financials: bool = True
    include_manifest: bool = True
    custom_folder_id: str | None = None


class BackupConfigPayload(BaseModel):
    enabled: bool | None = None
    frequency: str | None = None
    time: str | None = None
    retention: int | None = None
    destination: str | None = None
    gdrive_folder_id: str | None = None
    include_database: bool | None = None
    include_financials: bool | None = None
    include_manifest: bool | None = None


@router.get("/config")
def get_backup_config(
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("backup_manage")),
):
    current_cfg = backup_service.get_config(db)
    last_status = backup_service.get_last_status(db)
    drive_status = organization_drive.public_status(db)

    return {
        "config": current_cfg,
        "last_status": last_status,
        "is_gdrive_connected": organization_drive.backup_drive_available(db),
        "google_email": drive_status["google_email"],
        "can_connect_drive": organization_drive.can_manage_organization_drive(user),
        "oauth_configured": organization_drive.oauth_configured(),
        "default_gdrive_root_id": config.GDRIVE_ROOT_FOLDER_ID,
    }


def _require_drive_manager(user: User) -> None:
    if not organization_drive.can_manage_organization_drive(user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the owner or an administrator can connect Google Drive.",
        )


@router.post("/google/connect")
def connect_google_drive(
    request: Request,
    user: User = Depends(require_permission("backup_manage")),
):
    _require_drive_manager(user)
    try:
        url = organization_drive.authorization_url(user, request.url.hostname)
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return {"url": url}


@router.get("/google/callback", response_class=HTMLResponse)
def google_drive_callback(
    request: Request,
    code: str = "",
    state: str = "",
    error: str = "",
    db: Session = Depends(get_db),
):
    if error or not code or not state:
        message = "Google Drive was not connected."
        ok = False
    else:
        try:
            email = organization_drive.save_callback(db, code, state, request.url.hostname)
            message = (
                f"Google Drive is connected{f' as {email}' if email else ''}. "
                "You can close this window and return to Business ERP."
            )
            ok = True
        except Exception as exc:
            logger.exception("Google Drive connection failed")
            message = str(exc) or "Google Drive was not connected."
            ok = False
    safe_message = (
        message.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    )
    notice = json.dumps({"type": "business-erp-gdrive", "ok": ok, "message": message}).replace("<", "\\u003c")
    close_window = "window.close();" if ok else ""
    return HTMLResponse(
        f"""<!doctype html>
<html><body style="font-family: sans-serif; padding: 32px;">
<p>{safe_message}</p>
<script>
if (window.opener) {{
  window.opener.postMessage({notice}, "*");
}}
{close_window}
</script>
</body></html>"""
    )


@router.delete("/google")
def disconnect_google_drive(
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("backup_manage")),
):
    _require_drive_manager(user)
    organization_drive.disconnect(db)
    log_action(db, user, "update", "backup_config", 0, details="Disconnected organization Google Drive")
    return {"message": "Google Drive disconnected"}


@router.put("/config")
def update_backup_config(
    payload: BackupConfigPayload,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("backup_manage")),
):
    updated = backup_service.update_config(db, payload.model_dump(exclude_unset=True))
    log_action(db, user, "update", "backup_config", 0, details="Updated automated backup settings")
    return {
        "config": updated,
        "message": "Backup configuration updated successfully",
    }


@router.post("/export-local")
def export_local_backup(
    payload: BackupOptionsPayload,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("backup_manage")),
):
    try:
        filename, zip_bytes = backup_service.create_backup_archive(
            db,
            include_database=payload.include_database,
            include_financials=payload.include_financials,
            include_manifest=payload.include_manifest,
            creator_name=user.name or user.email,
        )
        backup_service.record_local_backup(db, filename, len(zip_bytes))
        log_action(db, user, "export", "backup_local", 0, details=f"Downloaded local backup archive: {filename}")
        
        quoted_name = quote(filename)
        return Response(
            content=zip_bytes,
            media_type="application/zip",
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{quoted_name}",
                "X-Backup-Filename": filename,
                "X-Backup-Size": str(len(zip_bytes)),
            },
        )
    except Exception as exc:
        logger.exception("Backup failed")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to create backup archive.") from exc


@router.post("/export-gdrive")
def export_gdrive_backup(
    payload: BackupOptionsPayload,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("backup_manage")),
):
    if not organization_drive.backup_drive_available(db):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Google Drive is not connected. The owner can connect it from Data Backup.")
    
    try:
        options = {
            "include_database": payload.include_database,
            "include_financials": payload.include_financials,
            "include_manifest": payload.include_manifest,
        }
        res = backup_service.backup_to_gdrive(
            db,
            custom_folder_id=payload.custom_folder_id,
            options=options,
            creator_name=user.name or user.email,
        )
        log_action(db, user, "export", "backup_gdrive", 0, details=f"Uploaded backup to Google Drive: {res.get('filename')}")
        return res
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Backup failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=organization_drive.describe_backup_failure(exc),
        ) from exc


@router.get("/history")
def get_backup_history(
    custom_folder_id: str | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("backup_manage")),
):
    backups = backup_service.list_backup_history(db, custom_folder_id=custom_folder_id)
    return {"backups": backups}


@router.delete("/history/{file_id}")
def delete_backup(
    file_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("backup_manage")),
):
    if file_id.startswith("local-"):
        success = backup_service.delete_local_backup(db, file_id)
        if not success:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That PC backup is no longer in the archive list.")
        log_action(db, user, "delete", "backup_local", 0, details=f"Removed local backup {file_id} from the archive list")
        return {"message": "Backup removed from the archive list"}

    if not organization_drive.backup_drive_available(db):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Google Drive is not connected.")
    
    success = backup_service.delete_gdrive_backup(db, file_id)
    if not success:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to delete backup from Google Drive.")
    
    log_action(db, user, "delete", "backup_gdrive", 0, details=f"Deleted backup {file_id} from Google Drive")
    return {"message": "Backup deleted successfully"}


@router.get("/download/{file_id}")
def download_backup_file(
    file_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("backup_manage")),
):
    if not organization_drive.backup_drive_available(db):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Google Drive is not connected.")
    
    try:
        filename, content = backup_service.download_gdrive_backup(db, file_id)
        quoted_name = quote(filename)
        return Response(
            content=content,
            media_type="application/zip",
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{quoted_name}",
            },
        )
    except Exception:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to download backup file.")


# Temporary: see sample_reset.py.
class SampleResetPayload(BaseModel):
    confirm: str


def _require_reset_login(user: User = Depends(get_current_user)) -> User:
    if not is_admin_role(user.role) or not sample_reset.is_kept_login(user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This login cannot reset the app.")
    return user


@router.get("/sample-reset")
def preview_sample_reset(db: Session = Depends(get_db), user: User = Depends(_require_reset_login)):
    return sample_reset.preview(db, user)


@router.post("/sample-reset")
def run_sample_reset(
    payload: SampleResetPayload,
    db: Session = Depends(get_db),
    user: User = Depends(_require_reset_login),
):
    if payload.confirm != sample_reset.CONFIRMATION:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Type RESET to confirm.")
    result = sample_reset.run(db, user.id)
    log_action(db, user, "delete", "all_data", 0, details="Cleared all data and loaded the sample fruit shop")
    return result
