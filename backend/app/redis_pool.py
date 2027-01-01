import asyncio
import time
from typing import Optional

import redis.asyncio as aioredis
from app.config import settings

_redis_client: Optional[aioredis.Redis] = None
_redis_loop: Optional[asyncio.AbstractEventLoop] = None
_redis_offline_until: float = 0.0


def redis_recently_offline() -> bool:
    return time.monotonic() < _redis_offline_until


def mark_redis_offline(cooldown_seconds: float = 15.0) -> None:
    global _redis_offline_until
    _redis_offline_until = time.monotonic() + cooldown_seconds


def mark_redis_online() -> None:
    global _redis_offline_until
    _redis_offline_until = 0.0


def get_redis_client() -> aioredis.Redis:
    """
    Return a loop-scoped pooled async Redis client.
    Reuses the connection pool within a running event loop and recreates it if the loop changes.
    """
    global _redis_client, _redis_loop
    loop = asyncio.get_running_loop()
    if _redis_client is None or _redis_loop is not loop:
        _redis_client = aioredis.from_url(
            settings.REDIS_URL,
            socket_connect_timeout=0.5,
            socket_timeout=0.5,
        )
        _redis_loop = loop
    return _redis_client


def create_pubsub_client() -> aioredis.Redis:
    """
    Return a dedicated Redis client for blocking Pub/Sub streams with no read socket_timeout.
    Callers are responsible for closing the client when the stream exits.
    """
    return aioredis.from_url(
        settings.REDIS_URL,
        socket_connect_timeout=1.0,
        socket_timeout=None,
    )


async def close_redis_client() -> None:
    """Close the pooled async Redis client cleanly during application shutdown."""
    global _redis_client, _redis_loop, _redis_offline_until
    if _redis_client is not None:
        try:
            await _redis_client.aclose()
        except Exception:
            pass
        _redis_client = None
        _redis_loop = None
        _redis_offline_until = 0.0
