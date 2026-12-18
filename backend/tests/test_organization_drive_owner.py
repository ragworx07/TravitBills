from types import SimpleNamespace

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
