import base64
from collections import OrderedDict
from datetime import timedelta
import hashlib
import hmac
import json
import secrets
import time
import uuid
from typing import Any, Dict, Optional
from jose import JWTError, jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlmodel import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import async_session_maker
from app.models import User, TokenData, UserRole
from app.redis_pool import get_redis_client, redis_recently_offline, mark_redis_offline, mark_redis_online
from app.time_utils import utc_now

# OWASP 2023+ PBKDF2-SHA256 iterations (legacy 29000 hashes remain verifiable and rehash on login)
_PBKDF2_ROUNDS = 600_000
_PBKDF2_SALT_BYTES = 16
_PBKDF2_PREFIX = "$pbkdf2-sha256$"

# OAuth2 scheme
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="api/v1/auth/token")

# Bounded LRU token revocation & ephemeral stream-ticket stores (Redis-backed when online)
_MAX_REVOKED_TOKENS = 10_000
_REVOKED_TOKENS: "OrderedDict[str, float]" = OrderedDict()
_STREAM_TICKETS: "OrderedDict[str, tuple[float, dict[str, Any]]]" = OrderedDict()
_DUMMY_PASSWORD_HASH: Optional[str] = None
_LOGIN_FAILURES: "OrderedDict[str, list[float]]" = OrderedDict()
_LOGIN_LOCKOUT_WINDOW_SECONDS = 900
_LOGIN_LOCKOUT_MAX_ATTEMPTS = 10


def get_dummy_password_hash() -> str:
    """Return a cached valid PBKDF2 hash used for constant-cost unknown-email login checks."""
    global _DUMMY_PASSWORD_HASH
    if _DUMMY_PASSWORD_HASH is None:
        _DUMMY_PASSWORD_HASH = get_password_hash(secrets.token_urlsafe(24))
    return _DUMMY_PASSWORD_HASH


async def is_account_locked(email: str) -> bool:
    key = f"login_fail:{email}"
    now = time.time()
    if not redis_recently_offline():
        try:
            r = get_redis_client()
            val = await r.get(key)
            mark_redis_online()
            if val is not None and int(val) >= _LOGIN_LOCKOUT_MAX_ATTEMPTS:
                return True
            return False
        except Exception:
            mark_redis_offline()
    attempts = [ts for ts in _LOGIN_FAILURES.get(email, []) if now - ts < _LOGIN_LOCKOUT_WINDOW_SECONDS]
    if attempts:
        _LOGIN_FAILURES[email] = attempts
    else:
        _LOGIN_FAILURES.pop(email, None)
    return len(attempts) >= _LOGIN_LOCKOUT_MAX_ATTEMPTS


async def record_login_failure(email: str) -> None:
    key = f"login_fail:{email}"
    now = time.time()
    if not redis_recently_offline():
        try:
            r = get_redis_client()
            count = await r.incr(key)
            if count == 1:
                await r.expire(key, _LOGIN_LOCKOUT_WINDOW_SECONDS)
            mark_redis_online()
            return
        except Exception:
            mark_redis_offline()
    attempts = [ts for ts in _LOGIN_FAILURES.get(email, []) if now - ts < _LOGIN_LOCKOUT_WINDOW_SECONDS]
    attempts.append(now)
    _LOGIN_FAILURES[email] = attempts
    _LOGIN_FAILURES.move_to_end(email)
    while len(_LOGIN_FAILURES) > 5000:
        _LOGIN_FAILURES.popitem(last=False)


async def clear_login_failures(email: str) -> None:
    _LOGIN_FAILURES.pop(email, None)
    if not redis_recently_offline():
        try:
            r = get_redis_client()
            await r.delete(f"login_fail:{email}")
            mark_redis_online()
        except Exception:
            mark_redis_offline()


