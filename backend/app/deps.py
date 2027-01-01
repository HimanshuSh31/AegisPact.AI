from typing import Optional
from urllib.parse import urlparse
from fastapi import HTTPException, Request
from slowapi import Limiter
from slowapi.util import get_remote_address

from app.config import settings
from app.logger import get_logger

log = get_logger(__name__)

allowed_origins = [o.strip() for o in settings.CORS_ORIGINS.split(",") if o.strip()]


def _build_limiter() -> Limiter:
    """Try Redis-backed storage; fall back to memory if Redis is unavailable."""
    try:
        import redis as _redis_sync
        r = _redis_sync.from_url(settings.REDIS_URL, socket_connect_timeout=1)
        r.ping()
        log.info("rate_limiter_backend", backend="redis", url=settings.REDIS_URL)
        return Limiter(
            key_func=get_remote_address,
            default_limits=["200/minute"],
            storage_uri=settings.REDIS_URL,
            headers_enabled=True,
        )
    except Exception:
        log.warning(
            "rate_limiter_backend",
            backend="memory",
            reason="Redis unavailable — using in-process store",
        )
        return Limiter(
            key_func=get_remote_address,
            default_limits=["200/minute"],
            storage_uri="memory://",
            headers_enabled=True,
        )


limiter = _build_limiter()


def extract_request_origin(request: Request) -> Optional[str]:
    origin = request.headers.get("Origin")
    if origin:
        return origin.rstrip("/")
    referer = request.headers.get("Referer")
    if referer:
        parsed = urlparse(referer)
        if parsed.scheme and parsed.netloc:
            return f"{parsed.scheme}://{parsed.netloc}"
    return None


def verify_cookie_origin(request: Request) -> None:
    origin = extract_request_origin(request)
    if origin:
        if origin not in allowed_origins:
            raise HTTPException(status_code=403, detail="Origin not allowed for cookie operation")
    elif settings.COOKIE_SAMESITE.lower() == "none":
        raise HTTPException(status_code=403, detail="Origin header required for cross-site cookie operation")


def csv_safe(val: object) -> str:
    s = str(val or "")
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + s
    return s
