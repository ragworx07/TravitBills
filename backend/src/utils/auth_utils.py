import hashlib
import hmac
from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
from jose import JWTError, jwt

from src.config import config
from src.core.exceptions.exceptions import AuthException, auth


# bcrypt only reads the first 72 bytes and recent versions raise on longer input.
MAX_PASSWORD_BYTES = 72


def verify_password(plain_password: str, hashed_password: str) -> bool:
    if len(plain_password.encode("utf-8")) > MAX_PASSWORD_BYTES:
        return False
    return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))


def get_password_hash(password: str) -> str:
    hashed = bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt())
    return hashed.decode("utf-8")


def password_fingerprint(password_hash: str) -> str:
    """Short keyed digest of the stored hash; it changes whenever the password changes."""
    digest = hmac.new(config.SECRET_KEY.encode("utf-8"), password_hash.encode("utf-8"), hashlib.sha256)
    return digest.hexdigest()[:32]


def create_user_token(user_id: int, password_hash: str) -> str:
    return create_access_token(user_id, extra_claims={"pwf": password_fingerprint(password_hash)})


def token_matches_password(token: str, password_hash: str) -> bool:
    """False for tokens issued before the user's current password was set."""
    claim = _decode(token).get("pwf")
    return isinstance(claim, str) and hmac.compare_digest(claim, password_fingerprint(password_hash))


def create_access_token(
    subject: str | Any,
    expires_delta: timedelta | None = None,
    extra_claims: dict[str, Any] | None = None,
) -> str:
    expire = datetime.now(timezone.utc) + (
        expires_delta or timedelta(minutes=config.ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    to_encode = {**(extra_claims or {}), "exp": expire, "sub": str(subject)}
    return jwt.encode(to_encode, config.SECRET_KEY, algorithm=config.ALGORITHM)


def _decode(token: str) -> dict[str, Any]:
    try:
        return jwt.decode(token, config.SECRET_KEY, algorithms=[config.ALGORITHM])
    except JWTError as exc:
        raise auth.invalid_token() from exc


def get_subject_from_token(token: str) -> int:
    try:
        return int(_decode(token).get("sub"))
    except (TypeError, ValueError) as exc:
        raise auth.invalid_token() from exc


def is_valid_token(token: str) -> bool:
    try:
        get_subject_from_token(token)
        return True
    except AuthException:
        return False
