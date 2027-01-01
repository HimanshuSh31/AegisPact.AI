import asyncio
from concurrent.futures import ThreadPoolExecutor
import html
import json
import logging
import smtplib
import socket
import time
import uuid
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from typing import Optional
from urllib.parse import urlparse

from celery import Celery
from celery.signals import worker_ready
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.config import settings
from app.cron import calculate_next_run
from app.database import async_session_maker, init_db
from app.evaluator import AuditEvaluator
from app.models import (
    AuditFinding,
    AuditJob,
    AuditSchedule,
    ComplianceFramework,
    Document,
    FindingStatus,
    JobStatus,
    Organization,
    Severity,
    User,
    UserRole,
)
from app.parser import ContractParser
from app.rag_engine import (
    BM25Retriever,
    DenseRetriever,
    HybridSearchEngine,
    LLMAuditor,
    LLMInferenceError,
    SemanticChunker,
    sanitize_error_message,
)
from app.redis_pool import (
    get_redis_client,
    mark_redis_offline,
    mark_redis_online,
    redis_recently_offline,
)
from app.security_utils import post_json_pinned_https
from app.streaming import audit_stream
from app.time_utils import utc_now

logger = logging.getLogger("contract_auditor.worker")

_BACKGROUND_TASKS: set[asyncio.Task] = set()
_REDIS_PROBE_CACHE: tuple[float, bool] = (0.0, False)


def _track_task(coro) -> asyncio.Task:
    task = asyncio.create_task(coro)
    _BACKGROUND_TASKS.add(task)
    task.add_done_callback(_BACKGROUND_TASKS.discard)
    return task


def check_redis_online(redis_url: str) -> bool:
    try:
        parsed = urlparse(redis_url)
        host = parsed.hostname or "localhost"
        port = parsed.port or 6379
        with socket.create_connection((host, port), timeout=1.0):
            return True
    except Exception:
        return False


def is_celery_eager() -> bool:
    """
    Determine dynamically whether tasks should run eagerly instead of latching
    permanently on transient Redis unavailability at import time.
    """
    global _REDIS_PROBE_CACHE
    if settings.CELERY_ALWAYS_EAGER:
        return True
    now = time.monotonic()
    cached_until, cached_online = _REDIS_PROBE_CACHE
    if now < cached_until:
        return not cached_online
    online = check_redis_online(settings.REDIS_URL)
    _REDIS_PROBE_CACHE = (now + (5.0 if online else 15.0), online)
    return not online


celery_app = Celery(
    "tasks",
    broker=settings.REDIS_URL,
    backend=settings.REDIS_URL,
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    beat_schedule={
        "scan-due-audit-schedules": {
            "task": "app.worker.run_due_schedules_task",
            "schedule": 30.0,
        }
    },
)

if settings.CELERY_ALWAYS_EAGER:
    logger.warning("Celery Eager Mode enabled (CELERY_ALWAYS_EAGER=True).")
    celery_app.conf.update(
        task_always_eager=True,
        task_eager_propagates=True,
    )

_worker_loop: asyncio.AbstractEventLoop | None = None


def run_async(coro):
    global _worker_loop
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        if _worker_loop is None or _worker_loop.is_closed():
            _worker_loop = asyncio.new_event_loop()
        asyncio.set_event_loop(_worker_loop)
        return _worker_loop.run_until_complete(coro)
    with ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(asyncio.run, coro).result()


@worker_ready.connect
def _on_worker_ready(**kwargs):
    try:
        run_async(init_db())
    except Exception as exc:
        logger.warning(f"Worker DB initialization skipped/failed: {exc}")


@celery_app.task(name="app.worker.process_document_task")
def process_document_task(document_id: int):
    """Parses a document asynchronously, extracts layout, and indexes chunks."""
    return run_async(async_process_document(document_id))


@celery_app.task(
    bind=True,
    name="app.worker.run_audit_job_task",
    autoretry_for=(LLMInferenceError,),
    retry_backoff=True,
    retry_backoff_max=60,
    max_retries=3,
)
def run_audit_job_task(self, audit_job_id: int):
    """Executes a compliance framework audit on a document."""
    allow_retry = (
        not self.request.called_directly
        and getattr(self.request, "retries", 0) < self.max_retries
    )
    return run_async(async_run_audit_job(audit_job_id, raise_on_llm_error=allow_retry))