def _ab64_encode(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii").replace("+", ".").rstrip("=")


def _ab64_decode(text: str) -> bytes:
    padded = text.replace(".", "+") + ("=" * ((-len(text)) % 4))
    return base64.b64decode(padded, validate=True)


def _prune_revoked_tokens() -> None:
    now = time.time()
    expired = [jti for jti, exp in _REVOKED_TOKENS.items() if exp <= now]
    for jti in expired:
        _REVOKED_TOKENS.pop(jti, None)
    while len(_REVOKED_TOKENS) > _MAX_REVOKED_TOKENS:
        _REVOKED_TOKENS.popitem(last=False)


async def revoke_token(jti: Optional[str], exp: Optional[int] = None) -> None:
    if not jti:
        return
    now = time.time()
    ttl = max(int((exp or (now + 7 * 24 * 3600)) - now), 1)
    _prune_revoked_tokens()
    _REVOKED_TOKENS[jti] = float(exp or (now + ttl))
    _REVOKED_TOKENS.move_to_end(jti)
    if not redis_recently_offline():
        try:
            r = get_redis_client()
            await r.setex(f"revoked_jti:{jti}", ttl, "1")
            mark_redis_online()
        except Exception:
            mark_redis_offline()


async def is_token_revoked(jti: Optional[str]) -> bool:
    if not jti:
        return False
    _prune_revoked_tokens()
    if jti in _REVOKED_TOKENS:
        _REVOKED_TOKENS.move_to_end(jti)
        return True
    if not redis_recently_offline():
        try:
            r = get_redis_client()
            val = await r.get(f"revoked_jti:{jti}")
            mark_redis_online()
            if val:
                return True
        except Exception:
            mark_redis_offline()
    return False


async def claim_token_revocation(jti: Optional[str], exp: Optional[int] = None) -> bool:
    """
    Atomically mark a token JTI as revoked. Returns True if newly claimed,
    or False if the token was already revoked (prevents concurrent refresh races).
    """
    if not jti:
        return True
    now = time.time()
    ttl = max(int((exp or (now + 7 * 24 * 3600)) - now), 1)
    _prune_revoked_tokens()
    if jti in _REVOKED_TOKENS:
        return False
    if not redis_recently_offline():
        try:
            r = get_redis_client()
            claimed = await r.set(f"revoked_jti:{jti}", "1", nx=True, ex=ttl)
            mark_redis_online()
            if not claimed:
                _REVOKED_TOKENS[jti] = float(exp or (now + ttl))
                return False
            _REVOKED_TOKENS[jti] = float(exp or (now + ttl))
            _REVOKED_TOKENS.move_to_end(jti)
            return True
        except Exception:
            mark_redis_offline()
    _REVOKED_TOKENS[jti] = float(exp or (now + ttl))
    _REVOKED_TOKENS.move_to_end(jti)
    return True


async def issue_stream_ticket(user: User, job_id: int, ttl_seconds: int = 30) -> str:
    ticket = secrets.token_urlsafe(32)
    payload = {"user_id": user.id, "tv": user.token_version, "job_id": job_id}
    stored_in_redis = False
    if not redis_recently_offline():
        try:
            r = get_redis_client()
            await r.setex(f"stream_ticket:{ticket}", ttl_seconds, json.dumps(payload))
            mark_redis_online()
            stored_in_redis = True
        except Exception:
            mark_redis_offline()
    if not stored_in_redis:
        now = time.time()
        expired = [k for k, (exp_ts, _) in _STREAM_TICKETS.items() if exp_ts <= now]
        for k in expired:
            _STREAM_TICKETS.pop(k, None)
        _STREAM_TICKETS[ticket] = (now + ttl_seconds, payload)
        while len(_STREAM_TICKETS) > 5000:
            _STREAM_TICKETS.popitem(last=False)
    return ticket


async def consume_stream_ticket(ticket: str, job_id: int) -> Optional[dict[str, Any]]:
    if not ticket:
        return None
    data: Optional[dict[str, Any]] = None
    if not redis_recently_offline():
        try:
            r = get_redis_client()
            key = f"stream_ticket:{ticket}"
            try:
                raw = await r.getdel(key)
            except Exception:
                # Fallback for older Redis servers lacking GETDEL
                raw = await r.eval(
                    "local v = redis.call('GET', KEYS[1]); if v then redis.call('DEL', KEYS[1]); end; return v",
                    1,
                    key,
                )
            mark_redis_online()
            if raw:
                data = json.loads(raw.decode("utf-8") if isinstance(raw, bytes) else raw)
        except Exception:
            mark_redis_offline()
    if data is None:
        entry = _STREAM_TICKETS.pop(ticket, None)
        if entry is not None:
            exp_ts, payload = entry
            if exp_ts > time.time():
                data = payload
    if not data or data.get("job_id") != job_id:
        return None
    return data


def needs_password_rehash(hashed_password: str) -> bool:
    if not hashed_password or not hashed_password.startswith(_PBKDF2_PREFIX):
        return True
    try:
        parts = hashed_password.split("$")
        if len(parts) != 5:
            return True
        return int(parts[2]) < _PBKDF2_ROUNDS
    except Exception:
        return True


def verify_password(plain_password: str, hashed_password: str) -> bool:
    if not hashed_password or not hashed_password.startswith(_PBKDF2_PREFIX):
        return False
    try:
        parts = hashed_password.split("$")
        if len(parts) != 5:
            return False
        rounds = int(parts[2])
        if rounds <= 0:
            return False
        salt = _ab64_decode(parts[3])
        expected = _ab64_decode(parts[4])
        candidate = hashlib.pbkdf2_hmac(
            "sha256",
            plain_password.encode("utf-8"),
            salt,
            rounds,
            dklen=len(expected),
        )
        return hmac.compare_digest(candidate, expected)
    except Exception:
        return False


def get_password_hash(password: str) -> str:
    salt = secrets.token_bytes(_PBKDF2_SALT_BYTES)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        _PBKDF2_ROUNDS,
        dklen=32,
    )
    return f"{_PBKDF2_PREFIX}{_PBKDF2_ROUNDS}${_ab64_encode(salt)}${_ab64_encode(digest)}"


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    if expires_delta:
        expire = utc_now() + expires_delta
    else:
        expire = utc_now() + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    to_encode.update({
        "exp": expire,
        "type": "access",
        "jti": str(uuid.uuid4())
    })
    encoded_jwt = jwt.encode(to_encode, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM)
    return encoded_jwt


