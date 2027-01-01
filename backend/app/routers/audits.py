import asyncio
import csv
import io
import json
from typing import AsyncGenerator, List, Optional

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Query,
    Request,
    Response,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from fastapi.responses import StreamingResponse
from jose import JWTError, jwt
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import delete, or_, select

from app.activity import record_activity
from app.auth import consume_stream_ticket, get_current_user, is_token_revoked, require_admin, require_auditor
from app.config import settings
from app.database import async_session_maker, get_db
from app.deps import csv_safe, limiter
from app.logger import get_logger
from app.models import (
    AuditFinding,
    AuditFindingOverride,
    AuditJob,
    AuditJobBatchCreate,
    AuditJobCreate,
    ComplianceFramework,
    Document,
    FindingStatus,
    JobStatus,
    OverrideAuditLog,
    User,
)
from app.pdf_generator import generate_comparison_pdf, generate_compliance_pdf
from app.redis_pool import get_redis_client, mark_redis_offline, mark_redis_online, redis_recently_offline
from app.streaming import audit_stream
from app.time_utils import utc_now
from app.worker import async_run_audit_job, is_celery_eager, run_audit_job_task

log = get_logger(__name__)
router = APIRouter(tags=["Audits"])


@router.post(
    "/audits/run",
    response_model=AuditJob,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Trigger an asynchronous RAG compliance audit job",
    description="Dispatches a Celery worker task to run the full Hybrid RAG audit pipeline and Ragas evaluation scorecard. Stream live progress at `WS /api/v1/ws/audit/{job_id}`.",
)
@limiter.limit("20/minute")
async def run_audit(
    request: Request,
    response: Response,
    background_tasks: BackgroundTasks,
    audit_data: AuditJobCreate,
    current_user: User = Depends(require_auditor),
    db: AsyncSession = Depends(get_db),
):
    doc_stmt = select(Document).where(
        Document.id == audit_data.document_id,
        Document.organization_id == current_user.organization_id,
    )
    doc = (await db.execute(doc_stmt)).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")

    fw_stmt = select(ComplianceFramework).where(
        ComplianceFramework.id == audit_data.framework_id,
        or_(
            ComplianceFramework.organization_id == current_user.organization_id,
            ComplianceFramework.organization_id.is_(None),
        ),
    )
    fw = (await db.execute(fw_stmt)).scalar_one_or_none()
    if not fw:
        raise HTTPException(status_code=404, detail="Compliance Framework not found")

    job = AuditJob(
        document_id=doc.id,
        framework_id=fw.id,
        status=JobStatus.PENDING,
        run_by_id=current_user.id,
    )
    db.add(job)
    await db.flush()
    await record_activity(
        db,
        organization_id=current_user.organization_id,
        actor_id=current_user.id,
        actor_email=current_user.email,
        action="audit.started",
        resource_type="audit_job",
        resource_id=job.id,
        detail=f"Started audit of '{doc.name}' against '{fw.name}'.",
        request=request,
    )
    await db.commit()
    await db.refresh(job)
    if is_celery_eager():
        background_tasks.add_task(async_run_audit_job, job.id)
    else:
        try:
            run_audit_job_task.delay(job.id)
        except Exception as enqueue_err:
            log.warning("celery_audit_enqueue_fallback", job_id=job.id, error=str(enqueue_err))
            background_tasks.add_task(async_run_audit_job, job.id)
    return job


@router.post(
    "/audits/batch",
    response_model=List[AuditJob],
    status_code=status.HTTP_202_ACCEPTED,
    summary="Trigger parallel compliance audits for multiple contracts",
    description="Fires asynchronous audit jobs for each provided contract. Returns metadata for all scheduled jobs.",
)
@limiter.limit("10/minute")
async def run_batch_audit(
    request: Request,
    response: Response,
    background_tasks: BackgroundTasks,
    batch_data: AuditJobBatchCreate,
    current_user: User = Depends(require_auditor),
    db: AsyncSession = Depends(get_db),
):
    fw_stmt = select(ComplianceFramework).where(
        ComplianceFramework.id == batch_data.framework_id,
        or_(
            ComplianceFramework.organization_id == current_user.organization_id,
            ComplianceFramework.organization_id.is_(None),
        ),
    )
    fw = (await db.execute(fw_stmt)).scalar_one_or_none()
    if not fw:
        raise HTTPException(status_code=404, detail="Compliance Framework not found")

    unique_doc_ids = list(dict.fromkeys(batch_data.document_ids))
    created_jobs = []
    for doc_id in unique_doc_ids:
        doc_stmt = select(Document).where(
            Document.id == doc_id,
            Document.organization_id == current_user.organization_id,
        )
        doc = (await db.execute(doc_stmt)).scalar_one_or_none()
        if not doc:
            log.warning("batch_audit_doc_ignored", doc_id=doc_id, reason="Not found or unauthorized")
            continue

        job = AuditJob(
            document_id=doc.id,
            framework_id=fw.id,
            status=JobStatus.PENDING,
            run_by_id=current_user.id,
        )
        db.add(job)
        created_jobs.append(job)

    if not created_jobs:
        raise HTTPException(status_code=400, detail="No valid documents found for batch audit.")

    await db.flush()
    await record_activity(
        db,
        organization_id=current_user.organization_id,
        actor_id=current_user.id,
        actor_email=current_user.email,
        action="audit.batch_started",
        resource_type="framework",
        resource_id=fw.id,
        detail=f"Dispatched {len(created_jobs)} batch audit jobs against '{fw.name}'.",
        request=request,
    )
    await db.commit()

    for job in created_jobs:
        await db.refresh(job)
        if is_celery_eager():
            background_tasks.add_task(async_run_audit_job, job.id)
        else:
            try:
                run_audit_job_task.delay(job.id)
            except Exception as enqueue_err:
                log.warning("celery_batch_enqueue_fallback", job_id=job.id, error=str(enqueue_err))
                background_tasks.add_task(async_run_audit_job, job.id)

    log.info("batch_audit_dispatched", count=len(created_jobs), framework_id=fw.id)
    return created_jobs


