"""Google account sign-in that returns through the backend, not the website address."""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

from google.auth.transport import requests as google_requests
from google.oauth2 import id_token
from google_auth_oauthlib.flow import Flow
from jose import JWTError, jwt

from src.config import config

os.environ.setdefault("OAUTHLIB_RELAX_TOKEN_SCOPE", "1")

SIGNIN_SCOPES = [
    "openid",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
]
STATE_PURPOSE = "google_signin"
STATE_TTL_SECONDS = 10 * 60
NONCE_COOKIE = "google_signin_nonce"


def signin_redirect_uri() -> str:
    explicit = os.getenv("GOOGLE_SIGNIN_REDIRECT_URI", "").strip()
    if explicit:
        return explicit
    backup = (config.GOOGLE_OAUTH_REDIRECT_URI or "").strip()
    marker = "/backups/google/callback"
    if marker in backup:
        return backup.replace(marker, "/auth/google/callback")
    return "http://127.0.0.1:8000/api/v1/auth/google/callback"


def _is_loopback(url: str) -> bool:
    return urlparse(url).hostname in {"localhost", "127.0.0.1"}


def frontend_origin_allowed(origin: str) -> bool:
    """The sign-in token is sent to this address, so only exact, configured addresses qualify.

    CORS_ORIGIN_REGEX is deliberately ignored: anyone can register a look-alike name that
    matches a pattern. Any localhost port is accepted only when the API itself runs locally.
    """
    cleaned = (origin or "").strip().rstrip("/")
    parsed = urlparse(cleaned)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return False
    if parsed.path not in {"", "/"} or parsed.username or parsed.password or parsed.query or parsed.fragment:
        return False
    if cleaned in config.CORS_ORIGINS_LIST:
        return True
    return parsed.scheme == "http" and _is_loopback(cleaned) and _is_loopback(signin_redirect_uri())


def _nonce_digest(nonce: str) -> str:
    return hashlib.sha256(nonce.encode("utf-8")).hexdigest()


def cookie_is_secure() -> bool:
    return signin_redirect_uri().startswith("https://")


def _client() -> tuple[str, str]:
    return (config.GOOGLE_OAUTH_CLIENT_ID or "").strip(), (config.GOOGLE_OAUTH_CLIENT_SECRET or "").strip()


def _flow(client_id: str, client_secret: str) -> Flow:
    redirect = signin_redirect_uri()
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
        scopes=SIGNIN_SCOPES,
        redirect_uri=redirect,
        autogenerate_code_verifier=False,
    )


def authorization_url(origin: str) -> tuple[str, str]:
    """Google URL plus the nonce to keep in the browser that started the sign-in."""
    client_id, client_secret = _client()
    if not client_id or not client_secret:
        raise RuntimeError("Google sign-in is not configured.")
    cleaned = origin.strip().rstrip("/")
    if not frontend_origin_allowed(cleaned):
        raise RuntimeError(
            "This website address is not set up for Google sign-in. Add it to CORS_ORIGINS on the server."
        )
    expire = datetime.now(timezone.utc) + timedelta(seconds=STATE_TTL_SECONDS)
    nonce = secrets.token_urlsafe(32)
    state = jwt.encode(
        {"purpose": STATE_PURPOSE, "origin": cleaned, "nonce": _nonce_digest(nonce), "exp": expire},
        config.SECRET_KEY,
        algorithm=config.ALGORITHM,
    )
    flow = _flow(client_id, client_secret)
    url, _ = flow.authorization_url(access_type="online", prompt="select_account", state=state)
    return url, nonce


def origin_from_state(state: str) -> str:
    try:
        payload = jwt.decode(state, config.SECRET_KEY, algorithms=[config.ALGORITHM])
    except JWTError:
        return ""
    if payload.get("purpose") != STATE_PURPOSE:
        return ""
    origin = str(payload.get("origin") or "").strip().rstrip("/")
    return origin if frontend_origin_allowed(origin) else ""


def _started_in_this_browser(state: str, nonce: str) -> bool:
    try:
        payload = jwt.decode(state, config.SECRET_KEY, algorithms=[config.ALGORITHM])
    except JWTError:
        return False
    return bool(nonce) and hmac.compare_digest(str(payload.get("nonce") or ""), _nonce_digest(nonce))


def verified_claims(code: str, state: str, nonce: str) -> tuple[str, dict]:
    origin = origin_from_state(state)
    if not origin or not _started_in_this_browser(state, nonce):
        raise RuntimeError("This Google sign-in link is not valid. Go back and try again.")
    client_id, client_secret = _client()
    if not client_id or not client_secret:
        raise RuntimeError("Google sign-in is not configured.")
    flow = _flow(client_id, client_secret)
    flow.fetch_token(code=code)
    raw_id_token = getattr(flow.credentials, "id_token", None)
    if not raw_id_token:
        raise RuntimeError("Google did not return a sign-in token.")
    claims = id_token.verify_oauth2_token(raw_id_token, google_requests.Request(), client_id)
    return origin, claims
