from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse

from src.core.services import organization_drive
from src.core.services.organization_drive import can_manage_organization_drive
from src.data.models.postgres.enums import UserRole


def test_owner_and_administrator_can_connect_organization_drive():
    assert can_manage_organization_drive(SimpleNamespace(role=UserRole.OWNER))
    assert can_manage_organization_drive(SimpleNamespace(role="owner"))
    assert can_manage_organization_drive(SimpleNamespace(role=UserRole.ADMINISTRATOR))
    assert can_manage_organization_drive(SimpleNamespace(role="administrator"))
    assert not can_manage_organization_drive(SimpleNamespace(role=UserRole.ACCOUNTANT))
    assert not can_manage_organization_drive(SimpleNamespace(role="accountant"))
    assert not can_manage_organization_drive(SimpleNamespace(role=None))


def test_drive_connect_asks_google_to_choose_the_account(monkeypatch):
    monkeypatch.setattr(organization_drive, "oauth_settings", lambda: ("client-id", "client-secret"))
    monkeypatch.setattr(
        organization_drive,
        "redirect_uri",
        lambda request_host=None: "http://127.0.0.1:8000/api/v1/backups/google/callback",
    )
    url = organization_drive.authorization_url(SimpleNamespace(id=1, role="owner"))
    query = parse_qs(urlparse(url).query)
    assert query["prompt"] == ["select_account consent"]
    assert query["access_type"] == ["offline"]


def test_desktop_drive_connect_returns_to_this_computer(monkeypatch):
    monkeypatch.setattr(organization_drive, "oauth_settings", lambda: ("client-id", "client-secret"))
    monkeypatch.setattr(
        organization_drive.config,
        "GOOGLE_OAUTH_REDIRECT_URI",
        "https://travitbillsbackend.onrender.com/api/v1/backups/google/callback",
    )
    url = organization_drive.authorization_url(SimpleNamespace(id=1, role="owner"), "127.0.0.1")
    query = parse_qs(urlparse(url).query)
    assert query["redirect_uri"] == ["http://127.0.0.1:8000/api/v1/backups/google/callback"]

    hosted = organization_drive.authorization_url(
        SimpleNamespace(id=1, role="owner"),
        "travitbillsbackend.onrender.com",
    )
    hosted_query = parse_qs(urlparse(hosted).query)
    assert hosted_query["redirect_uri"] == [
        "https://travitbillsbackend.onrender.com/api/v1/backups/google/callback"
    ]
