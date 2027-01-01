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
        self._pubsub_ready: dict[int, asyncio.Event] = {}
        self._ws_locks: dict[int, asyncio.Lock] = {}
        self._ws_msg_counts: dict[int, int] = {}

    async def send_json_locked(self, ws: WebSocket, payload: dict) -> None:
        lock = self._ws_locks.setdefault(id(ws), asyncio.Lock())
        async with lock:
            await ws.send_json(payload)
            ws_id = id(ws)
            if ws_id in self._ws_msg_counts:
                self._ws_msg_counts[ws_id] += 1

    async def _send_json_locked(self, ws: WebSocket, payload: dict) -> None:
        await self.send_json_locked(ws, payload)

    def get_message_count(self, ws: WebSocket) -> int:
        return self._ws_msg_counts.get(id(ws), 0)

    def _ensure_listener(self, job_id: int) -> asyncio.Event | None:
        if job_id not in self._connections:
            return None
        if job_id not in self._pubsub_tasks and not redis_recently_offline():
            ready_evt = asyncio.Event()
            self._pubsub_ready[job_id] = ready_evt
            self._pubsub_tasks[job_id] = asyncio.create_task(self._listen_redis(job_id, ready_evt))
            return ready_evt
        return self._pubsub_ready.get(job_id)

    async def _listen_redis(self, job_id: int, ready_evt: asyncio.Event) -> None:
        backoff = 0.5
        try:
            while job_id in self._connections:
                client = None
                pubsub = None
                try:
                    client = create_pubsub_client()
                    pubsub = client.pubsub()
                    await pubsub.subscribe(f"audit_stream:{job_id}")
                    mark_redis_online()
                    ready_evt.set()
                    backoff = 0.5
                    async for raw_msg in pubsub.listen():
                        if job_id not in self._connections:
                            break
                        if raw_msg.get("type") != "message":
                            continue
                        payload_raw = raw_msg.get("data")
                        if isinstance(payload_raw, bytes):
                            payload_raw = payload_raw.decode("utf-8", errors="ignore")
                        try:
                            data = json.loads(payload_raw)
                        except Exception:
                            continue
                        await self.send_local(job_id, data)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    mark_redis_offline()
                    ready_evt.set()
                    log.debug("ws_pubsub_listener_retry", job_id=job_id, error=str(exc), backoff=backoff)
                    await asyncio.sleep(backoff)
                    backoff = min(backoff * 2.0, 10.0)
                finally:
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
        finally:
            ready_evt.set()
            self._pubsub_ready.pop(job_id, None)
            self._pubsub_tasks.pop(job_id, None)

    async def connect(self, job_id: int, ws: WebSocket) -> None:
        await ws.accept()
        self._connections.setdefault(job_id, []).append(ws)
        self._ws_locks[id(ws)] = asyncio.Lock()
        self._ws_msg_counts[id(ws)] = 0
        ready_evt = self._ensure_listener(job_id)
        if ready_evt is not None and not ready_evt.is_set():
            try:
                await asyncio.wait_for(ready_evt.wait(), timeout=1.0)
            except asyncio.TimeoutError:
                pass

    def disconnect(self, job_id: int, ws: WebSocket) -> None:
        self._ws_locks.pop(id(ws), None)
        self._ws_msg_counts.pop(id(ws), None)
        conns = self._connections.get(job_id)
        if not conns:
            return
        if ws in conns:
            conns.remove(ws)
        if not conns:
            self._connections.pop(job_id, None)
            self._pubsub_ready.pop(job_id, None)
            task = self._pubsub_tasks.pop(job_id, None)
            if task is not None:
                task.cancel()

    async def send_local(self, job_id: int, message: dict) -> None:
        dead = []
        for ws in list(self._connections.get(job_id, [])):
            try:
                await self.send_json_locked(ws, message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(job_id, ws)

    async def _send_local(self, job_id: int, message: dict) -> None:
        await self.send_local(job_id, message)

    async def broadcast(self, job_id: int, message: dict) -> None:
        relayed = False
        if not redis_recently_offline():
            self._ensure_listener(job_id)
            try:
                r = get_redis_client()
                subscribers = await r.publish(f"audit_stream:{job_id}", json.dumps(message))
                mark_redis_online()
                if job_id in self._pubsub_tasks and subscribers and subscribers > 0:
                    relayed = True
            except Exception:
                mark_redis_offline()
        if not relayed:
            await self.send_local(job_id, message)


audit_stream = AuditStreamManager()
