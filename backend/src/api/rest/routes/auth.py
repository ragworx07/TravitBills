from urllib.parse import quote

from fastapi import APIRouter, Cookie, Depends, HTTPException, Query, Request, status
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session

from src.api.rest.dependencies import (
    get_auth_service,
    get_current_user,
    get_db,
    get_role_permissions_map,
    require_permission,
)
from src.core.permissions import RESERVED_ROLE_NAMES, is_admin_role, role_permission_keys
from src.data.models.postgres.enums import UserRole
from src.data.models.postgres.system_setting import SystemSetting
from src.data.models.postgres.user import User
from src.core.services.audit_service import log_action, role_label
from src.core.services.auth_service import AuthService
from src.core.services import google_signin
from src.core.services.login_guard import client_address, login_guard
from src.config import config
from src.core.exceptions.exceptions import AuthException
from src.schemas.auth import GoogleLoginRequest, LoginRequest, Token
from src.schemas.user import (
    OwnerBootstrapRequest,
    PasswordResetRequest,
    PublicSignupRequest,
    RoleAssignmentRequest,
    UserCreate,
    UserResponse,
)
router = APIRouter()


def _user_role_text(user: User) -> str:
    if user.role is None:
        return "unassigned"
    value = user.role.value if hasattr(user.role, "value") else str(user.role)
    return role_label(value)


@router.post("/login", response_model=Token)
def login(
    payload: LoginRequest,
    request: Request,
    service: AuthService = Depends(get_auth_service),
):
    email = payload.email or ""
    client = client_address(request)
    login_guard.check(email, client)
    try:
        token = service.login_user(payload)
    except AuthException as exc:
        if exc.status_code == status.HTTP_401_UNAUTHORIZED:
            login_guard.record_failure(email, client)
        raise
    login_guard.record_success(email, client)
    return token


@router.get("/google/config")
def google_login_config():
    return {"client_id": (config.GOOGLE_OAUTH_CLIENT_ID or "").strip()}


@router.post("/google", response_model=Token)
def google_login(
    payload: GoogleLoginRequest,
    service: AuthService = Depends(get_auth_service),
):
    return service.login_with_google(payload.credential)


@router.get("/google/start")
def google_signin_start(origin: str = ""):
    try:
        url, nonce = google_signin.authorization_url(origin)
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    response = RedirectResponse(url)
    response.set_cookie(
        google_signin.NONCE_COOKIE,
        nonce,
        max_age=google_signin.STATE_TTL_SECONDS,
        path=f"{config.API_V1_STR}/auth/google",
        httponly=True,
        secure=google_signin.cookie_is_secure(),
        samesite="lax",
    )
    return response


@router.get("/google/callback")
def google_signin_callback(
    code: str = "",
    state: str = "",
    error: str = "",
    nonce: str = Cookie("", alias=google_signin.NONCE_COOKIE),
    service: AuthService = Depends(get_auth_service),
):
    origin = google_signin.origin_from_state(state)
    try:
        if error or not code or not state:
            raise RuntimeError("Google sign-in was cancelled.")
        origin, claims = google_signin.verified_claims(code, state, nonce)
        token = service.token_for_google_claims(claims)
        return RedirectResponse(f"{origin}/login#access_token={quote(token.access_token)}")
    except Exception as exc:
        detail = getattr(exc, "detail", None) or str(exc) or "Google sign-in failed."
        message = quote(str(detail)[:180])
        if origin:
            return RedirectResponse(f"{origin}/login#google_error={message}")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(detail)) from exc


@router.post("/bootstrap-owner", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
def create_owner(
    payload: OwnerBootstrapRequest,
    service: AuthService = Depends(get_auth_service),
):
    return service.bootstrap_owner(payload)


@router.post("/signup", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
def signup(
    payload: PublicSignupRequest,
    service: AuthService = Depends(get_auth_service),
):
    return service.signup_user(payload)


def _actor_role_str(user: User) -> str:
    return str(getattr(user.role, "value", user.role) or "").strip().lower()


def _validate_target_user_modifiable(actor: User, target: User | None) -> None:
    if not target:
        return
    target_role = _actor_role_str(target)
    actor_role = _actor_role_str(actor)
    if target_role == UserRole.OWNER.value and actor.id != target.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the Owner can modify the Owner account.",
        )
    if target_role == UserRole.ADMINISTRATOR.value and actor_role != UserRole.OWNER.value and actor.id != target.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the Owner can modify Administrator accounts.",
        )


def _require_not_above_actor(db: Session, actor: User, role: object, message: str) -> None:
    """Stops staff handing out, or taking over, access they do not have themselves."""
    if is_admin_role(actor.role):
        return
    stored = get_role_permissions_map(db)
    if not role_permission_keys(role, stored) <= role_permission_keys(actor.role, stored):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=message)