@celery_app.task(name="app.worker.run_due_schedules_task")
def run_due_schedules_task():
    """Celery Beat periodic task that dispatches due recurring compliance audits."""
    return run_async(dispatch_due_schedules())


async def _publish_job_progress(
    job_id: int,
    step: int,
    total: int,
    status_str: str,
    message: str,
    done: bool = False,
    score: float | None = None,
) -> None:
    payload: dict = {
        "step": step,
        "total": total,
        "status": status_str,
        "message": message,
        "done": done,
    }
    if score is not None:
        payload["score"] = score
    encoded = json.dumps(payload)
    relayed_via_redis = False
    if not redis_recently_offline():
        try:
            r = get_redis_client()
            await r.setex(f"audit_progress:{job_id}", 3600, encoded)
            subscribers = await r.publish(f"audit_stream:{job_id}", encoded)
            mark_redis_online()
            if subscribers and subscribers > 0:
                relayed_via_redis = True
        except Exception:
            mark_redis_offline()
    if not relayed_via_redis:
        await audit_stream.send_local(job_id, payload)


async def _resolve_schedule_runner_id(db: AsyncSession, doc: Document, sched: AuditSchedule) -> int:
    """Return an active user ID for scheduled audit runs (falls back to org admin if creator deactivated)."""
    for candidate_id in (sched.created_by_id, doc.uploader_id):
        if candidate_id:
            candidate = await db.get(User, candidate_id)
            if candidate and candidate.is_active and candidate.organization_id == doc.organization_id:
                return candidate.id

    admin_stmt = (
        select(User)
        .where(
            User.organization_id == doc.organization_id,
            User.is_active == True,
            User.role == UserRole.ADMIN,
        )
        .order_by(User.id.asc())
    )
    fallback_admin = (await db.execute(admin_stmt)).scalars().first()
    if fallback_admin:
        return fallback_admin.id

    any_stmt = (
        select(User)
        .where(User.organization_id == doc.organization_id, User.is_active == True)
        .order_by(User.id.asc())
    )
    fallback_user = (await db.execute(any_stmt)).scalars().first()
    return fallback_user.id if fallback_user else doc.uploader_id


async def dispatch_due_schedules() -> int:
    """Scan due active schedules under an optional Redis leader lock and enqueue audit jobs."""
    lock_token: Optional[str] = None
    lock_key = "cron_scheduler_leader"
    if not redis_recently_offline():
        try:
            r = get_redis_client()
            candidate_token = uuid.uuid4().hex
            acquired = await r.set(lock_key, candidate_token, nx=True, ex=60)
            mark_redis_online()
            if not acquired:
                return 0
            lock_token = candidate_token
        except Exception:
            mark_redis_offline()

    try:
        now = utc_now()
        dispatched = 0
        async with async_session_maker() as db:
            stmt = select(AuditSchedule).where(
                AuditSchedule.is_active == True,
                AuditSchedule.next_run_at <= now,
            )
            bind = db.get_bind()
            if bind is not None and bind.dialect.name == "postgresql":
                stmt = stmt.with_for_update(skip_locked=True)
            due = (await db.execute(stmt)).scalars().all()

            jobs_to_run_eager: list[int] = []
            jobs_to_run_celery: list[int] = []
            for sched in due:
                try:
                    doc = await db.get(Document, sched.document_id)
                    fw = await db.get(ComplianceFramework, sched.framework_id)
                    if not doc or not fw:
                        sched.is_active = False
                        db.add(sched)
                        logger.warning("Deactivated orphaned schedule %s", sched.id)
                        continue

                    next_run = calculate_next_run(sched.cron_expression)
                    if doc.status == JobStatus.COMPLETED and doc.parsing_result:
                        runner_id = await _resolve_schedule_runner_id(db, doc, sched)
                        job = AuditJob(
                            document_id=sched.document_id,
                            framework_id=sched.framework_id,
                            status=JobStatus.PENDING,
                            run_by_id=runner_id,
                        )
                        db.add(job)
                        await db.flush()
                        dispatched += 1

                        if is_celery_eager():
                            jobs_to_run_eager.append(job.id)
                        else:
                            jobs_to_run_celery.append(job.id)

                    sched.next_run_at = next_run
                    db.add(sched)
                except ValueError as cron_err:
                    sched.is_active = False
                    db.add(sched)
                    logger.warning("Deactivated schedule %s due to invalid cron expression: %s", sched.id, cron_err)
                except Exception as sched_err:
                    logger.warning("Skipped schedule %s due to error: %s", sched.id, sanitize_error_message(str(sched_err)))

            await db.commit()

            for job_id in jobs_to_run_celery:
                try:
                    run_audit_job_task.delay(job_id)
                except Exception as enqueue_err:
                    logger.warning(f"Celery enqueue failed for scheduled job {job_id}; running eagerly: {enqueue_err}")
                    _track_task(async_run_audit_job(job_id))

            for job_id in jobs_to_run_eager:
                _track_task(async_run_audit_job(job_id))

        return dispatched
    finally:
        if lock_token and not redis_recently_offline():
            try:
                r = get_redis_client()
                await r.eval(
                    "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end",
                    1,
                    lock_key,
                    lock_token,
                )
                mark_redis_online()
            except Exception:
                mark_redis_offline()


