import os
import html
import json
import asyncio
from concurrent.futures import ThreadPoolExecutor
import logging
import socket
from urllib.parse import urlparse
from celery import Celery
from celery.signals import worker_ready
from sqlmodel import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import async_session_maker, init_db
from app.models import Document, AuditJob, ComplianceFramework, AuditFinding, JobStatus, FindingStatus, Severity
from app.parser import ContractParser
from app.rag_engine import (
    SemanticChunker, BM25Retriever, DenseRetriever, HybridSearchEngine,
    LLMAuditor, LLMInferenceError, sanitize_error_message,
)
from app.evaluator import AuditEvaluator
from app.redis_pool import get_redis_client, redis_recently_offline, mark_redis_offline, mark_redis_online
from app.time_utils import utc_now

logger = logging.getLogger("contract_auditor.worker")

# Check if Redis is running
def check_redis_online(redis_url: str) -> bool:
    try:
        parsed = urlparse(redis_url)
        host = parsed.hostname or "localhost"
        port = parsed.port or 6379
        s = socket.create_connection((host, port), timeout=1.0)
        s.close()
        return True
    except Exception:
        return False

# Initialize Celery app
celery_app = Celery(
    "tasks",
    broker=settings.REDIS_URL,
    backend=settings.REDIS_URL
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
)

# Enable Eager Mode if explicitly configured or Redis is offline
if settings.CELERY_ALWAYS_EAGER or not check_redis_online(settings.REDIS_URL):
    logger.warning("Celery Eager Mode enabled (CELERY_ALWAYS_EAGER=True or Redis offline).")
    celery_app.conf.update(
        task_always_eager=True,
        task_eager_propagates=True
    )

# Persistent worker event loop for synchronous Celery worker processes
# (keeps asyncpg connection pools bound to one consistent loop across tasks)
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
    # Current thread already has a running event loop; run in isolated thread
    with ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(asyncio.run, coro).result()


@worker_ready.connect
def _on_worker_ready(**kwargs):
    try:
        run_async(init_db())
    except Exception as exc:
        logger.warning(f"Worker DB initialization skipped/failed: {exc}")

# ---------------------------------------------------------
# Celery Tasks
# ---------------------------------------------------------

@celery_app.task(name="app.worker.process_document_task")
def process_document_task(document_id: int):
    """
    Parses a PDF document asynchronously, extracts layout, and indexes chunks.
    """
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
    """
    Executes a compliance framework audit on a document.
    """
    allow_retry = (
        not self.request.called_directly
        and getattr(self.request, "retries", 0) < self.max_retries
    )
    return run_async(async_run_audit_job(audit_job_id, raise_on_llm_error=allow_retry))

# ---------------------------------------------------------
# Async Implementations
# ---------------------------------------------------------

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
    if not redis_recently_offline():
        try:
            r = get_redis_client()
            await r.setex(f"audit_progress:{job_id}", 3600, encoded)
            await r.publish(f"audit_stream:{job_id}", encoded)
            mark_redis_online()
        except Exception:
            mark_redis_offline()