@router.get(
    "/audits",
    response_model=List[AuditJob],
    summary="List compliance audit jobs for the current organization",
)
async def list_audits(
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=100, ge=1, le=500),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    offset = (page - 1) * limit
    stmt = (
        select(AuditJob)
        .join(Document, AuditJob.document_id == Document.id)
        .where(Document.organization_id == current_user.organization_id)
        .order_by(AuditJob.started_at.desc(), AuditJob.id.desc())
        .offset(offset)
        .limit(limit)
    )
    return (await db.execute(stmt)).scalars().all()


@router.get(
    "/audits/compare",
    summary="Compare two audit jobs side-by-side",
)
@limiter.limit("30/minute")
async def compare_audits(
    request: Request,
    response: Response,
    job_a: int,
    job_b: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    ja = await db.get(AuditJob, job_a)
    jb = await db.get(AuditJob, job_b)
    if not ja or not jb:
        raise HTTPException(status_code=404, detail="One or both audit jobs not found")
    if ja.status != JobStatus.COMPLETED or jb.status != JobStatus.COMPLETED:
        raise HTTPException(
            status_code=409,
            detail="Both audit jobs must be COMPLETED before comparing scorecards.",
        )

    doc_a = await db.get(Document, ja.document_id)
    doc_b = await db.get(Document, jb.document_id)
    if (
        not doc_a
        or not doc_b
        or doc_a.organization_id != current_user.organization_id
        or doc_b.organization_id != current_user.organization_id
    ):
        raise HTTPException(status_code=403, detail="Not authorized")

    fw_a = await db.get(ComplianceFramework, ja.framework_id)
    fw_b = await db.get(ComplianceFramework, jb.framework_id)

    f_a = (await db.execute(select(AuditFinding).where(AuditFinding.audit_job_id == job_a))).scalars().all()
    f_b = (await db.execute(select(AuditFinding).where(AuditFinding.audit_job_id == job_b))).scalars().all()

    map_a = {f.rule_id: f for f in f_a}
    map_b = {f.rule_id: f for f in f_b}

    all_titles: dict[str, str] = {}
    ordered_rule_ids: list[str] = []
    for fw in (fw_a, fw_b):
        if fw and fw.rules:
            for r in fw.rules:
                r_id = r.get("rule_id")
                if r_id and r_id not in all_titles:
                    all_titles[r_id] = r.get("title", r_id)
                    ordered_rule_ids.append(r_id)
    for r_id in list(map_a.keys()) + list(map_b.keys()):
        if r_id not in all_titles:
            all_titles[r_id] = r_id
            ordered_rule_ids.append(r_id)

    comparison = []
    for r_id in ordered_rule_ids:
        fa = map_a.get(r_id)
        fb = map_b.get(r_id)

        status_a = fa.overridden_status if fa and fa.is_overridden and fa.overridden_status else (fa.status if fa else None)
        status_b = fb.overridden_status if fb and fb.is_overridden and fb.overridden_status else (fb.status if fb else None)
        expl_a = (
            fa.overridden_explanation
            if fa and fa.is_overridden and fa.overridden_explanation
            else (fa.explanation if fa else None)
        )
        expl_b = (
            fb.overridden_explanation
            if fb and fb.is_overridden and fb.overridden_explanation
            else (fb.explanation if fb else None)
        )

        comparison.append({
            "rule_id": r_id,
            "rule_title": all_titles.get(r_id, r_id),
            "verdict_a": status_a.value if status_a else None,
            "verdict_b": status_b.value if status_b else None,
            "explanation_a": expl_a,
            "explanation_b": expl_b,
            "remediation_a": fa.remediation if fa else None,
            "remediation_b": fb.remediation if fb else None,
            "clause_a": fa.clause_text if fa else None,
            "clause_b": fb.clause_text if fb else None,
            "page_a": fa.page_number if fa else None,
            "page_b": fb.page_number if fb else None,
        })

    def _eval_summary(job: AuditJob):
        if job.eval_result:
            return {
                "faithfulness": job.eval_result.get("faithfulness", 0.0),
                "answer_relevance": job.eval_result.get("answer_relevance", 0.0),
                "context_recall": job.eval_result.get("context_recall", 0.0),
                "eval_mode": job.eval_result.get("eval_mode"),
            }
        return None

    return {
        "job_a": {
            "id": ja.id,
            "score": ja.score,
            "document_name": doc_a.name,
            "framework_name": fw_a.name if fw_a else f"Framework #{ja.framework_id}",
            "completed_at": ja.completed_at,
            "eval_result": _eval_summary(ja),
        },
        "job_b": {
            "id": jb.id,
            "score": jb.score,
            "document_name": doc_b.name,
            "framework_name": fw_b.name if fw_b else f"Framework #{jb.framework_id}",
            "completed_at": jb.completed_at,
            "eval_result": _eval_summary(jb),
        },
        "findings_comparison": comparison,
    }


@router.get(
    "/audits/compare/pdf",
    summary="Download side-by-side comparative PDF audit report",
)
@limiter.limit("15/minute")
async def download_comparison_pdf(
    request: Request,
    response: Response,
    id_a: int = Query(...),
    id_b: int = Query(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    job_a = await db.get(AuditJob, id_a)
    job_b = await db.get(AuditJob, id_b)
    if not job_a or not job_b:
        raise HTTPException(status_code=404, detail="One or both audit jobs not found")
    if (
        job_a.status != JobStatus.COMPLETED
        or job_b.status != JobStatus.COMPLETED
        or job_a.score is None
        or job_b.score is None
    ):
        raise HTTPException(
            status_code=409,
            detail="Both audit jobs must be COMPLETED before exporting a comparison PDF.",
        )

    doc_a = await db.get(Document, job_a.document_id)
    doc_b = await db.get(Document, job_b.document_id)
    if not doc_a or not doc_b:
        raise HTTPException(status_code=404, detail="Underlying contracts not found")

    if doc_a.organization_id != current_user.organization_id or doc_b.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Unauthorized")

    fw_a = await db.get(ComplianceFramework, job_a.framework_id)
    fw_b = await db.get(ComplianceFramework, job_b.framework_id)
    if fw_a and fw_b and fw_a.id != fw_b.id:
        framework_name = f"{fw_a.name} vs {fw_b.name}"
    else:
        framework_name = fw_a.name if fw_a else (fw_b.name if fw_b else "Custom Framework")

    findings_a = (await db.execute(select(AuditFinding).where(AuditFinding.audit_job_id == id_a))).scalars().all()
    findings_b = (await db.execute(select(AuditFinding).where(AuditFinding.audit_job_id == id_b))).scalars().all()

    findings_a_map = {f.rule_id: f for f in findings_a}
    findings_b_map = {f.rule_id: f for f in findings_b}

    rules_titles: dict[str, str] = {}
    ordered_rule_ids: list[str] = []
    for fw in (fw_a, fw_b):
        if fw and fw.rules:
            for r in fw.rules:
                r_id = r.get("rule_id")
                if r_id and r_id not in rules_titles:
                    rules_titles[r_id] = r.get("title", r_id)
                    ordered_rule_ids.append(r_id)
    for r_id in list(findings_a_map.keys()) + list(findings_b_map.keys()):
        if r_id not in rules_titles:
            rules_titles[r_id] = r_id
            ordered_rule_ids.append(r_id)

    comparison = []
    for r_id in ordered_rule_ids:
        f_a = findings_a_map.get(r_id)
        f_b = findings_b_map.get(r_id)

        status_a = (
            f_a.overridden_status if f_a and f_a.is_overridden and f_a.overridden_status
            else (f_a.status if f_a else FindingStatus.NOT_APPLICABLE)
        )
        status_b = (
            f_b.overridden_status if f_b and f_b.is_overridden and f_b.overridden_status
            else (f_b.status if f_b else FindingStatus.NOT_APPLICABLE)
        )

        comparison.append({
            "rule_id": r_id,
            "rule_title": rules_titles.get(r_id, r_id),
            "verdict_a": status_a.value,
            "verdict_b": status_b.value,
            "clause_a": f_a.clause_text if f_a else None,
            "clause_b": f_b.clause_text if f_b else None,
            "page_a": f_a.page_number if f_a else None,
            "page_b": f_b.page_number if f_b else None,
            "explanation_a": (
                f_a.overridden_explanation
                if f_a and f_a.is_overridden and f_a.overridden_explanation
                else (f_a.explanation if f_a else "No audit findings registered.")
            ),
            "explanation_b": (
                f_b.overridden_explanation
                if f_b and f_b.is_overridden and f_b.overridden_explanation
                else (f_b.explanation if f_b else "No audit findings registered.")
            ),
        })

    pdf_bytes = await asyncio.to_thread(
        generate_comparison_pdf,
        job_a=job_a,
        job_b=job_b,
        doc_a_name=doc_a.name,
        doc_b_name=doc_b.name,
        framework_name=framework_name,
        comparison_findings=comparison,
        auditor_name=current_user.full_name,
    )

    return StreamingResponse(
        io.BytesIO(pdf_bytes),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="aegispact-comparison-{id_a}-to-{id_b}.pdf"'},
    )


@router.get(
    "/audits/export",
    summary="Export compliance audit logs as CSV (streaming, capped at 5000 rows)",
)
@limiter.limit("10/minute")
async def export_audits_csv(
    request: Request,
    response: Response,
    limit: int = Query(default=1000, ge=1, le=5000),
    current_user: User = Depends(get_current_user),
):
    org_id = current_user.organization_id

    async def _csv_stream() -> AsyncGenerator[bytes, None]:
        header_buf = io.StringIO()
        csv.writer(header_buf).writerow([
            "Audit Job ID", "Contract Name", "Compliance Framework",
            "Audit Status", "Compliance Score (%)", "Eval Mode",
            "Ragas Faithfulness (%)", "Ragas Answer Relevance (%)",
            "Ragas Context Recall (%)", "Error Message", "Triggered At",
        ])
        yield header_buf.getvalue().encode("utf-8")

        batch_size = 250
        emitted = 0
        offset = 0
        while emitted < limit:
            take = min(batch_size, limit - emitted)
            async with async_session_maker() as db:
                stmt = (
                    select(AuditJob, Document, ComplianceFramework)
                    .join(Document, AuditJob.document_id == Document.id)
                    .join(ComplianceFramework, AuditJob.framework_id == ComplianceFramework.id)
                    .where(Document.organization_id == org_id)
                    .order_by(AuditJob.started_at.desc(), AuditJob.id.desc())
                    .offset(offset)
                    .limit(take)
                )
                rows = (await db.execute(stmt)).all()
            if not rows:
                break

            buf = io.StringIO()
            writer = csv.writer(buf)
            for job, doc, fw in rows:
                faithfulness = job.eval_result.get("faithfulness", 0.0) if job.eval_result else 0.0
                relevance = job.eval_result.get("answer_relevance", 0.0) if job.eval_result else 0.0
                recall = job.eval_result.get("context_recall", 0.0) if job.eval_result else 0.0
                eval_mode = job.eval_result.get("eval_mode", "") if job.eval_result else ""

                writer.writerow([
                    job.id,
                    csv_safe(doc.name),
                    csv_safe(fw.name),
                    job.status.value,
                    f"{job.score:.2f}" if job.score is not None else "N/A",
                    csv_safe(eval_mode),
                    f"{faithfulness * 100:.0f}" if faithfulness else "0",
                    f"{relevance * 100:.0f}" if relevance else "0",
                    f"{recall * 100:.0f}" if recall else "0",
                    csv_safe(job.error_message or ""),
                    job.started_at.strftime("%Y-%m-%d %H:%M:%S"),
                ])
            yield buf.getvalue().encode("utf-8")
            emitted += len(rows)
            offset += len(rows)
            if len(rows) < take:
                break

    return StreamingResponse(
        _csv_stream(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="aegispact-compliance-logs.csv"'},
    )


@router.get(
    "/audits/{id}",
    response_model=AuditJob,
    summary="Get audit job status",
)
@limiter.limit("60/minute")
async def get_audit_status(
    request: Request,
    response: Response,
    id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    job = (await db.execute(select(AuditJob).where(AuditJob.id == id))).scalar_one_or_none()
    if not job:
        raise HTTPException(status_code=404, detail="Audit Job not found")

    doc_stmt = select(Document).where(
        Document.id == job.document_id,
        Document.organization_id == current_user.organization_id,
    )
    doc = (await db.execute(doc_stmt)).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=403, detail="Not authorized to access this audit job")
    return job


@router.post(
    "/audits/{id}/retry",
    response_model=AuditJob,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Retry a completed or failed audit job",
)
@limiter.limit("20/minute")
async def retry_audit_job(
    request: Request,
    response: Response,
    id: int,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(require_auditor),
    db: AsyncSession = Depends(get_db),
):
    job = await db.get(AuditJob, id)
    if not job:
        raise HTTPException(status_code=404, detail="Audit Job not found")

    doc = await db.get(Document, job.document_id)
    if not doc or doc.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Not authorized to retry this audit job")

    if job.status in (JobStatus.PENDING, JobStatus.PROCESSING):
        raise HTTPException(status_code=400, detail="Cannot retry an active audit job.")

    has_overrides = (
        await db.execute(select(OverrideAuditLog.id).where(OverrideAuditLog.audit_job_id == id))
    ).scalars().first() is not None

    # Preserve completed scorecards and immutable OverrideAuditLog trails by spawning a new AuditJob.
    if job.status == JobStatus.COMPLETED or has_overrides:
        new_job = AuditJob(
            document_id=job.document_id,
            framework_id=job.framework_id,
            status=JobStatus.PENDING,
            run_by_id=current_user.id,
        )
        db.add(new_job)
        await db.flush()
        await record_activity(
            db,
            organization_id=current_user.organization_id,
            actor_id=current_user.id,
            actor_email=current_user.email,
            action="audit.retried",
            resource_type="audit_job",
            resource_id=new_job.id,
            detail=f"Re-ran audit job #{job.id} as new job #{new_job.id} (preserving history).",
            request=request,
        )
        await db.commit()
        await db.refresh(new_job)
        target_job = new_job
    else:
        # Atomically claim FAILED job retry to prevent concurrent duplicate dispatches.
        reset_res = await db.execute(
            update(AuditJob)
            .where(AuditJob.id == id, AuditJob.status == JobStatus.FAILED)
            .values(
                status=JobStatus.PENDING,
                score=0.0,
                eval_result=None,
                error_message=None,
                telemetry=None,
                started_at=utc_now(),
                completed_at=None,
                run_by_id=current_user.id,
            )
        )
        if not reset_res.rowcount:
            await db.rollback()
            raise HTTPException(status_code=409, detail="Audit job state changed concurrently; retry aborted.")
        await db.execute(delete(AuditFinding).where(AuditFinding.audit_job_id == id))
        await record_activity(
            db,
            organization_id=current_user.organization_id,
            actor_id=current_user.id,
            actor_email=current_user.email,
            action="audit.retried",
            resource_type="audit_job",
            resource_id=id,
            detail=f"Retried failed audit job #{id}.",
            request=request,
        )
        await db.commit()
        target_job = await db.get(AuditJob, id)
        await db.refresh(target_job)

    if not redis_recently_offline():
        try:
            r = get_redis_client()
            await r.delete(f"audit_progress:{target_job.id}")
            mark_redis_online()
        except Exception:
            mark_redis_offline()

    if is_celery_eager():
        background_tasks.add_task(async_run_audit_job, target_job.id)
    else:
        try:
            run_audit_job_task.delay(target_job.id)
        except Exception as enqueue_err:
            log.warning("celery_retry_enqueue_fallback", job_id=target_job.id, error=str(enqueue_err))
            background_tasks.add_task(async_run_audit_job, target_job.id)
    return target_job


@router.delete(
    "/audits/{id}",
    summary="Delete an audit job and its findings (Admin only)",
)
async def delete_audit_job(
    id: int,
    request: Request,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    job = await db.get(AuditJob, id)
    if not job:
        raise HTTPException(status_code=404, detail="Audit Job not found")

    doc = await db.get(Document, job.document_id)
    if not doc or doc.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Not authorized to delete this audit job")

    if job.status in (JobStatus.PENDING, JobStatus.PROCESSING):
        raise HTTPException(status_code=409, detail="Cannot delete an active PENDING or PROCESSING audit job.")

    await db.execute(delete(OverrideAuditLog).where(OverrideAuditLog.audit_job_id == id))
    await db.execute(delete(AuditFinding).where(AuditFinding.audit_job_id == id))
    await db.delete(job)
    await record_activity(
        db,
        organization_id=current_user.organization_id,
        actor_id=current_user.id,
        actor_email=current_user.email,
        action="audit.deleted",
        resource_type="audit_job",
        resource_id=id,
        detail=f"Deleted audit job #{id} for '{doc.name}'.",
        request=request,
    )
    await db.commit()
    return {"status": "success", "message": f"Audit job #{id} deleted successfully."}


@router.get(
    "/audits/{id}/findings",
    summary="Get compliance findings for a completed audit",
)
@limiter.limit("60/minute")
async def get_audit_findings(
    request: Request,
    response: Response,
    id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    job = (await db.execute(select(AuditJob).where(AuditJob.id == id))).scalar_one_or_none()
    if not job:
        raise HTTPException(status_code=404, detail="Audit Job not found")

    doc_stmt = select(Document).where(
        Document.id == job.document_id,
        Document.organization_id == current_user.organization_id,
    )
    doc = (await db.execute(doc_stmt)).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=403, detail="Not authorized to access this audit job")

    findings = (await db.execute(select(AuditFinding).where(AuditFinding.audit_job_id == job.id))).scalars().all()
    fw = (await db.execute(select(ComplianceFramework).where(ComplianceFramework.id == job.framework_id))).scalar_one_or_none()
    rules_map = {
        r.get("rule_id"): r.get("title", r.get("rule_id"))
        for r in (fw.rules if fw and fw.rules else [])
        if isinstance(r, dict) and r.get("rule_id")
    }

    enriched = []
    for f in findings:
        current_status = f.overridden_status if f.is_overridden and f.overridden_status else f.status
        enriched.append({
            "id": f.id,
            "audit_job_id": f.audit_job_id,
            "rule_id": f.rule_id,
            "rule_title": rules_map.get(f.rule_id, f.rule_id),
            "verdict": current_status.value,
            "explanation": f.explanation,
            "remediation": f.remediation,
            "clause_text": f.clause_text,
            "page_number": f.page_number,
            "severity": f.severity.value,
            "is_overridden": f.is_overridden,
            "overridden_status": f.overridden_status.value if f.overridden_status else None,
            "overridden_explanation": f.overridden_explanation,
        })
    return enriched


@router.get(
    "/audits/{id}/stream",
    summary="Stream audit job progress via Server-Sent Events (SSE)",
    description="Connect to receive real-time progress events from the Celery worker. Authenticates via Authorization Bearer header or single-use ?ticket=.",
)
@limiter.limit("30/minute")
async def stream_audit_progress(
    id: int,
    request: Request,
    response: Response,
    ticket: Optional[str] = Query(default=None, description="Short-lived stream ticket from POST /auth/stream-ticket"),
    token: Optional[str] = Query(default=None, description="Deprecated Bearer JWT (non-production opt-in only)"),
):
    auth_header = request.headers.get("Authorization", "")
    user_id: Optional[int] = None
    token_ver: Optional[int] = None

    if auth_header.lower().startswith("bearer "):
        raw_token = auth_header.split(" ", 1)[1].strip()
        try:
            payload = jwt.decode(raw_token, settings.JWT_SECRET, algorithms=[settings.JWT_ALGORITHM])
            email: Optional[str] = payload.get("sub")
            user_id = payload.get("user_id")
            token_type: Optional[str] = payload.get("type")
            jti: Optional[str] = payload.get("jti")
            token_ver = payload.get("tv")
            if email is None or user_id is None or token_type != "access" or token_ver is None or await is_token_revoked(jti):
                raise HTTPException(status_code=401, detail="Could not validate credentials")
        except JWTError:
            raise HTTPException(status_code=401, detail="Could not validate credentials")
    elif ticket:
        ticket_data = await consume_stream_ticket(ticket, id)
        if not ticket_data:
            raise HTTPException(status_code=401, detail="Invalid or expired stream ticket")
        user_id = ticket_data["user_id"]
        token_ver = ticket_data["tv"]
    elif token:
        if settings.ENV.lower() == "production" or not settings.ALLOW_QUERY_TOKEN_AUTH:
            raise HTTPException(
                status_code=401,
                detail="Query token authentication is disabled; use Authorization header or stream ticket.",
            )
        try:
            payload = jwt.decode(token, settings.JWT_SECRET, algorithms=[settings.JWT_ALGORITHM])
            email = payload.get("sub")
            user_id = payload.get("user_id")
            token_type = payload.get("type")
            jti = payload.get("jti")
            token_ver = payload.get("tv")
            if email is None or user_id is None or token_type != "access" or token_ver is None or await is_token_revoked(jti):
                raise HTTPException(status_code=401, detail="Could not validate credentials")
        except JWTError:
            raise HTTPException(status_code=401, detail="Could not validate credentials")
    else:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )

    async with async_session_maker() as db:
        user = await db.get(User, user_id)
        if not user or not user.is_active or token_ver != user.token_version:
            raise HTTPException(status_code=401, detail="Could not validate credentials")

        job = await db.get(AuditJob, id)
        if not job:
            raise HTTPException(status_code=404, detail="Audit Job not found")

        doc = await db.get(Document, job.document_id)
        if not doc or doc.organization_id != user.organization_id:
            raise HTTPException(status_code=403, detail="Not authorized to access this audit job")

    async def event_generator() -> AsyncGenerator[str, None]:
        last_step = 0
        last_redis_msg = ""
        max_ticks = 300

        for _ in range(max_ticks):
            if await request.is_disconnected():
                break

            if not redis_recently_offline():
                try:
                    r = get_redis_client()
                    raw_progress = await r.get(f"audit_progress:{id}")
                    mark_redis_online()
                    if raw_progress:
                        decoded = raw_progress.decode("utf-8") if isinstance(raw_progress, bytes) else str(raw_progress)
                        if decoded != last_redis_msg:
                            last_redis_msg = decoded
                            parsed = json.loads(decoded)
                            yield f"data: {decoded}\n\n"
                            if parsed.get("done"):
                                break
                            await asyncio.sleep(0.75)
                            continue
                except Exception:
                    mark_redis_offline()

            async with async_session_maker() as poll_db:
                current_job = await poll_db.get(AuditJob, id)
                if not current_job:
                    err_payload = {
                        "step": 4,
                        "total": 4,
                        "status": "FAILED",
                        "message": "Audit job not found.",
                        "done": True,
                    }
                    yield f"data: {json.dumps(err_payload)}\n\n"
                    break

                current_doc = await poll_db.get(Document, current_job.document_id)
                job_status = current_job.status

                if job_status == JobStatus.PENDING:
                    if last_step < 1:
                        last_step = 1
                        yield f"data: {json.dumps({'step': 1, 'total': 4, 'status': 'PENDING', 'message': 'Initializing audit job in worker queue...', 'done': False})}\n\n"
                elif job_status == JobStatus.PROCESSING:
                    if current_doc and current_doc.status != JobStatus.COMPLETED:
                        if last_step < 2:
                            last_step = 2
                            yield f"data: {json.dumps({'step': 2, 'total': 4, 'status': 'PROCESSING', 'message': 'Parsing document layout and generating embeddings...', 'done': False})}\n\n"
                    else:
                        if last_step < 3:
                            last_step = 3
                            yield f"data: {json.dumps({'step': 3, 'total': 4, 'status': 'PROCESSING', 'message': 'Running Hybrid RAG compliance audit and Ragas evaluation...', 'done': False})}\n\n"
                elif job_status == JobStatus.COMPLETED:
                    if last_step < 1:
                        yield f"data: {json.dumps({'step': 1, 'total': 4, 'status': 'PROCESSING', 'message': 'Executing Hybrid RAG compliance audit...', 'done': False})}\n\n"
                    done_payload = {
                        "step": 4,
                        "total": 4,
                        "status": "COMPLETED",
                        "score": current_job.score,
                        "message": "Audit complete.",
                        "done": True,
                    }
                    yield f"data: {json.dumps(done_payload)}\n\n"
                    break
                elif job_status == JobStatus.FAILED:
                    fail_payload = {
                        "step": 4,
                        "total": 4,
                        "status": "FAILED",
                        "message": current_job.error_message or "Audit job failed.",
                        "done": True,
                    }
                    yield f"data: {json.dumps(fail_payload)}\n\n"
                    break

            await asyncio.sleep(1.0)
        else:
            timeout_payload = {
                "step": max(last_step, 1),
                "total": 4,
                "status": "TIMEOUT",
                "message": "Stream timed out waiting for worker completion.",
                "done": True,
            }
            yield f"data: {json.dumps(timeout_payload)}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.websocket("/ws/audit/{job_id}")
async def websocket_audit_stream(
    websocket: WebSocket,
    job_id: int,
    ticket: Optional[str] = Query(default=None),
    token: Optional[str] = Query(default=None),
):
    auth_header = websocket.headers.get("authorization", "")
    user_id = None
    token_ver = None

    if auth_header.lower().startswith("bearer "):
        raw_token = auth_header.split(" ", 1)[1].strip()
        try:
            payload = jwt.decode(raw_token, settings.JWT_SECRET, algorithms=[settings.JWT_ALGORITHM])
            user_id = payload.get("user_id")
            token_type = payload.get("type")
            jti = payload.get("jti")
            token_ver = payload.get("tv")
            if user_id is None or token_type != "access" or token_ver is None or await is_token_revoked(jti):
                await websocket.close(code=1008)
                return
        except JWTError:
            await websocket.close(code=1008)
            return
    elif ticket:
        ticket_data = await consume_stream_ticket(ticket, job_id)
        if not ticket_data:
            await websocket.close(code=1008)
            return
        user_id = ticket_data["user_id"]
        token_ver = ticket_data["tv"]
    elif token and settings.ENV.lower() != "production" and settings.ALLOW_QUERY_TOKEN_AUTH:
        try:
            payload = jwt.decode(token, settings.JWT_SECRET, algorithms=[settings.JWT_ALGORITHM])
            user_id = payload.get("user_id")
            token_type = payload.get("type")
            jti = payload.get("jti")
            token_ver = payload.get("tv")
            if user_id is None or token_type != "access" or token_ver is None or await is_token_revoked(jti):
                await websocket.close(code=1008)
                return
        except JWTError:
            await websocket.close(code=1008)
            return
    else:
        await websocket.close(code=1008)
        return

    initial_snapshot: Optional[dict] = None
    async with async_session_maker() as db:
        user = await db.get(User, user_id)
        job = await db.get(AuditJob, job_id)
        doc = await db.get(Document, job.document_id) if job else None
        if (
            not user
            or not user.is_active
            or token_ver != user.token_version
            or not job
            or not doc
            or doc.organization_id != user.organization_id
        ):
            await websocket.close(code=1008)
            return
        if job.status == JobStatus.COMPLETED:
            initial_snapshot = {
                "step": 4,
                "total": 4,
                "status": "COMPLETED",
                "score": job.score,
                "message": "Audit complete.",
                "done": True,
            }
        elif job.status == JobStatus.FAILED:
            initial_snapshot = {
                "step": 4,
                "total": 4,
                "status": "FAILED",
                "message": job.error_message or "Audit job failed.",
                "done": True,
            }
        elif job.status == JobStatus.PENDING:
            initial_snapshot = {
                "step": 1,
                "total": 4,
                "status": "PENDING",
                "message": "Initializing audit job in worker queue...",
                "done": False,
            }
        else:
            doc_incomplete = doc.status != JobStatus.COMPLETED
            initial_snapshot = {
                "step": 2 if doc_incomplete else 3,
                "total": 4,
                "status": "PROCESSING",
                "message": (
                    "Parsing document layout and generating embeddings..."
                    if doc_incomplete
                    else "Running Hybrid RAG compliance audit and Ragas evaluation..."
                ),
                "done": False,
            }

    await audit_stream.connect(job_id, websocket)
    try:
        msgs_before_snapshot = audit_stream.get_message_count(websocket)
        snapshot_payload = initial_snapshot
        if not redis_recently_offline():
            try:
                r = get_redis_client()
                raw_progress = await r.get(f"audit_progress:{job_id}")
                mark_redis_online()
                if raw_progress:
                    decoded = raw_progress.decode("utf-8") if isinstance(raw_progress, bytes) else str(raw_progress)
                    parsed = json.loads(decoded)
                    if isinstance(parsed, dict):
                        snapshot_payload = parsed
            except Exception:
                mark_redis_offline()

        # Only send snapshot if no live Pub/Sub frame arrived while reading Redis.
        if snapshot_payload and audit_stream.get_message_count(websocket) == msgs_before_snapshot:
            await audit_stream.send_json_locked(websocket, snapshot_payload)

        while True:
            try:
                await asyncio.wait_for(websocket.receive_text(), timeout=30.0)
            except asyncio.TimeoutError:
                await audit_stream.send_json_locked(websocket, {"type": "ping"})
    except (WebSocketDisconnect, RuntimeError, OSError):
        pass
    finally:
        audit_stream.disconnect(job_id, websocket)


@router.get(
    "/audits/{id}/pdf",
    summary="Download PDF compliance report scorecard",
)
@limiter.limit("20/minute")
async def download_audit_pdf(
    request: Request,
    response: Response,
    id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    job = await db.get(AuditJob, id)
    if not job:
        raise HTTPException(status_code=404, detail="Audit job not found")

    doc = await db.get(Document, job.document_id)
    if not doc or doc.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Not authorized to access this audit report")

    fw = await db.get(ComplianceFramework, job.framework_id)
    framework_name = fw.name if fw else f"Framework #{job.framework_id}"

    findings = (await db.execute(select(AuditFinding).where(AuditFinding.audit_job_id == job.id))).scalars().all()
    rules_map = {
        r.get("rule_id"): r.get("title", r.get("rule_id"))
        for r in (fw.rules if fw and fw.rules else [])
        if isinstance(r, dict) and r.get("rule_id")
    }
    enriched_findings = []
    for f in findings:
        current_status = f.overridden_status if f.is_overridden and f.overridden_status else f.status
        enriched_findings.append({
            "rule_id": f.rule_id,
            "rule_title": rules_map.get(f.rule_id, f.rule_id),
            "verdict": current_status.value,
            "clause_text": f.clause_text,
            "page_number": f.page_number,
            "explanation": f.explanation,
            "remediation": f.remediation,
            "is_overridden": f.is_overridden,
            "overridden_status": f.overridden_status.value if f.overridden_status else None,
            "overridden_explanation": f.overridden_explanation,
        })

    pdf_bytes = await asyncio.to_thread(
        generate_compliance_pdf,
        job=job,
        doc_name=doc.name,
        framework_name=framework_name,
        findings=enriched_findings,
        auditor_name=current_user.full_name,
    )

    return StreamingResponse(
        io.BytesIO(pdf_bytes),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="aegispact-scorecard-{id}.pdf"'},
    )


@router.post(
    "/audits/{id}/findings/{finding_id}/override",
    summary="Override a compliance rule finding verdict (Auditor/Admin only)",
)
@limiter.limit("30/minute")
async def override_finding(
    request: Request,
    response: Response,
    id: int,
    finding_id: int,
    payload: AuditFindingOverride,
    current_user: User = Depends(require_auditor),
    db: AsyncSession = Depends(get_db),
):
    bind = db.get_bind()
    is_pg = bind is not None and bind.dialect.name == "postgresql"
    job_stmt = select(AuditJob).where(AuditJob.id == id)
    if is_pg:
        job_stmt = job_stmt.with_for_update()
    job = (await db.execute(job_stmt)).scalar_one_or_none()
    if not job:
        raise HTTPException(status_code=404, detail="Audit Job not found")
    if job.status != JobStatus.COMPLETED:
        raise HTTPException(status_code=409, detail="Only COMPLETED audit jobs can be overridden.")

    doc = await db.get(Document, job.document_id)
    if not doc or doc.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Not authorized")

    finding_stmt = select(AuditFinding).where(AuditFinding.id == finding_id, AuditFinding.audit_job_id == id)
    if is_pg:
        finding_stmt = finding_stmt.with_for_update()
    finding = (await db.execute(finding_stmt)).scalar_one_or_none()
    if not finding:
        raise HTTPException(status_code=404, detail="Finding not found")

    prev_status = finding.overridden_status if finding.is_overridden and finding.overridden_status else finding.status
    prev_explanation = (
        finding.overridden_explanation
        if finding.is_overridden and finding.overridden_explanation
        else finding.explanation
    )

    finding.is_overridden = True
    finding.overridden_status = payload.status
    finding.overridden_explanation = payload.explanation
    finding.overridden_by_id = current_user.id
    finding.overridden_at = utc_now()
    db.add(finding)
    db.add(
        OverrideAuditLog(
            audit_job_id=id,
            finding_id=finding.id,
            actor_id=current_user.id,
            actor_email=current_user.email,
            previous_status=prev_status,
            new_status=payload.status,
            previous_explanation=prev_explanation,
            new_explanation=payload.explanation,
        )
    )
    await record_activity(
        db,
        organization_id=current_user.organization_id,
        actor_id=current_user.id,
        actor_email=current_user.email,
        action="audit.finding_overridden",
        resource_type="audit_finding",
        resource_id=finding.id,
        detail=f"Job #{id} rule {finding.rule_id}: {prev_status.value} -> {payload.status.value}.",
        request=request,
    )
    await db.flush()

    all_findings = (await db.execute(select(AuditFinding).where(AuditFinding.audit_job_id == id))).scalars().all()
    compliant_count = 0
    total_applicable = 0
    for f in all_findings:
        status_to_use = f.overridden_status if f.is_overridden and f.overridden_status else f.status
        if status_to_use != FindingStatus.NOT_APPLICABLE:
            total_applicable += 1
            if status_to_use == FindingStatus.COMPLIANT:
                compliant_count += 1

    compliance_score = (compliant_count / total_applicable * 100.0) if total_applicable > 0 else 100.0
    job.score = round(compliance_score, 2)
    db.add(job)
    await db.commit()

    return {
        "status": "success",
        "finding_id": finding.id,
        "new_score": job.score,
        "verdict": finding.overridden_status.value if finding.overridden_status else finding.status.value,
        "explanation": finding.explanation,
        "is_overridden": finding.is_overridden,
        "overridden_explanation": finding.overridden_explanation,
    }


@router.get(
    "/audits/{id}/override-history",
    summary="List immutable override audit trail entries for an audit job",
)
@limiter.limit("60/minute")
async def get_override_history(
    request: Request,
    response: Response,
    id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    job = await db.get(AuditJob, id)
    if not job:
        raise HTTPException(status_code=404, detail="Audit Job not found")
    doc = await db.get(Document, job.document_id)
    if not doc or doc.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Not authorized")
    stmt = (
        select(OverrideAuditLog)
        .where(OverrideAuditLog.audit_job_id == id)
        .order_by(OverrideAuditLog.created_at.desc(), OverrideAuditLog.id.desc())
    )
    return (await db.execute(stmt)).scalars().all()