async def async_process_document(document_id: int):
    logger.info(f"Worker task started: Parsing document {document_id}")

    async with async_session_maker() as session:
        claim = await session.execute(
            update(Document)
            .where(Document.id == document_id, Document.status == JobStatus.PENDING)
            .values(status=JobStatus.PROCESSING)
        )
        if not claim.rowcount:
            existing = await session.get(Document, document_id)
            if not existing:
                logger.error(f"Document {document_id} not found in database.")
            else:
                logger.info(f"Document {document_id} already claimed/processed (status={existing.status}).")
            await session.rollback()
            return False
        await session.commit()

        document = await session.get(Document, document_id)
        if not document:
            return False

        try:
            parser = ContractParser()
            manifest = await asyncio.to_thread(parser.parse_document, document.file_path)

            document.parsing_result = manifest
            await session.commit()

            chunker = SemanticChunker(target_chunk_size=400, overlap=50)
            chunks = await asyncio.to_thread(chunker.chunk_document, manifest)

            dense_retriever = DenseRetriever(qdrant_url=settings.QDRANT_URL, ollama_base_url=settings.OLLAMA_BASE_URL)
            await dense_retriever.index_chunks(document.id, chunks)

            document.status = JobStatus.COMPLETED
            await session.commit()
            logger.info(f"Worker task completed: Document {document_id} fully indexed.")
            return True

        except Exception as e:
            logger.error(f"Worker parser failure for document {document_id}: {str(e)}", exc_info=True)
            try:
                await session.rollback()
                doc_reload = await session.get(Document, document_id)
                if doc_reload:
                    doc_reload.status = JobStatus.FAILED
                    await session.commit()
            except Exception as db_exc:
                logger.error(f"Failed to record parser failure in DB: {str(db_exc)}")
            return False


