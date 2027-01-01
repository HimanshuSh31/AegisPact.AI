import httpx
from fastapi import APIRouter, Depends, Response
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import text

from app.config import settings
from app.database import get_db
from app.logger import get_logger
from app.redis_pool import get_redis_client
from app.time_utils import utc_now

log = get_logger(__name__)
router = APIRouter(tags=["System"])


async def run_readiness_check(response: Response, db: AsyncSession) -> dict:
    services: dict[str, dict] = {}

    try:
        await db.execute(text("SELECT 1"))
        services["database"] = {"status": "healthy"}
    except Exception:
        services["database"] = {"status": "unhealthy", "detail": "database connectivity check failed"}
        log.error("health_check_db_failed", exc_info=True)

    try:
        r = get_redis_client()
        await r.ping()
        services["redis"] = {"status": "healthy"}
    except Exception as exc:
        services["redis"] = {"status": "unavailable", "detail": "offline — using memory fallback"}
        log.warning("health_check_redis_offline", error=str(exc))

    try:
        async with httpx.AsyncClient(timeout=2.0) as client:
            r = await client.get(f"{settings.QDRANT_URL}/healthz")
            if r.status_code == 200:
                services["qdrant"] = {"status": "healthy"}
            else:
                services["qdrant"] = {"status": "degraded", "http_status": r.status_code}
    except Exception as exc:
        services["qdrant"] = {"status": "unavailable", "detail": "unreachable"}
        log.warning("health_check_qdrant_offline", error=str(exc))

    overall = (
        "healthy"
        if all(s["status"] in ("healthy", "unavailable") for s in services.values())
        else "degraded"
    )
    if overall != "healthy":
        response.status_code = 503

    return {
        "status": overall,
        "version": "1.0.0",
        "service": "AegisPact.AI API",
        "timestamp": utc_now().isoformat() + "Z",
        "services": services,
    }


@router.get("/health/live", summary="Liveness Probe")
async def liveness_check():
    return {
        "status": "alive",
        "version": "1.0.0",
        "service": "AegisPact.AI API",
        "timestamp": utc_now().isoformat() + "Z",
    }


@router.get("/health/ready", summary="Readiness Probe")
async def readiness_check(response: Response, db: AsyncSession = Depends(get_db)):
    return await run_readiness_check(response, db)


@router.get("/health", summary="Health Check")
async def health_check(response: Response, db: AsyncSession = Depends(get_db)):
    return await run_readiness_check(response, db)
