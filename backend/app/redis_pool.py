import asyncio
from typing import Optional

import redis.asyncio as aioredis
from app.config import settings

_redis_client: Optional[aioredis.Redis] = None
_redis_loop: Optional[asyncio.AbstractEventLoop] = None


def get_redis_client() -> aioredis.Redis:
    """
    Return a loop-scoped pooled async Redis client.
    Reuses the connection pool within a running event loop and recreates it if the loop changes.
    """
    global _redis_client, _redis_loop
    loop = asyncio.get_running_loop()
    if _redis_client is None or _redis_loop is not loop:
        _redis_client = aioredis.from_url(settings.REDIS_URL, socket_connect_timeout=1)
        _redis_loop = loop
    return _redis_client


async def close_redis_client() -> None:
    """Close the pooled async Redis client cleanly during application shutdown."""
    global _redis_client, _redis_loop
    if _redis_client is not None:
        try:
            await _redis_client.aclose()
        except Exception:
            pass
        _redis_client = None
        _redis_loop = None