async def async_run_audit_job(audit_job_id: int, raise_on_llm_error: bool = False):
    logger.info(f"Worker task started: Running audit job {audit_job_id}")
    wall_t0 = time.monotonic()
    total_steps = 3
    last_step = 1
    failure_to_notify: Optional[str] = None
    audit_succeeded = False

    async with async_session_maker() as session:
        claim = await session.execute(
            update(AuditJob)
            .where(AuditJob.id == audit_job_id, AuditJob.status == JobStatus.PENDING)
            .values(status=JobStatus.PROCESSING, error_message=None)
        )
        if not claim.rowcount:
            existing = await session.get(AuditJob, audit_job_id)
            if not existing:
                logger.error(f"AuditJob {audit_job_id} not found.")
            else:
                logger.info(f"AuditJob {audit_job_id} already claimed/processed (status={existing.status}).")
            await session.rollback()
            return False
        await session.commit()

        job = await session.get(AuditJob, audit_job_id)
        if not job:
            return False

        try:
            doc_result = await session.execute(select(Document).where(Document.id == job.document_id))
            document = doc_result.scalar_one_or_none()

            fw_result = await session.execute(select(ComplianceFramework).where(ComplianceFramework.id == job.framework_id))
            framework = fw_result.scalar_one_or_none()

            if not document or not framework:
                raise ValueError("Associated document or compliance framework missing.")

            if not document.parsing_result:
                raise ValueError("Document has not been processed/parsed yet.")

            rules = framework.rules or []
            total_steps = max(len(rules) + 2, 3)
            last_step = 1
            await _publish_job_progress(
                job.id,
                step=1,
                total=total_steps,
                status_str="PROCESSING",
                message="Preparing semantic chunks & hybrid search indices...",
            )

            chunker = SemanticChunker(target_chunk_size=400, overlap=50)
            chunks = await asyncio.to_thread(chunker.chunk_document, document.parsing_result)

            dense_retriever = DenseRetriever(qdrant_url=settings.QDRANT_URL, ollama_base_url=settings.OLLAMA_BASE_URL)
            if not await dense_retriever.is_indexed_in_qdrant(document.id) and not dense_retriever.has_cached_document(document.id):
                await dense_retriever.index_chunks(document.id, chunks)

            sparse_retriever = BM25Retriever(chunks)
            hybrid_search = HybridSearchEngine(dense_retriever)

            sem = asyncio.Semaphore(settings.AUDIT_CONCURRENCY)
            progress_lock = asyncio.Lock()
            completed_rules = 0

            async def _audit_single_rule(idx: int, rule: dict):
                nonlocal completed_rules, last_step
                rule_id = rule.get("rule_id")
                query = f"{rule.get('title')}: {rule.get('description')}"
                async with sem:
                    context = await hybrid_search.retrieve(
                        document.id,
                        chunks,
                        query,
                        top_k=3,
                        sparse_retriever=sparse_retriever,
                    )
                    rule_auditor = LLMAuditor(
                        ollama_base_url=settings.OLLAMA_BASE_URL,
                        model_name=settings.OLLAMA_MODEL,
                        provider=settings.LLM_PROVIDER,
                    )
                    audit_output = await rule_auditor.audit_rule(rule, context)
                    rule_telemetry = dict(rule_auditor.last_telemetry)

                async with progress_lock:
                    completed_rules += 1
                    last_step = min(completed_rules + 1, total_steps - 1)
                    await _publish_job_progress(
                        job.id,
                        step=last_step,
                        total=total_steps,
                        status_str="PROCESSING",
                        message=f"Audited rule {completed_rules}/{len(rules)}: {rule_id or rule.get('title')}",
                    )
                return idx, rule, context, audit_output, rule_telemetry

            rule_tasks = [asyncio.create_task(_audit_single_rule(idx, rule)) for idx, rule in enumerate(rules)]
            try:
                rule_results = await asyncio.gather(*rule_tasks)
            except BaseException:
                for task in rule_tasks:
                    if not task.done():
                        task.cancel()
                await asyncio.gather(*rule_tasks, return_exceptions=True)
                raise
            rule_results.sort(key=lambda item: item[0])

            questions = []
            retrieved_contexts = []
            answers = []
            total_tokens = 0
            total_llm_ms = 0.0
            total_applicable = 0
            compliant_count = 0

            for _, rule, context, audit_output, rule_telemetry in rule_results:
                rule_id = rule.get("rule_id")
                total_tokens += int(rule_telemetry.get("tokens", 0))
                total_llm_ms += float(rule_telemetry.get("latency_ms", 0.0))
                status_enum = FindingStatus(audit_output.status)

                if status_enum != FindingStatus.NOT_APPLICABLE:
                    total_applicable += 1
                    if status_enum == FindingStatus.COMPLIANT:
                        compliant_count += 1

                finding = AuditFinding(
                    audit_job_id=job.id,
                    rule_id=rule_id,
                    status=status_enum,
                    clause_text=audit_output.clause_text,
                    page_number=audit_output.page_number,
                    explanation=audit_output.explanation,
                    remediation=audit_output.remediation,
                    severity=Severity(audit_output.severity),
                )
                session.add(finding)

                questions.append(rule.get("description"))
                retrieved_contexts.append([c["text"] for c in context])
                answers.append(audit_output.explanation)

            compliance_score = (compliant_count / total_applicable * 100.0) if total_applicable > 0 else 100.0
            job.score = round(compliance_score, 2)
            job.telemetry = {
                "provider": settings.LLM_PROVIDER.lower(),
                "model": settings.OLLAMA_MODEL,
                "rules_evaluated": len(rules),
                "total_tokens": total_tokens,
                "total_llm_ms": round(total_llm_ms, 2),
                "wall_clock_ms": round((time.monotonic() - wall_t0) * 1000.0, 2),
                "concurrency": settings.AUDIT_CONCURRENCY,
            }

            last_step = total_steps - 1
            await _publish_job_progress(
                job.id,
                step=last_step,
                total=total_steps,
                status_str="PROCESSING",
                message="Computing Ragas quality metrics...",
            )

            evaluator = AuditEvaluator(
                settings.OLLAMA_BASE_URL,
                model_name=settings.OLLAMA_MODEL,
                provider=settings.LLM_PROVIDER,
            )
            eval_scores = await evaluator.evaluate_audit(
                audit_job_id=job.id,
                questions=questions,
                retrieved_contexts=retrieved_contexts,
                answers=answers,
            )
            job.eval_result = eval_scores

            job.status = JobStatus.COMPLETED
            job.completed_at = utc_now()
            await session.commit()

            await _publish_job_progress(
                job.id,
                step=total_steps,
                total=total_steps,
                status_str="COMPLETED",
                message="Audit complete.",
                done=True,
                score=job.score,
            )
            audit_succeeded = True
            logger.info(f"Worker task completed: Audit job {audit_job_id} scored {job.score}%.")

        except LLMInferenceError as e:
            safe_err = sanitize_error_message(str(e))
            logger.warning(f"Retryable LLM inference failure on job {audit_job_id}: {safe_err}")
            await session.rollback()
            if raise_on_llm_error:
                # Return job to PENDING so Celery's retry can atomically re-claim it.
                reset_job = await session.get(AuditJob, audit_job_id)
                if reset_job:
                    reset_job.status = JobStatus.PENDING
                    reset_job.error_message = safe_err
                    await session.commit()
                raise
            try:
                job_reload = await session.get(AuditJob, audit_job_id)
                if job_reload:
                    job_reload.status = JobStatus.FAILED
                    job_reload.error_message = safe_err
                    job_reload.completed_at = utc_now()
                    await session.commit()
                    fail_step = max(last_step, total_steps)
                    await _publish_job_progress(
                        job_reload.id,
                        step=fail_step,
                        total=fail_step,
                        status_str="FAILED",
                        message=f"Audit job failed: {safe_err}",
                        done=True,
                    )
                    failure_to_notify = safe_err
            except Exception as db_exc:
                logger.error(f"Failed to record LLM failure in DB: {sanitize_error_message(str(db_exc))}")

        except Exception as e:
            safe_err = sanitize_error_message(str(e))
            logger.error(f"Worker audit job failure for job {audit_job_id}: {safe_err}", exc_info=True)
            try:
                await session.rollback()
                job_reload = await session.get(AuditJob, audit_job_id)
                if job_reload:
                    job_reload.status = JobStatus.FAILED
                    job_reload.error_message = safe_err
                    job_reload.completed_at = utc_now()
                    await session.commit()
                    fail_step = max(last_step, total_steps)
                    await _publish_job_progress(
                        job_reload.id,
                        step=fail_step,
                        total=fail_step,
                        status_str="FAILED",
                        message=f"Audit job failed: {safe_err}",
                        done=True,
                    )
                    failure_to_notify = safe_err
            except Exception as db_exc:
                logger.error(f"Failed to record audit job failure in DB: {sanitize_error_message(str(db_exc))}")

    # Dispatch external notifications only after the DB session has been closed cleanly.
    if audit_succeeded:
        await notify_audit_completion(audit_job_id)
        return True
    if failure_to_notify is not None:
        await notify_audit_completion(audit_job_id, failed=True, error_msg=failure_to_notify)
    return False