def create_refresh_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    if expires_delta:
        expire = utc_now() + expires_delta
    else:
        expire = utc_now() + timedelta(days=7)  # Refresh token lasts 7 days
    to_encode.update({
        "exp": expire,
        "type": "refresh",
        "jti": str(uuid.uuid4())
    })
    encoded_jwt = jwt.encode(to_encode, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM)
    return encoded_jwt


async def get_current_user(
    token: str = Depends(oauth2_scheme),
) -> User:
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=[settings.JWT_ALGORITHM])
        email: str = payload.get("sub")
        user_id: int = payload.get("user_id")
        token_type: str = payload.get("type")
        jti: Optional[str] = payload.get("jti")
        token_ver = payload.get("tv")
        if email is None or user_id is None or token_type != "access" or token_ver is None:
            raise credentials_exception
        if await is_token_revoked(jti):
            raise credentials_exception
        token_data = TokenData(email=email, user_id=user_id)
    except JWTError:
        raise credentials_exception

    # Use a short-lived auth session so streaming/LLM/search routes don't pin DB pool connections.
    async with async_session_maker() as auth_db:
        try:
            result = await auth_db.execute(select(User).where(User.id == token_data.user_id))
            user = result.scalar_one_or_none()
            if user is None or not user.is_active:
                raise credentials_exception
            if token_ver != user.token_version:
                raise credentials_exception
            auth_db.expunge(user)
            return user
        finally:
            await auth_db.rollback()


async def require_admin(current_user: User = Depends(get_current_user)) -> User:
    if not current_user.is_admin and getattr(current_user, "role", None) != UserRole.ADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator privileges required for this action.",
        )
    return current_user


async def require_auditor(current_user: User = Depends(get_current_user)) -> User:
    role = getattr(current_user, "role", UserRole.AUDITOR)
    if not current_user.is_admin and role == UserRole.VIEWER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Auditor or administrator privileges required to modify compliance findings.",
        )
    return current_user
