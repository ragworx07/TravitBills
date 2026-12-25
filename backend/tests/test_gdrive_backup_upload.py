from types import SimpleNamespace

from googleapiclient.errors import HttpError

from src.core.services.backup_service import DRIVE_UPLOAD_CHUNK_BYTES, upload_backup_file
from src.core.services.organization_drive import (
    DriveSession,
    describe_backup_failure,
    ensure_backup_folder,
    folder_is_usable,
)


class _FakeResponse:
    def __init__(self, status: int):
        self.status = status
        self.reason = "error"


def _http_error(status: int, message: str) -> HttpError:
    content = f'{{"error": {{"message": "{message}"}}}}'.encode("utf-8")
    return HttpError(_FakeResponse(status), content)


class _FakeExecute:
    def __init__(self, result=None, error=None):
        self._result = result
        self._error = error

    def execute(self):
        if self._error:
            raise self._error
        return self._result


class _FakeFiles:
    def __init__(self):
        self.created = []
        self.listed = []
        self.folders = {}

    def get(self, fileId, fields, supportsAllDrives=False):
        folder = self.folders.get(fileId)
        if folder is None:
            return _FakeExecute(error=_http_error(404, f"File not found: {fileId}"))
        return _FakeExecute(folder)

    def list(self, q, fields, spaces=None, supportsAllDrives=False, includeItemsFromAllDrives=False):
        self.listed.append(q)
        matches = [
            {"id": folder_id, "name": meta["name"]}
            for folder_id, meta in self.folders.items()
            if meta.get("mimeType") == "application/vnd.google-apps.folder" and not meta.get("trashed")
        ]
        return _FakeExecute({"files": matches})

    def create(self, body, fields, supportsAllDrives=False, media_body=None):
        folder_id = f"folder-{len(self.created) + 1}"
        self.created.append(body)
        self.folders[folder_id] = {
            "id": folder_id,
            "name": body.get("name"),
            "mimeType": body.get("mimeType") or "application/zip",
            "trashed": False,
        }
        return _FakeExecute({"id": folder_id, "name": body.get("name")})


class _FakeDrive:
    def __init__(self):
        self._files = _FakeFiles()

    def files(self):
        return self._files


class _FakeQuery:
    def __init__(self, row):
        self._row = row

    def order_by(self, *_args):
        return self

    def first(self):
        return self._row


class _FakeDb:
    def __init__(self, row):
        self._row = row
        self.commits = 0

    def query(self, _model):
        return _FakeQuery(self._row)

    def commit(self):
        self.commits += 1


def test_backup_upload_uses_resumable_transfer(monkeypatch):
    captured = {}

    class FakeMedia:
        def __init__(self, fd, mimetype, chunksize=None, resumable=False):
            captured["mimetype"] = mimetype
            captured["chunksize"] = chunksize
            captured["resumable"] = resumable
            captured["size"] = len(fd.getvalue())

    monkeypatch.setattr("src.core.services.backup_service.MediaIoBaseUpload", FakeMedia)
    drive = _FakeDrive()
    result = upload_backup_file(drive, "folder-1", "Business_ERP_Backup_test.zip", b"zip-bytes")

    assert captured["resumable"] is True
    assert captured["chunksize"] == DRIVE_UPLOAD_CHUNK_BYTES
    assert captured["mimetype"] == "application/zip"
    assert captured["size"] == 9
    assert result["name"] == "Business_ERP_Backup_test.zip"
    assert drive.files().created[0]["parents"] == ["folder-1"]


def test_missing_saved_folder_is_recreated():
    row = SimpleNamespace(backup_folder_id="missing-folder")
    db = _FakeDb(row)
    drive = _FakeDrive()
    session = DriveSession(service=drive, mode="organization")

    folder_id = ensure_backup_folder(db, session)

    assert folder_id == "folder-1"
    assert row.backup_folder_id == "folder-1"
    assert db.commits == 1
    assert drive.files().created[0]["name"] == "Business ERP Backups"


def test_unusable_custom_folder_is_rejected():
    drive = _FakeDrive()
    session = DriveSession(service=drive, mode="organization")
    db = _FakeDb(SimpleNamespace(backup_folder_id=None))

    try:
        ensure_backup_folder(db, session, "pasted-user-folder")
        raise AssertionError("expected custom folder rejection")
    except RuntimeError as exc:
        assert "Leave the folder ID blank" in str(exc)


def test_folder_is_usable_treats_missing_folder_as_gone():
    drive = _FakeDrive()
    assert folder_is_usable(drive, "missing") is False
    drive.files().folders["ok"] = {
        "id": "ok",
        "name": "Business ERP Backups",
        "mimeType": "application/vnd.google-apps.folder",
        "trashed": False,
    }
    assert folder_is_usable(drive, "ok") is True


def test_backup_failure_messages_are_actionable():
    assert "Disconnect and connect Google Drive again" in describe_backup_failure(
        RuntimeError("Google Drive authorization expired or was revoked. Disconnect and connect Google Drive again.")
    )
    assert describe_backup_failure(_http_error(404, "File not found: abc")) == (
        "Google Drive could not find the backup folder. Leave the folder ID blank and try again."
    )
    assert describe_backup_failure(_http_error(403, "The user's Drive storage quota has been exceeded.")) == (
        "Google Drive does not have enough free space for this backup."
    )
    assert "payload too large" in describe_backup_failure(_http_error(400, "payload too large")).lower()