async def notify_audit_completion(
    job_id: int,
    session: Optional[AsyncSession] = None,
    failed: bool = False,
    error_msg: str = "",
):
    """Send org-configured Slack Webhook alerts and SMTP HTML emails upon job completion."""
    try:
        async def _load_notification_context(db: AsyncSession):
            job_row = (await db.execute(select(AuditJob).where(AuditJob.id == job_id))).scalar_one_or_none()
            if not job_row:
                return None
            doc_row = (await db.execute(select(Document).where(Document.id == job_row.document_id))).scalar_one_or_none()
            fw_row = (await db.execute(select(ComplianceFramework).where(ComplianceFramework.id == job_row.framework_id))).scalar_one_or_none()
            user_row = (await db.execute(select(User).where(User.id == job_row.run_by_id))).scalar_one_or_none()
            org_row = (
                (await db.execute(select(Organization).where(Organization.id == doc_row.organization_id))).scalar_one_or_none()
                if doc_row
                else None
            )
            return {
                "job_id": job_row.id,
                "score": job_row.score,
                "eval_result": job_row.eval_result,
                "doc_name": doc_row.name if doc_row else f"Document #{job_row.document_id}",
                "fw_name": fw_row.name if fw_row else f"Framework #{job_row.framework_id}",
                "user_name": user_row.full_name if user_row else "Auditor",
                "user_email": (
                    org_row.notification_email
                    if org_row and org_row.notification_email
                    else (user_row.email if user_row and user_row.is_active else None)
                ),
                "notify_on_complete": org_row.notify_on_complete if org_row is not None else True,
                "webhook_url": (
                    org_row.slack_webhook_url
                    if org_row and org_row.slack_webhook_url
                    else settings.SLACK_WEBHOOK_URL
                ),
            }

        if session is not None:
            ctx = await _load_notification_context(session)
        else:
            async with async_session_maker() as read_db:
                ctx = await _load_notification_context(read_db)

        if not ctx or ctx["notify_on_complete"] is False:
            return

        doc_name = ctx["doc_name"]
        fw_name = ctx["fw_name"]
        user_email = ctx["user_email"]
        user_name = ctx["user_name"]
        score = ctx["score"]
        eval_result = ctx["eval_result"]

        status_text = "FAILED" if failed else "COMPLETED"
        score_text = f"{score}%" if (score is not None and not failed) else "N/A"

        webhook_url = ctx["webhook_url"]
        if webhook_url:
            color = "#ef4444" if failed else ("#10b981" if (score or 0.0) >= 80 else "#f59e0b")
            slack_payload = {
                "attachments": [
                    {
                        "color": color,
                        "title": f"Compliance Audit {status_text}: {doc_name}",
                        "text": f"Audit Job #{ctx['job_id']} has completed.",
                        "fields": [
                            {"title": "Document", "value": doc_name, "short": True},
                            {"title": "Framework", "value": fw_name, "short": True},
                            {"title": "Compliance Score", "value": score_text, "short": True},
                            {"title": "Audited By", "value": user_name, "short": True},
                        ],
                    }
                ]
            }
            if failed:
                slack_payload["attachments"][0]["fields"].append(
                    {"title": "Error Message", "value": error_msg or "Unknown error", "short": False}
                )
            elif eval_result:
                f_score = eval_result.get("faithfulness", 0.0)
                r_score = eval_result.get("answer_relevance", 0.0)
                slack_payload["attachments"][0]["fields"].append(
                    {"title": "Ragas Quality Metrics", "value": f"Faithfulness: {f_score:.2f} | Relevance: {r_score:.2f}", "short": False}
                )

            try:
                await post_json_pinned_https(webhook_url, slack_payload, timeout=5.0)
                logger.info(f"Slack webhook dispatched successfully for job {job_id}")
            except Exception as se:
                logger.warning(f"Failed to send Slack webhook for job {job_id}: {sanitize_error_message(str(se))}")

        if settings.SMTP_HOST and user_email:
            msg = MIMEMultipart("alternative")
            msg["Subject"] = f"[AegisPact.AI] Compliance Audit {status_text} - {doc_name}"
            msg["From"] = settings.SMTP_FROM
            msg["To"] = user_email

            safe_user = html.escape(user_name)
            safe_doc = html.escape(doc_name)
            safe_fw = html.escape(fw_name)
            safe_error = html.escape(error_msg or "")

            html_content = f"""
            <html>
            <body style="font-family: Arial, sans-serif; background-color: #f8fafc; color: #1e293b; padding: 20px;">
                <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 30px;">
                    <div style="border-bottom: 2px solid #6366f1; padding-bottom: 15px; margin-bottom: 20px;">
                        <h2 style="color: #6366f1; margin: 0;">AegisPact.AI Scorecard</h2>
                        <span style="font-size: 12px; color: #64748b;">Automated Compliance Audit Report</span>
                    </div>
                    <p>Dear {safe_user},</p>
                    <p>Your contract compliance audit job has finished with status <strong>{status_text}</strong>.</p>
                    <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
                        <tr style="background: #f1f5f9;">
                            <td style="padding: 10px; font-weight: bold; border: 1px solid #cbd5e1;">Audit Job ID</td>
                            <td style="padding: 10px; border: 1px solid #cbd5e1;">#{ctx['job_id']}</td>
                        </tr>
                        <tr>
                            <td style="padding: 10px; font-weight: bold; border: 1px solid #cbd5e1;">Document Name</td>
                            <td style="padding: 10px; border: 1px solid #cbd5e1;">{safe_doc}</td>
                        </tr>
                        <tr style="background: #f1f5f9;">
                            <td style="padding: 10px; font-weight: bold; border: 1px solid #cbd5e1;">Policy Framework</td>
                            <td style="padding: 10px; border: 1px solid #cbd5e1;">{safe_fw}</td>
                        </tr>
                        <tr>
                            <td style="padding: 10px; font-weight: bold; border: 1px solid #cbd5e1; color: #6366f1; font-size: 16px;">Compliance Score</td>
                            <td style="padding: 10px; border: 1px solid #cbd5e1; font-weight: bold; font-size: 16px; color: #6366f1;">{score_text}</td>
                        </tr>
                    </table>
            """

            if failed:
                html_content += f"""
                    <div style="background: #fff1f2; border: 1px solid #ffe4e6; border-radius: 6px; padding: 15px; margin-top: 15px; color: #e11d48;">
                        <strong>Audit Failure Error:</strong><br/>
                        <code style="font-size: 13px;">{safe_error}</code>
                    </div>
                """
            elif eval_result:
                f_score = eval_result.get("faithfulness", 0.0)
                r_score = eval_result.get("answer_relevance", 0.0)
                c_recall = eval_result.get("context_recall", 0.0)
                html_content += f"""
                    <h3 style="color: #334155; border-top: 1px solid #e2e8f0; padding-top: 15px; margin-top: 20px;">MLOps Ragas Quality Metrics</h3>
                    <ul>
                        <li><strong>Faithfulness:</strong> {f_score * 100:.1f}%</li>
                        <li><strong>Answer Relevance:</strong> {r_score * 100:.1f}%</li>
                        <li><strong>Context Recall:</strong> {c_recall * 100:.1f}%</li>
                    </ul>
                """

            html_content += """
                    <p style="margin-top: 30px; font-size: 12px; color: #94a3b8; text-align: center; border-top: 1px solid #f1f5f9; padding-top: 15px;">
                        This is an automated notification from AegisPact.AI.
                    </p>
                </div>
            </body>
            </html>
            """

            msg.attach(MIMEText(html_content, "html"))

            def send_mail_sync():
                smtp_cls = smtplib.SMTP_SSL if settings.SMTP_PORT == 465 else smtplib.SMTP
                with smtp_cls(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10.0) as server:
                    server.ehlo()
                    if settings.SMTP_PORT != 465 and (settings.SMTP_PORT != 25 or settings.SMTP_REQUIRE_TLS):
                        try:
                            server.starttls()
                            server.ehlo()
                        except smtplib.SMTPNotSupportedError:
                            if settings.SMTP_REQUIRE_TLS:
                                raise RuntimeError("SMTP server does not support required STARTTLS encryption.")
                            logger.warning("SMTP server does not support STARTTLS; proceeding unencrypted.")
                    if settings.SMTP_USER and settings.SMTP_PASSWORD:
                        server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
                    server.sendmail(settings.SMTP_FROM, user_email, msg.as_string())

            try:
                await asyncio.to_thread(send_mail_sync)
                logger.info(f"HTML email notification sent successfully to {user_email} for job {job_id}")
            except Exception as ee:
                logger.warning(f"Failed to send email notification to {user_email} for job {job_id}: {str(ee)}")

    except Exception as exc:
        logger.error(f"Error executing notify_audit_completion for job {job_id}: {str(exc)}")
