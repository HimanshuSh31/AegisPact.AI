import base64
from datetime import timedelta
import hashlib
import hmac
import secrets
import time
import uuid
from typing import Dict, Optional
from jose import JWTError, jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlmodel import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models import User, TokenData
from app.redis_pool import get_redis_client
from app.time_utils import utc_now

# PBKDF2-SHA256 parameters matching Passlib's $pbkdf2-sha256$ modular crypt format
_PBKDF2_ROUNDS = 29000
_PBKDF2_SALT_BYTES = 16
_PBKDF2_PREFIX = "$pbkdf2-sha256$"

# OAuth2 scheme
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="api/v1/auth/token")

# In-memory token revocation cache (jti -> exp epoch timestamp), backed by Redis when available
_REVOKED_TOKENS: Dict[str, float] = {}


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


async def revoke_token(jti: Optional[str], exp: Optional[int] = None) -> None:
    if not jti:
        return
    now = time.time()
    ttl = max(int((exp or (now + 7 * 24 * 3600)) - now), 1)
    _prune_revoked_tokens()
    _REVOKED_TOKENS[jti] = float(exp or (now + ttl))
    try:
        r = get_redis_client()
        await r.setex(f"revoked_jti:{jti}", ttl, "1")
    except Exception:
        pass


async def is_token_revoked(jti: Optional[str]) -> bool:
    if not jti:
        return False
    _prune_revoked_tokens()
    if jti in _REVOKED_TOKENS:
        return True
    try:
        r = get_redis_client()
        val = await r.get(f"revoked_jti:{jti}")
        if val:
            return True
    except Exception:
        pass
    return False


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
    db: AsyncSession = Depends(get_db)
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
        if email is None or user_id is None or token_type != "access":
            raise credentials_exception
        if await is_token_revoked(jti):
            raise credentials_exception
        token_data = TokenData(email=email, user_id=user_id)
    except JWTError:
        raise credentials_exception

    result = await db.execute(select(User).where(User.id == token_data.user_id))
    user = result.scalar_one_or_none()
    if user is None or not user.is_active:
        raise credentials_exception
    if token_ver is not None and token_ver != user.token_version:
        raise credentials_exception
    return user


async def require_admin(current_user: User = Depends(get_current_user)) -> User:
    if not current_user.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator privileges required for this action.",
        )
    return current_user
