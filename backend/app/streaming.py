import asyncio
import json
from fastapi import WebSocket

from app.logger import get_logger
from app.redis_pool import (
    create_pubsub_client,
    get_redis_client,
    mark_redis_offline,
    mark_redis_online,
    redis_recently_offline,
)

log = get_logger(__name__)


class AuditStreamManager:
    """Manages active WebSocket connections per audit job ID with optional Redis Pub/Sub relay."""

    def __init__(self):
        self._connections: dict[int, list[WebSocket]] = {}
        self._pubsub_tasks: dict[int, asyncio.Task] = {}
        self._ws_locks: dict[int, asyncio.Lock] = {}

    async def _send_json_locked(self, ws: WebSocket, payload: dict) -> None:
        lock = self._ws_locks.setdefault(id(ws), asyncio.Lock())
        async with lock:
            await ws.send_json(payload)

    async def _listen_redis(self, job_id: int) -> None:
        client = None
        pubsub = None
        try:
            client = create_pubsub_client()
            pubsub = client.pubsub()
            await pubsub.subscribe(f"audit_stream:{job_id}")
            async for raw_msg in pubsub.listen():
                if raw_msg.get("type") != "message":
                    continue
                payload_raw = raw_msg.get("data")
                if isinstance(payload_raw, bytes):
                    payload_raw = payload_raw.decode("utf-8", errors="ignore")
                try:
                    data = json.loads(payload_raw)
                except Exception:
                    continue
                await self._send_local(job_id, data)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log.debug("ws_pubsub_listener_ended", job_id=job_id, error=str(exc))
        finally:
            self._pubsub_tasks.pop(job_id, None)
            if pubsub is not None:
                try:
                    await pubsub.unsubscribe(f"audit_stream:{job_id}")
                    await pubsub.aclose()
                except Exception:
                    pass
            if client is not None:
                try:
                    await client.aclose()
                except Exception:
                    pass

    async def connect(self, job_id: int, ws: WebSocket) -> None:
        await ws.accept()
        self._connections.setdefault(job_id, []).append(ws)
        self._ws_locks[id(ws)] = asyncio.Lock()
        if job_id not in self._pubsub_tasks and not redis_recently_offline():
            self._pubsub_tasks[job_id] = asyncio.create_task(self._listen_redis(job_id))

    def disconnect(self, job_id: int, ws: WebSocket) -> None:
        self._ws_locks.pop(id(ws), None)
        conns = self._connections.get(job_id)
        if not conns:
            return
        if ws in conns:
            conns.remove(ws)
        if not conns:
            self._connections.pop(job_id, None)
            task = self._pubsub_tasks.pop(job_id, None)
            if task is not None:
                task.cancel()

    async def _send_local(self, job_id: int, message: dict) -> None:
        dead = []
        for ws in list(self._connections.get(job_id, [])):
            try:
                await self._send_json_locked(ws, message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(job_id, ws)

    async def broadcast(self, job_id: int, message: dict) -> None:
        relayed = False
        if not redis_recently_offline():
            try:
                r = get_redis_client()
                subscribers = await r.publish(f"audit_stream:{job_id}", json.dumps(message))
                mark_redis_online()
                if job_id in self._pubsub_tasks and subscribers and subscribers > 0:
                    relayed = True
            except Exception:
                mark_redis_offline()
        if not relayed:
            await self._send_local(job_id, message)


audit_stream = AuditStreamManager()
