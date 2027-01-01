import asyncio
import contextlib
import hmac
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from prometheus_client import CONTENT_TYPE_LATEST, CollectorRegistry, Counter, Gauge, Summary, generate_latest
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select, text
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.config import settings
from app.cron import calculate_next_run  # noqa: F401
from app.database import async_session_maker, engine, get_db, init_db
from app.deps import allowed_origins, csv_safe as _csv_safe, limiter  # noqa: F401
from app.logger import get_logger
from app.middleware import RequestIDMiddleware, TrustedProxyHeadersMiddleware
from app.redis_pool import close_redis_client
from app.routers import audits, auth, documents, frameworks, health, organization, schedules, users
from app.seed import seed_starter_frameworks
from app.streaming import audit_stream  # noqa: F401
from app.worker import dispatch_due_schedules

log = get_logger(__name__)


async def cron_scheduler_loop():
    """Periodic single-leader loop scanning due audit schedules."""
    await asyncio.sleep(5)
    while True:
        try:
            await dispatch_due_schedules()
        except Exception as e:
            log.warning("cron_scheduler_loop_error", error=str(e))
        await asyncio.sleep(30)


@asynccontextmanager
async def lifespan(app: FastAPI):
    log.info("startup", service="AegisPact.AI API", version="1.0.0")
    await init_db()
    if settings.SEED_STARTER_FRAMEWORKS:
        try:
            async with async_session_maker() as seed_db:
                seeded = await seed_starter_frameworks(seed_db)
                if seeded:
                    log.info("starter_frameworks_seeded", count=seeded)
        except Exception as exc:
            log.warning("starter_frameworks_seed_failed", error=str(exc))

    loop_task = asyncio.create_task(cron_scheduler_loop()) if settings.ENABLE_IN_PROCESS_SCHEDULER else None
    yield

    if loop_task is not None:
        loop_task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await loop_task
    await close_redis_client()
    await engine.dispose()
    log.info("shutdown", service="AegisPact.AI API")


app = FastAPI(
    title="AegisPact.AI API",
    description=(
        "Enterprise legal audit platform API with layout parsing and hybrid RAG compliance verification.\n\n"
        "**API Versioning:** All endpoints are prefixed with `/api/v1/`.\n\n"
        "**Rate Limiting:** Per-IP limits enforced on all routes. "
        "Response headers `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` "
        "are included on every response.\n\n"
        "**Request Tracing:** Every response includes `X-Request-ID` for log correlation."
    ),
    version="1.0.0",
    lifespan=lifespan,
)

app.state.limiter = limiter


@app.exception_handler(RateLimitExceeded)
def rate_limit_handler(request: Request, exc: RateLimitExceeded):
    request_id = getattr(request.state, "request_id", str(uuid.uuid4()))
    return JSONResponse(
        status_code=429,
        content={
            "error": "RateLimitExceeded",
            "message": f"Rate limit exceeded: {exc.detail}",
            "status_code": 429,
            "request_id": request_id,
            "path": str(request.url.path),
        },
        headers={"X-Request-ID": request_id},
    )


app.add_middleware(SlowAPIMiddleware)
app.add_middleware(RequestIDMiddleware)

_METRICS_REGISTRY = CollectorRegistry()
PROM_HTTP_REQUESTS_TOTAL = Counter(
    "http_requests_total",
    "Total number of HTTP requests processed.",
    ["method", "status", "path"],
    registry=_METRICS_REGISTRY,
)
PROM_HTTP_REQUEST_DURATION = Summary(
    "http_request_duration_seconds",
    "HTTP request latency in seconds.",
    ["method", "path"],
    registry=_METRICS_REGISTRY,
)
PROM_COMPLETED_AUDITS = Gauge(
    "aegispact_completed_audits_total",
    "Total completed compliance audits.",
    registry=_METRICS_REGISTRY,
)
PROM_FAILED_AUDITS = Gauge(
    "aegispact_failed_audits_total",
    "Total failed compliance audits.",
    registry=_METRICS_REGISTRY,
)
PROM_AVG_SCORE = Gauge(
    "aegispact_avg_compliance_score",
    "Average compliance score of completed contracts.",
    registry=_METRICS_REGISTRY,
)
PROM_TOTAL_DOCUMENTS = Gauge(
    "aegispact_documents_total",
    "Total ingested contracts.",
    registry=_METRICS_REGISTRY,
)

_ALLOWED_METRICS_METHODS = {"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"}
_METRICS_DB_LAST_REFRESH = 0.0
_METRICS_DB_TTL_SECONDS = 30.0


@app.middleware("http")
async def prometheus_metrics_middleware(request: Request, call_next):
    path = request.url.path
    if path in ("/metrics", "/api/v1/metrics"):
        return await call_next(request)

    start_time = time.monotonic()
    try:
        response = await call_next(request)
        status_code = response.status_code
    except Exception as exc:
        status_code = 500
        raise exc
    finally:
        duration = time.monotonic() - start_time
        raw_method = (request.method or "").upper()
        method = raw_method if raw_method in _ALLOWED_METRICS_METHODS else "OTHER"
        matched_route = request.scope.get("route")
        normalized_path = getattr(matched_route, "path", None) or "unmatched"

        PROM_HTTP_REQUESTS_TOTAL.labels(method=method, status=str(status_code), path=normalized_path).inc()
        PROM_HTTP_REQUEST_DURATION.labels(method=method, path=normalized_path).observe(duration)

    return response