def _validate_assignable_role(db: Session, actor: User, role_name: str) -> str:
    clean = (role_name or "").strip()
    if not clean:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Role is required.")
    # Compare without case: "Owner" would otherwise pass here and still count as an admin role.
    folded = clean.casefold()
    if folded in RESERVED_ROLE_NAMES:
        clean = folded
    if clean == UserRole.OWNER.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="The Owner role cannot be assigned through user management.",
        )
    if clean == UserRole.ADMINISTRATOR.value and _actor_role_str(actor) != UserRole.OWNER.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the Owner can assign the Administrator role.",
        )
    if not is_admin_role(clean):
        _require_not_above_actor(db, actor, clean, "You cannot assign a role with more access than your own.")
    valid_roles = {r.value for r in UserRole if r != UserRole.OWNER}
    custom_setting = db.query(SystemSetting).filter(SystemSetting.key == "custom_user_roles").first()
    if custom_setting and isinstance(custom_setting.value, list):
        for item in custom_setting.value:
            if isinstance(item, dict):
                key = str(item.get("role") or item.get("customId") or item.get("id") or "").strip()
                if key:
                    valid_roles.add(key)
    if clean not in valid_roles:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unknown role '{clean}'.")
    return clean


@router.post("/users", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: UserCreate,
    service: AuthService = Depends(get_auth_service),
    actor: User = Depends(require_permission("user_manage")),
    db: Session = Depends(get_db),
):
    payload.role = _validate_assignable_role(db, actor, payload.role)
    created = service.register_user(payload)
    log_action(
        db,
        actor,
        "create",
        "users",
        created.id,
        details=f"Created login {created.name} ({created.email}) as {_user_role_text(created)}",
    )
    return created


@router.get("/pending-users", response_model=list[UserResponse])
def list_pending_users(
    service: AuthService = Depends(get_auth_service),
    _: User = Depends(require_permission("user_manage")),
):
    return service.list_pending_users()


@router.get("/users", response_model=list[UserResponse])
def list_users(
    role: str | None = None,
    service: AuthService = Depends(get_auth_service),
    _: User = Depends(require_permission("user_manage")),
):
    return service.list_users(role)


@router.put("/users/{user_id}/role", response_model=UserResponse)
def assign_user_role(
    user_id: int,
    payload: RoleAssignmentRequest,
    service: AuthService = Depends(get_auth_service),
    actor: User = Depends(require_permission("role_manage")),
    db: Session = Depends(get_db),
):
    existing = service.repo.get_by_id(user_id)
    _validate_target_user_modifiable(actor, existing)
    if existing and _actor_role_str(existing) == UserRole.OWNER.value:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="The Owner role cannot be reassigned.")
    if actor.id == user_id and not is_admin_role(actor.role):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You cannot change your own role.")
    validated_role = _validate_assignable_role(db, actor, payload.role)
    previous_role = _user_role_text(existing) if existing else "unassigned"
    updated = service.assign_user_role(user_id, validated_role)
    log_action(
        db,
        actor,
        "update",
        "users",
        updated.id,
        details=f"Changed {updated.name} role from {previous_role} to {_user_role_text(updated)}",
    )
    return updated


@router.post("/users/{user_id}/reset-password", response_model=UserResponse)
def reset_user_password(
    user_id: int,
    payload: PasswordResetRequest,
    service: AuthService = Depends(get_auth_service),
    actor: User = Depends(require_permission("user_manage")),
    db: Session = Depends(get_db),
):
    target = service.repo.get_by_id(user_id)
    _validate_target_user_modifiable(actor, target)
    if target:
        _require_not_above_actor(
            db, actor, target.role, "You cannot reset the password of someone with more access than you."
        )
    updated = service.reset_password(user_id, payload)
    log_action(db, actor, "update", "users", updated.id, details=f"Reset password for {updated.name} ({updated.email})")
    return updated


@router.post("/users/{user_id}/revoke", response_model=UserResponse)
def revoke_user_access(
    user_id: int,
    service: AuthService = Depends(get_auth_service),
    owner: User = Depends(require_permission("user_manage")),
    db: Session = Depends(get_db),
):
    if owner.id == user_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You cannot revoke your own access")
    _validate_target_user_modifiable(owner, service.repo.get_by_id(user_id))
    updated = service.set_access(user_id, False)
    log_action(db, owner, "update", "users", updated.id, details=f"Revoked access for {updated.name} ({updated.email})")
    return updated


@router.post("/users/{user_id}/restore", response_model=UserResponse)
def restore_user_access(
    user_id: int,
    service: AuthService = Depends(get_auth_service),
    actor: User = Depends(require_permission("user_manage")),
    db: Session = Depends(get_db),
):
    _validate_target_user_modifiable(actor, service.repo.get_by_id(user_id))
    updated = service.set_access(user_id, True)
    log_action(db, actor, "update", "users", updated.id, details=f"Restored access for {updated.name} ({updated.email})")
    return updated


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(
    user_id: int,
    delete_logs: bool = Query(False),
    service: AuthService = Depends(get_auth_service),
    current_user: User = Depends(require_permission("user_manage")),
    db: Session = Depends(get_db),
):
    target = service.repo.get_by_id(user_id)
    _validate_target_user_modifiable(current_user, target)
    target_name = target.name if target else f"#{user_id}"
    target_email = target.email if target else ""
    service.delete_user(user_id, current_user.id, delete_logs=delete_logs)
    log_action(
        db,
        current_user,
        "delete",
        "users",
        user_id,
        details=f"Deleted login {target_name} ({target_email})" + (" and activity logs" if delete_logs else ""),
    )


@router.get("/me", response_model=UserResponse)
def me(current_user: User = Depends(get_current_user)):
    return current_user