async def async_process_document(document_id: int):
    logger.info(f"Worker task started: Parsing document {document_id}")
    
    async with async_session_maker() as session:
        result = await session.execute(select(Document).where(Document.id == document_id))
        document = result.scalar_one_or_none()
        if not document:
            logger.error(f"Document {document_id} not found in database.")
            return False

        try:
            document.status = JobStatus.PROCESSING
            await session.commit()

            # Stage A: Offload sync layout parsing to threadpool
            parser = ContractParser()
            manifest = await asyncio.to_thread(parser.parse_document, document.file_path)
            
            # Save parsing result (JSON manifest)
            document.parsing_result = manifest
            await session.commit()

            # Stage B: Offload semantic chunking & ingest embeddings
            chunker = SemanticChunker(target_chunk_size=400, overlap=50)
            chunks = await asyncio.to_thread(chunker.chunk_document, manifest)
            
            # Store in Vector DB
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
    
    async with async_session_maker() as session:
        # Load AuditJob with framework and document relations
        result = await session.execute(select(AuditJob).where(AuditJob.id == audit_job_id))
        job = result.scalar_one_or_none()
        if not job:
            logger.error(f"AuditJob {audit_job_id} not found.")
            return False

        try:
            job.status = JobStatus.PROCESSING
            job.error_message = None
            await session.commit()

            # Fetch associated document and framework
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
            await _publish_job_progress(
                job.id,
                step=1,
                total=total_steps,
                status_str="PROCESSING",
                message="Preparing semantic chunks & hybrid search indices...",
            )

            # Set up retrievers & LLM Auditor (avoid redundant re-indexing when already indexed)
            chunker = SemanticChunker(target_chunk_size=400, overlap=50)
            chunks = await asyncio.to_thread(chunker.chunk_document, document.parsing_result)

            dense_retriever = DenseRetriever(qdrant_url=settings.QDRANT_URL, ollama_base_url=settings.OLLAMA_BASE_URL)
            if not await dense_retriever.is_indexed_in_qdrant(document.id) and str(document.id) not in dense_retriever._mock_db:
                await dense_retriever.index_chunks(document.id, chunks)

            sparse_retriever = BM25Retriever(chunks)
            hybrid_search = HybridSearchEngine(dense_retriever)
            auditor = LLMAuditor(
                ollama_base_url=settings.OLLAMA_BASE_URL,
                model_name=settings.OLLAMA_MODEL,
                provider=settings.LLM_PROVIDER,
            )

            # Store details for evaluation and LLM telemetry
            questions = []
            retrieved_contexts = []
            answers = []
            total_tokens = 0
            total_llm_ms = 0.0

            findings = []
            total_applicable = 0
            compliant_count = 0

            for idx, rule in enumerate(rules, start=1):
                rule_id = rule.get("rule_id")
                query = f"{rule.get('title')}: {rule.get('description')}"

                await _publish_job_progress(
                    job.id,
                    step=min(idx + 1, total_steps - 1),
                    total=total_steps,
                    status_str="PROCESSING",
                    message=f"Auditing rule {idx}/{len(rules)}: {rule_id or rule.get('title')}...",
                )
                
                # Hybrid Search dense + sparse (shared job-scoped BM25)
                context = await hybrid_search.retrieve(
                    document.id,
                    chunks,
                    query,
                    top_k=3,
                    sparse_retriever=sparse_retriever,
                )
                
                # Run LLM Audit with constrained JSON
                audit_output = await auditor.audit_rule(rule, context)
                total_tokens += int(auditor.last_telemetry.get("tokens", 0))
                total_llm_ms += float(auditor.last_telemetry.get("latency_ms", 0.0))
                status_enum = FindingStatus(audit_output.status)
                
                # Exclude NOT_APPLICABLE from score denominator (matching override_finding)
                if status_enum != FindingStatus.NOT_APPLICABLE:
                    total_applicable += 1
                    if status_enum == FindingStatus.COMPLIANT:
                        compliant_count += 1
                
                # Create finding
                finding = AuditFinding(
                    audit_job_id=job.id,
                    rule_id=rule_id,
                    status=status_enum,
                    clause_text=audit_output.clause_text,
                    page_number=audit_output.page_number,
                    explanation=audit_output.explanation,
                    severity=Severity(audit_output.severity)
                )
                session.add(finding)
                findings.append(finding)

                # Collect for evaluator
                questions.append(rule.get("description"))
                retrieved_contexts.append([c["text"] for c in context])
                answers.append(audit_output.explanation)

            # Compute compliance score percentage
            compliance_score = (compliant_count / total_applicable * 100.0) if total_applicable > 0 else 100.0
            job.score = round(compliance_score, 2)
            job.telemetry = {
                "provider": auditor.provider,
                "model": auditor.model_name,
                "rules_evaluated": len(rules),
                "total_tokens": total_tokens,
                "total_llm_ms": round(total_llm_ms, 2),
            }

            await _publish_job_progress(
                job.id,
                step=total_steps - 1,
                total=total_steps,
                status_str="PROCESSING",
                message="Computing Ragas quality metrics...",
            )

            # Stage C: Evaluation (Ragas + Structured Logs)
            evaluator = AuditEvaluator(settings.OLLAMA_BASE_URL)
            eval_scores = await evaluator.evaluate_audit(
                audit_job_id=job.id,
                questions=questions,
                retrieved_contexts=retrieved_contexts,
                answers=answers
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
            
            # Send notification
            await notify_audit_completion(job.id, session)
            
            logger.info(f"Worker task completed: Audit job {audit_job_id} scored {job.score}%.")
            return True

        except LLMInferenceError as e:
            safe_err = sanitize_error_message(str(e))
            logger.warning(f"Retryable LLM inference failure on job {audit_job_id}: {safe_err}")
            await session.rollback()
            if raise_on_llm_error:
                raise
            try:
                job_reload = await session.get(AuditJob, audit_job_id)
                if job_reload:
                    job_reload.status = JobStatus.FAILED
                    job_reload.error_message = safe_err
                    job_reload.completed_at = utc_now()
                    await session.commit()
                    await _publish_job_progress(
                        job_reload.id,
                        step=1,
                        total=1,
                        status_str="FAILED",
                        message=f"Audit job failed: {safe_err}",
                        done=True,
                    )
                    await notify_audit_completion(job_reload.id, session, failed=True, error_msg=safe_err)
            except Exception as db_exc:
                logger.error(f"Failed to record LLM failure in DB: {sanitize_error_message(str(db_exc))}")
            return False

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
                    await _publish_job_progress(
                        job_reload.id,
                        step=1,
                        total=1,
                        status_str="FAILED",
                        message="Audit job failed.",
                        done=True,
                    )
                    # Send failure notification
                    await notify_audit_completion(job_reload.id, session, failed=True, error_msg=safe_err)
            except Exception as db_exc:
                logger.error(f"Failed to record audit job failure in DB: {sanitize_error_message(str(db_exc))}")
            return False


import smtplib
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
import httpx
from app.models import User, ComplianceFramework

async def notify_audit_completion(job_id: int, session: AsyncSession, failed: bool = False, error_msg: str = ""):
    """Send Slack Webhook alerts and SMTP HTML emails to user upon Celery job completion."""
    try:
        stmt = select(AuditJob).where(AuditJob.id == job_id)
        job = (await session.execute(stmt)).scalar_one_or_none()
        if not job:
            return
            
        doc_stmt = select(Document).where(Document.id == job.document_id)
        doc = (await session.execute(doc_stmt)).scalar_one_or_none()
        
        fw_stmt = select(ComplianceFramework).where(ComplianceFramework.id == job.framework_id)
        fw = (await session.execute(fw_stmt)).scalar_one_or_none()
        
        user_stmt = select(User).where(User.id == job.run_by_id)
        user = (await session.execute(user_stmt)).scalar_one_or_none()
        
        doc_name = doc.name if doc else f"Document #{job.document_id}"
        fw_name = fw.name if fw else f"Framework #{job.framework_id}"
        user_email = user.email if user else None
        user_name = user.full_name if user else "Auditor"
        
        status_text = "FAILED" if failed else "COMPLETED"
        score_text = f"{job.score}%" if (job.score is not None and not failed) else "N/A"
        
        # 1. Slack Webhook Dispatch
        if settings.SLACK_WEBHOOK_URL:
            color = "#ef4444" if failed else ("#10b981" if (job.score or 0.0) >= 80 else "#f59e0b")
            slack_payload = {
                "attachments": [
                    {
                        "color": color,
                        "title": f"Compliance Audit {status_text}: {doc_name}",
                        "text": f"Audit Job #{job.id} has completed.",
                        "fields": [
                            {"title": "Document", "value": doc_name, "short": True},
                            {"title": "Framework", "value": fw_name, "short": True},
                            {"title": "Compliance Score", "value": score_text, "short": True},
                            {"title": "Audited By", "value": user_name, "short": True}
                        ]
                    }
                ]
            }
            if failed:
                slack_payload["attachments"][0]["fields"].append(
                    {"title": "Error Message", "value": error_msg or "Unknown error", "short": False}
                )
            elif job.eval_result:
                f_score = job.eval_result.get("faithfulness", 0.0)
                r_score = job.eval_result.get("answer_relevance", 0.0)
                slack_payload["attachments"][0]["fields"].append(
                    {"title": "Ragas Quality Metrics", "value": f"Faithfulness: {f_score:.2f} | Relevance: {r_score:.2f}", "short": False}
                )
            
            try:
                async with httpx.AsyncClient(timeout=5.0) as client:
                    await client.post(settings.SLACK_WEBHOOK_URL, json=slack_payload)
                    logger.info(f"Slack webhook dispatched successfully for job {job_id}")
            except Exception as se:
                logger.warning(f"Failed to send Slack webhook for job {job_id}: {str(se)}")

        # 2. SMTP Email Dispatch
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
                <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 30px; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1);">
                    <div style="border-bottom: 2px solid #6366f1; padding-bottom: 15px; margin-bottom: 20px;">
                        <h2 style="color: #6366f1; margin: 0;">🛡️ AegisPact.AI Scorecard</h2>
                        <span style="font-size: 12px; color: #64748b;">Automated Compliance Audit Report</span>
                    </div>
                    <p>Dear {safe_user},</p>
                    <p>Your contract compliance audit job has finished with status <strong>{status_text}</strong>.</p>
                    
                    <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
                        <tr style="background: #f1f5f9;">
                            <td style="padding: 10px; font-weight: bold; border: 1px solid #cbd5e1;">Audit Job ID</td>
                            <td style="padding: 10px; border: 1px solid #cbd5e1;">#{job.id}</td>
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
            elif job.eval_result:
                f_score = job.eval_result.get("faithfulness", 0.0)
                r_score = job.eval_result.get("answer_relevance", 0.0)
                c_recall = job.eval_result.get("context_recall", 0.0)
                html_content += f"""
                    <h3 style="color: #334155; border-top: 1px solid #e2e8f0; padding-top: 15px; margin-top: 20px;">📊 MLOps Ragas Quality Metrics</h3>
                    <ul>
                        <li><strong>Faithfulness:</strong> {f_score * 100:.1f}%</li>
                        <li><strong>Answer Relevance:</strong> {r_score * 100:.1f}%</li>
                        <li><strong>Context Recall:</strong> {c_recall * 100:.1f}%</li>
                    </ul>
                """
            
            html_content += """
                    <p style="margin-top: 30px; font-size: 12px; color: #94a3b8; text-align: center; border-top: 1px solid #f1f5f9; padding-top: 15px;">
                        This is an automated notification from AegisPact.AI. Please do not reply.
                    </p>
                </div>
            </body>
            </html>
            """
            
            msg.attach(MIMEText(html_content, "html"))
            
            def send_mail_sync():
                with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10.0) as server:
                    server.ehlo()
                    if settings.SMTP_PORT != 25:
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

