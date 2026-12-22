from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from src.config import config
from src.core.exceptions.exceptions import AuthException
from src.core.permissions import DEFAULT_ROLE_PERMISSIONS, is_admin_role
from src.core.services.auth_service import AuthService
from src.core.services.notes_service import NotesService
from src.data.clients.session import get_db
from src.data.models.postgres.enums import UserRole
from src.data.models.postgres.system_setting import SystemSetting
from src.data.models.postgres.user import User
from src.utils.auth_utils import get_subject_from_token, token_matches_password

oauth2_scheme = OAuth2PasswordBearer(tokenUrl=f"{config.API_V1_STR}/auth/login")


def get_current_user(db: Session = Depends(get_db), token: str = Depends(oauth2_scheme)) -> User:
    try:
        user_id = get_subject_from_token(token)
    except AuthException:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )
    user = db.get(User, user_id)
    if (
        not user
        or not user.is_active
        or user.role is None
        or not token_matches_password(token, user.password_hash)
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def require_roles(*roles: UserRole | str):
    allowed = {getattr(r, "value", r) for r in roles}

    def role_dependency(current_user: User = Depends(get_current_user)) -> User:
        user_role = getattr(current_user.role, "value", current_user.role)
        if user_role not in allowed:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not enough permissions")
        return current_user

    return role_dependency


def get_role_permissions_map(db: Session) -> dict[str, list[str]]:
    setting = db.query(SystemSetting).filter(SystemSetting.key == "role_permissions").first()
    if setting and isinstance(setting.value, dict):
        return {str(k): list(v or []) for k, v in setting.value.items()}
    return {}


def user_has_permission(
    db: Session,
    user: User,
    permission_key: str,
    *,
    role_permissions_map: dict[str, list[str]] | None = None,
) -> bool:
    if is_admin_role(user.role):
        return True
    role_name = str(getattr(user.role, "value", user.role) or "").strip()
    if not role_name:
        return False

    perms_map = role_permissions_map if role_permissions_map is not None else get_role_permissions_map(db)
    if role_name in perms_map:
        return permission_key in (perms_map.get(role_name) or [])

    defaults = DEFAULT_ROLE_PERMISSIONS.get(role_name, [])
    return permission_key in defaults


def user_has_any_permission(db: Session, user: User, permission_keys: tuple[str, ...]) -> bool:
    if is_admin_role(user.role):
        return True
    perms_map = get_role_permissions_map(db)
    return any(
        user_has_permission(db, user, key, role_permissions_map=perms_map)
        for key in permission_keys
    )


def require_permission(permission_key: str):
    def permission_dependency(
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
    ) -> User:
        if not user_has_permission(db, current_user, permission_key):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Permission '{permission_key}' is required for this action",
            )
        return current_user

    return permission_dependency


def require_any_permission(*permission_keys: str):
    def permission_dependency(
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
    ) -> User:
        if not user_has_any_permission(db, current_user, permission_keys):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to access this resource",
            )
        return current_user

    return permission_dependency


def get_auth_service(db: Session = Depends(get_db)) -> AuthService:
    return AuthService(db)


def get_notes_service(db: Session = Depends(get_db)) -> NotesService:
    return NotesService(db)