@app.get("/metrics", summary="Prometheus metrics endpoint", tags=["System"])
async def metrics_endpoint(request: Request):
    global _METRICS_DB_LAST_REFRESH
    if settings.METRICS_TOKEN:
        auth_header = request.headers.get("Authorization", "")
        expected = f"Bearer {settings.METRICS_TOKEN}"
        if not hmac.compare_digest(auth_header.encode("utf-8"), expected.encode("utf-8")):
            raise HTTPException(status_code=401, detail="Unauthorized metrics access")
    elif settings.ENV.lower() == "production":
        raise HTTPException(
            status_code=403,
            detail="Metrics endpoint is disabled in production without METRICS_TOKEN.",
        )

    now = time.monotonic()
    if now - _METRICS_DB_LAST_REFRESH >= _METRICS_DB_TTL_SECONDS:
        try:
            async with async_session_maker() as db:
                stmt_completed = select(text("COUNT(*)")).select_from(text("audit_job")).where(text("status = 'COMPLETED'"))
                completed_count = (await db.execute(stmt_completed)).scalar() or 0

                stmt_failed = select(text("COUNT(*)")).select_from(text("audit_job")).where(text("status = 'FAILED'"))
                failed_count = (await db.execute(stmt_failed)).scalar() or 0

                stmt_avg = select(text("AVG(score)")).select_from(text("audit_job")).where(text("status = 'COMPLETED' AND score IS NOT NULL"))
                avg_score = (await db.execute(stmt_avg)).scalar() or 0.0

                stmt_docs = select(text("COUNT(*)")).select_from(text("document"))
                doc_count = (await db.execute(stmt_docs)).scalar() or 0

            PROM_COMPLETED_AUDITS.set(float(completed_count))
            PROM_FAILED_AUDITS.set(float(failed_count))
            PROM_AVG_SCORE.set(round(float(avg_score), 2))
            PROM_TOTAL_DOCUMENTS.set(float(doc_count))
            _METRICS_DB_LAST_REFRESH = now
        except Exception as exc:
            log.warning("metrics_db_query_failed", error=str(exc))

    payload = generate_latest(_METRICS_REGISTRY)
    return Response(content=payload, media_type=CONTENT_TYPE_LATEST)


app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-RateLimit-Limit", "X-RateLimit-Remaining", "X-RateLimit-Reset", "X-Request-ID"],
)
app.add_middleware(
    TrustedProxyHeadersMiddleware,
    trusted_cidrs=settings.TRUSTED_PROXY_CIDRS,
)


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException):
    request_id = getattr(request.state, "request_id", str(uuid.uuid4()))
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error": exc.__class__.__name__,
            "message": exc.detail,
            "status_code": exc.status_code,
            "request_id": request_id,
            "path": str(request.url.path),
        },
        headers={"X-Request-ID": request_id},
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    request_id = getattr(request.state, "request_id", str(uuid.uuid4()))
    safe_errors = []
    for err in exc.errors():
        item = dict(err)
        if isinstance(item.get("ctx"), dict):
            item["ctx"] = {
                k: (str(v) if isinstance(v, BaseException) else v)
                for k, v in item["ctx"].items()
            }
        safe_errors.append(item)
    return JSONResponse(
        status_code=422,
        content={
            "error": "ValidationError",
            "message": "Request validation failed",
            "detail": jsonable_encoder(safe_errors),
            "status_code": 422,
            "request_id": request_id,
            "path": str(request.url.path),
        },
        headers={"X-Request-ID": request_id},
    )


@app.exception_handler(Exception)
async def generic_exception_handler(request: Request, exc: Exception):
    request_id = getattr(request.state, "request_id", str(uuid.uuid4()))
    log.error("unhandled_exception", exc_info=exc, request_id=request_id, path=str(request.url.path))
    return JSONResponse(
        status_code=500,
        content={
            "error": "InternalServerError",
            "message": "An unexpected error occurred. Please try again or contact support.",
            "request_id": request_id,
            "path": str(request.url.path),
        },
        headers={"X-Request-ID": request_id},
    )


@app.get("/", include_in_schema=False)
async def root_redirect():
    return RedirectResponse(url="/docs")


v1 = APIRouter(prefix="/api/v1")
v1.include_router(health.router)
v1.include_router(auth.router)
v1.include_router(users.router)
v1.include_router(organization.router)
v1.include_router(documents.router)
v1.include_router(frameworks.router)
v1.include_router(audits.router)
v1.include_router(schedules.router)

app.include_router(v1)

LEGACY_REDIRECTS = [
    ("/api/auth/register", "/api/v1/auth/register"),
    ("/api/auth/token", "/api/v1/auth/token"),
    ("/api/documents", "/api/v1/documents"),
    ("/api/documents/upload", "/api/v1/documents/upload"),
    ("/api/frameworks", "/api/v1/frameworks"),
    ("/api/audits/run", "/api/v1/audits/run"),
]

for old_path, new_path in LEGACY_REDIRECTS:
    def make_redirect(target: str):
        async def _redirect(request: Request):
            url = f"{target}?{request.url.query}" if request.url.query else target
            return RedirectResponse(url=url, status_code=308)
        return _redirect

    app.add_api_route(
        old_path,
        make_redirect(new_path),
        include_in_schema=False,
        methods=["GET", "POST"],
    )
