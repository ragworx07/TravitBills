from types import SimpleNamespace

from src.core.services.organization_drive import is_owner
from src.data.models.postgres.enums import UserRole


def test_only_the_owner_can_connect_organization_drive():
    assert is_owner(SimpleNamespace(role=UserRole.OWNER))
    assert is_owner(SimpleNamespace(role="owner"))
    assert not is_owner(SimpleNamespace(role=UserRole.ADMINISTRATOR))
    assert not is_owner(SimpleNamespace(role="accountant"))
    assert not is_owner(SimpleNamespace(role=None))
