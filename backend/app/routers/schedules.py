from typing import List
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import or_, select

from app.activity import record_activity
from app.auth import get_current_user, require_admin
from app.cron import calculate_next_run
from app.database import get_db
from app.models import AuditSchedule, AuditScheduleCreate, AuditScheduleUpdate, ComplianceFramework, Document, User

router = APIRouter(prefix="/schedules", tags=["Scheduler"])


@router.post(
    "",
    response_model=AuditSchedule,
    summary="Create a new recurring audit schedule",
)
async def create_schedule(
    payload: AuditScheduleCreate,
    request: Request,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    doc = await db.get(Document, payload.document_id)
    if not doc or doc.organization_id != current_user.organization_id:
        raise HTTPException(status_code=404, detail="Contract not found")

    fw_stmt = select(ComplianceFramework).where(
        ComplianceFramework.id == payload.framework_id,
        or_(
            ComplianceFramework.organization_id == current_user.organization_id,
            ComplianceFramework.organization_id.is_(None),
        ),
    )
    fw = (await db.execute(fw_stmt)).scalar_one_or_none()
    if not fw:
        raise HTTPException(status_code=404, detail="Framework not found")

    try:
        next_run_at = calculate_next_run(payload.cron_expression)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    stmt = select(AuditSchedule).where(
        AuditSchedule.document_id == payload.document_id,
        AuditSchedule.framework_id == payload.framework_id,
    )
    if (await db.execute(stmt)).scalars().first():
        raise HTTPException(status_code=400, detail="Recurring audit schedule already exists for this contract and framework.")

    try:
        sched = AuditSchedule(
            document_id=payload.document_id,
            framework_id=payload.framework_id,
            created_by_id=current_user.id,
            cron_expression=payload.cron_expression,
            next_run_at=next_run_at,
        )
        db.add(sched)
        await db.flush()
        await record_activity(
            db,
            organization_id=current_user.organization_id,
            actor_id=current_user.id,
            actor_email=current_user.email,
            action="schedule.created",
            resource_type="audit_schedule",
            resource_id=sched.id,
            detail=f"Scheduled '{doc.name}' with '{fw.name}' ({sched.cron_expression}).",
            request=request,
        )
        await db.commit()
        await db.refresh(sched)
        return sched
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=400,
            detail="Recurring audit schedule already exists for this contract and framework.",
        )


@router.get(
    "",
    response_model=List[AuditSchedule],
    summary="List all recurring audit schedules",
)
async def list_schedules(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(AuditSchedule)
        .join(Document, AuditSchedule.document_id == Document.id)
        .where(Document.organization_id == current_user.organization_id)
        .order_by(AuditSchedule.next_run_at.asc(), AuditSchedule.id.asc())
    )
    return (await db.execute(stmt)).scalars().all()


@router.patch(
    "/{id}",
    response_model=AuditSchedule,
    summary="Pause, resume, or update cron expression for an audit schedule",
)
async def update_schedule(
    id: int,
    payload: AuditScheduleUpdate,
    request: Request,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    sched = await db.get(AuditSchedule, id)
    if not sched:
        raise HTTPException(status_code=404, detail="Schedule not found")

    doc = await db.get(Document, sched.document_id)
    if not doc or doc.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Unauthorized")

    if payload.cron_expression is not None:
        try:
            sched.next_run_at = calculate_next_run(payload.cron_expression)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        sched.cron_expression = payload.cron_expression

    if payload.is_active is not None:
        sched.is_active = payload.is_active
        if payload.is_active and payload.cron_expression is None:
            try:
                sched.next_run_at = calculate_next_run(sched.cron_expression)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc))

    db.add(sched)
    await record_activity(
        db,
        organization_id=current_user.organization_id,
        actor_id=current_user.id,
        actor_email=current_user.email,
        action="schedule.updated",
        resource_type="audit_schedule",
        resource_id=sched.id,
        detail=f"Updated schedule #{sched.id} (active={sched.is_active}, cron={sched.cron_expression}).",
        request=request,
    )
    await db.commit()
    await db.refresh(sched)
    return sched


@router.delete(
    "/{id}",
    summary="Delete a recurring audit schedule",
)
async def delete_schedule(
    id: int,
    request: Request,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    sched = await db.get(AuditSchedule, id)
    if not sched:
        raise HTTPException(status_code=404, detail="Schedule not found")

    doc = await db.get(Document, sched.document_id)
    if not doc or doc.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Unauthorized")

    await db.delete(sched)
    await record_activity(
        db,
        organization_id=current_user.organization_id,
        actor_id=current_user.id,
        actor_email=current_user.email,
        action="schedule.deleted",
        resource_type="audit_schedule",
        resource_id=id,
        detail=f"Deleted schedule #{id}.",
        request=request,
    )
    await db.commit()
    return {"status": "success", "message": f"Schedule #{id} deleted successfully."}
